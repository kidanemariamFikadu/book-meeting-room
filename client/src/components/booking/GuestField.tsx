/**
 * Adding people to a meeting, in the shape people already know.
 *
 * Type a name or an address. Colleagues are suggested as you type; a complete
 * email address that belongs to nobody here can be added as a guest. Each
 * person added becomes a row you can remove.
 *
 * It replaces a multi-select listbox of existing users, which could not
 * express an external guest at all — the only thing it could send was a user
 * id, so somebody without an account was simply unaddable.
 *
 * Specification: docs/06-email-notifications.md section 1c, BR-N4.
 */

import { Mail, UserPlus, X } from 'lucide-react'
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import type { UserRow } from '../../api/hooks.js'
import { useFieldAria } from '../ui/index.js'
import s from './guests.module.css'

/** One person on the meeting: a colleague by id, or a guest by address. */
export interface Guest {
  userId: string | null
  email: string
  displayName: string | null
}

/** Deliberately permissive: the server is the authority (BR-V2). */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function initialsOf(nameOrEmail: string): string {
  const parts = nameOrEmail.trim().split(/\s+/)
  if (parts.length > 1) {
    return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
  }
  return nameOrEmail.slice(0, 2).toUpperCase()
}

export function GuestField({
  value,
  onChange,
  directory,
  allowExternal,
  organizerEmail,
}: {
  value: Guest[]
  onChange: (next: Guest[]) => void
  directory: UserRow[]
  /** When false, only colleagues may be added (org setting). */
  allowExternal: boolean
  /** Already on the meeting by definition; never offered or added again. */
  organizerEmail: string
}) {
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  /*
   * The id comes from the surrounding <Field>, so its <label> actually
   * labels this input. Minting our own left the combobox named by its
   * PLACEHOLDER — the label said "Guests" and pointed at nothing.
   */
  const fieldAria = useFieldAria() as { id?: string }
  const fallbackId = useId()
  const inputId = fieldAria.id ?? fallbackId
  const listId = `${inputId}-list`
  const inputRef = useRef<HTMLInputElement>(null)

  const taken = useMemo(
    () => new Set([organizerEmail.toLowerCase(), ...value.map(g => g.email.toLowerCase())]),
    [value, organizerEmail],
  )

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return []
    return directory
      .filter(u => !taken.has(u.email.toLowerCase()))
      .filter(u => u.fullName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      .slice(0, 6)
  }, [query, directory, taken])

  const trimmed = query.trim().toLowerCase()
  /*
   * Offer "invite as a guest" only once the address is complete and matches
   * nobody. Offering it while someone is still typing their colleague's name
   * invites a mistyped address onto the meeting.
   */
  const canAddGuest =
    allowExternal &&
    LOOKS_LIKE_EMAIL.test(trimmed) &&
    !taken.has(trimmed) &&
    !directory.some(u => u.email.toLowerCase() === trimmed)

  const options: Array<{ key: string; guest: Guest; isGuest: boolean }> = [
    ...suggestions.map(u => ({
      key: u.id,
      guest: { userId: u.id, email: u.email, displayName: u.fullName },
      isGuest: false,
    })),
    ...(canAddGuest
      ? [{ key: 'guest', guest: { userId: null, email: trimmed, displayName: null }, isGuest: true }]
      : []),
  ]

  const add = (guest: Guest) => {
    onChange([...value, guest])
    setQuery('')
    setHighlighted(0)
    inputRef.current?.focus()
  }

  const remove = (email: string) =>
    onChange(value.filter(g => g.email.toLowerCase() !== email.toLowerCase()))

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlighted(h => Math.min(h + 1, options.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlighted(h => Math.max(h - 1, 0))
    } else if (e.key === 'Enter' || e.key === ',') {
      // Enter and comma both commit, because both are what people type.
      if (options.length === 0) return
      e.preventDefault()
      add(options[Math.min(highlighted, options.length - 1)]!.guest)
    } else if (e.key === 'Backspace' && query === '' && value.length > 0) {
      // Backspace on an empty box removes the last person, as in every other
      // chip field people have used.
      remove(value[value.length - 1]!.email)
    } else if (e.key === 'Escape' && query !== '') {
      e.preventDefault()
      setQuery('')
    }
  }

  return (
    <div className={s.wrap}>
      {value.length > 0 && (
        <ul className={s.list}>
          {value.map(g => (
            <li key={g.email} className={s.guest}>
              <span className={s.avatar} aria-hidden>
                {initialsOf(g.displayName ?? g.email)}
              </span>
              <span className={s.who}>
                <span className={s.name}>{g.displayName ?? g.email}</span>
                {g.displayName && <span className={s.email}>{g.email}</span>}
              </span>
              {/* Said in words, not by colour or position alone (NFR-5). */}
              {g.userId === null && <span className={s.badge}>Guest</span>}
              <button
                type="button"
                className={s.remove}
                onClick={() => remove(g.email)}
                aria-label={`Remove ${g.displayName ?? g.email}`}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className={s.inputRow}>
        <input
          ref={inputRef}
          {...fieldAria}
          id={inputId}
          className={s.input}
          type="text"
          value={query}
          placeholder={allowExternal ? 'Add people or type an email' : 'Add colleagues'}
          autoComplete="off"
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          onChange={e => {
            setQuery(e.target.value)
            setHighlighted(0)
          }}
          onKeyDown={onKeyDown}
        />
      </div>

      {options.length > 0 && (
        <ul className={s.suggestions} id={listId} role="listbox">
          {options.map((o, i) => (
            <li key={o.key}>
              <button
                type="button"
                role="option"
                aria-selected={i === highlighted}
                className={i === highlighted ? `${s.option} ${s.optionActive}` : s.option}
                onMouseEnter={() => setHighlighted(i)}
                onClick={() => add(o.guest)}
              >
                {o.isGuest ? (
                  <>
                    <UserPlus size={15} aria-hidden className={s.optionIcon} />
                    <span>
                      Invite <strong>{o.guest.email}</strong> as a guest
                    </span>
                  </>
                ) : (
                  <>
                    <Mail size={15} aria-hidden className={s.optionIcon} />
                    <span>
                      <strong>{o.guest.displayName}</strong>
                      <span className={s.optionEmail}>{o.guest.email}</span>
                    </span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {/*
        Said once, here, rather than left for the person to discover when the
        save fails.
      */}
      {!allowExternal && (
        <p className={s.note}>
          Only colleagues can be added. An owner can allow outside guests in
          Settings.
        </p>
      )}
    </div>
  )
}
