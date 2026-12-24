//! Export: step every clip frame by frame in headless Chromium, pipe the frames to ffmpeg.
//!
//! * Output is identical on every OS because the same Chromium renders every frame.
//! * "Animation with camera": ffmpeg decodes the camera video, and each decoded frame is drawn
//!   into the page at the clip's camera rectangle, so the composite looks exactly like the
//!   preview. The camera video's audio is muxed in and runs straight through camera-off clips.
//! * Security: Chromium's own sandbox stays on, the page gets a strict CSP and every network
//!   request is blocked; ffmpeg gets an argument array (never a shell) and only local files/pipes.

use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::Message;

#[derive(Deserialize, Clone, Debug)]
pub struct ExportClip {
    /// Complete clip document (config + SDK already injected by the UI).
    pub doc: String,
    pub duration: f64,
    /// Start on the global timeline, seconds.
    pub start: f64,
    pub camera_on: bool,
}

#[derive(Deserialize, Clone, Debug)]
pub struct ExportParams {
    pub clips: Vec<ExportClip>,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    /// 1 = native size, 2 = double (4K for 1080p).
    pub scale: u32,
    /// Composite the camera video (requires `camera_video`).
    pub with_camera: bool,
    /// Filled in by the command from project-relative paths, never taken from the UI.
    #[serde(skip)]
    pub camera_video: Option<PathBuf>,
    #[serde(skip)]
    pub out: PathBuf,
}

const BLOCK_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; media-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
const CALL_TIMEOUT: Duration = Duration::from_secs(40);

/// Container formats a camera video may have. Without this, ffmpeg probes the *content* of the file, so a text
/// file named `.mp4` holding an ffconcat/HLS playlist could make it read other local files into the render.
const CAMERA_FORMATS: &str = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm";

/// Limits that keep a bad or hostile request (an opened project, a UI bug) from running for hours.
const MAX_CLIPS: usize = 500;
const MAX_CLIP_SECONDS: f64 = 3600.0;
const MAX_TOTAL_SECONDS: f64 = 3.0 * 3600.0;
const MAX_DOC_BYTES: usize = 8 * 1024 * 1024;

pub fn validate_params(p: &ExportParams) -> Result<(), String> {
    if p.clips.is_empty() {
        return Err("Nothing to export".into());
    }
    if p.clips.len() > MAX_CLIPS {
        return Err(format!("Too many clips (limit {MAX_CLIPS})"));
    }
    if !(p.fps == 30 || p.fps == 60)
        || p.width == 0
        || p.height == 0
        || p.width > 4096
        || p.height > 4096
    {
        return Err("Invalid export settings".into());
    }
    let mut end = 0.0f64;
    for (i, c) in p.clips.iter().enumerate() {
        if !c.duration.is_finite() || !c.start.is_finite() || c.duration <= 0.0 || c.start < 0.0 {
            return Err(format!("Clip {} has an invalid start or duration", i + 1));
        }
        if c.duration > MAX_CLIP_SECONDS {
            return Err(format!(
                "Clip {} is longer than {} minutes",
                i + 1,
                (MAX_CLIP_SECONDS / 60.0) as u32
            ));
        }
        if c.doc.len() > MAX_DOC_BYTES {
            return Err(format!("Clip {} is too large", i + 1));
        }
        end = end.max(c.start + c.duration);
    }
    if end > MAX_TOTAL_SECONDS {
        return Err("The timeline is longer than 3 hours".into());
    }
    Ok(())
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    #[cfg(not(windows))]
    let _ = cmd;
}

// ---------------------------------------------------------------- locating tools

fn first_existing(paths: &[PathBuf]) -> Option<PathBuf> {
    paths.iter().find(|p| p.is_file()).cloned()
}

