# Managed Services

A surface can declare local services it needs in its manifest `services` array and ask Monoloth to start them. Monoloth validates the declaration, asks the user to confirm each start, owns the loopback port and generated credentials, spawns the declared command directly without a shell, and returns a normal local connection id that works with `services.request` and `services.openStream`.

A manifest can declare more than one service, and OpenCode is just one example of a service definition.

- [Requirements and manifest schema](#requirements-and-manifest-schema)
- [OpenCode example](#opencode-example)
- [Validation rules](#validation-rules)
- [Placeholders](#placeholders)
- [Request flow and discovery](#request-flow-and-discovery)
- [What Monoloth runs](#what-monoloth-runs)
- [Readiness and reuse](#readiness-and-reuse)
- [What the surface receives](#what-the-surface-receives)
- [Stopping and cleanup](#stopping-and-cleanup)
- [Settings](#settings)
- [Errors](#errors)
- [Example](#example)
- [Security notes](#security-notes)

See also [Bridge API](bridge.md) and [Local services](local-services.md).

## Requirements and manifest schema

A surface that declares services needs:

```json
{
  "permissions": ["launch-service", "local-service"],
  "services": [
    {
      "id": "my-service",
      "name": "My Service",
      "command": "my-server",
      "args": ["--port", "{port}"],
      "env": {
        "MY_SERVICE_TOKEN": "{password}"
      },
      "auth": "bearer",
      "readyPath": "/health",
      "timeoutMs": 20000
    }
  ]
}
```

- `launch-service` is required to declare services, call `services.listManagedLaunchers`, call `services.requestManaged`, and call `services.stopManaged`.
- `local-service` is required to call `services.request`, `services.openStream`, `services.listConnections`, `services.removeConnection`, or `services.closeStream` with the returned connection id. Add `local-websocket` to call `services.openSocket`, `services.sendSocket`, and `services.closeSocket` against the managed connection.
- Services are only allowed on `type: "surface"` packs. Theme extensions cannot declare them.
- A surface can declare at most 8 services.

### Service fields

| Field | Required | Default | Rules |
| --- | --- | --- | --- |
| `id` | yes | none | Lowercase ASCII letters, digits, or hyphens; 1 to 32 characters; cannot start or end with a hyphen; unique within the manifest. |
| `name` | yes | none | Trimmed display name, 1 to 80 characters, no control characters. |
| `command` | yes | none | Executable name or path, trimmed, 1 to 512 characters, no control characters and no single or double quotes. Resolved through PATH when not a path. |
| `args` | no | `[]` | Up to 32 strings. Each arg at most 1024 characters with no control characters. Placeholders are replaced. |
| `env` | no | `{}` | Up to 32 entries. Keys must match `[A-Za-z_][A-Za-z0-9_]*`, max 128 characters. Values max 2048 characters with no control characters. Placeholders are replaced. |
| `auth` | no | `"none"` | Connection and readiness auth mode: `none`, `basic`, or `bearer`. |
| `username` | no | effective `monoloth` | Optional Basic/placeholder username, 1 to 128 characters, no control characters, no colons, no braces (`{` or `}`). |
| `readyPath` | yes | none | Relative HTTP path starting with `/`, max 4096 characters. Same path safety rules as local service requests: no `//`, backslash, fragment, spaces, control characters, dot segments, or escaped separators. A query string is allowed. |
| `timeoutMs` | no | `20000` | Readiness timeout in milliseconds, from `1000` to `120000`. |

The effective username used for `{username}` and Basic auth is the trimmed `username` value, or `monoloth` when omitted.

## OpenCode example

```json
{
  "id": "demo.opencode-bridge",
  "name": "OpenCode Bridge",
  "version": "1.0.0",
  "apiVersion": 1,
  "type": "surface",
  "entry": "index.html",
  "icon": "icon.svg",
  "permissions": ["storage", "workspace:read", "local-service", "launch-service"],
  "services": [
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
  ]
}
```

This produces the command:

```text
opencode serve --hostname 127.0.0.1 --port <generated-port>
```

with `OPENCODE_SERVER_USERNAME=opencode` and `OPENCODE_SERVER_PASSWORD=<generated-password>`.

The sample uses `GET /api/session` with Basic auth for readiness and `GET /api/event` for SSE. OpenCode's HTTP API is external to Monoloth; check your installed OpenCode version if a route differs.

## Validation rules

`validate_managed_services` runs during manifest validation for install, inspect, and installed-pack scanning. It rejects:

- themes declaring services;
- surfaces declaring services without `launch-service`;
- more than 8 services;
- duplicate service ids;
- invalid ids, names, commands, args, env names or values, auth modes, usernames, ready paths, or timeouts.

`command` is executed directly with `Command::new`, not through a shell. Arguments are passed as an explicit array; the pack cannot use shell metacharacters to compose a command line.

## Placeholders

The host generates a fresh loopback port and credentials for each launch attempt and substitutes these placeholders in `command`, every `args` item, and every `env` value:

| Placeholder | Value |
| --- | --- |
| `{extensionDir}` | Absolute path of the installed pack folder. |
| `{port}` | Selected loopback port as a decimal string. |
| `{username}` | Effective service username (`username` or `monoloth`). |
| `{password}` | 48 random lowercase hex characters generated for this launch. |

Placeholders are replaced in order: `{extensionDir}`, then `{port}`, then `{username}`, then `{password}`. Generated port, username, and password values contain no braces, so they cannot introduce new placeholders. Unknown brace sequences are left literal. After substitution the command must still pass the executable rules: non-empty, at most 512 characters, no control characters, and no single or double quotes. `{extensionDir}` lets a pack launch its own bundled helper, for example `"{extensionDir}/server/run.cmd"`.

The password is always generated and remembered only in Monoloth's session credential cache. It is never written to `config.json` or the OS credential store.

## Request flow and discovery

Surfaces use the bridge:

```js
const launchers = await rpc('services.listManagedLaunchers');
// [{ id: "opencode", name: "OpenCode" }]

const connectionId = await rpc('services.requestManaged', { service: 'opencode' });
```

### `services.listManagedLaunchers`

- Requires `launch-service`.
- Returns `[{ id, name }]` for services declared by this extension's manifest after validation.
- Only `id` and `name` are exposed. Command, args, env, auth, username, ready path, timeout, and endpoint stay host-side.
- Invalid or unavailable installed manifest returns `service_unavailable`.

### `services.requestManaged`

1. The bridge checks `event.source`, `launch-service`, and that `service` is a non-empty string.
2. The frontend asks `list_managed_launchers` for this extension and checks that the requested service id is declared. Missing ids return `launch_service_unsupported`.
3. If lookup fails, the bridge returns `service_unavailable`.
4. Unless the user suppressed `Start managed service` in Settings → Dialogs, Monoloth shows a modal dialog:

   Title: `Start <name>?`

   Body: `<extension> wants to start <name>. Monoloth will run its declared command on a loopback port with generated credentials and keep it running until you stop it in Settings → Extensions or close Monoloth.`

   Buttons: `Start <name>` and `Cancel`.

   The dialog includes **Don't ask again** when the prompt is enabled.

5. Cancelling returns `launch_cancelled`.
6. On confirmation, Monoloth calls the backend `start_managed_service` command with the extension id, service id, and surface tab workspace root (or `null` when empty).
7. On success the result is a managed connection id string and the host dispatches internal connection and managed changes so Settings refreshes. On failure the result is `launch_failed` with the backend error message.

### `services.stopManaged`

A surface with `launch-service` can stop its own running service for the tab workspace:

```js
const result = await rpc('services.stopManaged', { service: 'opencode' });
// { stopped: true } when a matching running service was stopped, otherwise false
```

The host validates that the extension is an installed surface with `launch-service` and that its manifest declares the requested service id. It then stops only records matching this extension id, service id, and normalized workspace root. The workspace key trims whitespace, strips trailing slashes, and lowercases on Windows; empty workspaces match services started without a workspace. Stopping kills the process tree, forgets the session secret, removes the managed connection, and cancels its streams and sockets. No match returns `{ stopped: false }`. Unknown service ids return `launch_service_unsupported`. Call `services.requestManaged` again to start a fresh instance after stopping.

## What Monoloth runs

For the requested extension and service id, the backend:

1. Validates the extension id, reads and validates the installed manifest, checks the surface kind and `launch-service` permission, and finds the declared service spec.
2. Validates workspace root if provided: trimmed to at most 1024 characters, no control characters, must be an existing directory. Empty workspace becomes `None`. The directory is used as the child process current directory.
3. Resolves the executable:
   - settings override for `(extensionId, serviceId)` in `extensions.launcher.services.<extensionId>.<serviceId>`;
   - for service id `opencode` only, falls back to the legacy `extensions.launcher.opencode.executable` value when no new override exists;
   - otherwise the manifest `command`.
   The resolved command has `{extensionDir}` substituted, is trimmed, must be non-empty, at most 512 characters, contain no control characters, and contain no single or double quotes.
4. Acquires a single global async start lock and reaps stale managed records.
5. Reuses a running managed record when extension id, service id, and normalized workspace key all match.
6. Picks a free loopback port by binding `127.0.0.1:0`, generates a managed id and password, resolves placeholders in the command, args, and env, and remembers the session secret.
7. Resolves the program to run. On Windows, bare names are searched through `PATH` using `PATHEXT`, and explicit paths without an extension try `PATHEXT` in their own directory. `.exe` and `.com` programs spawn directly. `.cmd` and `.bat` shims run through `cmd.exe /D /S /C` with each argument quoted for Windows command-line parsing, so npm-installed commands such as `opencode` work. The child runs with resolved args and env, working directory set to the workspace when present, stdin/stdout/stderr set to null, and `CREATE_NO_WINDOW` on Windows. Each child is assigned to a Windows Job Object with kill-on-close when possible.
8. Polls readiness until the configured timeout.

### Auth modes

| `auth` | Connection auth mode | Readiness request auth | Env placeholders |
| --- | --- | --- | --- |
| `none` | `none` | None | Password and username still resolve. |
| `basic` | `basic`, username is effective username | `Authorization: Basic <base64(username:password)>` | Both resolve. |
| `bearer` | `bearer` | `Authorization: Bearer <password>` | Both resolve. |

For `basic`, the managed connection record stores the username and `session_only: true`. The secret is loaded from session memory by the local service backend and injected into surface requests. The surface never sees it.

The created connection is:

```json
{
  "id": "m18bc...",
  "extensionId": "demo.opencode-bridge",
  "label": "OpenCode (managed)",
  "baseUrl": "http://127.0.0.1:54321",
  "authMode": "basic",
  "username": "opencode",
  "sessionOnly": true
}
```

The label is `<service name> (managed)`.

## Readiness and reuse

After spawning, Monoloth polls:

```text
GET http://127.0.0.1:<port><readyPath>
```

- Readiness timeout: `timeoutMs`, default 20 seconds, allowed range 1 to 120 seconds.
- Poll interval: 250 milliseconds.
- Per-request connect timeout: 800 milliseconds; request timeout: 2 seconds.
- Auth header uses the `auth` mode above.
- Any 2xx response marks the service ready.
- If the child exits before readiness, launch fails with `<name> exited before it was ready (code N).` when an exit code is available.
- On timeout, launch error, or a failed permission/spec recheck after readiness, Monoloth kills and waits for the child, forgets the session secret, and returns an error.

A single global async start lock serializes launches. Before starting, Monoloth reaps stale managed records.

Reuse rules:

- A running managed record is reused when it belongs to the same extension id, same service id, and same normalized workspace key.
- Workspace keys trim surrounding whitespace and trailing `/` and `\`; on Windows they are lowercased. No workspace and an empty workspace both use an empty key.
- Reusing returns the existing connection id and does not spawn a second child.
- Crashed or stopped servers are reaped when listing or starting; they are not restarted automatically.

## What the surface receives

The surface receives only the managed connection id string. Use it with local service bridge methods:

```js
const response = await rpc('services.request', {
  connectionId,
  request: { method: 'GET', path: '/api/session' }
});

const streamId = await rpc('services.openStream', {
  connectionId,
  request: { path: '/api/event', headers: { accept: 'text/event-stream' } }
});
```

All request and stream rules from [Local services](local-services.md) apply: loopback-only, path containment, header filtering, no redirects, backend auth injection, body/response/stream limits, and error mapping.

The managed service list returned to Settings includes:

```json
{
  "id": "m18bc...",
  "service": "opencode",
  "extensionId": "demo.opencode-bridge",
  "label": "OpenCode (managed)",
  "baseUrl": "http://127.0.0.1:54321",
  "port": 54321,
  "workspaceRoot": "F:\\Projects\\Example"
}
```

The Settings **Managed services** list displays the label, a static `Running` badge, the base URL, the owning extension name or id, port, workspace root when present, and a **Stop** action.

## Stopping and cleanup

- **Settings → Extensions -> Managed services -> Stop** kills and waits for the child process tree, forgets the session secret, removes the managed connection, and cancels any streams and sockets for the connection. On Windows, terminating the Job Object also kills child processes started by a `cmd.exe` shim, so the underlying executable is not left running.
- **`services.stopManaged`** performs the same cleanup for a surface's own service in the current workspace.
- **Removing the extension** stops all managed services owned by that extension, cleans its connections, streams, and sockets, and clears its launcher executable overrides.
- **Exiting Monoloth** drops the managed state; its `Drop` implementation kills and waits for every managed child. Closing a Job Object handle with kill-on-close also terminates any remaining child processes.
- **Closing a surface tab** does not stop the managed service. It stays available for another tab or a later reopen while Monoloth is running.
- **Disabling the extension** prevents its surfaces from running, but does not automatically stop an already running managed service. Stop it in Settings or exit Monoloth.
- A crashed or externally stopped server is reaped on the next list or start operation and its connection and streams are removed.
- There is no automatic restart.
- Managed state is in memory only. Restarting Monoloth does not restore services; a surface can request a new launch later.

## Settings

Settings → Extensions has a dynamic **Managed launchers** section listing every service declared by installed surface packs that have `launch-service` and at least one service. The section is hidden when no launchers exist.

Each row shows:

- the declared service `name`;
- the owning extension name and a note that Monoloth runs its command on a loopback port with generated credentials and asks for confirmation;
- an executable input prefilled with the effective executable;
- a **Save** button. Pressing Enter in the input also saves.

Saving calls `set_managed_launcher_executable`, validates that the extension is installed and declares the service, normalizes and validates the executable, and stores it at:

```text
extensions.launcher.services.<extensionId>.<serviceId>
```

New overrides take precedence over the manifest `command`. A successful save shows `Launcher executable saved`. Invalid or empty values fail and show an error toast.

The confirmation prompt `Start managed service` can be disabled in Settings → Dialogs or suppressed with **Don't ask again** in the prompt. When suppressed, `services.requestManaged` starts the declared service without showing the dialog. Re-enable the prompt in Settings → Dialogs to require confirmation again.

## Errors

| Bridge error code | Cause |
| --- | --- |
| `permission_denied` | Extension is not a valid installed surface or lacks `launch-service`/`local-service`. |
| `invalid_params` | `service` param is missing or empty, or bridge params are malformed. |
| `service_unavailable` | Listing managed launchers failed (installed manifest invalid or unavailable). |
| `launch_service_unsupported` | Service id is not declared in this extension's `services` array, including for `services.stopManaged`. |
| `launch_cancelled` | User cancelled the confirmation dialog. |
| `launch_failed` | Declared service could not start, workspace is unavailable, process exited before ready, readiness timed out, permission/spec recheck failed, or backend rejected the request. |

Possible backend `launch_failed` messages include:

- `Could not start <name>. Check the executable in Settings → Extensions.`
- `Workspace folder is not available.`
- `<name> exited before it was ready (code N).`
- `<name> did not become ready in time.`
- `Extension is not installed or is invalid.`
- `Extension does not have permission to start managed services.`
- `Extension does not declare this managed service.`
- `Could not reserve a loopback port.`
- `Managed service readyPath is not valid: ...`
- `Could not prepare the managed service readiness check.`
- `Could not prepare managed service authentication.`

Once running, the managed connection uses the normal local service errors for requests and streams, including `upstream_unreachable`, `upstream_timeout`, `upstream_unauthorized`, and `stream_limit`.

## Example

```js
async function startDeclaredService(rpc, serviceId) {
  try {
    const connectionId = await rpc('services.requestManaged', { service: serviceId });

    const response = await rpc('services.request', {
      connectionId,
      request: { method: 'GET', path: '/health' }
    });

    const streamId = await rpc('services.openStream', {
      connectionId,
      request: { path: '/events', headers: { accept: 'text/event-stream' } }
    });

    return { connectionId, response, streamId };
  } catch (error) {
    if (error.code === 'launch_cancelled') return null;
    if (error.code === 'launch_failed') {
      // Show error.message and point the user to Settings → Extensions for the executable.
    }
    throw error;
  }
}
```

For OpenCode specifically:

```js
const launchers = await rpc('services.listManagedLaunchers');
if (launchers.some((entry) => entry.id === 'opencode')) {
  const connectionId = await rpc('services.requestManaged', { service: 'opencode' });
  const sessions = await rpc('services.request', {
    connectionId,
    request: { method: 'GET', path: '/api/session' }
  });
}
```

## Security notes

- The manifest is installed with a user trust warning and declares the exact command, args, env, auth, and readiness path. Monoloth validates the declaration before installation and before launch.
- Every launch asks for user confirmation unless the user explicitly suppresses `Start managed service` in Settings → Dialogs or checks **Don't ask again**. Suppressing a confirmation allows an installed qualifying surface to start its declared services without a prompt.
- The host supplies the loopback port and generated credentials. A surface cannot supply a shell command, choose a port, or inspect the generated password.
- Commands run directly without a shell. Stdio is null. On Windows the child runs without a console window.
- Managed secrets are remembered only in session memory and never written to config or the credential store. No automatic restarts occur.
- Users can override each declared service's executable in Settings → Extensions, which is useful when an executable is not on PATH or needs a custom path.
- Managed servers bind to `127.0.0.1` and surfaces reach them only through Monoloth's loopback service bridge. WebSocket access additionally requires `local-websocket` and uses the same host-injected authentication.
- On Windows, `.cmd` and `.bat` shims run through `cmd.exe /D /S /C` with each argument quoted, and the child is placed in a Job Object so stopping the service kills the whole process tree.
