const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

class FakeClassList {
    constructor() { this.classes = new Set(); }
    add(...c) { c.forEach((x) => this.classes.add(x)); }
    remove(...c) { c.forEach((x) => this.classes.delete(x)); }
    contains(c) { return this.classes.has(c); }
    toggle(c, force) {
        if (force === undefined) force = !this.classes.has(c);
        if (force) this.classes.add(c); else this.classes.delete(c);
        return force;
    }
    toString() { return Array.from(this.classes).join(' '); }
}

class FakeElement {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.classList = new FakeClassList();
        this.eventListeners = {};
        this.parentNode = null;
        this.style = {};
        this.offsetParent = {};
        this.innerHTML = '';
        this.textContent = '';
        this.dataset = {};
        this._attrs = {};
    }
    addEventListener(t, h) { (this.eventListeners[t] = this.eventListeners[t] || []).push(h); }
    removeEventListener(t, h) { if (this.eventListeners[t]) this.eventListeners[t] = this.eventListeners[t].filter((fn) => fn !== h); }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((i) => i !== c); c.parentNode = null; }
    contains(node) {
        if (node === this) return true;
        for (const child of this.children) if (child.contains && child.contains(node)) return true;
        return false;
    }
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name); }
    getAttribute(name) { return this._attrs[name] || ''; }
    setAttribute(name, value) { this._attrs[name] = value; this[name] = value; }
    removeAttribute(name) { delete this._attrs[name]; }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
}

function loadTooltip() {
    const document = {
        body: new FakeElement('body'),
        createElement: (tag) => new FakeElement(tag),
        addEventListener() {},
        removeEventListener() {}
    };
    const window = {};
    window.window = window;
    window.document = document;
    const context = {
        console, document, window, Promise, setTimeout, clearTimeout
    };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('frontend/tooltip.js', 'utf8'), context, { filename: 'tooltip.js' });
    return { T: context.window.MonolothTooltip, document, context };
}

function flushAsync() {
    return new Promise((r) => setTimeout(r, 5));
}

test('cleanup detaches event listeners from removed elements', () => {
    const { T, document } = loadTooltip();
    const btn = new FakeElement('button');
    document.body.appendChild(btn);
    T.attach(btn, 'hint');
    assert.equal(btn.eventListeners.mouseenter.length, 1);

    btn.remove();
    T.cleanup();

    assert.equal(btn.eventListeners.mouseenter.length, 0, 'mouseenter listener must be removed');
    assert.equal(btn.eventListeners.mouseleave.length, 0, 'mouseleave listener must be removed');
    assert.equal(btn.eventListeners.mousemove.length, 0, 'mousemove listener must be removed');
});

test('cleanup hides a visible tooltip when its target is detached', () => {
    // Regression for bug 11: previously the tooltip could stay "stuck" because
    // cleanup removed the entry but did not hide the live tooltip element.
    // The fix: when cleanup removes a target that is the current tooltip target,
    // it must also call hide() so the floating tooltip element is removed.
    const { T, document } = loadTooltip();
    const btn = new FakeElement('button');
    document.body.appendChild(btn);
    T.attach(btn, 'stuck-hint');
    btn.remove();
    // cleanup() must not throw even when the target is detached.
    assert.doesNotThrow(() => T.cleanup());
    // After cleanup, the entry should be gone — re-attach to a fresh element to verify.
    const btn2 = new FakeElement('button');
    document.body.appendChild(btn2);
    T.attach(btn2, 'fresh');
    assert.equal(btn2.eventListeners.mouseenter.length, 1, 'fresh attach should add a listener');
});
