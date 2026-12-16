/**
 * Inviting many people at once, from a spreadsheet.
 *
 * Onboarding an organization one person at a time is the kind of task that
 * does not get finished. This takes the list somebody already has.
 *
 * Deliberately TWO steps: a preview that validates every row and changes
 * nothing, then a commit. The commit sends a real email to every person in
 * it, and an admin should see exactly who is about to be written to — and
 * what is wrong with the rows that are not — before that happens rather than
 * afterwards.
 *
 * Specification: docs/05-api-spec.md section 6.
 */

import ExcelJS from 'exceljs'

import type { Actor, Role } from '@book-meeting-room/shared'
import { can } from '@book-meeting-room/shared'

import { prisma } from '../db.js'
import { AuthorizationError, ValidationError } from '../domain/errors.js'
import * as users from './UserService.js'

const ROLES: Role[] = ['EMPLOYEE', 'ADMIN', 'OWNER']

/**
 * A ceiling, so one paste of a whole address book cannot queue ten thousand
 * emails. Well above any plausible real list for assumption A1.
 */
export const MAX_IMPORT_ROWS = 500

export interface ImportRow {
  /** 1-based row number IN THE FILE, header included, so it matches Excel. */
  row: number
  email: string
  fullName: string
  role: Role
  homeLocation: string | null
  homeLocationId: string | null
  /** Empty when the row can be invited as it stands. */
  problems: string[]
}

export interface ImportPreview {
  rows: ImportRow[]
  valid: number
  problems: number
}

