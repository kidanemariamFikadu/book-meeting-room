/*
 * Applies the saved theme before the first paint.
 *
 * A separate file rather than an inline <script>, because the Content
 * Security Policy is `script-src 'self'` with no `unsafe-inline` — an inline
 * block would simply be blocked in production, and the flash it exists to
 * prevent would come back only once the app was deployed. Keeping a CSP hash
 * in step with the script by hand would be worse.
 *
 * Loaded synchronously in <head> so it runs before anything renders: doing
 * this in a React component means painting the system colours first and then
 * snapping to the chosen ones.
 *
 * Must stay in step with applyTheme() in src/hooks/useTheme.ts.
 */
;(function () {
  try {
    var t = localStorage.getItem('roombook.theme')
    if (t === 'light' || t === 'dark') {
      document.documentElement.setAttribute('data-theme', t)
      document.documentElement.style.colorScheme = t
    }
  } catch (e) {
    /* Storage blocked or unavailable: fall through to the system preference. */
  }
})()
