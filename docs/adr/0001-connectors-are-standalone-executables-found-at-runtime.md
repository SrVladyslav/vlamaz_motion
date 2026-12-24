# Connectors are standalone executables found at runtime

Each LLM connector is its own program, built from its own folder under the gitignored `llm-connectors/`, and the app discovers it at runtime through a manifest. A shared Rust `connector-sdk` crate lets an author implement one trait and get the executable and protocol for free, so reaching a model (API call, spawning a CLI and reading its stdio, local model) stays the connector's business. The app never names or links a specific connector, so deleting a folder leaves the app building, with nothing about it left in the repository, including manifests and lockfiles. Connector-specific docs live inside the connector's own folder.

## Considered Options

- **Connector crates compiled into the app**: rejected, because Cargo cannot build a dependency whose folder is missing, so a deleted connector breaks the build for everyone, and its name would appear in committed `Cargo.toml` and `Cargo.lock`.
- **Importable JS modules in a Node sidecar**: rejected, once connectors could be Rust executables with an SDK, since it only added a runtime.
- **One HTTP microservice per connector**: rejected, as port and lifecycle management for a single-desktop app adds cost with no benefit.
