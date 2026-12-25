# Changelog

All notable changes to Monoloth are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.5.0] - 2026-12-25

### Added
- Surface extensions: loopback WebSocket bridge methods (`services.openSocket`, `services.sendSocket`, `services.closeSocket`) with the new `local-websocket` permission for live bidirectional services such as OpenCode's PTY terminal.
- Surface extensions: `host.openExternal` (`open-external` permission) and `clipboard.writeText` (`clipboard` permission) so sandboxed surfaces can open links and copy text.
- Surface extensions: `services.stopManaged` lets a surface stop its own managed service for the current workspace, and the `{extensionDir}` placeholder resolves to the installed pack folder in commands, args, and env values.
- Surface extensions: larger payload limits (32 MiB request and response bodies, 32M character bridge messages, 32 MiB SSE events, 512 MiB per stream), base64 binary responses with `responseType: "base64"`, and per-request `timeoutMs`.

### Fixed
- Managed services: Windows npm `.cmd` and `.bat` shims now launch correctly, and stopping or reaping a service terminates the process tree instead of leaving the underlying executable running.

## [3.4.0] - 2026-12-25

### Added
- Whiteboard: a new built-in tab with an Excalidraw-inspired infinite canvas. Draw hand-drawn rectangles, ellipses, diamonds, lines, arrows, freehand strokes, text, sticky notes, and frames, then move, resize, duplicate, layer, erase, copy, or paste with undo and redo.
- Whiteboard boards and images: boards live in a per-workspace library. New Tab -> Whiteboard opens a fresh board, and the Boards panel switches, renames, duplicates, or deletes boards. Paste clipboard images, drop image files onto the canvas, or insert them with the file picker. Boards follow the active theme, autosave edits and view state, and restore with the workspace.
- Whiteboard export: export the board or selection to PNG or SVG, or copy it to the clipboard as an image.
- Whiteboard MCP tools: agents can list workspace whiteboards, read board elements and image metadata (optionally with image data), and render a visual PNG snapshot with images, annotations, and text. With Whiteboard editing enabled, they can open, create, rename, or delete boards, add, update, or delete elements, and place images from a local file path or base64 data. Open boards refresh live after agent edits.
- Git diff MCP tool: with Git diff viewing enabled, agents can open or close a workspace file's diff tab using a relative or workspace-contained path. Existing diff tabs are focused instead of duplicated.
- Tab MCP tools: agents can list loaded tabs and open or close tabs across all built-in surfaces. Tab open and close actions are gated per surface type by the matching MCP toggle. The new Agent tabs, File tabs, and Extension tabs toggles are off by default.
- MCP permissions: Settings → MCP includes separate toggles for Terminal input, Browser control, Task editing, Whiteboard editing, Git diff viewing, Agent tabs, File tabs, and Extension tabs.

### Changed
- Whiteboard MCP opening: `whiteboard_open` now requires Whiteboard editing, matching the whiteboard tab permission.
- Animation and skins: the selected Animation mode and skin now always apply. Monoloth no longer switches Fluid to legacy or flattens glass and blur skins when Windows has reduced motion, reduced transparency, or increased contrast enabled.

### Fixed
- Choice dialogs: dialogs such as New agent and Remove extension now size and wrap their action buttons so labels fit. Opening animations keep the same layout from the first frame.
- Menus and tooltips: Export and other fused trigger buttons stay visible after their menu closes when a tooltip was active at the same time.

## [3.3.0] - 2026-12-20

### Added
- Tasks: a new built-in tab with a shared workspace board for named todo lists and notes. Todo lists, items, and notes edit inline and save automatically; drafts are preserved while agent updates arrive through MCP.
- Browser: a new built-in tab for previewing local and remote pages with Back, Forward, Reload, an address bar, Open external, and S, M, L, or Full width presets. Browser tabs restore with valid saved URLs and presets.
- Browser tools: agents can list and inspect tabs, read page snapshots with element refs, and read console, page error, and network state. With Browser control enabled, they can navigate, go back or forward, reload, click, type, press keys, evaluate scripts, and clear Browser data.
- MCP server: Settings → MCP starts an off-by-default local MCP server on loopback and shows copyable stdio config snippets for Claude Code, Codex, and OpenCode without editing agent config files.
- Terminal tools: agents can list plain terminal tabs, read retained output (including exited tabs), and send input when Terminal input is enabled. Agent tabs and hidden sessions are excluded.
- Tasks and notes tools: agents can read workspace boards and, when Task editing is enabled, add todo lists, add, update, or delete items, create or update notes, and delete notes.
- Browser data: Settings → MCP has a Clear data action for cookies, site storage, cache, and service workers in the shared Browser profile; the `browser_clear_data` MCP tool does the same when Browser control is enabled.
- About: Settings → About has a Changelog button that reopens the release highlights for the current version.

### Changed
- MCP permissions: Terminal input, Browser control, and Task editing are separate toggles in Settings → MCP, all off by default. Read-only terminal, Browser, and Tasks tools work whenever MCP is enabled.
- Confirmation prompts: deleting a todo list, task, or note and clearing Browser data ask for confirmation first. Each prompt can be disabled with "Don't ask again" or turned back on in Settings → Dialogs.
- Browser context menus use Monoloth's app menu. Partial overlaps show a captured frame behind the menu while full dialogs and overlays hide the webview.
- What's New is marked seen when the release highlights appear, so each version shows the popup once and can be reopened from Settings → About.

### Security
- Browser pages run without generic Tauri event permissions. Page context-menu notifications use a reserved internal navigation channel validated per Browser tab.

## [3.2.0] - 2026-12-18

### Added
- Extensions: Settings → Extensions installs theme and surface packs from a local .zip file or folder, and lets you enable, update, remove, or open the extensions folder from one place. Themes and surfaces are grouped separately, and each surface lists what it can access in plain language.
- Theme packs: install custom themes and pick them beside the built-in skins in Appearance.
- Surface packs: add new tab types from local packs. Enabled surfaces show under Surfaces in the New Tab menu with their own icon and name, reopen with the workspace, match the active theme, save their own data, update the tab title, and support Monoloth's right-click actions for copy, paste, splitting, reloading, and closing. If a surface is disabled or removed, open tabs stay in place with a clear message and a way to reopen Extensions or close the tab. Surfaces run separately from other tabs and Monoloth's interface.
- Local services: surfaces can ask to connect to tools running on your computer. Monoloth's dialog handles the address and credentials, keeps passwords and tokens out of the pack and settings, and lets you update or remove the connection from Settings → Extensions.
- Managed services: some surfaces can ask Monoloth to start a local service such as OpenCode for them. Monoloth confirms the launch, starts the service with its own temporary credentials, waits until it is ready, and connects the surface without exposing the password. Settings → Extensions lets you choose the executable and stop running services. Closing a tab leaves the service running; stopping it, removing the pack, or quitting Monoloth shuts it down.

