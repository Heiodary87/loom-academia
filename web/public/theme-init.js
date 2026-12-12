/* global window, localStorage, document */
(function () {
  try {
    var saved = localStorage.getItem('loom_theme');
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'dark' || (!saved && prefersDark)) {
      document.documentElement.classList.add('dark');
    }
  } catch {
    return;
  }
})();
