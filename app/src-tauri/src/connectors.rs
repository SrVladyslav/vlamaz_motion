//! Connector discovery, trust and execution.
//!
//! A connector is a folder under `llm-connectors/` with a `connector.json` and an executable.
//! The app never links to any connector. It scans the folder, hashes what it finds, and only
//! runs a connector whose current hash matches the one the user acknowledged.

use crate::paths::Paths;
use crate::settings::{env_value, Settings};
use connector_sdk::protocol::{Event, GenerateRequest, Manifest, Request, CONTRACT_VERSION};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Notify;

const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const JOB_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const CANCEL_GRACE: Duration = Duration::from_secs(3);

#[derive(Serialize, Clone, Debug)]
pub struct ConnectorInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub homepage: Option<String>,
    pub license: Option<String>,
    pub env: Vec<String>,
    pub dir: String,
    pub entry: String,
    pub hash: String,
    /// "enabled" | "new" | "changed" | "invalid"
    pub status: String,
    pub error: Option<String>,
    #[serde(skip)]
    pub exe: Option<PathBuf>,
}

fn valid_id(id: &str) -> bool {
    let mut c = id.chars();
    matches!(c.next(), Some(f) if f.is_ascii_lowercase() || f.is_ascii_digit())
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn resolve_entry(dir: &Path, entry: &str) -> Result<PathBuf, String> {
    let base = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut candidates = vec![base.join(entry)];
    if cfg!(windows) && !entry.to_lowercase().ends_with(".exe") {
        candidates.insert(0, base.join(format!("{entry}.exe")));
    }
    for c in candidates {
        if let Ok(real) = c.canonicalize() {
            if !real.starts_with(&base) {
                return Err("`entry` must stay inside the connector folder".into());
            }
            if real.is_file() {
                return Ok(real);
            }
        }
    }
    Err("executable not found. Build the connector first (cargo build --release)".into())
}

const MAX_HASH_FILES: usize = 20_000;
const MAX_HASH_BYTES: u64 = 1 << 30;
/// Cargo build intermediates: they change on every build and are not what the connector runs.
const CARGO_INTERMEDIATES: &[&str] = &["deps", "build", "incremental", ".fingerprint", "examples"];

fn collect_files(
    base: &Path,
    dir: &Path,
    under_target: bool,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), String> {
    let rd = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in rd {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let rel = path
            .strip_prefix(base)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        let ft = entry.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() {
            return Err(format!(
                "the connector contains a symbolic link ({rel}); links are not allowed"
            ));
        }
        if ft.is_dir() {
            if name == ".git" || (under_target && CARGO_INTERMEDIATES.contains(&name.as_str())) {
                continue;
            }
            collect_files(base, &path, under_target || name == "target", out)?;
        } else if ft.is_file() {
            out.push((rel, path));
            if out.len() > MAX_HASH_FILES {
                return Err("the connector folder has too many files to verify".into());
            }
        }
    }
    Ok(())
}

/// Fingerprint of everything the user is trusting: the manifest bytes and **every file** in the connector
/// folder (paths and contents, sorted), so a swapped DLL, script or data file invalidates the trust just like
/// a changed executable does. Symbolic links are refused. Cargo build intermediates and `.git` are skipped.
fn hash_connector(dir: &Path, manifest_bytes: &[u8]) -> Result<String, String> {
    use std::io::Read;
    let base = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    collect_files(&base, &base, false, &mut files)?;
    files.sort();
    let mut h = Sha256::new();
    h.update(manifest_bytes);
    h.update([0u8]);
    let mut total = 0u64;
    let mut buf = vec![0u8; 1 << 20];
    for (rel, path) in files {
        if rel == "connector.json" {
            continue; // already hashed above, exactly as the app read it
        }
        h.update((rel.len() as u64).to_le_bytes());
        h.update(rel.as_bytes());
        let mut f = std::fs::File::open(&path).map_err(|e| format!("{rel}: {e}"))?;
        let len = f.metadata().map_err(|e| e.to_string())?.len();
        total += len;
        if total > MAX_HASH_BYTES {
            return Err("the connector folder is too large to verify (over 1 GiB)".into());
        }
        h.update(len.to_le_bytes());
        loop {
            let n = f.read(&mut buf).map_err(|e| format!("{rel}: {e}"))?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
        }
    }
    Ok(hex::encode(h.finalize()))
}

/// Reads newline-terminated lines without ever holding more than `cap` bytes of one line, so a connector
/// that never sends a newline cannot exhaust memory. All state is in `self`, so `next` is cancel-safe in
/// `tokio::select!`.
struct CappedLines<R> {
    r: R,
    buf: Vec<u8>,
    cap: usize,
}

enum Next {
    Eof,
    Line(String),
    TooLong,
}

impl<R: AsyncBufRead + Unpin> CappedLines<R> {
    fn new(r: R, cap: usize) -> Self {
        CappedLines {
            r,
            buf: Vec::new(),
            cap,
        }
    }

    fn finish(&mut self) -> Next {
        let mut l = std::mem::take(&mut self.buf);
        if l.last() == Some(&b'\r') {
            l.pop();
        }
        Next::Line(String::from_utf8_lossy(&l).into_owned())
    }

    async fn next(&mut self) -> std::io::Result<Next> {
        loop {
            let avail = self.r.fill_buf().await?;
            if avail.is_empty() {
                return Ok(if self.buf.is_empty() {
                    Next::Eof
                } else {
                    self.finish()
                });
            }
            match avail.iter().position(|b| *b == b'\n') {
                Some(i) => {
                    if self.buf.len() + i > self.cap {
                        return Ok(Next::TooLong);
                    }
                    self.buf.extend_from_slice(&avail[..i]);
                    self.r.consume(i + 1);
                    return Ok(self.finish());
                }
                None => {
                    if self.buf.len() + avail.len() > self.cap {
                        return Ok(Next::TooLong);
                    }
                    let n = avail.len();
                    self.buf.extend_from_slice(avail);
                    self.r.consume(n);
                }
            }
        }
    }
}

pub fn discover(paths: &Paths, settings: &Settings) -> Vec<ConnectorInfo> {
    let mut out: Vec<ConnectorInfo> = Vec::new();
    let Ok(rd) = std::fs::read_dir(&paths.connectors) else {
        return out;
    };
    let mut dirs: Vec<PathBuf> = rd
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();
    for dir in dirs {
        let manifest_path = dir.join("connector.json");
        let Ok(bytes) = std::fs::read(&manifest_path) else {
            continue;
        };
        let folder = dir
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let manifest: Manifest = match serde_json::from_slice(&bytes) {
            Ok(m) => m,
            Err(e) => {
                out.push(invalid(&folder, &dir, format!("bad connector.json: {e}")));
                continue;
            }
        };
        let mut info = ConnectorInfo {
            id: manifest.id.clone(),
            name: manifest.name.clone(),
            version: manifest.version.clone(),
            author: manifest.author.clone(),
            description: manifest.description.clone(),
            homepage: manifest.homepage.clone(),
            license: manifest.license.clone(),
            env: manifest.env.clone(),
            dir: dir.to_string_lossy().to_string(),
            entry: manifest.entry.clone(),
            hash: String::new(),
            status: "invalid".into(),
            error: None,
            exe: None,
        };
        if manifest.contract != CONTRACT_VERSION {
            info.error = Some(format!(
                "contract {} not supported (this app speaks {})",
                manifest.contract, CONTRACT_VERSION
            ));
        } else if !valid_id(&manifest.id) {
            info.error = Some("invalid id (use lowercase letters, digits and dashes)".into());
        } else if out
            .iter()
            .any(|o| o.id == manifest.id && o.status != "invalid")
        {
            info.error = Some("duplicate connector id".into());
        } else {
            match resolve_entry(&dir, &manifest.entry)
                .and_then(|exe| hash_connector(&dir, &bytes).map(|h| (exe, h)))
            {
                Ok((exe, h)) => {
                    info.status = match settings.trusted.get(&manifest.id) {
                        Some(t) if *t == h => "enabled",
                        Some(_) => "changed",
                        None => "new",
                    }
                    .into();
                    info.hash = h;
                    info.exe = Some(exe);
                }
                Err(e) => info.error = Some(e),
            }
        }
        out.push(info);
    }
    out
}

fn invalid(folder: &str, dir: &Path, error: String) -> ConnectorInfo {
    ConnectorInfo {
        id: format!("invalid:{folder}"),
        name: folder.to_string(),
        version: String::new(),
        author: String::new(),
        description: String::new(),
        homepage: None,
        license: None,
        env: vec![],
        dir: dir.to_string_lossy().to_string(),
        entry: String::new(),
        hash: String::new(),
        status: "invalid".into(),
        error: Some(error),
        exe: None,
    }
}

/// Connector found, enabled, and its executable still matches the acknowledged hash.
pub fn find_enabled(paths: &Paths, settings: &Settings, id: &str) -> Result<ConnectorInfo, String> {
    let info = discover(paths, settings)
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| format!("connector `{id}` not found"))?;
    match info.status.as_str() {
        "enabled" => Ok(info),
        "changed" => {
            Err("this connector changed since you enabled it: review and enable it again".into())
        }
        "new" => Err("this connector is not enabled yet".into()),
        _ => Err(info
            .error
            .clone()
            .unwrap_or_else(|| "connector is invalid".into())),
    }
}

