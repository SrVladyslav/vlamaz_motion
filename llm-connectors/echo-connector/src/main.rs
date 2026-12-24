//! Echo connector: a model-free test double.
//!
//! It reads the app's machine-readable header lines (`CANVAS: WxH`, `CAMERA: ON|OFF`,
//! `DURATION: <seconds>|AUTO`) from the system prompt and turns the user prompt into a valid
//! sample clip, so the whole pipeline (queue, validation, preview, props, export) can be
//! tested with no model and no credits.

use connector_sdk::{run, Connector, ConnectorError, Ctx, GenerateRequest, ModelInfo};
use serde_json::json;
use std::thread::sleep;
use std::time::Duration;

const TEMPLATE: &str = include_str!("clip_template.html");

struct Echo;

fn header<'a>(system: &'a str, key: &str) -> Option<&'a str> {
    system
        .lines()
        .find_map(|l| l.trim().strip_prefix(key))
        .map(|v| v.trim_start_matches(':').trim())
}

fn canvas(system: &str) -> (f64, f64) {
    header(system, "CANVAS")
        .and_then(|v| v.split_once('x'))
        .and_then(|(w, h)| Some((w.trim().parse().ok()?, h.trim().parse().ok()?)))
        .unwrap_or((1920.0, 1080.0))
}

fn sentences(prompt: &str) -> Vec<String> {
    prompt
        .split(['.', '\n', ';', '!', '?'])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let t: String = s.chars().take(max - 1).collect();
        format!("{}…", t.trim_end())
    }
}

impl Connector for Echo {
    fn models(&self) -> Vec<ModelInfo> {
        vec![ModelInfo {
            id: "echo".into(),
            label: "Echo (no model)".into(),
        }]
    }

    fn generate(&self, req: GenerateRequest, ctx: &Ctx) -> Result<String, ConnectorError> {
        for (i, (stage, msg)) in [
            ("reading", "reading the request"),
            ("thinking", "pretending to think"),
            ("writing", "writing the clip"),
        ]
        .iter()
        .enumerate()
        {
            if ctx.is_cancelled() {
                return Err(ConnectorError::cancelled());
            }
            ctx.progress(stage, msg, Some((i as f32 + 1.0) / 3.0));
            sleep(Duration::from_millis(350));
        }

        let (w, h) = canvas(&req.system);
        let camera_on = header(&req.system, "CAMERA")
            .map(|v| v.eq_ignore_ascii_case("on"))
            .unwrap_or(false);
        let duration: f64 = header(&req.system, "DURATION")
            .and_then(|v| v.parse().ok())
            .unwrap_or(8.0);

        let parts = sentences(&req.prompt);
        let title = parts
            .first()
            .map(|s| clip(s, 48))
            .unwrap_or_else(|| "Echo clip".into());
        let bullets: Vec<String> = parts.iter().skip(1).take(3).map(|s| clip(s, 60)).collect();
        let bullets = if bullets.is_empty() {
            vec![
                "This clip was made by the *echo* connector".to_string(),
                "No model, no credits".to_string(),
            ]
        } else {
            bullets
        };
        let seed: u32 = req
            .prompt
            .bytes()
            .fold(7u32, |a, b| a.wrapping_mul(31).wrapping_add(b as u32));
        let values: Vec<u32> = (0..5).map(|i| 20 + ((seed >> (i * 3)) % 70)).collect();

        let props = json!({
            "title": title,
            "sub": "echo connector",
            "bullets": bullets,
            "chartTitle": "Sample data",
            "labels": ["A", "B", "C", "D", "E"],
            "values": values,
        });

        let camera = if camera_on {
            if w >= h {
                json!([
                    {"p": 0.0, "x": w - 620.0, "y": 70.0, "w": 540, "h": 405},
                    {"p": 1.0, "x": w - 620.0, "y": h - 475.0, "w": 540, "h": 405}
                ])
            } else {
                json!([
                    {"p": 0.0, "x": (w - 520.0) / 2.0, "y": 60.0, "w": 520, "h": 390},
                    {"p": 1.0, "x": (w - 520.0) / 2.0, "y": 60.0, "w": 520, "h": 390}
                ])
            }
        } else {
            json!(null)
        };

        let html = TEMPLATE
            .replace("__DURATION__", &duration.to_string())
            .replace("__PROPS__", &props.to_string())
            .replace("__CAMERA__", &camera.to_string());

        ctx.usage(0, 0);
        Ok(format!("Here is your clip.\n\n```html\n{html}\n```\n"))
    }
}

fn main() {
    run(Echo);
}