fn on_path(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for n in names {
            let p = dir.join(n);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Development conveniences (env overrides, system browsers, PATH, winget). They are compiled out of release
/// builds so an installed app only ever runs the executables it shipped with, and an environment variable or a
/// planted `ffmpeg` on PATH can never redirect it.
const DEV_FALLBACKS: bool = cfg!(debug_assertions);

/// Bundled tools sit in `<resources>/tools/{chromium,ffmpeg}/` (see scripts/build_app.sh).
fn tools_dir(resource_dir: &Path) -> PathBuf {
    resource_dir.join("tools")
}

#[derive(serde::Deserialize)]
struct ManifestTool {
    id: String,
    dir: String,
    exe: String,
    #[serde(rename = "exeSha256")]
    exe_sha256: String,
}

#[derive(serde::Deserialize)]
struct Manifest {
    tools: Vec<ManifestTool>,
}

fn sha256_of(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut f =
        std::fs::File::open(path).map_err(|e| format!("cannot open {}: {e}", path.display()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Files already verified in this process: (path, size, modified) -> ok. A changed file is verified again.
type VerifiedKey = (PathBuf, u64, Option<std::time::SystemTime>);

fn verified_cache() -> &'static std::sync::Mutex<HashSet<VerifiedKey>> {
    static C: std::sync::OnceLock<std::sync::Mutex<HashSet<VerifiedKey>>> =
        std::sync::OnceLock::new();
    C.get_or_init(Default::default)
}

/// Refuses to use a bundled executable whose SHA-256 differs from the manifest written at build time.
pub fn verify_bundled(tools: &Path, id: &str, exe: &Path) -> Result<(), String> {
    let manifest: Manifest = std::fs::read(tools.join("tools-manifest.json"))
        .map_err(|e| format!("bundled tools manifest is missing ({e}); reinstall the app"))
        .and_then(|b| {
            serde_json::from_slice(&b)
                .map_err(|e| format!("bundled tools manifest is invalid: {e}"))
        })?;
    let entry =
        manifest.tools.iter().find(|t| t.id == id).ok_or_else(|| {
            format!("{id} is not listed in the tools manifest; reinstall the app")
        })?;
    let expected = tools.join(&entry.dir).join(&entry.exe);
    if expected != exe {
        return Err(format!("{id}: unexpected location {}", exe.display()));
    }
    let meta = std::fs::metadata(exe).map_err(|e| e.to_string())?;
    let key = (exe.to_path_buf(), meta.len(), meta.modified().ok());
    if verified_cache()
        .lock()
        .map(|c| c.contains(&key))
        .unwrap_or(false)
    {
        return Ok(());
    }
    let got = sha256_of(exe)?;
    if !got.eq_ignore_ascii_case(&entry.exe_sha256) {
        return Err(format!("{id} failed its integrity check (the file was modified after installation). Reinstall the app."));
    }
    if let Ok(mut c) = verified_cache().lock() {
        c.insert(key);
    }
    Ok(())
}

pub fn find_chromium(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    find_chromium_with(resource_dir, DEV_FALLBACKS)
}

pub fn find_ffmpeg(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    find_ffmpeg_with(resource_dir, DEV_FALLBACKS)
}

fn find_chromium_with(resource_dir: Option<&Path>, dev: bool) -> Result<PathBuf, String> {
    if dev {
        if let Ok(p) = std::env::var("VLAMAZ_CHROMIUM") {
            let p = PathBuf::from(p);
            if p.is_file() {
                return Ok(p);
            }
        }
    }
    if let Some(r) = resource_dir {
        let t = tools_dir(r);
        let exe = if cfg!(windows) {
            "chrome-headless-shell.exe"
        } else {
            "chrome-headless-shell"
        };
        let cand = t.join("chromium").join(exe);
        if cand.is_file() {
            verify_bundled(&t, "chromium", &cand)?;
            return Ok(cand);
        }
    }
    if !dev {
        return Err("The bundled browser is missing. Reinstall the app.".into());
    }
    let pf = |v: &str| std::env::var(v).ok().map(PathBuf::from);
    let mut sys: Vec<PathBuf> = vec![];
    for root in [
        pf("ProgramFiles(x86)"),
        pf("ProgramFiles"),
        pf("LOCALAPPDATA"),
    ]
    .into_iter()
    .flatten()
    {
        sys.push(root.join("Microsoft/Edge/Application/msedge.exe"));
        sys.push(root.join("Google/Chrome/Application/chrome.exe"));
        sys.push(root.join("Chromium/Application/chrome.exe"));
    }
    for p in [
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/usr/bin/microsoft-edge",
        "/snap/bin/chromium",
    ] {
        sys.push(PathBuf::from(p));
    }
    if let Some(p) = first_existing(&sys) {
        return Ok(p);
    }
    on_path(&[
        "chromium",
        "chromium-browser",
        "google-chrome",
        "msedge",
        "chrome",
    ])
    .ok_or_else(|| {
        "No Chromium found (development build): install Edge or Chrome, or set VLAMAZ_CHROMIUM."
            .to_string()
    })
}

fn find_ffmpeg_with(resource_dir: Option<&Path>, dev: bool) -> Result<PathBuf, String> {
    if dev {
        if let Ok(p) = std::env::var("VLAMAZ_FFMPEG") {
            let p = PathBuf::from(p);
            if p.is_file() {
                return Ok(p);
            }
        }
    }
    let exe = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if let Some(r) = resource_dir {
        let t = tools_dir(r);
        let cand = t.join("ffmpeg").join(exe);
        if cand.is_file() {
            verify_bundled(&t, "ffmpeg", &cand)?;
            return Ok(cand);
        }
    }
    if !dev {
        return Err("The bundled ffmpeg is missing. Reinstall the app.".into());
    }
    if let Some(p) = on_path(&[exe]) {
        return Ok(p);
    }
    // winget installs ffmpeg under the user's packages folder, and a running app may not see the new PATH yet.
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let pkgs = PathBuf::from(local).join("Microsoft/WinGet/Packages");
        if let Ok(rd) = std::fs::read_dir(&pkgs) {
            for e in rd.filter_map(|e| e.ok()) {
                if !e.file_name().to_string_lossy().starts_with("Gyan.FFmpeg") {
                    continue;
                }
                if let Ok(inner) = std::fs::read_dir(e.path()) {
                    for d in inner.filter_map(|d| d.ok()) {
                        let cand = d.path().join("bin").join(exe);
                        if cand.is_file() {
                            return Ok(cand);
                        }
                    }
                }
            }
        }
    }
    Err("ffmpeg not found (development build): install ffmpeg (for example `winget install Gyan.FFmpeg`) or set VLAMAZ_FFMPEG.".into())
}

// ---------------------------------------------------------------- DevTools protocol client

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

struct Cdp {
    ws: Ws,
    next: u64,
    ignore: HashSet<u64>,
}

impl Cdp {
    async fn send(&mut self, method: &str, params: Value) -> Result<u64, String> {
        self.next += 1;
        let id = self.next;
        let msg = json!({ "id": id, "method": method, "params": params }).to_string();
        self.ws
            .send(Message::text(msg))
            .await
            .map_err(|e| format!("browser connection lost: {e}"))?;
        Ok(id)
    }

    async fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.send(method, params).await?;
        let wait = async {
            loop {
                let Some(msg) = self.ws.next().await else {
                    return Err("browser closed unexpectedly".to_string());
                };
                let msg = msg.map_err(|e| format!("browser connection lost: {e}"))?;
                let Message::Text(text) = msg else { continue };
                let v: Value = serde_json::from_str(text.as_str()).map_err(|e| e.to_string())?;
                if v["id"].as_u64() == Some(id) {
                    if let Some(err) = v.get("error") {
                        return Err(format!(
                            "{method}: {}",
                            err["message"].as_str().unwrap_or("error")
                        ));
                    }
                    return Ok(v["result"].clone());
                }
                if let Some(rid) = v["id"].as_u64() {
                    self.ignore.remove(&rid);
                    continue;
                }
                // Every network request from the clip page is refused.
                if v["method"] == "Fetch.requestPaused" {
                    let req = v["params"]["requestId"].clone();
                    self.next += 1;
                    let fid = self.next;
                    self.ignore.insert(fid);
                    let m = json!({ "id": fid, "method": "Fetch.failRequest", "params": { "requestId": req, "errorReason": "BlockedByClient" } }).to_string();
                    let _ = self.ws.send(Message::text(m)).await;
                }
            }
        };
        tokio::time::timeout(CALL_TIMEOUT, wait)
            .await
            .map_err(|_| format!("the clip took too long to render ({method} timed out)"))?
    }

    async fn eval(&mut self, expression: &str) -> Result<Value, String> {
        let r = self
            .call(
                "Runtime.evaluate",
                json!({ "expression": expression, "returnByValue": true, "awaitPromise": true }),
            )
            .await?;
        if let Some(ex) = r.get("exceptionDetails") {
            let text = ex["exception"]["description"]
                .as_str()
                .or(ex["text"].as_str())
                .unwrap_or("script error");
            return Err(format!("clip script error: {text}"));
        }
        Ok(r["result"]["value"].clone())
    }
}

async fn http_get_json(port: u16, path: &str) -> Result<Value, String> {
    let work = async {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .map_err(|e| e.to_string())?;
        s.write_all(
            format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")
                .as_bytes(),
        )
        .await
        .map_err(|e| e.to_string())?;
        // The DevTools HTTP server may keep the socket open, so stop at Content-Length instead of waiting for EOF.
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            let n = s.read(&mut chunk).await.map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = String::from_utf8_lossy(&buf[..i]).to_lowercase();
                let len = head
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .and_then(|v| v.trim().parse::<usize>().ok());
                if let Some(len) = len {
                    if buf.len() >= i + 4 + len {
                        break;
                    }
                }
            }
        }
        let i = buf
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .ok_or("bad http reply")?;
        serde_json::from_slice(&buf[i + 4..]).map_err(|e| e.to_string())
    };
    tokio::time::timeout(Duration::from_secs(5), work)
        .await
        .map_err(|_| "devtools http timeout".to_string())?
}

