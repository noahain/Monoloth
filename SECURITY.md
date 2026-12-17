# Security Policy

## Supported versions

Monoloth ships fixes in the latest release. Update to the most recent version
before reporting a vulnerability.

| Version | Supported |
| --- | --- |
| 3.1.x | Yes |
| < 3.1 | No |

## Reporting a vulnerability

Please report security issues privately, not in public issues.

Open a private advisory through GitHub's
["Report a vulnerability"](https://github.com/noahain/Monoloth/security/advisories/new)
button on the Security tab.

Include what you found, how to reproduce it, and the impact. Expect an
acknowledgment within a few days.

## What Monoloth accesses

Monoloth is a desktop shell for CLI coding agents, so it touches your system
in ways worth stating plainly:

- **Terminals and processes.** It spawns PTY sessions for terminal and agent
  tabs and runs the agent commands you configure (`opencode` by default), plus
  secondary before/parallel commands and background workspace commands. These
  run with your user permissions.
- **The project directory.** It reads the directory you pick: listing, creating,
  renaming, deleting, copying, and moving files; generating previews (including
  sandboxed HTML previews); and analyzing image brightness for theming. Git
  operations run in the workspace root. External files dropped onto the sidebar
  are copied or moved in when you choose to.
- **Clipboard.** Copy, cut, and paste actions read from and write to the system
  clipboard.
- **Custom fonts and app icons.** Font files (TTF, OTF, WOFF, WOFF2) and app
  icon images (PNG, JPG, WebP, BMP) you choose in Settings are copied into the
  Monoloth config directory and loaded locally. The icon is resized in memory
  and applied to the window and taskbar.
- **Local config and history.** Settings, profiles, session history (start/end
  times, command, directory), recent directories, shortcut bindings, pinned
  workspaces, fonts, app icon selection, dialog preferences, What's New version,
  and tab state are stored under `%APPDATA%/Monoloth/` (or the platform config
  directory). No project files or history are uploaded.

## Auto-update

Monoloth checks for updates through the Tauri updater and notifies you when one
is available. Update artifacts are signed with a
[minisign](https://jedisct1.github.io/minisign/) key, and the app verifies that
signature before installing, so a tampered update is rejected. The update
manifest is served from the project's GitHub Releases.

## Code signing

Release installers are not yet signed with an OS code-signing certificate. Until
they are, Windows SmartScreen and macOS Gatekeeper may warn on first launch.
This section will be updated when signing is in place.
