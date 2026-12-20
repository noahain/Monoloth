(function () {
    if (window.top !== window) return;
    var state = window.__monoloth;
    if (!state || typeof state.call === 'function') return;

    function visible(el) {
        if (!el || !el.isConnected) return false;
        var style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        var rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function textOf(el) {
        return String(el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.innerText || el.textContent || '')
            .trim().replace(/\s+/g, ' ').slice(0, 120);
    }

    function roleOf(el) {
        if (el.getAttribute('role')) return el.getAttribute('role');
        if (el.tagName === 'A') return 'link';
        if (el.tagName === 'BUTTON') return 'button';
        if (el.tagName === 'SELECT') return 'combobox';
        if (el.tagName === 'TEXTAREA') return 'textbox';
        if (el.tagName === 'INPUT') {
            if (el.type === 'checkbox' || el.type === 'radio') return el.type;
            if (el.type === 'submit' || el.type === 'button') return 'button';
            return 'textbox';
        }
        return el.isContentEditable ? 'textbox' : el.tagName.toLowerCase();
    }

    function target(args) {
        if (args.ref) {
            var el = state.refs.get(String(args.ref));
            if (!el) throw new Error('Unknown ref: ' + args.ref + '. Take a new snapshot.');
            return el;
        }
        if (args.selector) {
            var found = document.querySelector(String(args.selector));
            if (!found) throw new Error('No element matches selector: ' + args.selector);
            return found;
        }
        if (typeof args.x === 'number' && typeof args.y === 'number') {
            var hit = document.elementFromPoint(args.x, args.y);
            if (!hit) throw new Error('No element at coordinates');
            return hit;
        }
        throw new Error('Provide ref, selector, or x and y');
    }

    function snapshot(args) {
        state.refs.clear();
        state.refSeq = 0;
        var maxChars = typeof args.maxChars === 'number' ? Math.max(200, Math.min(20000, args.maxChars)) : 8000;
        var bodyText = (document.body && document.body.innerText ? document.body.innerText : '').trim();
        var text = bodyText.length > maxChars ? bodyText.slice(0, maxChars) + '\n[truncated]' : bodyText;
        var selector = 'a[href], button, input, select, textarea, [role="button"], [role="link"], [contenteditable="true"]';
        var nodes = Array.prototype.slice.call(document.querySelectorAll(selector));
        var elements = [];
        for (var i = 0; i < nodes.length; i += 1) {
            var el = nodes[i];
            if (!visible(el)) continue;
            state.refSeq += 1;
            var ref = 'e' + state.refSeq;
            state.refs.set(ref, el);
            elements.push({
                ref: ref,
                tag: el.tagName.toLowerCase(),
                role: roleOf(el),
                name: textOf(el),
                type: el.type || null,
                disabled: Boolean(el.disabled)
            });
            if (elements.length >= 120) break;
        }
        return { ok: true, url: location.href, title: document.title || '', text: text, elements: elements };
    }

    function click(args) {
        var el = target(args);
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'center' });
        try {
            el.click();
        } catch (_) {
            var rect = el.getBoundingClientRect();
            var opts = { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
            el.dispatchEvent(new MouseEvent('mousedown', opts));
            el.dispatchEvent(new MouseEvent('mouseup', opts));
            el.dispatchEvent(new MouseEvent('click', opts));
        }
        return { ok: true, clicked: textOf(el) };
    }

    function dispatchKey(el, key, modifiers) {
        var mods = modifiers || [];
        var init = {
            key: key,
            code: key,
            bubbles: true,
            cancelable: true,
            ctrlKey: mods.indexOf('ctrl') >= 0,
            metaKey: mods.indexOf('meta') >= 0,
            altKey: mods.indexOf('alt') >= 0,
            shiftKey: mods.indexOf('shift') >= 0
        };
        var proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
        if (proceed && key.length === 1) el.dispatchEvent(new KeyboardEvent('keypress', init));
        el.dispatchEvent(new KeyboardEvent('keyup', init));
        return proceed;
    }

    function focusableElements() {
        var nodes = document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]');
        var list = [];
        for (var i = 0; i < nodes.length; i += 1) {
            var el = nodes[i];
            if (el.disabled || el.getAttribute('tabindex') === '-1' || !visible(el)) continue;
            list.push(el);
        }
        return list;
    }

    function moveFocus(backwards) {
        var list = focusableElements();
        if (list.length === 0) return;
        var index = list.indexOf(document.activeElement);
        var next = index < 0
            ? (backwards ? list.length - 1 : 0)
            : (index + (backwards ? -1 : 1) + list.length) % list.length;
        list[next].focus();
    }

    function applyDefaultKey(el, key, shift) {
        if (key === 'Enter') {
            if (el.tagName === 'INPUT' && el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
            else if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'link') el.click();
            return;
        }
        if (key === ' ' || key === 'Spacebar') {
            if (el.tagName === 'BUTTON' || el.tagName === 'A' || (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio'))) el.click();
            return;
        }
        if (key === 'Tab') {
            moveFocus(shift);
            return;
        }
        if (el.tagName === 'SELECT' && (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End')) {
            var options = el.options;
            if (!options || options.length === 0) return;
            var index = el.selectedIndex;
            if (key === 'ArrowDown') index = Math.min(options.length - 1, index + 1);
            else if (key === 'ArrowUp') index = Math.max(0, index - 1);
            else if (key === 'Home') index = 0;
            else index = options.length - 1;
            if (index !== el.selectedIndex) {
                el.selectedIndex = index;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
    }

    function type(args) {
        var el = target(args);
        if (typeof el.focus === 'function') el.focus();
        var text = String(args.text == null ? '' : args.text);
        var clear = args.clear !== false;
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            var proto = el.tagName === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
            var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
            var next = clear ? text : String(el.value || '') + text;
            if (descriptor && descriptor.set) descriptor.set.call(el, next);
            else el.value = next;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            if (args.submit) {
                if (el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
                else dispatchKey(el, 'Enter', []);
            }
        } else if (el.isContentEditable) {
            el.textContent = clear ? text : String(el.textContent || '') + text;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
            if (args.submit) dispatchKey(el, 'Enter', []);
        } else {
            throw new Error('Target is not an editable field');
        }
        return { ok: true, typed: text.length };
    }

    function press(args) {
        var el = args.ref || args.selector ? target(args) : document.activeElement || document.body;
        if (typeof el.focus === 'function') el.focus();
        var key = String(args.key || '');
        if (!key) throw new Error('key is required');
        var mods = Array.isArray(args.modifiers) ? args.modifiers : [];
        var proceed = dispatchKey(el, key, mods);
        if (proceed && mods.indexOf('ctrl') < 0 && mods.indexOf('meta') < 0 && mods.indexOf('alt') < 0) {
            applyDefaultKey(el, key, mods.indexOf('shift') >= 0);
        }
        return { ok: true, key: key };
    }

    function evaluate(args) {
        var expression = String(args.expression || '');
        var fn;
        try {
            fn = new Function('return (\n' + expression + '\n);');
        } catch (_) {
            fn = new Function(expression);
        }
        var value = fn();
        if (value === undefined) return { ok: true, value: null };
        try {
            return {
                ok: true,
                value: JSON.parse(JSON.stringify(value, function (_key, item) {
                    if (typeof item === 'function') return '[Function]';
                    if (typeof item === 'symbol') return String(item);
                    return item;
                }))
            };
        } catch (_) {
            return { ok: true, value: String(value) };
        }
    }

    state.call = function (name, args) {
        try {
            var input = args && typeof args === 'object' ? args : {};
            if (name === 'snapshot') return snapshot(input);
            if (name === 'click') return click(input);
            if (name === 'type') return type(input);
            if (name === 'press') return press(input);
            if (name === 'eval') return evaluate(input);
            if (name === 'console') {
                var limit = typeof input.limit === 'number' ? Math.max(1, Math.min(200, input.limit)) : 50;
                var logs = state.console.slice(-limit);
                if (input.clear) state.console.length = 0;
                return { ok: true, entries: logs };
            }
            if (name === 'network') {
                var nlimit = typeof input.limit === 'number' ? Math.max(1, Math.min(200, input.limit)) : 50;
                var entries = state.network.slice(-nlimit);
                if (input.clear) state.network.length = 0;
                return { ok: true, entries: entries };
            }
            if (name === 'history') return { ok: true, url: location.href, seq: state.historySeq, kind: state.historyKind || '' };
            if (name === 'menuSelection') {
                if (input.token && input.token === state.menuToken) {
                    return { ok: true, text: state.menuSelection || '' };
                }
                return { ok: false, error: 'Selection is no longer available' };
            }
            return { ok: false, error: 'Unknown page tool: ' + name };
        } catch (error) {
            return { ok: false, error: String(error && error.message ? error.message : error) };
        }
    };
})();
