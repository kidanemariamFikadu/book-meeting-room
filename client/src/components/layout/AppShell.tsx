/**
 * The application shell: a fixed sidebar, a top bar, and the page.
 *
 * The navigation is a SIDEBAR rather than a row of tabs because this app has
 * fourteen destinations, ten of them administrative. A horizontal bar could
 * not hold them, so they lived in a dropdown — which meant the admin screens
 * were invisible until you went looking, and you could never see where you
 * were in relation to everything else. A sidebar shows the whole shape of the
 * application at once and marks your place in it.
 *
 * Admin entries are rendered only for those who have the role, which is a
 * convenience — the server re-checks every request regardless.
 *
 * Specification: docs/07-ui-screens.md section 3, docs/14-multi-location.md section 7.
 */

import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Building2,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ClipboardCheck,
  Cog,
  DoorOpen,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Monitor,
  Moon,
  Search,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { usePendingApprovalCount } from '../../api/hooks.js'
import { useAuth, usePermissions } from '../../auth/AuthProvider.js'
import { APP_NAME, useDocumentTitle } from '../../hooks/useDocumentTitle.js'
import { useLocationScope } from '../../hooks/useLocationScope.js'
import { useTheme, type ThemeChoice as ThemeChoiceValue } from '../../hooks/useTheme.js'
import { Button, FullPageSpinner } from '../ui/index.js'
import s from './AppShell.module.css'