/// OS variables a child legitimately needs. Nothing else is inherited.
const BASE_ENV: &[&str] = &[
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "windir",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "LANG",
    "LC_ALL",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "USER",
    "USERNAME",
    "COMSPEC",
    "PATHEXT",
];

fn spawn(info: &ConnectorInfo, paths: &Paths) -> Result<Child, String> {
    let exe = info.exe.as_ref().ok_or("connector has no executable")?;
    let mut cmd = Command::new(exe);
    cmd.env_clear();
    for k in BASE_ENV {
        if let Ok(v) = std::env::var(k) {
            cmd.env(k, v);
        }
    }
    // Only the variables the manifest declares.
    for name in &info.env {
        if let Some(v) = env_value(paths, name) {
            cmd.env(name, v);
        }
    }
    cmd.current_dir(&info.dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd.spawn()
        .map_err(|e| format!("could not start connector: {e}"))
}

async fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
    }
    let _ = child.kill().await;
}

/// Ask a connector which models it offers.
pub async fn describe(info: &ConnectorInfo, paths: &Paths) -> Result<Value, String> {
    let mut child = spawn(info, paths)?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    stdin
        .write_all(format!("{}\n", serde_json::to_string(&Request::Describe).unwrap()).as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let mut lines = CappedLines::new(
        BufReader::new(child.stdout.take().ok_or("no stdout")?),
        1024 * 1024,
    );
    let res = tokio::time::timeout(Duration::from_secs(10), lines.next()).await;
    drop(stdin);
    kill_tree(&mut child).await;
    match res {
        Ok(Ok(Next::Line(line))) => match serde_json::from_str::<Event>(&line) {
            Ok(Event::Describe { models }) => Ok(json!({ "models": models })),
            Ok(Event::Error { message, .. }) => Err(message),
            _ => Err("unexpected reply to describe".into()),
        },
        Ok(Ok(Next::TooLong)) => Err("connector reply to describe was too large".into()),
        Ok(_) => Err("connector exited without answering describe".into()),
        Err(_) => Err("connector did not answer describe within 10 s".into()),
    }
}

/// Run one generation job, forwarding every protocol event to `sink` as JSON.
/// Terminal events are always delivered exactly once (result, or error).
pub async fn run_job<F>(
    info: &ConnectorInfo,
    paths: &Paths,
    req: GenerateRequest,
    cancel: Arc<Notify>,
    sink: F,
) -> Result<(), String>
where
    F: Fn(Value) + Send + Sync + 'static,
{
    let id = req.id.clone();
    let err_event = |kind: &str, message: &str, retry: Option<u64>| json!({ "kind": "event", "event": { "type": "error", "id": id, "kind": kind, "message": message, "retry_after_sec": retry } });

    let mut child = match spawn(info, paths) {
        Ok(c) => c,
        Err(e) => {
            sink(err_event("internal", &e, None));
            return Ok(());
        }
    };
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let line = format!(
        "{}\n",
        serde_json::to_string(&Request::Generate(req)).map_err(|e| e.to_string())?
    );
    if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
        sink(err_event("internal", "connector closed its input", None));
        return Ok(());
    }

    // stderr -> log lines (capped).
    if let Some(stderr) = child.stderr.take() {
        let sink_log = {
            let id = id.clone();
            move |text: String, f: &dyn Fn(Value)| {
                f(json!({ "kind": "log", "id": id, "text": text }))
            }
        };
        // The sink is not Clone; forward through a channel.
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            let mut lines = CappedLines::new(BufReader::new(stderr), 64 * 1024);
            let mut n = 0;
            while let Ok(Next::Line(l)) = lines.next().await {
                n += 1;
                if n > 500 {
                    break;
                }
                let _ = tx.send(l.chars().take(2000).collect());
            }
        });
        // Drain stderr alongside stdout below via select.
        let mut lines = CappedLines::new(
            BufReader::new(child.stdout.take().ok_or("no stdout")?),
            MAX_OUTPUT_BYTES,
        );
        let deadline = tokio::time::sleep(JOB_TIMEOUT);
        tokio::pin!(deadline);
        let mut grace: Option<std::pin::Pin<Box<tokio::time::Sleep>>> = None;
        let mut cancelled = false;
        let mut terminal = false;
        let mut total = 0usize;

        loop {
            tokio::select! {
                _ = cancel.notified(), if !cancelled => {
                    cancelled = true;
                    let _ = stdin.write_all(format!("{}\n", json!({"type":"cancel","id":id})).as_bytes()).await;
                    let _ = stdin.flush().await;
                    grace = Some(Box::pin(tokio::time::sleep(CANCEL_GRACE)));
                }
                _ = async { match grace.as_mut() { Some(g) => g.await, None => std::future::pending().await } } => {
                    kill_tree(&mut child).await;
                    sink(err_event("cancelled", "cancelled", None));
                    terminal = true;
                    break;
                }
                _ = &mut deadline => {
                    kill_tree(&mut child).await;
                    sink(err_event("internal", "connector timed out after 15 minutes", None));
                    terminal = true;
                    break;
                }
                Some(text) = rx.recv() => sink_log(text, &sink),
                line = lines.next() => match line {
                    Ok(Next::TooLong) => {
                        kill_tree(&mut child).await;
                        sink(err_event("internal", "connector output exceeded the 8 MB cap", None));
                        terminal = true;
                        break;
                    }
                    Ok(Next::Line(l)) => {
                        total += l.len();
                        if total > MAX_OUTPUT_BYTES {
                            kill_tree(&mut child).await;
                            sink(err_event("internal", "connector output exceeded the 8 MB cap", None));
                            terminal = true;
                            break;
                        }
                        match serde_json::from_str::<Event>(&l) {
                            Ok(ev) => {
                                let done = ev.is_terminal();
                                sink(json!({ "kind": "event", "event": ev }));
                                if done { terminal = true; break; }
                            }
                            Err(_) => sink(json!({ "kind": "log", "id": id, "text": format!("(non-protocol output) {}", l.chars().take(300).collect::<String>()) })),
                        }
                    }
                    _ => break,
                },
            }
        }
        // Flush any stderr that arrived last.
        while let Ok(text) = rx.try_recv() {
            sink_log(text, &sink);
        }
        if !terminal {
            let status = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
            let msg = match status {
                Ok(Ok(s)) => format!("connector exited without a result ({s})"),
                _ => "connector exited without a result".into(),
            };
            sink(err_event(
                if cancelled { "cancelled" } else { "internal" },
                &msg,
                None,
            ));
        }
        drop(stdin);
        if tokio::time::timeout(Duration::from_secs(2), child.wait())
            .await
            .is_err()
        {
            kill_tree(&mut child).await;
        }
        return Ok(());
    }
    sink(err_event("internal", "no stderr pipe", None));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_validated() {
        assert!(valid_id("local-claude-cli"));
        assert!(valid_id("echo"));
        assert!(!valid_id("Echo"));
        assert!(!valid_id("-x"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id(""));
    }

    #[test]
    fn entry_cannot_escape_the_connector_folder() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("c");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(root.path().join("outside.exe"), b"x").unwrap();
        std::fs::write(dir.join("inside.exe"), b"x").unwrap();
        assert!(resolve_entry(&dir, "../outside.exe").is_err());
        assert!(resolve_entry(&dir, "inside.exe").is_ok());
        assert!(resolve_entry(&dir, "missing").is_err());
    }

    #[test]
    fn hash_changes_when_any_file_in_the_folder_changes() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("connector.json"), b"{}").unwrap();
        std::fs::write(d.path().join("run.exe"), b"one").unwrap();
        let a = hash_connector(d.path(), b"{}").unwrap();
        assert_eq!(a, hash_connector(d.path(), b"{}").unwrap());
        assert_ne!(
            a,
            hash_connector(d.path(), b"{ }").unwrap(),
            "manifest bytes"
        );
        std::fs::write(d.path().join("run.exe"), b"two").unwrap();
        let b = hash_connector(d.path(), b"{}").unwrap();
        assert_ne!(a, b, "entry file");
        // a sibling library or script the connector might load
        std::fs::write(d.path().join("helper.dll"), b"x").unwrap();
        let c = hash_connector(d.path(), b"{}").unwrap();
        assert_ne!(b, c, "a new sibling file");
        std::fs::write(d.path().join("helper.dll"), b"y").unwrap();
        assert_ne!(
            c,
            hash_connector(d.path(), b"{}").unwrap(),
            "a changed sibling file"
        );
    }

    #[test]
    fn hash_ignores_cargo_intermediates_but_not_the_release_binary() {
        let d = tempfile::tempdir().unwrap();
        let rel = d.path().join("target/release");
        std::fs::create_dir_all(rel.join("deps")).unwrap();
        std::fs::write(rel.join("tool.exe"), b"bin").unwrap();
        let a = hash_connector(d.path(), b"{}").unwrap();
        std::fs::write(rel.join("deps/junk.rlib"), b"noise").unwrap();
        assert_eq!(a, hash_connector(d.path(), b"{}").unwrap());
        std::fs::write(rel.join("tool.exe"), b"changed").unwrap();
        assert_ne!(a, hash_connector(d.path(), b"{}").unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn hash_refuses_symlinks() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("real"), b"x").unwrap();
        std::os::unix::fs::symlink(d.path().join("real"), d.path().join("link")).unwrap();
        assert!(hash_connector(d.path(), b"{}")
            .unwrap_err()
            .contains("symbolic link"));
    }

    #[tokio::test]
    async fn capped_lines_split_normally() {
        let data: &[u8] = b"one\r\ntwo\nlast";
        let mut l = CappedLines::new(BufReader::with_capacity(4, data), 64);
        let mut got = vec![];
        loop {
            match l.next().await.unwrap() {
                Next::Line(s) => got.push(s),
                Next::Eof => break,
                Next::TooLong => panic!("too long"),
            }
        }
        assert_eq!(got, ["one", "two", "last"]);
    }

    #[tokio::test]
    async fn a_line_without_newline_is_cut_off_at_the_cap() {
        // 20 MB with no newline must stop at the cap instead of being buffered.
        let (mut tx, rx) = tokio::io::duplex(64 * 1024);
        let writer = tokio::spawn(async move {
            let chunk = vec![b'a'; 64 * 1024];
            for _ in 0..320 {
                if tx.write_all(&chunk).await.is_err() {
                    break;
                }
            }
        });
        let mut l = CappedLines::new(BufReader::new(rx), 1024 * 1024);
        assert!(matches!(l.next().await.unwrap(), Next::TooLong));
        assert!(
            l.buf.len() <= 1024 * 1024 + 64 * 1024,
            "buffered {}",
            l.buf.len()
        );
        drop(l);
        let _ = writer.await;
    }
}
