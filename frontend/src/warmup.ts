import { createMenuFusion, startMenuMorph, type MenuFusion } from './context-menu';
import { enhanceLiquidGlass } from './liquid-glass';
import { motionMode, reducedMotion } from './motion';
import { cleanupDialogFusion, closeDialogFusion, openDialogFusion } from './overlay-fusion';
import { prewarmSettings } from './settings';

const FONT_WAIT_MS = 2500;
const IDLE_TIMEOUT_MS = 1200;
const DIALOG_RETRY_MS = 400;
const SETTLE_TIMEOUT_MS = 900;
const CLOSE_TIMEOUT_MS = 650;
export const WARMUP_RETRY_LIMIT = 12;

export interface WarmupEnvironment {
  eligible(): boolean;
  waitForFonts(): Promise<void>;
  whenIdle(task: () => void): void;
  dialogOpen(): boolean;
  hidden(): boolean;
  onVisible(task: () => void): () => void;
  retryLater(task: () => void): void;
  run(): Promise<void>;
}

export interface WarmupScheduler {
  start(): Promise<void>;
}

export function canWarmAnimations(mode: string, reduced: boolean): boolean {
  return mode === 'fluid' && !reduced;
}

export function createWarmupScheduler(env: WarmupEnvironment): WarmupScheduler {
  let started = false;
  let finished = false;
  let retries = 0;
  let stopWaiting: (() => void) | null = null;
  let resolveReady: (() => void) | null = null;
  const ready = new Promise<void>((resolve) => { resolveReady = resolve; });

  const finish = (): void => {
    if (finished) return;
    finished = true;
    stopWaiting?.();
    stopWaiting = null;
  };

  const complete = (): void => {
    finish();
    resolveReady?.();
    resolveReady = null;
  };

  const attempt = (): void => {
    if (finished) return;
    if (!env.eligible()) {
      complete();
      return;
    }
    if (env.hidden()) {
      if (!stopWaiting) {
        stopWaiting = env.onVisible(() => {
          stopWaiting = null;
          attempt();
        });
      }
      return;
    }
    if (env.dialogOpen()) {
      if (retries >= WARMUP_RETRY_LIMIT) {
        complete();
        return;
      }
      retries += 1;
      env.retryLater(attempt);
      return;
    }
    finish();
    void env.run().catch(() => {}).then(() => {
      resolveReady?.();
      resolveReady = null;
    });
  };

  return {
    start(): Promise<void> {
      if (started) return ready;
      started = true;
      if (!env.eligible()) {
        complete();
        return ready;
      }
      void env.waitForFonts().catch(() => {}).then(() => {
        if (finished) return;
        env.whenIdle(attempt);
      });
      return ready;
    }
  };
}

function makeElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createWarmupHost(): HTMLElement {
  const host = makeElement('div', '');
  host.dataset.animationWarmup = '';
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  host.style.cssText =
    'position:fixed;left:0;top:0;width:100vw;height:100vh;visibility:hidden;'
    + 'pointer-events:none;z-index:-1;overflow:hidden;contain:strict;';
  document.body.appendChild(host);
  return host;
}

function buildMenuProbe(groups: string[][]): HTMLElement {
  const menu = makeElement('div', 'ws-menu');
  for (const labels of groups) {
    const group = makeElement('div', 'ws-menu__group');
    for (const label of labels) {
      const button = makeElement('button', 'ws-menu__item', '');
      button.type = 'button';
      const icon = makeElement('span', 'ws-menu__icon');
      const name = makeElement('span', 'ws-menu__label', label);
      button.append(icon, name);
      group.appendChild(button);
    }
    menu.appendChild(group);
  }
  return menu;
}

function buildFontMenuProbe(): { menu: HTMLElement; content: HTMLElement } {
  const menu = makeElement('div', 'ws-menu font-menu');
  const content = makeElement('div', 'ws-menu__content');
  const search = makeElement('div', 'font-menu__search');
  const input = makeElement('input', '');
  input.type = 'text';
  input.placeholder = 'Search fonts…';
  input.tabIndex = -1;
  search.appendChild(input);
  const list = makeElement('div', 'font-menu__list');
  const group = makeElement('div', 'ws-menu__group');
  group.appendChild(makeElement('div', 'font-menu__group-label', 'Built-in'));
  for (const label of ['Default', 'Bricolage Grotesk', 'Junicode', 'JetBrains Mono']) {
    const row = makeElement('div', 'ws-menu__row font-menu__row');
    const button = makeElement('button', 'ws-menu__item ws-menu__item--main font-menu__item', '');
    button.type = 'button';
    button.append(
      makeElement('span', 'font-menu__sample', 'Aa'),
      makeElement('span', 'ws-menu__label', label)
    );
    row.appendChild(button);
    group.appendChild(row);
  }
  list.appendChild(group);
  content.append(search, list);
  menu.appendChild(content);
  return { menu, content };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { window.setTimeout(resolve, ms); });
}

function cloneDialogProbe(source: HTMLDialogElement, host: HTMLElement): HTMLDialogElement {
  const clone = source.cloneNode(true) as HTMLDialogElement;
  clone.removeAttribute('id');
  clone.removeAttribute('style');
  clone.removeAttribute('open');
  clone.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
  clone.classList.remove('is-fusing', 'is-fusing-closing');
  clone.setAttribute('open', '');
  clone.setAttribute('aria-hidden', 'true');
  host.appendChild(clone);
  return clone;
}

