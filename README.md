<div align="center">
  <img src="assets/icon.png" width="144" height="144" alt="Monoloth" />
<div id="toc">
  <ul style="list-style: none">
    <summary>
      <h1>Monoloth</h1>
    </summary>
  </ul>
</div>

  <p><strong>Agent-agnostic desktop shell for CLI coding tools</strong></p>

  <p>Run OpenCode, Claude Code, and other CLI agents in a real desktop window instead of a bare terminal.</p>

  <p>
    <img src="https://img.shields.io/badge/version-3.0.0-blue" alt="version" />
    <img src="https://img.shields.io/badge/license-MIT-green" alt="license" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="platform" />
    <img src="https://img.shields.io/badge/rust-1.77.2-orange" alt="rust" />
    <img src="https://img.shields.io/badge/tauri-2.11.1-purple" alt="tauri" />
  </p>
</div>

[![Monoloth Main Window](assets/screenshots/main-app-08172026.png)](https://github.com/noahain/Monoloth/releases/latest)

---

Monoloth wraps CLI coding agents (like OpenCode and Claude Code) in a native desktop shell on Windows, macOS, and Linux. Choose a project directory to start a session with integrated terminal emulation, multi-tab workspaces, and session history tracking.

We built the backend with Tauri 2 and Rust, and the frontend with TypeScript on Vite. `npm run build` typechecks and bundles it into `frontend/dist`.

### Download

Grab a prebuilt binary from the [latest release](https://github.com/noahain/Monoloth/releases/latest). No toolchain required.

**Which file?**

- **Windows**: `Monoloth_*_x64-setup.exe` (NSIS) or `Monoloth_*_x64_en-US.msi` to install; `Monoloth_*_x64_portable.exe` to run without installing.
- **macOS**: `Monoloth_*_aarch64.dmg` for Apple Silicon, `Monoloth_*_x64.dmg` for Intel. Portable `.app.zip` variants also available for both architectures.
- **Linux**: `Monoloth_*_amd64.AppImage` runs on any distro; grab the `.deb` or `.rpm` if you prefer your package manager.

Ignore `.sig`, `.app.tar.gz`, and `.app.tar.gz.sig` files. The auto-updater uses those, and you don't need them for a manual download.

| Platform | Downloads | Notes |
| -------- | --------- | ----- |
| Windows | `_x64-setup.exe`, `_x64_en-US.msi`, `_x64_portable.exe` | MSI or NSIS for install; portable is a single file |
| macOS (Apple Silicon) | `_aarch64.dmg`, `_aarch64_portable.app.zip` | DMG is the standard installer |
| macOS (Intel) | `_x64.dmg`, `_x64_portable.app.zip` | DMG is the standard installer |
| Linux | `_amd64.AppImage`, `_amd64.deb`, `.x86_64.rpm` | AppImage is portable; deb/rpm for package managers |

The app updates itself after that: it checks the release feed, verifies the minisign signature, and installs the new version on your confirmation.

### Build & Run

Install the Rust toolchain and Node.js 24, then:

```bash
# Clone the repository
git clone https://github.com/noahain/Monoloth.git
cd Monoloth

# Install the frontend toolchain
npm install

# Typecheck, test, and bundle
npm run typecheck
npm run test
npm run test:legacy
npm run build

# Run in development mode (Vite on :1420, then the Tauri window)
npm run tauri dev

# Build the release executable
npm run tauri build
```

`npm run test:legacy` must run from the repo root. Rust checks and tests are still available from `src-tauri/` (`cargo check`, `cargo test`).

### Features

- **Multi-workspace shell** — tabs, split panes, drag-to-split, per-workspace restore, and a cached-workspace pool
- **Multi-tab terminal** with xterm.js WebGL rendering, a resizable secondary panel, and agent tabs
- **Agent-agnostic launcher** — Claude Code, Codex, OpenCode, and Cursor built in, plus custom agents and per-launch secondary commands
- **Command palette** (`Ctrl+P`) with fuzzy filtering, sub-palettes, and keyboard navigation
- **Five skins and nine colour sets** — Solid, Transparent, Acrylic, Glass, Aero; Graphite plus Claude, Apple, Dragon, Nightfall, Fjord, Kiln, Harbor, and OLED; background images, gradients, colours, and wallpapers
- **Side dock** — lazy file tree with an inline editor, plus a git view with changes, diffs, and history
- **Right-click menus** across tabs, groups, panes, files, git, text fields, and the titlebar
- **Rebindable keyboard shortcuts** with an interactive editor
- **Session history** with adaptive ranges and a per-tool chart

### Visual Gallery

<div style="display: flex; justify-content: space-between; width: 100%; gap: 20px; margin-bottom: 24px;">
  <img src="assets/screenshots/command-palette.png" alt="Command palette overlay" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
  <img src="assets/screenshots/settings.png" alt="Startup configuration tab" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
</div>

<div style="display: flex; justify-content: space-between; width: 100%; gap: 20px;">
  <img src="assets/screenshots/backgrounds.png" alt="Appearance settings tab" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
  <img src="assets/screenshots/history.png" alt="Session logs tab" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
</div>


### Customization Presets

<div style="display: flex; justify-content: space-between; width: 100%; gap: 20px;">
  <img src="assets/screenshots/preset-minimal.png" alt="Solid dark preset" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
  <img src="assets/screenshots/preset-vibrant.png" alt="Vibrant glass preset" style="width: 48%; height: auto; border: none; filter: drop-shadow(0px 8px 16px rgba(0,0,0,0.25));" />
</div>




### How it works

Monoloth runs each terminal session in its own PTY (pseudoterminal) managed by `portable-pty`. Each PTY maps to a tab-scoped xterm.js instance with WebGL rendering. Session generation tokens prevent output from terminated sessions from writing to the wrong tab.

The v3 frontend is a TypeScript application built by Vite. `frontend/src/app.ts` is the only module entry; it wires the typed `window.monolithApi` bridge, the workspace/sidebar/settings modules, and the PTY listener. `npm run tauri dev` starts Vite and the Tauri window together.

### Prerequisites

- **Rust toolchain** 1.77.2 or newer
- **Node.js** 24 and npm (Vite/TypeScript build)
- **Windows**: Windows 10 or newer (the installer fetches the WebView2 runtime) and [C++ Build Tools](https://learn.microsoft.com/en-us/cpp/build/vscpp-step-0-installation)
- **macOS / Linux**: builds are supported; on Linux install the webkit2gtk development packages (see the dependency list in `.github/workflows/release.yml`)

### Project Structure

<details>
<summary><b>View Directory Layout</b></summary>

```
Monoloth/
├── src-tauri/                  # Rust backend
│   ├── src/
│   │   ├── main.rs             # Entry point
│   │   ├── lib.rs              # Tauri setup, window events, update commands
│   │   ├── commands/           # IPC command handlers
│   │   │   ├── config.rs       # Profile and background configuration
│   │   │   ├── fs.rs           # File system operations and previews
│   │   │   ├── history.rs      # Session history queries
│   │   │   ├── image.rs        # Image reading and brightness analysis
│   │   │   ├── mod.rs          # Shared path/shell utilities
│   │   │   ├── profile.rs      # Profile CRUD operations
│   │   │   ├── shell.rs        # Background and external terminal execution
│   │   │   ├── terminal.rs     # PTY session management and command resolution
│   │   │   ├── version.rs      # Version and Windows PTY info
│   │   │   └── window.rs       # Window controls
│   │   ├── config.rs           # AppConfig — profile-aware config store
│   │   ├── history.rs          # HistoryManager — session tracking
│   │   └── pty.rs              # PtyManager — PTY lifecycle
│   ├── Cargo.toml
│   └── tauri.conf.json
├── frontend/
│   ├── index.html              # HTML shell and dialogs
│   ├── src/                    # TypeScript application modules
│   │   ├── app.ts              # Boot chain and keydown owner
│   │   ├── workspace.ts        # Workspace lifecycle and session
│   │   ├── groups.ts           # Split tree, tab strips, and drag
│   │   ├── sidebar.ts          # Files/Git views and workspace menu
│   │   ├── settings.ts         # Settings dialog
│   │   ├── theme.ts            # Skins and colour sets
│   │   ├── terminal.ts         # PTY surfaces
│   │   ├── context-menu.ts     # Shared right-click menu system
│   │   └── icons.ts            # Shared SVG icon helper
│   ├── lib/                    # Vendored xterm, CodeMirror, classic scripts
│   ├── tokens.css              # Semantic token aliases
│   ├── colors.css              # Built-in palettes
│   ├── components.css          # Component styles
│   ├── shell.css               # Shell and menu styles
│   └── skins.css               # Skin layers
├── assets/
│   ├── icon.png
│   ├── icon.ico
│   └── screenshots/
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug report + feature request forms
│   └── workflows/release.yml   # Cross-platform build & release matrix
├── ARCHITECTURE.md             # System architecture overview
├── CONTRIBUTING.md             # Build, style, and PR guide
├── CHANGELOG.md                # Release history
└── SECURITY.md                 # Security reporting and app scope
```
</details>

### Configuration

The application stores settings in `config.json` and saves user profiles in a `profiles/` folder, both under the platform's standard config location:

| Platform | Location |
| -------- | -------- |
| Windows | `%APPDATA%\Monoloth\` |
| macOS | `~/Library/Application Support/Monoloth/` |
| Linux | `~/.config/Monoloth/` |

Global keys (shared across all profiles) include window state, recent directories, sidebar layout, tab bar position, and panel configuration. All other keys — theme, background, startup command, shortcuts — are per-profile overridable.

#### Key Configuration Options

| Parameter | Default | Description |
| --------- | ------- | ----------- |
| `startup_command` | `opencode` | CLI command for a new main terminal tab |
| `theme.skin` | `solid` | solid, transparent, acrylic, glass, or aero |
| `theme.color` | `graphite` | Built-in set id (`graphite`, `clay`, `cupertino`, `dragon`, `nightfall`, `fjord`, `kiln`, `harbor`, `espresso`) or a custom set id |
| `bg_type` | `none` | none, desktop, image, color, or gradient |
| `active_profile` | `Default` | Currently active settings profile |
| `use_custom_titlebar` | `true` | Use custom titlebar instead of native decorations |
| `tabBarPosition` | `standard` | standard, titlebar, or hidden |
| `panelShell` | (platform default) | Shell used for the CMD panel |
| `cmdPanelOpen` | `false` | Whether the CMD panel is open on launch |

#### Settings Tabs

- **Appearance** — skins, nine built-in colour sets plus custom sets, background type, custom gradients
- **Sidebar** — file icon style (Mono/Color/Off), saturation, folder icons
- **Workspace** — save workspace state, cached-workspace limit, keep-loaded mode, custom command buttons
- **Terminal** — shell, scrollback, font size
- **Agent** — default agent cards, custom agents, secondary commands, picker behavior
- **Shortcuts** — filterable rebindable shortcut list
- **History** — tracking toggle, retention, ranges, and the usage chart
- **About** — version, update check, and the GitHub link

### Tech Stack

Rust 1.77.2 • Tauri 2.11.1 • portable-pty • xterm.js • WebGL • TypeScript • Vite • CodeMirror • HTML5 • CSS3 • rfd • image • serde_json

### Troubleshooting

**Linux (Wayland): the app exits at launch with `Gdk-Message: Error 71 (Protocol error) dispatching to Wayland display`.**

The cause is an upstream WebKitGTK bug in its DMABUF renderer: it enables the Wayland explicit-sync protocol but commits without an acquire point, so compositors (KWin, Mutter, Hyprland) abort the connection ([WebKit #280210](https://bugs.webkit.org/show_bug.cgi?id=280210), [tauri-apps/tauri#10702](https://github.com/tauri-apps/tauri/issues/10702)). Monoloth sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` for its own process on Wayland sessions to avoid it, unless you have already set that variable yourself.

To undo the workaround and keep WebKit's accelerated rendering path, launch with the variable set to `0`:

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=0 monoloth
```

Only the exact value `0` keeps the accelerated path; any other value (including an empty one) disables it. Windows, macOS, and X11 sessions are unaffected by the workaround. Older builds that crash at launch can use the manual form: `WEBKIT_DISABLE_DMABUF_RENDERER=1 monoloth`.

### Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for build
instructions and [ARCHITECTURE.md](ARCHITECTURE.md) for a tour of the codebase.

### Security & Updates

Monoloth checks for updates through the Tauri updater and notifies you when one
is available. Update artifacts are signed with a minisign key, and the app
verifies that signature before installing.

As a shell for CLI agents, Monoloth spawns terminal sessions and runs the
command you configure, and it reads the project directory you choose. Settings
and profiles stay local in your platform's config directory. For the full
picture and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

### Credits

xterm.js, Tauri 2, portable-pty, rfd, and the image crate.

### License
MIT
