/**
 * The browser tab title.
 *
 * Reads "<Organization> - Book Meeting" once somebody is signed in, and plain
 * "Book Meeting" before that.
 *
 * The organization name is NOT hardcoded, for the same reason the sidebar
 * reads it from the session: the name is chosen during first-run setup
 * (`npm run bootstrap-owner`), so nothing in the product can know it at build
 * time. Writing one installation's name into the bundle would make every
 * other installation wrong, and this one wrong again the day it is renamed.
 *
 * Specification: docs/07-ui-screens.md section 3.
 */

import { useEffect } from 'react'

/** What the product is called, independent of whose installation it is. */
export const APP_NAME = 'Book Meeting'

/**
 * Sets the tab title, restoring nothing on unmount.
 *
 * There is deliberately no cleanup. A title is global and the next render
 * overwrites it; restoring a previous value on unmount would make the title
 * depend on the order components happen to tear down, which is how a tab ends
 * up briefly showing the wrong name mid-navigation.
 */
export function useDocumentTitle(organizationName?: string): void {
  useEffect(() => {
    const name = organizationName?.trim()
    document.title = name ? `${name} - ${APP_NAME}` : APP_NAME
  }, [organizationName])
}