export async function runAnimationWarmup(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) return;
  if (!canWarmAnimations(motionMode(), reducedMotion())) return;

  await prewarmSettings().catch(() => {});

  const host = createWarmupHost();
  const glassCleanups: Array<() => void> = [];
  const dialogAnchor = makeElement('button', 'icon-btn', '');
  dialogAnchor.type = 'button';
  dialogAnchor.style.cssText =
    'position:fixed;left:48px;top:24px;width:32px;height:32px;border-radius:var(--radius-pill);';
  host.appendChild(dialogAnchor);

  const dialogProbes: HTMLDialogElement[] = [];
  const settingsSource = document.getElementById('settings-dialog');
  if (settingsSource instanceof HTMLDialogElement) {
    dialogProbes.push(cloneDialogProbe(settingsSource, host));
  }
  const whatsNewSource = document.getElementById('whats-new-dialog');
  if (whatsNewSource instanceof HTMLDialogElement
    && whatsNewSource.querySelector('#whats-new-list .whats-new__item')) {
    dialogProbes.push(cloneDialogProbe(whatsNewSource, host));
  }

  const trigger = makeElement('button', 'icon-btn', '');
  trigger.type = 'button';
  trigger.style.cssText = 'position:fixed;left:96px;top:36px;width:32px;height:32px;';
  host.appendChild(trigger);
  const triggerRect = trigger.getBoundingClientRect();

  const fusionProbe = buildFontMenuProbe();
  fusionProbe.menu.style.position = 'fixed';
  fusionProbe.menu.style.left = `${triggerRect.left}px`;
  fusionProbe.menu.style.top = `${triggerRect.top}px`;
  host.appendChild(fusionProbe.menu);
  const menuRect = fusionProbe.menu.getBoundingClientRect();

  const morphMenu = buildMenuProbe([
    ['Warm up', 'Open folder', 'Copy path', 'Refresh'],
    ['New file', 'New folder']
  ]);
  morphMenu.style.position = 'fixed';
  morphMenu.style.left = '300px';
  morphMenu.style.top = '150px';
  host.appendChild(morphMenu);
  const morphRect = morphMenu.getBoundingClientRect();

  let morphAnimations: Animation[] = [];
  let fusion: MenuFusion | null = null;
  const currentFusion = (): MenuFusion | null => fusion;
  let finished = false;

  try {
    for (const probe of dialogProbes) glassCleanups.push(enhanceLiquidGlass(probe));
    const dialogsOpened = Promise.all(dialogProbes.map((probe) => new Promise<void>((resolve) => {
      if (!openDialogFusion(probe, dialogAnchor, resolve)) resolve();
    })));

    const fusionSettled = new Promise<void>((resolve) => {
      fusion = createMenuFusion({
        menu: fusionProbe.menu,
        content: fusionProbe.content,
        trigger,
        anchor: triggerRect,
        menuLeft: menuRect.left,
        menuTop: menuRect.top,
        onSettle: () => {
          if (finished) return;
          glassCleanups.push(enhanceLiquidGlass(fusionProbe.menu));
          resolve();
        }
      });
    });

    morphAnimations = startMenuMorph(morphMenu, morphRect.left, morphRect.top, {
      left: 260,
      top: 94,
      width: 160,
      height: 34
    }) ?? [];
    glassCleanups.push(enhanceLiquidGlass(morphMenu));

    await Promise.race([
      Promise.all([dialogsOpened, fusionSettled]),
      delay(SETTLE_TIMEOUT_MS)
    ]);

    await Promise.race([
      Promise.all([
        Promise.all(dialogProbes.map((probe) => new Promise<void>((resolve) => {
          if (!closeDialogFusion(probe, resolve)) resolve();
        }))),
        new Promise<void>((resolve) => {
          const activeFusion = currentFusion();
          if (activeFusion) activeFusion.close(resolve);
          else resolve();
        })
      ]),
      delay(CLOSE_TIMEOUT_MS)
    ]);
  } finally {
    finished = true;
    for (const animation of morphAnimations) animation.cancel();
    for (const probe of dialogProbes) cleanupDialogFusion(probe);
    currentFusion()?.cleanup();
    for (const cleanup of glassCleanups) cleanup();
    host.remove();
  }
}

function waitForFonts(timeoutMs: number): Promise<void> {
  const fonts = document.fonts;
  if (!fonts?.ready) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    fonts.ready.then(finish, finish);
  });
}

function whenIdle(task: () => void): void {
  const hasIdle = typeof window.requestIdleCallback === 'function';
  let ran = false;
  let fallback = 0;
  const run = (): void => {
    if (ran) return;
    ran = true;
    window.clearTimeout(fallback);
    task();
  };
  fallback = window.setTimeout(run, hasIdle ? IDLE_TIMEOUT_MS : 160);
  if (hasIdle) window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
}

function defaultEnvironment(): WarmupEnvironment {
  return {
    eligible: () => canWarmAnimations(motionMode(), reducedMotion()),
    waitForFonts: () => waitForFonts(FONT_WAIT_MS),
    whenIdle,
    dialogOpen: () => document.querySelector('dialog[open]') !== null,
    hidden: () => document.visibilityState === 'hidden',
    onVisible: (task) => {
      const listener = (): void => {
        if (document.visibilityState === 'visible') task();
      };
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
    retryLater: (task) => { window.setTimeout(task, DIALOG_RETRY_MS); },
    run: runAnimationWarmup
  };
}

let warmupPromise: Promise<void> | null = null;

export function scheduleAnimationWarmup(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve();
  if (!warmupPromise) {
    warmupPromise = createWarmupScheduler(defaultEnvironment()).start();
  }
  return warmupPromise;
}
