# Theme Extensions

A theme extension is a CSS-only pack that adds a theme choice beside the built-in skins in Settings -> Appearance.

See the [shared extension guide](../README.md) for manifest fields, installation, storage, safe mode, and security rules. For the full token catalog, continue to [Theme CSS reference](css-reference.md).

## Pack layout

```text
my-theme/
  extension.json
  theme.css
  assets/
    background.png
```

`entry` must be a `.css` file inside the pack. The manifest must use `"type": "theme"`. Themes cannot declare permissions or request `launch-service`, `local-service`, `storage`, or `workspace:read`.

## Manifest

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Lowercase dot-separated id, for example `friend.midnight`. |
| `name` | yes | Display name shown in Appearance. |
| `version` | yes | Version string, for example `1.0.0`. |
| `apiVersion` | yes | Must be `1`. |
| `type` | yes | Must be `theme`. |
| `entry` | yes | Relative path to the theme `.css` file. |
| `extends` | no | Base skin id: `solid` (default), `transparent`, `acrylic`, `glass`, `frosted`, or `aero`. |
| `author` | no | Max 120 characters. |
| `description` | no | Max 240 characters. Used as the theme hint, falling back to `By <author>` or `Extends <skin>`. |
| `permissions` | no | Must be absent or empty. |

Example:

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

## How themes are applied

When a theme pack is enabled, it appears in Settings -> Appearance alongside the built-in skins. Selecting it:

1. Sets the app root's `data-skin` attribute to the pack's `extends` base skin (default `solid`).
2. Sets `data-extension-theme` on the root to the pack id.
3. Loads the pack's `entry` stylesheet through the extension asset protocol with the link element id `monolith-extension-theme`.
4. Keeps the selected color palette in `data-colors` and motion mode in `data-motion`.

The theme stylesheet loads after the app stylesheets, so normal cascade order lets your rules override defaults. Selecting any built-in skin clears `data-extension-theme` and unloads the extension stylesheet. Disabling or removing an active extension theme also unloads it and leaves the base skin active.

The pack is CSS only. It cannot run JavaScript, register bridge methods, or request permissions.

## Quick start CSS

Override the raw palette variables on the root for the most reliable theme-wide color change. The built-in derived tokens use `color-mix()` and other expressions based on those raw values:

```css
:root {
  --c-ink: #f4f1ea;
  --c-canvas: #15161a;
  --c-pane: #1c1e24;
  --c-raised: #242731;
  --c-overlay: #303442;
  --c-sunken: #101116;
  --c-accent: #9aa7ff;
  --c-accent-green: #8fd0a8;
  --c-accent-red: #e58a94;
  --c-accent-warning: #e6bf7a;
  --c-accent-blue: #8eb9e8;
}

[data-extension-theme="friend.midnight"] .tab {
  border-radius: 10px;
}
```

You can also override semantic aliases directly or target app components. Prefer the semantic variables in [css-reference.md](css-reference.md) when possible; component class names can change over time.

### Base skin behavior

The base skin determines surface transparency and material hooks:

| Skin id | Display name | Notes |
| --- | --- | --- |
| `solid` | Solid | Opaque surfaces. Default. |
| `transparent` | Transparent | Solid surfaces at reduced opacity. |
| `acrylic` | Acrylic | Mica-style wallpaper tint with blur and grain. |
| `glass` | Liquid Glass | Clear liquid refraction over a translucent background. |
| `frosted` | Frosted Glass | Heavier frost blur over a translucent background. |
| `aero` | Aero | Glossy chrome-style materials. |

The active selector attributes available to theme CSS are `data-skin`, `data-colors`, `data-motion`, and `data-extension-theme` on the root element.

## CSS validation rules

Before installation and whenever an installed pack is loaded, `theme.css` is validated. The validator normalizes CSS comments and CSS escapes first, then enforces:

- No `@import` anywhere.
- No `image-set()`.
- Every `url(...)` must be local:
  - fragment references such as `url(#blur)` are allowed;
  - `data:image/...` URLs are allowed;
  - relative local paths such as `url(assets/bg.png)` are allowed;
  - absolute paths, protocol-relative URLs, drive letters, URLs with a scheme, and any path containing a `..` segment are rejected;
  - an unterminated `url(` is rejected.
- The manifest entry must end in `.css` and must resolve to a file inside the pack.

Local `url()` paths resolve relative to the stylesheet URL, so keep referenced assets inside the same pack. Font files and other non-image assets should be local files in the pack; only `data:image/...` data URLs are accepted for `url()` data URLs.

## Assets

Place images and fonts next to `theme.css` or in subfolders. Reference them with relative paths:

```css
:root {
  --skin-texture: url("assets/paper.png");
  --font-display: "My Display", "Helvetica Neue", sans-serif;
}

@font-face {
  font-family: "My Display";
  src: url("assets/MyDisplay.woff2") format("woff2");
  font-weight: 400 700;
}
```

All files in the pack are served from the pack asset base. The `entry`, `icon`, and each referenced asset must stay inside the pack folder.

## Example: theme extending a built-in skin

```json
{
  "id": "friend.ember",
  "name": "Ember",
  "version": "1.0.0",
  "apiVersion": 1,
  "type": "theme",
  "extends": "aero",
  "entry": "theme.css"
}
```

```css
:root {
  --c-canvas: #1b1210;
  --c-pane: #241816;
  --c-accent: #e08a5b;
  --c-accent-blue: #83a8c9;
  --c-accent-green: #98b58f;
  --c-accent-warning: #e3b46f;
  --c-accent-red: #d67d75;
}

[data-extension-theme="friend.ember"] .ws-menu {
  box-shadow: 0 18px 48px rgb(0 0 0 / 0.42);
}
```

## Updating, disabling, and removing

- Install a new version with the same `id` to update the pack; the installed folder is replaced after validation.
- Disabling a theme hides it from Appearance and unloads its stylesheet if active. The files and any user state stay in place.
- Removing a theme deletes the pack. Saved surface data under `extension-data/<id>/` is only deleted when removal requests deleting saved data.
- Safe mode (`--safe-mode`) skips all themes and surfaces for that launch without changing saved enabled state.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Install fails with "Theme stylesheet is missing" | `entry` does not point to an existing `.css` file. |
| Install fails with "Theme CSS cannot use @import" | Remove `@import`; use local `url()` references or copy the rules into `theme.css`. |
| Install fails with "Theme CSS cannot load a remote or absolute resource" | Replace remote, absolute, protocol-relative, or `..` URLs with relative assets inside the pack. |
| Install fails with "Unknown base skin" | Set `extends` to one of `solid`, `transparent`, `acrylic`, `glass`, `frosted`, or `aero`. |
| Theme is not listed in Appearance | Check that the pack is enabled, has no load error in Settings -> Extensions, and safe mode is off. |
| Colors do not change | Override raw `--c-*` variables or semantic tokens; component rules may be more specific than your selector. |
