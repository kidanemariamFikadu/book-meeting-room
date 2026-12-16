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

export const THEME_STORAGE_KEY = 'book-meeting-room.theme'

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system'
}

/**
 * What is stored, or 'light' when nothing is.
 *
 * LIGHT is the default, not the operating system's preference. Dark is a
 * choice made here, never one inherited from the machine.
 */
export function readStoredTheme(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return isThemeChoice(stored) ? stored : 'light'
  } catch {
    // Private browsing, or storage disabled. Light is the default anyway.
    return 'light'
  }
}

/** Whether the machine is asking for dark. */
export function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

/** A choice turned into the one of two palettes that actually exists. */
export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return choice
}

/**
 * Writes the attribute the stylesheet keys off.
 *
 * 'system' is RESOLVED here rather than handed to CSS, so `data-theme` is
 * always a concrete 'light' or 'dark'. That is what lets the stylesheet hold
 * a single dark palette instead of one for the media query and one for the
 * explicit choice — two copies that had already drifted apart by sixteen
 * tokens before anyone could see it.
 */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement
  const resolved = resolveTheme(choice)
  root.setAttribute('data-theme', resolved)

  /*
   * `color-scheme` tells the BROWSER which way round we are, so form controls,
   * scrollbars and the space behind an over-scroll match. Without it a light
   * page on a dark machine still gets dark native controls — in this app, the
   * date picker and the time inputs on the booking dialog.
   *
   */
  root.style.colorScheme = resolved
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(readStoredTheme)

  const select = useCallback((next: ThemeChoice) => {
    setChoice(next)
    applyTheme(next)
    try {
      // Stored even for 'system', because it is now a deliberate choice to
      // follow the machine rather than the absence of one.
      localStorage.setItem(THEME_STORAGE_KEY, next)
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
   * While following the machine, follow it as it changes — a laptop that
   * darkens at sunset should take the app with it, without a reload.
   */
  useEffect(() => {
    if (choice !== 'system') return
    let media: MediaQueryList
    try {
      media = window.matchMedia('(prefers-color-scheme: dark)')
    } catch {
      return
    }
    const onChange = () => applyTheme('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [choice])

  /*
   * Other tabs. Changing the theme in one window and finding the next one
   * still on the old setting is the kind of small wrongness that makes an app
   * feel unreliable.
   */
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return
      setChoice(isThemeChoice(e.newValue) ? e.newValue : 'light')
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return { choice, select }
}
