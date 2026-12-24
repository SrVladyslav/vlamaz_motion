use crate::protocol::{ErrorKind, Event, GenerateRequest, ModelInfo, Request};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// What a connector author implements.
pub trait Connector {
    /// Models this connector can use. Shown in the app's model dropdown.
    fn models(&self) -> Vec<ModelInfo>;

    /// Produce the full reply text. Stream partial text with [`Ctx::delta`] if available.
    /// The returned string is sent as the final `result`.
    fn generate(&self, req: GenerateRequest, ctx: &Ctx) -> Result<String, ConnectorError>;
}

#[derive(Debug, Clone)]
pub struct ConnectorError {
    pub kind: ErrorKind,
    pub message: String,
    pub retry_after_sec: Option<u64>,
}

impl ConnectorError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            retry_after_sec: None,
        }
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Internal, message)
    }
    pub fn cancelled() -> Self {
        Self::new(ErrorKind::Cancelled, "cancelled")
    }
    pub fn rate_limited(message: impl Into<String>, retry_after_sec: Option<u64>) -> Self {
        Self {
            kind: ErrorKind::RateLimited,
            message: message.into(),
            retry_after_sec,
        }
    }
}

/// Handle for emitting events and checking cancellation.
pub struct Ctx {
    id: String,
    out: Arc<Mutex<std::io::Stdout>>,
    cancelled: Arc<AtomicBool>,
}

impl Ctx {
    fn emit(&self, event: &Event) {
        if let Ok(line) = serde_json::to_string(event) {
            let mut out = self.out.lock().unwrap();
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
    }

    pub fn progress(&self, stage: &str, message: &str, fraction: Option<f32>) {
        self.emit(&Event::Progress {
            id: self.id.clone(),
            stage: stage.into(),
            message: message.into(),
            fraction,
        });
    }

    pub fn delta(&self, text: &str) {
        self.emit(&Event::Delta {
            id: self.id.clone(),
            text: text.into(),
        });
    }

    pub fn usage(&self, input_tokens: u64, output_tokens: u64) {
        self.emit(&Event::Usage {
            id: self.id.clone(),
            input_tokens,
            output_tokens,
        });
    }

    /// Diagnostics go to stderr, never stdout.
    pub fn log(&self, message: &str) {
        eprintln!("{message}");
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    /// Shared flag, for handing to helper threads.
    pub fn cancel_flag(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }
}

/// The connector's `main()`. Reads one request from stdin, runs it, writes events to stdout.
pub fn run<C: Connector>(connector: C) {
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let write = |event: &Event| {
        if let Ok(line) = serde_json::to_string(event) {
            let mut o = out.lock().unwrap();
            let _ = writeln!(o, "{line}");
            let _ = o.flush();
        }
    };

    let stdin = std::io::stdin();
    let mut first = String::new();
    if stdin.lock().read_line(&mut first).unwrap_or(0) == 0 {
        std::process::exit(2);
    }

    let request: Request = match serde_json::from_str(first.trim()) {
        Ok(r) => r,
        Err(e) => {
            write(&Event::Error {
                id: String::new(),
                kind: ErrorKind::InvalidRequest,
                message: format!("unreadable request: {e}"),
                retry_after_sec: None,
            });
            return;
        }
    };

    match request {
        Request::Describe => write(&Event::Describe {
            models: connector.models(),
        }),
        Request::Cancel { .. } => {}
        Request::Generate(req) => {
            let cancelled = Arc::new(AtomicBool::new(false));
            // Watch stdin: a `cancel` line or EOF (the app went away) cancels the job.
            {
                let flag = cancelled.clone();
                std::thread::spawn(move || {
                    let stdin = std::io::stdin();
                    for line in stdin.lock().lines() {
                        match line {
                            Ok(l) => {
                                if let Ok(Request::Cancel { .. }) = serde_json::from_str(l.trim()) {
                                    break;
                                }
                            }
                            Err(_) => break,
                        }
                    }
                    flag.store(true, Ordering::Relaxed);
                });
            }

            let id = req.id.clone();
            let ctx = Ctx {
                id: id.clone(),
                out: out.clone(),
                cancelled,
            };
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                connector.generate(req, &ctx)
            }));
            match outcome {
                Ok(Ok(text)) => write(&Event::Result { id, text }),
                Ok(Err(e)) => write(&Event::Error {
                    id,
                    kind: e.kind,
                    message: e.message,
                    retry_after_sec: e.retry_after_sec,
                }),
                Err(_) => write(&Event::Error {
                    id,
                    kind: ErrorKind::Internal,
                    message: "connector panicked".into(),
                    retry_after_sec: None,
                }),
            }
        }
    }
}
