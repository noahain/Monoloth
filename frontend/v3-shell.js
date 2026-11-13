/* v3 shell — Phase 2.
   Band, collapse, window controls, fixture tabs.
   Phase 3 replaces renderFixtureTabs with the group model. */

(function () {
    var state = { collapsed: false };
    var lead, slot, work, app, groupBar, tabsEl, indicator, stageEmpty;

    function cache() {
        lead = document.querySelector('.sidebar__lead');
        slot = document.getElementById('collapse-slot');
        work = document.getElementById('work');
        app = document.getElementById('app');
        groupBar = document.getElementById('group-bar-1');
        tabsEl = document.getElementById('tabs-1');
        indicator = document.getElementById('tab-indicator-1');
        stageEmpty = document.getElementById('stage-empty');
    }

    function moveIndicator() {
        var active = tabsEl && tabsEl.querySelector('.tab.is-active');
        if (!active || !indicator) return;
        indicator.style.width = active.offsetWidth + 'px';
        indicator.style.left = active.offsetLeft + 'px';
    }

    function setCollapsed(next) {
        state.collapsed = next;
        work.classList.toggle('is-collapsed', next);
        app.classList.toggle('is-collapsed', next);
        slot.classList.toggle('is-detached', next);

        /* Keep the toggle in the DOM exactly once. The lead is the
           resting home; the first group's strip is the detached home. */
        var home = next ? groupBar : lead;
        if (slot.parentNode !== home) {
            home.insertBefore(slot, home.firstChild);
        }
    }

    function toggleCollapsed() {
        setCollapsed(!state.collapsed);
    }

    /* PHASE 3: delete this fixture and let groups.js render tabs. */
    function renderFixtureTabs() {
        var names = ['Terminal', 'Agent'];

        names.forEach(function (name, index) {
            var tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'tab' + (index === 0 ? ' is-active' : '');
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', index === 0 ? 'true' : 'false');

            var label = document.createElement('span');
            label.className = 'tab__label';
            label.textContent = name;
            tab.appendChild(label);

            tab.addEventListener('click', function () {
                Array.prototype.forEach.call(tabsEl.querySelectorAll('.tab'), function (el) {
                    el.classList.remove('is-active');
                    el.setAttribute('aria-selected', 'false');
                });
                tab.classList.add('is-active');
                tab.setAttribute('aria-selected', 'true');
                moveIndicator();
            });

            tabsEl.appendChild(tab);
        });

        if (stageEmpty) stageEmpty.hidden = true;
        requestAnimationFrame(moveIndicator);
    }

    function wireWindowControls() {
        var min = document.getElementById('btn-min');
        var max = document.getElementById('btn-max');
        var close = document.getElementById('btn-close');

        if (min) min.addEventListener('click', function () {
            window.monolithApi.minimize_window().catch(function () {});
        });
        if (max) max.addEventListener('click', function () {
            window.monolithApi.toggle_maximize_window().catch(function () {});
        });
        if (close) close.addEventListener('click', function () {
            window.monolithApi.close_window().catch(function () {});
        });
    }

    function wireTrailStubs() {
        ['btn-palette', 'btn-settings'].forEach(function (id) {
            var button = document.getElementById(id);
            if (!button) return;
            button.addEventListener('click', function () {
                console.info('[v3] ' + id + ' arrives in Phase 5');
            });
        });
    }

    function init() {
        cache();
        if (!work || !slot || !groupBar) {
            console.error('[v3] shell markup incomplete');
            return;
        }

        document.getElementById('btn-sidebar').addEventListener('click', toggleCollapsed);
        wireWindowControls();
        wireTrailStubs();
        renderFixtureTabs();

        window.addEventListener('resize', function () {
            requestAnimationFrame(moveIndicator);
        });
    }

    window.MonolithShell = {
        init: init,
        setCollapsed: setCollapsed,
        isCollapsed: function () { return state.collapsed; }
    };
})();