### Fixed
- Tooltips: longer labels no longer briefly wrap to two lines when a tooltip first opens.

## [3.1.1] - 2026-12-17

### Added
- Settings → Terminal: separate WebGL rendering switch for new terminal tabs, on by default and independent from the Agent tab WebGL setting.

### Changed
- License changed to GPL-3.0-only. Releases through v3.1.0 remain available under the MIT license.
- Settings → Sidebar: colored file icons are now the default, with 40% saturation.
- Tooltips now use the same morph animation as menus, growing out of the control you hover, taking its place, and closing back into it. They also show up across Settings, including history chart bars, the ? hint beside Hidden on secondary commands, and icon buttons.

### Fixed
- Tooltips: now appear above open dialogs such as Settings instead of behind them.
- App icon: the picker updates the runtime window icon used by the app window, Alt+Tab, and taskbar previews. On Windows 11, the combined taskbar button and pinned shortcuts keep using the app or shortcut icon, so edit or repin the shortcut to change that too. The App icon setting now has a hover hint explaining this.
- Sidebar: switching views now animates once with the same row reveal in both Files and Git, following the selected Animation setting. The Git view no longer plays its entrance twice or shows content before animating.
- Terminal: Ctrl+C copies the selected text when a selection exists, and still sends an interrupt when nothing is selected. Cmd+C on macOS and Ctrl+Shift+C copy as expected too.

## [3.1.0] - 2026-12-17

### Added
- Liquid Glass skin: a new clear glass skin with real edge refraction, plus Frosted Glass with a heavier blur. Menus, dialogs, the command palette, and toasts pick up the glass treatment while the background stays visible through your panes.
- Settings → Appearance: new Animation choice between Fluid (spring-based motion with morphing menus, sliding tab and segment indicators, and springy controls) and Legacy (the original motion). Fluid is the default for new installs; existing saves keep their choice.
- Refreshed interface: rounder tabs and menus, pill-shaped buttons, clearer type hierarchy, accent-colored switches, softer focus rings, and segmented controls with a solid selected state. Switches, sliders, segmented controls, Settings navigation, and option cards now respond with Fluid spring motion and drag feedback.
- Settings: App, Terminal, and Agent font selectors with searchable dropdowns. Choose from the built-in Default, Bricolage Grotesk, Junicode, and JetBrains Mono options, or import custom TTF, OTF, WOFF, and WOFF2 font files that can be removed from the same menu.
- Settings → Dialogs: a new tab to turn confirmation prompts back on, plus a "Don't ask again" checkbox on confirmation dialogs that support it. Suppressed prompts are remembered across restarts.
- Settings → About: an App icon picker with the default icon, included presets, and custom images. Custom images can be added or removed from the picker and update the window and taskbar icon immediately.
- What's New popup: the first launch of a new version shows a short highlight list of what changed. Dismissing it remembers the version so it does not show again.
- Workspace menu: right-click a workspace to Pin or Unpin it. Pinned workspaces appear in their own top section, stay pinned across restarts even after closing, and keep their order; newly opened folders appear below them. Pin and unpin changes update the open menu in place.
- Sidebar: right-click a file or folder to Cut, Copy, or Paste. Paste works on folder rows, file rows (into their parent folder), and empty tree space (the workspace root); Copy also writes the file to the system clipboard, and same-folder pastes are renamed instead of overwritten.
- Sidebar: when collapsed, the workspace switcher moves to the top bar beside the sidebar toggle so you can still switch and manage workspaces.
- Tab and menu improvements: tabs and the workspace switcher use pill shapes and spring indicators; the workspace switcher, New Tab menu, Settings dialog, and command palette open smoothly from their trigger; every context menu item has an icon; agent and terminal menus use Reload agent and Reload terminal.
- Settings → Agent: the Agent picker on new tabs and WebGL rendering for terminal and agent tabs are now on by default. Existing saved choices are kept.

### Fixed
- Update toast: stays above the Settings dialog when one is open and remains clickable.
- Sidebar files: ignored files and folders recover their dimmed styling after `.gitignore` changes without restarting the app.
- Startup animations: the first Settings, menu, dialog, or font dropdown open after a cold start is smooth.

## [3.0.8] - 2026-12-13

### Added
- File tabs: HTML files get a Preview button that renders the page in a sandboxed frame — layout, styles, sibling images/stylesheets, and scripts work, while local links open in tabs like Markdown links.
- File tabs: CSV and TSV files get a Preview button that renders the data as a table (first 1,000 rows).
- Workspaces: right-clicking a workspace (or a recent folder) in the workspace dropdown opens a menu to open, unload, locate a missing root, reveal in Explorer, open an external terminal, copy the path, or remove it from recent directories (which also closes the workspace).
- Workspaces: drag a workspace row in the dropdown to reorder the list. The new order is saved and restored on launch.
- Workspaces: the row a context menu belongs to stays highlighted in the dropdown while the menu is open.

### Changed
- Settings: "Hide file scrollbar" now lives in the Workspace settings panel instead of Sidebar.

## [3.0.7] - 2026-12-05

### Added
- Media tabs: image and video tabs get a floating zoom control with a `−` / percentage / `+` stepper. Clicking the percentage returns to Fit; 100% shows actual pixels and larger views scroll.
- File tabs: audio files open in a player tab with native controls, a music-note file icon, and the same Open externally fallback for unsupported codecs.

## [3.0.6] - 2026-12-05

### Added
- Sidebar: drag a file or folder row onto another folder to move it. Dropping on a file row uses that file's folder; dropping on the empty tree area uses the workspace root. Folders with running terminals ask before those tabs close, and filename collisions auto-rename.
- Sidebar: drag files or folders in from Explorer or Finder. Settings → Sidebar chooses whether external drops copy the originals or move them; collisions auto-rename and folders are copied recursively.

### Fixed
- File tabs: the Markdown/SVG Preview button now uses the app's button component and floating-surface tokens, so it matches every theme and skin.

## [3.0.5] - 2026-12-04

