//! # connector-sdk
//!
//! Write a connector by implementing [`Connector`] and calling [`run`] from `main()`:
//!
//! ```no_run
//! use connector_sdk::{run, Connector, ConnectorError, Ctx, ModelInfo, GenerateRequest};
//!
//! struct Mine;
//! impl Connector for Mine {
//!     fn models(&self) -> Vec<ModelInfo> {
//!         vec![ModelInfo { id: "default".into(), label: "Default".into() }]
//!     }
//!     fn generate(&self, req: GenerateRequest, ctx: &Ctx) -> Result<String, ConnectorError> {
//!         ctx.progress("thinking", "calling the model", None);
//!         Ok(format!("echo: {}", req.prompt))
//!     }
//! }
//! fn main() { run(Mine); }
//! ```
//!
//! Rules every connector must follow (see docs/connectors.md):
//! * text in, text out. Never give the model tools, and never act on the model's output;
//! * stdout carries protocol lines only. Log to stderr (via [`Ctx::log`]);
//! * stop promptly when [`Ctx::is_cancelled`] turns true.

pub mod protocol;
mod runtime;

pub use protocol::{
    ErrorKind, Event, GenerateRequest, Manifest, ModelInfo, Request, CONTRACT_VERSION,
};
pub use runtime::{run, Connector, ConnectorError, Ctx};
