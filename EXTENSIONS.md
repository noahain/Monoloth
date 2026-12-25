# Extensions

A pack is a folder or `.zip` containing `extension.json` and its assets. It has one type: `theme` (CSS only) or `surface` (an HTML/JS app). Packs live in the `extensions` folder under the [Monoloth config directory](CONFIGURATION.md); saved surface data lives beside it under `extension-data/<id>/` and survives updates. Install, update, remove extension, remove local connection, and managed service launch prompts include a Don't ask again checkbox; the same prompts can be re-enabled from Settings → Dialogs. Pack author documentation is in [extensions/README.md](extensions/README.md).

Surface packs run in an iframe with `sandbox="allow-scripts"` only. They have an opaque origin, cannot reach the Monoloth window, Tauri APIs, or the network directly, and receive a restrictive Content Security Policy from the `monoloth-ext` asset protocol. Only relative files inside the pack are served. Surface pages receive a small host context-menu script from the asset protocol so right-click opens Monoloth's surface menu (Copy, Paste, Select all, Split right, Split down, Reload surface, and Close tab) instead of the webview menu. SVG surface icons are rendered inline in tabs so they follow the tab text color through `currentColor` and inherit the built-in icon stroke defaults when no root `fill` or `stroke` is set; they are sanitized and isolated in a shadow root before display. Raster icons remain images. Surfaces that need a local service use the host bridge and an approved loopback connection; service credentials never leave the main app, and the iframe only receives a connection id and label.

Surface manifest example:

```json
{
  "id": "friend.field-notes",
  "name": "Field Notes",
  "version": "1.0.0",
  "apiVersion": 1,
  "type": "surface",
  "entry": "index.html",
  "icon": "icon.svg",
  "permissions": ["storage", "workspace:read"]
}
```

Permissions are opt-in per pack. `storage` allows per-extension saved data; `workspace:read` allows reading the current workspace name and folder; `local-service` allows requesting user-approved loopback HTTP connections through Monoloth; `launch-service` allows asking Monoloth to start a managed service declared in the surface manifest; `local-websocket` allows opening loopback WebSocket connections through owned local connections; `open-external` allows opening `http`, `https`, and `mailto` URLs in the default browser; `clipboard` allows writing text to the clipboard. Calls without their required permission return a permission error. Launching with `--safe-mode` skips both theme and surface extensions for that run without changing saved enabled state.

## Surface bridge (API version 1)

The iframe talks to its host with `postMessage` envelopes. Requests use `{ v: 1, id, method, params }`; responses use `{ v: 1, id, ok: true, result }` or `{ v: 1, id, ok: false, error: { code, message } }`. `theme.get()` and the `theme.changed` push share one payload: `{ palette, variables, skin, motion }`. `palette` holds the 11 core colors; `variables` maps every active root CSS custom property (`--surface-*`, `--fg-*`, `--line-*`, `--font-*`, `--radius-*`, `--space-*`, motion, skin hooks, and so on) to its computed value. Apply entries in `variables` to your own `document.documentElement.style`, and mirror `skin` and `motion` as `data-skin` and `data-motion` on the root element. The host pushes `{ v: 1, event: "theme.changed", data: { palette, variables, skin, motion } }` when the active theme changes. Custom fonts loaded only inside Monoloth's document are unavailable to the sandboxed frame, so font stacks fall back normally.

| Method | Permission | Result |
| --- | --- | --- |
| `storage.get(key)` | `storage` | Saved JSON value or `null` |
| `storage.set(key, value)` | `storage` | Stores one JSON value (256 MB total quota per extension across per-key files) |
| `storage.remove(key)` | `storage` | Deletes one key |
| `workspace.get()` | `workspace:read` | `{ name, root }` for the tab's workspace, or `null` |
| `theme.get()` | none | `{ palette: { ink, canvas, pane, raised, overlay, sunken, accent, green, red, warning, blue }, variables, skin, motion }` |
| `surface.setTitle(title)` | none | Sets the tab title as plain text |
| `host.openExternal(url)` | `open-external` | Opens an `http`, `https`, or `mailto` URL with the OS default handler |
| `clipboard.writeText(text)` | `clipboard` | Writes a string up to 2,000,000 characters to the clipboard |
| `services.requestConnection(options)` | `local-service` | Opens Monoloth's approval dialog and returns a connection id |
| `services.listConnections()` | `local-service` | `[{ id, label }]` for this extension only |
| `services.removeConnection(id)` | `local-service` | Removes the connection and closes its streams and sockets |
| `services.request(connectionId, request)` | `local-service` | One HTTP request; returns `{ status, headers, body, encoding }` |
| `services.openStream(connectionId, request)` | `local-service` | Opens `request.path` as a stream and returns a stream id |
| `services.closeStream(streamId)` | `local-service` | Closes a stream opened by this surface |
| `services.openSocket(connectionId, request)` | `local-websocket` | Opens a WebSocket at `request.path` and returns a socket id after the handshake |
| `services.sendSocket(socketId, data, encoding)` | `local-websocket` | Sends a text or base64 binary frame once queued |
| `services.closeSocket(socketId)` | `local-websocket` | Closes a socket opened by this surface |
| `services.listManagedLaunchers()` | `launch-service` | `[{ id, name }]` declared by this extension |
| `services.requestManaged(service)` | `launch-service` | Asks Monoloth to confirm and start a manifest-declared managed service, returning a connection id |
| `services.stopManaged(service)` | `launch-service` | Stops this extension's running service for the tab workspace; returns `{ stopped }` |

