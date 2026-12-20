import { svgIcon } from './icons';
import { closeDialogFusion, openDialogFusion } from './overlay-fusion';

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
  '3.3.0': [
    {
      icon: 'i-tasks',
      title: 'Tasks, built into your workspace',
      body: 'Open a Tasks tab from the New Tab menu to keep named to-do lists and notes beside your project. Everything stays in one shared board per workspace.'
    },
    {
      icon: 'i-globe',
      title: 'Browser previews in a tab',
      body: 'Open local or remote pages in a Browser tab with Back, Forward, Reload, an address bar, Open external, and S, M, L, or Full width presets.'
    },
    {
      icon: 'i-command',
      title: 'Connect your agent with MCP',
      body: 'Settings to MCP turns on a local server for your agents. Copy a ready-made config snippet for Claude Code, Codex, or OpenCode and choose which tools can change things.'
    },
    {
      icon: 'i-terminal',
      title: 'Terminal and Browser tools',
      body: 'Agents can read terminal output, send commands, inspect pages, and drive navigation, clicking, typing, and scripts when you enable those permissions.'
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
  const version = activeVersion;
  const finish = (): void => {
    target.close();
    if (version && window.monolithApi) {
      void window.monolithApi.set_config_strict('whats_new_seen_version', version).catch(() => {});
    }
    document.getElementById('btn-settings')?.focus();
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
  });
  return existing;
}

export async function prepareWhatsNew(): Promise<boolean> {
  if (!window.monolithApi) return false;
  let rawVersion: unknown = null;
  try {
    rawVersion = await window.monolithApi.get_current_version();
  } catch {
    return false;
  }
  const version = typeof rawVersion === 'string' ? rawVersion.trim() : '';
  const release = releaseForVersion(version);
  if (!release) return false;

  let seen: unknown = null;
  try {
    seen = await window.monolithApi.get_config('whats_new_seen_version');
  } catch {
    return false;
  }
  if (!shouldShowWhatsNew(version, seen)) return false;

  const target = initDialog();
  if (!target || target.open) return false;
  renderRelease(target, release);
  activeVersion = version;
  closing = false;
  return true;
}

export function showPreparedWhatsNew(): void {
  const target = dialog;
  if (!target || target.open || closing) return;
  if (!releaseForVersion(activeVersion)) return;
  target.showModal();
  openDialogFusion(target, document.getElementById('btn-settings'));
}

export function isWhatsNewOpen(): boolean {
  return Boolean(dialog?.open);
}
