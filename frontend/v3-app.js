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
                window.location.href = 'v2.html';
            }
        });
    }

    var wallpaper = null;
    var wallpaperFrame = 0;
    var wallpaperPending = false;

    function getTauriWindow() {
        var tauriWindow = window.__TAURI__ && window.__TAURI__.window;
        if (!tauriWindow || !tauriWindow.getCurrentWindow) return null;
        return tauriWindow.getCurrentWindow();
    }

    function paintWallpaper(monitorWidth, monitorHeight, offsetX, offsetY) {
        var layer = document.getElementById('desktop-illusion');
        if (!layer || !wallpaper) return;

        var scale = Math.max(
            monitorWidth / wallpaper.naturalWidth,
            monitorHeight / wallpaper.naturalHeight
        );
        var backgroundWidth = wallpaper.naturalWidth * scale;
        var backgroundHeight = wallpaper.naturalHeight * scale;
        var cropX = (backgroundWidth - monitorWidth) / 2;
        var cropY = (backgroundHeight - monitorHeight) / 2;

        layer.style.backgroundSize = backgroundWidth + 'px ' + backgroundHeight + 'px';
        layer.style.backgroundPosition =
            (-offsetX - cropX) + 'px ' + (-offsetY - cropY) + 'px';
    }

    function paintWallpaperFromScreen() {
        paintWallpaper(window.screen.width, window.screen.height, window.screenX, window.screenY);
    }

    function applyWallpaperPosition() {
        if (wallpaperPending) return;
        wallpaperPending = true;

        var current = getTauriWindow();
        if (!current || !current.outerPosition || !current.currentMonitor) {
            wallpaperPending = false;
            paintWallpaperFromScreen();
            return;
        }

        Promise.all([current.outerPosition(), current.currentMonitor()]).then(function (values) {
            var position = values[0];
            var monitor = values[1];
            if (!monitor) {
                paintWallpaperFromScreen();
                return;
            }
            var scaleFactor = monitor.scaleFactor || 1;
            paintWallpaper(
                monitor.size.width / scaleFactor,
                monitor.size.height / scaleFactor,
                (position.x - monitor.position.x) / scaleFactor,
                (position.y - monitor.position.y) / scaleFactor
            );
        }).catch(paintWallpaperFromScreen).then(function () {
            wallpaperPending = false;
        });
    }

    function queueWallpaperPosition() {
        if (wallpaperFrame) return;
        wallpaperFrame = window.requestAnimationFrame(function () {
            wallpaperFrame = 0;
            applyWallpaperPosition();
        });
    }

    function loadDesktopWallpaper() {
        var layer = document.getElementById('desktop-illusion');
        if (!layer || !window.monolithApi || !window.monolithApi.get_desktop_wallpaper) return;

        window.monolithApi.get_desktop_wallpaper().then(function (result) {
            if (!result) return;
            if (result.color) {
                layer.style.backgroundColor = result.color;
            }
            if (!result.dataUrl) return;

            var image = new Image();
            image.onload = function () {
                wallpaper = image;
                layer.style.backgroundImage = 'url("' + result.dataUrl + '")';
                applyWallpaperPosition();
            };
            image.src = result.dataUrl;
        }).catch(function () {});
    }

    function wireWallpaperTracking() {
        window.addEventListener('resize', queueWallpaperPosition);

        var current = getTauriWindow();
        if (!current || !current.onMoved) return;

        current.onMoved(queueWallpaperPosition).catch(function () {});
        if (current.onResized) {
            current.onResized(queueWallpaperPosition).catch(function () {});
        }
    }

    function boot(ready) {
        if (!ready) console.error('[v3] monolithApi bridge unavailable');

        readTheme(ready).then(function (saved) {
            window.MonolithTheme.init(saved);

            var ptyInfo = window.monolithApi && window.monolithApi.get_windows_pty_info
                ? window.monolithApi.get_windows_pty_info()
                : Promise.resolve(null);

            return ptyInfo.then(function (info) {
                if (info) window.__monolithWindowsPty = info;
                window.MonolithShell.init();
                loadDesktopWallpaper();
                wireWallpaperTracking();
                wireDevbar();
                wireReturnShortcut();
            });
        });
    }

    waitForBridge(BRIDGE_TIMEOUT_MS, boot);
})();
