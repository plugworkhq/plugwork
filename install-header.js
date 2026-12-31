(function () {
  var btn = document.getElementById('install-header-btn');
  if (!btn) return;
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone;
  if (standalone) { btn.style.display = 'none'; return; }
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
  });
  btn.addEventListener('click', function (event) {
    if (!deferredPrompt) return;
    event.preventDefault();
    try {
      deferredPrompt.prompt();
    } catch (e) {
      deferredPrompt = null;
      window.location.hash = 'install-card';
      return;
    }
    if (deferredPrompt.userChoice) {
      deferredPrompt.userChoice.then(function (choice) {
        if (choice && choice.outcome === 'accepted') btn.style.display = 'none';
        deferredPrompt = null;
      });
    } else {
      deferredPrompt = null;
    }
  });
  window.addEventListener('appinstalled', function () {
    btn.style.display = 'none';
    deferredPrompt = null;
  });
})();
