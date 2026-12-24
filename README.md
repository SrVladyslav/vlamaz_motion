# VLAMAZ MOTION ![CI](https://github.com/SrVladyslav/vlamaz_os_motion/actions/workflows/ci.yml/badge.svg)

> [!IMPORTANT]
> **Personal and academic use only.** Vlamaz Motion is proprietary software, not open source. You may use it privately for learning and experimenting, and use its output for academic work (coursework, teaching, research, theses, classroom presentations) after replacing the Vlamaz style with your own.
>
> You may **not** copy, modify, redistribute or sell the software, use it commercially, or publish videos made with it (social media, video platforms, websites, paid courses, ads). The name "Vlamaz", the logos and the Vlamaz style are the author's personal brand and may not be imitated.
>
> This is a summary. The [LICENSE](LICENSE) is the only authority.

Turn a spoken script into on-brand explainer animations.

You record yourself explaining something and paste the script into the app. An LLM writes one HTML animation per idea (a **Clip**). You arrange the clips on a **Timeline**, tune them, and export an mp4 to finish in DaVinci Resolve.

- **Three prompt modes.** Manual (build exactly what you describe), Auto (the LLM picks the best visual for the speech) and Declarative (a director step writes a script you can edit before generation).
- **Deterministic clips.** A clip is a pure function of time, so preview, scrubbing and export always agree. Changing a duration stretches the whole animation with no LLM call.
- **Content is data.** Text, numbers and colors live in props you can edit live. Only structural changes need the LLM.
- **Components.** Select any visual (or a figure the clip draws itself) on the video or in the list, move it, resize it, keep it away from the borders, group it with others, or ask the LLM to change only that one.
- **Camera slot.** Upload your camera videos to *My elements*, drop them on a clip's camera line, frame and trim them like an Instagram crop, and they play in the slot with their sound mixed in. A long video runs on through the next clips.
- **Languages.** English, Spanish, Russian and Ukrainian.

## Screenshots

| | |
|---|---|
| ![Welcome screen](docs/screenshots/welcome.png) | ![Editor](docs/screenshots/editor.png) |
| **Welcome screen.** Start a project or open a recent one. | **Editor.** Generate panel, player, clip settings and timeline. |

![Components tab](docs/screenshots/components.png)

**Components tab.** Select several components with Ctrl+click, then right-click to group them.

## Style templates

A **style template** is one JSON file in [`style-templates/`](style-templates/) that holds the whole look of the videos: the color palette, series colors, corner radii, fonts, stroke widths, a `camera` section for the frame of the presenter video (corner radius, border color and width), and a section of overrides per visual (bar radius, table header fill, and so on).

What it is for: **brand by construction**. The style does not travel through the prompt. The Motion SDK injects the template into every clip as CSS variables and scaled units, so the LLM only chooses *what* to draw, and every clip comes out on-brand in any aspect ratio. Switching the template restyles the clips without regenerating them.

```json
{
  "id": "vlamaz",
  "name": "Vlamaz",
  "global": {
    "palette": { "background": "#131313", "surface": "#1f1f21", "text": "#F7F7F7", "accent": "#FCA702" },
    "radius": { "sm": 6, "md": 8, "lg": 10, "xl": 12, "pill": 9999 },
    "font": { "heading": "Rubik", "body": "Poppins" }
  },
  "camera": { "radius": 40, "borderColor": "#FCA702", "borderWidth": 4 },
  "visuals": { "bar": { "barRadius": 6 }, "table": { "radius": 12 } }
}
```

You pick a template in the app and edit its JSON on disk. The bundled `vlamaz.json` is the author's brand (see the notice above): for academic use, make your own template first.

## LLM connectors

A **connector** is how the app talks to a language model. The app never names or links a specific model or vendor. A connector is a small standalone executable in its own folder under [`llm-connectors/`](llm-connectors/) that receives a system prompt and a prompt and returns text.

What it is for: **plug in any model without touching the app**. Drop a connector folder into `llm-connectors/` like a mod. It can call a hosted API, talk to a local model, or wrap a tool or subscription you already have, which makes it a possible alternative to paying for API credits.

- **Contract.** One process per job, JSON lines on stdin and stdout, stderr for logs. The app sends `describe`, `generate` and `cancel`. The connector replies with `describe`, `progress`, `delta`, `usage`, `result` or `error`. It is **text in, text out**: no tool or function calling.
- **Writing one.** In Rust, implement one trait of [`connector-sdk`](connector-sdk/) and the SDK provides `main()` and the protocol. Any other language works if it speaks the protocol. A `connector.json` manifest declares the id, name, version, author, entry executable and the environment variable names it needs.
- **Trust.** A new or changed connector is **disabled** until you read the ATTENTION banner (author, path, declared variables, SHA-256 of every file in its folder) and acknowledge it. It receives only the environment variables it declared. Secrets are kept in the OS credential store and never shown again.
- **Included.** [`echo-connector`](llm-connectors/echo-connector/) needs no model, network or credits. It turns the prompt into a valid sample clip, so you can test the whole pipeline.

