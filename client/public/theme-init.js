// Sets <html data-theme> before the first paint so the page never flashes the
// wrong theme. A file, not an inline script, so the CSP can stay `script-src 'self'`.
// Same storage key and logic as src/lib/theme.ts.
(function () {
  var preference;
  try {
    // eslint-disable-next-line no-restricted-properties -- theme preference only, never tokens
    preference = window.localStorage.getItem('dm-theme');
  } catch {
    preference = null;
  }
  var dark =
    preference === 'dark' ||
    (preference !== 'light' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