export function AppShell() {
  const { user, signOut } = useAuth()
  const perms = usePermissions()
  const [navOpen, setNavOpen] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Admins only: the endpoint refuses anyone else, and so does the nav.
  const pending = usePendingApprovalCount(perms.isAdmin).data ?? 0

  // "<Organization> - Book Meeting", from the session rather than the bundle.
  useDocumentTitle(user?.organization.name)

  /*
   * The drawer closes on navigation. On a phone it covers the page, so
   * leaving it open after a tap would hide the thing you just asked for.
   */
  useEffect(() => {
    setNavOpen(false)
  }, [pathname])

  if (!user) return null

  return (
    <div className={s.shell}>
      <a href="#main" className={s.skipLink}>
        Skip to content
      </a>

      {/* Covers the page behind the drawer, and closes it when tapped. */}
      {navOpen && (
        <div className={s.scrim} onClick={() => setNavOpen(false)} aria-hidden />
      )}

      <aside className={navOpen ? `${s.sidebar} ${s.sidebarOpen}` : s.sidebar}>
        <div className={s.sidebarBrand}>
          <button className={s.brand} onClick={() => navigate('/')}>
            <span className={s.brandMark}>
              <Building2 size={18} aria-hidden />
            </span>
            <span className={s.brandName}>{APP_NAME}</span>
          </button>
          {/* Only reachable while the drawer is open, which is phone-only. */}
          <button
            className={s.drawerClose}
            onClick={() => setNavOpen(false)}
            aria-label="Close menu"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        {/* Desktop: the location lives here; the top bar is for phones. */}
        <div className={s.sidebarLocation}>
          <LocationSwitcher variant="sidebar" />
        </div>

        <nav className={s.nav} aria-label="Main">
          <NavItem
            to="/"
            label="Calendar"
            icon={<CalendarDays size={17} aria-hidden />}
            /* The calendar answers to two paths, and the nav must mark the
               current page on both — "/" from the brand, "/calendar" from
               every date change. */
            alsoMatches={['/calendar']}
          />
          <NavItem to="/find" label="Find a room" icon={<Search size={17} aria-hidden />} />
          <NavItem
            to="/bookings"
            label="My bookings"
            icon={<CalendarRange size={17} aria-hidden />}
          />

          {perms.isAdmin && (
            <NavItem
              to="/admin/approvals"
              label="Approvals"
              icon={<ClipboardCheck size={17} aria-hidden />}
              badge={pending}
            />
          )}

          {perms.isAdmin && (
            <>
              <p className={s.navHeading}>Admin</p>
              <NavItem to="/admin/rooms" label="Rooms" icon={<DoorOpen size={17} aria-hidden />} />
              {perms.isOwner && (
                <NavItem
                  to="/admin/locations"
                  label="Locations"
                  icon={<MapPin size={17} aria-hidden />}
                />
              )}
              {perms.isOwner && (
                <NavItem to="/admin/users" label="Users" icon={<Users size={17} aria-hidden />} />
              )}
              <NavItem to="/admin/emails" label="Email log" icon={<Mail size={17} aria-hidden />} />
              {perms.isOwner && (
                <NavItem
                  to="/admin/settings"
                  label="Settings"
                  icon={<Cog size={17} aria-hidden />}
                />
              )}
            </>
          )}

          <p className={s.navHeading}>You</p>
          <NavItem to="/account" label="Account" icon={<User size={17} aria-hidden />} />
        </nav>

        <div className={s.sidebarFoot}>
          <UserMenu
            variant="sidebar"
            name={user.fullName}
            email={user.email}
            org={user.organization.name}
            role={user.role}
            onSignOut={() => void signOut()}
          />
        </div>
      </aside>

      <div className={s.frame}>
        <header className={s.topbar}>
          <button
            className={s.menuButton}
            onClick={() => setNavOpen(o => !o)}
            aria-expanded={navOpen}
            aria-label="Main menu"
          >
            <Menu size={18} aria-hidden />
          </button>

          <div className={s.spacer} />

          <LocationSwitcher />

          <UserMenu
            name={user.fullName}
            email={user.email}
            org={user.organization.name}
            role={user.role}
            onSignOut={() => void signOut()}
          />
        </header>

        {/*
          The boundary sits INSIDE the shell, so the navigation and location
          switcher stay on screen while an on-demand admin chunk loads. Putting
          it around the whole app would blank the page instead.
        */}
        <main className={s.main} id="main">
          <Suspense fallback={<FullPageSpinner label="Loading page" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/*
        Phone navigation: the four places people actually go, one thumb away.
        The drawer stays for everything else (admin screens, location). Hidden
        above 900px, where the sidebar is always on screen. Named "Quick links"
        so the sidebar remains the only landmark called "Main".
      */}
      <nav className={s.tabbar} aria-label="Quick links">
        <TabLink
          to="/"
          label="Calendar"
          icon={<CalendarDays size={22} aria-hidden />}
          alsoMatches={['/calendar']}
        />
        <TabLink to="/bookings" label="Bookings" icon={<CalendarRange size={22} aria-hidden />} />
        {perms.isAdmin && (
          <TabLink
            to="/admin/approvals"
            label="Approvals"
            icon={<ClipboardCheck size={22} aria-hidden />}
            badge={pending}
          />
        )}
        <TabLink to="/account" label="Account" icon={<User size={22} aria-hidden />} />
      </nav>
    </div>
  )
}

/** True when `pathname` is `prefix` or beneath it. */
function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** A count for the nav: nothing at zero, and words for a screen reader. */
function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <span className={className}>
      <span aria-hidden>{count > 99 ? '99+' : count}</span>
      <span className="visually-hidden"> {count} pending</span>
    </span>
  )
}

/** One bottom tab on a phone. Current page is marked by a bar AND colour AND aria-current. */
function TabLink({
  to,
  label,
  icon,
  alsoMatches = [],
  badge = 0,
}: {
  to: string
  label: string
  icon: ReactNode
  alsoMatches?: string[]
  badge?: number
}) {
  const { pathname } = useLocation()
  const extra = alsoMatches.some(prefix => isUnder(pathname, prefix))

  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) => (isActive || extra ? `${s.tab} ${s.tabActive}` : s.tab)}
      aria-current={extra ? 'page' : undefined}
    >
      <span className={s.tabIcon}>
        {icon}
        <CountBadge count={badge} className={s.tabBadge} />
      </span>
      <span>{label}</span>
    </NavLink>
  )
}

/**
 * One destination.
 *
 * `end` only for "/", so that /bookings/abc still marks "My bookings" as the
 * place you are — a nav that goes blank as soon as you open a detail page
 * loses you exactly when you most want to know where you came from.
 */
