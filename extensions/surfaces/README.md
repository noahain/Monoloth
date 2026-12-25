# Surface Extensions

A surface extension is a local HTML/CSS/JS app that runs in a sandboxed iframe inside a Monoloth tab. Surfaces can save their own data, read the owning workspace name and folder when permitted, follow the active theme, use user-approved loopback connections, and ask Monoloth to start a declared managed service when permitted.

See the [shared extension guide](../README.md) for common manifest rules, packaging limits, lifecycle, storage location, and safe mode. This page covers the surface runtime and UI contract. The full API lives in [Bridge API](bridge.md), [Local services](local-services.md), and [Managed services](managed-services.md).

## Pack layout

```text
my-surface/
  extension.json
  index.html
  app.js
  style.css
  icon.svg
  assets/
```

`entry` must be a relative `.html` path. Any other files in the pack can be loaded by relative URL from the entry page, including scripts, styles, images, fonts, and media.

## Manifest

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Lowercase dot-separated id, for example `friend.field-notes`. |
| `name` | yes | Display name, 1 to 80 characters. |
| `version` | yes | Version string, for example `1.0.0`. |
| `apiVersion` | yes | Must be `1`. |
| `type` | yes | Must be `surface`. |
| `entry` | yes | Relative path to an `.html` file that exists in the pack. |
| `author` | no | Max 120 characters. |
| `description` | no | Max 240 characters. |
| `icon` | no | Relative path to a PNG, JPEG, WebP, or SVG image that exists in the pack. |
| `permissions` | no | Array of allowed permissions: `storage`, `workspace:read`, `local-service`, `launch-service`, `local-websocket`, `open-external`, `clipboard`. |
| `services` | no | Array of managed service definitions. Requires `launch-service` when non-empty. See [Managed services](managed-services.md). |
| `extends` | no | Not allowed on surfaces. |

Example:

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

