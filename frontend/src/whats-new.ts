import { svgIcon } from './icons';
import { closeDialogFusion, openDialogFusion } from './overlay-fusion';
import { acquireOverlay, overlayViewportRect } from './overlay-lock';

export interface WhatsNewItem {
  icon: string;
  title: string;
  body: string;
}

export interface WhatsNewRelease {
  version: string;
  items: WhatsNewItem[];
}

const RELEASES: Record<string, WhatsNewItem[]> = {
  '3.5.0': [
    {
      icon: 'i-plug',
      title: 'Surfaces open up',
      body: 'Surface extensions can now open live WebSocket connections through Monoloth with the new opt-in local-websocket permission, including OpenCode\'s PTY terminal.'
    },
    {
      icon: 'i-files',
      title: 'Room for bigger files',
      body: 'Surfaces can send and receive 32 MiB payloads and 32 MiB SSE events, read binary files with base64 responses, and set request timeouts up to 10 minutes.'
    },
    {
      icon: 'i-terminal',
      title: 'Managed services you can trust',
      body: 'Windows .cmd and .bat shims now launch reliably and stop without stray processes. Surfaces can stop their own service and launch bundled helpers with the {extensionDir} placeholder.'
    },
    {
      icon: 'i-globe',
      title: 'Links and copy buttons that work',
      body: 'With the new open-external and clipboard permissions, surfaces can open http, https, and mailto links in your browser and copy text to the clipboard.'
    }
  ],
  '3.4.0': [
    {
      icon: 'i-whiteboard',
      title: 'Whiteboard, built in',
      body: 'Open a Whiteboard from the New Tab menu for an Excalidraw-inspired canvas with hand-drawn shapes, arrows, freehand pen, text, sticky notes, frames, images, and PNG or SVG export. Boards autosave, follow your theme, and restore with your workspace.'
    },
    {
      icon: 'i-plug',
      title: 'Whiteboards for your agents',
      body: 'Agents can list and read workspace whiteboards and render visual snapshots with images, annotations, and text. With Whiteboard editing enabled they can create or edit boards and elements, place images, and watch open boards update live.'
    },
    {
      icon: 'i-git',
      title: 'Diffs and tabs for agents',
      body: 'With MCP enabled, agents can open a workspace file\'s git diff and list, open, or close tabs across built-in surfaces. Each surface uses its own Settings → MCP permission, including new Agent tabs, File tabs, and Extension tabs toggles.'
    },
    {
      icon: 'i-check',
      title: 'Fixes that stick',
      body: 'Choice dialogs now fit and wrap their buttons, Export and other menu buttons stay visible after closing, and your selected Fluid animations and skins always apply even when Windows effects are off.'
    }
  ],
  '3.3.0': [
    {
      icon: 'i-tasks',
      title: 'Tasks, built into your workspace',
      body: 'Open a Tasks tab from the New Tab menu to keep named todo lists and notes beside your project. Everything stays in one shared board per workspace, and deleting a todo list, task, or note asks first.'
    },
    {
      icon: 'i-globe',
      title: 'Browser previews in a tab',
      body: 'Open local or remote pages in a Browser tab with Back, Forward, Reload, an address bar, Open external, and S, M, L, or Full width presets. Clear cookies and site data from Settings → MCP when you need a fresh session.'
    },
    {
      icon: 'i-plug',
      title: 'Connect your agent with MCP',
      body: 'Settings → MCP turns on a local server for your agents. Copy a ready-made config snippet for Claude Code, Codex, or OpenCode and choose which tools can change things.'
    },
    {
      icon: 'i-terminal',
      title: 'Terminal and Browser tools',
      body: 'Agents can read terminal output, send commands, inspect pages, and drive navigation, clicking, typing, scripts, and Browser data clearing when you enable those permissions.'
    }
  ],
  '3.2.0': [
    {
      icon: 'i-extensions',
      title: 'Extensions, built in',
      body: 'Settings → Extensions now installs theme and surface packs from a local .zip file or folder. Enable, update, remove, or open the folder from one place, with clear labels for what each surface can access.'
    },
    {
      icon: 'i-panel',
      title: 'Themes beside your skins',
      body: 'Theme packs add new looks beside the built-in skins in Appearance. Pick one like any other skin.'
    },
    {
      icon: 'i-split',
      title: 'Surfaces as new tabs',
      body: 'Surface packs add new tab types to the New Tab menu. They keep their own icon, restore with your layout, match your active theme, and save their own data.'
    },
    {
      icon: 'i-globe',
      title: 'Connect local tools',
      body: 'With your approval, surfaces can connect to local tools and services. Monoloth handles the address and keeps passwords and tokens out of the pack.'
    },
    {
      icon: 'i-terminal',
      title: 'Launch managed services',
      body: 'Some surfaces can ask Monoloth to start a local service such as OpenCode. Confirm the launch, choose the executable in Settings → Extensions, and stop it whenever you like.'
    }
  ],
  '3.1.1': [
    {
      icon: 'i-eye',
      title: 'Tooltips that take their place',
      body: 'Tooltips now grow out of whatever you hover, take its place, and morph back when you leave. They also stay above Settings and show up in more places.'
    },
    {
      icon: 'i-files',
      title: 'Colored file icons by default',
      body: 'File icons now start in color at 40% saturation. You can change the style or saturation any time in Settings → Sidebar.'
    },
    {
      icon: 'i-terminal',
      title: 'Terminal tabs, more control',
      body: 'Terminal and Agent tabs now have separate WebGL rendering switches, both on by default. Ctrl+C copies selected text while still interrupting when nothing is selected.'
    },
    {
      icon: 'i-file-image',
      title: 'App icon picker fix',
      body: 'Choosing an icon now updates the app window, Alt+Tab, and taskbar previews. On Windows 11, the taskbar button still uses the shortcut icon, so edit or repin the shortcut to change it there. Look for the ? hint in Settings → About.'
    },
    {
      icon: 'i-split',
      title: 'Smoother view switching',
      body: 'Switching views now animates once as the changes load, with the same row reveal in Files and Git following your selected Animation setting.'
    }
  ],
  '3.1.0': [
    {
      icon: 'i-panel',
      title: 'A cleaner look all around',
      body: 'Rounder tabs and menus, pill-shaped buttons, and switches that use your accent color make the app feel more consistent.'
    },
    {
      icon: 'i-eye',
      title: 'Liquid Glass',
      body: 'A new clear glass skin with real edge refraction lets your desktop show through, with Frosted Glass as a heavier blur option.'
    },
    {
      icon: 'i-command',
      title: 'Menus and dialogs that move with you',
      body: 'Menus now grow out of the button you clicked, tabs and selectors glide into place, and dialogs open and close smoothly.'
    },
    {
      icon: 'i-text-select',
      title: 'Fonts, your way',
      body: 'Pick fonts for the app, terminal, and agent tabs from the dropdown, or add your own custom font files.'
    },
    {
      icon: 'i-check',
      title: 'Fewer repeated prompts',
      body: 'Turn off any confirmation from Settings → Dialogs, or tick "Don\'t ask again" the next time a dialog appears.'
    },
    {
      icon: 'i-split',
      title: 'Better tabs and sidebar tools',
      body: 'The Agent picker and WebGL rendering are on by default for new tabs, menus have clearer icons, and the sidebar supports cut, copy, and paste.'
    },
    {
      icon: 'i-panel',
      title: 'Workspace button that stays put',
      body: 'Collapsing the sidebar no longer hides the workspace button. It moves into the top bar next to the toggle, so you can still switch workspaces.'
    },
    {
      icon: 'i-star-fill',
      title: 'Pin the workspaces you use most',
      body: 'Right-click a workspace to pin it to the top of the menu. Pinned folders stay in their own section and keep their place across restarts.'
    },
    {
      icon: 'i-file-image',
      title: 'Pick your own app icon',
      body: 'Settings → About now lets you switch the app icon, choose from the included presets, or add a custom image.'
    }
  ]
};

