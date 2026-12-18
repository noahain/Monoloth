(function () {
    'use strict';

    var _tooltipEl = null;
    var _tooltipContent = null;
    var _tooltipTimer = null;
    var _removeTimer = null;
    var _fusion = null;
    var _fusionClosing = false;
    var _tooltipTarget = null;
    var _lastX = 0;
    var _lastY = 0;
    var _activeEls = [];

    function getEl() {
        if (!_tooltipEl) {
            _tooltipEl = document.createElement('div');
            _tooltipEl.className = 'tip';
            _tooltipEl.setAttribute('popover', 'manual');
            _tooltipContent = document.createElement('span');
            _tooltipContent.className = 'tip__content';
            _tooltipEl.appendChild(_tooltipContent);
        }
        return _tooltipEl;
    }

    function showInTopLayer(el) {
        if (typeof el.showPopover !== 'function') return;
        try {
            if (!el.matches || !el.matches(':popover-open')) el.showPopover();
        } catch (_) {}
    }

    function hideFromTopLayer(el) {
        if (typeof el.hidePopover !== 'function') return;
        try {
            if (el.matches && el.matches(':popover-open')) el.hidePopover();
        } catch (_) {}
    }

    function prefersReducedMotion() {
        return typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
    }

    function canFuse() {
        if (prefersReducedMotion()) return false;
        var motion = document.documentElement && document.documentElement.dataset
            && document.documentElement.dataset.motion;
        return motion !== 'legacy';
    }

    function delayMs() {
        try {
            if (typeof getComputedStyle !== 'function' || !document.documentElement) return 350;
            var raw = getComputedStyle(document.documentElement).getPropertyValue('--delay-tooltip');
            var value = parseFloat(raw);
            if (!isFinite(value) || value <= 0) return 350;
            return String(raw).indexOf('ms') >= 0 ? value : value * 1000;
        } catch (_) {
            return 350;
        }
    }

    function exitMs() {
        if (prefersReducedMotion()) return 0;
        var fluid = document.documentElement && document.documentElement.dataset
            && document.documentElement.dataset.motion === 'fluid';
        return fluid ? 220 : 120;
    }

    function position(e) {
        var x = e ? e.clientX + 14 : _lastX + 14;
        var y = e ? e.clientY + 10 : _lastY + 10;
        var tt = getEl();
        var w = tt.offsetWidth;
        var h = tt.offsetHeight;
        if (x + w > window.innerWidth - 8) x = window.innerWidth - w - 8;
        if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
        tt.style.left = x + 'px';
        tt.style.top = y + 'px';
    }

    function discardTooltip() {
        if (_fusion) {
            var fusion = _fusion;
            _fusion = null;
            _fusionClosing = false;
            fusion.cleanup();
        }
        if (_removeTimer) { clearTimeout(_removeTimer); _removeTimer = null; }
        if (_tooltipEl) {
            hideFromTopLayer(_tooltipEl);
            if (_tooltipEl.parentNode) _tooltipEl.parentNode.removeChild(_tooltipEl);
        }
        _tooltipEl = null;
        _tooltipContent = null;
    }

    function reveal() {
        if (!_tooltipTarget) return;
        var tt = getEl();
        var target = _tooltipTarget;
        if (typeof window.MonolothMenuFusion === 'function' && canFuse()
            && typeof target.getBoundingClientRect === 'function') {
            var rect = target.getBoundingClientRect();
            var width = tt.offsetWidth;
            var height = tt.offsetHeight;
            if (rect && rect.width >= 2 && rect.height >= 2 && width > 0 && height > 0) {
                var left = Math.min(
                    Math.max(8, rect.left),
                    Math.max(8, window.innerWidth - width - 8)
                );
                var top = Math.min(
                    Math.max(8, rect.top),
                    Math.max(8, window.innerHeight - height - 8)
                );
                tt.style.left = left + 'px';
                tt.style.top = top + 'px';
                tt.style.transition = 'none';
                tt.classList.add('is-open');
                var fusion = window.MonolothMenuFusion({
                    menu: tt,
                    content: _tooltipContent,
                    trigger: target,
                    anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                    menuLeft: left,
                    menuTop: top
                });
                if (fusion) {
                    _fusion = fusion;
                    _fusionClosing = false;
                    return;
                }
                tt.classList.remove('is-open');
                tt.style.transition = '';
            }
        }
        position(null);
        // Force reflow so the position commits before .is-open activates the pop transition
        void tt.offsetWidth;
        tt.classList.add('is-open');
    }

    function show(e, text) {
        if (_tooltipTimer) { clearTimeout(_tooltipTimer); _tooltipTimer = null; }
        discardTooltip();
        _lastX = e.clientX;
        _lastY = e.clientY;
        var tt = getEl();
        _tooltipContent.textContent = text;
        document.body.appendChild(tt);
        showInTopLayer(tt);
        _tooltipTarget = e.currentTarget;
        _tooltipTimer = setTimeout(function () {
            _tooltipTimer = null;
            reveal();
        }, delayMs());
    }

    function move(e) {
        _lastX = e.clientX;
        _lastY = e.clientY;
        var tt = getEl();
        if (tt.classList.contains('is-open') && !_fusion) {
            position(e);
        }
    }

    function hide() {
        if (_tooltipTimer) { clearTimeout(_tooltipTimer); _tooltipTimer = null; }
        if (_removeTimer) { clearTimeout(_removeTimer); _removeTimer = null; }
        _tooltipTarget = null;
        var el = _tooltipEl;
        if (!el) return;
        if (_fusion) {
            if (_fusionClosing) return;
            _fusionClosing = true;
            var fusion = _fusion;
            var finishFusion = function () {
                if (_removeTimer) { clearTimeout(_removeTimer); _removeTimer = null; }
                if (_fusion === fusion) {
                    _fusion = null;
                    _fusionClosing = false;
                    fusion.cleanup();
                }
                if (el.parentNode) {
                    hideFromTopLayer(el);
                    el.parentNode.removeChild(el);
                }
                if (_tooltipEl === el) {
                    _tooltipEl = null;
                    _tooltipContent = null;
                }
            };
            _removeTimer = setTimeout(finishFusion, 420);
            fusion.close(finishFusion);
            return;
        }
        el.classList.remove('is-open');
        // Wait for exit transition before removing from DOM
        _removeTimer = setTimeout(function () {
            _removeTimer = null;
            if (el.parentNode && !el.classList.contains('is-open')) {
                hideFromTopLayer(el);
                el.parentNode.removeChild(el);
            }
            if (_tooltipEl === el) {
                _tooltipEl = null;
                _tooltipContent = null;
            }
        }, exitMs());
    }

    function clearTimer() {
        if (_tooltipTimer) { clearTimeout(_tooltipTimer); _tooltipTimer = null; }
        _tooltipTarget = null;
    }

    function attach(el, text) {
        if (el.hasAttribute('title')) {
            el.removeAttribute('title');
        }
        el.dataset.tooltip = text;

        var onMouseEnter = function (e) {
            clearTimer();
            show(e, text);
        };
        var onMouseLeave = function () {
            clearTimer();
            hide();
        };
        var onMouseMove = function (e) {
            move(e);
        };

        el.addEventListener('mouseenter', onMouseEnter);
        el.addEventListener('mouseleave', onMouseLeave);
        el.addEventListener('mousemove', onMouseMove);

        _activeEls.push({ el: el, enter: onMouseEnter, leave: onMouseLeave, move: onMouseMove });
    }

    function detach(el) {
        for (var i = _activeEls.length - 1; i >= 0; i--) {
            if (_activeEls[i].el === el) {
                el.removeEventListener('mouseenter', _activeEls[i].enter);
                el.removeEventListener('mouseleave', _activeEls[i].leave);
                el.removeEventListener('mousemove', _activeEls[i].move);
                _activeEls.splice(i, 1);
            }
        }
        el.removeAttribute('data-tooltip');
    }

    function isAttached(el) {
        for (var i = 0; i < _activeEls.length; i++) {
            if (_activeEls[i].el === el) return true;
        }
        return false;
    }

    function scan(container) {
        cleanup();
        var els = (container || document).querySelectorAll('[data-tooltip], [data-tip]');
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (isAttached(el)) continue;
            attach(el, el.getAttribute('data-tooltip') || el.getAttribute('data-tip'));
        }
    }

    function init() {
        getEl();
        scan(document);
    }

    function cleanup() {
        for (var i = _activeEls.length - 1; i >= 0; i--) {
            if (!document.body.contains(_activeEls[i].el)) {
                var entry = _activeEls[i];
                entry.el.removeEventListener('mouseenter', entry.enter);
                entry.el.removeEventListener('mouseleave', entry.leave);
                entry.el.removeEventListener('mousemove', entry.move);
                if (_tooltipTarget === entry.el) {
                    hide();
                }
                _activeEls.splice(i, 1);
            }
        }
    }

    window.MonolothTooltip = {
        init: init,
        attach: attach,
        detach: detach,
        scan: scan,
        show: show,
        hide: hide,
        move: move,
        cleanup: cleanup
    };
})();
