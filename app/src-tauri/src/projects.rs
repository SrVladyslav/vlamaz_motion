//! Project folders on disk. Every path coming from the UI is validated and confined to the
//! projects root: no absolute paths, no `..`, no odd characters, no symlink escapes.

use serde::Serialize;
use std::path::{Component, Path, PathBuf};

pub fn valid_project_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_segment(s: &str) -> bool {
    !s.is_empty()
        && s != "."
        && s != ".."
        && s.len() <= 120
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || " ._-".contains(c))
        && !s.ends_with('.')
        && !s.ends_with(' ')
}

/// `<root>/<project>/<rel>` with `rel` as forward-slash segments. Never escapes `<root>`.
pub fn safe_join(root: &Path, project: &str, rel: &str) -> Result<PathBuf, String> {
    if !valid_project_id(project) {
        return Err("invalid project id".into());
    }
    let mut path = root.join(project);
    if !rel.is_empty() {
        for seg in rel.split('/') {
            if !valid_segment(seg) {
                return Err(format!("invalid path segment `{seg}`"));
            }
            path.push(seg);
        }
    }
    // Reject anything that is not a plain relative component chain (belt and braces).
    for c in path
        .strip_prefix(root)
        .map_err(|_| "outside projects root")?
        .components()
    {
        if !matches!(c, Component::Normal(_)) {
            return Err("invalid path".into());
        }
    }
    // Symlink escape: the deepest existing ancestor must resolve inside root.
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut probe = path.clone();
    while !probe.exists() {
        if !probe.pop() {
            break;
        }
    }
    let real = probe.canonicalize().map_err(|e| e.to_string())?;
    if !real.starts_with(&canon_root) {
        return Err("path escapes the projects folder".into());
    }
    Ok(path)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub updated: u64,
    pub clip_count: usize,
}

pub fn list(root: &Path) -> Vec<ProjectSummary> {
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(root) else {
        return out;
    };
    for e in rd.filter_map(|e| e.ok()) {
        let id = e.file_name().to_string_lossy().to_string();
        if !valid_project_id(&id) {
            continue;
        }
        let pj = e.path().join("project.json");
        let Ok(text) = std::fs::read_to_string(&pj) else {
            continue;
        };
        let json = serde_json::from_str::<serde_json::Value>(&text).ok();
        let name = json
            .as_ref()
            .and_then(|v| v["name"].as_str().map(str::to_string))
            .unwrap_or_else(|| id.clone());
        let clip_count = json
            .as_ref()
            .and_then(|v| v["clips"].as_array().map(|a| a.len()))
            .unwrap_or(0);
        let updated = std::fs::metadata(&pj)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(ProjectSummary {
            id,
            name,
            updated,
            clip_count,
        });
    }
    out.sort_by(|a, b| b.updated.cmp(&a.updated));
    out
}

/// Permanently deletes a project folder (clips, history, assets and its `renders/`). Only a real project
/// is removed: the id must be valid, the folder must sit directly in the projects root (not behind a
/// symlink) and contain a `project.json`.
pub fn delete(root: &Path, id: &str) -> Result<(), String> {
    let dir = safe_join(root, id, "")?;
    let meta = std::fs::symlink_metadata(&dir).map_err(|_| "project not found".to_string())?;
    if !meta.is_dir() {
        return Err("project not found".into());
    }
    if !dir.join("project.json").is_file() {
        return Err("this folder is not a project".into());
    }
    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())
}

pub const SUBDIRS: &[&str] = &["clips", "history", "assets", "renders"];

