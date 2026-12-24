# Dictation runs whisper.cpp as a pinned sidecar

The microphone button in the prompt boxes records in the webview, cuts the audio at pauses, and sends each 16 kHz WAV chunk to the backend, which runs the bundled `whisper-cli` once per chunk and returns the text. `whisper-cli` is pinned by URL and SHA-256 in `tools/tools.lock.json` like ffmpeg and Chromium, so no new "plugins" folder or convention exists. Speech models (30 MB to 1 GB) are not bundled: the backend downloads them from a fixed catalog (Hugging Face, pinned to a commit, size and SHA-256 checked) into the app data folder, and Settings, Audio lists, selects, opens and deletes them. The webview can only name a catalog id, never a URL or a path.

Everything stays on the machine, so audio is never uploaded and the strict CSP (no external `connect-src`) is untouched.

## Considered Options

- **Whisper in the webview (transformers.js / ONNX)**: rejected. It needs WASM, blob workers and external network access in the CSP, keeps models in browser storage where "open folder" and "delete" make no sense, and is slower than native.
- **`whisper-server` kept running**: rejected for now. It avoids reloading the model per chunk, but opens a local HTTP port. A q5 model reloads from the OS file cache in about a second, so one process per chunk is simpler and safer. Revisit if latency hurts.
- **Cloud speech APIs**: rejected, because the app is offline-first and a connector would have to carry audio.
- **Linux**: the upstream Linux archive relies on symlinked libraries that `fetch_tools.py` never extracts, so only Windows is pinned for now. Without the engine the microphone button is hidden.
