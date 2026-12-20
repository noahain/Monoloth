(function () {
    if (window.top !== window) return;
    if (window.__monolothInstalled) return;

    var state = {
        console: [],
        network: [],
        refs: new Map(),
        refSeq: 0,
        historySeq: 0,
        historyKind: '',
        lastPopAt: 0,
        lastUrl: location.href,
        menuToken: '',
        menuSelection: ''
    };
    Object.defineProperty(window, '__monolothInstalled', { value: true, configurable: false });
    Object.defineProperty(window, '__monoloth', { value: state, configurable: false });

    var menuConfig = window.__MONOLOTH_MENU__ || null;
    try {
        delete window.__MONOLOTH_MENU__;
    } catch (_) {}

    function notifyMenu(path, query) {
        if (!menuConfig || !menuConfig.scheme || !menuConfig.host || !path) return;
        var url = menuConfig.scheme + '://' + menuConfig.host + path + (query ? '?' + query : '');
        try {
            window.location.assign(url);
        } catch (_) {
            window.location.href = url;
        }
    }

    try {
        window.addEventListener('pointerdown', function (event) {
            try {
                if (event.button !== 2) return;
                notifyMenu(menuConfig && menuConfig.preparePath, '');
            } catch (_) {}
        }, true);
    } catch (_) {}

    try {
        window.addEventListener('contextmenu', function (event) {
            try {
                if (event.defaultPrevented) return;
                event.preventDefault();
                var selection = String((window.getSelection && window.getSelection().toString()) || '').slice(0, 200000);
                var token = '';
                if (selection) {
                    token = String(Date.now()) + '-' + String(Math.random()).slice(2);
                    state.menuSelection = selection;
                    state.menuToken = token;
                } else {
                    state.menuSelection = '';
                    state.menuToken = '';
                }
                var x = Math.max(0, Number(event.clientX) || 0);
                var y = Math.max(0, Number(event.clientY) || 0);
                var query = '';
                if (menuConfig && menuConfig.query) {
                    query = menuConfig.query.x + '=' + encodeURIComponent(String(x))
                        + '&' + menuConfig.query.y + '=' + encodeURIComponent(String(y))
                        + '&' + menuConfig.query.token + '=' + encodeURIComponent(token);
                }
                notifyMenu(menuConfig && menuConfig.menuPath, query);
            } catch (_) {}
        }, true);
    } catch (_) {}

    function push(list, item, limit) {
        try {
            list.push(item);
            if (list.length > limit) list.splice(0, list.length - limit);
        } catch (_) {}
    }

    function textOf(args) {
        var parts = [];
        for (var i = 0; i < args.length; i += 1) {
            var value = args[i];
            if (typeof value === 'string') {
                parts.push(value);
            } else {
                try {
                    parts.push(JSON.stringify(value));
                } catch (_) {
                    parts.push(String(value));
                }
            }
        }
        return parts.join(' ');
    }

    try {
        ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
            var original = console[level];
            console[level] = function () {
                try {
                    push(state.console, { level: level, time: Date.now(), text: textOf(arguments) }, 500);
                } catch (_) {}
                return original.apply(console, arguments);
            };
        });
    } catch (_) {}

    try {
        window.addEventListener('error', function (event) {
            try {
                var message = String(event.message || 'Script error');
                if (event.filename) message += ' (' + event.filename + ':' + event.lineno + ')';
                push(state.console, { level: 'error', time: Date.now(), text: message }, 500);
            } catch (_) {}
        });
        window.addEventListener('unhandledrejection', function (event) {
            try {
                var reason = event.reason;
                var text = reason && reason.stack ? String(reason.stack) : String(reason);
                push(state.console, { level: 'error', time: Date.now(), text: 'Unhandled rejection: ' + text }, 500);
            } catch (_) {}
        });
    } catch (_) {}

    try {
        function recordHistory(kind) {
            try {
                if (location.href !== state.lastUrl) {
                    state.lastUrl = location.href;
                    state.historySeq += 1;
                    state.historyKind = kind;
                }
            } catch (_) {}
        }
        var originalPushState = history.pushState;
        var originalReplaceState = history.replaceState;
        history.pushState = function () {
            var result = originalPushState.apply(history, arguments);
            recordHistory('push');
            return result;
        };
        history.replaceState = function () {
            var result = originalReplaceState.apply(history, arguments);
            recordHistory('replace');
            return result;
        };
        window.addEventListener('popstate', function () {
            state.lastPopAt = Date.now();
            recordHistory('pop');
        });
        window.addEventListener('hashchange', function () {
            recordHistory(Date.now() - state.lastPopAt < 250 ? 'pop' : 'push');
        });
    } catch (_) {}

    try {
        var originalFetch = window.fetch;
        if (typeof originalFetch === 'function') {
            window.fetch = function (input, init) {
                var method = (init && init.method) || (input && input.method) || 'GET';
                var url = typeof input === 'string' ? input : (input && input.url) || String(input);
                var started = Date.now();
                return originalFetch.apply(this, arguments).then(function (response) {
                    try {
                        push(state.network, {
                            method: String(method).toUpperCase(),
                            url: String(url),
                            status: response.status,
                            durationMs: Date.now() - started,
                            failed: false
                        }, 300);
                    } catch (_) {}
                    return response;
                }, function (error) {
                    try {
                        push(state.network, {
                            method: String(method).toUpperCase(),
                            url: String(url),
                            status: 0,
                            durationMs: Date.now() - started,
                            failed: true
                        }, 300);
                    } catch (_) {}
                    throw error;
                });
            };
        }
        var XHR = window.XMLHttpRequest;
        if (XHR && XHR.prototype) {
            var open = XHR.prototype.open;
            var send = XHR.prototype.send;
            XHR.prototype.open = function (method, url) {
                this.__monolothMethod = String(method).toUpperCase();
                this.__monolothUrl = String(url);
                return open.apply(this, arguments);
            };
            XHR.prototype.send = function () {
                var xhr = this;
                var started = Date.now();
                try {
                    xhr.addEventListener('loadend', function () {
                        push(state.network, {
                            method: xhr.__monolothMethod || 'GET',
                            url: xhr.__monolothUrl || '',
                            status: xhr.status || 0,
                            durationMs: Date.now() - started,
                            failed: xhr.status === 0
                        }, 300);
                    });
                } catch (_) {}
                return send.apply(this, arguments);
            };
        }
    } catch (_) {}
})();
