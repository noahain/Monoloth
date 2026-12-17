import { describe, expect, it, vi } from 'vitest';
import {
  WARMUP_RETRY_LIMIT,
  canWarmAnimations,
  createWarmupScheduler,
  type WarmupEnvironment
} from './warmup';

function environment(overrides: Partial<WarmupEnvironment> = {}): WarmupEnvironment {
  return {
    eligible: () => true,
    waitForFonts: () => Promise.resolve(),
    whenIdle: (task) => { task(); },
    dialogOpen: () => false,
    hidden: () => false,
    onVisible: () => () => {},
    retryLater: () => {},
    run: () => Promise.resolve(),
    ...overrides
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

describe('animation warmup', () => {
  it('is eligible only for fluid motion without reduced motion', () => {
    expect(canWarmAnimations('fluid', false)).toBe(true);
    expect(canWarmAnimations('legacy', false)).toBe(false);
    expect(canWarmAnimations('fluid', true)).toBe(false);
  });

  it('skips fonts, idle, and probes when the app is not eligible', () => {
    const waitForFonts = vi.fn(() => Promise.resolve());
    const whenIdle = vi.fn((task: () => void) => { task(); });
    const run = vi.fn(() => Promise.resolve());
    createWarmupScheduler(environment({
      eligible: () => false,
      waitForFonts,
      whenIdle,
      run
    })).start();
    expect(waitForFonts).not.toHaveBeenCalled();
    expect(whenIdle).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('waits for fonts and idle before running the hidden probes', async () => {
    let resolveFonts = (): void => {};
    const fonts = new Promise<void>((resolve) => { resolveFonts = resolve; });
    const idle: Array<() => void> = [];
    const run = vi.fn(() => Promise.resolve());
    createWarmupScheduler(environment({
      waitForFonts: () => fonts,
      whenIdle: (task) => { idle.push(task); },
      run
    })).start();
    await settle();
    expect(idle.length).toBe(0);
    resolveFonts();
    await settle();
    expect(idle.length).toBe(1);
    expect(run).not.toHaveBeenCalled();
    idle[0]?.();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('defers while a dialog is open and runs once it closes', async () => {
    let open = true;
    const retries: Array<() => void> = [];
    const run = vi.fn(() => Promise.resolve());
    createWarmupScheduler(environment({
      dialogOpen: () => open,
      retryLater: (task) => { retries.push(task); },
      run
    })).start();
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(retries.length).toBe(1);
    open = false;
    retries[0]?.();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits until the window is visible', async () => {
    let hidden = true;
    const visible: Array<() => void> = [];
    const run = vi.fn(() => Promise.resolve());
    createWarmupScheduler(environment({
      hidden: () => hidden,
      onVisible: (task) => {
        visible.push(task);
        return () => {};
      },
      run
    })).start();
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(visible.length).toBe(1);
    hidden = false;
    visible[0]?.();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('gives up when a dialog stays open through the retry limit', async () => {
    let scheduled = 0;
    const retries: Array<() => void> = [];
    const run = vi.fn(() => Promise.resolve());
    createWarmupScheduler(environment({
      dialogOpen: () => true,
      retryLater: (task) => {
        scheduled += 1;
        retries.push(task);
      },
      run
    })).start();
    await settle();
    for (let index = 0; index < WARMUP_RETRY_LIMIT + 5 && retries.length > 0; index += 1) {
      retries.shift()?.();
    }
    expect(scheduled).toBe(WARMUP_RETRY_LIMIT);
    expect(retries.length).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('resolves start immediately when motion is not eligible', async () => {
    const scheduler = createWarmupScheduler(environment({ eligible: () => false }));
    await expect(scheduler.start()).resolves.toBeUndefined();
  });

  it('resolves start only after the probe run finishes', async () => {
    let finishRun = (): void => {};
    const run = vi.fn(() => new Promise<void>((resolve) => { finishRun = resolve; }));
    const scheduler = createWarmupScheduler(environment({ run }));
    let resolved = false;
    const ready = scheduler.start().then(() => { resolved = true; });
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);
    finishRun();
    await ready;
    expect(resolved).toBe(true);
    await expect(scheduler.start()).resolves.toBeUndefined();
  });
});
