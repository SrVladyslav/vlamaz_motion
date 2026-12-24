//! Dictation: speech models and the `whisper-cli` sidecar.
//!
//! * The webview records and cuts the microphone into short 16 kHz WAV chunks; `transcribe` runs the bundled,
//!   hash-verified `whisper-cli` on one chunk at a time (an argument array, never a shell) and returns the text.
//!   Nothing leaves the machine.
//! * Speech models are big (0.03 to 1 GB), so they are not bundled. They come from a fixed catalog below: the
//!   webview can only name a catalog id, never a URL or a path. A download is streamed to a `.part` file,
//!   checked against the pinned size and SHA-256, and only then renamed into place.

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// Hugging Face commit the hashes below were read from. Pinned so the files cannot change under us.
const REVISION: &str = "5359861c739e955e79d9a303bcbc70fb988958b1";

pub struct ModelSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub file: &'static str,
    pub size: u64,
    pub sha256: &'static str,
    /// False for an English-only build (`.en`). Every model below is a multilingual one.
    pub multilingual: bool,
}

pub const DEFAULT_MODEL: &str = "medium";

/// Quantized (q5) multilingual models: close to full precision, a third of the size, faster on a CPU.
pub const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "tiny",
        label: "Tiny",
        file: "ggml-tiny-q5_1.bin",
        size: 32_152_673,
        sha256: "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7",
        multilingual: true,
    },
    ModelSpec {
        id: "base",
        label: "Base",
        file: "ggml-base-q5_1.bin",
        size: 59_707_625,
        sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
        multilingual: true,
    },
    ModelSpec {
        id: "small",
        label: "Small",
        file: "ggml-small-q5_1.bin",
        size: 190_085_487,
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
        multilingual: true,
    },
    ModelSpec {
        id: "medium",
        label: "Medium",
        file: "ggml-medium-q5_0.bin",
        size: 539_212_467,
        sha256: "19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f",
        multilingual: true,
    },
    ModelSpec {
        id: "large-v3-turbo",
        label: "Large v3 Turbo",
        file: "ggml-large-v3-turbo-q5_0.bin",
        size: 574_041_195,
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
        multilingual: true,
    },
    ModelSpec {
        id: "large-v3",
        label: "Large v3",
        file: "ggml-large-v3-q5_0.bin",
        size: 1_081_140_203,
        sha256: "d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1",
        multilingual: true,
    },
];

pub fn spec(id: &str) -> Result<&'static ModelSpec, String> {
    CATALOG
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| "unknown speech model".to_string())
}

fn url(spec: &ModelSpec) -> String {
    format!(
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/{REVISION}/{}",
        spec.file
    )
}

pub fn model_path(dir: &Path, spec: &ModelSpec) -> PathBuf {
    dir.join(spec.file)
}

fn part_path(dir: &Path, spec: &ModelSpec) -> PathBuf {
    dir.join(format!("{}.part", spec.file))
}

/// Downloaded means the file exists with exactly the pinned size (it was hash-checked when it was installed).
pub fn is_downloaded(dir: &Path, spec: &ModelSpec) -> bool {
    std::fs::metadata(model_path(dir, spec))
        .map(|m| m.is_file() && m.len() == spec.size)
        .unwrap_or(false)
}

