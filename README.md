<div align="center">
  <img src="assets/banner.png" alt="Monoloth" width="60%" />
  <br />

  <p><strong>One home for all your coding agents</strong></p>

  <p>Your agent CLIs, terminals, files, git, and split panes in one window.</p>

  <p>
    <img src="https://img.shields.io/badge/version-3.5.0-746e87?style=social&amp;logo=git&amp;logoColor=%23333333" alt="version" />
    <a href="https://monoloth.noahain.xyz"><img src="https://img.shields.io/badge/website-white?style=flat&amp;logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMzMzMzMzIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI%2BPGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iOSIvPjxwYXRoIGQ9Ik0zIDEyaDE4Ii8%2BPHBhdGggZD0iTTEyIDNjMyAzIDMgMTUgMCAxOCIvPjxwYXRoIGQ9Ik0xMiAzYy0zIDMtMyAxNSAwIDE4Ii8%2BPC9zdmc%2B" alt="website" /></a>
    <a href="https://monoloth.noahain.xyz/docs/"><img src="https://img.shields.io/badge/docs-white?style=flat&amp;logo=readthedocs&amp;logoColor=black" alt="docs" /></a>
    <img src="https://img.shields.io/badge/GPLv3-22C55E?style=flat&amp;logo=opensourceinitiative&amp;logoColor=white" alt="GPLv3" />
    <img src="https://img.shields.io/badge/Windows-0078D6?style=flat&amp;logo=windows&amp;logoColor=white" alt="Windows" />
    <img src="https://img.shields.io/badge/macOS-000000?style=flat&amp;logo=apple&amp;logoColor=white" alt="macOS" />
    <img src="https://img.shields.io/badge/Linux-FCC624?style=flat&amp;logo=linux&amp;logoColor=black" alt="Linux" />
  </p>
</div>