let dialog: HTMLDialogElement | null = null;
let activeVersion = '';
let closing = false;
let lastTrigger: HTMLElement | null = null;
let overlayRelease: (() => void) | null = null;

export function releaseForVersion(version: string): WhatsNewRelease | null {
  const key = version.trim();
  const items = RELEASES[key];
  if (!items || items.length === 0) return null;
  return { version: key, items: items.map((item) => ({ ...item })) };
}

export function shouldShowWhatsNew(currentVersion: string, seenVersion: unknown): boolean {
  const version = currentVersion.trim();
  if (!version || !releaseForVersion(version)) return false;
  const seen = typeof seenVersion === 'string' ? seenVersion.trim() : '';
  return seen !== version;
}

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`what's new dialog is missing ${selector}`);
  return element;
}

function renderRelease(target: HTMLDialogElement, release: WhatsNewRelease): void {
  requireElement<HTMLElement>(target, '#whats-new-version').textContent = `v${release.version}`;
  const list = requireElement<HTMLElement>(target, '#whats-new-list');
  list.textContent = '';
  for (const item of release.items) {
    const row = document.createElement('div');
    row.className = 'whats-new__item';
    const icon = document.createElement('span');
    icon.className = 'whats-new__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(svgIcon(item.icon, 'i'));
    const text = document.createElement('div');
    text.className = 'whats-new__text';
    const title = document.createElement('div');
    title.className = 'whats-new__title';
    title.textContent = item.title;
    const body = document.createElement('div');
    body.className = 'whats-new__desc';
    body.textContent = item.body;
    text.append(title, body);
    row.append(icon, text);
    list.appendChild(row);
  }
}