### Added
- File tabs render images and play videos in place. Unsupported video codecs show an Open externally action instead of a broken tab.
- Markdown and SVG file tabs get a floating Preview/Edit button. Markdown renders headings, lists, tables, code blocks, links, and local images.
- Sidebar: ZIP, TAR, GZ, 7Z, and RAR files get distinct archive icons.

### Fixed
- Agent tabs: pasting an image now reaches the agent's own paste handler instead of showing a clipboard error. Claude Code receives Alt+V on Windows; OpenCode, Codex, Cursor, and other agents receive Ctrl+V.
- File tabs now use the same type-aware icons as the file tree and follow the Mono/Color/Off file icon setting.

## [3.0.4] - 2026-12-03

### Added
- Sidebar: file tree refreshes and the New File/New Folder actions animate. Rows below a change slide to their new positions, and the new row fades and rises into place. Motion uses transform and opacity and respects reduced motion.

### Fixed
- Sidebar: directories now render folders first and then files in case-insensitive natural name order, so new files appear in position instead of at the bottom.

## [3.0.3] - 2026-12-03

### Added
- Settings → Agent: an opt-in WebGL rendering switch for terminal and agent tabs, off by default. New PTY tabs use the GPU renderer when enabled; the terminal falls back to the DOM renderer if the WebGL context is lost.
- Workspace menu: workspaces that are loaded and inactive get an unload button on the right.
- New tab menu: clicking Agent launches the current default agent; its chevron opens the agent picker.

### Fixed
- Agent tabs: every PTY start now uses a unique session ID, so remounting a workspace cannot race an old termination and leave the tab unresponsive. A terminal only takes focus when its surface is visible.
- Sidebar: file tree refreshes build the new rows off-screen and swap them in one paint, so filesystem changes no longer blank or flicker the tree. The Git view watches the whole workspace while it is open and refreshes its status on changes outside expanded folders.
- Sidebar: activating a workspace clears its cached tree, expanding a folder reloads it, and the app refreshes the tree when the window regains focus, so files created while another workspace or app was active appear.

## [3.0.2] - 2026-12-03

### Added
- Sidebar: the file tree refreshes itself when files are added, removed, or renamed on disk. The active workspace's visible tree (root plus expanded folders) is watched, so agent and external edits appear without pressing Refresh; the Git view also refreshes when it is open. Collapsed folders and build output are not watched.

## [3.0.1] - 2026-12-03

### Added
- Settings: scrollbar visibility toggles. Settings → Sidebar adds Hide sidebar scrollbar (Files and Git views) and Hide file scrollbar (file tabs and diffs); Settings → Terminal adds Hide terminal scrollbar (terminal and agent tabs). All three default to visible, persist per profile, and apply immediately.

### Fixed
- Clipboard: Paste works again in terminal and agent tabs and in text fields. Tauri denies `navigator.clipboard.readText()`, so right-click Paste failed everywhere and terminal Ctrl+V did nothing. Clipboard reads now go through a `read_clipboard` command backed by the Tauri clipboard plugin, and Ctrl+V, Ctrl+Shift+V, Cmd+V, and Shift+Insert paste explicitly in terminal surfaces.

### Removed
- Startup: the one-time "Theme moved to skins and colour sets" toast no longer appears. The v2 → v3 migration still runs.

## [3.0.0] - 2026-12-02

### Added
- Appearance: eight new built-in colour sets — Claude (warm charcoal, clay accent), Apple (Xcode-dark greys, system blue), Dragon (near-black sumi inks), Nightfall (deep blue hour), Fjord (arctic blue-grey), Kiln (warm retro browns), Harbor (deep slate, muted teal), and OLED (true black, warm cream and caramel). Each set owns the full raw palette, so text, fills, lines, and accent states derive automatically.
- Tab drag: reorder a tab within its strip with a live slot and sliding tabs, insert it into another strip or the empty right side of a bar, drop it on a pane edge to split that pane on that side, or drop it on a sash to divide the two neighbours' combined share into three equal panes (the other panes keep their sizes, and the trio eases into place); the middle of a pane moves the tab into the group. A pane emptied by a drag or a tab close fades and collapses on the closing-split curve before the tree drops it.
- Splits: same-axis splits join the parent row instead of nesting (saved layouts are flattened on load), closing a split collapses its share so the neighbours animate into the space, and the sash double-click equalises only its two visible neighbours.
- v3 TypeScript frontend: Vite + TypeScript build, five skins with colour sets, eight-tab settings, command palette, multi-workspace tabs with session restore, and a one-time v2 config migration. The v2 frontend (`v2.html`, IIFE modules, `style.css`) is removed.
- Side Dock: a right-edge dock with two fixed views scoped per terminal tab. **Files** is a lazy tree rooted at the tab's folder (rename/delete via context menu, browsing position and open file remembered per tab) with an inline CodeMirror editor (lazy-loaded) that saves in place and guards unsaved buffers with Save/Discard/Cancel on Back, tab close, back-to-launcher, and titlebar exit. **Git** shows branch with ahead/behind, working-tree changes with diffs, and the recent log (read-only). Toggle with `Ctrl+Shift+B`, the new sidebar button, or the command palette; width and open state persist.
- Background card in Appearance: None / Desktop wallpaper / Image / Colour / Gradient, with an image picker, opacity slider, an align-to-monitor toggle, and behind/above layer. Alignment paints at monitor size and shifts with the window, so the background reads as a fullscreen wallpaper; it is on by default for Desktop and optional for Image and Gradient. Values persist through the flat `bg_*` config keys.
- Settings → Appearance: named custom gradients — add, edit, and delete linear (0–360°) or centered radial gradients with 2–6 colors, each with a 0–100% position slider; saving applies the gradient immediately.
- Balanced Acrylic and Aero transparency so the configured background reads through the work area.
- Sliding segment indicator in Settings → History for tracking and retention.
- Settings → Agent: the default is chosen from card rows — the four built-ins (Claude Code, Codex, OpenCode, Cursor) plus custom agents. Custom cards edit inline (name + command) and delete; an Add card creates a draft and opens its editor. The picker toggle now controls the `+` menu — on gives the Agent row a submenu, off makes it launch the default directly.
- Secondary commands return under Settings → Agent: card rows with a Before/Parallel segmented mode and a Hidden toggle (off opens a console window, on runs headless), applied on every agent launch; parallel and hidden processes are scoped to the launching session and stop with it. Add creates a row in place instead of a separate form.
- Settings → Terminal: the default shell is a platform-aware toggle — cmd/PowerShell on Windows, System/zsh/bash on macOS, System/bash/zsh/sh on Linux — and new tabs launch the selected shell.
- Settings → History: range toggle for Week, Month, 3M, Year, Lifetime, with adaptive buckets (daily, weekly, monthly, yearly) and a stacked chart by the top five tools plus Other.
- Settings → Shortcuts: rebuilt as a filterable, grouped list with an explicit capture state, per-row reset and default label, conflict marking on the offending row, Backspace-to-default, and a confirmed Reset all.
- Sidebar motion: folders FLIP the rows below into their new slots, revealed children fade in, rows have an instant press state, and Files ↔ Git fades up on switch.
- Menu motion: the workspace menu and the new-tab menu scale and fade in from their trigger and fade out on dismiss, the Agent submenu grows from its row, and the chip and submenu chevrons rotate with their open state.
- Sidebar files: extension-aware file marks from Devicon, with Mono / Color / Off in the new Settings → Sidebar tab, plus dedicated icons for package and lock files, Cargo, tsconfig, git files, README, Dockerfile, and common generic types. Color mode has a saturation slider, and a Folder icons switch can drop the folder glyph and leave only the disclosure arrow.
- Sidebar files: git-ignored files and folders dim (faint label, reduced icon opacity), detected with one batched read-only `git check-ignore` per directory and cached with the tree.
- Settings → Workspace: a Save workspace state master toggle (tabs, splits, and surfaces together), a 1–50 cached-workspace limit (default 20), and Off / Dynamic 5 min / On keep-loaded modes.
- Workspace lifecycle: inactive workspaces unload their DOM and PTYs under Off/Dynamic and remount from their saved layout; dirty editors or running agents prompt Save / Discard / Cancel first. The saved pool is LRU-trimmed past the cache limit, the active workspace counts, and the menu lists cached/unloaded workspaces for quick switching.
- Workspace menu: custom command buttons configured in Settings → Workspace, run hidden in the active workspace root; failures surface as a toast.
- Right-click menus: the webview menu is suppressed and replaced by context menus for file rows, git changes and history, tabs, group bars, terminal/agent panes, editor/diff panes, text fields, the sidebar, and the titlebar. File rename/delete and git stage/unstage are included; renames retarget open editor tabs and close terminals inside the folder first, while deletes close affected tabs after confirmation.