Permissions are opt-in and enforced per bridge call. Unknown permission names cause installation to fail. A call without its required permission returns `permission_denied`. See the [permission table](../README.md#permissions) for the full list.

## Sandbox and content security policy

Each surface tab hosts an iframe with:

```html
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
```

The iframe has an opaque origin. It has no access to `window.parent`'s DOM, Tauri APIs, cookies, local storage origin sharing, or direct network access. It cannot open popups, submit forms, navigate the top frame, or load frames.

Every HTML response from the extension asset protocol receives this CSP, scoped to that extension's asset base (`{base}` is `http(s)://.../<id>/`):

```text
default-src 'none';
script-src {base} 'unsafe-inline';
style-src {base} 'unsafe-inline';
img-src {base} data: blob:;
font-src {base} data:;
media-src {base} data: blob:;
connect-src 'none';
frame-src 'none';
object-src 'none';
base-uri 'none';
form-action 'none'
```

What this means in practice:

- Use relative local files for scripts, styles, images, fonts, and media. Inline scripts and inline styles are allowed.
- `fetch()`, `XMLHttpRequest()`, WebSockets, and EventSource to external or local hosts are blocked by `connect-src 'none'`. Use the bridge for HTTP, streaming, and WebSockets through Monoloth.
- Do not rely on `localStorage`, `IndexedDB`, or cookies for persistence; use `storage.*` bridge methods with the `storage` permission.
- No remote CDN scripts or styles load inside the surface.

## Quick start

`index.html`:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Field Notes</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main>
    <h1 id="title">Field Notes</h1>
    <p id="workspace">Loading workspace...</p>
    <textarea id="note" placeholder="Write a note"></textarea>
    <p id="status" role="status"></p>
  </main>
  <script src="app.js" defer></script>
</body>
</html>
```

`style.css` uses the host theme variables after applying them:

```css
:root {
  color-scheme: dark;
  --surface-pane: #202020;
  --fg-strong: #ffffff;
  --accent: #746e87;
  --font-sans: "Helvetica Neue", Arial, sans-serif;
  --radius-md: 10px;
}

html, body {
  height: 100%;
  margin: 0;
}

body {
  background: var(--surface-pane);
  color: var(--fg-strong);
  font-family: var(--font-sans);
}

main {
  display: grid;
  gap: 12px;
  max-width: 720px;
  margin: 0 auto;
  padding: 24px;
}

textarea {
  min-height: 180px;
  border-radius: var(--radius-md);
}
```

`app.js`:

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

function applyTheme(theme) {
  if (!theme || !theme.variables) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.variables)) {
    if (name.startsWith('--') && typeof value === 'string') {
      root.style.setProperty(name, value);
    }
  }
  if (theme.skin) root.dataset.skin = theme.skin;
  if (theme.motion) root.dataset.motion = theme.motion;
}

window.addEventListener('message', (event) => {
  if (event.source !== parent) return;
  const data = event.data;
  if (!data || data.v !== 1) return;

  if (data.event === 'theme.changed') {
    applyTheme(data.data);
    return;
  }

  if (typeof data.ok !== 'boolean') return;
  const entry = pending.get(data.id);
  if (!entry) return;
  pending.delete(data.id);
  if (data.ok) entry.resolve(data.result);
  else entry.reject(Object.assign(new Error(data.error.message), { code: data.error.code }));
});

async function boot() {
  const [theme, workspace, saved] = await Promise.all([
    rpc('theme.get'),
    rpc('workspace.get'),
    rpc('storage.get', { key: 'note' })
  ]);

  applyTheme(theme);
  document.getElementById('workspace').textContent = workspace
    ? `${workspace.name}: ${workspace.root}`
    : 'No workspace folder attached';
  const note = document.getElementById('note');
  note.value = typeof saved === 'string' ? saved : '';

  let timer = 0;
  note.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void rpc('storage.set', { key: 'note', value: note.value })
        .then(() => { document.getElementById('status').textContent = 'Saved'; })
        .catch((error) => { document.getElementById('status').textContent = error.code; });
    }, 300);
  });
}

void boot();
```

Every surface receives the host context menu and can use the theme bridge without extra permissions.

## Declared managed services

A surface can declare local services it needs in the manifest `services` array and request a launch through `services.requestManaged`. Each entry defines a loopback HTTP process: command, args, environment placeholders, auth mode, and readiness path. Monoloth validates the declaration, owns the generated port and credentials, requires user confirmation, and returns a normal local connection id that works with `services.request`, `services.openStream`, and `services.openSocket` when the surface also has `local-websocket`. A surface can stop its own running service for the tab workspace with `services.stopManaged`.

See [Managed services](managed-services.md) for the full schema, placeholders, lifecycle, settings, and errors.

## Tab behavior

Enabled surfaces appear in the New Tab menu under **Surfaces** with their icon and name. Choosing one opens a pinned tab of type `extension` with that extension id and display name. The tab remembers:

- the owning workspace root for `workspace.get()` and the footer of the context menu;
- the extension id;
- the current title set by `surface.setTitle()`.

Open surface tabs are restored with the workspace even if the pack was removed. If the surface cannot load, the tab shows a placeholder with **Open Extensions**, **Close tab**, and, for load errors, **Reload**.

Placeholder states:

- **missing**: the pack is no longer installed.
- **disabled**: the pack exists but is disabled. Re-enable it in Settings → Extensions.
- **safe-mode**: Monoloth was started with `--safe-mode`.
- **error**: the pack is invalid or failed validation.
- **wrong-type**: the referenced pack is not a surface.

Disabling or removing a pack never deletes open surface tabs. Closing a surface tab does not stop a managed service; stop it in Settings → Extensions or exit Monoloth.

## Theme payload

`theme.get()` and the host-pushed `theme.changed` event send the same object:

```json
{
  "palette": {
    "ink": "#ffffff",
    "canvas": "#1b1a19",
    "pane": "#202020",
    "raised": "#262626",
    "overlay": "#353535",
    "sunken": "#141414",
    "accent": "#746e87",
    "green": "#8ca38e",
    "red": "#b57a7a",
    "warning": "#c2a06e",
    "blue": "#7e93ad"
  },
  "variables": {
    "--surface-pane": "#202020",
    "--fg-strong": "#ffffff",
    "--font-sans": "'Helvetica Neue', sans-serif"
  },
  "skin": "solid",
  "motion": "fluid"
}
```

- `palette` contains the 11 core colors normalized to lowercase hex values.
- `variables` maps active root CSS custom properties to computed values. It includes color, surface, fill, line, text, accent, syntax, focus, chrome, skin hook, type, spacing, radius, motion, and other root tokens. Names are sorted, capped at 512 entries, and values over 8192 characters are omitted.
- `skin` is one of `solid`, `transparent`, `acrylic`, `glass`, `frosted`, or `aero`.
- `motion` is `legacy` or `fluid`.

Apply every `variables` entry to your own `document.documentElement.style` with `setProperty`, then mirror `skin` and `motion` to `data-skin` and `data-motion` on your root element. Remove previously applied variables that are no longer present when applying a new payload. The host pushes `theme.changed` when the active theme, app font, or an extension theme stylesheet changes.

Custom fonts loaded only inside Monoloth's document are not available to the sandboxed frame. Font stacks still resolve through installed system fonts, but imported custom `FontFace` fonts and remote web fonts fall back normally.

See [Theme CSS reference](../themes/css-reference.md) for the complete token catalog.

## Tab icons

Declare `icon` in the manifest and place the image inside the pack. Raster icons (`png`, `jpg`, `jpeg`, `webp`) render as images in the tab strip, Settings → Extensions, and the New Tab menu.

SVG icons are treated specially in the tab strip:

- The host fetches the SVG from the extension asset URL, parses it with an XML parser, sanitizes it, and mounts it inline inside a shadow root.
- Inline SVG can use `currentColor` in `fill` or `stroke` to follow the tab text color. If the root `<svg>` has neither `fill` nor `stroke`, the host applies the built-in icon defaults: `fill: none`, `stroke: currentColor`, `stroke-width: 2`, round line caps and joins.
- Set `fill` or `stroke` on the root `<svg>` or on child elements to override the defaults for colored or filled icons.
- Always include a `viewBox` (for example `viewBox="0 0 24 24"`). Icons render into a 13px tab slot.

The sanitizer accepts this SVG subset:

Elements: `svg`, `g`, `defs`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`, `use`, `symbol`.

Attributes: `id`, `viewBox`, `preserveAspectRatio`, `width`, `height`, `x`, `y`, `x1`, `y1`, `x2`, `y2`, `cx`, `cy`, `r`, `rx`, `ry`, `d`, `points`, `fill`, `fill-opacity`, `fill-rule`, `stroke`, `stroke-width`, `stroke-opacity`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `stroke-dashoffset`, `stroke-miterlimit`, `opacity`, `color`, `transform`, `clip-path`, `clip-rule`, `mask`, `offset`, `stop-color`, `stop-opacity`, `gradientUnits`, `gradientTransform`, `spreadMethod`, `clipPathUnits`, `maskUnits`, `maskContentUnits`, `href`.

Additional sanitization rules:

- `href` and `xlink:href` must be local fragment references such as `#shape` or `#gradient`.
- Any `url()` value must be a single local `url(#id)` reference.
- Scripts, event handler attributes (`on*`), the `style` attribute, `<style>`, `<foreignObject>`, animations, images, filters, patterns, and markers are not allowed and are removed.
- `<!DOCTYPE` and `<!ENTITY` declarations are rejected. SVGs are capped at 100,000 characters, 300 elements, and 4,096 character attribute values.
- Text nodes are not copied.

If an icon is missing or cannot be fetched, parsed, or sanitized, tabs fall back to the built-in extensions glyph. A broken icon does not prevent the surface from loading.

Example SVG that follows the tab's theme color:

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
  <path d="M5 4h10l4 4v12H5z" />
  <path d="M9 12h6M9 16h4" />
</svg>
```

Example filled icon with a separate stroke color:

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect x="4" y="4" width="16" height="16" rx="4" fill="currentColor" />
  <path d="M8 12l3 3 5-6" fill="none" stroke="#1b1a19" stroke-width="2" />
</svg>
```

## Context menu

The asset protocol injects a small host script into every HTML response for a surface. It intercepts right-click (`contextmenu`) inside the iframe, prevents the WebView default menu, and sends the click position, selected text, and editable state to Monoloth. Monoloth then shows its own surface menu with:

- **Copy** (enabled when text is selected)
- **Paste** (enabled when the right-clicked target was an editable input, textarea, or contenteditable element)
- **Select all**
- **Split right** and **Split down** (splits the pane and opens a terminal tab in the new pane, matching the terminal and agent menu)
- **Reload surface**
- **Close tab**
- A footer with the workspace root or tab title

Copy reads the selection reported by the injected script. Paste reads the host clipboard and sends text into the surface's active editable element. Select all acts on the active editable element or selects the document body.

Do not add your own `contextmenu` handler unless you have a specific in-app reason; the injected capture listener handles the host menu automatically. The host also sends a private `surface.command` event to the injected script for paste and select all; author scripts can ignore it.

## Storage, workspace, and title details

- **Storage**: requires `storage`. Values are JSON. Keys are 1 to 128 characters without control characters. Each key is stored in its own JSON file under `extension-data/<id>/storage/`; legacy `storage.json` data migrates automatically. Total data is limited to 256 MB per extension and shared across tabs. The bridge's 32,000,000 character message cap still limits one `storage.set` value to roughly 24 MB of base64 or 32 MB of ASCII text. Storage survives updates and is deleted only when removal chooses to delete saved data.
- **Workspace**: requires `workspace:read`. Returns `{ name, root }` for the workspace that owns the surface tab, or `null` when no workspace root is attached. `name` is the last non-empty path segment. No file listing or file contents are exposed.
- **Title**: `surface.setTitle(title)` requires no permission. It accepts a string, replaces control characters with spaces, collapses whitespace, trims, and limits the title to 80 characters. An empty or invalid title falls back to the extension name, extension id, or `Extension`. The tab title is saved when the tab is serialized.

## Testing and troubleshooting

1. Create the pack folder with `extension.json` and its files.
2. Open Settings → Extensions and choose **Install file** (`.zip`) or **Install folder**.
3. Confirm the trust prompt. Surface installs warn that surfaces run bundled HTML and JavaScript.
4. Open the New Tab menu and choose the surface under **Surfaces**.
5. Use Settings → Extensions to disable, enable, update, or remove it. Check the reload and placeholder behavior too.

| Symptom | Likely cause |
| --- | --- |
| "Surface entry file is missing" | `entry` does not point to an existing `.html` file inside the pack. |
| "Surface entry must be an .html file" | Change `entry` to an `.html` file. |
| "Surface icon is missing" / "Surface icon must be a PNG, JPEG, WebP, or SVG image" | Add the declared icon file or use an allowed image extension. |
| Tab shows "not a surface extension" | The tab's extension id points to a theme or another pack type. |
| Tab shows "disabled" | Enable the pack in Settings → Extensions. |
| Requests fail with `connect-src` errors | Use the bridge instead of direct `fetch`, `WebSocket`, or `EventSource`. |
| Bridge calls return `permission_denied` | Add the required permission to the manifest and update/reinstall the pack. |
| Socket calls return `socket_limit` or `socket_not_found` | Close unused sockets; only 4 open sockets per extension and 32 total are allowed, and closed socket ids cannot be reused. |
| Socket sends fail with `socket_message_too_large` | Text or decoded binary messages are limited to 4 MiB. |
| Theme colors do not apply | Call `theme.get()` on boot, apply `variables` to your document root, and listen for `theme.changed`. |
| Paste is disabled in the context menu | Right-click must start on an editable input, textarea, or contenteditable element. |
| Icon falls back to the generic glyph | The SVG fetch/parse/sanitize failed, or the icon path is missing. |

## Deeper references

- [Bridge API](bridge.md)
- [Local services](local-services.md)
- [Managed services](managed-services.md)
- [Theme CSS reference](../themes/css-reference.md)
