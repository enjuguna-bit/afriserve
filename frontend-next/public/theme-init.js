(function () {
  // Light is the default (matches the Afriserve apps); dark only when chosen.
  try {
    var storedTheme = localStorage.getItem('ui_theme');
    document.documentElement.setAttribute('data-theme', storedTheme === 'dark' ? 'dark' : 'light');
  } catch (_error) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