### Changed
- Settings → Shortcuts: the per-row reset now sits to the left of the keybinding.

### Removed
- Settings → Appearance: removed the Tab close buttons and Confirm before closing a split toggles. Tab close actions stay on hover/active, and closing a split with open tabs still confirms.
- Settings → Terminal: removed the Restore terminal sessions toggle; the Workspace tab's Save workspace state now covers terminal, agent, and file tabs together.

### Fixed
- Sidebar files: the first expansion of a folder now loads its children before rebuilding the tree, so the sidebar no longer flashes blank while the directory read is in flight.
- Sidebar files: the folder chevron now rotates when a folder opens or closes; the tree rebuild previously replaced the row already in its final state, so the arrow snapped.
- Glass skin: the workspace menu now sits above the app's frost layer, so its backdrop blur covers the sidebar and the menu stays legible instead of rendering almost fully transparent.
- Background: Above now paints every split pane instead of only the focused one, and uses a fixed-attachment paint so an image or gradient reads continuously across splits; Desktop supports the Above/Behind layer choice.
- File editor: syntax colours now use the app's `--syntax-*` accent ladder instead of CodeMirror's light default theme, so comments, strings, keywords, and line numbers stay readable on dark panes; the diff viewer shares the same palette.
- Sidebar: the active file row follows the active tab and clears when the file tab closes or a non-file tab is activated, instead of keeping a stale highlight.
- Git view: one `git status --porcelain -b` scan and a virtualised change list keep repositories with thousands of changes responsive; refresh keeps the current scroll position.
- Preview tabs: opening a second unmodified file replaces the preview in the same slot without playing the new-tab animation.
- File editor: text selection now uses the app's accent tint instead of CodeMirror's light-theme lavender, so selected code keeps its contrast.
- Settings → About: the "Open GitHub" button no longer renders with a browser anchor underline.
- History: every terminal and agent tab records its own session and all active sessions are archived on exit, so the usage chart includes plain shells and no longer loses tabs that were open at close.
- Panels, editors, and action buttons now respect the `hidden` attribute; component display rules no longer force hidden elements visible (the colour editor and its Delete action now appear only when editing).
- Linux/Wayland: launching no longer crashes with `Gdk-Message: Error 71 (Protocol error) dispatching to Wayland display` on compositors that enforce the Wayland explicit-sync protocol (WebKit #280210, tauri#10702). Monoloth sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` for its own process on Wayland sessions, unless the variable is already set; setting it to `0` keeps the accelerated DMABUF rendering path.

## [2.3.0] - 2026-10-18

### Added
- Terminal tab split panes: split right/down from the tab context menu or keyboard, draggable dividers, drag a tab onto a pane edge (or back to the tab bar to ungroup), split groups render as capsules and park in the tab bar when unfocused, Escape cancels any drag.
- Command panel dock positions: dock bottom (default) or top/left/right by dragging its tab bar against a window edge; the position is saved to the global config and restored on launch. Resize handles per axis, and sizes remembered separately for top/bottom (height) and left/right (width) docks.
- `Ctrl+Alt+ArrowRight` / `Ctrl+ArrowDown` split shortcuts with Settings rows and reset.

### Fixed
- Split shortcuts no longer swallow keystrokes outside the terminal view and no longer fire while typing in a UI input; keys reach the app with terminal focus.
- Drag gestures (tab drag, pane divider, panel dock) no longer latch when the mouse button is released outside the window, and a lost release no longer swallows the next tab click.
- Main terminal content now uses the full terminal area: the fit proposal no longer subtracts a phantom 14 px scrollbar gutter (xterm renders ~2 columns wider), and the transparency-override rules fall back through the solid terminal background var so the sub-cell slack left by grid snapping paints in the terminal color instead of the window backdrop.
- Terminal grids refit themselves once web fonts finish loading, so a late `font-display: swap` no longer leaves columns/rows sized against stale cell metrics.

### Changed
- Split shortcut defaults use the `ArrowRight`/`ArrowDown` spelling (legacy `Right`/`Down` still matches).
- Reduced-transparency fallback for the split snap overlay.
- Rust test APPDATA moved to a thread-local so suites can run in parallel; Windows build delay-loads comctl32 so MSVC test binaries load.

## [2.2.7] - 2026-08-16

### Fixed
- Custom file picker stabilized: token-guarded async navigations, history only on `list_directory` success, double-close guard and focus-trap fix, stale preview suppression, breadcrumb retained on error, and `z-index`/keyboard (`e.key`) handling so the picker reliably sits above the new-tab card.
- File picker path handling hardened: folder-mode keeps the selected folder for last-directory tracking while file-mode stores the parent, bare drive roots (`C:`) normalized, `isWindowsPath` now matches only drive-letter paths, UNC paths recognized via `isAbsoluteInputPath`, `joinPath`/`splitPath` edge cases fixed, and typed filenames are validated via `get_path_info` before close.
- File picker filtering corrected: native directory-filter flag fixed and filtering now re-renders client-side without refetching; OneDrive fallback candidates and suffix-based sidebar sync (`QUICK_NAMES` dedup) improve active-item highlighting, with dead `QUICK_PATHS` getter and candidate logic removed.
- File picker modal now matches the settings glass size (720 px × 88 vh, `min-height: 0` on flex children) for a constant layout without flex-shrink jank.
- Settings no longer flicker when reordering/removing Workspace rows or adding/removing/editing Secondary Commands: those paths now surgically re-parent or patch single rows (`syncRowsOrder`, `createCustomRowElement`/`patchCustomRow`, `createSecondaryRow`) instead of rebuilding via `innerHTML`; scroll positions are preserved via `saveScroll`/`restoreScroll` helpers (also covering profiles and history fallbacks) and the WebView2 blur flash is eliminated.
- Workspace settings now shows a visible drag-handle grip for reordering rows.

### Changed
- Frontend maintainability: deduped row templates and scroll helpers across `sidebar.js`, `app.js`, and `profiles.js` (shared `customRowInner`/`saveScroll`/`restoreScroll`/`findEmptyPlaceholder` helpers, ~18 lines net reduction); inlined single-caller wrappers in `command-palette`, `dialog`, `file-picker`, and `profiles`; narrowed large-method extracts and extracted panel-tab restart logic into a shared `restartPanelTab` helper.
- Rust backend: flattened complexity in `pty.rs`, window handling in `lib.rs`, `config.rs`, `history.rs`, and `commands/terminal.rs` via guard clauses, early returns, and extracted helpers; deduped window-geometry sanitization against the shared `MIN/MAX` constants and switched to borrowed `Path` where cloning was unnecessary.

## [2.2.6] - 2026-07-17

### Fixed
- History no longer tracks CMD panel sessions; only main agent terminals are measured.
- History labels sessions by agent/preset name (`opencode`, `claude`, …) instead of the resolved shell executable (`cmd` or full `.exe` paths).
- Switching a tab's profile now ends the previous agent segment and starts a new one for the new agent.
- History unit tests no longer write to the real AppData `history.json`.
- Retention is purged when an active session is overwritten; invalid retention values are rejected at the IPC boundary.
- Corrupt history timestamps no longer inflate "Time by Tool" totals; daily breakdowns use UTC day keys.
- Parallel secondary commands are now tracked and killed when the main session ends, on window close, and before they are respawned.

## [2.2.5] - 2026-07-16

### Fixed
- Windows: CLI preset resolution now delegates to `cmd /C` instead of hard-coding a single path from `where` output, preventing architecture-mismatch errors when multiple installations exist.
- `OPENCODE_BIN_PATH` environment variable now overrides the cached preset path, ensuring the latest binary path is used.
- The custom file picker now appears above the new-tab card when choosing a project directory for a new tab.

### Changed
- Built-in CLI preset resolution is cached persistently after the first successful spawn, skipping `where` and npm probing on subsequent launches and eliminating the discovery delay.
- Preset cache writes are now skipped when the value is unchanged, reducing unnecessary disk I/O.

## [2.2.4] - 2026-06-29

### Added
- Theme and CTA style changes now propagate to all active xterm terminals.

### Changed
- Context menus unified into a shared module; terminal background color computation extracted to `computeTermBgColors`.
- Sidebar gains an external-terminal icon; CMD button icons swapped.

## [2.2.3] - 2026-06-24

### Fixed
- Titlebar tabs now shrink to fit with overflow scroll; the spacer element fills remaining space as a drag handle.

## [2.2.2] - 2026-06-24

### Added
- macOS native titlebar with traffic-light button dots when the custom titlebar is active.
- Settings: the tab-bar position 'Titlebar' option is disabled when the custom titlebar toggle is off.

### Fixed
- History sessions are now persisted when overwritten; `get_data` includes the active session; disabling history flushes the active session immediately.
- xterm.js scrollbar hidden to prevent visual overlap with the terminal viewport.

### Changed
- Settings UI polish: improved visual consistency, consolidated shared button rules, and reordered history retention buttons.

## [2.2.1] - 2026-06-23

### Fixed
- xterm.js WebGL renderer no longer corrupts the terminal when the
  background is transparent (wallpaper, solid color, or gradient). WebGL
  is now only enabled for opaque backgrounds (`layer: overlay` or no
  background) and falls back to the canvas renderer otherwise.
- Windows PTY info is now ignored when `buildNumber` is `0` or missing
  (the previous `typeof buildNumber === 'number'` check incorrectly
  accepted `0` as a valid build number, leading to misconfigured
  `windowsPty` options).

### Changed
- PTY resize is now driven by a single `term.onResize` handler in
  `terminal-view.js` instead of being called from each resize path
  (`fit`, `applyResize`, refit on tab switch, refit on panel open,
  pixel-size fallback). This eliminates the resize-then-resize race
  that caused scattered, sometimes duplicated PTY syncs.
- The main-terminal resize debounce increased from 120ms to 250ms so
  maximize/restore animations settle before the final measurement.
- xterm.js and its addons (fit, webgl) are now rebuilt against the
  `globalThis` UMD target, matching the rest of the vendored libs.

### Removed
- `fastScrollModifier: 'alt'` (xterm.js option). Alt-fast-scroll is no
  longer bound.
- Scattered `window.resize` listener and `onWindowResize` wrapper in the
  sidebar; the panel terminal's `ResizeObserver` and the main terminal's
  own `ResizeObserver` are the single sources of truth for refit.

## [2.2.0] - 2026-06-23

### Added
- Multi-tab main terminal. The main session can now hold multiple tabs,
  each with its own profile. Add a tab via the `+` button or `Ctrl+T`
  (which opens a profile picker first); each tab remembers its profile,
  and switching tabs reapplies that tab's appearance (theme, CTA style,
  background) with a cross-fade. A right-click context menu on any tab
  lets you switch its profile on the fly (appearance only — terminal
  settings stay per-profile).
