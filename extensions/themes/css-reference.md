# Theme CSS Reference

Monoloth's visual system is layered:

1. `frontend/colors.css` defines raw palette values using `--c-*` variables and derives fills, lines, text shades, and accent states from them.
2. `frontend/tokens.css` exposes semantic aliases such as `--surface-*`, `--fg-*`, `--line-*`, type, space, radius, motion, sizing, and layer tokens.
3. `frontend/skins.css` implements the six skins and material hooks such as `--skin-overlay-backdrop` and `--skin-overlay-sheen`.

The canonical files live in the repository:

- [colors.css](../../frontend/colors.css)
- [tokens.css](../../frontend/tokens.css)
- [skins.css](../../frontend/skins.css)

Every theme stylesheet is loaded after the app stylesheets, so your CSS can override any of these variables on `:root` or target `[data-skin="..."]`, `[data-colors="..."]`, `[data-motion="..."]`, and `[data-extension-theme="<id>"]`.

## Raw palette variables

The raw palette is owned by `colors.css`. Each built-in color set redeclares these values, and custom sets in Settings -> Appearance are generated with the same variable names.

### Core colors

```css
--c-ink
--c-canvas
--c-pane
--c-raised
--c-overlay
--c-sunken
--c-accent
--c-accent-green
--c-accent-red
--c-accent-warning
--c-accent-blue
```

### Derived text, fill, and line colors

```css
--c-fg-strong
--c-fg
--c-fg-body
--c-fg-muted
--c-fg-faint
--c-fg-disabled

--c-fill-subtle
--c-fill
--c-fill-hover
--c-fill-active

--c-line-faint
--c-line-subtle
--c-line-default
--c-line-strong
--c-line-emphasis
```

### Derived accent states and tints

```css
--c-accent-hover
--c-accent-pressed
--c-accent-text
--c-accent-contrast
--c-shadow-color
--c-backdrop
--c-tint-accent

--c-accent-green-hover
--c-accent-green-pressed
--c-tint-green

--c-accent-red-hover
--c-accent-red-pressed
--c-tint-red

--c-accent-warning-hover
--c-accent-warning-pressed
--c-tint-warning

--c-accent-blue-hover
--c-accent-blue-pressed
--c-tint-blue

--c-accent-cyan
--c-accent-purple
```

Most derived values are built with `color-mix()` from the core colors, so changing the core `--c-*` values updates the derived palette automatically. A theme can still override any derived variable directly.

## Semantic tokens

Prefer semantic tokens in component styles. They express intent and keep working when the underlying palette changes.

### Surfaces

```css
--surface-canvas
--surface-pane
--surface-raised
--surface-overlay
--surface-sunken
--surface-bg
--surface-line
--surface-shadow
```

### Fills and lines

```css
--fill-subtle
--fill
--fill-hover
--fill-active

--line-faint
--line-subtle
--line-default
--line-strong
--line-emphasis
```

### Text

```css
--fg-strong
--fg
--fg-body
--fg-muted
--fg-faint
--fg-disabled
```

### Accents and status colors

```css
--accent
--accent-hover
--accent-pressed
--accent-text
--accent-contrast
--tint-accent

--accent-green
--accent-green-hover
--accent-green-pressed
--tint-green
--green-contrast

--accent-red
--accent-red-hover
--accent-red-pressed
--tint-red
--red-contrast

--accent-warning
--accent-warning-hover
--accent-warning-pressed
--tint-warning
--warning-contrast

--accent-blue
--accent-blue-hover
--accent-blue-pressed
--tint-blue
--blue-contrast

--accent-cyan
--accent-purple
```

### Syntax colors

```css
--syntax-keyword
--syntax-function
--syntax-type
--syntax-string
--syntax-number
--syntax-tag
--syntax-comment
```

### Focus

```css
--focus-ring
--focus-ring-offset
```

### Chrome and floating surfaces

```css
--chrome-bg
--chrome-line
--sidebar-bg
--stage-bg
--trail-bg
--backdrop-bg
--blur-overlay
--menu-bg
--menu-line
```

Use `--menu-bg`, `--menu-line`, `--surface-shadow`, and `--skin-overlay-backdrop` for menus and other floating elements so they follow every skin.

## Skin hooks

`tokens.css` defines the skin hook defaults and `skins.css` overrides them per `[data-skin="..."]`:

```css
--skin-window-backdrop
--skin-overlay-backdrop
--skin-chrome-sheen
--skin-chrome-texture
--skin-panel-sheen
--skin-overlay-sheen
--skin-texture
--skin-edge
--skin-highlight
--skin-specular
--skin-glow
--skin-panel-shadow
--skin-chrome-shadow
--skin-text-halo
--skin-button-sheen
--skin-button-streak
--skin-button-glow
--skin-window-controls-bg
--skin-window-controls-border
--skin-window-controls-shadow
--skin-tab-indicator
--skin-seg-indicator
--skin-dialog-bg
--skin-dialog-border
--swatch-backdrop
```