pub fn create(root: &Path, id: &str) -> Result<(), String> {
    if !valid_project_id(id) {
        return Err("invalid project id".into());
    }
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let dir = root.join(id);
    if dir.exists() {
        return Err("a project with this id already exists".into());
    }
    for s in SUBDIRS {
        std::fs::create_dir_all(dir.join(s)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The file must really be a video container (MP4/MOV family or Matroska/WebM) and not, say, a playlist or script
/// renamed to `.mp4`. Checked on import and again right before export (opened projects are untrusted).
pub fn ensure_video_container(path: &Path) -> Result<(), String> {
    use std::io::Read;
    let mut head = [0u8; 12];
    let n = std::fs::File::open(path)
        .and_then(|mut f| f.read(&mut head))
        .map_err(|e| format!("cannot read the video: {e}"))?;
    let head = &head[..n];
    let iso = head.len() >= 8
        && matches!(
            &head[4..8],
            b"ftyp" | b"moov" | b"mdat" | b"free" | b"wide" | b"skip"
        );
    let ebml = head.len() >= 4 && head[..4] == [0x1A, 0x45, 0xDF, 0xA3];
    if iso || ebml {
        Ok(())
    } else {
        Err("this file is not a video (mp4, mov, mkv or webm container expected)".into())
    }
}

const VIDEO_EXT: &[&str] = &["mp4", "mov", "mkv", "webm", "m4v"];

/// Copies a user-chosen video into `assets/camera.<ext>`. Returns the relative path.
pub fn import_video(root: &Path, project: &str, src: &Path) -> Result<String, String> {
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .filter(|e| VIDEO_EXT.contains(&e.as_str()))
        .ok_or("unsupported video type (use mp4, mov, mkv, webm or m4v)")?;
    if !src.is_file() {
        return Err("not a file".into());
    }
    ensure_video_container(src)?;
    let rel = format!("assets/camera.{ext}");
    let dest = safe_join(root, project, &rel)?;
    std::fs::create_dir_all(dest.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::copy(src, &dest).map_err(|e| e.to_string())?;
    Ok(rel)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_odd_paths() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        for bad in [
            "../x",
            "a/../../x",
            "/etc/passwd",
            "C:/x",
            "a\\b",
            "a//b",
            "con:",
            ".",
            "x/..",
            "a/b ",
            "a:b",
        ] {
            assert!(
                safe_join(d.path(), "p1", bad).is_err(),
                "should reject {bad:?}"
            );
        }
        assert!(safe_join(d.path(), "../p1", "x").is_err());
        assert!(safe_join(d.path(), "p1/x", "x").is_err());
        assert!(safe_join(d.path(), "", "x").is_err());
    }

    #[test]
    fn accepts_normal_paths() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        let p = safe_join(d.path(), "p1", "history/0001-2026-12-23/clip a.html").unwrap();
        assert!(p.starts_with(d.path().join("p1")));
        assert!(safe_join(d.path(), "p1", "project.json").is_ok());
        assert!(safe_join(d.path(), "p1", "").is_ok());
    }

    #[test]
    fn create_refuses_duplicates_and_builds_layout() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        for s in SUBDIRS {
            assert!(d.path().join("p1").join(s).is_dir());
        }
        assert!(create(d.path(), "p1").is_err());
        assert!(create(d.path(), "bad/id").is_err());
    }

    #[test]
    fn delete_removes_only_real_projects() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        create(d.path(), "p2").unwrap();
        std::fs::write(d.path().join("p1/project.json"), "{}").unwrap();
        std::fs::write(d.path().join("p1/renders/a.mp4"), b"x").unwrap();
        delete(d.path(), "p1").unwrap();
        assert!(!d.path().join("p1").exists());
        assert!(d.path().join("p2").is_dir(), "other projects are untouched");
        // no project.json: not a project, so it is kept
        assert!(delete(d.path(), "p2").is_err());
        assert!(d.path().join("p2").is_dir());
        // unknown and malicious ids
        assert!(delete(d.path(), "nope").is_err());
        assert!(delete(d.path(), "../p2").is_err());
        assert!(delete(d.path(), "").is_err());
    }

    #[test]
    fn video_import_checks_extension() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        let exe = d.path().join("evil.exe");
        std::fs::write(&exe, b"x").unwrap();
        assert!(import_video(d.path(), "p1", &exe).is_err());
        let mp4 = d.path().join("me.MP4");
        std::fs::write(&mp4, b"\0\0\0\x20ftypisom").unwrap();
        assert_eq!(
            import_video(d.path(), "p1", &mp4).unwrap(),
            "assets/camera.mp4"
        );
    }

    #[test]
    fn video_import_checks_the_container_not_just_the_name() {
        let d = tempfile::tempdir().unwrap();
        create(d.path(), "p1").unwrap();
        let fake = d.path().join("playlist.mp4");
        std::fs::write(&fake, "ffconcat version 1.0\nfile 'x'\n").unwrap();
        assert!(import_video(d.path(), "p1", &fake)
            .unwrap_err()
            .contains("not a video"));
        let webm = d.path().join("w.webm");
        std::fs::write(&webm, [0x1A, 0x45, 0xDF, 0xA3, 0, 0, 0, 0]).unwrap();
        assert!(ensure_video_container(&webm).is_ok());
        let tiny = d.path().join("t.mp4");
        std::fs::write(&tiny, b"x").unwrap();
        assert!(ensure_video_container(&tiny).is_err());
    }
}
