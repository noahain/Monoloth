import { BROWSER_WIDTH_PRESETS, browserWidthPreset, hostForUrl, isHttpUrl, normalizeBrowserInput } from './browser-url';
import { copyText } from './clipboard';
import { showMenuAt, type ContextMenuItem } from './context-menu';
import { EVENTS } from './events';
import { svgIcon } from './icons';
import { overlayCoversRect, overlayFullyCoversRect } from './overlay-lock';
import { syncSegIndicator } from './seg';
import { surfaces, type BrowserWidthPreset, type SurfaceInstance, type SurfaceTab } from './surfaces';
import type { BrowserMenuEvent, BrowserStateEvent } from './tauri-bridge';
import { show as showToast } from './toast';
import { workspace } from './workspace';

const SNAPSHOT_FRESH_MS = 1200;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

let browserInstanceSeq = 0;

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = make('div', 'surface browser-surface');
  root.dataset.surface = 'browser';
  host.appendChild(root);

  const tabId = tab.id;
  const browserId = `${tabId}-${++browserInstanceSeq}`;
  tab.sessionId = browserId;
  const workspaceRoot = tab.root ?? '';
  const preset = browserWidthPreset(tab.widthPreset);
  tab.widthPreset = preset;

  let currentUrl = isHttpUrl(tab.url ?? '') ? tab.url ?? '' : '';
  let pendingNavigation: string | null = null;
  let loading = false;
  let canGoBack = false;
  let canGoForward = false;
  let created = false;
  let creating = false;
  let creationFailed = false;
  let disposed = false;
  let syncFrame = 0;
  let lastSentKey = '';
  let lastGoodBounds: BrowserBounds | null = null;
  let pendingBounds: BrowserBounds | null = null;
  let boundsBusy = false;
  let webviewVisible = false;
  let snapshotActive = false;
  let snapshotPending = false;
  let snapshotBlocked = false;
  let snapshotToken = 0;
  let prefetchedData: string | null = null;
  let prefetchedAt = 0;
  let prefetchPromise: Promise<string | null> | null = null;
  let prefetchToken = 0;
  let syncUrlTimer = 0;
  let syncingUrl = false;
  let widthsReady = false;
  const watchedAnimations = new WeakSet<Animation>();
  const motionSyncTimers = new Set<number>();

  const bar = make('div', 'browser__bar');
  const backButton = make('button', 'icon-btn browser__back');
  backButton.type = 'button';
  backButton.setAttribute('aria-label', 'Back');
  backButton.setAttribute('data-tip', 'Back');
  backButton.appendChild(svgIcon('i-arrow-left', 'i'));
  const forwardButton = make('button', 'icon-btn browser__forward');
  forwardButton.type = 'button';
  forwardButton.setAttribute('aria-label', 'Forward');
  forwardButton.setAttribute('data-tip', 'Forward');
  forwardButton.appendChild(svgIcon('i-arrow-right', 'i'));
  const reloadButton = make('button', 'icon-btn browser__reload');
  reloadButton.type = 'button';
  reloadButton.setAttribute('aria-label', 'Reload');
  reloadButton.setAttribute('data-tip', 'Reload');
  reloadButton.appendChild(svgIcon('i-refresh', 'i'));
  const address = make('div', 'browser__addr');
  address.appendChild(svgIcon('i-globe', 'i i--sm'));
  const urlInput = make('input', 'browser__url');
  urlInput.placeholder = 'Enter a URL';
  urlInput.spellcheck = false;
  urlInput.setAttribute('aria-label', 'Address');
  address.appendChild(urlInput);
  const externalButton = make('button', 'icon-btn browser__external');
  externalButton.type = 'button';
  externalButton.setAttribute('aria-label', 'Open externally');
  externalButton.setAttribute('data-tip', 'Open externally');
  externalButton.appendChild(svgIcon('i-external', 'i'));

  const widthLabels: Record<BrowserWidthPreset, string> = { s: 'Small', m: 'Medium', l: 'Large', full: 'Full' };
  const widths = make('div', 'seg browser__widths');
  const widthButtons = new Map<BrowserWidthPreset, HTMLButtonElement>();
  for (const value of BROWSER_WIDTH_PRESETS) {
    const button = make('button', '', value === 'full' ? 'Full' : value.toUpperCase());
    button.type = 'button';
    button.dataset.widthPreset = value;
    button.setAttribute('aria-label', `${widthLabels[value]} width`);
    button.setAttribute('aria-pressed', String(value === preset));
    button.addEventListener('click', () => setWidthPreset(value));
    widthButtons.set(value, button);
    widths.appendChild(button);
  }

  bar.append(backButton, forwardButton, reloadButton, address, externalButton, widths);
  const viewport = make('div', 'browser__viewport');
  const frame = make('div', 'browser__frame');
  frame.dataset.width = preset;
  viewport.appendChild(frame);
  root.append(bar, viewport);

  function syncWidthIndicator(): void {
    if (widths.offsetWidth === 0) return;
    syncSegIndicator(widths, !widthsReady);
    widthsReady = true;
  }

  function setWidthPreset(value: BrowserWidthPreset): void {
    tab.widthPreset = value;
    frame.dataset.width = value;
    for (const [key, button] of widthButtons) {
      button.setAttribute('aria-pressed', String(key === value));
    }
    syncWidthIndicator();
    scheduleSync();
  }

  function updateToolbar(): void {
    if (document.activeElement !== urlInput) {
      urlInput.value = currentUrl === 'about:blank' ? '' : currentUrl;
    }
    backButton.disabled = !canGoBack;
    forwardButton.disabled = !canGoForward;
    reloadButton.disabled = !created || creationFailed;
    externalButton.disabled = !isHttpUrl(currentUrl);
    root.classList.toggle('is-loading', loading);
  }

  function showUnavailable(message: string): void {
    const panel = make('div', 'empty');
    panel.append(make('div', 'empty__title', 'Browser view unavailable'), make('div', 'mono-sm browser__detail', message));
    if (isHttpUrl(currentUrl)) {
      const open = make('button', 'btn', 'Open externally');
      open.type = 'button';
      open.addEventListener('click', () => {
        void window.monolithApi.open_external(currentUrl);
      });
      panel.appendChild(open);
    }
    viewport.replaceChildren(panel);
  }

  function surfaceVisible(rect: DOMRect): boolean {
    return root.isConnected && !root.hidden && rect.width > 0 && rect.height > 0;
  }

  function watchRevealAnimations(): void {
    if (typeof root.getAnimations !== 'function') return;
    for (const animation of root.getAnimations()) {
      if (animation.playState !== 'running' || watchedAnimations.has(animation)) continue;
      watchedAnimations.add(animation);
      const finish = (): void => {
        watchedAnimations.delete(animation);
        scheduleSync();
      };
      animation.addEventListener('finish', finish, { once: true });
      animation.addEventListener('cancel', finish, { once: true });
    }
  }

  function schedulePostMotionSync(): void {
    for (const delay of [220, 480]) {
      const timer = window.setTimeout(() => {
        motionSyncTimers.delete(timer);
        scheduleSync();
      }, delay);
      motionSyncTimers.add(timer);
    }
  }

  function resetPrefetch(): void {
    prefetchToken += 1;
    prefetchedData = null;
    prefetchPromise = null;
  }

  function clearSnapshot(): void {
    snapshotToken += 1;
    snapshotPending = false;
    if (!snapshotActive) return;
    snapshotActive = false;
    frame.style.backgroundImage = '';
    frame.style.backgroundSize = '';
    frame.style.backgroundPosition = '';
    frame.style.backgroundRepeat = '';
  }

  function showSnapshot(dataUrl: string): void {
    frame.style.backgroundImage = `url("${dataUrl}")`;
    frame.style.backgroundSize = '100% 100%';
    frame.style.backgroundPosition = 'center';
    frame.style.backgroundRepeat = 'no-repeat';
    snapshotActive = true;
  }

  function captureCurrentFrame(): Promise<string | null> {
    const rect = frame.getBoundingClientRect();
    if (!surfaceVisible(rect)) return Promise.resolve(null);
    const scale = window.devicePixelRatio || 1;
    return window.monolithApi.browser_capture_frame(
      browserId,
      Math.round(rect.left * scale),
      Math.round(rect.top * scale),
      Math.max(1, Math.round(rect.width * scale)),
      Math.max(1, Math.round(rect.height * scale))
    ).then((result) => result.success && result.dataUrl ? result.dataUrl : null).catch(() => null);
  }

  function prefetchSnapshot(): void {
    if (disposed || !created || creationFailed || snapshotActive || snapshotPending || !webviewVisible) return;
    if (prefetchedData && performance.now() - prefetchedAt < SNAPSHOT_FRESH_MS) return;
    if (prefetchPromise) return;
    const token = ++prefetchToken;
    const promise = captureCurrentFrame().then((dataUrl) => {
      if (disposed || token !== prefetchToken) return null;
      prefetchedData = dataUrl;
      prefetchedAt = performance.now();
      return dataUrl;
    }).finally(() => {
      if (prefetchPromise === promise) prefetchPromise = null;
    });
    prefetchPromise = promise;
  }

  function boundsKey(bounds: BrowserBounds): string {
    return `${bounds.x},${bounds.y},${bounds.width},${bounds.height},${bounds.visible}`;
  }

  function pushBounds(bounds: BrowserBounds): void {
    if (boundsKey(bounds) === lastSentKey && !pendingBounds) return;
    pendingBounds = bounds;
    if (!boundsBusy) void flushBounds();
  }

  async function flushBounds(): Promise<void> {
    boundsBusy = true;
    try {
      while (!disposed && pendingBounds) {
        const bounds = pendingBounds;
        pendingBounds = null;
        const key = boundsKey(bounds);
        if (key === lastSentKey) continue;
        const result = await window.monolithApi.browser_set_bounds(
          browserId,
          bounds.x,
          bounds.y,
          bounds.width,
          bounds.height,
          bounds.visible
        ).catch(() => ({ success: false as const, error: 'Browser bounds update failed' }));
        if (disposed) return;
        if (result.success) {
          lastSentKey = key;
          webviewVisible = bounds.visible;
        } else {
          lastSentKey = '';
        }
      }
    } finally {
      boundsBusy = false;
    }
    if (!disposed && pendingBounds) void flushBounds();
  }

  function syncBounds(): void {
    if (disposed) return;
    const rect = frame.getBoundingClientRect();
    const shown = surfaceVisible(rect);
    if (shown) {
      syncWidthIndicator();
      watchRevealAnimations();
    }
    const scale = window.devicePixelRatio || 1;
    if (!created) {
      if (creating || creationFailed || !shown) return;
      const bounds: BrowserBounds = {
        x: Math.round(rect.left * scale),
        y: Math.round(rect.top * scale),
        width: Math.max(1, Math.round(rect.width * scale)),
        height: Math.max(1, Math.round(rect.height * scale)),
        visible: !overlayCoversRect(rect)
      };
      const initialUrl = currentUrl;
      pendingNavigation = null;
      lastGoodBounds = bounds;
      creating = true;
      void window.monolithApi.browser_create(
        browserId,
        workspaceRoot,
        initialUrl,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        bounds.visible
      ).then((result) => {
        creating = false;
        if (disposed) {
          void window.monolithApi.browser_close(browserId).catch(() => {});
          return;
        }
        if (!result.success) {
          creationFailed = true;
          pendingNavigation = null;
          showUnavailable(result.error ?? 'Could not create browser view');
          updateToolbar();
          return;
        }
        created = true;
        lastSentKey = boundsKey(bounds);
        webviewVisible = bounds.visible;
        if (pendingNavigation) {
          const target = pendingNavigation;
          pendingNavigation = null;
          navigateExisting(target);
        } else {
          scheduleSync();
        }
      });
      return;
    }
    if (!shown) {
      clearSnapshot();
      resetPrefetch();
      const hiddenBounds: BrowserBounds = lastGoodBounds
        ? { ...lastGoodBounds, visible: false }
        : { x: 0, y: 0, width: 1, height: 1, visible: false };
      pushBounds(hiddenBounds);
      return;
    }
    const overlapped = overlayCoversRect(rect);
    const fullyCovered = overlapped && overlayFullyCoversRect(rect);
    if (fullyCovered) {
      clearSnapshot();
      resetPrefetch();
    }
    const captureBounds = {
      x: Math.round(rect.left * scale),
      y: Math.round(rect.top * scale),
      width: Math.max(1, Math.round(rect.width * scale)),
      height: Math.max(1, Math.round(rect.height * scale))
    };
    if (overlapped && !fullyCovered && !snapshotActive && !snapshotPending && webviewVisible && !snapshotBlocked) {
      const fresh = prefetchedData && performance.now() - prefetchedAt < SNAPSHOT_FRESH_MS ? prefetchedData : null;
      if (fresh) {
        prefetchedData = null;
        showSnapshot(fresh);
      } else if (prefetchPromise) {
        snapshotPending = true;
        const token = ++snapshotToken;
        void prefetchPromise.then((dataUrl) => {
          if (disposed || token !== snapshotToken) return;
          snapshotPending = false;
          if (dataUrl) showSnapshot(dataUrl);
          else snapshotBlocked = true;
          scheduleSync();
        });
        return;
      } else {
        snapshotPending = true;
        const token = ++snapshotToken;
        void captureCurrentFrame().then((dataUrl) => {
          if (disposed || token !== snapshotToken) return;
          snapshotPending = false;
          if (dataUrl) showSnapshot(dataUrl);
          else snapshotBlocked = true;
          scheduleSync();
        });
        return;
      }
    }
    if (snapshotPending) return;
    const bounds: BrowserBounds = {
      ...captureBounds,
      visible: !overlapped
    };
    if (!overlapped) {
      snapshotBlocked = false;
      if (snapshotActive || snapshotPending) {
        clearSnapshot();
        resetPrefetch();
      }
    }
    lastGoodBounds = bounds;
    pushBounds(bounds);
  }

  function scheduleSync(): void {
    if (disposed || syncFrame) return;
    syncFrame = window.requestAnimationFrame(() => {
      syncFrame = 0;
      syncBounds();
    });
  }

  function navigateExisting(url: string): void {
    void window.monolithApi.browser_navigate(browserId, url).then((result) => {
      if (!result.success) showToast(result.error ?? 'Could not navigate');
    });
  }

  function navigate(raw: string): void {
    const normalized = normalizeBrowserInput(raw);
    if (!normalized) {
      showToast('Enter a valid http or https URL');
      return;
    }
    if (creationFailed) {
      showToast('Browser view unavailable');
      return;
    }
    currentUrl = normalized;
    if (!created) {
      pendingNavigation = normalized;
      if (!creating) scheduleSync();
      urlInput.blur();
      return;
    }
    navigateExisting(normalized);
    urlInput.blur();
  }

  function collapseUrlSelection(): void {
    const end = urlInput.value.length;
    if (urlInput.selectionStart !== end || urlInput.selectionEnd !== end) {
      urlInput.setSelectionRange(end, end);
    }
  }

  function goBack(): void {
    void window.monolithApi.browser_back(browserId).then((result) => {
      if (!result.success) showToast(result.error ?? 'Could not go back');
    });
  }

  function goForward(): void {
    void window.monolithApi.browser_forward(browserId).then((result) => {
      if (!result.success) showToast(result.error ?? 'Could not go forward');
    });
  }

  function reloadBrowser(): void {
    void window.monolithApi.browser_reload(browserId).then((result) => {
      if (!result.success) showToast(result.error ?? 'Could not reload');
    });
  }

  function openExternal(): void {
    if (isHttpUrl(currentUrl)) void window.monolithApi.open_external(currentUrl);
  }

  function splitBrowser(dir: 'row' | 'column'): void {
    const groups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group;
    if (!groups || !groupId) return;
    groups.split(groupId, dir, false);
    groups.openTab(null, {
      type: 'browser',
      cwd: '',
      root: tab.root ?? ''
    });
  }

  function closeBrowserTab(): void {
    const groups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group;
    if (groups && groupId) void groups.closeTab(groupId, tabId);
  }

  function copyMenuSelection(token: string): void {
    if (!token) return;
    void window.monolithApi.browser_menu_selection(browserId, token).then((result) => {
      if (result.success) void copyText(result.text);
      else showToast(result.error ?? 'Could not copy selection');
    });
  }

  function menuFooter(): string {
    return isHttpUrl(currentUrl) ? currentUrl : (tab.title ?? hostForUrl(currentUrl));
  }

  function buildMenuRows(selectionToken: string): ContextMenuItem[][] {
    const navigationItems: ContextMenuItem[] = [
      { label: 'Back', icon: 'i-arrow-left', disabled: !canGoBack, run: goBack },
      { label: 'Forward', icon: 'i-arrow-right', disabled: !canGoForward, run: goForward },
      { label: 'Reload', icon: 'i-refresh', disabled: !created || creationFailed, run: reloadBrowser }
    ];
    const pageItems: ContextMenuItem[] = [];
    if (selectionToken) {
      pageItems.push({
        label: 'Copy',
        icon: 'i-copy',
        run: () => copyMenuSelection(selectionToken)
      });
    }
    if (isHttpUrl(currentUrl)) {
      pageItems.push({
        label: 'Copy URL',
        icon: 'i-copy',
        run: () => { if (isHttpUrl(currentUrl)) void copyText(currentUrl); }
      });
      pageItems.push({
        label: 'Open externally',
        icon: 'i-external',
        run: openExternal
      });
    }
    const groups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group ?? '';
    const canManageTab = Boolean(groups && groupId);
    const rows: ContextMenuItem[][] = [navigationItems];
    if (pageItems.length > 0) rows.push(pageItems);
    rows.push(
      [
        { label: 'Split right', icon: 'i-split', disabled: !canManageTab, run: () => splitBrowser('row') },
        { label: 'Split down', icon: 'i-split-down', disabled: !canManageTab, run: () => splitBrowser('column') }
      ],
      [
        { label: 'Close tab', icon: 'i-x', danger: true, disabled: !canManageTab, run: closeBrowserTab }
      ]
    );
    return rows;
  }

  function openLocalMenu(x: number, y: number, selectionToken = ''): void {
    showMenuAt(x, y, buildMenuRows(selectionToken), { footer: menuFooter() });
  }

  function onRootContextMenu(event: MouseEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('input, textarea')) return;
    event.preventDefault();
    openLocalMenu(event.clientX, event.clientY);
  }

  function onPageMenuPrepare(event: Event): void {
    const detail = (event as CustomEvent<{ tabId?: string }>).detail;
    if (disposed || !detail || detail.tabId !== browserId) return;
    if (!surfaceVisible(frame.getBoundingClientRect())) return;
    prefetchSnapshot();
  }

  function onPageMenu(event: Event): void {
    const detail = (event as CustomEvent<BrowserMenuEvent>).detail;
    if (disposed || !detail || detail.tabId !== browserId) return;
    if (!surfaceVisible(frame.getBoundingClientRect())) return;
    const rect = frame.getBoundingClientRect();
    openLocalMenu(rect.left + detail.x, rect.top + detail.y, detail.token || '');
  }

  urlInput.addEventListener('blur', collapseUrlSelection);
  window.addEventListener('blur', collapseUrlSelection);
  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      navigate(urlInput.value);
    }
  });
  backButton.addEventListener('click', goBack);
  forwardButton.addEventListener('click', goForward);
  reloadButton.addEventListener('click', reloadBrowser);
  externalButton.addEventListener('click', openExternal);
  root.addEventListener('contextmenu', onRootContextMenu);
  window.addEventListener(EVENTS.browserMenuWindow, onPageMenu);
  window.addEventListener(EVENTS.browserMenuPrepareWindow, onPageMenuPrepare);

  function onState(event: Event): void {
    const detail = (event as CustomEvent<BrowserStateEvent>).detail;
    if (disposed || !detail || detail.tabId !== browserId) return;
    currentUrl = detail.url;
    loading = detail.loading;
    canGoBack = detail.canGoBack;
    canGoForward = detail.canGoForward;
    if (detail.error) showToast(detail.error);
    tab.url = isHttpUrl(detail.url) ? detail.url : undefined;
    const title = detail.title.trim() || hostForUrl(detail.url);
    if (tab.title !== title) {
      tab.title = title;
      window.dispatchEvent(new CustomEvent('monolith:tabtitle', { detail: { tab } }));
    }
    if (document.activeElement !== urlInput) {
      urlInput.value = detail.url === 'about:blank' ? '' : detail.url;
    }
    updateToolbar();
  }

  function onOverlayChange(): void {
    syncBounds();
  }

  function onWindowResize(): void {
    scheduleSync();
  }

  function onWorkspaceChange(): void {
    scheduleSync();
    schedulePostMotionSync();
  }

  window.addEventListener(EVENTS.browserStateWindow, onState);
  window.addEventListener('monolith:overlaychange', onOverlayChange);
  window.addEventListener('monolith:workspacechange', onWorkspaceChange);
  window.addEventListener('resize', onWindowResize);

  const resizeObserver = typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver(() => scheduleSync());
  resizeObserver?.observe(frame);
  const visibilityObserver = typeof MutationObserver === 'undefined'
    ? null
    : new MutationObserver(() => scheduleSync());
  visibilityObserver?.observe(root, { attributes: true, attributeFilter: ['hidden'] });

  async function pollBrowser(): Promise<void> {
    if (disposed || syncingUrl || !created || creationFailed || document.hidden) return;
    if (!surfaceVisible(frame.getBoundingClientRect())) return;
    if (currentUrl === 'about:blank') return;
    syncingUrl = true;
    try {
      await window.monolithApi.browser_sync_url(browserId);
    } finally {
      syncingUrl = false;
    }
  }

  syncUrlTimer = window.setInterval(() => {
    void pollBrowser();
  }, 500);

  const surface: SurfaceInstance = {
    node: root,
    focus(): void {
      syncBounds();
      schedulePostMotionSync();
      const active = document.activeElement;
      if (active instanceof Node && bar.contains(active)) return;
      if (!isHttpUrl(currentUrl)) {
        urlInput.focus();
        return;
      }
      void window.monolithApi.browser_focus(browserId).catch(() => {});
    },
    fit(): void {
      scheduleSync();
    },
    reload(): void {
      reloadBrowser();
    },
    dispose(): void {
      disposed = true;
      if (tab.sessionId === browserId) delete tab.sessionId;
      clearSnapshot();
      resetPrefetch();
      window.clearInterval(syncUrlTimer);
      if (syncFrame) window.cancelAnimationFrame(syncFrame);
      for (const timer of motionSyncTimers) window.clearTimeout(timer);
      motionSyncTimers.clear();
      resizeObserver?.disconnect();
      visibilityObserver?.disconnect();
      window.removeEventListener('blur', collapseUrlSelection);
      root.removeEventListener('contextmenu', onRootContextMenu);
      window.removeEventListener(EVENTS.browserMenuWindow, onPageMenu);
      window.removeEventListener(EVENTS.browserMenuPrepareWindow, onPageMenuPrepare);
      window.removeEventListener(EVENTS.browserStateWindow, onState);
      window.removeEventListener('monolith:overlaychange', onOverlayChange);
      window.removeEventListener('monolith:workspacechange', onWorkspaceChange);
      window.removeEventListener('resize', onWindowResize);
      void window.monolithApi.browser_close(browserId).catch(() => {});
      root.remove();
    }
  };

  updateToolbar();
  scheduleSync();
  return surface;
}

export function installBrowser(): void {
  surfaces.register('browser', {
    icon: 'i-globe',
    title: (tab) => tab.title ?? (tab.url ? hostForUrl(tab.url) : 'Browser'),
    create,
    serialize: (tab) => ({
      type: 'browser',
      url: isHttpUrl(tab.url ?? '') ? tab.url : undefined,
      widthPreset: browserWidthPreset(tab.widthPreset)
    })
  });
}
