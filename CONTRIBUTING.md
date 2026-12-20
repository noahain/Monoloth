# Contributing to Monoloth

Thanks for your interest in Monoloth. This guide covers what you need to build,
run, and submit changes.

## Prerequisites

- [Rust](https://www.rust-lang.org/tools/install) 1.77.2 or newer
- [Node.js](https://nodejs.org/) 24 and npm
- [C++ Build Tools](https://learn.microsoft.com/en-us/cpp/build/vscpp-step-0-installation)
  (Windows)
- [WebView2 runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)
  (preinstalled on Windows 11; the installer fetches it on Windows 10)

Linux and macOS builds work too. For Linux you also need the webkit2gtk
development packages (see the dependency list in
`.github/workflows/release.yml`).

## Build and run

Run these from the repository root:

```bash
npm install

npm run typecheck        # tsc --noEmit
npm run test             # Vitest unit tests
npm run test:legacy      # classic-script tests (must run from repo root)
npm run build            # typecheck + Vite bundle into frontend/dist

npm run tauri dev        # Vite dev server on :1420 + Tauri window
npm run tauri build      # release build
```

Rust checks and tests run from `src-tauri/`:

```bash
cargo check
cargo test
```

## Project layout

The Rust backend and Tauri configuration live in `src-tauri/`. The frontend is a
TypeScript application built with Vite in `frontend/`; `frontend/src/app.ts` is
the module entry point, and classic scripts in `frontend/lib/` plus
`frontend/tooltip.js` are copied into `frontend/dist` by the build. Extension
pack author documentation lives in [extensions/README.md](extensions/README.md).
See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces fit together.

## Code style

- Match the surrounding style.
- Keep frontend code in TypeScript under `frontend/src/`; the build is strict
  (`npm run typecheck`). Classic files in `frontend/lib/` are not bundled.
- Use existing CSS tokens and component classes rather than one-off styles; see
  `frontend/tokens.css`, `frontend/components.css`, and `frontend/skins.css`.
- No formatter or linter is configured; do not add one without discussing it
  first.
- Run `npm run typecheck`, `npm run test`, `npm run test:legacy`, and
  `npm run build` before opening a PR.

## Reporting bugs and requesting features

Open an issue. The
[bug report](.github/ISSUE_TEMPLATE/bug_report.yml) and
[feature request](.github/ISSUE_TEMPLATE/feature_request.yml) templates ask for
the details that save a round-trip, like your Monoloth version, OS, and which
CLI agent you run.

## Pull requests

- Branch from `beta` with a short, descriptive, hyphenated name (for example
  `session-recovery`). The `beta` branch is the active development branch;
  `main` tracks released versions.
- Keep each PR focused on one change.
- Use commit messages in the form `type(scope): summary`.
- Write a clear description of what changed and how you tested it.
- By contributing, you agree that your contributions are licensed under the project's GPL-3.0-only license.
- Make sure the test suites pass.

Reviews check correctness, that the change stays scoped, cross-platform
behavior where relevant, and that tests cover new logic.