Details: [architecture §8](docs/architecture.md#8-connectors) and [ADR 0001](docs/adr/0001-connectors-are-standalone-executables-found-at-runtime.md).

## Architecture

```
┌────────────────────────── Tauri app ───────────────────────────┐
│  React UI (system webview)                                     │
│   Player/preview iframes · Timeline · Props panel · Process    │
│        │  Tauri commands (validated, least privilege)          │
│  Rust backend                                                  │
│   Project store · Concurrency limit (max 3) · Connector manager│
│   Validator · Export pipeline · Settings/secrets               │
└───────┬───────────────────┬───────────────────┬────────────────┘
        │ JSON lines/stdio  │ DevTools protocol │ pipe
  ┌─────▼──────┐      ┌─────▼──────┐      ┌─────▼──────┐
  │ Connector  │      │ Bundled    │      │ ffmpeg     │
  │ executable │      │ Chromium   │      │ (sidecar)  │
  └────────────┘      └────────────┘      └────────────┘
```

```
/
├── app/               Tauri (Rust) backend + React/Vite frontend
├── motion-sdk/        Animation and Visual library used by clips (shared by app and renderer)
├── connector-sdk/     Rust crate for connector authors
├── llm-connectors/    Plug-in folder (only echo-connector is part of the repository)
├── style-templates/   vlamaz.json and other style templates
├── docs/              Architecture, security, ADRs
├── scripts/           Build and packaging scripts
└── tools/             Pinned, hash-verified ffmpeg and Chromium downloads
```

**A clip** is one self-contained HTML file that registers itself with the Motion SDK:

```js
Motion.scene({
  duration: 8,
  props: { title: "...", series: [...] },
  render(ctx, t, p) { /* draw the state at time t; p is progress 0..1 */ }
});
```

The SDK exposes `seek(t)`, so no wall clocks, free-running timers or CSS animations are allowed. Visuals include titles, bullet lists, tables, bar, line and scatter charts, matrices, neural-network diagrams, token sequences, equations (KaTeX), linked blocks for mind maps, macOS-style code, diff, terminal and browser windows, stat cards, callouts, timelines, flows and pie charts. Anything the SDK has no visual for is drawn by the LLM with the themed `Motion.draw` kit, so it still follows the style template (see [docs/visuals.md](docs/visuals.md)).

**Generation pipeline.**

```
script ─▶ Plan ─▶ one job per Clip ─▶ connector ─▶ text ─▶ extract HTML
                                                              │
        Timeline ◀─ new Version ◀─ sandbox load + test frames ◀┘  (retry with the error, max 2)
```

Jobs run in a queue with at most 3 in parallel. Trivial problems are repaired locally with no LLM call, and revisions send one clip only, to save credits.

**Export.** For each frame at 30 or 60 fps, a bundled headless Chromium calls `seek(t)` and captures the page. The frames are piped to ffmpeg, which encodes H.264. Output is identical on every machine.

**Security.** Everything an LLM writes is untrusted. Clips run in a sandboxed iframe with a strict CSP and no network, and in export Chromium's own sandbox stays on. ffmpeg is started with argument arrays, never a shell. Downloads of bundled tools are pinned by URL and SHA-256. Details in [docs/security.md](docs/security.md).

Full documentation: [docs/architecture.md](docs/architecture.md), [docs/adr/](docs/adr/) (the reasons behind the big choices) and the vocabulary in [GLOSSARY.md](GLOSSARY.md).

## Getting started

Prerequisites: Node.js 22, pnpm 10, a stable Rust toolchain and the [Tauri 2 system requirements](https://v2.tauri.app/start/prerequisites/) (on Linux, the WebKitGTK stack).

```bash
pnpm install                    # JavaScript dependencies (lockfile enforced)
pnpm dev                        # builds the SDK and connectors, then runs the app
pnpm test:sdk                   # Motion SDK tests
pnpm --filter app test          # app tests
pnpm build:app                  # tests, audits and the installer zip (see docs/architecture.md §14)
```

App-level settings (such as `VLAMAZ_MAX_PARALLEL_JOBS`) go in a `.env` copied from [`.env.example`](.env.example). In the installed app, manage them in Settings.

## Dependencies

| Area | Dependencies |
|---|---|
| Frontend | React 19, Vite 7, TypeScript 5, Tailwind CSS 4, Radix UI, zustand 5, lucide-react, class-variance-authority, clsx, tailwind-merge, Fontsource (Rubik, Poppins, Great Vibes) |
| Desktop shell | Tauri 2 (`tauri`, `tauri-plugin-dialog`, `tauri-plugin-opener`), `@tauri-apps/api` |
| Rust backend | serde, serde_json, tokio, tokio-tungstenite, futures-util, base64, sha2, hex, tempfile, keyring (OS credential store) |
| Motion SDK | esbuild, KaTeX (equations, bundled offline), vitest, jsdom |
| Bundled tools | ffmpeg 9.1 (GPL-3.0-or-later, unmodified, started as a separate program), headless Chromium 159 and, on Windows, whisper.cpp (MIT, for dictation), all pinned by URL and SHA-256 in [`tools/tools.lock.json`](tools/tools.lock.json). Speech models download on first start (Settings, Audio) |

Code dependencies are limited to permissive licenses, enforced by `cargo deny`, and `cargo audit` and `pnpm audit` run in CI. The full list with licenses is in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## License

Personal-use license, see [LICENSE](LICENSE). Third-party components keep their own licenses ([THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)).
