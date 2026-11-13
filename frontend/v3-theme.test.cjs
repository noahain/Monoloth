const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function createHarness() {
    const writes = [];
    const events = [];
    const styles = [];

    const document = {
        documentElement: { dataset: {} },
        head: {
            appendChild(node) { styles.push(node); }
        },
        createElement(tag) {
            if (tag === 'style') return { id: '', textContent: '' };
            return { getContext() { return { fillStyle: '#000000' }; } };
        }
    };

    const window = {
        monolithApi: {
            set_config(key, value) { writes.push({ key: key, value: value }); return Promise.resolve(null); }
        },
        dispatchEvent(event) { events.push(event); return true; }
    };

    class CustomEvent {
        constructor(type, init) {
            this.type = type;
            this.detail = init && init.detail;
        }
    }

    const context = {
        window: window,
        document: document,
        console: console,
        CustomEvent: CustomEvent,
        getComputedStyle() { return { getPropertyValue() { return '#000000'; } }; }
    };

    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'frontend', 'v3-theme.js'), 'utf8'), context, {
        filename: 'v3-theme.js'
    });

    return { theme: window.MonolithTheme, document: document, writes: writes, events: events, styles: styles };
}

const GRAPHITE = {
    ink: '#ffffff', canvas: '#1b1a19', pane: '#202020', raised: '#262626',
    overlay: '#353535', sunken: '#141414', accent: '#746e87', green: '#8ca38e',
    red: '#b57a7a', warning: '#c2a06e', blue: '#7e93ad'
};

test('defaults to solid/graphite and exposes five skins', function () {
    const h = createHarness();
    h.theme.init(null);

    assert.strictEqual(h.theme.getState().skin, 'solid');
    assert.strictEqual(h.theme.getState().color, 'graphite');
    assert.strictEqual(h.theme.getSkins().length, 5);
    assert.strictEqual(h.document.documentElement.dataset.skin, 'solid');
});

test('restores a saved skin and colour set', function () {
    const h = createHarness();
    h.theme.init({ skin: 'glass', color: 'graphite', custom: [] });

    assert.strictEqual(h.document.documentElement.dataset.skin, 'glass');
    assert.strictEqual(h.theme.getState().skin, 'glass');
});

test('falls back on unknown skin and colour id', function () {
    const h = createHarness();
    h.theme.init({ skin: 'nope', color: 'nope', custom: [] });

    assert.strictEqual(h.theme.getState().skin, 'solid');
    assert.strictEqual(h.theme.getState().color, 'graphite');
});

test('setSkin applies and writes config', function () {
    const h = createHarness();
    h.theme.init(null);
    h.theme.setSkin('aero');

    assert.strictEqual(h.document.documentElement.dataset.skin, 'aero');
    assert.strictEqual(h.writes.length, 1);
    assert.strictEqual(h.writes[0].key, 'theme');
    assert.strictEqual(h.writes[0].value.skin, 'aero');
});

test('saves a colour set, activates it, and round-trips through init', function () {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    assert.strictEqual(result.ok, true);
    assert.match(result.set.id, /^custom-dusk$/);
    assert.strictEqual(h.theme.getState().color, result.set.id);

    const saved = h.writes[h.writes.length - 1].value;
    const h2 = createHarness();
    h2.theme.init(saved);
    assert.strictEqual(h2.theme.getState().color, result.set.id);
    assert.strictEqual(h2.theme.getColorSets().length, 2);
});

test('rejects a duplicate name', function () {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({ name: 'Graphite', colors: GRAPHITE });
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /already in use/i);
});

test('rejects an invalid hex value', function () {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({
        name: 'Broken',
        colors: Object.assign({}, GRAPHITE, { ink: '#ff' })
    });
    assert.strictEqual(result.ok, false);
});

test('keeps the id stable across a rename', function () {
    const h = createHarness();
    h.theme.init(null);

    const created = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    const renamed = h.theme.saveColorSet({
        id: created.set.id,
        name: 'Dusk Two',
        colors: GRAPHITE
    });

    assert.strictEqual(renamed.ok, true);
    assert.strictEqual(renamed.set.id, created.set.id);
    assert.strictEqual(renamed.set.name, 'Dusk Two');
});

test('deleting the active set falls back to graphite', function () {
    const h = createHarness();
    h.theme.init(null);

    const created = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    h.theme.deleteColorSet(created.set.id);

    assert.strictEqual(h.theme.getState().color, 'graphite');
    assert.strictEqual(h.document.documentElement.dataset.colors, 'graphite');
});

test('preview applies a draft and cancel restores the active set', function () {
    const h = createHarness();
    h.theme.init(null);

    h.theme.previewColors(Object.assign({}, GRAPHITE, { canvas: '#101010' }));
    assert.strictEqual(h.document.documentElement.dataset.colors, '__draft');

    h.theme.cancelPreview();
    assert.strictEqual(h.document.documentElement.dataset.colors, 'graphite');
});

test('light sets derive color-scheme and darker shadow values', function () {
    const h = createHarness();
    h.theme.init(null);

    h.theme.saveColorSet({
        name: 'Paper',
        colors: Object.assign({}, GRAPHITE, { canvas: '#f5f5f5' })
    });

    const css = h.styles.map(function (node) { return node.textContent; }).join('\n');
    assert.match(css, /color-scheme:light/);
    assert.match(css, /rgb\(0 0 0 \/ 0\.18\)/);
    assert.match(css, /rgb\(0 0 0 \/ 0\.32\)/);
});

test('emits themechange on skin and colour changes', function () {
    const h = createHarness();
    h.theme.init(null);

    h.theme.setSkin('glass');
    h.theme.setColor('graphite');

    assert.strictEqual(h.events.length, 2);
    assert.strictEqual(h.events[0].type, 'monolith:themechange');
    assert.strictEqual(h.events[0].detail.skin, 'glass');
});
