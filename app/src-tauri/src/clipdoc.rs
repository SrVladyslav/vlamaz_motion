//! Clip documents are untrusted, LLM-written HTML. They are never loaded with `srcdoc`/`blob:`
//! (those inherit the main app's CSP). Instead they are served over a custom `clip://` protocol
//! whose responses carry their own strict policy:
//!
//! * CSP: no network, no frames, no forms, only inline script/style, data: fonts/images/media;
//! * `sandbox allow-scripts`: opaque origin, no access to the app, cookies, storage or Tauri IPC.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

const MAX_DOCS: usize = 96;
const MAX_DOC_BYTES: usize = 8 * 1024 * 1024;

pub const CLIP_CSP: &str =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
font-src data:; img-src data:; media-src data:; connect-src 'none'; frame-src 'none'; \
object-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts";

#[derive(Default)]
pub struct DocStore {
    docs: HashMap<String, String>,
    order: VecDeque<String>,
    counter: u64,
}

impl DocStore {
    pub fn put(&mut self, html: String) -> Result<String, String> {
        if html.len() > MAX_DOC_BYTES {
            return Err("clip document too large".into());
        }
        self.counter += 1;
        let id = format!("c{}", self.counter);
        self.docs.insert(id.clone(), html);
        self.order.push_back(id.clone());
        while self.order.len() > MAX_DOCS {
            if let Some(old) = self.order.pop_front() {
                self.docs.remove(&old);
            }
        }
        Ok(id)
    }

    pub fn get(&self, id: &str) -> Option<&String> {
        self.docs.get(id)
    }
}

pub type SharedDocs = Mutex<DocStore>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_and_evicts_oldest() {
        let mut s = DocStore::default();
        let first = s.put("a".into()).unwrap();
        for _ in 0..MAX_DOCS {
            s.put("b".into()).unwrap();
        }
        assert!(s.get(&first).is_none());
        assert_eq!(s.docs.len(), MAX_DOCS);
    }

    #[test]
    fn rejects_huge_documents() {
        let mut s = DocStore::default();
        assert!(s.put("x".repeat(MAX_DOC_BYTES + 1)).is_err());
    }

    #[test]
    fn policy_blocks_network_and_sandboxes() {
        for must in [
            "default-src 'none'",
            "connect-src 'none'",
            "frame-src 'none'",
            "sandbox allow-scripts",
        ] {
            assert!(CLIP_CSP.contains(must), "missing {must}");
        }
        assert!(!CLIP_CSP.contains("allow-same-origin"));
        assert!(!CLIP_CSP.contains("http"));
    }
}
