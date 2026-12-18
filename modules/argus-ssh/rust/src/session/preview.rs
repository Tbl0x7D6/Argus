//! One user-selected HTTP development server per SSH session. Listening on
//! IPv4 loopback only keeps it off the LAN. There is no host parameter or
//! shell command. Dropping the preview cancels all streams, including HMR.
use super::{Verify, WRITE};
use russh::client;
use std::{future::pending, io, net::Ipv4Addr, sync::Arc};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional},
    net::{TcpListener, TcpStream},
    task::JoinSet,
    time::timeout,
};

pub(super) struct Preview {
    pub id: u32,
    pub local: u16,
    remote: u16,
    listener: TcpListener,
    workers: JoinSet<()>,
}

pub(super) async fn accept(view: &Option<Preview>) -> io::Result<TcpStream> {
    match view {
        Some(view) => view.listener.accept().await.map(|(stream, _)| stream),
        None => pending().await,
    }
}

impl Preview {
    pub async fn open(id: u32, remote: u16) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let local = listener.local_addr()?.port();
        Ok(Self {
            id,
            local,
            remote,
            listener,
            workers: JoinSet::new(),
        })
    }
    pub fn serve(&mut self, ssh: Arc<client::Handle<Verify>>, mut stream: TcpStream) {
        while self.workers.try_join_next().is_some() {}
        if self.workers.len() >= 24 {
            return;
        }
        let (local, remote) = (self.local, self.remote);
        self.workers.spawn(async move{
            let Ok(Ok(request))=timeout(WRITE,headers(&mut stream,local)).await else {return};
            let channel=ssh.channel_open_direct_tcpip("127.0.0.1",u32::from(remote),"127.0.0.1",u32::from(local));
            let Ok(Ok(channel))=timeout(WRITE,channel).await else {
                let _=stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nSSH preview unavailable. Check the remote port and SSH forwarding.").await;
                return;
            };
            let mut target=channel.into_stream();
            if matches!(timeout(WRITE,target.write_all(&request)).await,Ok(Ok(()))){
                let _=copy_bidirectional(&mut stream,&mut target).await;
            }
        });
    }
}

// Reject non-HTTP connections, proxy requests and foreign browser origins.
// Preserve all original bytes, including a request body sent with the headers.
async fn headers(stream: &mut TcpStream, port: u16) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(2048);
    let mut part = [0u8; 2048];
    while bytes.len() < 32 * 1024 {
        let n = stream.read(&mut part).await?;
        if n == 0 {
            break;
        }
        let start = bytes.len().saturating_sub(3);
        bytes.extend_from_slice(&part[..n]);
        if let Some(end) = bytes[start..].windows(4).position(|s| s == b"\r\n\r\n") {
            if allowed(&bytes[..start + end], port) {
                return Ok(bytes);
            }
            break;
        }
    }
    Err(io::ErrorKind::InvalidData.into())
}

fn allowed(head: &[u8], port: u16) -> bool {
    let Ok(text) = std::str::from_utf8(head) else {
        return false;
    };
    let mut lines = text.lines();
    let Some(first) = lines.next() else {
        return false;
    };
    let mut fields = first.split_ascii_whitespace();
    if fields.next() == Some("CONNECT")
        || !fields.next().is_some_and(|target| target.starts_with('/'))
        || fields.next() != Some("HTTP/1.1")
    {
        return false;
    }
    let expected = format!("127.0.0.1:{port}");
    let mut host = false;
    for line in lines {
        let Some((key, value)) = line.split_once(':') else {
            return false;
        };
        let value = value.trim();
        if key.eq_ignore_ascii_case("Host") {
            if host || value != expected {
                return false;
            }
            host = true;
        } else if (key.eq_ignore_ascii_case("Origin") && value != format!("http://{expected}"))
            || (key.eq_ignore_ascii_case("Sec-Fetch-Site")
                && !matches!(value, "none" | "same-origin"))
        {
            return false;
        }
    }
    host
}

#[cfg(test)]
mod tests {
    use super::allowed;
    #[test]
    fn only_local_same_origin_http() {
        assert!(allowed(b"GET / HTTP/1.1\r\nHost: 127.0.0.1:4321", 4321));
        assert!(allowed(
            b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4321\r\nOrigin: http://127.0.0.1:4321",
            4321
        ));
        for request in [
            "GET / HTTP/1.1\r\nHost: other.example:4321",
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:4321\r\nOrigin: https://elsewhere.example",
            "CONNECT / HTTP/1.1\r\nHost: 127.0.0.1:4321",
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:4321\r\nSec-Fetch-Site: cross-site",
        ] {
            assert!(!allowed(request.as_bytes(), 4321));
        }
    }
}
