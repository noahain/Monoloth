# Configuration

Monoloth stores settings in `config.json` under the platform config directory:

| Platform | Location |
| -------- | -------- |
| Windows | `%APPDATA%\Monoloth\` |
| macOS | `~/Library/Application Support/Monoloth/` |
| Linux | `~/.config/Monoloth/` |

The Settings dialog edits most of it. The app also writes window state, the last directory, recent directories, and the saved session. Theme, sidebar, terminal, agent, workspace, shortcut, extensions, and MCP settings each have their own object; fonts, app icon, and pinned workspaces use their own global entries, and background settings use the flat `bg_*` keys. Installed packs live under `extensions/` in this directory, per-extension data lives under `extension-data/<id>/`, Tasks workspace boards live in `tasks.json`, and Whiteboard libraries live under `whiteboards/` (`library.json` for the workspace index, `boards/<boardId>.json` for each board, and `assets/<boardId>/` for pasted or dropped images). When MCP is enabled, `mcp-endpoint.json` holds the loopback port and session token for local agent connections and is removed when MCP stops or Monoloth exits. Browser cookies, site storage, cache, and service workers live in the platform webview profile rather than `config.json`; clear them from Settings → MCP.

## Key Configuration Options

| Parameter | Default | Description |
| --------- | ------- | ----------- |
| `theme.skin` | `solid` | `solid`, `transparent`, `acrylic`, `glass` (Liquid Glass), `frosted` (Frosted Glass), or `aero` |
| `theme.color` | `graphite` | Built-in set id: `graphite`, `clay` (Claude), `cupertino` (Apple), `dragon`, `nightfall`, `fjord`, `kiln`, `harbor`, `espresso` (OLED), or a custom set id |
| `theme.motion` | `fluid` | `fluid` (spring-based animations) or `legacy` |
| `theme.extension` | `null` | Active extension theme id, or `null` for a built-in skin |
| `terminal.shell` | platform default | Shell for new terminal tabs: `cmd` or PowerShell on Windows; the login shell on macOS and Linux |
| `terminal.scrollback` | `5000` | Lines kept per terminal |
| `terminal.fontSize` | `12` | Font size for new terminals |
| `terminal.webgl` | `true` | Use WebGL rendering for new terminal tabs |
| `agent.default` | `opencode` | Agent launched by a new agent tab when you skip the picker |
| `agent.pickOnNewTab` | `true` | Show the agent picker in the New Tab menu; off launches the default directly |
| `agent.webgl` | `true` | Use WebGL rendering for new agent tabs |
| `fonts` | defaults, no custom fonts | App, agent, and terminal font selections plus imported custom font files |
| `app_icon` | `{ selected: "default", custom: null }` | Chosen app icon preset or custom image path |
| `pinned_workspaces` | `[]` | Workspace roots pinned to the top of the workspace menu |
| `sidebar.fileIcons` | `color` | `mono`, `color`, or `off` |
| `sidebar.iconSaturation` | `40` | Saturation for colored file icons (0 to 100) |
| `sidebar.externalDrop` | `copy` | External drag/drop mode: `copy` or `move` |
| `workspace.saveState` | `true` | Restore tabs, splits, and surfaces on launch |
| `mcp.enabled` | `false` | Enable the local MCP server for agent tools |
| `mcp.allowTerminalWrite` | `false` | Allow MCP tools to send input to plain terminal tabs |
| `mcp.allowBrowserControl` | `false` | Allow MCP tools to navigate, click, type, press keys, run scripts in Browser tabs, and clear Browser data |
| `mcp.allowTasksWrite` | `false` | Allow MCP tools to add, update, and delete tasks and notes |
| `mcp.allowWhiteboardWrite` | `false` | Allow MCP tools to open, create, rename, and delete whiteboards and add, update, or delete elements |
| `mcp.allowGitDiffOpen` | `false` | Allow MCP tools to open and close diff tabs for workspace files |
| `mcp.allowAgentTabs` | `false` | Allow MCP tools to open and close agent tabs |
| `mcp.allowFileTabs` | `false` | Allow MCP tools to open and close file tabs |
| `mcp.allowExtensionTabs` | `false` | Allow MCP tools to open and close extension tabs |
| `bg_type` | `none` | `none`, `desktop`, `image`, `color`, or `gradient` |

## Settings Tabs

- **Appearance**: skins, nine built-in colour sets plus custom sets, background type, custom gradients, Animation (Fluid/Legacy), App font. Selected animation and skin settings always apply and are not overridden by OS reduced-motion, reduced-transparency, or high-contrast preferences
- **Sidebar**: file icon style (Mono/Color/Off, default Color at 40% saturation), saturation, folder icons, external drop mode (Copy/Move), scrollbar visibility for the sidebar and file tabs
- **Workspace**: save workspace state, cached-workspace limit, keep-loaded mode, custom command buttons
- **Terminal**: shell, scrollback, font size, scrollbar visibility, Terminal font, WebGL rendering
- **Agent**: default agent cards, custom agents, secondary commands, picker behavior, WebGL rendering, Agent font
- **Extensions**: theme and surface packs, approved local connections, managed launcher executables, and running managed services
- **MCP**: enable the local MCP server, see its running status, toggle Terminal input, Browser control, Task editing, Whiteboard editing, Git diff viewing, Agent tabs, File tabs, and Extension tabs permissions, clear Browser data, and copy stdio config snippets for Claude Code, Codex, and OpenCode
- **Shortcuts**: filterable rebindable shortcut list
- **Dialogs**: re-enable confirmation prompts suppressed with "Don't ask again", including extension, managed launch, Tasks deletion, Whiteboard deletion, and Browser data prompts
- **History**: tracking toggle, retention, ranges, and the usage chart
- **About**: version, Changelog button, update check, app icon picker, GitHub link

For installation, features, and the MCP overview, see [README.md](README.md).
