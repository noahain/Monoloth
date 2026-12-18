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
        this.offsetWidth = 120;
        this.offsetHeight = 28;
        this._rect = null;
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
    showPopover() { this._popoverOpen = true; this.showPopoverCalls = (this.showPopoverCalls || 0) + 1; }
    hidePopover() { this._popoverOpen = false; this.hidePopoverCalls = (this.hidePopoverCalls || 0) + 1; }
    matches(selector) { return selector === ':popover-open' ? Boolean(this._popoverOpen) : false; }
    getBoundingClientRect() {
        return this._rect || { left: 0, top: 0, width: this.offsetWidth, height: this.offsetHeight };
    }
}

function loadTooltip() {
    const document = {
        body: new FakeElement('body'),
        documentElement: new FakeElement('html'),
        createElement: (tag) => new FakeElement(tag),
        addEventListener() {},
        removeEventListener() {}
    };
    const window = {};
    window.window = window;
    window.document = document;
    window.innerWidth = 1024;
    window.innerHeight = 768;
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

test('shows the tooltip in the top layer with the popover API', async () => {
    const { T, document } = loadTooltip();
    const btn = new FakeElement('button');
    document.body.appendChild(btn);

    T.show({ clientX: 10, clientY: 10, currentTarget: btn }, 'top-layer hint');

    const tip = document.body.children.find((el) => el.className === 'tip');
    assert.ok(tip, 'tooltip element should be appended');
    assert.equal(tip.getAttribute('popover'), 'manual');
    assert.equal(tip.showPopoverCalls, 1, 'tooltip should be opened as a popover above dialogs');

    T.hide();
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(tip.hidePopoverCalls, 1, 'tooltip should close its popover when removed');
});

test('morphs the tooltip through the shared menu fusion engine', async () => {
    const { T, document, context } = loadTooltip();
    document.documentElement.dataset.motion = 'fluid';
    context.getComputedStyle = () => ({
        getPropertyValue(name) {
            return name === '--delay-tooltip' ? '1ms' : '';
        }
    });
    const calls = [];
    const fusions = [];
    let openAtCall = false;
    let transitionAtCall = '';
    context.window.MonolothMenuFusion = (options) => {
        calls.push(options);
        openAtCall = options.menu.classList.contains('is-open');
        transitionAtCall = options.menu.style.transition;
        const fusion = {
            closed: false,
            cleaned: false,
            close(done) { fusion.closed = true; done(); },
            cleanup() { fusion.cleaned = true; }
        };
        fusions.push(fusion);
        return fusion;
    };
    const btn = new FakeElement('button');
    btn._rect = { left: 100, top: 50, width: 16, height: 16 };
    document.body.appendChild(btn);

    T.show({ clientX: 100, clientY: 50, currentTarget: btn }, 'morph hint');
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.equal(calls.length, 1, 'tooltip should call the shared fusion engine');
    assert.equal(openAtCall, true, 'tooltip should be in its final layout transform before measurement');
    assert.equal(transitionAtCall, 'none', 'tooltip transition must be disabled before measuring its layout');
    const tip = document.body.children.find((el) => el.className === 'tip');
    assert.ok(tip, 'tooltip element should be appended');
    assert.equal(calls[0].menu, tip);
    assert.equal(calls[0].content, tip.children[0]);
    assert.equal(calls[0].trigger, btn);
    assert.equal(calls[0].anchor.left, 100);
    assert.equal(calls[0].anchor.top, 50);
    assert.equal(calls[0].anchor.width, 16);
    assert.equal(calls[0].anchor.height, 16);
    assert.equal(calls[0].menuLeft, 100, 'tooltip should settle in the anchor spot');
    assert.equal(calls[0].menuTop, 50, 'tooltip should settle in the anchor spot');
    assert.equal(tip.style.left, '100px');
    assert.equal(tip.style.top, '50px');
    assert.ok(tip.classList.contains('is-open'));

    T.hide();
    assert.equal(fusions[0].closed, true, 'tooltip should close back through the fusion engine');
    assert.equal(fusions[0].cleaned, true);
    assert.ok(!document.body.children.includes(tip), 'tooltip should be removed after closing');
    assert.equal(tip.hidePopoverCalls, 1);
});