- Main tab persistence (opt-in via Settings). When enabled, open tabs
  and the active tab restore on the next launch. The per-tab profile
  selection is always persisted.
- New-tab landing card uses the command palette's styling with full
  CTA theme support (glass / blur / solid / outline variants), and the
  main tab bar carries the same CTA variants when shown outside the
  titlebar.
- Per-profile config overrides. Profiles can now override terminal,
  startup, shortcuts, and appearance keys; switching profiles swaps the
  active values without touching global config, and reads get the
  merged view.
- Main terminal tabs now animate: new tabs pop in with a centered scale
  and fade (no horizontal slide), closing tabs fade + collapse their
  width so the remaining tabs (and the `+` button) slide smoothly to
  fill the gap in parallel — no snap. The active content fades in when
  switching. Pressing the `+` button gives a quick scale-down for
  tactile feedback. All motion respects `prefers-reduced-motion`.

### Fixed
- The titlebar center toolbar now shows on the landing and settings
  views (it was previously hidden there).
- The main tab bar stays visible even with a single tab.
- The main tab bar layout matches the CMD panel (column layout, no
  dirty-dot indicator) for visual consistency.
- Hidden PTY sessions now end when their owning main tab closes
  (previously they only ended at window close).

## [2.1.11] - 2026-06-19

