/**
 * The UI primitives added for the interface upgrade (docs/17-ui-upgrade-plan.md).
 *
 * Rendered to static markup in plain Node: that is enough to pin the things
 * that matter most here, which are the ARIA attributes and the text. Keyboard
 * behaviour and focus are covered by the end-to-end suite once a screen uses
 * the component; there is deliberately no DOM library in this project.
 */

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  Avatar,
  Chip,
  Segmented,
  StatusPill,
  Tabs,
  avatarTone,
  initialsOf,
  tabPanelProps,
} from '../src/components/ui/index.js'

const noop = () => undefined

describe('Chip', () => {
  it('exposes its state as aria-pressed, off by default', () => {
    expect(renderToStaticMarkup(<Chip>6+ people</Chip>)).toContain('aria-pressed="false"')
    expect(renderToStaticMarkup(<Chip selected>6+ people</Chip>)).toContain('aria-pressed="true"')
  })

  it('is a real button that does not submit a form', () => {
    expect(renderToStaticMarkup(<Chip>x</Chip>)).toMatch(/^<button[^>]*type="button"/)
  })
})

describe('Segmented', () => {
  const html = renderToStaticMarkup(
    <Segmented
      label="Length"
      value="1h"
      onChange={noop}
      options={[
        { value: '30m', label: '30 min' },
        { value: '1h', label: '1 hour' },
      ]}
    />,
  )

  it('is a labelled group', () => {
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Length"')
  })

  it('marks only the current option as pressed', () => {
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-pressed="true"[^>]*>1 hour</)
  })
})

describe('Tabs', () => {
  const tabs = [
    { id: 'upcoming', label: 'Upcoming', count: 4 },
    { id: 'past', label: 'Past' },
  ]
  const html = renderToStaticMarkup(
    <Tabs label="Bookings" idPrefix="bk" tabs={tabs} value="upcoming" onChange={noop} />,
  )

  it('uses the tab pattern', () => {
    expect(html).toContain('role="tablist"')
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Bookings"')
  })

  it('makes only the selected tab a Tab stop', () => {
    expect(html).toMatch(/aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-selected="true"/)
    expect(html.match(/tabindex="-1"/g)).toHaveLength(1)
  })

  it('shows a count when given one, and not otherwise', () => {
    expect(html).toContain('>4<')
    expect(html.match(/<span/g)).toHaveLength(1)
  })

  it('ties each tab to the panel, and the panel back to the active tab', () => {
    expect(html).toContain('aria-controls="bk-panel"')
    expect(html).toContain('id="bk-tab-upcoming"')

    const panel = tabPanelProps('bk', 'past')
    expect(panel).toMatchObject({
      role: 'tabpanel',
      id: 'bk-panel',
      'aria-labelledby': 'bk-tab-past',
    })
  })
})

describe('Avatar', () => {
  it('derives initials from the first and last word', () => {
    expect(initialsOf('Alice Lemma')).toBe('AL')
    expect(initialsOf('  hanna   tesfaye  ')).toBe('HT')
    expect(initialsOf('Dawit Kebede Abebe')).toBe('DA')
    expect(initialsOf('Selam')).toBe('S')
    expect(initialsOf('   ')).toBe('?')
  })

  it('gives the same name the same tint, always within the palette', () => {
    expect(avatarTone('Alice Lemma')).toBe(avatarTone('Alice Lemma'))
    for (const name of ['A', 'Bob', 'Hanna Tesfaye', 'Yonas M.', '']) {
      expect([0, 1, 2, 3]).toContain(avatarTone(name))
    }
  })

  it('is hidden from assistive technology, because the name is printed beside it', () => {
    const html = renderToStaticMarkup(<Avatar name="Alice Lemma" />)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('>AL<')
  })
})

describe('StatusPill', () => {
  it('always carries its words', () => {
    expect(renderToStaticMarkup(<StatusPill tone="success">Free now</StatusPill>)).toContain(
      'Free now',
    )
  })
})
