/* Minimal toast host. The markup and `.toast` styles already exist. */

(function () {
    function show(message) {
        var host = document.getElementById('toasts');
        if (!host) {
            console.warn('[v3] toast host missing');
            return;
        }

        var toast = document.createElement('div');
        toast.className = 'toast';

        var text = document.createElement('span');
        text.className = 'toast__msg';
        text.textContent = message;
        toast.appendChild(text);

        host.appendChild(toast);
        window.setTimeout(function () { toast.remove(); }, 4500);
    }

    window.MonolithToast = { show: show };
})();
