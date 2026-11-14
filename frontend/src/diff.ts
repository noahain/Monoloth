import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';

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
