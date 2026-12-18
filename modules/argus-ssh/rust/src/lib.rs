//! Small pull-based bridge. The UI owns handles, reads on a native worker, and can
//! close a handle synchronously even while authentication or a read is pending.
#[cfg(target_os = "android")]
mod android;
#[cfg(target_vendor = "apple")]
mod apple;
mod session;

use session::{Command, Event};
use std::{
    collections::HashMap,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicI32, Ordering},
    },
};
use tokio::{runtime::Runtime, sync::mpsc, task::JoinHandle};

struct Link {
    commands: mpsc::Sender<Command>,
    events: Mutex<mpsc::Receiver<Event>>,
    job: JoinHandle<()>,
}

static RT: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
});
static LINKS: LazyLock<Mutex<HashMap<i32, Arc<Link>>>> = LazyLock::new(Default::default);
static NEXT: AtomicI32 = AtomicI32::new(1);

pub fn open(options: &str) -> i32 {
    let Ok(config) = serde_json::from_str(options) else {
        return 0;
    };
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (commands, input) = mpsc::channel(64);
    let (out, events) = mpsc::channel(32);
    let job = RT.spawn(async move {
        if let Err(code) = session::run(config, input, &out).await {
            let _ = out.send(Event::Failure { code }).await;
        }
    });
    LINKS.lock().unwrap().insert(
        id,
        Arc::new(Link {
            commands,
            events: Mutex::new(events),
            job,
        }),
    );
    id
}

pub fn push(id: i32, message: &str) -> bool {
    // An 8 MiB image is ~10.7 MiB after base64, before JSON framing.
    if message.len() > 12 * 1024 * 1024 {
        return false;
    }
    let Ok(command) = serde_json::from_str(message) else {
        return false;
    };
    LINKS
        .lock()
        .unwrap()
        .get(&id)
        .is_some_and(|l| l.commands.try_send(command).is_ok())
}

/// Exactly one outstanding read per client. Drain small bursts in one JS hop.
pub fn read(id: i32) -> Option<String> {
    let link = LINKS.lock().unwrap().get(&id)?.clone();
    let mut receiver = link.events.lock().unwrap();
    let first = receiver.blocking_recv()?;
    let mut batch = String::from("[");
    batch.push_str(&serde_json::to_string(&first).ok()?);
    while batch.len() < 64 * 1024 {
        let Ok(ev) = receiver.try_recv() else { break };
        batch.push(',');
        batch.push_str(&serde_json::to_string(&ev).ok()?);
    }
    batch.push(']');
    Some(batch)
}

pub fn close(id: i32) {
    if let Some(link) = LINKS.lock().unwrap().remove(&id) {
        link.job.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_wakes_reader_and_never_resurrects_handle() {
        assert_eq!(open("bad"), 0);
        let id = open(r#"{"host":"127.0.0.1","port":1,"user":"test"}"#);
        let reader = std::thread::spawn(move || read(id));
        close(id);
        reader.join().unwrap();
        assert_eq!(read(id), None);
        assert!(!push(id, r#"{"kind":"frame","text":"x"}"#));
    }
}
