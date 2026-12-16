const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const css = fs.readFileSync('frontend/skins.css', 'utf8');

function glassBlock() {
    const start = css.indexOf('[data-skin="glass"],');
    assert.notEqual(start, -1, 'glass skin block exists');
    const brace = css.indexOf('{', start);
    assert.notEqual(brace, -1, 'glass skin block opens');
    const end = css.indexOf('\n}', brace);
    assert.notEqual(end, -1, 'glass skin block closes');
    return css.slice(start, end);
}

test('glass skin lets the behind background render through panes', () => {
    const block = glassBlock();
    assert.match(block, /--surface-canvas:\s*transparent;/);
    assert.match(block, /--sidebar-bg:\s*var\(--skin-liquid-tint\);/);
    assert.match(block, /--stage-bg:\s*var\(--skin-liquid-tint\);/);
    assert.match(block, /--surface-pane:\s*color-mix\(in srgb, var\(--c-pane\) 55%, transparent\);/);
    assert.match(block, /--skin-window-backdrop:\s*blur\(20px\) saturate\(1\.7\);/);
});

test('frosted glass overrides liquid glass blur only', () => {
    assert.match(
        css,
        /\[data-skin="frosted"\] \{\s*--skin-window-backdrop: blur\(51px\) saturate\(1\.7\);\s*--skin-overlay-backdrop: blur\(24px\) saturate\(170%\) brightness\(1\.04\);/
    );
});
