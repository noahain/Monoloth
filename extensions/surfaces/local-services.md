# Local Service Connections

Surfaces have no raw network. The `local-service` permission lets a surface use user-approved loopback HTTP connections through Monoloth's backend.

- [Connection approval](#connection-approval)
- [Connection model and credentials](#connection-model-and-credentials)
- [Bridge methods](#bridge-methods)
- [Request rules](#request-rules)
- [Allowed methods and headers](#allowed-methods-and-headers)
- [Request limits and timeouts](#request-limits-and-timeouts)
- [Stream rules](#stream-rules)
- [SSE parsing](#sse-parsing)
- [Settings and cleanup](#settings-and-cleanup)
- [Errors](#errors)
- [Complete example](#complete-example)

See also [Bridge API](bridge.md) for the response envelope and [Managed services](managed-services.md) for host-started services.

## Connection approval

A surface with `local-service` calls `services.requestConnection` with optional prefill fields:

```js
const connectionId = await rpc('services.requestConnection', {
  label: 'OpenCode',
  baseUrl: 'http://127.0.0.1:4096',
  authMode: 'basic',
  username: 'opencode'
});
```

Monoloth opens its own modal dialog, not an iframe dialog. The user supplies or edits:

- **Label**: 1 to 80 trimmed characters with no control characters.
- **Base URL**: loopback `http` or `https` URL, max 512 characters.
- **Authentication**: `none`, `basic`, or `bearer`.
- **Basic**: username and password. Username is required, max 128 characters, no control characters or `:`. Password is required on creation, max 2048 bytes, no NUL characters.
- **Bearer**: token. Required on creation, max 2048 bytes, no NUL characters.

Prefill values are sanitized before opening: `label`, `baseUrl`, and `username` are trimmed and length-limited; `authMode` must be `none`, `basic`, or `bearer`. Secret fields and unknown fields are ignored. The user can change every value before approving.

The result is a new connection id string. Cancelling or closing the dialog returns `connection_cancelled`. The extension only receives the id; it never sees the address, auth mode, username, password, or token from the dialog.

Monoloth shows the dialog with `openConnectionDialog`; the same dialog is used when updating an existing connection in Settings -> Extensions. On update, leaving the password or token field blank keeps the existing secret.

## Connection model and credentials

Connections are stored in `extensions.connections` in Monoloth's `config.json` without secrets. Display metadata includes:

- `id`, `extensionId`, `label`, `baseUrl`, `authMode`, optional `username`, and `sessionOnly`.

Rules:

- Maximum 8 persisted connections per extension.
- Each connection is scoped to one extension id and is not shared automatically with other extensions.
- Secrets are stored in the OS credential store:
  - Windows Credential Manager via `wincred`;
  - macOS Keychain via `/usr/bin/security`;
  - Linux Secret Service via `secret-tool`.
- If the OS credential store is unavailable, the secret is cached in memory for the current session and the connection is marked `sessionOnly`. Settings -> Extensions shows "Session only, re-enter after restart". The secret is never written to `config.json`.
- Basic authentication builds an `Authorization: Basic ...` header in the backend. Bearer authentication builds `Authorization: Bearer ...` in the backend. Surface-supplied `authorization` headers are rejected.
- For Basic auth, an empty username or missing stored password returns `credentials_required`. For Bearer auth, a missing stored token returns `credentials_required`.
- Removing a connection deletes its stored secret and cancels any open streams using it.
- Removing an extension removes all its persisted connections and secrets and stops its managed services. Disabling an extension does not remove connections.

## Bridge methods

All local service bridge methods require the `local-service` permission.

| Method | Purpose |
| --- | --- |
| `services.listConnections()` | Returns `[{ id, label }]` for this extension. Includes running managed connections. |
| `services.requestConnection(prefill?)` | Opens the approval dialog and returns a connection id. |
| `services.removeConnection(connectionId)` | Removes a persisted connection and cancels its streams. |
| `services.request(connectionId, request)` | Sends one HTTP request and returns `{ status, headers, body }`. |
| `services.openStream(connectionId, request)` | Opens a GET stream and returns a stream id. |
| `services.closeStream(streamId)` | Cancels one stream opened by this surface. |

Managed connections created by `services.requestManaged` are used with the same `services.request` and `services.openStream` methods, but still need `local-service` permission in addition to `launch-service`. Their label is `<service name> (managed)`.

## Request rules

### Base URL validation

`normalize_base_url` enforces:

- Non-empty, max 512 characters, trimmed.
- No spaces or control characters.
- Scheme must be `http` or `https`.
- Host must be loopback: `localhost`, `127.0.0.1`, `::1`, or `[::1]` (case-insensitive).
- No username or password in the URL.
- No query string or fragment.
- Port `0` is rejected.
- Trailing slashes are removed after normalization.

Examples accepted:

```text
http://127.0.0.1:4096
http://localhost:4096/api
http://[::1]:4096
https://localhost:8443
```

Examples rejected:

```text
http://example.com:4096
http://127.0.0.1.evil.test:4096
http://user:pass@127.0.0.1:4096
http://127.0.0.1:4096/api?x=1
http://127.0.0.1:4096/#frag
ftp://127.0.0.1:4096
http://127.0.0.1:0
```

### Request path validation

Every `request.path` must:

- be non-empty and at most 4096 characters;
- start with `/`;
- not start with `//`;
- not contain `\`, `#`, spaces, or control characters;
- not contain dot segments or escaped separators in any segment, including `.` and `..` after percent-decoding (for example `%2e%2e`), encoded `/` or `\`, or NUL;
- stay on the same scheme, host, and port as the approved base URL;
- stay within the base URL's path prefix when the base URL has a path;
- not contain credentials;
- stay on a loopback host.

A query string is allowed in `request.path` (for example `/api/session?limit=5`), but the path portion still goes through the dot-segment checks.

### HTTP client behavior

The backend sends requests with `reqwest`:

- Proxy detection and environment proxies are disabled (`no_proxy()`).
- Redirects are disabled (`Policy::none()`). Any 3xx response returns `redirect_rejected`.
- `localhost` resolves only to IPv4 and IPv6 loopback addresses.
- User agent is `Monoloth`.
- Connect timeout: 5 seconds.
- Normal request timeout: 30 seconds.
- Streaming read timeout: 300 seconds per read.
- Request body limit: 2 MB.
- Response body limit: 4 MB.
- Response body is decoded as UTF-8 with lossy replacement.
- 401 and 403 responses return `upstream_unauthorized`.
- Response headers are filtered and returned with lowercase names; `set-cookie`, `set-cookie2`, `connection`, `keep-alive`, `transfer-encoding`, `content-encoding`, `content-length`, `proxy-authenticate`, `te`, `trailer`, `upgrade`, and `alt-svc` are omitted. At most 64 headers, each value at most 2048 bytes. Non-ASCII header values are skipped.

### Request body behavior

In `services.request`:

- `body` omitted or `null`: no body is sent.
- `body` is a string: sent as-is.
- `body` is another JSON value: `JSON.stringify` is used. If the header map has no `content-type` (case-insensitive check), `content-type: application/json` is added.
- Bodies over 2 MB return `request_too_large`.

### Response shape

On success, `services.request` returns:

```json
{
  "status": 200,
  "headers": {
    "content-type": "application/json",
    "x-custom": "value"
  },
  "body": "{\"items\":[]}"
}
```

The response envelope result is the object above, not the raw `LocalServiceCallResponse` envelope. Errors come back as normal bridge error responses with `error.code` and `error.message`.

## Allowed methods and headers

### HTTP methods

`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` are accepted, case-insensitively. Other methods return `invalid_method`.

### Request header rules

Header names are lowercased before validation. A request header must:

- be 1 to 64 characters long;
- contain only ASCII lowercase letters, digits, and `-`;
- be on the allowlist;
- have a value of at most 2048 characters with no control characters except tab.

Allowed header names:

```text
accept
accept-language
cache-control
content-type
if-match
if-none-match
if-modified-since
if-unmodified-since
pragma
range
x-requested-with
```

In addition, any name starting with `x-` is allowed unless it starts with `x-forwarded-`, and the following are explicitly rejected: `x-real-ip`, `proxy-authorization`, `proxy-connection`, `origin`, `referer`, and `forwarded`.

Header count is capped at 32. Over the cap or any rejected name/value returns `invalid_headers`.

Headers always rejected regardless of other rules:

```text
authorization
proxy-authorization
cookie
set-cookie
host
content-length
transfer-encoding
connection
keep-alive
upgrade
te
trailer
proxy-connection
origin
referer
forwarded
x-real-ip
proxy-*
sec-*
x-forwarded-*
```

The host injects the connection's `Authorization` header after filtering surface-supplied headers.

## Request limits and timeouts

| Setting | Limit |
| --- | --- |
| Connections per extension | 8 persisted |
| Request body | 2 MB |
| Response body | 4 MB |
| Request headers | 32 |
| Header name | 64 bytes |
| Header value | 2048 bytes |
| Secret | 2048 bytes |
| Normal request timeout | 30 seconds |
| Connect timeout | 5 seconds |
| Stream response header timeout | 15 seconds |
| Stream read timeout | 300 seconds |
| Single SSE event | 1 MiB |
| Total stream size | 64 MiB |
| Open streams per extension | 4 |
| Open streams total | 32 |

## Stream rules

`services.openStream` is a GET-only streaming request. Params:

```json
{
  "connectionId": "c18bc...",
  "request": {
    "path": "/api/event",
    "headers": { "accept": "text/event-stream" }
  }
}
```

- `request.path` and `request.headers` follow the same validation as normal requests.
- `request.method` is not accepted for streams; the method is always `GET`.
- The response must be 2xx. 3xx returns `redirect_rejected`; 401/403 returns `upstream_unauthorized`; other non-2xx returns `upstream_error`.
- If the response content type starts with `text/event-stream` (case-insensitive), the stream is parsed as SSE events. Otherwise, raw byte chunks are delivered as `chunk` events decoded as UTF-8 with lossy replacement.
- Events are sent to the surface as host events:

```json
{
  "v": 1,
  "event": "services.stream",
  "data": {
    "streamId": "s-18bc...-1",
    "type": "sse",
    "event": "message",
    "id": "42",
    "data": "{\"type\":\"heartbeat\"}"
  }
}
```

Types:

- `sse`: an SSE event. `event` and `id` are omitted when absent; `data` is a string.
- `chunk`: a non-SSE response chunk in `data`.
- `error`: includes `error: { code, message }`.
- `close`: the stream ended or was cancelled.

After an `error` or `close` event the host removes the stream from the active map. Events emitted by the backend before the `services.openStream` response is delivered are queued and released after the response is posted, so the surface can register its `streamId` first.

Stream lifecycle details:

- Stream ids are generated by the host when the surface calls `services.openStream`. They are single-use.
- Exceeding 4 streams for one extension or 32 total returns `stream_limit`.
- `services.closeStream(streamId)` cancels only streams owned by the calling extension. Unknown ids return `stream_not_found`.
- Removing a connection cancels its streams. Removing or stopping a managed service also cancels its connection's streams. Removing an extension cancels all its streams.
- If the channel send fails, the stream task stops without sending a close event.

## SSE parsing

The backend implements an incremental SSE parser:

- Chunks are split on `\n`; a trailing `\r` is stripped.
- Lines starting with `:` are comments and ignored.
- Field lines split at the first `:`; one optional leading space after `:` is removed.
- `event:` sets the event name.
- `id:` sets the event id unless the value contains NUL.
- `data:` appends the line and a newline. Multiple `data:` lines become one event with newline separators; the trailing newline is removed on dispatch.
- An empty line dispatches the current event if it has data or an event name.
- At EOF, a final unterminated line is processed and any pending event is dispatched.
- A single event's data is capped at 1 MiB (`stream_event_too_large`).
- Total stream bytes are capped at 64 MiB (`response_too_large`).
- Events without `data` but with an `event` name are dispatched with empty data.

The parser intentionally ignores retry fields and does not auto-reconnect. A surface can call `services.openStream` again if needed.

## Settings and cleanup

Settings -> Extensions lists approved connections with:

- label, auth mode badge, base URL, owning extension name;
- credential storage status (`No credentials`, `Session only, re-enter after restart`, or `Stored in the system credential store`);
- Basic username when present;
- connection error notices when a request fails with `credentials_required` or `upstream_unauthorized`.

Actions:

- **Update credentials** opens the connection dialog prefilled from the stored metadata. Blank secret keeps the current stored secret.
- **Remove** confirms and removes the connection, deletes its secret, and cancels streams.

`services.removeConnection` only removes connections stored for the calling extension. A managed connection is not persisted and should be stopped from Settings -> Extensions. If a system credential store is unavailable, remember that the secret only survives until Monoloth exits.

## Errors

```ts
interface LocalServiceError {
  code: string;
  message: string;
}
```

Codes returned by service calls include:

| Code | Cause |
| --- | --- |
| `permission_denied` | Extension lacks `local-service`, is not installed, or is invalid. |
| `connection_not_found` | No connection with that id belongs to this extension. |
| `connection_invalid` | Stored auth mode is invalid. |
| `credentials_required` | Missing username/password/token, or a credential error during request auth. |
| `invalid_method` | HTTP method is not allowed. |
| `invalid_path` | Path fails validation or escapes the base URL. |
| `invalid_headers` | Header count, syntax, value, or allowlist failure. |
| `request_too_large` | Request body exceeds 2 MB. |
| `redirect_rejected` | Upstream returned a 3xx response. |
| `upstream_unauthorized` | Upstream returned 401 or 403. |
| `upstream_unreachable` | Could not connect to the loopback service. |
| `upstream_timeout` | Request or response header timeout. |
| `upstream_error` | Other upstream or client setup error. |
| `response_too_large` | Response body exceeds 4 MB or stream exceeds 64 MiB. |
| `stream_limit` | Duplicate stream id or open stream cap reached. |
| `stream_not_found` | No matching stream for this extension. |
| `stream_unavailable` | Frame or streaming bridge unavailable, or invalid stream response. |
| `stream_event_too_large` | SSE event or parser buffer exceeds 1 MiB. |
| `connection_cancelled` | User cancelled the connection approval dialog. |
| `service_unavailable` | Connection listing or removal failed for another reason. |

`connection_cancelled` is returned by `services.requestConnection`; `stream_not_found` by `services.closeStream`; `stream_unavailable` by stream opening; `service_unavailable` by listing or removing connections. Most request and stream error codes can appear either in the bridge error response or in a `services.stream` `error` event.

## Complete example

```js
async function connectOpenCode(rpc) {
  const existing = await rpc('services.listConnections');
  if (existing.length > 0) return existing[0].id;
  return rpc('services.requestConnection', {
    label: 'OpenCode',
    baseUrl: 'http://127.0.0.1:4096',
    authMode: 'basic',
    username: 'opencode'
  });
}

async function readSessions(rpc, connectionId) {
  const response = await rpc('services.request', {
    connectionId,
    request: { method: 'GET', path: '/api/session' }
  });
  return JSON.parse(response.body);
}

async function watchEvents(rpc, connectionId, onEvent) {
  const streamId = await rpc('services.openStream', {
    connectionId,
    request: { path: '/api/event', headers: { accept: 'text/event-stream' } }
  });
  return {
    streamId,
    handle(data) {
      if (!data || data.streamId !== streamId) return;
      if (data.type === 'sse') onEvent(data);
      if (data.type === 'error') onEvent({ error: data.error });
    },
    close() {
      return rpc('services.closeStream', { streamId });
    }
  };
}
```

If the user starts OpenCode themselves on `127.0.0.1:4096` with Basic authentication, use username `opencode` and the password they configured. For a manifest-declared service, request a managed connection instead; see [Managed services](managed-services.md).
