//! App settings, connector trust, and environment variables.
//!
//! Trust and non-secret settings are in `settings.json`. Env variable *values* live in the OS
//! credential store; only their names are kept in settings.json. In dev, a root `.env` file is
//! read as a fallback.

use crate::paths::Paths;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

const SERVICE: &str = "vlamaz-os-motion";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    /// connector id -> hash that the user acknowledged and enabled.
    pub trusted: BTreeMap<String, String>,
    pub env_names: Vec<String>,
    pub max_parallel: usize,
    pub daily_budget: Option<u32>,
    /// Where exported videos go. `None` = each project's own `renders/` folder.
    pub export_dir: Option<String>,
    /// Speech model chosen for dictation (a catalog id). `None` = the default, or any downloaded one.
    pub audio_model: Option<String>,
    /// The default speech model is fetched automatically once, on the first start; this records that it happened.
    pub audio_default_fetched: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            trusted: BTreeMap::new(),
            env_names: vec![],
            max_parallel: 3,
            daily_budget: None,
            export_dir: None,
            audio_model: None,
            audio_default_fetched: false,
        }
    }
}

impl Settings {
    pub fn load(paths: &Paths) -> Settings {
        std::fs::read_to_string(paths.data.join("settings.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, paths: &Paths) -> Result<(), String> {
        let _ = std::fs::create_dir_all(&paths.data);
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(paths.data.join("settings.json"), text).map_err(|e| e.to_string())
    }
}

pub fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_uppercase())
        && name.len() <= 64
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

pub fn env_set(name: &str, value: &str) -> Result<(), String> {
    if !valid_env_name(name) {
        return Err("name must be UPPER_SNAKE_CASE".into());
    }
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

pub fn env_delete(name: &str) -> Result<(), String> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Parses `KEY=VALUE` lines (comments and blanks skipped, optional quotes removed).
pub fn parse_dotenv(text: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let v = v.trim().trim_matches('"').trim_matches('\'');
            out.insert(k.trim().to_string(), v.to_string());
        }
    }
    out
}

/// Value of a declared variable: credential store first, then dev `.env`.
pub fn env_value(paths: &Paths, name: &str) -> Option<String> {
    if !valid_env_name(name) {
        return None;
    }
    if let Ok(e) = entry(name) {
        if let Ok(v) = e.get_password() {
            return Some(v);
        }
    }
    let root = paths.dev_root.as_deref()?;
    read_dotenv(&root.join(".env")).get(name).cloned()
}

fn read_dotenv(path: &Path) -> BTreeMap<String, String> {
    std::fs::read_to_string(path)
        .map(|t| parse_dotenv(&t))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_names_are_validated() {
        assert!(valid_env_name("OPENAI_API_KEY"));
        assert!(!valid_env_name("openai"));
        assert!(!valid_env_name("1ABC"));
        assert!(!valid_env_name("A-B"));
        assert!(!valid_env_name(""));
    }

    #[test]
    fn dotenv_parsing() {
        let m = parse_dotenv("# c\nA=1\n B = \"two\" \n\nC='3'\nbad\n");
        assert_eq!(m["A"], "1");
        assert_eq!(m["B"], "two");
        assert_eq!(m["C"], "3");
        assert_eq!(m.len(), 3);
    }
}
