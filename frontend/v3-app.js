/* v3 shell bootstrap — Phase 1.
   Loads config, initialises the theme engine, wires the devbar.
   Window chrome, groups, and surfaces arrive in later phases. */

(function () {
    var BRIDGE_TIMEOUT_MS = 5000;

    function waitForBridge(timeoutMs, callback) {
        var started = Date.now();

        (function poll() {
            if (window.monolithApi) return callback(true);
            if (Date.now() - started > timeoutMs) return callback(false);
            window.setTimeout(poll, 25);
        })();
    }

    function readTheme(ready) {
        if (!ready) return Promise.resolve(null);
        return Promise.resolve(window.monolithApi.get_config('theme')).catch(function () {
            return null;
        });
    }

    function fillSelect(select, items, active) {
        select.textContent = '';
        items.forEach(function (item) {
            var option = document.createElement('option');
            option.value = item.id;
            option.textContent = item.name;
            select.appendChild(option);
        });
        select.value = active;
    }

    function wireDevbar() {
        var skinSelect = document.getElementById('skin-switch');
        var colorSelect = document.getElementById('color-switch');
        if (!skinSelect || !colorSelect) return;

        var state = window.MonolithTheme.getState();
        fillSelect(skinSelect, window.MonolithTheme.getSkins(), state.skin);
        fillSelect(colorSelect, window.MonolithTheme.getColorSets(), state.color);

        skinSelect.addEventListener('change', function () {
            window.MonolithTheme.setSkin(skinSelect.value);
        });

        colorSelect.addEventListener('change', function () {
            window.MonolithTheme.setColor(colorSelect.value);
        });
    }

    function wireReturnShortcut() {
        document.addEventListener('keydown', function (e) {
            if (e.ctrlKey && e.shiftKey && e.altKey && (e.key === 'b' || e.key === 'B')) {
                e.preventDefault();
                window.location.href = 'index.html';
            }
        });
    }

    function boot(ready) {
        if (!ready) console.error('[v3] monolithApi bridge unavailable');

        readTheme(ready).then(function (saved) {
            window.MonolithTheme.init(saved);
            window.MonolithShell.init();
            wireDevbar();
            wireReturnShortcut();
        });
    }

    waitForBridge(BRIDGE_TIMEOUT_MS, boot);
})();
