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
        EXT["extension-surface.ts<br/>sandboxed surfaces + bridge"]
        EXTS["extensions.ts / extensions-ui.ts<br/>pack state + Settings"]
        SET["settings.ts<br/>settings + theme, fonts, icon"]
        PAL["palette.ts<br/>command palette"]
        BR["tauri-bridge.ts<br/>window.monolithApi"]
        APP --> WS
        APP --> SIDE
        APP --> SET
        APP --> PAL
        APP --> EXT
        APP --> EXTS
        WS --> GRP
        WS --> TERM
        WS --> EDT
        WS --> EXT
        EXT --> BR
        APP --> BR
        WS --> BR
        SIDE --> BR
        TERM --> BR
        EDT --> BR
        SET --> BR
        SET --> EXTS
        EXTS --> BR
    end

    subgraph Rust["Rust backend (src-tauri/)"]
        CMD["commands/*.rs<br/>IPC handlers"]
        PTY["pty.rs<br/>PTY session manager"]
        CFG["config.rs<br/>global config + profiles"]
        HIST["history.rs<br/>session log"]
        WATCH["watcher.rs<br/>filesystem watcher"]
        EXTB["extensions.rs<br/>packs, storage, asset CSP"]
        CRED["credentials.rs<br/>OS credential store"]
        SVC["services.rs<br/>loopback proxy + streams + sockets"]
        MGD["managed.rs<br/>managed launches + job objects"]
        CMD --> PTY
        CMD --> CFG
        CMD --> HIST
        CMD --> WATCH
        CMD --> EXTB
        CMD --> SVC
        CMD --> MGD
        SVC --> CRED
        MGD --> CRED
    end

    BR -- "invoke(cmd, args)" --> CMD
    PTY -- "emit('pty-output')" --> TERM
    WATCH -- "emit('fs-change')" --> SIDE
