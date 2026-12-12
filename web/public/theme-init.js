/* global window, localStorage, document */
(function () {
  try {
    var saved = localStorage.getItem('loom_theme');
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'dark' || (!saved && prefersDark)) {
      document.documentElement.classList.add('dark');
    }
  } catch {
    // Ignore storage access restrictions
  }

  try {
    var fontLink = document.getElementById('loom-google-fonts');
    if (fontLink) {
      if (fontLink.sheet) {
        fontLink.media = 'all';
      } else {
        fontLink.addEventListener('load', function () {
          fontLink.media = 'all';
        });
      }
    }
  } catch {
    return;
  }
})();
