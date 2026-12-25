# Monoloth Extensions Developer Guide

Monoloth extensions are local packs that add a theme or a sandboxed surface to the app. A pack is a folder or `.zip` containing `extension.json` and its assets. Each pack has exactly one type: `theme` or `surface`.

This folder documents the extension platform for pack authors:

- [Themes](themes/README.md): CSS theming packs, manifest rules, validation, and examples.
  - [Theme CSS reference](themes/css-reference.md): semantic tokens, skin hooks, and type, spacing, radius, and motion variables.
- [Surfaces](surfaces/README.md): sandboxed HTML/CSS/JS apps, manifest rules, icons, context menu, theming, and quickstart code.
  - [Bridge API](surfaces/bridge.md): the complete `postMessage` protocol, methods, events, errors, and payload shapes.
  - [Local services](surfaces/local-services.md): approved loopback HTTP connections, authentication, requests, streams, and limits.
  - [Managed services](surfaces/managed-services.md): manifest-declared service schema, host-managed process lifecycle, placeholders, auth, readiness checks, and errors.

For the app-level overview, see the [README](../README.md). For the user-facing extension overview, bridge API, and local and managed service behavior, see [EXTENSIONS.md](../EXTENSIONS.md).

## Pack layout

A pack folder looks like this:

```text
my-pack/
  extension.json
  theme.css          # theme packs
  index.html         # surface packs
  app.js             # optional surface asset
  style.css          # optional surface asset
  icon.svg           # optional surface icon
  assets/            # any other local assets
```

The same files can be zipped into a `.zip`. The archive must contain `extension.json` at its root or inside exactly one top-level folder.

## Shared manifest fields

Every pack has `extension.json`. The shared fields are:

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `id` | yes | string | Lowercase dot-separated segments, for example `author.name`. Each segment must start and end with a lowercase letter, digit, or hyphen and contain only lowercase ASCII letters, digits, or hyphens. Total length max 64 characters. At least two segments. |
| `name` | yes | string | Display name, trimmed, 1 to 80 characters. |
| `version` | yes | string | Three numeric parts such as `1.0.0`, with an optional suffix after `-` or `+` made of ASCII letters, digits, dots, and hyphens. Max 64 characters. |
| `apiVersion` | yes | number | Must be `1`. |
| `type` | yes | string | `theme` or `surface`. |
| `entry` | yes | string | Relative path inside the pack. Themes need a `.css` entry; surfaces need an `.html` entry. |
| `author` | no | string | Max 120 characters. |
| `description` | no | string | Max 240 characters. |
| `extends` | themes only | string | Base skin for a theme. Defaults to `solid`. Must be one of `solid`, `transparent`, `acrylic`, `glass`, `frosted`, `aero`. Surfaces must not set it. |
| `icon` | surfaces only | string | Relative path to a PNG, JPEG, WebP, or SVG image inside the pack. |
| `permissions` | no | string[] | Only valid for surfaces. Themes must leave this empty. Allowed values are listed below. |
| `services` | no | object[] | Surface only. Managed service definitions for `launch-service`. See [Managed services](surfaces/managed-services.md). Requires the `launch-service` permission when non-empty. |

Paths in `entry` and `icon` are validated as relative paths. Leading slashes, backslashes, drive letters, empty segments, `.`, `..`, trailing dots, and trailing spaces are rejected.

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
  "author": "Friend",
  "description": "A workspace note that follows the active theme.",
  "permissions": ["storage", "workspace:read"]
}
```

Theme manifest example:

```json
{
  "id": "friend.midnight",
  "name": "Midnight",
  "version": "1.0.0",
  "apiVersion": 1,
  "type": "theme",
  "extends": "glass",
  "entry": "theme.css",
  "author": "Friend",
  "description": "A cool dark theme built on Liquid Glass."
}
```

## Permissions

Permissions are opt-in per surface pack. A call without its required permission returns a `permission_denied` bridge error. Themes cannot declare permissions.

| Permission | Allows |
| --- | --- |
| `storage` | Per-extension saved JSON data through the surface bridge. |
| `workspace:read` | Reading the owning tab's workspace name and folder through `workspace.get()`. No file listing or file contents. |
| `local-service` | Requesting and using user-approved loopback HTTP connections through the local service bridge. |
| `launch-service` | Asking Monoloth to confirm and start, or stop, a managed service declared in the surface manifest. |
| `local-websocket` | Opening loopback WebSocket connections through `services.openSocket`, `services.sendSocket`, and `services.closeSocket` on connections the extension owns. |
| `open-external` | Opening `http`, `https`, and `mailto` links with `host.openExternal`. |
| `clipboard` | Writing up to 2,000,000 characters to the clipboard with `clipboard.writeText`. |

## Pack limits and validation

- Maximum 500 files per pack.
- Maximum 20 MB total unpacked size.
- Maximum 256 KB for `extension.json`.
- Theme CSS is validated for remote resources and imports; see [Themes](themes/README.md).
- Surface `entry` must exist and be an `.html` file. An `icon`, when declared, must exist and have a PNG, JPEG, WebP, or SVG extension.
- Surface `services` declarations are validated with the manifest. Up to 8 services per pack, unique ids, valid command/args/env/auth/username/readyPath/timeout fields. See [Managed services](surfaces/managed-services.md).
- Zip archives reject symlinks, duplicate file names (case-insensitive), absolute paths, traversal segments, and files outside the root or single top-level folder. Windows backslash entry names are normalized.
- Folder installs reject symbolic links and enforce the same file count and size caps.
- There is no signing or registry. Installation shows a trust warning for themes and surfaces; users can disable the confirmation in Settings → Dialogs.

## Asset URLs and serving

On Windows, pack assets are served from:

```text
http://monoloth-ext.localhost/<extension-id>/<path>
```

On macOS and Linux, pack assets are served from:

```text
monoloth-ext://localhost/<extension-id>/<path>
```

The app appends `?v=<version>` to theme, entry, and icon URLs for cache busting. Assets are read-only and limited to files inside that pack. Responses include `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and CORS access for the asset protocol. HTML responses also receive a path-scoped Content Security Policy and the host surface context-menu script.

