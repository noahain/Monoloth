/* Theme state: skin axis + colour-set axis, custom sets, persistence. */

(function () {
    var SKINS = [
        { id: 'solid', name: 'Solid', hint: 'Opaque surfaces. The current look.' },
        { id: 'transparent', name: 'Transparent', hint: 'Solid surfaces at reduced opacity. The desktop shows through.' },
        { id: 'acrylic', name: 'Acrylic', hint: 'Mica-style wallpaper tint with a soft blur and grain.' },
        { id: 'glass', name: 'Glass', hint: 'Frosted v2 glass: light tint, deep blur, hairline edge.' },
        { id: 'aero', name: 'Aero', hint: 'Glossy Vista-era chrome, modernized.' }
    ];

    var BUILTIN_COLORS = [
        {
            id: 'graphite',
            name: 'Graphite',
            tag: 'Built-in',
            swatches: ['#1b1a19', '#202020', '#746e87', '#ffffff']
        }
    ];

    var COLOR_KEYS = ['ink', 'canvas', 'pane', 'raised', 'overlay', 'sunken', 'accent', 'green', 'red', 'warning', 'blue'];
    var COLOR_VARS = {
        ink: '--c-ink',
        canvas: '--c-canvas',
        pane: '--c-pane',
        raised: '--c-raised',
        overlay: '--c-overlay',
        sunken: '--c-sunken',
        accent: '--c-accent',
        green: '--c-accent-green',
        red: '--c-accent-red',
        warning: '--c-accent-warning',
        blue: '--c-accent-blue'
    };

    var FALLBACK_COLORS = {
        ink: '#ffffff',
        canvas: '#1b1a19',
        pane: '#202020',
        raised: '#262626',
        overlay: '#353535',
        sunken: '#141414',
        accent: '#746e87',
        green: '#8ca38e',
        red: '#b57a7a',
        warning: '#c2a06e',
        blue: '#7e93ad'
    };

    var state = {
        skin: 'solid',
        color: 'graphite',
        custom: []
    };

    var draft = null;
    var customStyle = null;
    var draftStyle = null;

    function normalizeHex(value) {
        if (!value) return null;
        value = String(value).trim();

        if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
        if (/^#[0-9a-f]{3}$/i.test(value)) {
            return ('#' + value[1] + value[1] + value[2] + value[2] + value[3] + value[3]).toLowerCase();
        }

        var match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(value);
        if (!match) {
            var context = normalizeHex.context || (normalizeHex.context = document.createElement('canvas').getContext('2d'));
            context.fillStyle = '#000000';
            context.fillStyle = value;
            var normalized = context.fillStyle;
            if (/^#[0-9a-f]{6}$/i.test(normalized)) return normalized.toLowerCase();
            match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(normalized);
        }

        if (!match) return null;
        return '#' + [match[1], match[2], match[3]].map(function (part) {
            return Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, '0');
        }).join('');
    }

    function validateColors(colors) {
        if (!colors || typeof colors !== 'object') return null;

        var normalized = {};
        for (var i = 0; i < COLOR_KEYS.length; i += 1) {
            var key = COLOR_KEYS[i];
            var value = normalizeHex(colors[key]);
            if (!value) return null;
            normalized[key] = value;
        }
        return normalized;
    }

    function luminance(hex) {
        var value = normalizeHex(hex) || '#000000';
        var channels = [1, 3, 5].map(function (start) {
            var channel = parseInt(value.slice(start, start + 2), 16) / 255;
            return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }

    function modeFor(colors) {
        return luminance(colors.canvas) > 0.4 ? 'light' : 'dark';
    }

    function contrastText(color) {
        var value = luminance(color);
        var light = luminance('#f4f4f3');
        var dark = luminance('#141414');
        var onLight = (Math.max(value, light) + 0.05) / (Math.min(value, light) + 0.05);
        var onDark = (Math.max(value, dark) + 0.05) / (Math.min(value, dark) + 0.05);
        return onLight >= onDark ? '#f4f4f3' : '#141414';
    }

    function contrastRatio(first, second) {
        var a = luminance(first);
        var b = luminance(second);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }

    function slug(value) {
        return String(value)
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'set';
    }

    function findSet(id) {
        if (!id) return null;

        for (var i = 0; i < BUILTIN_COLORS.length; i += 1) {
            if (BUILTIN_COLORS[i].id === id) return BUILTIN_COLORS[i];
        }
        for (var j = 0; j < state.custom.length; j += 1) {
            if (state.custom[j].id === id) return state.custom[j];
        }
        return null;
    }

    function findCustom(id) {
        for (var i = 0; i < state.custom.length; i += 1) {
            if (state.custom[i].id === id) return state.custom[i];
        }
        return null;
    }

    function uniqueId(name) {
        var base = 'custom-' + slug(name);
        var id = base;
        var suffix = 2;
        while (findSet(id)) {
            id = base + '-' + suffix;
            suffix += 1;
        }
        return id;
    }

    function validateName(name, excludeId) {
        var trimmed = String(name || '').trim();
        if (!trimmed) return { ok: false, error: 'Give the color set a name.' };
        if (trimmed.length > 60) return { ok: false, error: 'Keep the name under 60 characters.' };

        var lower = trimmed.toLowerCase();
        var all = BUILTIN_COLORS.concat(state.custom);
        for (var i = 0; i < all.length; i += 1) {
            if (all[i].id === excludeId) continue;
            if (all[i].name.toLowerCase() === lower) {
                return { ok: false, error: 'That name is already in use.' };
            }
        }
        return { ok: true, name: trimmed };
    }

    function ensureStyles() {
        if (!customStyle) {
            customStyle = document.createElement('style');
            customStyle.id = 'monolith-custom-colors';
            document.head.appendChild(customStyle);
        }
        if (!draftStyle) {
            draftStyle = document.createElement('style');
            draftStyle.id = 'monolith-draft-colors';
            document.head.appendChild(draftStyle);
        }
    }

    function ruleFor(id, colors) {
        var mode = modeFor(colors);
        var shadow = mode === 'light' ? 'rgb(0 0 0 / 0.18)' : 'rgb(0 0 0 / 0.50)';
        var backdrop = mode === 'light' ? 'rgb(0 0 0 / 0.32)' : 'rgb(0 0 0 / 0.58)';
        var declarations = ['color-scheme:' + mode];

        for (var i = 0; i < COLOR_KEYS.length; i += 1) {
            var key = COLOR_KEYS[i];
            declarations.push(COLOR_VARS[key] + ':' + colors[key]);
        }

        declarations.push('--c-accent-contrast:' + contrastText(colors.accent));
        declarations.push('--c-shadow-color:' + shadow);
        declarations.push('--c-backdrop:' + backdrop);

        return '[data-colors="' + id + '"]{' + declarations.join(';') + '}';
    }

    function buildCustomCss() {
        ensureStyles();
        customStyle.textContent = state.custom.map(function (set) {
            return ruleFor(set.id, set.colors);
        }).join('\n');
    }

    function apply() {
        document.documentElement.dataset.skin = state.skin;
        document.documentElement.dataset.colors = state.color;
    }

    function emit() {
        window.dispatchEvent(new CustomEvent('monolith:themechange', {
            detail: { skin: state.skin, color: state.color }
        }));
    }

    function persist() {
        if (!window.monolithApi || !window.monolithApi.set_config) return;
        window.monolithApi.set_config('theme', {
            skin: state.skin,
            color: state.color,
            custom: state.custom
        });
    }

    function sanitizeSet(raw) {
        if (!raw || typeof raw !== 'object') return null;
        var name = String(raw.name || '').trim();
        var colors = validateColors(raw.colors);
        var id = String(raw.id || '');

        if (!name || !colors) return null;
        if (!/^custom-[a-z0-9-]+$/.test(id)) return null;
        return { id: id, name: name, colors: colors };
    }

    function applySaved(raw) {
        if (!raw || typeof raw !== 'object') return;

        if (SKINS.some(function (skin) { return skin.id === raw.skin; })) {
            state.skin = raw.skin;
        }

        if (Array.isArray(raw.custom)) {
            var seenIds = {};
            var seenNames = {};

            raw.custom.forEach(function (entry) {
                var set = sanitizeSet(entry);
                if (!set) return;
                if (seenIds[set.id] || seenNames[set.name.toLowerCase()]) return;
                seenIds[set.id] = true;
                seenNames[set.name.toLowerCase()] = true;
                state.custom.push(set);
            });
        }

        if (findSet(raw.color)) {
            state.color = raw.color;
        }
    }

    function readCurrentColors() {
        var styles = getComputedStyle(document.documentElement);
        var colors = {};

        for (var i = 0; i < COLOR_KEYS.length; i += 1) {
            var key = COLOR_KEYS[i];
            colors[key] = normalizeHex(styles.getPropertyValue(COLOR_VARS[key]).trim()) || FALLBACK_COLORS[key];
        }
        return colors;
    }

    function setSkin(id) {
        var exists = SKINS.some(function (skin) { return skin.id === id; });
        if (!exists) return false;

        state.skin = id;
        apply();
        persist();
        emit();
        return true;
    }

    function setColor(id) {
        if (!findSet(id)) return false;

        state.color = id;
        apply();
        persist();
        emit();
        return true;
    }

    function previewColors(colors) {
        var normalized = validateColors(colors);
        if (!normalized) return false;

        draft = normalized;
        ensureStyles();
        draftStyle.textContent = ruleFor('__draft', normalized);
        document.documentElement.dataset.colors = '__draft';
        return true;
    }

    function cancelPreview() {
        draft = null;
        if (draftStyle) draftStyle.textContent = '';
        apply();
    }

    function saveColorSet(definition) {
        definition = definition || {};

        var colors = validateColors(definition.colors);
        if (!colors) return { ok: false, error: 'Every color needs a valid hex value.' };

        var custom = definition.id ? findCustom(definition.id) : null;
        if (definition.id && !custom) return { ok: false, error: 'That color set no longer exists.' };

        var nameCheck = validateName(definition.name, custom ? custom.id : null);
        if (!nameCheck.ok) return nameCheck;

        var set = {
            id: custom ? custom.id : uniqueId(nameCheck.name),
            name: nameCheck.name,
            colors: colors
        };

        if (custom) {
            state.custom[state.custom.indexOf(custom)] = set;
        } else {
            state.custom.push(set);
        }

        draft = null;
        if (draftStyle) draftStyle.textContent = '';
        state.color = set.id;

        buildCustomCss();
        apply();
        persist();
        emit();
        return { ok: true, set: set };
    }

    function deleteColorSet(id) {
        var custom = findCustom(id);
        if (!custom) return false;

        state.custom.splice(state.custom.indexOf(custom), 1);
        if (state.color === id) state.color = 'graphite';

        draft = null;
        if (draftStyle) draftStyle.textContent = '';
        buildCustomCss();
        apply();
        persist();
        emit();
        return true;
    }

    function getSkins() {
        return SKINS.slice();
    }

    function getColorSets() {
        var sets = BUILTIN_COLORS.map(function (set) {
            return {
                id: set.id,
                name: set.name,
                tag: set.tag,
                swatches: set.swatches.slice(),
                builtin: true
            };
        });

        state.custom.forEach(function (set) {
            sets.push({
                id: set.id,
                name: set.name,
                tag: 'Custom',
                swatches: [set.colors.canvas, set.colors.pane, set.colors.accent, set.colors.ink],
                colors: set.colors,
                builtin: false
            });
        });

        return sets;
    }

    function getState() {
        return {
            skin: state.skin,
            color: state.color,
            custom: state.custom.slice()
        };
    }

    function init(raw) {
        state = { skin: 'solid', color: 'graphite', custom: [] };
        applySaved(raw);
        buildCustomCss();
        draft = null;
        if (draftStyle) draftStyle.textContent = '';
        apply();
    }

    window.MonolithTheme = {
        init: init,
        getSkins: getSkins,
        getColorSets: getColorSets,
        getState: getState,
        setSkin: setSkin,
        setColor: setColor,
        readCurrentColors: readCurrentColors,
        previewColors: previewColors,
        cancelPreview: cancelPreview,
        saveColorSet: saveColorSet,
        deleteColorSet: deleteColorSet,
        contrastRatio: contrastRatio
    };
})();
