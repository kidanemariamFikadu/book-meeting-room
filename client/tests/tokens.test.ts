/**
 * The design tokens, as a contract.
 *
 * These exist because of a bug that hid for months: the dark palette was
 * written twice — once in a `prefers-color-scheme` block and once under
 * `[data-theme='dark']` — and the two drifted apart by SIXTEEN tokens,
 * including every badge background and all ten room hues. Nothing caught it,
 * because nothing could set `data-theme`, so the second copy was dead code
 * until the appearance menu went in and made it live.
 *
 * The duplication is gone. This is what stops it coming back.
 *
 * Specification: docs/07-ui-screens.md section 2.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const css = readFileSync(path.resolve(here, '../src/styles/tokens.css'), 'utf8')

/** The token names declared inside a block, given its opening selector. */
function tokensIn(selector: string): Set<string> {
  const start = css.indexOf(selector)
  if (start < 0) throw new Error(`No block found for ${selector}`)

  // Walk braces so a nested rule cannot end the block early.
  let depth = 0
  let i = css.indexOf('{', start)
  const open = i
  for (; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) break
  }
  const body = css.slice(open, i)
  return new Set(body.match(/--[a-z0-9-]+(?=\s*:)/g) ?? [])
}

const light = tokensIn(':root {')
const dark = tokensIn(":root[data-theme='dark']")

describe('design tokens', () => {
  it('defines a light palette and a dark one', () => {
    expect(light.size).toBeGreaterThan(30)
    expect(dark.size).toBeGreaterThan(30)
  })

  /*
   * The one that would have caught the original bug. A token present in light
   * and missing from dark does not fall back to something sensible — it keeps
   * its LIGHT value while everything around it goes dark, which is how badges
   * ended up with dark text on a light background.
   */
  it('redefines every colour token in dark mode', () => {
    const colourTokens = [...light].filter(
      t => t.startsWith('--color-') || t.startsWith('--room-') || t.startsWith('--shadow-'),
    )
    const missing = colourTokens.filter(t => !dark.has(t))

    expect(missing.join('\n'), 'colour tokens defined in light but not in dark').toBe('')
  })

  it('introduces no dark-only colour token, which nothing would define in light', () => {
    const extra = [...dark].filter(t => !light.has(t))
    expect(extra.join('\n'), 'tokens defined in dark but not in light').toBe('')
  })

  /*
   * There must be exactly ONE dark palette. A second copy is the shape the
   * original bug took, whether it arrives as a media query or another
   * selector.
   */
  it('keeps the dark palette in a single place', () => {
    const darkBlocks = css.match(/:root\[data-theme='dark'\]\s*\{/g) ?? []
    expect(darkBlocks).toHaveLength(1)

    // No colour-scheme media query: "match system" is resolved in JavaScript
    // precisely so the stylesheet does not need a second copy.
    const declarations = css.match(/@media[^{]*prefers-color-scheme[^{]*\{/g) ?? []
    expect(declarations, 'a colour-scheme media query is a second dark palette').toHaveLength(0)
  })

  it('does not let dark mode leak into the default, which must be light', () => {
    // The light tokens live on :root with no media query above them, so a
    // dark machine gets light until someone chooses otherwise.
    expect(css.indexOf(':root {')).toBeLessThan(css.indexOf(":root[data-theme='dark']"))
    expect(css).not.toContain(":root:not([data-theme='light'])")
  })
})

/*
 * A primitive that reads a token nobody defined silently falls back to the
 * property's initial value: a transparent border, a zero radius. Nothing
 * fails; it just looks wrong in one theme. So every `var(--name)` in the
 * primitives' stylesheet must name a token that exists.
 */
describe('the UI primitives stylesheet', () => {
  const primitives = readFileSync(
    path.resolve(here, '../src/components/ui/ui.module.css'),
    'utf8',
  )

  it('uses only tokens that tokens.css defines', () => {
    const used = new Set([...primitives.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]!))
    const undefinedTokens = [...used].filter(t => !light.has(t))
    expect(undefinedTokens.join('\n'), 'var() names with no definition').toBe('')
  })
})

describe('sizing tokens', () => {
  it('defines the control height, tap target and radii the primitives rely on', () => {
    for (const t of [
      '--control-height',
      '--control-height-sm',
      '--tap-target',
      '--radius-xl',
      '--radius-pill',
      '--text-xl',
    ]) {
      expect(light.has(t), `${t} missing from :root`).toBe(true)
    }
  })

  it('keeps the tap target at least 44px, the floor the mobile suite asserts', () => {
    const m = css.match(/--tap-target:\s*([\d.]+)rem/)
    expect(Number(m?.[1]) * 16).toBeGreaterThanOrEqual(44)
  })
})