/** Generates the template people fill in. */
export async function buildTemplate(actor: Actor): Promise<Buffer> {
  /*
   * The same gate as preview and commit.
   *
   * This was the one of the three that did not check, on the reasoning that a
   * blank form discloses nothing. It is not blank: it is filled in with the
   * organization's location names, and an employee has no reason to hold the
   * invitation form at all. Three entry points to one capability should not
   * have two answers about who may use it — the odd one out is how a gap of
   * this kind gets found later rather than now.
   */
  if (!can(actor, 'user:invite', { organizationId: actor.organizationId })) {
    throw new AuthorizationError('Only an owner can invite users')
  }

  const locations = await prisma.location.findMany({
    where: { organizationId: actor.organizationId, isActive: true },
    select: { name: true },
    orderBy: { sortOrder: 'asc' },
  })

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Book Meeting Room'
  const ws = wb.addWorksheet('People')

  ws.columns = [
    { header: 'Email', key: 'email', width: 34 },
    { header: 'Full name', key: 'fullName', width: 26 },
    { header: 'Role', key: 'role', width: 14 },
    { header: 'Home location', key: 'homeLocation', width: 22 },
  ]

  ws.getRow(1).font = { bold: true }
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F3EA' } }
  ws.views = [{ state: 'frozen', ySplit: 1 }]

  /*
   * Two example rows rather than an empty grid. People copy the shape of
   * what is already there, and an empty template leaves them guessing
   * whether Role wants "admin", "Admin" or "Administrator".
   */
  ws.addRow({
    email: 'aster@example.com',
    fullName: 'Aster Bekele',
    role: 'EMPLOYEE',
    homeLocation: locations[0]?.name ?? '',
  })
  ws.addRow({
    email: 'dawit@example.com',
    fullName: 'Dawit Haile',
    role: 'ADMIN',
    homeLocation: locations[0]?.name ?? '',
  })

  /*
   * A dropdown on Role, so the commonest mistake cannot be made at all.
   * Applied well down the sheet because we cannot know how many rows they
   * will add.
   */
  for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r++) {
    ws.getCell(`C${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`"${ROLES.join(',')}"`],
      showErrorMessage: true,
      errorTitle: 'Unknown role',
      error: `Use one of: ${ROLES.join(', ')}`,
    }
  }

  /*
   * The notes live on a second sheet, so deleting them cannot disturb the
   * columns — and so a stray note row is never read as a person.
   */
  const notes = wb.addWorksheet('How to use this')
  notes.columns = [{ width: 100 }]
  const lines = [
    'Fill in one row per person on the People sheet. Delete the two examples.',
    '',
    'Email          Required. The invitation is sent here, so it must be an address they can read.',
    'Full name      Required.',
    'Role           EMPLOYEE, ADMIN or OWNER. Leave blank for EMPLOYEE.',
    'Home location  Optional. The site they usually work at, by name. Leave blank if unsure.',
    '',
    locations.length > 0
      ? `Your locations: ${locations.map(l => l.name).join(', ')}`
      : 'You have no locations yet, so leave Home location blank.',
    '',
    `At most ${MAX_IMPORT_ROWS} people per file.`,
    '',
    'Nobody is sent a password. Each person gets a link and chooses their own.',
  ]
  for (const line of lines) notes.addRow([line])
  notes.getRow(1).font = { bold: true }

  const data = await wb.xlsx.writeBuffer()
  return Buffer.from(data)
}

/** The cell as plain trimmed text, whatever Excel decided it was. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim()

  // A hyperlink, a formula result or rich text: all carry the text we want.
  if (typeof value === 'object') {
    const v = value as { text?: unknown; result?: unknown; richText?: Array<{ text: string }> }
    if (typeof v.text === 'string') return v.text.trim()
    if (Array.isArray(v.richText)) return v.richText.map(t => t.text).join('').trim()
    if (typeof v.result === 'string') return v.result.trim()
  }
  return ''
}

/** Reads the upload into raw rows. Accepts .xlsx and .csv alike. */
async function readRows(file: Buffer, filename: string): Promise<string[][]> {
  const wb = new ExcelJS.Workbook()

  if (filename.toLowerCase().endsWith('.csv')) {
    /*
     * Excel's Save-as-CSV is the likeliest thing to arrive by accident, so it
     * is accepted rather than refused with a lecture about file formats.
     */
    const { Readable } = await import('node:stream')
    await wb.csv.read(Readable.from(file.toString('utf8')))
  } else {
    await wb.xlsx.load(file as unknown as ArrayBuffer)
  }

  /*
   * The FIRST sheet, whatever it is called. A renamed sheet should not be an
   * error, and the notes sheet is always second.
   */
  const ws = wb.worksheets[0]
  if (!ws) throw new ValidationError('That file has no sheets in it')

  const rows: string[][] = []
  ws.eachRow({ includeEmpty: false }, row => {
    const values = row.values as ExcelJS.CellValue[]
    // exceljs pads index 0; columns are 1-based.
    rows.push([1, 2, 3, 4].map(i => cellText(values[i])))
  })
  return rows
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Validates every row against the file AND the database, without writing.
 *
 * Every problem is reported per row rather than failing at the first: an
 * admin fixing a forty-row sheet should see all of it at once, not discover
 * the next fault after each upload.
 */
export async function preview(
  actor: Actor,
  file: Buffer,
  filename: string,
): Promise<ImportPreview> {
  if (!can(actor, 'user:invite', { organizationId: actor.organizationId })) {
    throw new AuthorizationError('Only an owner can invite users')
  }

  const raw = await readRows(file, filename)
  if (raw.length === 0) throw new ValidationError('That file is empty')

  // Drop the header if it looks like one, so a file without one still works.
  const first = raw[0]!.map(c => c.toLowerCase())
  const hasHeader = first[0] === 'email' || first[1] === 'full name'
  const body = hasHeader ? raw.slice(1) : raw

  if (body.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(
      `That file has ${body.length} rows; the most that can be invited at once is ${MAX_IMPORT_ROWS}`,
    )
  }

  const locations = await prisma.location.findMany({
    where: { organizationId: actor.organizationId },
    select: { id: true, name: true, isActive: true },
  })
  const existing = await prisma.user.findMany({
    where: { organizationId: actor.organizationId },
    select: { email: true, status: true },
  })
  const existingByEmail = new Map(existing.map(u => [u.email.toLowerCase(), u.status]))

  const seen = new Map<string, number>()
  const rows: ImportRow[] = []

  body.forEach((cells, i) => {
    const rowNumber = (hasHeader ? 2 : 1) + i
    const rawEmail = cells[0] ?? ''
    const rawName = cells[1] ?? ''
    const rawRole = cells[2] ?? ''
    const rawLocation = cells[3] ?? ''
    const email = rawEmail.toLowerCase()
    const problems: string[] = []

    /*
     * A wholly empty row is skipped rather than reported. Trailing blanks are
     * normal in a spreadsheet and are not mistakes anyone needs telling about.
     */
    if (!email && !rawName && !rawRole && !rawLocation) return

    if (!email) problems.push('No email address')
    else if (!EMAIL.test(email)) problems.push(`"${rawEmail}" is not an email address`)

    if (!rawName) problems.push('No name')

    const role = (rawRole || 'EMPLOYEE').toUpperCase() as Role
    const roleKnown = ROLES.includes(role)
    if (!roleKnown) problems.push(`"${rawRole}" is not a role — use ${ROLES.join(', ')}`)

    let homeLocationId: string | null = null
    if (rawLocation) {
      const match = locations.find(l => l.name.toLowerCase() === rawLocation.toLowerCase())
      if (!match) problems.push(`There is no location called "${rawLocation}"`)
      else if (!match.isActive) problems.push(`"${match.name}" is not an active location`)
      else homeLocationId = match.id
    }

    if (email) {
      const already = existingByEmail.get(email)
      if (already) {
        problems.push(
          already === 'DISABLED'
            ? 'Already has a deactivated account — reactivate it instead'
            : 'Already has an account',
        )
      }
      // Duplicates WITHIN the file, pointing at the row they clash with.
      const earlier = seen.get(email)
      if (earlier !== undefined) problems.push(`Same address as row ${earlier}`)
      else seen.set(email, rowNumber)
    }

    rows.push({
      row: rowNumber,
      email,
      fullName: rawName,
      role: roleKnown ? role : 'EMPLOYEE',
      homeLocation: rawLocation || null,
      homeLocationId,
      problems,
    })
  })

  return {
    rows,
    valid: rows.filter(r => r.problems.length === 0).length,
    problems: rows.filter(r => r.problems.length > 0).length,
  }
}

export interface ImportResult {
  invited: number
  failed: Array<{ email: string; reason: string }>
}

/**
 * Invites the rows given.
 *
 * Each person goes through the ordinary `invite`, so one path creates a user
 * and one path sends an invitation. A bulk route with its own copy of that
 * logic would drift from it, and the drift would be silent.
 *
 * Deliberately NOT one transaction. Thirty-nine good invitations should not
 * be rolled back because the fortieth collided with an account created while
 * the admin was reading the preview. Each failure is reported by address.
 */
export async function commit(
  actor: Actor,
  rows: Array<{ email: string; fullName: string; role?: Role; homeLocationId?: string | null }>,
  ip?: string,
): Promise<ImportResult> {
  if (!can(actor, 'user:invite', { organizationId: actor.organizationId })) {
    throw new AuthorizationError('Only an owner can invite users')
  }
  if (rows.length === 0) throw new ValidationError('There is nobody to invite')
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(`At most ${MAX_IMPORT_ROWS} people can be invited at once`)
  }

  const failed: ImportResult['failed'] = []
  let invited = 0

  for (const row of rows) {
    try {
      await users.invite(
        actor,
        {
          email: row.email,
          fullName: row.fullName,
          role: row.role ?? 'EMPLOYEE',
          ...(row.homeLocationId ? { homeLocationId: row.homeLocationId } : {}),
        },
        ip,
      )
      invited++
    } catch (err) {
      failed.push({
        email: row.email,
        reason: err instanceof Error ? err.message : 'Could not be invited',
      })
    }
  }

  return { invited, failed }
}
