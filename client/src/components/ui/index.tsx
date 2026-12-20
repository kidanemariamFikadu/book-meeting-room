/**
 * UI primitives.
 *
 * Anything involving focus management or ARIA is built on Radix rather than
 * hand-rolled — a focus trap written from scratch is how accessibility bugs
 * ship. Everything else is a thin, typed wrapper over a real HTML element, so
 * keyboard behaviour and form semantics come for free.
 *
 * Specification: docs/07-ui-screens.md section 7.
 */

import * as Dialog from '@radix-ui/react-dialog'
import { AlertCircle, Check, Info, Loader2, X } from 'lucide-react'
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'

import s from './ui.module.css'

const cx = (...parts: Array<string | false | undefined | null>) => parts.filter(Boolean).join(' ')

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  loading?: boolean
  size?: 'sm' | 'md'
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', loading = false, size = 'md', children, className, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cx(s.button, s[variant], size === 'sm' && s.sm, className)}
      // A loading button must not be clickable twice; this is what stops a
      // double-click creating two of something.
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Loader2 className={s.spin} size={15} aria-hidden />}
      {children}
    </button>
  )
})

// ---------------------------------------------------------------------------
// Form field
// ---------------------------------------------------------------------------

interface FieldContextValue {
  id: string
  errorId: string
  hintId: string
  hasError: boolean
  hasHint: boolean
}

const FieldContext = createContext<FieldContextValue | null>(null)

export interface FieldProps {
  label: string
  error?: string
  hint?: ReactNode
  required?: boolean
  children: ReactNode
  className?: string
}

/**
 * Wires a real `<label>` to its control and announces errors.
 *
 * The error is tied with `aria-describedby` and marked `role="alert"`, so a
 * screen reader hears it when it appears rather than only on focus.
 */
export function Field({ label, error, hint, required, children, className }: FieldProps) {
  const base = useId()
  const ctx = useMemo<FieldContextValue>(
    () => ({
      id: base,
      errorId: `${base}-error`,
      hintId: `${base}-hint`,
      hasError: Boolean(error),
      hasHint: Boolean(hint),
    }),
    [base, error, hint],
  )

  return (
    <div className={cx(s.field, className)}>
      <label className={s.label} htmlFor={base}>
        {label}
        {required && (
          <span className={s.required} aria-hidden>
            {' '}
            *
          </span>
        )}
      </label>
      <FieldContext.Provider value={ctx}>{children}</FieldContext.Provider>
      {hint && !error && (
        <p className={s.hint} id={ctx.hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className={s.error} id={ctx.errorId} role="alert">
          <AlertCircle size={13} aria-hidden /> {error}
        </p>
      )}
    </div>
  )
}

export function useFieldAria() {
  const ctx = useContext(FieldContext)
  if (!ctx) return {}
  const describedBy = [ctx.hasError ? ctx.errorId : null, ctx.hasHint ? ctx.hintId : null]
    .filter(Boolean)
    .join(' ')
  return {
    id: ctx.id,
    'aria-invalid': ctx.hasError || undefined,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
  }
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cx(s.input, className)} {...useFieldAria()} {...rest} />
  },
)

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return (
      <textarea ref={ref} className={cx(s.input, s.textarea, className)} {...useFieldAria()} {...rest} />
    )
  },
)

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...rest }, ref) {
    return (
      <select ref={ref} className={cx(s.input, s.select, className)} {...useFieldAria()} {...rest}>
        {children}
      </select>
    )
  },
)

/**
 * An on/off row, drawn as a switch. A real checkbox underneath (role="switch"),
 * so it is keyboard- and screen-reader-operable like one.
 */
export function Switch({
  label,
  description,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> & {
  label: string
  description?: string
}) {
  const id = useId()
  const descId = `${id}-d`
  return (
    <div className={s.switchRow}>
      <span className={s.switchText}>
        <label className={s.switchLabel} htmlFor={id}>
          {label}
        </label>
        {description && (
          <span className={s.hint} id={descId}>
            {description}
          </span>
        )}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className={s.switchInput}
        aria-describedby={description ? descId : undefined}
        {...rest}
      />
    </div>
  )
}

export function Checkbox({
  label,
  description,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; description?: string }) {
  const id = useId()
  return (
    <div className={s.checkRow}>
      <input id={id} type="checkbox" className={s.checkbox} {...rest} />
      <div>
        <label htmlFor={id} className={s.checkLabel}>
          {label}
        </label>
        {description && <p className={s.hint}>{description}</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Status and feedback
// ---------------------------------------------------------------------------

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: Tone
}) {
  return <span className={cx(s.badge, s[`badge_${tone}`])}>{children}</span>
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'pending'

/**
 * A pill-shaped status, for rows where the state IS the point: "Free now",
 * "Waiting for approval". Always carries words; colour only reinforces them
 * (NFR-5). Use Badge for a small label inside a dense table.
 */
export function StatusPill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: Tone
}) {
  return <span className={cx(s.pill, s[`pill_${tone}`])}>{children}</span>
}

// ---------------------------------------------------------------------------
// Chip, Segmented, Tabs
// ---------------------------------------------------------------------------

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-pressed'> {
  /** Whether the chip is on. Exposed as aria-pressed, and shown as fill AND weight. */
  selected?: boolean
  /** Phone-sized hit area. */
  touch?: boolean
}

