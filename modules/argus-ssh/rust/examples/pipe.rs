//! Loopback integration runner. Credentials and messages travel only over stdin.
use argus_transport::{close, open, push, read};
use std::io::{self, BufRead, Write};
fn main() {
    let stdin = io::stdin();
    let mut options = String::new();
    stdin.read_line(&mut options).unwrap();
    let id = open(&options);
    drop(options);
    std::thread::spawn(move || {
        for line in stdin.lock().lines().map_while(Result::ok) {
            if !push(id, &line) {
                break;
            }
        }
        close(id);
    });
    let mut stdout = io::stdout().lock();
    while let Some(batch) = read(id) {
        if writeln!(stdout, "{batch}")
            .and_then(|_| stdout.flush())
            .is_err()
        {
            break;
        }
    }
    close(id);
}