/// The model dictation uses: the user's choice if it is on disk, else the default, else any downloaded one.
pub fn effective_model(dir: &Path, selected: Option<&str>) -> Option<&'static ModelSpec> {
    let ok = |id: &str| spec(id).ok().filter(|s| is_downloaded(dir, s));
    selected
        .and_then(ok)
        .or_else(|| ok(DEFAULT_MODEL))
        .or_else(|| CATALOG.iter().find(|s| is_downloaded(dir, s)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: &'static str,
    pub label: &'static str,
    pub file: &'static str,
    pub size_bytes: u64,
    pub downloaded: bool,
    pub selected: bool,
    pub is_default: bool,
    pub multilingual: bool,
}

pub fn list(dir: &Path, selected: Option<&str>) -> Vec<ModelStatus> {
    let current = effective_model(dir, selected).map(|s| s.id);
    CATALOG
        .iter()
        .map(|s| ModelStatus {
            id: s.id,
            label: s.label,
            file: s.file,
            size_bytes: s.size,
            downloaded: is_downloaded(dir, s),
            selected: current == Some(s.id),
            is_default: s.id == DEFAULT_MODEL,
            multilingual: s.multilingual,
        })
        .collect()
}

pub fn delete(dir: &Path, id: &str) -> Result<(), String> {
    let s = spec(id)?;
    for p in [model_path(dir, s), part_path(dir, s)] {
        match std::fs::remove_file(&p) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("cannot delete {}: {e}", s.file)),
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- download

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEvent {
    pub id: String,
    /// "progress" | "done" | "error" | "cancelled"
    pub state: &'static str,
    pub done: u64,
    pub total: u64,
    pub error: Option<String>,
}

/// Checks a finished `.part` file against the pinned size and hash and moves it into place. On any mismatch the
/// partial file is deleted and nothing is installed.
fn install(
    part: &Path,
    dest: &Path,
    spec: &ModelSpec,
    got_size: u64,
    got_sha: &str,
) -> Result<(), String> {
    if got_size != spec.size || !got_sha.eq_ignore_ascii_case(spec.sha256) {
        let _ = std::fs::remove_file(part);
        return Err(format!(
            "The downloaded {} file is damaged (checksum mismatch). It was deleted; try again.",
            spec.label
        ));
    }
    let _ = std::fs::remove_file(dest);
    std::fs::rename(part, dest).map_err(|e| {
        let _ = std::fs::remove_file(part);
        format!("cannot save the model: {e}")
    })
}

/// Downloads one catalog model. `on_progress(done, total)` is called a few times a second. Returns `Ok(false)` if
/// the user cancelled (the partial file is removed).
pub async fn download<F: Fn(u64, u64)>(
    dir: &Path,
    id: &str,
    cancel: &AtomicBool,
    on_progress: F,
) -> Result<bool, String> {
    let s = spec(id)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = part_path(dir, s);
    let dest = model_path(dir, s);
    let result = download_inner(s, &part, &dest, cancel, &on_progress).await;
    if !matches!(result, Ok(true)) {
        let _ = std::fs::remove_file(&part);
    }
    result
}

async fn download_inner<F: Fn(u64, u64)>(
    s: &ModelSpec,
    part: &Path,
    dest: &Path,
    cancel: &AtomicBool,
    on_progress: &F,
) -> Result<bool, String> {
    let client = reqwest::Client::builder()
        .user_agent("vlamaz-motion")
        .connect_timeout(Duration::from_secs(20))
        // Only follow redirects that stay on https (Hugging Face hands the file to its CDN).
        .redirect(reqwest::redirect::Policy::custom(|a| {
            if a.url().scheme() == "https" && a.previous().len() < 6 {
                a.follow()
            } else {
                a.error("refusing a redirect to a non-https address")
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(url(s))
        .send()
        .await
        .map_err(|e| format!("cannot reach the download server: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("the download server answered {}", resp.status()));
    }
    let mut file = tokio::fs::File::create(part)
        .await
        .map_err(|e| format!("cannot write the model file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut done: u64 = 0;
    let mut last = Instant::now();
    let mut stream = resp.bytes_stream();
    on_progress(0, s.size);
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(false);
        }
        let next = tokio::time::timeout(Duration::from_secs(30), stream.next())
            .await
            .map_err(|_| "the download stalled (no data for 30 seconds)".to_string())?;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|e| format!("download interrupted: {e}"))?;
        done += chunk.len() as u64;
        if done > s.size {
            return Err("the download is larger than expected; aborted".into());
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("cannot write the model file: {e}"))?;
        if last.elapsed() >= Duration::from_millis(250) {
            last = Instant::now();
            on_progress(done, s.size);
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    file.sync_all().await.map_err(|e| e.to_string())?;
    drop(file);
    let got = hex::encode(hasher.finalize());
    install(part, dest, s, done, &got)?;
    on_progress(s.size, s.size);
    Ok(true)
}

// ---------------------------------------------------------------- transcription

/// A chunk is at most ~25 s of 16 kHz mono PCM16 (800 KB); this leaves room but refuses anything absurd.
const MAX_WAV_BYTES: usize = 16 * 1024 * 1024;
const TRANSCRIBE_TIMEOUT: Duration = Duration::from_secs(180);

fn looks_like_wav(b: &[u8]) -> bool {
    b.len() > 44 && &b[0..4] == b"RIFF" && &b[8..12] == b"WAVE"
}

/// Drops the non-speech tags Whisper writes in `[brackets]` or `(parentheses)` (`[BLANK_AUDIO]`, `(music)`),
/// then squeezes whitespace.
pub fn clean_output(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut depth_sq = 0u32;
    let mut depth_par = 0u32;
    for c in raw.chars() {
        match c {
            '[' => depth_sq += 1,
            ']' if depth_sq > 0 => depth_sq -= 1,
            '(' if depth_sq == 0 => depth_par += 1,
            ')' if depth_sq == 0 && depth_par > 0 => depth_par -= 1,
            _ if depth_sq == 0 && depth_par == 0 => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub async fn transcribe(exe: &Path, model: &Path, wav: &[u8]) -> Result<String, String> {
    if wav.len() > MAX_WAV_BYTES || !looks_like_wav(wav) {
        return Err("invalid audio chunk".into());
    }
    if !model.is_file() {
        return Err("The speech model is not downloaded.".into());
    }
    let tmp = tempfile::Builder::new()
        .prefix("vlamaz-dictation-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let wav_path = tmp.path().join("chunk.wav");
    std::fs::write(&wav_path, wav).map_err(|e| e.to_string())?;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(2, 8);
    let mut cmd = Command::new(exe);
    cmd.arg("-m")
        .arg(model)
        .arg("-f")
        .arg(&wav_path)
        .args(["-l", "auto", "-nt", "-np", "-t"])
        .arg(threads.to_string())
        .current_dir(tmp.path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let child = cmd
        .spawn()
        .map_err(|e| format!("could not start the speech engine: {e}"))?;
    let out = tokio::time::timeout(TRANSCRIBE_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| "speech recognition took too long".to_string())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("");
        return Err(format!("the speech engine failed: {}", line.trim()));
    }
    Ok(clean_output(&String::from_utf8_lossy(&out.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vlamaz-audio-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn catalog_is_sane() {
        let mut ids = std::collections::HashSet::new();
        for m in CATALOG {
            assert!(ids.insert(m.id), "duplicate id {}", m.id);
            assert_eq!(m.sha256.len(), 64, "{}", m.id);
            assert!(m.sha256.chars().all(|c| c.is_ascii_hexdigit()), "{}", m.id);
            assert!(
                m.file.ends_with(".bin") && !m.file.contains(['/', '\\']),
                "{}",
                m.id
            );
            assert!(url(m).starts_with("https://huggingface.co/"));
            assert!(m.size > 1_000_000);
        }
        assert!(spec(DEFAULT_MODEL).is_ok());
    }

    #[test]
    fn only_catalog_ids_are_accepted() {
        assert!(spec("medium").is_ok());
        assert!(spec("../../etc/passwd").is_err());
        assert!(spec("").is_err());
        assert!(delete(Path::new("."), "ggml-medium-q5_0.bin").is_err());
    }

    #[test]
    fn output_is_cleaned() {
        assert_eq!(clean_output(" [BLANK_AUDIO]\n"), "");
        assert_eq!(clean_output("(music)"), "");
        assert_eq!(
            clean_output(" Hello  there,\n how are you? [MUSIC] "),
            "Hello there, how are you?"
        );
        assert_eq!(clean_output("Привіт, світе."), "Привіт, світе.");
        assert_eq!(clean_output("unbalanced ] ) text"), "unbalanced ] ) text");
    }

    #[test]
    fn wav_header_is_checked() {
        let mut ok = b"RIFF\0\0\0\0WAVE".to_vec();
        ok.extend(vec![0u8; 64]);
        assert!(looks_like_wav(&ok));
        assert!(!looks_like_wav(b"nope"));
        assert!(!looks_like_wav(&[0u8; 100]));
    }

    #[test]
    fn install_rejects_a_wrong_hash_and_cleans_up() {
        let d = tmp("install");
        let s = &CATALOG[0];
        let (part, dest) = (part_path(&d, s), model_path(&d, s));
        std::fs::write(&part, b"junk").unwrap();
        assert!(install(&part, &dest, s, s.size, &"0".repeat(64)).is_err());
        assert!(!part.exists() && !dest.exists());
        std::fs::write(&part, b"junk").unwrap();
        assert!(install(&part, &dest, s, 4, s.sha256).is_err());
        assert!(!dest.exists());
        // a correct size and hash installs
        std::fs::write(&part, b"junk").unwrap();
        install(&part, &dest, s, s.size, s.sha256).unwrap();
        assert!(dest.is_file() && !part.exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn selection_falls_back() {
        let d = tmp("select");
        assert!(effective_model(&d, None).is_none());
        let tiny = spec("tiny").unwrap();
        // a file of the wrong size does not count as downloaded
        std::fs::write(model_path(&d, tiny), b"x").unwrap();
        assert!(!is_downloaded(&d, tiny));
        let f = std::fs::File::create(model_path(&d, tiny)).unwrap();
        f.set_len(tiny.size).unwrap();
        assert!(is_downloaded(&d, tiny));
        // nothing selected and no default: any downloaded model is used
        assert_eq!(effective_model(&d, None).unwrap().id, "tiny");
        assert_eq!(effective_model(&d, Some("medium")).unwrap().id, "tiny");
        let l = list(&d, Some("tiny"));
        assert!(l.iter().find(|m| m.id == "tiny").unwrap().selected);
        assert!(l.iter().find(|m| m.id == "medium").unwrap().is_default);
        // the catalog is all multilingual builds, and the app transcribes with `-l auto`
        assert!(l.iter().all(|m| m.multilingual));
        delete(&d, "tiny").unwrap();
        assert!(!is_downloaded(&d, tiny));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[tokio::test]
    async fn rejects_bad_chunks_before_running_anything() {
        let exe = Path::new("does-not-exist");
        assert!(transcribe(exe, exe, b"not a wav").await.is_err());
    }

    /// Runs the real whisper-cli. Skipped unless the engine and a model are available: set `VLAMAZ_TEST_MODEL` to a
    /// ggml file (the engine comes from `find_whisper`). `VLAMAZ_TEST_WAV` may point at a 16 kHz speech recording.
    #[tokio::test]
    async fn transcribes_with_the_real_engine() {
        let (Ok(exe), Ok(model)) = (
            crate::export::find_whisper(None),
            std::env::var("VLAMAZ_TEST_MODEL"),
        ) else {
            eprintln!("skipped: whisper or VLAMAZ_TEST_MODEL missing");
            return;
        };
        let mut silent = b"RIFF".to_vec();
        let data = 16000u32 * 2;
        silent.extend((36 + data).to_le_bytes());
        silent.extend(b"WAVEfmt ");
        silent.extend(16u32.to_le_bytes());
        silent.extend([1, 0, 1, 0]);
        silent.extend(16000u32.to_le_bytes());
        silent.extend(32000u32.to_le_bytes());
        silent.extend([2, 0, 16, 0]);
        silent.extend(b"data");
        silent.extend(data.to_le_bytes());
        silent.extend(vec![0u8; data as usize]);
        let text = transcribe(&exe, Path::new(&model), &silent).await.unwrap();
        assert!(
            text.len() < 40,
            "silence should give (almost) no text, got {text:?}"
        );
        if let Ok(wav) = std::env::var("VLAMAZ_TEST_WAV") {
            let text = transcribe(&exe, Path::new(&model), &std::fs::read(wav).unwrap())
                .await
                .unwrap();
            eprintln!("speech gave: {text:?}");
            assert!(!text.is_empty());
        }
    }
}