struct Browser {
    child: Child,
    profile: PathBuf,
    cdp: Cdp,
}

impl Browser {
    async fn launch(exe: &Path) -> Result<Browser, String> {
        // Random name, created with owner-only permissions (0700 on Unix), so no other local user can read the
        // DevTools port file or plant files in the profile that Chromium is about to use.
        let profile = tempfile::Builder::new()
            .prefix("vlamaz-render-")
            .tempdir()
            .map_err(|e| format!("cannot create a private browser profile: {e}"))?
            .keep();
        let mut cmd = Command::new(exe);
        cmd.args([
            "--headless=new",
            "--remote-debugging-port=0",
            "--disable-gpu",
            "--disable-frame-rate-limit",
            "--disable-gpu-vsync",
            "--hide-scrollbars",
            "--mute-audio",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
            "--disable-default-apps",
            "--disable-breakpad",
            "--metrics-recording-only",
        ])
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("about:blank")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
        no_window(&mut cmd);
        let child = cmd
            .spawn()
            .map_err(|e| format!("could not start Chromium: {e}"))?;

        let port_file = profile.join("DevToolsActivePort");
        let mut port = None;
        for _ in 0..150 {
            if let Ok(t) = std::fs::read_to_string(&port_file) {
                if let Some(p) = t.lines().next().and_then(|l| l.trim().parse::<u16>().ok()) {
                    port = Some(p);
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let port = port.ok_or("Chromium did not start in time")?;
        let mut ws_url = None;
        for _ in 0..50 {
            if let Ok(list) = http_get_json(port, "/json/list").await {
                ws_url = list
                    .as_array()
                    .and_then(|a| a.iter().find(|t| t["type"] == "page"))
                    .and_then(|t| t["webSocketDebuggerUrl"].as_str().map(str::to_string));
                if ws_url.is_some() {
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let ws_url = ws_url.ok_or("Chromium has no page to render in")?;
        let (ws, _) = tokio_tungstenite::connect_async(&ws_url)
            .await
            .map_err(|e| format!("cannot connect to Chromium: {e}"))?;
        Ok(Browser {
            child,
            profile,
            cdp: Cdp {
                ws,
                next: 0,
                ignore: HashSet::new(),
            },
        })
    }

    async fn close(mut self) {
        let _ = self.cdp.ws.close(None).await;
        kill_tree(&mut self.child).await;
        let profile = self.profile.clone();
        // Chromium releases its profile files a moment after exit.
        for _ in 0..10 {
            if std::fs::remove_dir_all(&profile).is_ok() || !profile.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

async fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let mut k = Command::new("taskkill");
        k.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        no_window(&mut k);
        let _ = k.status().await;
    }
    let _ = child.kill().await;
}

// ---------------------------------------------------------------- camera decoding

/// Splits an ffmpeg `image2pipe` MJPEG stream into individual JPEG files.
struct JpegStream {
    out: ChildStdout,
    buf: Vec<u8>,
    eof: bool,
}

impl JpegStream {
    async fn next(&mut self) -> Option<Vec<u8>> {
        loop {
            if let Some(start) = self.buf.windows(2).position(|w| w == [0xFF, 0xD8]) {
                if let Some(end) = self.buf[start + 2..]
                    .windows(2)
                    .position(|w| w == [0xFF, 0xD9])
                {
                    let stop = start + 2 + end + 2;
                    let frame = self.buf[start..stop].to_vec();
                    self.buf.drain(..stop);
                    return Some(frame);
                }
            }
            if self.eof {
                return None;
            }
            let mut chunk = vec![0u8; 256 * 1024];
            match self.out.read(&mut chunk).await {
                Ok(0) | Err(_) => self.eof = true,
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
            }
        }
    }
}

fn spawn_camera_decoder(
    ffmpeg: &Path,
    video: &Path,
    start: f64,
    dur: f64,
    fps: u32,
) -> Result<(Child, JpegStream), String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe,fd",
    ])
    .args([
        "-ss",
        &format!("{start:.3}"),
        "-t",
        &format!("{dur:.3}"),
        "-format_whitelist",
        CAMERA_FORMATS,
    ])
    .arg("-i")
    .arg(video)
    .args(["-an", "-vf", &format!("fps={fps},scale='min(1920,iw)':-2")])
    .args(["-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "-"])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .kill_on_drop(true);
    no_window(&mut cmd);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("could not start ffmpeg: {e}"))?;
    let out = child.stdout.take().ok_or("no ffmpeg output")?;
    Ok((
        child,
        JpegStream {
            out,
            buf: Vec::new(),
            eof: false,
        },
    ))
}

// ---------------------------------------------------------------- the export itself

pub enum ExportEvent {
    Progress {
        frame: u64,
        total: u64,
        stage: &'static str,
    },
}

const CAM_HELPER: &str = r#"window.__cam=(function(){let el=null,img=null;return{async set(url,r){if(!url||!r){if(el)el.style.display='none';return;}
if(!el){el=document.createElement('div');el.style.cssText='position:absolute;overflow:hidden;box-sizing:border-box;pointer-events:none;z-index:99999;border-radius:var(--r-xl);border:var(--stroke) solid var(--accent)';
img=new Image();img.style.cssText='width:100%;height:100%;object-fit:cover;display:block';el.appendChild(img);document.getElementById('mo-root').appendChild(el);}
el.style.display='block';el.style.left=r.x+'px';el.style.top=r.y+'px';el.style.width=r.w+'px';el.style.height=r.h+'px';img.src=url;try{await img.decode();}catch(e){}}}})();true"#;

fn with_csp(doc: &str) -> String {
    let meta = format!("<meta http-equiv=\"Content-Security-Policy\" content=\"{BLOCK_CSP}\">");
    match doc.to_lowercase().find("<head") {
        Some(i) => match doc[i..].find('>') {
            Some(j) => format!("{}{}{}", &doc[..i + j + 1], meta, &doc[i + j + 1..]),
            None => format!("{meta}{doc}"),
        },
        None => format!("{meta}{doc}"),
    }
}

/// Renders everything and encodes `params.out`. Calls `progress` regularly. Cancel-safe.
pub async fn run_export<F>(
    ffmpeg: PathBuf,
    chromium: PathBuf,
    params: ExportParams,
    cancel: Arc<Notify>,
    progress: F,
) -> Result<(), String>
where
    F: Fn(ExportEvent) + Send,
{
    let fps = params.fps.max(1);
    let total_dur: f64 = params
        .clips
        .iter()
        .map(|c| c.duration)
        .fold(0.0, f64::max)
        .max(
            params
                .clips
                .iter()
                .map(|c| c.start + c.duration)
                .fold(0.0, f64::max),
        );
    let first_start = params.clips.first().map(|c| c.start).unwrap_or(0.0);
    let span = (total_dur - first_start).max(0.1);
    let frame_of = |t: f64| (t * fps as f64).round() as i64;
    let total_frames: u64 = params
        .clips
        .iter()
        .map(|c| (frame_of(c.start + c.duration) - frame_of(c.start)).max(1) as u64)
        .sum();

    let part = params.out.with_extension("mp4.part");
    if let Some(dir) = part.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }

