# Architecture

This document explains how Monoloth is put together so you can find your way
around quickly. For build instructions, see [CONTRIBUTING.md](CONTRIBUTING.md).

## High-level view

Monoloth is a [Tauri 2](https://tauri.app/) app: a Rust backend hosting the
system WebView, which renders a TypeScript frontend built with Vite. The two
halves talk over Tauri's IPC bridge.

```mermaid
flowchart LR
    subgraph WebView["WebView (frontend/)"]
        APP["app.ts<br/>boot + keydown owner"]
        WS["workspace.ts<br/>workspace lifecycle"]
        GRP["groups.ts<br/>split tree + tabs"]
        SIDE["sidebar.ts<br/>Files/Git, watcher, workspace menu"]
        TERM["terminal.ts<br/>terminal + agent PTY surfaces"]
        EDT["editor.ts / diff.ts<br/>editor, media, previews, diffs"]
        SET["settings.ts<br/>settings + theme, fonts, icon"]
        PAL["palette.ts<br/>command palette"]
        BR["tauri-bridge.ts<br/>window.monolithApi"]
        APP --> WS
        APP --> SIDE
        APP --> SET
        APP --> PAL
        WS --> GRP
        WS --> TERM
        WS --> EDT
        APP --> BR
        WS --> BR
        SIDE --> BR
        TERM --> BR
        EDT --> BR
        SET --> BR
    end

    subgraph Rust["Rust backend (src-tauri/)"]
        CMD["commands/*.rs<br/>IPC handlers"]
        PTY["pty.rs<br/>PTY session manager"]
        CFG["config.rs<br/>global config + profiles"]
        HIST["history.rs<br/>session log"]
        WATCH["watcher.rs<br/>filesystem watcher"]
        CMD --> PTY
        CMD --> CFG
        CMD --> HIST
        CMD --> WATCH
    end

    BR -- "invoke(cmd, args)" --> CMD
    PTY -- "emit('pty-output')" --> TERM
    WATCH -- "emit('fs-change')" --> SIDE
```

The frontend calls backend commands with `invoke()`. The backend streams
terminal output with `pty-output` events and filesystem changes with
`fs-change` events.

## Backend (`src-tauri/src/`)

`main.rs` is the entry point; it calls `lib.rs::run()`. `run()` registers the
Tauri plugins (shell, clipboard manager, dialog, fs, updater, process, and log
in setup), manages `AppConfig`, `HistoryManager`, `PtyManager`, `TreeWatcher`,
and `CancelDownloadState`, and wires the window lifecycle in `setup_window`.
The main window starts hidden in `tauri.conf.json` and is shown during setup
after restoring its size, position, and maximized state. `WindowStateHandler`
throttles geometry saves and, on close, saves the final state, ends history
sessions, and terminates every PTY.

IPC commands are listed in `generate_handler![]` and live in `commands/`, one
file per concern:

| File | Owns |
| --- | --- |
| `terminal.rs` | Starting, writing to, resizing, and terminating PTY sessions; resolving shells and agents; secondary commands (before/parallel/hidden) |
| `shell.rs` | Background commands and launching an external terminal |
| `fs.rs` | Directory listing, previews, file reads/writes, create/rename/move/copy/import/delete, native pickers, reveal in Explorer |
| `git.rs` | Running `git` commands for the sidebar Git view in a workspace root |
| `config.rs` | Reading and writing settings, background config, batch writes, and backups |
| `profile.rs` | Creating, switching, renaming, and deleting profiles and reading profile appearance |
| `history.rs` | Querying session history and changing tracking or retention |
| `image.rs` | Reading images as data URLs and analyzing wallpaper brightness |
| `media.rs` | Desktop wallpaper lookup and media helpers |
| `watcher.rs` | Recursive/non-recursive filesystem watching for the sidebar |
| `clipboard.rs` | Reading clipboard text and writing copied file lists |
| `fonts.rs` | Importing custom fonts, reading them as data URLs, and removing them |
| `app_icons.rs` | Importing/removing custom app icons and applying the selected icon to the window |
| `window.rs` | Custom titlebar controls (minimize, maximize, close) |
| `version.rs` | App version and Windows ConPTY build info |
| `mod.rs` | Shared path/shell utilities (`expand_env_vars`, `parse_path`, `shell_command`) |

Update commands live directly in `lib.rs`: `start_update_download` checks for
updates, downloads and installs with progress streamed over a
`Channel<DownloadEvent>`, and supports cancellation; `cancel_update_download`
signals the cancel state.

The core subsystems sit one level up:

- **`pty.rs`**: the terminal session manager. See below.
- **`config.rs`**: settings and profile serialization. Settings are an untyped
  `serde_json::Value` map behind a lock. It self-heals window state on load
  (out-of-range sizes, the Windows minimized sentinel `-32000`) and writes
  config files atomically.
- **`history.rs`**: records session start/end times, command, and directory for
  terminal/agent sessions. Supports retention pruning and history queries.

## PTY subsystem

`PtyManager` (`pty.rs`) holds a map of session IDs to live sessions and uses
`portable-pty`, which selects ConPTY on Windows and Unix PTYs elsewhere.

- **Spawn.** Starting a terminal or agent surface resolves the command and
  shell, runs any synchronous "before" secondary commands, spawns the PTY, and
  launches parallel/hidden secondary commands as configured. Each terminal or
  agent tab start uses a fresh unique session ID so remounting a workspace
  cannot race an old termination.
- **Stream.** A reader thread reads output in chunks, handles partial UTF-8
  sequences, and emits `pty-output` events tagged with the session ID and a
  generation counter. `send_input` and `resize_terminal` write to and resize
  the live PTY. On the frontend, `tauri-bridge.ts` listens for `pty-output` and
  forwards it to `window.writeToTerm(data, eof, sessionId, generation)`.
- **Teardown.** Terminating kills the child, drops the writer, releases the
  resizer, and joins the reader thread. Retiring a session clears its
  generation counter. On window close, `lib.rs` ends history sessions and calls
  `terminate_all()`.

`lib/terminal-view.js` wraps xterm.js instance creation, including the fit and
WebGL addons and platform terminal options. Agent image paste is handled by
`agent-paste.ts` so pasted images reach the agent's own handler.

## IPC contract

`tauri-bridge.ts` is the single place the frontend touches the backend. With
`withGlobalTauri: true`, it calls `window.__TAURI__.core.invoke` and exposes
`window.monolithApi`. Almost every response is shaped by the bridge:

- `callApi(cmd, args, transform)` returns `{ success: true, ...transform(result) }`
  or `{ success: false, error }`.
- `callApiStrict` throws on failure.
- `callApiValue(cmd, args, fallback)` returns the raw value or a fallback.

Check the bridge method before reading a response field; bridge responses are
not always the bare backend value. Tauri events are exposed as `CustomEvent`s on
`window` (for example `fs-change` becomes `monolith:fschange`, and the sidebar
also reacts to `monolith:workspaceactivate`, `monolith:workspacechange`, and
`monolith:uichange`).

Stable globals shared between classic scripts and modules:

- `window.monolithApi`: bridge methods.
- `window.writeToTerm(data, eof, sessionId, generation)`: PTY output routing.
- `window.__monolithWindowsPty`: Windows ConPTY info, set by `app.ts` before any
  terminal is created.

## Frontend (`frontend/`)

The frontend is a TypeScript application with strict typechecking
(`noUncheckedIndexedAccess` included) built by Vite. `frontend/index.html` is
the only HTML entry; `frontend/src/app.ts` is the only module entry.
`vite.config.ts` roots at `frontend/` and outputs to `frontend/dist`. Classic
scripts are not bundled: a Vite plugin copies `frontend/lib/` and
`frontend/tooltip.js` into `dist`.

CSS load order is load-bearing: `tokens.css`, `colors.css`, `components.css`,
`shell.css`, `skins.css`, then `lib/xterm.css`. Classic scripts load before the
module entry in this order: `lib/xterm.js`, `lib/xterm-addon-fit.js`,
`lib/xterm-addon-webgl.js`, `lib/terminal-view.js`, `lib/dom-utils.js`,
`lib/plugin-updater.js`, `lib/plugin-process.js`, `lib/updater-toast.js`,
`tooltip.js`, then the module script.

### Boot flow

`app.ts` imports the bridge first, waits up to 5 seconds for
`window.monolithApi`, initializes the theme and shared interactions (context
menu, dialog liquid glass, motion drag handlers), registers the terminal,
agent, file, and diff surfaces, loads shortcut overrides, and boots the shell.
It then loads settings, workspace session, sidebar UI, session persistence,
background, palette, settings, tooltip, and updater, and owns the single
delegated `keydown` chain: focus/dialog handling, then palette, settings, active
surface keys, sidebar, and workspace switching.

What's New content is prepared before the hidden animation warm-up in
`warmup.ts` runs, and the dialog opens only after that warm-up finishes.

### Surfaces and workspaces

- `surfaces.ts` is the typed surface registry. `terminal.ts` registers terminal
  and agent PTY surfaces; `editor.ts` registers the file surface (CodeMirror
  text editing, media routing to image/video/audio surfaces, Markdown/HTML/SVG
  and CSV/TSV previews); `diff.ts` registers the git diff surface.
- `workspace.ts` owns the workspace list (pinned flags, active workspace, lazy
  mount/unmount, unload guards, cache limit, session save/restore). Only the
  active workspace is visible; inactive ones may keep running or unload
  according to Settings → Workspace.
- `groups.ts` owns the split layout tree, active group, tab strips, tab
  drag/drop, and pane lifecycle. `session.ts` prepares and trims saved session
  payloads; `workspace.ts` serializes the live state.
- `shell.ts` owns sidebar width/collapse, the window controls, and the group
  bar chrome. The collapse toggle and workspace switcher move into the group
  bar while the sidebar is collapsed.

### Sidebar

`sidebar.ts` renders the Files and Git views, directory cache, workspace menu,
file context actions, internal pointer drag, and external OS drops. `syncWatch`
watches the workspace root plus expanded folders in Files view and the whole
root recursively in Git view. `watcher.rs` drops access events and events whose
paths are under `.git`. External drops arrive as Tauri webview drag-drop events
with physical coordinates, converted to logical pixels before hit-testing.
`import_paths` runs the recursive copy/move on a blocking thread.

### Settings, themes, and motion

`settings.ts` owns the Settings dialog and its tabs: Appearance, Sidebar,
Workspace, Terminal, Agent, Shortcuts, Dialogs, History, and About.
`theme.ts` sets `data-skin`, `data-colors`, and `data-motion` on the document
root; `colors.css` holds built-in palettes (custom sets are generated at
runtime), `skins.css` holds per-skin overrides for solid, transparent, acrylic,
glass, frosted, and aero, and `tokens.css` holds semantic aliases. Floating
surfaces use semantic menu/surface tokens so they follow every skin.

Personalization modules:

- `fonts.ts` and `font-picker.ts`: app/terminal/agent font settings, built-in
  stacks, importing custom fonts through Rust commands, and a searchable fused
  dropdown.
- `app-icon.ts`: bundled PNG presets via Vite's `import.meta.glob`, custom
  image import/removal, and applying the icon through Rust.
- `dialog.ts` and `overlay-fusion.ts`: promise-based modal dialogs, saved
  "Don't ask again" preferences, and the dialog open/close morph.
- `motion.ts`, `seg.ts`, `liquid-glass.ts`, and `context-menu.ts`: the Fluid
  and Legacy animation modes, segmented/card indicators, liquid-glass
  displacement filters, and the shared menu system.
- `whats-new.ts`: curated release highlights with once-per-version gating.
- `warmup.ts`: an invisible post-launch pass that prepares Settings, dialogs,
  menus, and glass maps so the first open is smooth.

## Data and config locations

State lives under `%APPDATA%/Monoloth/` on Windows (and the platform config
directory elsewhere):

- `config.json`: global settings and the active profile.
- `profiles/*.json`: per-profile overrides. Keys not in `GLOBAL_KEYS` are
  profile-overridable; switching profiles deep-merges the chosen profile's
  overrides onto the global base. The v3 UI does not foreground profiles, but
  the backend still supports them.
- `fonts/`: custom font files imported from Settings.
- `app-icons/`: custom app icon images imported from Settings.

`GLOBAL_KEYS` in `config.rs` controls which settings stay global across
profiles (theme, session, sidebar width, window state, pinned workspaces, fonts,
app icon, and similar). Unknown keys are preserved. Config writes are atomic.
Window-state thresholds are constants in `config.rs`, and
`sanitize_window_state()` drops invalid saved geometry.

## Updater system

The updater has two halves:

1. **Backend** (`lib.rs`): `start_update_download` checks for updates via the
   Tauri updater plugin, downloads and installs with progress streamed over a
   `Channel<DownloadEvent>`, and supports cancellation via
   `CancelDownloadState`. The updater endpoint is the cross-platform
   `latest.json` assembled by the `finalize-updater` CI job.
2. **Frontend** (`lib/updater-toast.js` and the updater plugin wrappers): renders
   the update toast with download progress, error handling, retry/cancel, and a
   compact pill during downloads. The toast host is a top-layer popover
   container so it stays above open dialogs. Auto-checks on launch.

## Key design decisions

- **Vite + TypeScript frontend.** The UI is rendered in the system WebView with
  a small, strictly typed module graph; classic vendored scripts remain for
  xterm.js, CodeMirror, and plugin helpers.
- **Untyped config map.** Settings are a `serde_json::Value` map rather than a
  rigid struct, so adding a setting needs no backend schema change. The
  frontend and `defaults()` define the real shape.
- **Surface registry and split tree.** Every tab is a surface with a typed
  lifecycle, and layouts are a serializable split tree that survives reloads
  and workspace switches.
- **`portable-pty` over a custom PTY layer.** It gives one terminal API across
  ConPTY and Unix PTYs. Unique session IDs and generation counters discard
  stale output after a session is replaced.
- **Asset scope is a security boundary.** Media is allowed per file through
  `allow_asset_file`, never by scoping whole drives. Markdown and HTML preview
  references are containment-checked against the workspace, and HTML previews
  run in a sandboxed iframe with a restrictive content policy.
