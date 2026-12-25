# Surface Bridge API (Version 1)

Surfaces cannot reach the network, Tauri APIs, or the parent page directly. All host access goes through the versioned `postMessage` bridge.

- [Bridge envelopes](#bridge-envelopes)
- [Request lifecycle and validation](#request-lifecycle-and-validation)
- [Methods](#methods)
- [Theme payload](#theme-payload)
- [Host-pushed events](#host-pushed-events)
- [Error codes](#error-codes)
- [Client example](#client-example)
- [Limits and security checks](#limits-and-security-checks)

Related guides: [Surfaces overview](README.md), [Local services](local-services.md), [Managed services](managed-services.md).

## Bridge envelopes

All messages are plain JSON objects sent with `postMessage`. The bridge version is `1`.

### Requests (surface to host)

```json
{
  "v": 1,
  "id": 7,
  "method": "storage.get",
  "params": { "key": "note" }
}
```

- `v`: must be `1`.
- `id`: a non-empty string up to 64 characters, or a safe integer. The host echoes the same id in the response.
- `method`: one of the supported method names.
- `params`: optional. When omitted, the host treats it as `{}`. When present, it must be a plain object.

Send requests to `parent`:

```js
parent.postMessage({ v: 1, id: 1, method: 'theme.get', params: {} }, '*');
```

### Responses (host to surface)

Success:

```json
{ "v": 1, "id": 7, "ok": true, "result": { "text": "hello" } }
```

Failure:

```json
{
  "v": 1,
  "id": 7,
  "ok": false,
  "error": { "code": "permission_denied", "message": "This extension does not have permission for that action." }
}
```

Match responses by `id`. Always verify `event.source === parent` in your listener.

### Host events (host to surface)

```json
{ "v": 1, "event": "theme.changed", "data": { "palette": {}, "variables": {}, "skin": "solid", "motion": "fluid" } }
```

See [Host-pushed events](#host-pushed-events) below. Requests must not contain top-level `ok` or `event` fields; the host silently ignores such messages.

## Request lifecycle and validation

The host processes each message from the active iframe:

1. Checks `event.source` against the exact `contentWindow` of that surface tab's iframe. Messages from any other window are ignored.
2. Parses the envelope:
   - malformed messages (not an object, missing or invalid `id`, `ok` or `event` present) are ignored;
   - `v` other than `1` returns `unsupported_version` when the `id` is valid;
   - JSON encoding longer than 32,000,000 characters returns `payload_too_large`;
   - missing or empty `method` returns `invalid_request`;
   - unknown methods return `unknown_method`;
   - a non-object `params` value returns `invalid_params`.
3. Checks that the tab's extension is still installed, enabled, valid, usable, and a surface. Otherwise every method returns `extension_unavailable`.
4. Checks the method's required permission from the manifest. Missing permission returns `permission_denied`.
5. Validates method params, performs the host call, and sends a success or error response back to the same iframe.

Because the iframe has an opaque origin, the host posts back with `'*'` target origin after confirming the frame window reference. Your surface should still check `event.source === parent` before trusting a message.

## Methods

| Method | Permission | Params | Result |
| --- | --- | --- | --- |
| `storage.get` | `storage` | `{ key }` | Stored JSON value, or `null` when the key is unset |
| `storage.set` | `storage` | `{ key, value }` | `null` |
| `storage.remove` | `storage` | `{ key }` | `null` |
| `workspace.get` | `workspace:read` | none | `{ name, root }` or `null` |
| `theme.get` | none | none | `{ palette, variables, skin, motion }` |
| `surface.setTitle` | none | `{ title }` | `{ title }` with the sanitized title |
| `services.listConnections` | `local-service` | none | `[{ id, label }]` for this extension |
| `services.requestConnection` | `local-service` | optional prefill fields | Connection id string |
| `services.removeConnection` | `local-service` | `{ connectionId }` | `null` |
| `services.request` | `local-service` | `{ connectionId, request }` | `{ status, headers, body, encoding }` |
| `services.openStream` | `local-service` | `{ connectionId, request }` | Stream id string |
| `services.closeStream` | `local-service` | `{ streamId }` | `null` |
| `services.openSocket` | `local-websocket` | `{ connectionId, request }` | Socket id string after the handshake completes |
| `services.sendSocket` | `local-websocket` | `{ socketId, data, encoding? }` | `null` once queued for sending |
| `services.closeSocket` | `local-websocket` | `{ socketId }` | `null` |
| `services.listManagedLaunchers` | `launch-service` | none | `[{ id, name }]` declared by this extension |
| `services.requestManaged` | `launch-service` | `{ service }` | Connection id string |
| `services.stopManaged` | `launch-service` | `{ service }` | `{ stopped: boolean }` |
| `host.openExternal` | `open-external` | `{ url }` | `null` |
| `clipboard.writeText` | `clipboard` | `{ text }` | `null` |

### `storage.get`, `storage.set`, `storage.remove`

Requires `storage` permission. Storage is namespaced by extension id, shared by all tabs of that extension, independent of the workspace, and persisted across restarts and pack updates.

- `key` must be a string of 1 to 128 characters with no control characters. Invalid keys return `invalid_params`.
- `value` is required for `storage.set`; omitting it returns `invalid_params`. Any JSON value is accepted, including `null`, strings, numbers, booleans, arrays, and objects.
- `storage.set` and `storage.remove` return `null` as their result.
- `storage.get` returns the saved JSON value or `null` if the key is absent.
- Total storage for the extension is capped at 256 MB across all keys. Exceeding the quota returns `quota_exceeded`.
- The bridge request cap of 32,000,000 characters still limits one `storage.set` value to roughly 24 MB of base64 or 32 MB of ASCII text.
- Backend storage errors are mapped to `storage_unavailable`, `quota_exceeded` (when the error mentions quota), or `permission_denied` (when the error mentions permission).

Example:

```js
await rpc('storage.set', { key: 'settings', value: { compact: true, limit: 20 } });
const settings = await rpc('storage.get', { key: 'settings' });
await rpc('storage.remove', { key: 'settings' });
```

Each key is stored as its own JSON file under `extension-data/<extension-id>/storage/` in the Monoloth config directory. Legacy `storage.json` data migrates automatically on first access.

### `workspace.get`

Requires `workspace:read` permission. Returns the workspace attached to the surface tab, not whichever workspace happens to be active elsewhere.

```json
{ "name": "Example", "root": "F:\\Projects\\Example" }
```

- `root` is the trimmed tab workspace root string.
- `name` is the last non-empty path segment after splitting on `/` or `\`.
- Returns `null` when the tab has no workspace root attached.
- No directory listing, file contents, file metadata, or mutation APIs are exposed.

### `theme.get`

Requires no permission. Returns the active theme payload. See [Theme payload](#theme-payload). The host also pushes the same payload via `theme.changed`.

### `surface.setTitle`

Requires no permission. Params must include `title` as a string, otherwise the host returns `invalid_params` with the message `title must be a string.`

The title is sanitized:

- control characters and DEL are replaced with spaces;
- whitespace runs are collapsed to one space;
- leading and trailing whitespace is removed;
- the title is limited to 80 characters (Unicode code points);
- an empty result falls back to the extension name, extension id, or `Extension`.

The result is `{ title }`. The host updates the tab label and saves the title when the tab is serialized.

```js
const { title } = await rpc('surface.setTitle', { title: 'Notes: current workspace' });
```

### `services.listConnections`

Requires `local-service` permission. Returns connections approved for this extension, both persisted connections and currently running managed connections:

```json
[
  { "id": "c18bc...", "label": "OpenCode" },
  { "id": "m18bc...", "label": "OpenCode (managed)" }
]
```

Only `id` and `label` are exposed. Connection addresses, authentication mode, usernames, passwords, tokens, and session-only status stay with Monoloth. Managed connections are listed first and duplicates by id are removed. If listing fails, returns `service_unavailable`.

### `services.requestConnection`

Requires `local-service` permission. Opens Monoloth's approval dialog for the user to enter the label, base URL, authentication mode, and credentials. The surface never receives or supplies secrets.

The params object may include these optional prefill fields:

| Field | Rules |
| --- | --- |
| `label` | String, trimmed, max 80 characters. |
| `baseUrl` | String, trimmed, max 512 characters. |
| `authMode` | `none`, `basic`, or `bearer`. |
| `username` | String, trimmed, max 128 characters. |

All other fields, including password and token fields, are ignored. The user can change every value in the dialog. The dialog validates the label, loopback URL, authentication mode, username, and secret when submitted. On approval the result is the new connection id string. If the user cancels or closes the dialog the result is `connection_cancelled`.

```js
const connectionId = await rpc('services.requestConnection', {
  label: 'OpenCode',
  baseUrl: 'http://127.0.0.1:4096',
  authMode: 'basic',
  username: 'opencode'
});
```

See [Local services](local-services.md) for the connection dialog, credential storage, and URL validation rules.

### `services.removeConnection`

Requires `local-service` permission. Params must include a non-empty `connectionId` string. Removes the connection if it belongs to this extension and cancels any streams using it. Returns `null` on success. Unknown or foreign connections return `connection_not_found`; other failures return `service_unavailable`. Managed connections cannot be removed through this method; use `services.requestManaged` only to request a launch, and stop managed services in Settings → Extensions.

### `services.request`

Requires `local-service` permission. Params:

```json
{
  "connectionId": "c18bc...",
  "request": {
    "method": "GET",
    "path": "/api/session?limit=5",
    "headers": { "accept": "application/json" },
    "body": null,
    "responseType": "text",
    "timeoutMs": 30000
  }
}
```

- `connectionId`: non-empty string. Must belong to this extension.
- `request.method`: required non-empty string. Case-insensitive; allowed methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS`.
- `request.path`: required string starting with `/`.
- `request.headers`: optional object mapping header names to string values. Non-object maps or non-string values return `invalid_headers`.
- `request.body`: optional. A string is sent as the raw body. A non-null, non-string value is JSON-stringified; if no `content-type` header was supplied, `content-type: application/json` is added. A body over 32 MiB returns `request_too_large`.
- `request.responseType`: optional `"text"` or `"base64"`, default `"text"`. With `"base64"` the response bytes are standard-base64 encoded instead of decoded as lossy UTF-8, which preserves binary files and images. Any other value returns `invalid_params`.
- `request.timeoutMs`: optional integer from 1000 to 600000, default 30000. Applies to the whole request including reading the response body. Out-of-range or non-integer values return `invalid_params`.

The result on success is a `ServiceCallResponse` object:

```json
{
  "status": 200,
  "headers": { "content-type": "application/json" },
  "body": "{\"ok\":true}",
  "encoding": "text"
}
```

- `status` is the upstream HTTP status code.
- `headers` contains filtered response headers with lowercase names. `set-cookie`, `set-cookie2`, `connection`, `keep-alive`, `transfer-encoding`, `content-encoding`, `content-length`, `proxy-authenticate`, `te`, `trailer`, `upgrade`, and `alt-svc` are skipped, and the host keeps at most 64 headers with values up to 2048 bytes.
- `body` is the response body decoded as UTF-8 with lossy replacement in text mode, or standard base64 in base64 mode, limited to 32 MiB of raw bytes in either mode.
- `encoding` is `"text"` or `"base64"` and matches the requested `responseType`.
- 3xx responses are rejected with `redirect_rejected`.
- 401 and 403 responses are rejected with `upstream_unauthorized` and their bodies are not returned.

Errors are returned as bridge error responses. See [Local services](local-services.md) for the full request, header, timeout, and security rules.

### `services.openStream`

Requires `local-service` permission. Params:

```json
{
  "connectionId": "c18bc...",
  "request": {
    "path": "/api/event",
    "headers": { "accept": "text/event-stream" }
  }
}
```

- `connectionId`: required non-empty string owned by this extension.
- `request.path`: required string; same path validation as `services.request`.
- `request.headers`: optional string map; same header validation as `services.request`.
- Streams always use upstream `GET`. There is no `method` field for streams.
- On success the prompt result is a generated stream id string. Stream events arrive asynchronously as `services.stream` host events.
- Up to 4 open streams per extension and 32 open streams total. Duplicate stream ids or exceeding either limit return `stream_limit`.
- Error statuses and request setup errors are returned as a normal error response from `services.openStream`:
  - 3xx: `redirect_rejected`;
  - 401/403: `upstream_unauthorized`;
  - other non-2xx: `upstream_error`;
  - timeout waiting for response headers: `upstream_timeout` (15 seconds);
  - connection failures: `upstream_unreachable` or `upstream_error`.
- Events may arrive immediately after the stream is opened, but the host queues events until the response to `services.openStream` has been sent. Match events by the returned `streamId`.

Stream event shape:

```json
{
  "v": 1,
  "event": "services.stream",
  "data": {
    "streamId": "s-18bc...-1",
    "type": "sse",
    "event": "message",
    "id": "7",
    "data": "{\"type\":\"ping\"}"
  }
}
```

`type` values:

| Type | Meaning |
| --- | --- |
| `sse` | One parsed Server-Sent Event. Includes `data`; `event` and `id` are present when the upstream event provided them. |
| `chunk` | A non-SSE response chunk decoded as UTF-8 (lossy). Includes `data`. |
| `error` | The stream failed. Includes `error: { code, message }`. |
| `close` | The stream ended or was closed. |

SSE parsing details: comments (`:` lines) are ignored, CRLF and LF lines are accepted, multiline `data:` lines are joined with `\n`, `event:` and `id:` fields are preserved, and a trailing event without a blank line is emitted at EOF. A single SSE event is capped at 32 MiB (`stream_event_too_large`). Total streamed bytes are capped at 512 MiB (`response_too_large`). The host ends the stream if the event channel fails or the stream is cancelled. Non-SSE responses are treated as text chunks, not JSON or binary.

Example:

```js
const streamId = await rpc('services.openStream', {
  connectionId,
  request: { path: '/api/event', headers: { accept: 'text/event-stream' } }
});

// In the message listener:
if (data.event === 'services.stream' && data.data?.streamId === streamId) {
  if (data.data.type === 'sse') console.log(data.data.event, data.data.data);
  if (data.data.type === 'error') console.error(data.data.error);
}
```

### `services.closeStream`

Requires `local-service` permission. Params must include a non-empty `streamId` string. Returns `null` after asking the host to cancel the stream. Unknown ids return `stream_not_found`. Cancelling a stream causes its backend task to stop and notify the surface with a `close` event when the channel is still usable.

### `services.listManagedLaunchers`

Requires `launch-service` permission. Returns the managed services declared by this extension's manifest, with defaults and installed validation applied:

```json
[
  { "id": "opencode", "name": "OpenCode" }
]
```

Only `id` and `name` are exposed to the surface; command, args, env, auth, and readiness fields stay host-side. If the installed manifest is invalid or unavailable, the host returns `service_unavailable`.

A surface can use this on boot to check whether its declared service is available before offering a start button.

### `services.requestManaged`

Requires `launch-service` permission. Params must include a non-empty `service` string matching an `id` in the extension manifest's `services` array. Unknown ids return `launch_service_unsupported`. If launcher lookup fails, the host returns `service_unavailable`.

The host asks for confirmation unless the user suppressed the `Start managed service` prompt in Settings → Dialogs or checked **Don't ask again** in an earlier prompt. The dialog title and button use the declared service name, for example `Start OpenCode?`. Cancelling returns `launch_cancelled`. On success the result is a managed connection id string. Starting failures return `launch_failed` with the host error message.

The surface must also have `local-service` permission to call `services.request`, `services.openStream`, `services.listConnections`, `services.removeConnection`, or `services.closeStream` with the returned connection id. With `local-websocket` it can also call `services.openSocket` and the socket send and close methods with that connection id. Read [Managed services](managed-services.md) for the manifest schema, placeholders, lifecycle, executable settings, workspace rules, and limits.

### `services.stopManaged`

Requires `launch-service` permission. Params: `{ service }`, matching an id in this extension's manifest `services` array. Result: `{ stopped: boolean }`.

The host validates the installed manifest and permission, then stops only running managed records for this extension, this service id, and the tab's workspace root. Workspace keys trim surrounding whitespace, strip trailing slashes, and lowercase on Windows; an empty workspace matches services started without a workspace. Stopping uses the same cleanup as the Settings Stop action: the process tree is killed and waited for, the session secret is forgotten, the managed connection is removed, and its streams and sockets are cancelled. No matching service returns `{ stopped: false }`. Unknown service ids return `launch_service_unsupported`. Call `services.requestManaged` again to start a fresh instance.

### `services.openSocket`, `services.sendSocket`, `services.closeSocket`

These methods require `local-websocket` permission. The connection must belong to the calling extension (an approved connection or a running managed connection). Base URL `http://` becomes `ws://` and `https://` becomes `wss://`; the path follows the same loopback, containment, and traversal rules as HTTP requests. Request headers use the same allowlist, count, and length rules; sensitive headers such as `authorization`, `cookie`, and `sec-*` stay rejected, and the host injects Basic or Bearer auth on the handshake. Redirects are rejected. No subprotocol negotiation is supported.

`services.openSocket` params are `{ connectionId, request: { path, headers? } }`; it accepts no `method` field. The handshake timeout is 15 seconds. On success the result is a generated socket id string. A 401 or 403 handshake response returns `upstream_unauthorized`, a redirect returns `redirect_rejected`, other non-success handshake responses return `upstream_error` with the HTTP status, and connection failures return `upstream_unreachable`.

`services.sendSocket` params are `{ socketId, data, encoding? }`. `encoding` defaults to `"text"` and sends a text frame; `"base64"` decodes strict standard base64 and sends a binary frame. Invalid base64 or an unknown encoding returns `invalid_params`. Text and decoded binary messages are limited to 4 MiB; larger sends return `socket_message_too_large`. The result is `null` once queued; it is not a delivery receipt. Message order is preserved per socket.

`services.closeSocket` params are `{ socketId }`; it cancels and closes a socket owned by this extension and returns `null`. Unknown or already closed ids return `socket_not_found`.

Socket events are pushed as host events:

```json
{ "v": 1, "event": "services.socket", "data": { "socketId": "w-...", "type": "text", "data": "output" } }
```

| Type | Extra fields | Meaning |
| --- | --- | --- |
| `text` | `data` | Server text message as UTF-8 |
| `binary` | `data` | Server binary message as standard base64 |
| `close` | `code?`, `reason?` | Socket closed, with the close frame values when supplied |
| `error` | `error: { code, message }` | Terminal socket failure |

Ping and Pong frames are handled by the host and are not forwarded. A server message over 4 MiB emits `socket_message_too_large` and closes the socket. Events emitted before the `openSocket` response reaches the iframe are queued and released after the response is posted. After an `error` or `close` event the socket is removed. Limits are 4 open sockets per extension and 32 total, counted separately from streams. Disposing or reloading a tab closes its sockets; removing a connection, stopping a managed service, or removing an extension cancels the affected sockets.

### `host.openExternal`

Requires `open-external` permission. Params are `{ url }`, a string from 1 to 2048 characters using the `http`, `https`, or `mailto` scheme. Other schemes, invalid URLs, and non-string values return `invalid_params`. The host opens the URL with the OS default handler and returns `null`; OS failure returns `host_error`.

### `clipboard.writeText`

Requires `clipboard` permission. Params are `{ text }`, a string whose `length` is at most 2,000,000. Non-string or oversized values return `invalid_params`. The host writes the text to the clipboard and returns `null`; failure returns `host_error`.

## Theme payload

Both `theme.get()` and the `theme.changed` event carry this shape:

```ts
interface SurfaceTheme {
  palette: {
    ink: string;
    canvas: string;
    pane: string;
    raised: string;
    overlay: string;
    sunken: string;
    accent: string;
    green: string;
    red: string;
    warning: string;
    blue: string;
  };
  variables: Record<string, string>;
  skin: 'solid' | 'transparent' | 'acrylic' | 'glass' | 'frosted' | 'aero';
  motion: 'legacy' | 'fluid';
}
```

### Palette keys

`palette` contains normalized lowercase six-digit hex colors for the 11 core colors: `ink`, `canvas`, `pane`, `raised`, `overlay`, `sunken`, `accent`, `green`, `red`, `warning`, and `blue`. Missing or invalid computed values fall back to the Graphite palette.

### CSS variables

`variables` maps CSS custom property names to the active computed values read from Monoloth's root element. The host collects names from accessible stylesheets, including nested rules and `@property` declarations, plus inline root styles, then reads each value with `getComputedStyle(document.documentElement).getPropertyValue(name)`.

Included variables cover:

- raw colors (`--c-*`) and derived fills, lines, text, accent states, tints, syntax colors;
- semantic surfaces (`--surface-*`), fills (`--fill-*`), lines (`--line-*`), text (`--fg-*`), accent and status tokens;
- focus, chrome, sidebar, stage, menu, shadow, backdrop, blur, and floating surface tokens;
- skin hooks (`--skin-*`) and swatch backdrop;
- typography, spacing, radius, sizing, motion, and layer tokens;
- inline runtime overrides such as app font stacks.

Names must match `^--[A-Za-z0-9-]+$`. Names are sorted. Empty values and values longer than 8192 characters are skipped. At most 512 variables are returned. The map includes the active skin's hook values and any active extension theme overrides because values are read from computed style.

### Applying the payload

A surface owns its own document, so apply `variables` yourself:

```js
const applied = new Set();

function applyTheme(theme) {
  if (!theme || typeof theme !== 'object' || !theme.variables) return;
  const root = document.documentElement;
  for (const name of applied) {
    if (!Object.prototype.hasOwnProperty.call(theme.variables, name)) {
      root.style.removeProperty(name);
      applied.delete(name);
    }
  }
  for (const [name, value] of Object.entries(theme.variables)) {
    if (name.indexOf('--') !== 0 || typeof value !== 'string') continue;
    root.style.setProperty(name, value);
    applied.add(name);
  }
  if (theme.skin) root.dataset.skin = theme.skin;
  if (theme.motion) root.dataset.motion = theme.motion;
}
```

The host pushes `theme.changed` on `monolith:themechange`, `monolith:fontchange`, and when an extension theme stylesheet finishes loading. Request `theme.get()` once on boot and apply the result before rendering content that depends on theme colors.

Custom fonts loaded only inside Monoloth's document are unavailable inside the sandboxed frame. Font stacks fall back to system fonts.

See the [Theme CSS reference](../themes/css-reference.md) for the full token list.

## Host-pushed events

| Event | Data | When |
| --- | --- | --- |
| `theme.changed` | `{ palette, variables, skin, motion }` | Active theme, color set, motion, app font, or extension theme stylesheet changes. |
| `services.stream` | `{ streamId, type, event?, id?, data?, error? }` | A stream opened with `services.openStream` emits an event, error, or close notice. |
| `services.socket` | `{ socketId, type, data?, code?, reason?, error? }` | A socket opened with `services.openSocket` emits text, binary, close, or error. |

Event envelope:

```json
{ "v": 1, "event": "theme.changed", "data": { "palette": {}, "variables": {}, "skin": "solid", "motion": "fluid" } }
```

The injected context menu also uses an internal `surface.command` message from host to its own script. Author code can ignore unknown `v: 1` events without breaking anything.

## Error codes

Errors use `{ "code": string, "message": string }` inside an error response or stream error event.

### Protocol and permission errors

| Code | Meaning |
| --- | --- |
| `unsupported_version` | Envelope `v` is not `1`. |
| `invalid_request` | Envelope method is missing or not a string. |
| `invalid_params` | Params are not an object, or method params fail validation. |
| `unknown_method` | Method is not in the bridge allowlist. |
| `payload_too_large` | Serialized request exceeds 32,000,000 characters. |
| `permission_denied` | Extension lacks the method's required permission, or the backend rejects the extension's permission. |
| `extension_unavailable` | Extension is missing, disabled, invalid, or not a usable surface. |
| `storage_unavailable` | Backend storage could not be read or written. |
| `quota_exceeded` | Storage would exceed the 256 MB quota. |
| `invalid_headers` | Headers param is not a string map or contains a header the backend rejects. |
| `host_error` | A host action could not open the external target or write to the clipboard. |

### Service errors

| Code | Meaning |
| --- | --- |
| `connection_cancelled` | User cancelled the connection dialog. |
| `connection_not_found` | Connection does not exist for this extension. |
| `connection_invalid` | Stored connection authentication mode is invalid. |
| `credentials_required` | Stored or entered credentials are missing or rejected as headers. |
| `invalid_method` | HTTP method is not one of the allowed methods. |
| `invalid_path` | Request path fails validation or leaves the approved base URL. |
| `invalid_headers` | Header count, name, value, or allowlist check failed. |
| `request_too_large` | Request body exceeds 32 MiB. |
| `upstream_unreachable` | Could not connect to the local service. |
| `upstream_timeout` | Local service did not respond in time. |
| `upstream_unauthorized` | Local service returned HTTP 401 or 403. |
| `upstream_error` | Other local service or bridge failure. |
| `redirect_rejected` | Local service returned a 3xx redirect. |
| `response_too_large` | Response body exceeds 32 MiB, or stream exceeds 512 MiB. |
| `stream_limit` | Duplicate stream id or stream count limit exceeded. |
| `stream_not_found` | No matching stream for this extension. |
| `stream_unavailable` | Frame not available, streaming unavailable, or bridge returned invalid stream response. |
| `stream_event_too_large` | SSE event or parser buffer exceeds 32 MiB. |
| `socket_limit` | Per-extension or total socket cap reached, or duplicate socket id. |
| `socket_not_found` | No socket with that id belongs to this extension. |
| `socket_unavailable` | Frame or host socket bridge unavailable, or the socket cannot queue the message. |
| `socket_message_too_large` | Outgoing or incoming WebSocket message exceeds 4 MiB. |
| `service_unavailable` | Listing or removing connections or launchers failed for a non-not-found reason. |
| `launch_service_unsupported` | Service id is not declared by this extension's manifest. |
| `launch_cancelled` | User cancelled the managed service confirmation. |
| `launch_failed` | Declared managed service could not start or validate. |

## Client example

A complete surface RPC helper with event routing:

```js
const pending = new Map();
let nextId = 1;

function rpc(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    parent.postMessage({ v: 1, id, method, params }, '*');
  });
}

window.addEventListener('message', (event) => {
  if (event.source !== parent) return;
  const data = event.data;
  if (!data || data.v !== 1) return;

  if (data.event === 'theme.changed') {
    applyTheme(data.data);
    return;
  }
  if (data.event === 'services.stream') {
    handleStreamEvent(data.data);
    return;
  }
  if (typeof data.ok !== 'boolean') return;

  const entry = pending.get(data.id);
  if (!entry) return;
  pending.delete(data.id);
  if (data.ok) {
    entry.resolve(data.result);
  } else {
    const error = new Error(data.error?.message || 'Bridge request failed');
    error.code = data.error?.code;
    entry.reject(error);
  }
});
```

Here `applyTheme` and `handleStreamEvent` stand in for your own handlers. The surface must implement its own timeout or retry policy around RPC calls if needed; the bridge itself has no request timeout.

## Limits and security checks

- Maximum request envelope size: 32,000,000 characters after `JSON.stringify`.
- Storage: 256 MB per extension across per-key files; keys 1 to 128 characters; no control characters; single bridge messages stay capped at 32,000,000 characters.
- Service requests: request body 32 MiB, response body 32 MiB, default timeout 30 seconds with `timeoutMs` from 1 second to 10 minutes, request headers 32.
- Streams: single SSE event 32 MiB, total stream 512 MiB, 4 open streams per extension and 32 total.
- Sockets: 4 MiB maximum message size, 4 open sockets per extension and 32 total.
- Host actions: external URLs 2048 characters with `http`, `https`, or `mailto` only; clipboard text 2,000,000 characters.
- Bridge checks the exact iframe source window on every request.
- Bridge rechecks the extension manifest and permission on every request.
- The host never evaluates surface code in the parent document.
- Only same-extension files under the extension asset path are served by the asset protocol.
- Local service secrets and managed process passwords are never included in bridge success payloads or host events.

See [Local services](local-services.md) and [Managed services](managed-services.md) for the backend limits behind the service methods.