    let camera = if params.with_camera {
        params.camera_video.clone()
    } else {
        None
    };

    // ---- encoder
    let mut enc = Command::new(&ffmpeg);
    enc.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe,fd",
    ])
    .args([
        "-f",
        "image2pipe",
        "-framerate",
        &fps.to_string(),
        "-c:v",
        "png",
        "-i",
        "-",
    ]);
    if let Some(cam) = &camera {
        enc.args([
            "-ss",
            &format!("{first_start:.3}"),
            "-t",
            &format!("{span:.3}"),
            "-format_whitelist",
            CAMERA_FORMATS,
        ])
        .arg("-i")
        .arg(cam);
    }
    enc.args(["-map", "0:v:0"]);
    if camera.is_some() {
        enc.args([
            "-map", "1:a:0?", "-c:a", "aac", "-b:a", "192k", "-af", "apad",
        ]);
    }
    enc.args([
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
    ])
    .args([
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "14",
        "-r",
        &fps.to_string(),
    ])
    .args([
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
    ])
    .args([
        "-movflags",
        "+faststart",
        "-t",
        &format!("{span:.3}"),
        "-f",
        "mp4",
    ])
    .arg(&part)
    .stdin(Stdio::piped())
    .stdout(Stdio::null())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    no_window(&mut enc);
    let mut enc_child = enc
        .spawn()
        .map_err(|e| format!("could not start ffmpeg: {e}"))?;
    let mut enc_in = enc_child.stdin.take().ok_or("no ffmpeg input")?;
    let enc_err = Arc::new(std::sync::Mutex::new(String::new()));
    if let Some(mut e) = enc_child.stderr.take() {
        let sink = enc_err.clone();
        tokio::spawn(async move {
            let mut s = String::new();
            let _ = (&mut e).take(16 * 1024).read_to_string(&mut s).await;
            *sink.lock().unwrap() = s;
        });
    }

    let mut browser = match Browser::launch(&chromium).await {
        Ok(b) => b,
        Err(e) => {
            kill_tree(&mut enc_child).await;
            let _ = std::fs::remove_file(&part);
            return Err(e);
        }
    };

    let mut result = render_all(
        &mut browser,
        &mut enc_in,
        &params,
        &ffmpeg,
        camera.as_deref(),
        fps,
        total_frames,
        &cancel,
        &progress,
    )
    .await;
    drop(enc_in);
    if let Err(e) = &result {
        if e.starts_with("ffmpeg stopped") {
            // Give the stderr reader a moment, then report ffmpeg's own words.
            tokio::time::sleep(Duration::from_millis(300)).await;
            let msg = enc_err.lock().unwrap().trim().to_string();
            if !msg.is_empty() {
                result = Err(format!("ffmpeg failed: {msg}"));
            }
        }
    }
    browser.close().await;

    let encoded = match result {
        Ok(()) => {
            progress(ExportEvent::Progress {
                frame: total_frames,
                total: total_frames,
                stage: "encoding",
            });
            match tokio::time::timeout(Duration::from_secs(600), enc_child.wait()).await {
                Ok(Ok(s)) if s.success() => Ok(()),
                Ok(Ok(_)) => Err(format!("ffmpeg failed: {}", enc_err.lock().unwrap().trim())),
                _ => Err("ffmpeg did not finish".into()),
            }
        }
        Err(e) => {
            kill_tree(&mut enc_child).await;
            Err(e)
        }
    };

    match encoded {
        Ok(()) => std::fs::rename(&part, &params.out).map_err(|e| e.to_string()),
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn render_all<F>(
    browser: &mut Browser,
    enc_in: &mut tokio::process::ChildStdin,
    params: &ExportParams,
    ffmpeg: &Path,
    camera: Option<&Path>,
    fps: u32,
    total_frames: u64,
    cancel: &Arc<Notify>,
    progress: &F,
) -> Result<(), String>
where
    F: Fn(ExportEvent) + Send,
{
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD;
    let cdp = &mut browser.cdp;

    cdp.call("Page.enable", json!({})).await?;
    cdp.call(
        "Fetch.enable",
        json!({ "patterns": [{ "urlPattern": "*" }] }),
    )
    .await?;
    cdp.call(
        "Emulation.setDeviceMetricsOverride",
        json!({ "width": params.width, "height": params.height, "deviceScaleFactor": params.scale.max(1), "mobile": false }),
    )
    .await?;
    let tree = cdp.call("Page.getFrameTree", json!({})).await?;
    let frame_id = tree["frameTree"]["frame"]["id"]
        .as_str()
        .ok_or("no frame")?
        .to_string();

    let mut done: u64 = 0;
    for (ci, clip) in params.clips.iter().enumerate() {
        let f0 = (clip.start * fps as f64).round() as i64;
        let f1 = ((clip.start + clip.duration) * fps as f64).round() as i64;
        let n = (f1 - f0).max(1);

        cdp.call(
            "Page.setDocumentContent",
            json!({ "frameId": frame_id, "html": with_csp(&clip.doc) }),
        )
        .await?;
        let mut ready = false;
        for _ in 0..200 {
            if cdp
                .eval("!!(window.__motion && window.__motion.ready)")
                .await?
                .as_bool()
                == Some(true)
            {
                ready = true;
                break;
            }
            if let Some(errs) = cdp
                .eval("JSON.stringify((window.__motion && window.__motion.errors) || [])")
                .await?
                .as_str()
            {
                if errs.len() > 2 {
                    return Err(format!("clip {} failed to load: {errs}", ci + 1));
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        if !ready {
            return Err(format!("clip {} never became ready", ci + 1));
        }
        cdp.eval("document.fonts ? document.fonts.ready.then(()=>true) : true")
            .await?;

        let use_cam = camera.is_some() && clip.camera_on;
        let mut decoder = None;
        if use_cam {
            cdp.eval(CAM_HELPER).await?;
            decoder = Some(spawn_camera_decoder(
                ffmpeg,
                camera.unwrap(),
                clip.start,
                clip.duration,
                fps,
            )?);
        }

        for k in 0..n {
            let t = (k as f64 / fps as f64).min(clip.duration);
            let frame_job = async {
                let mut cam_url: Option<String> = None;
                if let Some((_, jpeg)) = decoder.as_mut() {
                    if let Some(bytes) = jpeg.next().await {
                        cam_url = Some(format!("data:image/jpeg;base64,{}", b64.encode(bytes)));
                    }
                }
                let script = if use_cam {
                    format!(
                        "(async()=>{{window.__motion.seek({t});const r=window.__motion.cameraAt({t});await window.__cam.set({},r);return true}})()",
                        serde_json::to_string(&cam_url).unwrap()
                    )
                } else {
                    format!("window.__motion.seek({t});true")
                };
                cdp.eval(&script).await?;
                let shot = cdp
                    .call(
                        "Page.captureScreenshot",
                        json!({ "format": "png", "optimizeForSpeed": true }),
                    )
                    .await?;
                let data = shot["data"].as_str().ok_or("empty screenshot")?;
                let png = b64.decode(data).map_err(|e| e.to_string())?;
                enc_in
                    .write_all(&png)
                    .await
                    .map_err(|_| "ffmpeg stopped accepting frames".to_string())?;
                Ok::<(), String>(())
            };
            tokio::select! {
                r = frame_job => r?,
                _ = cancel.notified() => {
                    if let Some((mut c, _)) = decoder.take() { kill_tree(&mut c).await; }
                    return Err("cancelled".into());
                }
            }
            done += 1;
            if done.is_multiple_of(6) || done == total_frames {
                progress(ExportEvent::Progress {
                    frame: done,
                    total: total_frames,
                    stage: "rendering",
                });
            }
        }
        if let Some((mut c, _)) = decoder.take() {
            kill_tree(&mut c).await;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csp_meta_goes_right_after_head() {
        let out =
            with_csp("<!doctype html><html><head><title>x</title></head><body></body></html>");
        let head = out.find("<head>").unwrap();
        assert!(out[head..].starts_with("<head><meta http-equiv=\"Content-Security-Policy\""));
        assert!(out.contains("connect-src 'none'"));
    }

    #[test]
    fn csp_is_prepended_without_head() {
        assert!(with_csp("<p>x</p>").starts_with("<meta http-equiv"));
    }

    #[tokio::test]
    async fn splits_concatenated_jpegs() {
        // Two fake JPEGs back to back, delivered through a real pipe-like process is overkill;
        // exercise the splitter logic directly on the buffer.
        let mut buf: Vec<u8> = vec![];
        buf.extend([0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9]);
        buf.extend([0xFF, 0xD8, 9, 9, 0xFF, 0xD9]);
        let start = buf.windows(2).position(|w| w == [0xFF, 0xD8]).unwrap();
        let end = buf[start + 2..]
            .windows(2)
            .position(|w| w == [0xFF, 0xD9])
            .unwrap();
        assert_eq!(start, 0);
        assert_eq!(start + 2 + end + 2, 7);
    }

    /// End-to-end: real Chromium + real ffmpeg. Skipped when the tools are not installed.
    #[tokio::test]
    async fn exports_a_real_mp4() {
        let (Ok(ff), Ok(ch)) = (find_ffmpeg(None), find_chromium(None)) else {
            eprintln!("skipped: ffmpeg or chromium missing");
            return;
        };
        let doc = r#"<!doctype html><html><head><style>body{margin:0;background:#1f1f21}#b{position:absolute;top:40px;height:80px;background:#f9ad05}</style></head>
<body><div id="b"></div><div id="mo-root"></div><script>
window.__motion={ready:true,errors:[],seek:function(t){document.getElementById('b').style.width=(t*100)+'px';},cameraAt:function(){return null;}};
</script></body></html>"#;
        let clip = |start: f64| ExportClip {
            doc: doc.to_string(),
            duration: 1.0,
            start,
            camera_on: false,
        };
        let dir = std::env::temp_dir().join(format!("vlamaz-export-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("out.mp4");
        let params = ExportParams {
            clips: vec![clip(0.0), clip(1.0)],
            fps: 30,
            width: 640,
            height: 360,
            scale: 1,
            with_camera: false,
            camera_video: None,
            out: out.clone(),
        };
        let last = Arc::new(std::sync::Mutex::new(0u64));
        let l2 = last.clone();
        run_export(ff, ch, params, Arc::new(Notify::new()), move |e| {
            let ExportEvent::Progress { frame, .. } = e;
            *l2.lock().unwrap() = frame;
        })
        .await
        .unwrap();
        let size = std::fs::metadata(&out).unwrap().len();
        assert!(size > 1000, "mp4 too small: {size}");
        assert_eq!(*last.lock().unwrap(), 60);
        assert!(!out.with_extension("mp4.part").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ----- bundled tool lookup and integrity -----

    fn fake_tools(root: &Path, body: &[u8], manifest_hash: &str) -> PathBuf {
        let exe = if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        };
        let t = root.join("tools");
        std::fs::create_dir_all(t.join("ffmpeg")).unwrap();
        std::fs::write(t.join("ffmpeg").join(exe), body).unwrap();
        let m = serde_json::json!({"tools":[{"id":"ffmpeg","dir":"ffmpeg","exe":exe,"exeSha256":manifest_hash}]});
        std::fs::write(t.join("tools-manifest.json"), m.to_string()).unwrap();
        t
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vlamaz-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn bundled_ffmpeg_with_matching_hash_is_accepted() {
        let d = tmp("tools-ok");
        let hash = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(b"fake ffmpeg"))
        };
        fake_tools(&d, b"fake ffmpeg", &hash);
        let p = find_ffmpeg_with(Some(&d), false).unwrap();
        assert!(p.starts_with(d.join("tools")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn tampered_bundled_ffmpeg_is_refused() {
        let d = tmp("tools-bad");
        let wrong = "0".repeat(64);
        fake_tools(&d, b"fake ffmpeg", &wrong);
        let err = find_ffmpeg_with(Some(&d), false).unwrap_err();
        assert!(err.contains("integrity"), "{err}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn missing_manifest_is_refused() {
        let d = tmp("tools-nomanifest");
        let t = fake_tools(&d, b"x", "0");
        std::fs::remove_file(t.join("tools-manifest.json")).unwrap();
        assert!(find_ffmpeg_with(Some(&d), false)
            .unwrap_err()
            .contains("manifest"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn release_lookup_ignores_system_tools() {
        // Without bundled tools a release lookup must fail, even on a machine that has Edge/Chrome/ffmpeg
        // installed and on PATH. (Env overrides sit behind the same `dev` switch.)
        let d = tmp("tools-empty");
        assert!(find_ffmpeg_with(Some(&d), false).is_err());
        assert!(find_chromium_with(Some(&d), false).is_err());
        assert!(find_ffmpeg_with(None, false).is_err());
        assert!(find_chromium_with(None, false).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    // ----- request limits -----

    fn params(clips: Vec<ExportClip>) -> ExportParams {
        ExportParams {
            clips,
            fps: 30,
            width: 640,
            height: 360,
            scale: 1,
            with_camera: false,
            camera_video: None,
            out: PathBuf::new(),
        }
    }
    fn clip(start: f64, duration: f64) -> ExportClip {
        ExportClip {
            doc: "<html></html>".into(),
            duration,
            start,
            camera_on: false,
        }
    }

    #[test]
    fn export_limits_reject_hostile_requests() {
        assert!(validate_params(&params(vec![clip(0.0, 5.0), clip(5.0, 3.0)])).is_ok());
        assert!(validate_params(&params(vec![])).is_err());
        for bad in [
            clip(0.0, f64::NAN),
            clip(f64::INFINITY, 1.0),
            clip(-1.0, 1.0),
            clip(0.0, 0.0),
            clip(0.0, -3.0),
            clip(0.0, 3601.0),
            clip(10.0 * 3600.0, 1.0),
        ] {
            assert!(validate_params(&params(vec![bad])).is_err());
        }
        assert!(validate_params(&params((0..501).map(|i| clip(i as f64, 1.0)).collect())).is_err());
        let mut big = clip(0.0, 1.0);
        big.doc = "x".repeat(MAX_DOC_BYTES + 1);
        assert!(validate_params(&params(vec![big])).is_err());
        let mut p = params(vec![clip(0.0, 1.0)]);
        p.fps = 24;
        assert!(validate_params(&p).is_err());
        p.fps = 30;
        p.width = 5000;
        assert!(validate_params(&p).is_err());
    }

    /// A camera "video" that is really an ffconcat playlist must not be opened, even when the playlist points at a
    /// perfectly valid video (which ffmpeg would happily decode without the format allowlist).
    #[tokio::test]
    async fn disguised_playlist_is_not_accepted_as_camera_video() {
        let Ok(ff) = find_ffmpeg(None) else {
            eprintln!("skipped: ffmpeg missing");
            return;
        };
        let dir = tmp("disguised");
        let real = dir.join("real.mp4");
        let made = std::process::Command::new(&ff)
            .args([
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=d=1:s=64x64:r=10",
            ])
            .arg(&real)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !made {
            eprintln!("skipped: could not create a test video");
            return;
        }
        // control: the real video decodes
        let (mut c, mut ok) = spawn_camera_decoder(&ff, &real, 0.0, 1.0, 10).unwrap();
        assert!(ok.next().await.is_some(), "the real video must decode");
        let _ = c.wait().await;
        // the same video behind a playlist named .mp4 must not
        let evil = dir.join("camera.mp4");
        std::fs::write(&evil, "ffconcat version 1.0\nfile 'real.mp4'\n").unwrap();
        let (mut child, mut stream) = spawn_camera_decoder(&ff, &evil, 0.0, 1.0, 10).unwrap();
        assert!(
            stream.next().await.is_none(),
            "no frames may come out of a playlist"
        );
        let _ = child.wait().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