```

The frontend calls backend commands with `invoke()`. The backend streams
terminal output with `pty-output` events and filesystem changes with
`fs-change` events, and streams local service data over Tauri channels.
Extension assets are served through the custom `monoloth-ext` protocol.

## Project structure

<details>
<summary><b>View directory layout</b></summary>

```text
Monoloth/
├── package.json                # npm scripts and the Vite/Vitest toolchain
├── vite.config.ts              # Vite root, build, and classic-asset copy
├── tsconfig.json               # Strict TypeScript config
├── src-tauri/                  # Rust backend
│   ├── src/
│   │   ├── main.rs             # Entry point
│   │   ├── lib.rs              # Tauri setup, window events, update commands
│   │   ├── commands/           # IPC command handlers
│   │   │   ├── app_icons.rs    # App icon import, removal, and application
│   │   │   ├── clipboard.rs    # Clipboard reads for paste
│   │   │   ├── config.rs       # Configuration store and background settings
│   │   │   ├── extensions.rs   # Extension packs, storage, and asset protocol
│   │   │   ├── fonts.rs        # Custom font import, removal, and data URLs
│   │   │   ├── fs.rs           # File system operations and previews
│   │   │   ├── git.rs          # Git command execution
│   │   │   ├── history.rs      # Session history queries
│   │   │   ├── image.rs        # Image reading and brightness analysis
│   │   │   ├── managed.rs      # Managed service launcher commands
│   │   │   ├── browser.rs      # Browser child webview commands
│   │   │   ├── mcp.rs          # MCP settings and listener commands
│   │   │   ├── native_context.rs # Native context sync command
│   │   │   ├── tasks.rs        # Tasks board commands
│   │   │   ├── whiteboards.rs  # Whiteboard commands and change events
│   │   │   ├── mod.rs          # Shared path/shell utilities
│   │   │   ├── profile.rs      # Profile storage for the v2 migration
│   │   │   ├── services.rs     # Local service connections, streams, and sockets
│   │   │   ├── shell.rs        # Background and external terminal execution
│   │   │   ├── terminal.rs     # PTY session management and command resolution
│   │   │   ├── version.rs      # Version and Windows PTY info
│   │   │   ├── watcher.rs      # Sidebar file watcher
│   │   │   └── window.rs       # Window controls
│   │   ├── config.rs           # AppConfig, the config store
│   │   ├── credentials.rs      # Session and OS credential store helpers
│   │   ├── extensions.rs       # Pack validation, asset paths, storage, CSS checks
│   │   ├── history.rs          # HistoryManager, session tracking
│   │   ├── managed.rs          # ManagedState, launcher lifecycle
│   │   ├── browser.rs          # Browser session state, page tools, profile data
│   │   ├── browser_agent.js    # Injected browser page instrumentation
│   │   ├── browser_tools.js    # Browser page tool runtime
│   │   ├── events.rs           # Shared backend event names
│   │   ├── mcp.rs              # MCP listener, protocol, and status
│   │   ├── mcp_bridge.rs       # Stdio bridge for `Monoloth.exe mcp`
│   │   ├── mcp_tools.rs        # MCP tool schemas, permissions, handlers
│   │   ├── native_context.rs   # Native focus and workspace snapshots
│   │   ├── tasks.rs            # Tasks board storage and mutations
│   │   ├── whiteboards.rs      # Whiteboard library storage, validation, assets
│   │   ├── whiteboard_snapshot.rs # Rust PNG compositor for MCP board snapshots
│   │   ├── terminal_output.rs  # Bounded terminal output buffers
│   │   ├── pty.rs              # PtyManager, PTY lifecycle
│   │   └── services.rs         # LocalServiceState, loopback proxy, streams, sockets
│   ├── Cargo.toml
│   └── tauri.conf.json
├── frontend/
│   ├── index.html              # HTML shell and dialogs
│   ├── src/                    # TypeScript application modules
│   │   ├── app.ts              # Boot chain and keydown owner
│   │   ├── workspace.ts        # Workspace lifecycle and session
│   │   ├── groups.ts           # Split tree, tab strips, and drag
│   │   ├── surfaces.ts         # Surface registry
│   │   ├── extension-bridge.ts # Bridge protocol and permission checks
│   │   ├── extension-services.ts # Connection dialogs and managed service UI
│   │   ├── extension-surface.ts # Sandboxed surface runtime and bridge host
│   │   ├── extensions.ts       # Extension state, themes, and surface metadata
│   │   ├── extensions-ui.ts    # Settings → Extensions panel
│   │   ├── browser.ts          # Browser tab surface and toolbar
│   │   ├── browser-url.ts      # Browser URL helpers and width presets
│   │   ├── events.ts           # Shared frontend event names
│   │   ├── mcp-settings.ts     # Settings → MCP panel
│   │   ├── mcp-snippet.ts      # Agent MCP config snippets
│   │   ├── native-context.ts   # Frontend native context sync
│   │   ├── overlay-lock.ts     # Native browser view overlay lock
│   │   ├── tasks-state.ts      # Tasks board state helpers
│   │   ├── tasks.ts            # Tasks tab surface
│   │   ├── whiteboard.ts       # Whiteboard surface, tools, autosave, boards panel
│   │   ├── whiteboard-model.ts # Whiteboard types, geometry, ops, undo, dirty tracker
│   │   ├── whiteboard-render.ts # Canvas renderer, rough.js cache, theme palette
│   │   ├── whiteboard-io.ts    # SVG export, clipboard and export helpers
│   │   ├── surface-icon.ts     # Inline SVG surface tab icons
│   │   ├── sidebar.ts          # Files/Git views and workspace menu
│   │   ├── settings.ts         # Settings dialog
│   │   ├── theme.ts            # Skins, colour sets, and extension themes
│   │   ├── fonts.ts            # Font settings and custom FontFace loading
│   │   ├── font-picker.ts      # Searchable font dropdown
│   │   ├── app-icon.ts         # App icon presets and custom icon picker
│   │   ├── app-icons/          # Bundled PNG app icon presets
│   │   ├── whats-new.ts        # Release highlights popup
│   │   ├── warmup.ts           # Hidden animation warm-up after launch
│   │   ├── terminal.ts         # PTY surfaces
│   │   ├── context-menu.ts     # Shared right-click menu system
│   │   └── icons.ts            # Shared SVG icon helper
│   ├── lib/                    # Vendored xterm, CodeMirror, and classic pre-module scripts
│   ├── tokens.css              # Semantic token aliases
│   ├── colors.css              # Built-in palettes
│   ├── components.css          # Component styles
│   ├── shell.css               # Shell and menu styles
│   └── skins.css               # Skin layers
├── assets/
│   ├── icon.png
│   ├── icon.ico
│   └── screenshots/
├── extensions/                 # Extension pack author documentation
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug report + feature request forms
│   └── workflows/release.yml   # Cross-platform build & release matrix
├── ARCHITECTURE.md             # System architecture overview
├── CONTRIBUTING.md             # Build, style, and PR guide
├── CHANGELOG.md                # Release history
├── CONFIGURATION.md            # Config storage, options, and Settings tabs
├── EXTENSIONS.md               # Extension packs, bridge API, and local services
└── SECURITY.md                 # Security reporting and app scope
```

</details>

## Backend (`src-tauri/src/`)

`main.rs` is the entry point; it calls `lib.rs::run()`. `run()` registers the
`monoloth-ext` URI scheme protocol for extension assets, then registers the Tauri
plugins (shell, clipboard manager, dialog, fs, updater, process, and log in
setup), manages `AppConfig`, `HistoryManager`, `PtyManager`, `TreeWatcher`,
`LocalServiceState`, `ManagedState`, and `CancelDownloadState`, and wires the
window lifecycle in `setup_window`. The main window starts hidden in
`tauri.conf.json` and is shown during setup after restoring its size, position,
and maximized state. `WindowStateHandler` throttles geometry saves and, on
close, saves the final state, ends history sessions, and terminates every PTY.
`ManagedState` stops any running managed services when the app exits.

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
| `extensions.rs` | Listing, installing, enabling, removing, and validating extension packs; extension storage and asset protocol responses |
| `services.rs` | Approving and removing local service connections; proxied HTTP requests, SSE/text streams, and loopback WebSockets |
| `managed.rs` | Listing declared launchers, saving executable overrides, starting/listing/stopping managed services, resolving Windows shims and job objects, and stopping a surface's own service |
| `browser.rs` | Creating, sizing, navigating, closing, and clearing embedded browser child webviews; page state and tool evaluation |
| `tasks.rs` | Workspace-scoped Tasks boards: todo lists, items, notes, atomic storage, corruption reset |
| `whiteboards.rs` | Workspace-scoped Whiteboard library: board documents, element validation, image asset storage, duplicate and delete, clipboard image and export file commands |
| `native_context.rs` | Native workspace, tab, focus, and terminal snapshots for MCP target resolution |
| `mcp.rs` | Local loopback MCP listener, token auth, JSON-RPC tools protocol, and lifecycle status |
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
- **`extensions.rs`**: validates `extension.json` manifests and theme CSS,
  installs packs from folders or zips through a staging directory, resolves
  extension asset paths, and manages per-key extension storage with legacy
  `storage.json` migration.
- **`credentials.rs`**: keeps connection secrets in a session cache and stores
  them in the OS credential store (Windows Credential Manager, macOS Keychain,
  or Linux Secret Service via `secret-tool`).
- **`services.rs`**: stores approved local connection metadata, validates
  loopback URLs, request paths and headers, injects auth, proxies requests with
  text or base64 responses and per-request timeouts, parses SSE streams, proxies
  loopback WebSockets through `tokio-tungstenite`, and tracks active streams,
  sockets, and managed connections.
- **`managed.rs`**: owns `ManagedState`, starts manifest-declared services with
  generated loopback ports and credentials, resolves `{extensionDir}` and
  Windows `.cmd`/`.bat` shims, places children in Windows Job Objects, polls
  readiness, reuses or reaps processes, supports surface-owned `stopManaged`,
  and manages launcher executable overrides.
- **`browser.rs`**: owns `BrowserState`, one session per Browser tab (history

  entries, current URL and title, loading/error state, focus order, creation
  order). Page instrumentation (`browser_agent.js`) records console, errors,
  history, and network events, while `browser_tools.js` exposes snapshot and
  interaction helpers through `eval_tool`; `wait_for_navigation` waits for full
  or same-document navigation with a timeout. `clear_browsing_data` clears the
  shared webview profile through the main window.
- **`events.rs`**: shared backend event-name constants for `tasks-change`,
  `whiteboards-change`, `browser-state`, `browser-menu`, and
  `browser-menu-prepare`.
- **`tasks.rs`**: owns `TasksStore`, a mutex-guarded, atomically written
  `tasks.json` wrapper with a file-level version and per-workspace boards.
  Mutations validate limits and emit `tasks-change` from command handlers.
- **`whiteboards.rs`**: owns `WhiteboardsStore`, a mutex-guarded library under
  `whiteboards/` with `library.json`, `boards/<boardId>.json`, and
  `assets/<boardId>/`. It validates and normalizes elements, applies commit ops
  per element with a monotonic revision, imports raster images with size and
  pixel limits, copies assets on duplicate, removes them on delete, and backs
  edits with atomic writes. Frontend autosave sends dirty upserts and deletes
  through `commit_whiteboard`; MCP tools use the same store and every mutation
  emits `whiteboards-change` for live refresh.
- **`terminal_output.rs`**: bounded per-PTY output buffers (256 KiB) with
  stripped-output snapshots, size tracking, and exited state, wired into
  `PtyManager` read loops, resize, and termination.
- **`native_context.rs`**: stores the latest frontend snapshot (open
  workspaces, loaded tabs, plain terminal metadata, default terminal and browser
  ids) behind an increasing revision guard and resolves MCP targets against live
  state.
- **`mcp.rs`**: owns `McpState` and the MCP JSON-RPC protocol. The listener
  binds `127.0.0.1:0`, authenticates the first line with a random token, writes
  `mcp-endpoint.json`, handles `initialize`, `ping`, tool discovery/calls, and
  empty resource/prompt lists, and stops connections when disabled or exiting.
- **`mcp_bridge.rs`**: `run_mcp_stdio_bridge` powers `Monoloth.exe mcp`; it reads
  the endpoint file, connects to loopback, authenticates, and forwards
  newline-delimited JSON-RPC between stdin/stdout and the socket with an 8 MiB
  line cap. `mcp_tools.rs` defines the 38 tools, permission checks, and tool
  handlers for terminals, Browser, Tasks, notes, Whiteboards, Git diffs, and
  tabs. `tabs_list` reads the tab list pushed in the native context snapshot;
  `tab_open` and `tab_close` check the surface-specific permission and emit
  `tab-open` or `tab-close` for the frontend to open, focus, or close tabs.
  `whiteboard_open` and `git_open_diff` use the same `tab-open` path.
  `whiteboard_snapshot` uses `whiteboard_snapshot.rs` to composite placed
  images, geometric annotations, and text labels (with a built-in bitmap font
  for text, sticky notes, and frame titles) into a PNG returned as MCP image
  content.

## Extensions subsystem

Extensions are split between host-side pack management and the sandboxed
surface runtime:

- **Packs and assets (backend).** `extensions.rs` validates API version 1
  manifests, file and archive limits, entry and icon containment, theme CSS
  rules, and replacement staging. `commands/extensions.rs` handles the
  `monoloth-ext` asset protocol with path containment, per-pack CSP on HTML
  responses, and injected context-menu script. Removing a pack stops its
  managed services, cancels its streams, removes its connections and secrets,
  and clears launcher overrides.
- **Surface runtime (frontend).** `extension-surface.ts` registers the generic
  `extension` tab surface. Each surface runs in an iframe with
  `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`, and an opaque
  origin. `extension-bridge.ts` validates the v1 `postMessage` envelope, size
  cap, method allowlist, sender frame, and manifest permissions.
  `extension-surface.ts` handles theme, workspace, title, storage, host actions,
  and service bridge calls, stream and socket queueing, unavailable states, and
  cleanup on dispose.
  `extensions.ts`, `extensions-ui.ts`, and `extension-services.ts` hold pack
  state, the Settings panel, connection dialogs, and managed service UI.
  `groups.ts` and `session.ts` persist extension tabs and show surface icons in
  tab strips and the New Tab menu.
- **Themes.** `extensions.ts` maps enabled theme packs to `ExtensionTheme`
  entries. `theme.ts` loads the selected pack's stylesheet and stores its id
  beside the skin and color settings; Appearance lists theme packs beside the
  built-in skins.
- **Local services and credentials.** `services.rs` stores approved connection
  metadata under `extensions.connections`; secrets live in the OS credential
  store or session cache and never in config. Requests and WebSockets are
  restricted to loopback base URLs, validated paths, allowed headers,
  non-redirect responses, and size, timeout, stream, and socket limits.
  `LocalServiceState` tracks active streams, active sockets, and in-memory
  managed connections.
- **Managed services.** `managed.rs` keeps running children and Windows Job
  Object handles in `ManagedState`, starts batch shims through `cmd.exe` on
  Windows and other commands directly without a shell, waits for the readiness
  path, reuses one instance per extension/service/workspace, lets surfaces stop
  their own service, and stops or reaps process trees on user action, pack
  removal, or app exit. Manifest declarations and lifecycle rules are documented
  in `extensions/surfaces/managed-services.md`.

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
- `window.MonolothMenuFusion` and `window.MonolothTooltip`: shared menu morph
  and tooltip controllers.

Extension bridge traffic uses `postMessage` between the host and each surface
iframe, and the host emits `monolith:extensionschange`,
`monolith:connectionschange`, `monolith:managedchange`, `monolith:themechange`,
and `monolith:fontchange` window events as extension state, theme, or font
state changes.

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
`window.monolithApi`, reads saved theme and sidebar width, initializes
extensions, migrates and installs the theme with any extension themes, and sets
up shared interactions (context menu, dialog liquid glass, motion drag
handlers). After loading Windows PTY info, it registers the terminal, agent,
file, diff, tasks, whiteboard, browser, and extension surfaces, loads shortcut overrides,
and boots the shell. It then restores settings, workspace session, sidebar UI,
session persistence, and background; starts the palette, settings, tooltip, and
updater; opens What's New after the warm-up; and owns the single delegated
`keydown` chain: focus/dialog handling, then palette, settings, active surface
keys, sidebar, and workspace switching.

What's New content is prepared before the hidden animation warm-up in
`warmup.ts` runs, and the dialog opens only after that warm-up finishes.
Showing the dialog records `whats_new_seen_version` so launch highlights appear
once per version; the Changelog button in Settings → About reopens them on
demand without resetting that preference.

### Surfaces and workspaces

- `surfaces.ts` is the typed surface registry. `terminal.ts` registers terminal
  and agent PTY surfaces; `editor.ts` registers the file surface (CodeMirror
  text editing, media routing to image/video/audio surfaces, Markdown/HTML/SVG
  and CSV/TSV previews); `diff.ts` registers the git diff surface;
  `whiteboard.ts` registers the native Whiteboard canvas surface with pure
  model/geometry in `whiteboard-model.ts`, canvas and rough.js rendering in
  `whiteboard-render.ts`, and SVG export and file helpers in `whiteboard-io.ts`;
  `extension-surface.ts` registers the sandboxed extension surface and its bridge-backed streams and sockets.
- `workspace.ts` owns the workspace list (pinned flags, active workspace, lazy
  mount/unmount, unload guards, cache limit, session save/restore). Only the
  active workspace is visible; inactive ones may keep running or unload
  according to Settings → Workspace.
- `groups.ts` owns the split layout tree, active group, tab strips, tab
  drag/drop, and pane lifecycle. It also persists extension tabs, shows their
  icons in tab strips, lists enabled surfaces in the New Tab menu, and handles
  `monolith:tabtitle` and `monolith:tabclose` events from surfaces. `session.ts`
  prepares and trims saved session payloads; `workspace.ts` serializes the live
  state.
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
Workspace, Terminal, Agent, Extensions, MCP, Shortcuts, Dialogs, History, and
About.
`theme.ts` sets `data-skin`, `data-colors`, and `data-motion` on the document
root and loads an active extension theme stylesheet; `colors.css` holds
built-in palettes (custom sets are generated at runtime), `skins.css` holds
per-skin overrides for solid, transparent, acrylic, glass, frosted, and aero,
and `tokens.css` holds semantic aliases. Floating surfaces use semantic
menu/surface tokens so they follow every skin.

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
- `extensions.ts`, `extensions-ui.ts`, `extension-services.ts`,
  `extension-surface.ts`, `extension-bridge.ts`, and `surface-icon.ts`:
  extension pack state, Settings → Extensions UI, connection and managed
  service dialogs, sandboxed surface runtime, bridge protocol, and inline SVG
  tab icons.
- `whats-new.ts`: curated release highlights with once-per-version gating.
  Highlights mark the version as seen when shown and can be reopened from the
  Changelog button in Settings → About.
- `events.ts`: shared frontend event-name constants matching `events.rs` and
  the `monolith:*` window events.
- `warmup.ts`: an invisible post-launch pass that prepares Settings, dialogs,
  menus, and glass maps so the first open is smooth.

## Data and config locations

State lives under `%APPDATA%/Monoloth/` on Windows (and the platform config
directory elsewhere):

- `config.json`: global settings, extension state (`extensions.enabled`,
  local connection metadata under `extensions.connections`, and launcher
  executable overrides under `extensions.launcher`), MCP settings (`mcp`), and
  the active profile.
- `tasks.json`: versioned wrapper around per-workspace Tasks boards under
  `boards`; corrupt files are backed up to `tasks.corrupt-<ms>.json` by reset.
- `whiteboards/`: Whiteboard library: `library.json` maps workspace keys to
  board summaries, `boards/<boardId>.json` stores each board document and
  revision, and `assets/<boardId>/<assetId>.<ext>` stores pasted or dropped
  images. Deleting a board removes its document and asset folder.
- `mcp-endpoint.json`: active MCP listener port and session token while MCP is
  running; removed on disable or clean exit.
- `profiles/*.json`: per-profile overrides. Keys not in `GLOBAL_KEYS` are
  profile-overridable; switching profiles deep-merges the chosen profile's
  overrides onto the global base. The v3 UI does not foreground profiles, but
  the backend still supports them.
- `extensions/<id>/`: installed theme and surface packs, installed from folders
  or zips.
- `extension-data/<id>/storage/*.json`: per-key surface storage (256 MB quota
  per extension); legacy `storage.json` files are migrated automatically.
- `fonts/`: custom font files imported from Settings.
- `app-icons/`: custom app icon images imported from Settings.

Connection secrets are stored in the OS credential store (Windows Credential
Manager, macOS Keychain, or Linux Secret Service via `secret-tool`) or kept in
session memory when the store is unavailable; managed service passwords exist
only in memory for the lifetime of the process.

`GLOBAL_KEYS` in `config.rs` controls which settings stay global across
profiles (theme, extensions, MCP, session, sidebar width, window state, pinned
workspaces, fonts, app icon, and similar). Unknown keys are preserved. Config
writes are atomic. Window-state thresholds are constants in `config.rs`, and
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

## Tasks, Browser, and MCP

- **Tasks.** `frontend/src/tasks.ts` registers the `tasks` surface and renders
  a shared board for the owning workspace root: named todo lists with inline
  editing and notes. Dirty fields
  defer `tasks-change` reloads until the local save completes, preserving
  drafts on failure with retry/discard actions. Deleting a todo list, task, or
  note confirms through the shared dialog with `confirmDeleteTodoList`,
  `confirmDeleteTask`, and `confirmDeleteNote` preferences. The backend store
  is shared by Tauri commands and MCP tools; `update_task_note` updates one
  field so note title and body edits do not clobber each other.
- **Browser.** `frontend/src/browser.ts` registers the `browser` surface with a
  toolbar (Back, Forward, Reload, address bar, Open external, S/M/L/Full width
  presets) and a viewport frame. The native child webview is created through
  `Window::add_child`, requires Tauri's `unstable` feature, and is positioned
  from measured DOM bounds and device pixel ratio. `overlay-lock.ts` hides the
  child while context menus, dialogs, palette, Settings, What's New, or the New
  Tab menu are open, using a locally captured frame snapshot behind partial
  overlaps when available. The main `WebviewWindow` handle is managed as
  `MainWindow` because `get_webview_window("main")` stops resolving once a
  differently labeled child exists. Navigation is limited to http(s) plus the
  internal `about:blank`; session restore keeps valid URLs and width presets
  only. Instrumentation covers title/URL updates, SPA history, console, page
  errors, and best-effort fetch/XHR records. Context-menu overlaps capture the
  visible Browser pane through `browser_capture_frame`; the image stays in the
  renderer for the menu background and is not stored or uploaded. Page
  context-menu notifications use the reserved `https://monolith-menu.invalid`
  navigation channel intercepted by `on_navigation`, so remote Browser pages
  need no Tauri event permission. Browser profile data (cookies, site storage,
  cache, and service workers) persists across restarts and is cleared through
  `clear_all_browsing_data`, exposed as the `clear_browser_data` command and
  `browser_clear_data` MCP tool.
- **MCP.** Native context sync (`native-context.ts`) sends revisioned snapshots
  on workspace, tab, title, focus, and terminal lifecycle changes. MCP tools
  resolve explicit ids directly against live state and otherwise use the
  active or most recently focused default, with first-in-tab-order tie breaks.
  `tools/list` always advertises the full tool set; `tools/call` checks write
  toggles at call time and returns `isError` text naming the relevant
  Settings → MCP toggle when denied. Terminal output is buffered for plain
  terminal tabs only (agent tabs and hidden secondary sessions are excluded).
  Browser tools evaluate synchronously on the page and may target hidden live
  tabs; Tasks tools operate on open workspaces and emit `tasks-change` after
  mutations. `browser_clear_data` is a Browser control tool that clears the
  shared profile and warns that open tabs keep in-memory state until reloaded.
  Settings → MCP reads config, shows live status, clears Browser data, and
  renders copyable stdio snippets without editing agent config files.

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
- **Extensions are untrusted local code with explicit boundaries.** Theme packs
  are CSS-only and validated against remote or escaping resources. Surface
  packs run in opaque-origin sandboxed iframes with a per-pack CSP and a
  permission-gated `postMessage` bridge. Extension assets are served only from
  the pack's contained folder through the `monoloth-ext` protocol, local
  service access is limited to approved loopback connections with credentials
  held by the host, and managed service launches require confirmation and clean
  up with the pack or app.
