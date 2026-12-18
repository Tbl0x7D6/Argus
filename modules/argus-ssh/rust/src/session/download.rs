//! Download an explicitly selected regular file over a fresh channel of the
//! authenticated SSH session. Keep file bytes out of JSON, JS, and the PTY.
use super::{CONNECT, Event, Result, Verify, client, emit, mpsc, shell_path, timeout};
use russh::ChannelMsg;
use std::{
    future::{Future, pending},
    path::{Component, Path, PathBuf},
    pin::Pin,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::io::{AsyncWriteExt, BufWriter};

pub struct Transfer {
    pub id: u32,
    result: Pin<Box<dyn Future<Output = Result<u64>> + Send>>,
}

pub struct Request {
    pub path: String,
    pub local: String,
    pub size: Option<u64>,
    pub limit: u64,
}

impl Transfer {
    pub fn new(
        id: u32,
        ssh: Arc<client::Handle<Verify>>,
        out: mpsc::Sender<Event>,
        request: Request,
    ) -> Self {
        Self {
            id,
            result: Box::pin(copy(id, ssh, out, request)),
        }
    }
}

pub async fn next(active: &mut Option<Transfer>) -> (u32, Result<u64>) {
    match active {
        Some(transfer) => (transfer.id, transfer.result.as_mut().await),
        None => pending().await,
    }
}

fn command(path: &str) -> Result<String> {
    let quoted = shell_path(path)?;
    Ok(format!("test -f {quoted} && exec cat < {quoted}"))
}

// Only create a new file in a unique cache subfolder prepared by the app.
// Never replace an existing file. A dropped transfer removes partial bytes.
fn checked_target(local: &str) -> Result<PathBuf> {
    let path = Path::new(local);
    let folder = path.parent().ok_or("path")?;
    let token = folder.file_name().and_then(|s| s.to_str()).ok_or("path")?;
    if !path.is_absolute()
        || !path
            .components()
            .all(|c| matches!(c, Component::RootDir | Component::Normal(_)))
        || path.file_name().is_none()
        || folder
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            != Some("ArgusDownloads")
        || token.len() != 36
        || !token.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err("path");
    }
    Ok(path.to_owned())
}

// Dropping a russh reader alone does not notify the remote producer.
struct CloseChannel(Option<super::Shell>);
impl Drop for CloseChannel {
    fn drop(&mut self) {
        if let Some(ch) = self.0.take() {
            tokio::spawn(async move {
                let _ = timeout(super::WRITE, ch.close()).await;
            });
        }
    }
}

struct Partial(Option<PathBuf>);
impl Drop for Partial {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

async fn copy(
    id: u32,
    ssh: Arc<client::Handle<Verify>>,
    out: mpsc::Sender<Event>,
    req: Request,
) -> Result<u64> {
    let cmd = command(&req.path)?;
    let destination = checked_target(&req.local)?;
    if req.size.is_some_and(|size| size > req.limit) {
        return Err("space");
    }
    let channel = timeout(CONNECT, ssh.channel_open_session())
        .await
        .map_err(|_| "timeout")?
        .map_err(|_| "channel")?;
    let mut guard = CloseChannel(Some(channel));
    let ch = guard.0.as_mut().ok_or("channel")?;
    timeout(CONNECT, ch.exec(true, cmd))
        .await
        .map_err(|_| "timeout")?
        .map_err(|_| "download")?;
    // create_new is synchronous to avoid a late filesystem open after cancellation.
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&destination).map_err(|_| "localFile")?;
    let mut partial = Partial(Some(destination));
    let mut writer = BufWriter::with_capacity(256 * 1024, tokio::fs::File::from_std(file));
    let mut last = Instant::now();
    let mut bytes = 0u64;
    let mut exit_ok = false;
    let mut eof = false;
    while !exit_ok || !eof {
        match timeout(Duration::from_secs(45), ch.wait())
            .await
            .map_err(|_| "timeout")?
        {
            Some(ChannelMsg::Data { data }) => {
                bytes = bytes.checked_add(data.len() as u64).ok_or("space")?;
                if req.size.is_some_and(|size| bytes > size) {
                    return Err("fileChanged");
                }
                if bytes > req.limit {
                    return Err("space");
                }
                writer.write_all(&data).await.map_err(|_| "localFile")?;
                if last.elapsed() >= Duration::from_millis(120) {
                    emit(&out, Event::DownloadProgress { id, bytes }).await?;
                    last = Instant::now();
                }
            }
            Some(ChannelMsg::ExitStatus { exit_status: 0 }) => exit_ok = true,
            Some(ChannelMsg::Eof) => eof = true,
            Some(ChannelMsg::Close) | None => break,
            Some(
                ChannelMsg::ExitStatus { .. } | ChannelMsg::ExitSignal { .. } | ChannelMsg::Failure,
            ) => return Err("download"),
            // stderr must never contaminate the local file.
            _ => {}
        }
    }
    if !exit_ok {
        return Err("download");
    }
    if req.size.is_some_and(|size| size != bytes) {
        return Err("fileChanged");
    }
    writer.flush().await.map_err(|_| "localFile")?;
    writer
        .get_ref()
        .sync_data()
        .await
        .map_err(|_| "localFile")?;
    partial.0 = None;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_are_limited_to_dedicated_random_folders() {
        assert!(
            checked_target("/data/ArgusDownloads/00000000-0000-4000-8000-000000000001/report.md")
                .is_ok()
        );
        for bad in [
            "/tmp/other",
            "/data/ArgusDownloads/abc/a",
            "/data/ArgusDownloads/00000000-0000-4000-8000-000000000001/../file",
            "relative",
        ] {
            assert!(checked_target(bad).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn literal_remote_filename_and_binary_output() {
        use std::process::Command;
        let file =
            std::env::temp_dir().join(format!("argus {} ' $HOME ; (一).bin", std::process::id()));
        std::fs::write(&file, [0, 1, 255, 0, 10]).unwrap();
        let output = Command::new("/bin/sh")
            .args(["-c", &command(file.to_str().unwrap()).unwrap()])
            .output()
            .unwrap();
        std::fs::remove_file(file).unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, [0, 1, 255, 0, 10]);
        assert!(command("/tmp/name\nnext").is_err());
    }
}
