import { describe, expect, it } from 'vitest';
import { createSurfaceRegistry, type SurfaceInstance } from './surfaces';

function fakeSurface(id: string): SurfaceInstance {
  return {
    node: {} as HTMLElement,
    focus() {},
    fit() {},
    dispose() {}
  };
}

describe('surface registry', () => {
  it('registers and creates a surface', () => {
    const registry = createSurfaceRegistry();
    registry.register('terminal', {
      icon: 'i-terminal',
      title: () => 'Terminal',
      create: (tab) => fakeSurface(tab.id)
    });

    expect(registry.get('terminal')?.title({ id: 't1', type: 'terminal' })).toBe('Terminal');
    expect(registry.create({ id: 't1', type: 'terminal' }, {} as HTMLElement)).not.toBeNull();
    expect(registry.types()).toEqual(['terminal']);
  });

  it('rejects a surface without create', () => {
    const registry = createSurfaceRegistry();
    expect(() => {
      registry.register('bad', {
        icon: 'i-x',
        title: () => 'Bad'
      } as never);
    }).toThrow(/create/);
  });

  it('unknown type returns null', () => {
    const registry = createSurfaceRegistry();
    expect(registry.get('nope')).toBeNull();
    expect(registry.create({ id: 't1', type: 'nope' }, {} as HTMLElement)).toBeNull();
  });
});