/** A toggle for a filter or a short choice ("6+ people", "1 hour"). */
export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  { selected = false, touch = false, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      className={cx(s.chip, selected && s.chipSelected, touch && s.chipTouch, className)}
      {...rest}
    >
      {children}
    </button>
  )
})

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
}

/**
 * Pick one of two or three. Buttons with aria-pressed, not a radio group:
 * every option is one Tab stop and activates with Enter or Space, which is
 * what a person using a keyboard expects from a toolbar toggle.
 */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  /** Names the group for screen readers; it is not drawn. */
  label: string
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
}) {
  return (
    <div role="group" aria-label={label} className={s.segmented}>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          className={cx(s.segment, o.value === value && s.segmentOn)}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export interface TabItem {
  id: string
  label: ReactNode
  /** A count shown beside the label, e.g. how many upcoming bookings. */
  count?: number
}

/** The id the tab panel for `idPrefix` must carry, and what labels it. */
export function tabPanelProps(idPrefix: string, activeId: string) {
  return {
    role: 'tabpanel' as const,
    id: `${idPrefix}-panel`,
    'aria-labelledby': `${idPrefix}-tab-${activeId}`,
    tabIndex: 0,
  }
}

/**
 * Tabs with automatic activation and a roving tab index: Left/Right/Home/End
 * move between tabs and select them, and only the selected tab is a Tab stop.
 * The caller renders the panel, spreading `tabPanelProps(idPrefix, value)`.
 */
export function Tabs({
  label,
  idPrefix,
  tabs,
  value,
  onChange,
}: {
  label: string
  idPrefix: string
  tabs: TabItem[]
  value: string
  onChange: (id: string) => void
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>())

  const onKeyDown = (e: React.KeyboardEvent) => {
    const current = tabs.findIndex(t => t.id === value)
    const last = tabs.length - 1
    const next =
      e.key === 'ArrowRight'
        ? (current + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (current - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1
    if (next < 0) return
    e.preventDefault()
    const target = tabs[next]!
    onChange(target.id)
    refs.current.get(target.id)?.focus()
  }

  return (
    <div role="tablist" aria-label={label} className={s.tabs} onKeyDown={onKeyDown}>
      {tabs.map(t => {
        const selected = t.id === value
        return (
          <button
            key={t.id}
            ref={el => {
              if (el) refs.current.set(t.id, el)
              else refs.current.delete(t.id)
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={selected ? 0 : -1}
            className={cx(s.tab, selected && s.tabSelected)}
            onClick={() => onChange(t.id)}
          >
            {t.label}
            {t.count !== undefined && <span className={s.tabCount}>{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

/** "Alice Lemma" -> "AL"; one word -> its first letter; nothing -> "?". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const first = words[0]![0]!
  const last = words.length > 1 ? words[words.length - 1]![0]! : ''
  return (first + last).toUpperCase()
}

/** The same name always gets the same tint, so a person is recognisable at a glance. */
export function avatarTone(name: string): 0 | 1 | 2 | 3 {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return (h % 4) as 0 | 1 | 2 | 3
}

/**
 * Initials in a tinted circle. Decorative: the person's name is always printed
 * beside it, so it is hidden from assistive technology rather than read twice.
 */
export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  return (
    <span
      aria-hidden="true"
      className={cx(s.avatar, size === 'sm' && s.avatarSm, s[`avatar_${avatarTone(name)}`])}
    >
      {initialsOf(name)}
    </span>
  )
}

/**
 * An error surfaced inline, with the request id available for support.
 *
 * Users are not asked to read a stack trace, but a reference they can quote
 * turns "it broke" into a specific line in the log.
 */
export function ErrorNotice({
  title = 'Something went wrong',
  error,
  onRetry,
}: {
  title?: string
  error: unknown
  onRetry?: () => void
}) {
  const message = error instanceof Error ? error.message : String(error)
  const requestId = (error as { requestId?: string } | null)?.requestId

  return (
    <div className={s.notice} role="alert">
      <AlertCircle size={16} aria-hidden className={s.noticeIcon} />
      <div className={s.noticeBody}>
        <strong>{title}</strong>
        <p>{message}</p>
        {requestId && <p className={s.noticeRef}>Reference: {requestId}</p>}
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function InfoNotice({ children }: { children: ReactNode }) {
  return (
    <div className={cx(s.notice, s.noticeInfo)}>
      <Info size={16} aria-hidden className={s.noticeIcon} />
      <div className={s.noticeBody}>{children}</div>
    </div>
  )
}

/** Explains what would appear here, and offers the action that creates it. */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className={s.empty}>
      <p className={s.emptyTitle}>{title}</p>
      <p className={s.emptyBody}>{description}</p>
      {action && <div className={s.emptyAction}>{action}</div>}
    </div>
  )
}

/** Fixed-height skeleton rows, so content arriving causes no layout shift. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className={s.skeletonWrap} aria-busy="true" aria-live="polite">
      <span className="visually-hidden">Loading</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={s.skeletonRow} />
      ))}
    </div>
  )
}

export function FullPageSpinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className={s.fullPage} role="status">
      <Loader2 className={s.spin} size={22} aria-hidden />
      <p>{label}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dialog (Radix: focus trap, escape handling and ARIA come from the primitive)
// ---------------------------------------------------------------------------

export interface ModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children?: ReactNode
  footer?: ReactNode
  wide?: boolean
  /**
   * How it sits on the page.
   *
   * - `dialog` (default): centred, modal.
   * - `panel`: not modal. Rendered inside `container`, beside the page, which
   *   stays usable; Escape closes it and focus returns to where it came from.
   * - `sheet`: modal, docked to the bottom edge of a phone, with the actions
   *   pinned under a scrolling body.
   */
  mode?: 'dialog' | 'panel' | 'sheet'
  /** Where a `panel` is drawn. Ignored by the other modes. */
  container?: HTMLElement | null
  /** Under the title in a panel or sheet: what the dialog is about (a room, a date). */
  heading?: ReactNode
}

/** Subscribes to a CSS media query, so layout choices can be made in code. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    notify => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', notify)
      return () => mq.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide,
  mode = 'dialog',
  container,
  heading,
}: ModalProps) {
  const panel = mode === 'panel'
  const sheet = mode === 'sheet'
  /*
   * Radix returns focus to its trigger on close. These dialogs have no
   * trigger (a slot on the grid opens them), so focus used to fall to the
   * page body. Remember where it was instead.
   *
   * Read while rendering, on the closed-to-open edge, because that is before
   * a field inside with `autoFocus` takes focus: by the time Radix reports
   * the dialog open, the answer is already "the title input".
   */
  const opener = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current) opener.current = document.activeElement as HTMLElement | null
  wasOpen.current = open

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!panel}>
      <Dialog.Portal container={panel ? container : undefined}>
        {!panel && <Dialog.Overlay className={s.overlay} />}
        <Dialog.Content
          className={cx(s.modal, wide && s.modalWide, panel && s.modalPanel, sheet && s.modalSheet)}
          onCloseAutoFocus={e => {
            if (opener.current?.isConnected) {
              e.preventDefault()
              opener.current.focus()
            }
          }}
          // Clicking the calendar beside a panel is the point of it, not a dismissal.
          onInteractOutside={panel ? e => e.preventDefault() : undefined}
        >
          {sheet && <span className={s.sheetHandle} aria-hidden />}
          <div className={cx(s.modalHead, Boolean(heading) && s.modalHeadRich)}>
            <div className={s.modalHeadText}>
              <Dialog.Title className={heading ? s.eyebrow : s.modalTitle}>{title}</Dialog.Title>
              {heading && <div className={s.modalHeading}>{heading}</div>}
            </div>
            <Dialog.Close asChild>
              <button className={cx(s.iconButton, sheet && s.iconButtonTouch)} aria-label="Close">
                <X size={16} aria-hidden />
              </button>
            </Dialog.Close>
          </div>
          {description && (
            <Dialog.Description className={s.modalDescription}>{description}</Dialog.Description>
          )}
          <div className={s.modalBody}>{children}</div>
          {footer && <div className={s.modalFoot}>{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/**
 * A confirmation that states the consequence before it happens.
 *
 * `consequence` is deliberately a required prop: "Are you sure?" tells the user
 * nothing, while "The room will be free immediately and 3 people emailed" does.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel = 'Confirm',
  destructive = false,
  loading = false,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  consequence: ReactNode
  confirmLabel?: string
  destructive?: boolean
  loading?: boolean
  onConfirm: () => void
  children?: ReactNode
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant={destructive ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className={s.consequence}>{consequence}</div>
      {children}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

interface Toast {
  id: number
  message: string
  tone: 'success' | 'error'
}

const ToastContext = createContext<{
  show: (message: string, tone?: Toast['tone']) => void
} | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const show = useCallback((message: string, tone: Toast['tone'] = 'success') => {
    const id = Date.now() + Math.random()
    setToasts(current => [...current, { id, message, tone }])
    window.setTimeout(() => setToasts(current => current.filter(t => t.id !== id)), 5000)
  }, [])

  const value = useMemo(() => ({ show }), [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Polite, so it does not interrupt whatever the user is reading. */}
      <div className={s.toastWrap} role="status" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={cx(s.toast, t.tone === 'error' && s.toastError)}>
            {t.tone === 'success' ? <Check size={15} aria-hidden /> : <AlertCircle size={15} aria-hidden />}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}

// ---------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: ReactNode
}) {
  return (
    <header className={s.pageHeader}>
      <div>
        <h1 className={s.pageTitle}>{title}</h1>
        {description && <p className={s.pageDescription}>{description}</p>}
      </div>
      {actions && <div className={s.pageActions}>{actions}</div>}
    </header>
  )
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx(s.card, className)}>{children}</section>
}

export { s as uiStyles }
