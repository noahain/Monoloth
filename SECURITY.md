# Security Policy

## Supported versions

Monoloth ships fixes in the latest release. Update to the most recent version
before reporting a vulnerability.

| Version | Supported |
| --- | --- |
| 3.3.x | Yes |
| < 3.3 | No |

## Reporting a vulnerability

Please report security issues privately, not in public issues.

Open a private advisory through GitHub's
["Report a vulnerability"](https://github.com/noahain/Monoloth/security/advisories/new)
button on the Security tab.

Include what you found, how to reproduce it, and the impact. Expect an
acknowledgment within a few days.

## What Monoloth accesses

Monoloth is a desktop shell for CLI coding agents, so it touches your system
in ways worth stating plainly:

- **Terminals and processes.** It spawns PTY sessions for terminal and agent
  tabs and runs the agent commands you configure (`opencode` by default), plus
  secondary before/parallel commands and background workspace commands. Surface
  packs can also ask Monoloth to start a local service declared in the pack,
  such as OpenCode; those child processes run with your user permissions and
  stop when you stop them, remove the pack, or exit Monoloth.
- **Extensions and surfaces.** Installed packs live under the Monoloth config
  directory and are validated before use. Theme packs are CSS stylesheets
  loaded into the app. Surface packs run in an iframe with an opaque origin and
  a restrictive content policy: they cannot reach the network, Tauri APIs, or
  Monoloth's window directly, and asset requests are limited to files inside
  the installed pack. Host features are available only through the extension
  bridge, gated by the permissions declared in the pack manifest. Launching
  with `--safe-mode` skips installed theme and surface packs for that run.
- **Local services and credentials.** With approval, surfaces can ask Monoloth
  to connect to HTTP services on loopback (`localhost`, `127.0.0.1`, or `::1`).
  Monoloth shows its own connection dialog and stores passwords and tokens in
  the OS credential store (Windows Credential Manager, macOS Keychain, or Linux
  Secret Service via `secret-tool`), falling back to session memory only when
  that store is unavailable. Secrets are never returned to the extension or
  written to `config.json`. Only loopback addresses are allowed, redirects are
  rejected, and request, response, stream, and WebSocket message sizes are
  limited. With the opt-in `local-websocket` permission, surfaces can open
  WebSockets to connections they own; the host injects authentication on the
  handshake, runs TLS verification for `wss`, and caps open sockets. Managed
  services on Windows run in a Job Object so stopping them kills the process
  tree. The opt-in `open-external` permission only opens `http`, `https`, and
  `mailto` URLs, and `clipboard` only writes size-capped text.
- **Browser and Tasks.** Browser tabs embed a native webview that loads the http and https pages you navigate to, with the web platform's normal cookies, storage, and network access. Monoloth injects a page instrumentation script for title, URL, console, page error, history, and fetch/XHR reporting; Browser pages receive no Tauri IPC permissions, and context-menu notifications use a reserved internal navigation host intercepted by the host. It does not intercept TLS traffic. To keep app context menus above the native child webview, partial overlaps snapshot the visible Browser pane locally through `browser_capture_frame` (Windows GDI capture; other platforms hide the webview instead); the image stays in the renderer and is not stored or uploaded. Browser read tools work whenever MCP is enabled; Browser control tools, including clearing Browser data, require Browser control and return errors when the toggle is off. Cookies, site storage, cache, and service workers persist in the shared webview profile until cleared from Settings → MCP or through the `browser_clear_data` MCP tool. Tasks lists and notes are stored under the Monoloth config directory in `tasks.json`; agents can edit them only when Task editing is enabled. Whiteboards are stored under the config directory in `whiteboards/` as per-board JSON documents with separate image asset files; pasted, dropped, and selected images are validated as PNG, JPEG, WebP, or GIF within size and pixel limits before storage. Whiteboard MCP read tools expose board elements and image metadata and can render a board snapshot as PNG image content; `whiteboard_read` returns stored image bytes only when `includeImages` is requested. `whiteboard_open` focuses a board in the app window only when Whiteboard editing is enabled. Whiteboard write tools, including `whiteboard_add_image` (which copies a local image path or base64 payload into the board after raster validation), work only when Whiteboard editing is enabled. `git_open_diff` works only when Git diff viewing is enabled, accepts only paths inside the workspace, and opens the existing diff surface without returning file contents to the agent. `tabs_list` is read-only; `tab_open` and `tab_close` require the matching surface toggle (terminal, agent, browser, tasks, whiteboard, diff, file, or extension), reject workspace file paths outside the workspace, and still run normal unsaved-file and running-agent close guards.
- **Local MCP server.** The MCP listener is off by default, binds only to `127.0.0.1` on an ephemeral port, and requires a random per-session token written to `mcp-endpoint.json` in the Monoloth config directory (mode `0600` on Unix). Agents connect through `Monoloth.exe mcp`, a stdio bridge that forwards JSON-RPC lines to the authenticated loopback socket and writes only MCP messages to stdout. The bridge never opens a window or browser. Terminal input, Browser control, Task editing, Whiteboard editing, Git diff viewing, Agent tabs, File tabs, and Extension tabs each have separate permission toggles checked on every tool call; read-only terminal, Browser, Tasks, Whiteboard, and tab listing tools remain available while MCP is enabled. Disabling MCP or exiting Monoloth stops the listener, aborts active connections, and removes the discovery file.
- **The project directory.** It reads the directory you pick: listing, creating,
  renaming, deleting, copying, and moving files; generating previews (including
  sandboxed HTML previews); and analyzing image brightness for theming. Git
  operations run in the workspace root. External files dropped onto the sidebar
  are copied or moved in when you choose to. Surfaces can read the current
  workspace name and folder only with the `workspace:read` permission.
- **Clipboard.** Copy, cut, and paste actions read from and write to the system
  clipboard.
- **Custom fonts and app icons.** Font files (TTF, OTF, WOFF, WOFF2) and app
  icon images (PNG, JPG, WebP, BMP) you choose in Settings are copied into the
  Monoloth config directory and loaded locally. The icon is resized in memory
  and applied to the window and taskbar.
- **Local config and history.** Settings, profiles, session history (start/end
  times, command, directory), recent directories, shortcut bindings, pinned
  workspaces, fonts, app icon selection, dialog preferences, What's New version,
  and tab state are stored under `%APPDATA%/Monoloth/` (or the platform config
  directory). Extension state, local connection metadata without secrets,
  managed launcher executable overrides, per-extension storage under
  `extension-data/<id>/` (capped at 256 MB per extension), Tasks boards in
  `tasks.json`, and Whiteboard libraries under `whiteboards/` are stored there
  too. MCP connection settings and write
  permissions live in `config.json`; the active MCP port and token live only in
  `mcp-endpoint.json` while the server is running. No project files or history
  are uploaded.

## Auto-update

Monoloth checks for updates through the Tauri updater and notifies you when one
is available. Update artifacts are signed with a
[minisign](https://jedisct1.github.io/minisign/) key, and the app verifies that
signature before installing, so a tampered update is rejected. The update
manifest is served from the project's GitHub Releases.

## Code signing

Release installers are not yet signed with an OS code-signing certificate. Until
they are, Windows SmartScreen and macOS Gatekeeper may warn on first launch.
This section will be updated when signing is in place.
