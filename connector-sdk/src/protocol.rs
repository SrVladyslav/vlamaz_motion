//! Wire protocol between the app and a connector executable.
//!
//! One process per job. The app writes one JSON line to the connector's stdin, then reads
//! JSON lines from its stdout until a terminal event (`describe`, `result` or `error`).
//! stderr is free-form logs. Text in, text out: there is no tool or function calling.

use serde::{Deserialize, Serialize};

/// Version of this contract. Manifests declare the version they implement.
pub const CONTRACT_VERSION: u32 = 1;

/// Lines the app sends to a connector.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Request {
    Describe,
    Generate(GenerateRequest),
    /// Sent on stdin while a job runs. Closing stdin also counts as cancel.
    Cancel {
        id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerateRequest {
    pub id: String,
    /// A model id previously reported by `describe`. `None` = connector default.
    #[serde(default)]
    pub model: Option<String>,
    pub system: String,
    pub prompt: String,
    /// Free-form, connector-specific options.
    #[serde(default)]
    pub options: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModelInfo {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    RateLimited,
    Auth,
    InvalidRequest,
    Cancelled,
    Internal,
}

/// Lines a connector sends to the app.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Describe {
        models: Vec<ModelInfo>,
    },
    Progress {
        id: String,
        stage: String,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fraction: Option<f32>,
    },
    Delta {
        id: String,
        text: String,
    },
    Usage {
        id: String,
        input_tokens: u64,
        output_tokens: u64,
    },
    Result {
        id: String,
        text: String,
    },
    Error {
        id: String,
        kind: ErrorKind,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        retry_after_sec: Option<u64>,
    },
}

impl Event {
    /// True for events after which the connector process is done.
    pub fn is_terminal(&self) -> bool {
        matches!(
            self,
            Event::Describe { .. } | Event::Result { .. } | Event::Error { .. }
        )
    }
}

/// `connector.json` next to the executable.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub contract: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    /// Path to the executable, relative to the connector folder. `.exe` is appended on Windows
    /// when the file is not found as written.
    pub entry: String,
    /// Names of environment variables the connector needs. Only these are passed to it.
    #[serde(default)]
    pub env: Vec<String>,
    #[serde(default)]
    pub homepage: Option<String>,
    #[serde(default)]
    pub license: Option<String>,
}
