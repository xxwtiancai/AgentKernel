// Independent Cargo build scripts hold their actual job slots long enough
// for at least one Ripsaw jobserver adjustment. No network or registry use.
use std::{env, fs, process, thread, time::{Duration, SystemTime, UNIX_EPOCH}};

fn nanos() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
}

fn main() {
    let started = nanos();
    let flags = env::var("CARGO_MAKEFLAGS").unwrap_or_default();
    let auth = flags.contains("--jobserver-auth=") || flags.contains("--jobserver-fds=");
    thread::sleep(Duration::from_millis(500));
    let ended = nanos();
    let output = format!("{}/{}.json", env::var("AK_SAMPLES").unwrap(), env::var("CARGO_PKG_NAME").unwrap());
    let sample = format!(r#"{{"start":{},"end":{},"pid":{},"jobserver":{},"run":{}}}"#,
        started, ended, process::id(), auth, env::var("RIPSAW_RUN").unwrap());
    fs::write(output, sample).unwrap();
}