### Changed
- Custom titlebar is now the default on fresh installs.
- System-native file picker is now the default (the custom in-app picker
  remains available as an opt-in choice).
- History retention default increased from 7 days to 30 days.

## [2.1.10] - 2026-06-18

### Added
- A new "Hidden" mode for secondary commands. Hidden commands spawn a
  headless PTY session (id `hidden-{idx}`) using the configured `panelShell`
  (cmd or PowerShell on Windows, sh on Unix), so long-running background
  tools like file watchers or indexers can live for the lifetime of the main
  session without taking a UI slot. The main session restart terminates any
  prior `hidden-*` sessions via the new `PtyManager::terminate_by_prefix`
  helper.

### Fixed
- Stale async results from previous terminal sessions can no longer corrupt
  the new one. `initTerminal` captures its terminal reference at closure
  time and drops late `start_terminal` errors, the auto-return countdown is
  cancelled on every init, and main / panel-tab restarts now bump a session
  generation token so a late EOF from the old PTY is ignored. The titlebar
  refresh path applies the same guard.
- Overlapping modal dialogs no longer strand the first promise. `showConfirm`
  and `showPrompt` now stack dialogs (LIFO), and the focus-trap / saved-focus
  bookkeeping in `dom-utils` matches — opening a second dialog over the
  first closes cleanly on either.
- Sidebar tab bugs: clicking a still-initializing CMD tab now activates it
  (the `initializing` guard no longer blocks the visual swap), and
  cancelling the close confirmation on a panel tab no longer logs an
  unhandled promise rejection. Closing a panel tab also retires its backend
  session and clears its generation / skip-next-EOF tracking so a late spawn
  can't ghost it.
- Tooltip references no longer leak to detached DOM. `MonolithTooltip.cleanup`
  now hides the floating tooltip when its target is removed, and the profile
  modal calls cleanup before rebuilding the list.
- File picker: `.svg` and `.ico` are no longer advertised as previewable
  (the backend doesn't return a `dataUrl` for them, so they always showed
  "not available"); the preview check uses the canonical `FILE_IMAGE_EXTS`
  set. Relative date strings from the backend (`"3d ago"`, `"5h ago"`,
  `"just now"`) now format instead of "Invalid Date".
- Updater toast status text routes through `MonolothApp.showStatus` (the
  previous call to a non-existent helper silently no-op'd), and the error
  state scopes its `querySelector` to its own element.
- Background config saves are now atomic. `set_background_config` builds a
  single entry map and calls a new `set_many_config` IPC, so a partial
  write between the type, image, color, gradient, and transparency keys
  can no longer leave the background in a half-updated state. Stale
  brightness is cleared before the new wallpaper is analyzed, so the
  auto-theme doesn't briefly flash the previous mode.
- Window state persistence validates bounds. `Resized` and `Moved` events
  reject out-of-range positions (`MIN/MAX_WINDOW_POSITION`) and the
  `Resized` event also rejects dimensions over `MAX_WINDOW_DIMENSION`,
  matching the sanitize step on load.
- A fully-transparent wallpaper no longer forces the dark auto-theme. Image
  brightness analysis returns an error instead of `0.0` so the auto-mode
  detector can fall back to the previous theme.
- History `parse_iso_to_epoch` rejects non-ASCII input and pre-1970 dates
  (the year-loop subtraction previously panicked), and `retention_days`
  caps at 100 years and rejects bogus values like `0d` / `d` / `forever`.
  The retention apply path uses `saturating_mul` + `checked_sub` to avoid
  overflow on huge values.
- `get_all` skips global keys when reading profile overrides, so a corrupted
  profile can no longer leak a global key like `last_directory` into the
  active config. `delete_profile` removes the file before mutating in-memory
  state, so a failed delete doesn't desync disk and memory.
- `get_path_info.success` is now decoupled from `exists` (it reports
  command success, not path existence), and SVG previews cap at 1 MB so a
  huge SVG can't stall the file picker.
- Background appearance settings are now validated on the backend. The
  `bg_*` fields (`bg_type`, `bg_image`, `bg_color`, `bg_gradient`,
  `bg_transparency`), `theme_mode`, and `cta_button_style` are checked for
  allowed values and correct types before write — invalid values are
  rejected with an error that the appearance section surfaces as a red
  status message instead of being silently stored. `set_background_config`
  now calls the dedicated IPC endpoint directly rather than routing through
  the generic bulk-write, so the validation can't be bypassed.
- The global keyboard shortcut handler suppresses itself while the file
  picker is open, so command palette and other shortcuts can no longer
  fire while the user is browsing files.
- Profile names are capped at 128 characters and rejected with an error
  beyond that, instead of being silently truncated downstream.
- `terminate_terminal` now requires an explicit `session_id` (the silent
  default to `"main"` is gone), and the internal `run_parallel_command`
  helper is no longer exposed as an IPC command.
- Several previously-unhandled promise rejections across the IPC bridge
  (`is_window_maximized`, `toggle_custom_titlebar`, `minimize_window`,
  `close_window`, `set_history_enabled`, the main / panel terminal
  termination calls, and sidebar `send_input` / config writes) now have
  `.catch` guards, so a failed window op or PTY teardown no longer
  prints a console error.
- The CMD-panel recycle path bumps the panel session generation before
  tearing down the old PTY, so a late spawn from the previous session
  can't ghost the new tab.
- Wayland window placement. The startup position restore, and the `Moved`
  / `Resized` event handlers, no longer query or save absolute position
  when `WAYLAND_DISPLAY` is set — the Wayland compositor owns window
  placement.
- Custom-titlebar drag region on Linux. Window decorations are now set
  statically in `tauri.conf.json` instead of flipped at runtime before
  `show()`, so the titlebar is draggable.

## [2.1.9] - 2026-06-15

### Fixed
- macOS and Linux portability issues found in the platform audit: the custom file
  picker now uses platform-correct separators, roots, breadcrumbs, parent
  navigation, absolute path entry, and quick links; sidebar command fallbacks use
  the Unix home directory instead of `%USERPROFILE%`; and startup presets such as
  Claude, Qwen, Kimi, Codex, Pi, and Gemini now use the same GUI-launch-safe
  binary resolution as OpenCode.
- macOS bundles enable the hardened runtime required for notarized builds.
- Async race conditions across the launcher. The file picker now tags every
  navigation with a token so a slow `list_directory`, path probe, or image
  preview that resolves after you've moved on can no longer overwrite the current
  view. Relaunching the main terminal or restarting a CMD-panel tab now waits for
  the old PTY to terminate before re-initializing, preventing a stale session
  from racing the new one. A panel tab closed mid-startup tears down its PTY if
  the spawn finishes after the close.
- The auto-updater's Tauri plugin wrappers resolve the IPC core lazily (checking
  `__TAURI_CORE__`, `__TAURI__.core`, and `__TAURI_INTERNALS__`), so an update
  check no longer fails when the core attaches late. Update checks now time out
  after 10s instead of hanging, and superseded auto-check retries are cancelled
  by token so they can't stack up.