A theme based on `extends: "glass"` or another skin inherits that skin's hook values while the theme is active. `prefers-reduced-transparency` and `prefers-reduced-motion` downgrades are handled globally in the app; avoid relying on blur or motion that ignores those preferences.

## Typography tokens

### Font families and weights

```css
--font-display
--font-sans
--font-serif
--font-mono

--fw-regular
--fw-medium
--fw-semibold
--fw-bold
```

### Sizes, line heights, and tracking

```css
--fs-2xs
--fs-xs
--fs-sm
--fs-md
--fs-lg
--fs-xl
--fs-display

--lh-tight
--lh-body

--track-wide
--track-wider
--track-brand
```

## Spacing and radius

```css
--space-xs
--space-sm
--space-md
--space-lg
--space-xl
--space-2xl
--space-3xl
--gap-tooltip
--offset-palette

--radius-sm
--radius-md
--radius-lg
--radius-xl
--radius-menu
--radius-pill
```

## Sizing and layout tokens

The full set lives in [tokens.css](../../frontend/tokens.css). The main groups are:

- Window and chrome sizing: `--h-titlebar`, `--h-control`, `--h-control-lg`, `--h-search`, `--h-row`, `--h-sidebar-head`, `--h-seg-item`.
- Widths: `--w-tab-max`, `--w-tab-min`, `--w-sash`, `--w-chip-max`, `--w-sidebar`, `--w-menu`, `--w-menu-sm`, `--w-modal`, `--w-palette`, `--w-tooltip`, `--w-toast`, `--w-preview`, `--w-whats-new`, `--w-gutter`, `--w-slider-handle`, `--w-knob`, `--w-switch`.
- Controls: `--h-slider`, `--h-slider-track`, `--h-knob`, `--h-knob-glass`, `--w-knob-travel`, `--h-slider-lens`, `--dot`, `--indent`.
- Icons: `--icon-xs`, `--icon-sm`, `--icon-md`, `--icon-lg`.
- Scrollbars, chips, tooltips, and other component sizing tokens.

You can redefine any of these in a theme, though most themes only need color, typography, radius, spacing, or skin hooks.

## Motion tokens

```css
--dur-fast
--dur
--dur-popover
--dur-slow
--dur-layout
--dur-structural
--dur-overlay
--dur-exit
--delay-tooltip
--delay-submenu
--dur-caret
--ease
--ease-out
--ease-in-out
--ease-spring
--lift-popover
```

The fluid motion engine also defines `--spring-hero`, `--spring-soft`, `--spring-close`, `--ease-out-panel`, and `--duration-panel`. In `[data-motion="fluid"]` mode, `--ease-spring`, `--ease-in-out`, `--ease-out`, `--dur-overlay`, and `--dur-exit` are remapped to fluid values. A theme can override these tokens, but should respect the app's reduced-motion handling.

## Layer tokens

```css
--z-sticky
--z-chrome
--z-overlay
--z-modal
--z-tooltip
```

## Theme examples

### Override raw colors

```css
:root {
  --c-ink: #f7f4ef;
  --c-canvas: #1d1c22;
  --c-pane: #25242c;
  --c-raised: #2d2c36;
  --c-overlay: #3a3945;
  --c-sunken: #16151a;
  --c-accent: #9b8cff;
}
```

### Override semantic roles

```css
:root {
  --surface-pane: #1f2428;
  --surface-raised: #262d32;
  --fg-body: #cbd7dd;
  --accent: #d58d5b;
  --focus-ring: color-mix(in srgb, var(--accent) 65%, transparent);
  --menu-bg: #222a30;
  --menu-line: #3d4b53;
}
```

### Tune a skin

```css
[data-skin="glass"][data-extension-theme="friend.clear"] {
  --surface-pane: color-mix(in srgb, var(--c-pane) 42%, transparent);
  --surface-raised: color-mix(in srgb, var(--c-raised) 48%, transparent);
  --skin-overlay-backdrop: blur(26px) saturate(1.3);
  --radius-menu: 16px;
}
```

### Component-level tuning

```css
[data-extension-theme="friend.clear"] .tab {
  border-radius: var(--radius-md);
}

[data-extension-theme="friend.clear"] .ws-menu {
  border-radius: var(--radius-menu);
  box-shadow: var(--surface-shadow);
}
```

Remember that component classes are an app implementation detail. Semantic variables and skin hooks are the stable way to follow the active palette and skin.