function NavItem({
  to,
  label,
  icon,
  alsoMatches = [],
  badge = 0,
}: {
  to: string
  label: string
  icon: ReactNode
  /** Extra path prefixes that should also mark this item as current. */
  alsoMatches?: string[]
  /** A pending count, shown at the end of the row when above zero. */
  badge?: number
}) {
  const { pathname } = useLocation()
  const matchedElsewhere = alsoMatches.some(prefix => isUnder(pathname, prefix))

  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        isActive || matchedElsewhere ? `${s.navItem} ${s.navItemActive}` : s.navItem
      }
      aria-current={matchedElsewhere ? 'page' : undefined}
    >
      <span className={s.navIcon}>{icon}</span>
      <span>{label}</span>
      <CountBadge count={badge} className={s.navBadge} />
    </NavLink>
  )
}

function LocationSwitcher({ variant = 'topbar' }: { variant?: 'topbar' | 'sidebar' }) {
  const { locations, selectedId, select, isLoading } = useLocationScope()
  const navigate = useNavigate()
  const navigateToFind = () => navigate('/find?allLocations=true')

  if (isLoading || locations.length === 0) return null

  // With a single site there is nothing to switch between, so the control would
  // be noise. The name still appears, for context.
  if (locations.length === 1) {
    return (
      <span className={variant === 'sidebar' ? s.singleLocationSidebar : s.singleLocation}>
        <MapPin size={14} aria-hidden /> {locations[0]!.name}
      </span>
    )
  }

  const selected = locations.find(l => l.id === selectedId)

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {/*
          The accessible name must CONTAIN the visible text, or a speech-input
          user saying "click Head Office" cannot activate it. An aria-label of
          "Change location" replaced the visible name instead of adding to it,
          which axe flags as label-content-name-mismatch. A visually hidden
          prefix gives "Location: Head Office" and keeps both.
        */}
        <button className={variant === 'sidebar' ? s.switcherSidebar : s.switcher}>
          <MapPin size={14} aria-hidden />
          <span className="visually-hidden">Location: </span>
          <span className={s.switcherName}>{selected?.name ?? 'All locations'}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={s.menu} align="end" sideOffset={6}>
          <DropdownMenu.Label className={s.menuLabel}>Location</DropdownMenu.Label>
          {locations.map(l => (
            <DropdownMenu.Item key={l.id} className={s.menuItem} onSelect={() => select(l.id)}>
              <span className={s.menuCheck}>
                {l.id === selectedId && <Check size={13} aria-hidden />}
              </span>
              <span className={s.menuItemName}>{l.name}</span>
              {/* The live local time is why this control earns its place: it is
                  how someone notices London is three hours behind before
                  booking there (docs/14 section 7). */}
              <span className={s.menuItemMeta}>{l.currentLocalTime}</span>
            </DropdownMenu.Item>
          ))}

          <DropdownMenu.Separator className={s.menuSeparator} />
          {/*
            Deliberately not an "all locations" option. A day grid spanning
            three timezones has no coherent time axis, so the cross-location
            view lives in the room finder instead (T-171).
          */}
          <DropdownMenu.Item className={s.menuItem} onSelect={() => navigateToFind()}>
            <span className={s.menuCheck} />
            <span className={s.menuItemName}>Search all locations…</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function UserMenu({
  name,
  email,
  org,
  role,
  onSignOut,
  variant = 'topbar',
}: {
  name: string
  email: string
  org: string
  role: string
  onSignOut: () => void
  variant?: 'topbar' | 'sidebar'
}) {
  const inSidebar = variant === 'sidebar'
  const navigate = useNavigate()
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] ?? '')
    .join('')
    .toUpperCase()

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {/*
          The accessible name CONTAINS the visible text, so someone driving
          the page by voice can say what they see — "click Alice Bekele". The
          initials are decorative here because the name is right beside them;
          the hidden suffix only adds what the control does.
        */}
        <button className={inSidebar ? s.identityCard : s.identity}>
          <span className={inSidebar ? s.avatarWarm : s.avatar} aria-hidden>
            {initials || <User size={15} />}
          </span>
          {/*
            Name and email are shown, not just the initials. Who you are
            signed in as matters in an app where an admin acts on other
            people's meetings, and "AB" does not answer it.
          */}
          <span className={s.identityText}>
            <span className={s.identityName}>{name}</span>
            {/* The card shows the organization, as the design does; the email
                is in the menu header and the top bar variant. */}
            <span className={s.identityEmail}>{inSidebar ? org : email}</span>
          </span>
          <ChevronDown size={14} aria-hidden className={s.identityChevron} />
          <span className="visually-hidden"> account menu</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={s.menu}
          align={inSidebar ? 'start' : 'end'}
          side={inSidebar ? 'top' : 'bottom'}
          sideOffset={6}
        >
          <div className={s.menuHeader}>
            <strong>{name}</strong>
            <span>{email}</span>
            <span className={s.menuRole}>{role.toLowerCase()}</span>
          </div>
          <DropdownMenu.Separator className={s.menuSeparator} />
          <ThemeChoice />
          <DropdownMenu.Separator className={s.menuSeparator} />
          <DropdownMenu.Item className={s.menuItem} onSelect={() => navigate('/account')}>
            <span className={s.menuCheck} />
            <span className={s.menuItemName}>Account</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className={s.menuItem} onSelect={onSignOut}>
            <span className={s.menuCheck}>
              <LogOut size={13} aria-hidden />
            </span>
            <span className={s.menuItemName}>Sign out</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/**
 * Light, dark, or follow the machine.
 *
 * In the account menu because that is where people look for a preference
 * about themselves, and as a RADIO GROUP because the three are exclusive and
 * which one is active matters — a toggle would hide whether "dark" means
 * "I chose dark" or "my laptop is dark", and those behave differently at
 * sunset.
 */
