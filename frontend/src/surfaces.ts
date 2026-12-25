import type { BrowserWidthPreset } from './browser-url';
export type { BrowserWidthPreset };

export interface SurfaceTab {
  id: string;
  type: string;
  title?: string;
  sessionId?: string;
  cwd?: string;
  path?: string;
  root?: string;
  agent?: string | null;
  shell?: string | null;
  extensionId?: string;
  url?: string;
  widthPreset?: BrowserWidthPreset;
  boardId?: string;
  pinned?: boolean;
}

export interface SurfaceInstance {
  node: HTMLElement;
  focus(): void;
  fit(): void;
  dispose(): void;
  write?(data: string): void;
  reload?(): void;
  retarget?(path: string): void;
  isDirty?(): boolean;
  isBusy?(): boolean;
  save?(): Promise<boolean>;
}

export interface SurfaceDefinition {
  icon: string;
  title(tab: SurfaceTab): string;
  create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance;
  canClose?(tab: SurfaceTab): Promise<boolean> | boolean;
  serialize?(tab: SurfaceTab): Record<string, unknown> | null;
}

export interface SurfaceRegistry {
  register(type: string, definition: SurfaceDefinition): void;
  get(type: string): SurfaceDefinition | null;
  create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance | null;
  types(): string[];
}

export function createSurfaceRegistry(): SurfaceRegistry {
  const registry = new Map<string, SurfaceDefinition>();

  function register(type: string, definition: SurfaceDefinition): void {
    if (!type || !definition || typeof definition.create !== 'function') {
      throw new Error('surface needs a type and a create()');
    }
    registry.set(type, definition);
  }

  function get(type: string): SurfaceDefinition | null {
    return registry.get(type) ?? null;
  }

  function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance | null {
    const definition = get(tab.type);
    if (!definition) return null;
    return definition.create(tab, host);
  }

  function types(): string[] {
    return [...registry.keys()];
  }

  return { register, get, create, types };
}

export const surfaces = createSurfaceRegistry();
