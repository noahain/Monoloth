import { copyText } from './clipboard';
import { showContextMenu, type ContextMenuItem } from './context-menu';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { workspace } from './workspace';

function row(line: string): HTMLElement {
  const element = document.createElement('div');
  element.className = 'code__line';

  const source = document.createElement('span');
  source.className = 'code__src';
  source.textContent = line;
  element.appendChild(source);

  if (line.startsWith('@@')) element.classList.add('code__line--hunk');
  else if (line.startsWith('+')) element.classList.add('code__line--add');
  else if (line.startsWith('-')) element.classList.add('code__line--del');
  return element;
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = document.createElement('div');
  root.className = 'surface';
  root.dataset.surface = 'diff';

  const bar = document.createElement('div');
  bar.className = 'diff__bar';
  const path = document.createElement('span');
  path.className = 'diff__path';
  path.textContent = tab.path ?? '';
  bar.appendChild(path);
  root.appendChild(bar);

  const code = document.createElement('div');
  code.className = 'code diff-code';
  root.appendChild(code);
  host.appendChild(root);

  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const groups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group ?? '';
    const filePath = tab.path ?? '';
    const items: ContextMenuItem[][] = [];

    if (filePath) {
      items.push([{
        label: 'Open file',
        icon: 'i-file',
        run: () => {
          const currentGroups = workspace.activeGroups();
          const existing = currentGroups?.tabs().find((entry) => entry.type === 'file' && entry.path === filePath);
          if (existing) {
            currentGroups?.focusTab(existing.id);
            return;
          }
          currentGroups?.openTab(null, {
            type: 'file',
            path: filePath,
            root: tab.root ?? '',
            pinned: true
          });
        }
      }]);
    }

    const actions: ContextMenuItem[] = [];
    if (groupId) {
      actions.push({
        label: 'Close tab',
        icon: 'i-x',
        danger: true,
        run: () => { void groups?.closeTab(groupId, tab.id); }
      });
      actions.push({
        label: 'Split right',
        icon: 'i-split',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'row'); }
      });
      actions.push({
        label: 'Split down',
        icon: 'i-split-down',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'column'); }
      });
    }
    if (actions.length > 0) items.push(actions);

    if (filePath) {
      items.push([
        {
          label: 'Copy path',
          icon: 'i-copy',
          run: () => { void copyText(filePath); }
        },
        {
          label: 'Reveal in Explorer',
          icon: 'i-external',
          run: () => { void window.monolithApi.open_in_explorer(filePath); }
        }
      ]);
    }

    showContextMenu(event, items, { footer: filePath });
  });

  void window.monolithApi.run_git(tab.root ?? '', ['diff', '--', tab.path ?? ''])
    .then((result) => {
      if (result.code !== 0) {
        code.textContent = result.stderr || 'git failed';
        return;
      }
      for (const line of (result.stdout || '').split('\n')) {
        code.appendChild(row(line));
      }
    })
    .catch((error: unknown) => {
      code.textContent = String(error);
    });

  return {
    node: root,
    focus(): void {},
    fit(): void {},
    dispose(): void {
      root.remove();
    },
    isDirty(): boolean {
      return false;
    }
  };
}

export function installDiff(): void {
  surfaces.register('diff', {
    icon: 'i-git',
    title: (tab) => tab.path?.split(/[\\/]/).pop() ?? 'Diff',
    create,
    canClose: () => Promise.resolve(true),
    serialize: () => null
  });
}