function ThemeChoice() {
  const { choice, select } = useTheme()

  const options: Array<{ value: ThemeChoiceValue; label: string; icon: ReactNode }> = [
    { value: 'light', label: 'Light', icon: <Sun size={13} aria-hidden /> },
    { value: 'dark', label: 'Dark', icon: <Moon size={13} aria-hidden /> },
    { value: 'system', label: 'Match system', icon: <Monitor size={13} aria-hidden /> },
  ]

  return (
    <DropdownMenu.RadioGroup
      value={choice}
      onValueChange={v => select(v as ThemeChoiceValue)}
    >
      <DropdownMenu.Label className={s.menuLabel}>Appearance</DropdownMenu.Label>
      {options.map(o => (
        <DropdownMenu.RadioItem
          key={o.value}
          value={o.value}
          className={s.menuItem}
          /* The menu stays open, so the three can be compared by eye. */
          onSelect={e => e.preventDefault()}
        >
          <span className={s.menuCheck}>
            <DropdownMenu.ItemIndicator>
              <Check size={13} aria-hidden />
            </DropdownMenu.ItemIndicator>
          </span>
          <span className={s.menuItemName}>{o.label}</span>
          <span className={s.menuItemMeta}>{o.icon}</span>
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  )
}

/**
 * The sign-in family of screens (sign in, forgot and reset password, accept an
 * invitation), which have no shell.
 *
 * Wide screens: a brand panel on the left, the form on the right. Under 900px
 * the panel's pitch is dropped and the brand sits above the form. The brand is
 * ONE element, placed by the grid in both layouts, so the product name is on
 * the page exactly once (branding.spec.ts relies on that).
 */
export function CentredLayout({ children }: { children: ReactNode }) {
  return (
    <div className={s.authShell}>
      <span className={s.authPanelBg} aria-hidden />
      <div className={s.authBrand}>
        <Building2 size={22} aria-hidden />
        <span>{APP_NAME}</span>
      </div>
      <div className={s.authPitch}>
        <p className={s.authPitchHead}>Find a room, book it, and get on with your day.</p>
        <ul className={s.authPitchList}>
          <li>See at a glance which rooms are free right now.</li>
          <li>Book in a few taps, from your phone or your desk.</li>
          <li>Every booking arrives in your calendar.</li>
        </ul>
      </div>
      <main className={s.authForm}>
        <div className={s.centredInner}>{children}</div>
      </main>
    </div>
  )
}

export { Button }
