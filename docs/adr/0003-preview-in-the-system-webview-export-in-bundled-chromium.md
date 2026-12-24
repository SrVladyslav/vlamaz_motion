# Preview in the system webview, export in a bundled Chromium

The editor previews each clip live in an iframe inside Tauri's own webview, so scrubbing and playback are real-time. Export is done by a bundled Chromium that steps frames and pipes them to ffmpeg, so output is identical on every OS. On Windows the webview is already Chromium; on Linux it is WebKitGTK, so rare rendering differences between preview and export are possible. The Motion SDK sticks to features that render consistently across engines, and an "exact frame" check renders the current frame in the export engine.

## Considered Options

- **Frame-streaming the preview from the bundled Chromium**: rejected, since it makes playback depend on screenshot speed and a heavy clip would stutter, for a mismatch that is rare.
- **Native webview capture for export**: rejected, because only WebView2 can be driven that way, and exports would differ between operating systems.