Service method params use `{ connectionId, request: { method, path, headers, body, responseType, timeoutMs } }` for requests and `{ connectionId, request: { path, headers } }` for streams and sockets. Only relative paths under the approved base URL are accepted. The backend talks to loopback (`localhost`, `127.0.0.1`, or `::1`) with proxies and redirects disabled, injects authentication itself, rejects sensitive user headers, and caps request bodies (32 MiB), response bodies (32 MiB), header counts, events (32 MiB per SSE event, 512 MiB per stream), and concurrent activity (4 streams and 4 sockets per extension, 32 total each). `services.request` accepts `responseType: "text" | "base64"` (default `"text"`) to return raw bytes as base64 and `timeoutMs` from 1000 to 600000 (default 30000). Stream events arrive as `{ v: 1, event: "services.stream", data: { streamId, type: "sse" | "chunk" | "error" | "close", ... } }`; SSE events include `event`, `id`, and `data`. Socket events arrive as `{ v: 1, event: "services.socket", data: { socketId, type: "text" | "binary" | "close" | "error", ... } }`; `text` carries UTF-8 text, `binary` carries base64, `close` carries optional `code` and `reason`, and `error` carries `{ code, message }`.

The host checks the sender frame, the extension manifest, and the required permission for every request.

## Local service connections

Surfaces with `local-service` can ask to connect to a local server, and surfaces with `local-websocket` can open WebSockets to connections they own. Monoloth shows its own approval dialog for the label, base URL, authentication mode (None, Basic, or Bearer), and credentials. Secrets are kept in the OS credential store (Windows Credential Manager, macOS Keychain, or Linux Secret Service via `secret-tool`) and never returned to the extension or written to `config.json`. If secure storage is unavailable, the secret is kept only for the current session and Settings → Extensions shows a session-only notice so you can re-enter it after restart. Basic authentication suggests the username `opencode`, and OpenCode's `GET /api/event` SSE endpoint and WebSocket PTY endpoint work through the stream and socket bridges.

Settings → Extensions lists approved connections with their address, auth mode, credential storage status, and credentials error state. You can update credentials or remove a connection there; removing an extension also removes its connections and secrets.

## Managed launchers

A surface with `launch-service` can declare local HTTP services in its manifest `services` array and ask Monoloth to start one. Each declaration supplies a service id, name, command, args, environment, auth mode, readiness path, and timeout. Monoloth validates the declaration, asks for confirmation, picks a free loopback port, substitutes `{extensionDir}`, `{port}`, `{username}`, and `{password}` placeholders in commands, args, and environment values, spawns the command directly without a shell (`.cmd` and `.bat` shims run through `cmd.exe` on Windows with their process tree in a Job Object), waits for `GET <readyPath>` to answer 2xx, and returns a managed connection id. The generated password is kept in memory only and is never exposed to the surface. Surfaces also need `local-service` to call `services.request`, `services.openStream`, and `services.listConnections` against the managed connection, `local-websocket` for `services.openSocket`, and can discover declared services with `services.listManagedLaunchers`. A surface can stop its own running service for the current workspace with `services.stopManaged` and start it again with `services.requestManaged`.

For example, the OpenCode manifest declares:

```json
{
  "id": "opencode",
  "name": "OpenCode",
  "command": "opencode",
  "args": ["serve", "--hostname", "127.0.0.1", "--port", "{port}"],
  "env": {
    "OPENCODE_SERVER_USERNAME": "{username}",
    "OPENCODE_SERVER_PASSWORD": "{password}"
  },
  "auth": "basic",
  "username": "opencode",
  "readyPath": "/api/session",
  "timeoutMs": 20000
}
```

Settings → Extensions has a dynamic **Managed launchers** list with an executable field for each declared service and a **Managed services** list showing active services with their owner, port, workspace, and a **Stop** action. A managed service keeps running until you stop it, its extension is removed, or Monoloth exits; closing a surface tab does not stop it. Crashed or stopped services are not restarted automatically. One managed service instance is reused per extension, service, and workspace. See [extensions/surfaces/managed-services.md](extensions/surfaces/managed-services.md) for the full schema and rules.

For installation, features, and the MCP overview, see [README.md](README.md).
