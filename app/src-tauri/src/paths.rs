//! Where things live. Dev: the repository. Installed: the user's data / documents folders.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug)]
pub struct Paths {
    /// `llm-connectors/`: the same folder name in dev and installed builds.
    pub connectors: PathBuf,
    /// Folder holding every project.
    pub projects: PathBuf,
    /// Downloaded speech models for dictation (`audio-models/`).
    pub audio_models: PathBuf,
    /// Bundled and user style templates.
    pub styles: PathBuf,
    /// settings.json lives here.
    pub data: PathBuf,
    /// Dev only: repository root.
    pub dev_root: Option<PathBuf>,
}

impl Paths {
    pub fn resolve(app: &AppHandle) -> Paths {
        if cfg!(debug_assertions) {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("..");
            let root = root.canonicalize().unwrap_or(root);
            Paths {
                connectors: root.join("llm-connectors"),
                projects: root.join("projects"),
                audio_models: root.join(".vlamaz-dev").join("audio-models"),
                styles: root.join("style-templates"),
                data: root.join(".vlamaz-dev"),
                dev_root: Some(root),
            }
        } else {
            let data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let docs = app.path().document_dir().unwrap_or_else(|_| data.clone());
            let styles = app
                .path()
                .resource_dir()
                .map(|r| r.join("style-templates"))
                .unwrap_or_else(|_| data.join("style-templates"));
            Paths {
                connectors: data.join("llm-connectors"),
                projects: docs.join("vlamaz-os-motion-projects"),
                audio_models: data.join("audio-models"),
                styles,
                data,
                dev_root: None,
            }
        }
    }

    pub fn ensure(&self) {
        for d in [
            &self.connectors,
            &self.projects,
            &self.data,
            &self.audio_models,
        ] {
            let _ = std::fs::create_dir_all(d);
        }
    }
}

/// The only connector the installer ships. A hard-coded allowlist: the resources folder is never scanned.
pub const BUNDLED_CONNECTORS: &[&str] = &["echo-connector"];

fn copy_regular_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        let to = dst.join(entry.file_name());
        if ft.is_symlink() {
            return Err(std::io::Error::other(format!(
                "refusing symlink {}",
                entry.path().display()
            )));
        } else if ft.is_dir() {
            copy_regular_tree(&entry.path(), &to)?;
        } else if ft.is_file() {
            std::fs::copy(entry.path(), &to)?;
        }
    }
    Ok(())
}

/// First run of an installed build: copies the shipped example connector into the user's connectors folder.
/// Happens once per connector (a marker file records it), so a connector the user deletes stays deleted, and
/// anything that already exists is never overwritten. The copy starts disabled and unacknowledged like any other.
/// Returns the names that were copied.
pub fn seed_bundled_connectors(resource_dir: &Path, connectors: &Path) -> Vec<String> {
    let mut done = vec![];
    for name in BUNDLED_CONNECTORS {
        let from = resource_dir.join("connectors").join(name);
        let to = connectors.join(name);
        let marker = connectors.join(format!(".seeded-{name}"));
        if !from.is_dir() || to.exists() || marker.exists() {
            continue;
        }
        // copy next to the destination and rename, so a crash never leaves a half-copied connector
        let staging = connectors.join(format!(".{name}.seeding"));
        let _ = std::fs::remove_dir_all(&staging);
        if copy_regular_tree(&from, &staging).is_ok() && std::fs::rename(&staging, &to).is_ok() {
            let _ = std::fs::write(&marker, b"seeded once by the installer\n");
            done.push((*name).to_string());
        } else {
            let _ = std::fs::remove_dir_all(&staging);
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vlamaz-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn make_res(root: &Path, names: &[&str]) {
        for n in names {
            let d = root.join("connectors").join(n).join("bin");
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(root.join("connectors").join(n).join("connector.json"), "{}").unwrap();
            std::fs::write(d.join("x"), "bin").unwrap();
        }
    }

    #[test]
    fn seeds_only_the_allowlisted_connector_once() {
        let d = tmp("seed");
        let (res, conn) = (d.join("res"), d.join("conn"));
        std::fs::create_dir_all(&conn).unwrap();
        make_res(&res, &["echo-connector", "something-else"]);
        assert_eq!(seed_bundled_connectors(&res, &conn), vec!["echo-connector"]);
        assert!(conn.join("echo-connector/connector.json").is_file());
        assert!(conn.join("echo-connector/bin/x").is_file());
        assert!(!conn.join("something-else").exists());
        assert!(!conn.join(".echo-connector.seeding").exists());
        // second run never overwrites
        std::fs::write(conn.join("echo-connector/connector.json"), "edited").unwrap();
        assert!(seed_bundled_connectors(&res, &conn).is_empty());
        assert_eq!(
            std::fs::read_to_string(conn.join("echo-connector/connector.json")).unwrap(),
            "edited"
        );
        // deleted by the user: stays deleted
        std::fs::remove_dir_all(conn.join("echo-connector")).unwrap();
        assert!(seed_bundled_connectors(&res, &conn).is_empty());
        assert!(!conn.join("echo-connector").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn missing_resources_are_ignored() {
        let d = tmp("seed-none");
        std::fs::create_dir_all(d.join("conn")).unwrap();
        assert!(seed_bundled_connectors(&d.join("nope"), &d.join("conn")).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
