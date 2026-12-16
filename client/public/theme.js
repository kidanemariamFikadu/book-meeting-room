/*
 * Applies the saved theme before the first paint.
 *
 * LIGHT is the default. With no stored choice there is nothing to do: the
 * light tokens live on `:root`, so the page is light however the operating
 * system is set. Dark only ever arrives from a choice made in the account
 * menu — 'dark', or 'system' on a dark machine.
 *
 * 'system' is RESOLVED here rather than left to CSS, so `data-theme` is
 * always a concrete 'light' or 'dark' and the stylesheet needs only one dark
 * palette. Must stay in step with applyTheme() in src/hooks/useTheme.ts.
 *
 * A separate file rather than an inline <script>, because the Content
 * Security Policy is `script-src 'self'` with no `unsafe-inline` — an inline
 * block would be blocked in production, and the flash this prevents would
 * come back only once deployed.
 */
;(function () {
  try {
    var choice = localStorage.getItem('book-meeting-room.theme')
    if (choice !== 'light' && choice !== 'dark' && choice !== 'system') return

    var resolved = choice
    if (choice === 'system') {
      resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.style.colorScheme = resolved
  } catch (e) {
    /* Storage or matchMedia unavailable: light, which is the default anyway. */
  }
})()