- "Before" startup commands run before the agent spawns (so setup completes
  first) and their 30s timeout no longer blocks on a wait thread that a
  pipe-inheriting child process could stall — output is drained on separate
  threads and the timeout is enforced with non-blocking polling.
- The CMD panel's open/closed state, sidebar configuration, and recent-project
  list are now stored as global config keys, so they persist across profile
  switches instead of resetting per profile.

## [2.1.8] - 2026-06-15

### Fixed
- macOS and Linux builds shipped the default Tauri icon. The macOS `icon.icns`
  was malformed (its header declared an 11-byte file for a 277 KB icon), and the
  Linux PNGs carried an off-brand gold/green logo that didn't match Windows.
  Both are regenerated from the canonical Monoloth logo so every platform shows
  the correct icon.
- The window could not be dragged from the titlebar or sidebar on macOS and
  Linux. Only the centered title text was a drag region and the titlebar bar
  itself had `pointer-events: none`, which those platforms honor strictly
  (Windows was more forgiving). The titlebar, its sections, and the sidebar are
  now proper drag regions, with buttons opting out.
- The main terminal failed to launch `opencode` on macOS and Linux
  ("opencode not found"), even when installed. GUI launchers start with a
  minimal `PATH` that omits shell-profile additions (`~/.local/bin`,
  `/usr/local/bin`, `~/.opencode/bin`, npm/bun globals, ...), so the lone
  `which opencode` lookup missed it. Resolution now also asks the user's login
  shell (bounded by a 5s timeout so a slow profile can't stall startup) and
  probes common absolute install locations. The CMD panel was unaffected because
  it launches an absolute shell path.

## [2.1.7] - 2026-06-15

### Fixed
- The whole app froze for ~2 seconds (with a console flash) when the main
  terminal started in release builds, but not in `cargo tauri dev`. Release
  builds run under the Windows `windows` subsystem with no console, so each
  helper process spawned during startup — the `where`/`npm`/`yarn` lookups that
  locate `opencode`, plus any "before" secondary command — forced Windows to
  allocate a fresh `conhost.exe`. Those spawns now set `CREATE_NO_WINDOW`, so
  startup is instant and silent. Dev builds (console subsystem) never hit this.
- Returning to the launcher no longer loses the CMD panel's open/closed state;
  `cmdPanelOpen` is preserved across navigation.

### Changed
- The landing status bar hides its idle "Ready" label and trailing separator,
  showing text only for meaningful states (initializing, errors), and gains a
  little breathing room below the hero cluster.
- Recent-project rows drop the left accent border for a cleaner list.
- Portable artifact filenames now include the version
  (`Monoloth_<version>_x64_portable.exe`, `Monoloth_<version>_<arch>_portable.app.zip`),
  so a downloaded file identifies itself like every other artifact.
- Release pages now open with a "Which file do I download?" guide that maps each
  platform to the right artifact and tells users to ignore the updater-only
  `.sig` and `.app.tar.gz` files.

## [2.1.6] - 2026-06-14

### Fixed
- Auto-updates for macOS and Linux. Each platform's release job generated a
  `latest.json` describing only the platform it built, and all jobs raced to
  upload it, so the published manifest ended up Windows-only (true since
  2.1.4). macOS and Linux clients never saw an update. A new `finalize-updater`
  job now runs after the build matrix, collects every platform's updater
  signature, and publishes a single `latest.json` covering Windows (msi/nsis),
  macOS (aarch64/x86_64), and Linux (AppImage).

## [2.1.5] - 2026-06-14

### Added
- macOS and Linux builds alongside Windows. The release workflow now builds a
  four-target matrix (Windows, Linux, macOS arm64, macOS x64).
- Portable artifacts: a standalone Windows `.exe`, a zipped macOS `.app` per
  architecture, and the Linux `.AppImage`.
- `MonolothUI.getPlatform()` / `isWindows()` helper for platform-aware frontend
  behavior.

### Changed
- Split the monolithic `app.js` (~3900 lines) into focused modules to improve
  maintainability. Phase 1 extracts shortcut management (`shortcuts.js`), the
  inline confirm/prompt dialog (`dialog.js`), the file/folder picker
  (`file-picker.js`), the command palette (`command-palette.js`), and profile
  management (`profiles.js`). Phase 2 extracts theme/CTA-style management
  (`theme.js`) and the terminal session core (`terminal.js`). Each module
  exposes a single `window.Monolith*` global. Behavior is unchanged; `app.js`
  drops from ~3919 to ~1975 lines (-50%).
- The CMD panel launches the user's `$SHELL` on macOS and Linux instead of
  assuming `cmd`/PowerShell. The settings shell selector adapts per platform.
- The file picker defaults to `/` on Unix instead of `C:\`.
- "Open CMD in Project" now runs the command in an external terminal on macOS
  (via `osascript`) and Linux (via `$TERMINAL -e`), matching the Windows
  `cmd /K` behavior.

### Fixed
- Terminal resize corruption with full-screen TUI apps (opencode, vim, etc.).
  Frozen edges and stray characters on resize are gone: all resize triggers are
  coalesced into one debounce, the PTY is resized before xterm, and the forced
  refresh that painted transitional reflow cells was removed. The CMD panel uses
  the same contract.
- `run_parallel_command` no longer fails to compile on Unix. The Windows-only
  `creation_flags` call is gated behind `#[cfg(windows)]`.

## [2.1.4] - 2026-06-14

### Changed
- Terminal reflow uses the real ConPTY build number to drive xterm.js
  heuristics, avoiding output corruption on older Windows builds.

## [2.1.3] - 2026-06-13

### Added
- MIT license.

### Fixed
- npm executable detection on Windows when the global install ships an
  extensionless shell script.
- Terminal UX polish and edge-case handling from a code review audit.

### Removed
- NSIS `perMachine` install mode override.

## [2.1.2] - 2026-06-13

### Fixed
- CMD panel output rendering corruption.

## [2.1.1] - 2026-06-13

### Changed
- Cleanup pass: removed dead code, deduplicated logic, and replaced custom
  helpers with the standard library.

## [2.1.0] - 2026-06-13

### Added
- Multi-tab CMD panel with a tab manager and right-click context menu.
- Tab names reflect the shell type; the tab bar renders as a segmented control.

### Fixed
- Context menu listener leak.
- Race condition and resource leak in the tab manager.
- Close confirmation now only triggers on background tabs with unseen output.

## [2.0.7] - 2026-06-12

### Added
- Cancellable update downloads and a restored update notification UI.
- Backend support for `panel-tab-*` session IDs.

### Fixed
- All panel-tab sessions end when the window closes.

## [2.0.6] - 2026-06-12

### Changed
- Frontend and backend refactor; added documentation.

## [2.0.5] - 2026-06-11

### Added
- `--modal-*` CSS variable tokens for dark, light, and high-contrast themes.

### Fixed
- Terminal sizing overflow caused by titlebar padding.
- Design pass: tinted neutrals, reduced uppercase, scrollbar discoverability.

## [2.0.4] - 2026-06-11

### Changed
- Redesigned update popups.

## [2.0.3] - 2026-06-11

### Fixed
- Custom commands wrap in `cmd /C` on Windows to handle extensionless scripts.

## [2.0.1] - 2026-06-05

### Fixed
- `opencode` wraps in `cmd /C` on Windows to handle extensionless script
  resolution.
- Updater installs on click and retries auto-checks.

## [2.0.0] - 2026-06-04

### Added
- Rewrite on Tauri 2 and Rust with a vanilla JavaScript frontend.
- Terminal emulation via xterm.js and `portable-pty`, command palette,
  configurable sidebar, theme system, profiles, and session history.

## [1.0.0] - 2026-05-05

### Added
- Initial release.

[Unreleased]: https://github.com/noahain/Monoloth/compare/v3.5.0...beta
[3.5.0]: https://github.com/noahain/Monoloth/compare/v3.4.0...v3.5.0
[3.4.0]: https://github.com/noahain/Monoloth/compare/v3.3.0...v3.4.0
[3.3.0]: https://github.com/noahain/Monoloth/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/noahain/Monoloth/compare/v3.1.1...v3.2.0
[3.0.0]: https://github.com/noahain/Monoloth/compare/v2.3.0...v3.0.0
[2.3.0]: https://github.com/noahain/Monoloth/compare/v2.2.7...v2.3.0
[2.2.7]: https://github.com/noahain/Monoloth/compare/v2.2.6...v2.2.7
[2.2.6]: https://github.com/noahain/Monoloth/compare/v2.2.5...v2.2.6
[2.2.5]: https://github.com/noahain/Monoloth/compare/v2.2.4...v2.2.5
[2.2.4]: https://github.com/noahain/Monoloth/compare/v2.2.3...v2.2.4
[2.2.3]: https://github.com/noahain/Monoloth/compare/v2.2.2...v2.2.3
[2.2.2]: https://github.com/noahain/Monoloth/compare/v2.2.1...v2.2.2
[2.2.1]: https://github.com/noahain/Monoloth/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/noahain/Monoloth/compare/v2.1.11...v2.2.0
[2.1.11]: https://github.com/noahain/Monoloth/compare/v2.1.10...v2.1.11
[2.1.10]: https://github.com/noahain/Monoloth/compare/v2.1.9...v2.1.10
[2.1.9]: https://github.com/noahain/Monoloth/compare/v2.1.8...v2.1.9
[2.1.8]: https://github.com/noahain/Monoloth/compare/v2.1.7...v2.1.8
[2.1.7]: https://github.com/noahain/Monoloth/compare/v2.1.6...v2.1.7
[2.1.6]: https://github.com/noahain/Monoloth/compare/v2.1.5...v2.1.6
[2.1.5]: https://github.com/noahain/Monoloth/compare/v2.1.4...v2.1.5
[2.1.4]: https://github.com/noahain/Monoloth/compare/v2.1.3...v2.1.4
[2.1.3]: https://github.com/noahain/Monoloth/compare/v2.1.2...v2.1.3
[2.1.2]: https://github.com/noahain/Monoloth/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/noahain/Monoloth/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/noahain/Monoloth/compare/v2.0.7...v2.1.0
[2.0.7]: https://github.com/noahain/Monoloth/compare/v2.0.6...v2.0.7
[2.0.6]: https://github.com/noahain/Monoloth/compare/v2.0.5...v2.0.6
[2.0.5]: https://github.com/noahain/Monoloth/compare/v2.0.4...v2.0.5
[2.0.4]: https://github.com/noahain/Monoloth/compare/v2.0.3...v2.0.4
[2.0.3]: https://github.com/noahain/Monoloth/compare/v2.0.1...v2.0.3
[2.0.1]: https://github.com/noahain/Monoloth/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/noahain/Monoloth/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/noahain/Monoloth/releases/tag/v1.0.0
