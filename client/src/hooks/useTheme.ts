/**
 * Light, dark, or whatever the operating system says.
 *
 * `tokens.css` has always redefined every colour under `[data-theme='dark']`
 * and `[data-theme='light']`, but nothing in the application ever set that
 * attribute — so the app followed `prefers-color-scheme` and nothing else,
 * and anyone whose machine is in dark mode had no way out. This is the half
 * that was missing.
 *
 * The choice is per BROWSER, not per account: it is about the screen in front
 * of you, and the same person on a laptop and a wall display may reasonably
 * want different answers.
 *
 * Specification: docs/07-ui-screens.md section 2.
 */

import { useCallback, useEffect, useState } from 'react'

export type ThemeChoice = 'light' | 'dark' | 'system'

export const THEME_STORAGE_KEY = 'roombook.theme'

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system'
}

/** What is stored, or 'system' when nothing is. */
export function readStoredTheme(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeChoice(stored) ? stored : 'system'
  } catch {
    // Private browsing, or storage disabled. Following the OS is a perfectly
    // good answer, so this is not worth surfacing.
    return 'system'
  }
}

/**
 * Writes the attribute the stylesheet keys off.
 *
 * 'system' REMOVES the attribute rather than setting a value, which is what
 * lets the `prefers-color-scheme` media query take over again — and means a
 * machine that switches to dark at sunset still follows along.
 */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement
  if (choice === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', choice)
  }

  /*
   * `color-scheme` tells the BROWSER which way round we are, so form controls,
   * scrollbars and the space behind an over-scroll match. Without it a light
   * page chosen on a dark machine still gets dark native controls — in this
   * app, the date picker and the time inputs on the booking dialog.
   */
  root.style.colorScheme = choice === 'system' ? '' : choice
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(readStoredTheme)

  const select = useCallback((next: ThemeChoice) => {
    setChoice(next)
    applyTheme(next)
    try {
      if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
      else localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // The choice still applies for this session; it just will not persist.
    }
  }, [])

  // Applied on mount too, so a tab opened before the inline script existed —
  // or one where storage was written by another tab — ends up consistent.
  useEffect(() => {
    applyTheme(choice)
  }, [choice])

  /*
   * Other tabs. Changing the theme in one window and finding the next one
   * still on the old setting is the kind of small wrongness that makes an app
   * feel unreliable.
   */
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return
      setChoice(isThemeChoice(e.newValue) ? e.newValue : 'system')
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return { choice, select }
}