[![Monoloth Main Window](assets/screenshots/main-app-122026.png)](https://github.com/noahain/Monoloth/releases/latest)

---

Monoloth is an Agentic Development Environment for CLI coding agents on Windows, macOS, and Linux. Open a project, run Claude Code, Codex, OpenCode, or Cursor in its own tab, and keep the files, git state, terminals, and layout around it.

We built the backend with Tauri 2 and Rust, and the frontend with TypeScript on Vite. `npm run build` typechecks and bundles it into `frontend/dist`.

### What Monoloth owns

Monoloth gives the agent a place to work. It owns workspaces, tabs, splits, terminals, files, git, the sidebar, themes, extensions, and shortcuts. Claude Code, Codex, OpenCode, and Cursor keep their own models, permissions, MCP servers, and prompts. Monoloth does not rebuild those controls.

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
2. Click `+` in a tab strip to open an Agent tab, a terminal, Tasks, a Whiteboard, a Browser, an extension surface, or a split. Clicking Agent launches the default; its chevron opens the picker.
3. Drag a tab onto a pane edge to split, or right-click any surface for its menu.
4. Press `Ctrl+P` for the command palette, `Ctrl+\` to split right, and `Ctrl+Alt+T` to open a terminal beside the current tab.

### Features

- **Workspaces**: open several project roots, each with its own tabs, splits, active surface, and restore state; pin favorite workspaces to the top of the menu, and let inactive workspaces unload and remount or unload a loaded one on demand.
- **Agent tabs and terminals**: run Claude Code, Codex, OpenCode, Cursor, or a custom agent in its own PTY surface, with per-launch before/parallel/hidden commands. Terminal and Agent tabs have separate WebGL rendering switches, on by default, and Ctrl+C copies selected terminal text while still sending an interrupt when nothing is selected.
- **Split panes and drag layout**: drag a tab onto a pane edge to split, onto a sash to create a third pane, or between strips to move it; the layout survives a restart.
- **Files and git in the sidebar**: a lazy project tree that opens files as editor tabs, images and video in zoomable media tabs, and audio in player tabs, plus git status, diffs, stage/unstage, commit, push, and history. Drag rows onto folders to move them, drop files in from Explorer or Finder to copy or move them, and right-click to cut, copy, and paste files and folders (copies also go to the system clipboard). The tree and Git status refresh when files change on disk.
- **Nine colour sets and six skins**: Graphite, Claude, Apple, Dragon, Nightfall, Fjord, Kiln, Harbor, and OLED; Solid, Transparent, Acrylic, Liquid Glass, Frosted Glass, and Aero; backgrounds, gradients, and wallpapers.
- **Extensions**: install local theme and sandboxed surface packs from a `.zip` file or folder in Settings → Extensions. Themes add custom themes and surfaces add sandboxed tab types that can use approved loopback HTTP, SSE, and WebSocket services, start and stop managed local services, follow the active theme, and open links or copy text with opt-in permissions. See [EXTENSIONS.md](EXTENSIONS.md).
- **Tasks**: a shared workspace board for todo lists and notes. Open it from the New Tab menu, edit todo lists and items inline, and keep drafts safe when an agent updates the same board through MCP. Deleting a todo list, task, or note asks for confirmation first.
- **Browser**: a built-in preview browser tab with Back and Forward buttons, Reload, an address bar, Open external, and S, M, L, or Full width presets. It embeds a native webview in the pane, restores with valid saved URLs and presets, and keeps cookies and site storage in the shared webview profile until cleared from Settings → MCP.
- **Whiteboard**: an Excalidraw-inspired infinite canvas in its own tab, with hand-drawn shapes, lines, arrows, freehand strokes, text, sticky notes, frames, an eraser, and pasted or dropped images. Boards live in a per-workspace library, follow the active theme, autosave, restore with your layout, and export to PNG or SVG.
- **MCP server**: an optional local Model Context Protocol server that lets agents read and act on your Tasks board, Whiteboards, Browser tabs, plain terminals, Git diffs, and open tabs through separate permissions. See [MCP](#mcp).
- **Fluid motion or Legacy**: Settings → Appearance switches between the spring-based Fluid animations and the original Legacy motion; menus, dialogs, tooltips, tabs, and controls morph or glide with the same spring motion. The selected animation mode and skin always apply. What's New shows release highlights once on the first launch of a new version and can be reopened from Settings → About.
- **Fonts, app icon, and dialogs**: pick app, terminal, and agent fonts from built-in or imported custom font files; choose an app icon preset or add a custom image from Settings → About to update the app window, Alt+Tab, and taskbar previews (on Windows 11, edit or repin the shortcut to change the combined taskbar button too); and manage confirmation prompts from Settings → Dialogs or with a "Don't ask again" checkbox.
- **Right-click menus and a command palette**: every surface has a context menu, and `Ctrl+P` searches files and actions.
- **Rebindable shortcuts and usage history**: a filterable shortcut editor and adaptive usage charts.

### MCP

Monoloth includes an optional local Model Context Protocol server that lets MCP-capable agents work inside Monoloth itself, not just in their own terminal. An agent connected to it can see the Tasks board, Whiteboards, Browser tabs, and plain terminals you have open, inspect them, and make changes when you grant permission. It can also list open tabs and, when the matching surface permission is enabled, open or close tabs for every built-in surface, including Git diffs and files.

To connect an agent, open Settings → MCP, turn on the server, and copy the ready-made stdio snippet into Claude Code, Codex, or OpenCode. Any other MCP client can launch the app executable with the `mcp` argument (`Monoloth.exe mcp` on Windows), which bridges stdio to Monoloth's loopback listener using a random per-session token. The server is off by default and stops when you disable it or exit Monoloth.

| Area | Read tools | Write tools (off by default) |
| --- | --- | --- |
| Terminal | List plain terminal tabs and read their retained output | With Terminal input enabled, send command text and optional Enter |
| Browser | List tabs, inspect pages with element refs, and read console, page error, and network records | With Browser control enabled, navigate, go back or forward, reload, click, type, press keys, run page scripts, and clear cookies, site storage, cache, and service workers |
| Tasks and notes | Read the workspace Tasks board | With Task editing enabled, add todo lists, add, update, or delete items, and create, update, or delete notes |
| Whiteboards | List workspace whiteboards, read board elements and image metadata (optionally with image data), and render a visual snapshot including images, annotations, and text | With Whiteboard editing enabled, create, rename, open, or delete boards, add, update, or delete elements, place local or base64 images on a board, and close board tabs |
| Git diffs | None | With Git diff viewing enabled, open or close a diff tab for a workspace file by relative or workspace-contained absolute path |
| Tabs | List loaded tabs with tabId, type, title, workspace, and active state | With the matching surface toggle enabled, open tabs (terminal, agent, browser, tasks, whiteboard, diff, file, extension) and close them by tabId |

Read-only tools work whenever MCP is enabled. Terminal input, Browser control, Task editing, Whiteboard editing, Git diff viewing, Agent tabs, File tabs, and Extension tabs are separate toggles in Settings → MCP, all off by default. When MCP is running, `mcp-endpoint.json` in the Monoloth config directory holds the loopback port and session token and is removed when MCP stops. See [SECURITY.md](SECURITY.md) for the security model and [ARCHITECTURE.md](ARCHITECTURE.md) for internals.

### Extensions

Theme and surface packs install locally from Settings → Extensions. Themes add custom themes beside the built-in skins, and surfaces add sandboxed HTML/CSS/JS tab types that follow the active theme. Surfaces can use approved loopback HTTP, SSE, and WebSocket connections, launch and stop managed local services, and open links or write to the clipboard with opt-in permissions.

See [EXTENSIONS.md](EXTENSIONS.md) for pack format, permissions, the surface bridge API, and local and managed service behavior. Pack author documentation is in [extensions/README.md](extensions/README.md).

### How it works

Monoloth runs each terminal session in its own PTY (pseudoterminal) managed by `portable-pty`. Each PTY maps to a tab-scoped xterm.js instance. Session generation tokens prevent output from terminated sessions from writing to the wrong tab.

Every tab is a surface: a terminal, an agent PTY, a file editor, a diff, an extension surface, a Tasks board, a Whiteboard, or a Browser preview. The workspace model keeps each surface's state, tab order, split sizes, and active group, then restores them on relaunch.

The sidebar watches the visible tree, the workspace root plus each expanded folder, and reloads it when entries change. The Git view watches the whole workspace and refreshes its status. Files created by an agent or another editor appear without a manual refresh.

The frontend is a TypeScript application built by Vite. `frontend/src/app.ts` is the only module entry; it wires the typed `window.monolithApi` bridge, the workspace, sidebar, settings, and extension modules, and the PTY and filesystem listeners. `npm run tauri dev` starts Vite and the Tauri window together.

### Prerequisites

- **Rust toolchain** 1.77.2 or newer
- **Node.js** 24 and npm (Vite/TypeScript build)
- **Windows**: Windows 10 or newer (the installer fetches the WebView2 runtime) and [C++ Build Tools](https://learn.microsoft.com/en-us/cpp/build/vscpp-step-0-installation)
- **macOS / Linux**: builds are supported; on Linux install the webkit2gtk development packages (see the dependency list in `.github/workflows/release.yml`)

### Project Structure

See [ARCHITECTURE.md](ARCHITECTURE.md) for the directory layout and system design, and [CONTRIBUTING.md](CONTRIBUTING.md) for build, test, and PR instructions.

### Configuration

Monoloth stores settings in `config.json` under the platform config directory (`%APPDATA%\Monoloth\` on Windows, `~/Library/Application Support/Monoloth/` on macOS, `~/.config/Monoloth/` on Linux). Browser cookies, site storage, cache, and service workers live in the platform webview profile instead.

See [CONFIGURATION.md](CONFIGURATION.md) for storage details, key settings and defaults, and the Settings tabs reference.

### Tech Stack

Rust 1.77.2 • Tauri 2.12.5 • portable-pty • xterm.js • TypeScript • Vite • CodeMirror • roughjs • notify • HTML5 • CSS3 • rfd • image • serde_json • reqwest • zip

### Troubleshooting

**A theme made Monoloth hard to use.**

Launch with `--safe-mode` to skip installed theme and surface extensions for that run, then disable or remove a pack in Settings → Extensions. Safe mode does not change your saved enabled state.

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

xterm.js, CodeMirror, Devicon, Tauri 2, portable-pty, notify, arboard, Vite, TypeScript, rfd, the image crate, reqwest, zip, and rand.

### License

Copyright (c) 2026 noahain. Licensed under [GPL-3.0-only](LICENSE).

Releases up to v3.1.0 remain available under the MIT license.