## Storage

Surfaces with the `storage` permission can store JSON values through the bridge. Data is namespaced by extension id, is independent of the workspace, and is saved as one JSON file per key under `extension-data/<id>/storage/` inside the Monoloth config directory. Legacy `extension-data/<id>/storage.json` data is migrated automatically. Updating a pack does not erase it.

- Total storage is capped at 256 MB per extension.
- Storage keys are 1 to 128 characters with no control characters.
- The bridge caps a single request message at 32,000,000 characters, so one `storage.set` value is limited to roughly 24 MB of base64 or 32 MB of ASCII text even though many keys can add up to 256 MB.
- Removing a pack offers to keep or delete its saved data.
- Storage is shared by every tab of that surface extension.

## Installing and managing packs

Open Settings → Extensions to:

- Install a pack from a `.zip` file or a folder.
- Update an installed pack by installing the same id with a newer version.
- Enable or disable an installed pack.
- Open the extensions folder.
- Remove a pack, optionally deleting its saved extension data.
- Manage approved local connections and managed service executables.
- Stop running managed services.

Packs are copied to the `extensions/<id>` folder inside the Monoloth config directory. Installs use a staging folder and replace an existing pack only after validation succeeds.

### Safe mode and unavailable tabs

Starting Monoloth with `--safe-mode` skips both theme and surface extensions for that run without changing saved enabled state.

Disabling or removing a surface never deletes its open tabs. The tab shows a placeholder explaining whether the surface is missing, disabled, broken, or blocked by safe mode. Restoring the pack and re-enabling it loads the tab again. Themes that are disabled or removed are removed from the Appearance choices; an active extension theme falls back to its base skin.

## Security model

- **Themes** are CSS only. They are loaded as stylesheets into the app, so only install themes you trust. Remote imports, `image-set()`, and remote or absolute `url()` resources are rejected by the validator.
- **Surfaces** run in an iframe with `sandbox="allow-scripts"` only and no `allow-same-origin`. They have an opaque origin and cannot access the Monoloth window, Tauri APIs, parent DOM, cookies, or network directly.
- Surface documents receive a restrictive CSP that allows scripts and styles only from that extension's asset path and `unsafe-inline`, images and media from local assets/data/blob, and blocks `connect-src`, frames, objects, forms, and base URL changes.
- The only way a surface reaches host features is the bridge, which checks the exact iframe source, the installed extension manifest, and the required permission on every request.
- Local connection secrets never enter the surface. Monoloth injects authentication in the backend, keeps secrets in the OS credential store when available, and only falls back to session memory when the store is unavailable.
- WebSocket methods require the `local-websocket` permission, reuse the same approved loopback connections and host-injected auth, reject redirects and sensitive headers, cap messages at 4 MiB, and limit open sockets to 4 per extension and 32 total.
- `host.openExternal` only accepts `http`, `https`, and `mailto` URLs up to 2048 characters. `clipboard.writeText` is limited to 2,000,000 characters. Both are permission-gated.
- Managed services are declared in the surface manifest with `launch-service`. Monoloth validates the declaration, asks the user to confirm each start (unless suppressed in Settings → Dialogs), supplies the loopback port and generated credentials, and runs the declared command directly without a shell. On Windows, `.cmd` and `.bat` shims run through `cmd.exe` inside a Job Object so stopping the service kills the whole process tree. Users can override each declared service's executable in Settings → Extensions.

## Where to go next

- Building a theme? Start with [Themes](themes/README.md) and [Theme CSS reference](themes/css-reference.md).
- Building a surface? Start with [Surfaces](surfaces/README.md), then read the [Bridge API](surfaces/bridge.md), [Local services](surfaces/local-services.md), and [Managed services](surfaces/managed-services.md).
