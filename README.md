<div align="center">
  <img src="assets/banner.png" alt="Monoloth" width="60%" />
  <br />

  <p><strong>An Agentic Development Environment (ADE) for CLI coding agents</strong></p>

  <p>Your agent CLIs, terminals, files, git, and split panes in one window.</p>

  <p>
    <img src="https://img.shields.io/badge/version-3.1.1-blue" alt="version" />
    <img src="https://img.shields.io/badge/license-GPLv3-blue" alt="license" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="platform" />
    <img src="https://img.shields.io/badge/rust-1.77.2-orange" alt="rust" />
    <img src="https://img.shields.io/badge/tauri-2.12.5-purple" alt="tauri" />
  </p>
</div>

[![Monoloth Main Window](assets/screenshots/main-app-121726.png)](https://github.com/noahain/Monoloth/releases/latest)

---

Monoloth is an Agentic Development Environment for CLI coding agents on Windows, macOS, and Linux. Open a project, run Claude Code, Codex, OpenCode, or Cursor in its own tab, and keep the files, git state, terminals, and layout around it.

We built the backend with Tauri 2 and Rust, and the frontend with TypeScript on Vite. `npm run build` typechecks and bundles it into `frontend/dist`.

### What Monoloth owns

Monoloth gives the agent a place to work. It owns workspaces, tabs, splits, terminals, files, git, the sidebar, themes, and shortcuts. Claude Code, Codex, OpenCode, and Cursor keep their own models, permissions, MCP servers, and prompts. Monoloth does not rebuild those controls.

### Gallery

<table>
  <tr>
    <td align="center" width="50%">
      <a href="assets/screenshots/liquid-glass-121726.png"><img src="assets/screenshots/liquid-glass-121726.png" alt="Liquid Glass skin over a desktop wallpaper" width="100%" /></a>
      <br />
      <b>Liquid Glass</b>: clear glass with edge refraction
    </td>
    <td align="center" width="50%">
      <a href="assets/screenshots/frosted-glass-121726.png"><img src="assets/screenshots/frosted-glass-121726.png" alt="Frosted Glass skin over a desktop wallpaper" width="100%" /></a>
      <br />
      <b>Frosted Glass</b>: the same glass with heavier blur
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="assets/screenshots/settings-appearance-121726.png"><img src="assets/screenshots/settings-appearance-121726.png" alt="Settings appearance tab showing skins, fonts, and animation" width="100%" /></a>
      <br />
      <b>Settings → Appearance</b>: skins, fonts, and animation
    </td>
    <td align="center" width="50%">
      <a href="assets/screenshots/settings-agent-121726.png"><img src="assets/screenshots/settings-agent-121726.png" alt="Settings agent tab showing agent cards, fonts, and defaults" width="100%" /></a>
      <br />
      <b>Settings → Agent</b>: agent defaults, fonts, and WebGL
    </td>
  </tr>
</table>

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

### Usage

1. Open a project folder from the workspace chip at the top of the sidebar; when the sidebar is collapsed, the chip moves into the tab bar beside the sidebar toggle.
2. Click `+` in a tab strip to open an Agent tab, a terminal, or a split. Clicking Agent launches the default; its chevron opens the picker.
3. Drag a tab onto a pane edge to split, or right-click any surface for its menu.
4. Press `Ctrl+P` for the command palette, `Ctrl+\` to split right, and `Ctrl+Alt+T` to open a terminal beside the current tab.

### Features

- **Workspaces**: open several project roots, each with its own tabs, splits, active surface, and restore state; pin favorite workspaces to the top of the menu, and let inactive workspaces unload and remount or unload a loaded one on demand.
- **Agent tabs and terminals**: run Claude Code, Codex, OpenCode, Cursor, or a custom agent in its own PTY surface, with per-launch before/parallel/hidden commands. Terminal and Agent tabs have separate WebGL rendering switches, on by default, and Ctrl+C copies selected terminal text while still sending an interrupt when nothing is selected.
- **Split panes and drag layout**: drag a tab onto a pane edge to split, onto a sash to create a third pane, or between strips to move it; the layout survives a restart.
- **Files and git in the sidebar**: a lazy project tree that opens files as editor tabs, images and video in zoomable media tabs, and audio in player tabs, plus git status, diffs, stage/unstage, commit, push, and history. Drag rows onto folders to move them, drop files in from Explorer or Finder to copy or move them, and right-click to cut, copy, and paste files and folders (copies also go to the system clipboard). The tree and Git status refresh when files change on disk.
- **Nine colour sets and six skins**: Graphite, Claude, Apple, Dragon, Nightfall, Fjord, Kiln, Harbor, and OLED; Solid, Transparent, Acrylic, Liquid Glass, Frosted Glass, and Aero; backgrounds, gradients, and wallpapers.
- **Fluid motion or Legacy**: Settings → Appearance switches between the spring-based Fluid animations and the original Legacy motion; menus, dialogs, tooltips, tabs, and controls morph or glide with the same spring motion. What's New shows release highlights on the first launch of a new version.
- **Fonts, app icon, and dialogs**: pick app, terminal, and agent fonts from built-in or imported custom font files; choose an app icon preset or add a custom image from Settings → About to update the app window, Alt+Tab, and taskbar previews (on Windows 11, edit or repin the shortcut to change the combined taskbar button too); and manage confirmation prompts from Settings → Dialogs or with a "Don't ask again" checkbox.
- **Right-click menus and a command palette**: every surface has a context menu, and `Ctrl+P` searches files and actions.
- **Rebindable shortcuts and usage history**: a filterable shortcut editor and adaptive usage charts.

### How it works

Monoloth runs each terminal session in its own PTY (pseudoterminal) managed by `portable-pty`. Each PTY maps to a tab-scoped xterm.js instance. Session generation tokens prevent output from terminated sessions from writing to the wrong tab.

Every tab is a surface: a terminal, an agent PTY, a file editor, or a diff. The workspace model keeps each surface's state, tab order, split sizes, and active group, then restores them on relaunch.

The sidebar watches the visible tree, the workspace root plus each expanded folder, and reloads it when entries change. The Git view watches the whole workspace and refreshes its status. Files created by an agent or another editor appear without a manual refresh.

The frontend is a TypeScript application built by Vite. `frontend/src/app.ts` is the only module entry; it wires the typed `window.monolithApi` bridge, the workspace, sidebar, and settings modules, and the PTY and filesystem listeners. `npm run tauri dev` starts Vite and the Tauri window together.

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
│   │   │   ├── fonts.rs        # Custom font import, removal, and data URLs
│   │   │   ├── fs.rs           # File system operations and previews
│   │   │   ├── git.rs          # Git command execution
│   │   │   ├── history.rs      # Session history queries
│   │   │   ├── image.rs        # Image reading and brightness analysis
│   │   │   ├── mod.rs          # Shared path/shell utilities
│   │   │   ├── profile.rs      # Profile storage for the v2 migration
│   │   │   ├── shell.rs        # Background and external terminal execution
│   │   │   ├── terminal.rs     # PTY session management and command resolution
│   │   │   ├── version.rs      # Version and Windows PTY info
│   │   │   ├── watcher.rs      # Sidebar file watcher
│   │   │   └── window.rs       # Window controls
│   │   ├── config.rs           # AppConfig, the config store
│   │   ├── history.rs          # HistoryManager, session tracking
│   │   └── pty.rs              # PtyManager, PTY lifecycle
│   ├── Cargo.toml
│   └── tauri.conf.json
├── frontend/
│   ├── index.html              # HTML shell and dialogs
│   ├── src/                    # TypeScript application modules
│   │   ├── app.ts              # Boot chain and keydown owner
│   │   ├── workspace.ts        # Workspace lifecycle and session
│   │   ├── groups.ts           # Split tree, tab strips, and drag
│   │   ├── surfaces.ts         # Surface registry
│   │   ├── sidebar.ts          # Files/Git views and workspace menu
│   │   ├── settings.ts         # Settings dialog
│   │   ├── theme.ts            # Skins and colour sets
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

Monoloth stores settings in `config.json` under the platform config directory:

| Platform | Location |
| -------- | -------- |
| Windows | `%APPDATA%\Monoloth\` |
| macOS | `~/Library/Application Support/Monoloth/` |
| Linux | `~/.config/Monoloth/` |

The Settings dialog edits most of it. The app also writes window state, the last directory, recent directories, and the saved session. Theme, sidebar, terminal, agent, workspace, and shortcut settings each have their own object; fonts, app icon, and pinned workspaces use their own global entries, and background settings use the flat `bg_*` keys.

#### Key Configuration Options

| Parameter | Default | Description |
| --------- | ------- | ----------- |
| `theme.skin` | `solid` | `solid`, `transparent`, `acrylic`, `glass` (Liquid Glass), `frosted` (Frosted Glass), or `aero` |
| `theme.color` | `graphite` | Built-in set id: `graphite`, `clay` (Claude), `cupertino` (Apple), `dragon`, `nightfall`, `fjord`, `kiln`, `harbor`, `espresso` (OLED), or a custom set id |
| `theme.motion` | `fluid` | `fluid` (spring-based animations) or `legacy` |
| `terminal.shell` | platform default | Shell for new terminal tabs: `cmd` or PowerShell on Windows; the login shell on macOS and Linux |
| `terminal.scrollback` | `5000` | Lines kept per terminal |
| `terminal.fontSize` | `12` | Font size for new terminals |
| `terminal.webgl` | `true` | Use WebGL rendering for new terminal tabs |
| `agent.default` | `opencode` | Agent launched by a new agent tab when you skip the picker |
| `agent.pickOnNewTab` | `true` | Show the agent picker in the New Tab menu; off launches the default directly |
| `agent.webgl` | `true` | Use WebGL rendering for new agent tabs |
| `fonts` | defaults, no custom fonts | App, agent, and terminal font selections plus imported custom font files |
| `app_icon` | `{ selected: "default", custom: null }` | Chosen app icon preset or custom image path |
| `pinned_workspaces` | `[]` | Workspace roots pinned to the top of the workspace menu |
| `sidebar.fileIcons` | `color` | `mono`, `color`, or `off` |
| `sidebar.iconSaturation` | `40` | Saturation for colored file icons (0 to 100) |
| `sidebar.externalDrop` | `copy` | External drag/drop mode: `copy` or `move` |
| `workspace.saveState` | `true` | Restore tabs, splits, and surfaces on launch |
| `bg_type` | `none` | `none`, `desktop`, `image`, `color`, or `gradient` |

#### Settings Tabs

- **Appearance**: skins, nine built-in colour sets plus custom sets, background type, custom gradients, Animation (Fluid/Legacy), App font
- **Sidebar**: file icon style (Mono/Color/Off, default Color at 40% saturation), saturation, folder icons, external drop mode (Copy/Move), scrollbar visibility for the sidebar and file tabs
- **Workspace**: save workspace state, cached-workspace limit, keep-loaded mode, custom command buttons
- **Terminal**: shell, scrollback, font size, scrollbar visibility, Terminal font, WebGL rendering
- **Agent**: default agent cards, custom agents, secondary commands, picker behavior, WebGL rendering, Agent font
- **Shortcuts**: filterable rebindable shortcut list
- **Dialogs**: re-enable confirmation prompts suppressed with "Don't ask again"
- **History**: tracking toggle, retention, ranges, and the usage chart
- **About**: version, update check, app icon picker, GitHub link

### Tech Stack

Rust 1.77.2 • Tauri 2.12.5 • portable-pty • xterm.js • TypeScript • Vite • CodeMirror • notify • HTML5 • CSS3 • rfd • image • serde_json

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

As an ADE for CLI agents, Monoloth spawns terminal sessions and runs the
command you configure, and it reads the project directory you choose. Settings
stay local in your platform's config directory. For the full
picture and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

### Credits

xterm.js, CodeMirror, Devicon, Tauri 2, portable-pty, notify, arboard, Vite, TypeScript, rfd, and the image crate.

### License

Copyright (c) 2026 noahain. Licensed under [GPL-3.0-only](LICENSE).

Releases up to v3.1.0 remain available under the MIT license.