function closeWhatsNew(): void {
  if (!dialog?.open || closing) return;
  closing = true;
  const target = dialog;
  const finish = (): void => {
    target.close();
    const focusTarget = lastTrigger?.isConnected ? lastTrigger : document.getElementById('btn-settings');
    focusTarget?.focus();
  };
  if (closeDialogFusion(target, finish)) return;
  closing = false;
  finish();
}

function initDialog(): HTMLDialogElement | null {
  if (dialog) return dialog;
  const existing = document.getElementById('whats-new-dialog');
  if (!(existing instanceof HTMLDialogElement)) return null;
  dialog = existing;
  existing.querySelectorAll<HTMLElement>('[data-close-whats-new]').forEach((button) => {
    button.addEventListener('click', () => { closeWhatsNew(); });
  });
  existing.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeWhatsNew();
  });
  let downOnBackdrop = false;
  existing.addEventListener('pointerdown', (event) => {
    downOnBackdrop = event.target === existing;
  });
  existing.addEventListener('click', (event) => {
    if (downOnBackdrop && event.target === existing) closeWhatsNew();
  });
  existing.addEventListener('close', () => {
    closing = false;
    overlayRelease?.();
    overlayRelease = null;
  });
  return existing;
}

async function loadRelease(): Promise<WhatsNewRelease | null> {
  if (!window.monolithApi) return null;
  const raw = await window.monolithApi.get_current_version().catch(() => null);
  const version = typeof raw === 'string' ? raw.trim() : '';
  return releaseForVersion(version);
}

function stageRelease(target: HTMLDialogElement, release: WhatsNewRelease): void {
  renderRelease(target, release);
  activeVersion = release.version;
  closing = false;
}

export async function prepareWhatsNew(): Promise<boolean> {
  if (!window.monolithApi) return false;
  const release = await loadRelease();
  if (!release) return false;

  let seen: unknown = null;
  try {
    seen = await window.monolithApi.get_config('whats_new_seen_version');
  } catch {
    return false;
  }
  if (!shouldShowWhatsNew(release.version, seen)) return false;

  const target = initDialog();
  if (!target || target.open) return false;
  stageRelease(target, release);
  return true;
}

function presentWhatsNew(target: HTMLDialogElement, trigger: HTMLElement | null, version: string): void {
  lastTrigger = trigger;
  target.showModal();
  overlayRelease = acquireOverlay(() => target.open ? overlayViewportRect() : null);
  openDialogFusion(target, trigger);
  if (version && window.monolithApi) {
    void window.monolithApi.set_config_strict('whats_new_seen_version', version).catch(() => {});
  }
}

export function showPreparedWhatsNew(): void {
  const target = dialog;
  if (!target || target.open || closing) return;
  if (!releaseForVersion(activeVersion)) return;
  presentWhatsNew(target, document.getElementById('btn-settings'), activeVersion);
}

export async function openWhatsNew(): Promise<void> {
  const release = await loadRelease();
  if (!release) return;
  const target = initDialog();
  if (!target || target.open) return;
  stageRelease(target, release);
  presentWhatsNew(target, document.getElementById('open-changelog-btn'), release.version);
}

export function isWhatsNewOpen(): boolean {
  return Boolean(dialog?.open);
}
