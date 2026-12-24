# llm-connectors

Drop-in folder for LLM connectors. The app scans this folder at startup (and when you press
Refresh in Settings) and lists every subfolder that has a valid `connector.json`.

Everything here is **ignored by git** except this file and `echo-connector/`, so personal or
private connectors never reach GitHub. To share one, add an explicit un-ignore line for it in
the root `.gitignore`.

In an installed app, the same folder name lives in your user data directory
("Open connectors folder" in Settings). Paste a connector folder there like a mod.
The installer ships only `echo-connector` (copied there once, on first start); every other
connector is added by hand and is never part of a build.

New connectors start **disabled**. The app shows an ATTENTION banner with the connector's
author, hash and declared environment variables, and only runs it after you acknowledge the risk.

Docs: `docs/connectors.md`.

## Layout of one connector

```
my-connector/
├── connector.json     manifest (id, name, version, author, entry, env, ...)
├── Cargo.toml         standalone project (not part of the repo workspace)
└── src/main.rs        implement `connector_sdk::Connector`, call `run(...)`
```

Build it with `cargo build --release` from its folder. `entry` in the manifest points at the
built executable, relative to the connector folder.
