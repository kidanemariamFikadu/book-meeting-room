/**
 * Bulk user invitation from a spreadsheet.
 *
 * The commit sends a real invitation to every person in the file, so the
 * tests are written as much around what must NOT happen — a half-validated
 * row inviting somebody, a duplicate inviting twice, an employee being able
 * to do it at all — as around the happy path.
 *
 * Specification: docs/05-api-spec.md section 6.
 */

import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'

import { prisma } from '../src/db.js'
import * as imports from '../src/services/UserImportService.js'
import { mailer, resetDatabase, seedFixture, signIn, type Fixture } from './helpers.js'

let fx: Fixture

beforeEach(async () => {
  await resetDatabase()
  fx = await seedFixture()
})

/** Builds a spreadsheet in memory, as a person filling in the template would. */
async function sheet(rows: string[][], withHeader = true): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('People')
  if (withHeader) ws.addRow(['Email', 'Full name', 'Role', 'Home location'])
  for (const r of rows) ws.addRow(r)
  return Buffer.from(await wb.xlsx.writeBuffer())
}

function csv(text: string): Buffer {
  return Buffer.from(text, 'utf8')
}

const owner = () => signIn(fx.owner.email)

describe('the template', () => {
  it('is a real spreadsheet with the documented columns', async () => {
    const file = await imports.buildTemplate({
      id: fx.owner.id,
      organizationId: fx.orgId,
      role: 'OWNER',
      adminLocationIds: [],
      administersAllLocations: true,
    })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(file as unknown as ArrayBuffer)

    const ws = wb.worksheets[0]!
    expect(ws.name).toBe('People')
    const header = (ws.getRow(1).values as unknown[]).slice(1, 5)
    expect(header).toEqual(['Email', 'Full name', 'Role', 'Home location'])
  })

  /*
   * The notes name the organization's real locations. A template telling
   * somebody to use a location that does not exist would generate the very
   * errors it is meant to prevent.
   */
  it('names the real locations in its notes', async () => {
    const file = await imports.buildTemplate({
      id: fx.owner.id,
      organizationId: fx.orgId,
      role: 'OWNER',
      adminLocationIds: [],
      administersAllLocations: true,
    })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(file as unknown as ArrayBuffer)
    const notes = wb.worksheets[1]!
    const text = JSON.stringify(notes.getSheetValues())

    expect(notes.name).toBe('How to use this')
    expect(text).toContain('Head Office')
  })

  it('is downloadable by an owner as a spreadsheet', async () => {
    const res = await (await owner()).get('/api/v1/users/import/template')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('spreadsheetml')
    expect(res.headers['content-disposition']).toContain('.xlsx')
  })

  /*
   * The template was the one of the three import endpoints with no
   * permission check. It is not a blank form — it is pre-filled with the
   * organization's locations, and an employee has no use for it.
   */
  it('is closed to anyone but an owner', async () => {
    const employee = await signIn(fx.employee.email)
    const res = await employee.get('/api/v1/users/import/template')
    expect(res.status).toBe(403)

    const admin = await signIn(fx.admin.email)
    expect((await admin.get('/api/v1/users/import/template')).status).toBe(403)
  })
})

describe('preview', () => {
  it('reads a filled-in sheet and reports it clean', async () => {
    const file = await sheet([
      ['aster@example.com', 'Aster Bekele', 'EMPLOYEE', 'Head Office'],
      ['dawit@example.com', 'Dawit Haile', 'ADMIN', ''],
    ])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('x-filename', 'people.xlsx')

    expect(res.status).toBe(200)
    expect(res.body.data.valid).toBe(2)
    expect(res.body.data.problems).toBe(0)
    expect(res.body.data.rows[0].homeLocationId).toBe(fx.hqId)
  })

  it('changes nothing', async () => {
    const before = await prisma.user.count()
    const file = await sheet([['aster@example.com', 'Aster Bekele', '', '']])

    await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(await prisma.user.count()).toBe(before)
  })

  /*
   * Every problem on every row, not the first one. Somebody fixing a sheet
   * should see all of it at once rather than discovering the next fault
   * after each upload.
   */
  it('reports every problem, on every row, with the row number from the file', async () => {
    const file = await sheet([
      ['not-an-address', '', 'WIZARD', 'Atlantis'],
      ['fine@example.com', 'Fine Person', '', ''],
    ])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    const bad = res.body.data.rows[0]
    // Row 2 in the file: the header is row 1, as Excel shows it.
    expect(bad.row).toBe(2)
    expect(bad.problems).toHaveLength(4)
    expect(bad.problems.join(' ')).toMatch(/not an email address/)
    expect(bad.problems.join(' ')).toMatch(/No name/)
    expect(bad.problems.join(' ')).toMatch(/not a role/)
    expect(bad.problems.join(' ')).toMatch(/no location called "Atlantis"/)

    expect(res.body.data.rows[1].problems).toEqual([])
    expect(res.body.data.valid).toBe(1)
    expect(res.body.data.problems).toBe(1)
  })

  it('catches somebody who already has an account', async () => {
    const file = await sheet([[fx.employee.email, 'Already Here', '', '']])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(res.body.data.rows[0].problems.join(' ')).toMatch(/already has an account/i)
  })

  /** And points at the row it clashes with, so it can be found. */
  it('catches a duplicate inside the file', async () => {
    const file = await sheet([
      ['twice@example.com', 'First', '', ''],
      ['twice@example.com', 'Second', '', ''],
    ])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(res.body.data.rows[1].problems.join(' ')).toMatch(/Same address as row 2/)
  })

  /** Trailing blanks are normal in a spreadsheet, not mistakes. */
  it('ignores wholly empty rows rather than complaining about them', async () => {
    const file = await sheet([
      ['aster@example.com', 'Aster Bekele', '', ''],
      ['', '', '', ''],
      ['', '', '', ''],
    ])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(res.body.data.rows).toHaveLength(1)
  })

  it('accepts a CSV, which is what Save As usually produces', async () => {
    const file = csv('Email,Full name,Role,Home location\naster@example.com,Aster Bekele,ADMIN,\n')

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'text/csv')
      .set('x-filename', 'people.csv')

    expect(res.status).toBe(200)
    expect(res.body.data.valid).toBe(1)
    expect(res.body.data.rows[0].role).toBe('ADMIN')
  })

  it('works on a file with no header row', async () => {
    const file = await sheet([['aster@example.com', 'Aster Bekele', '', '']], false)

    const res = await (await owner())
      .post('/api/v1/users/import/preview', file)
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(res.body.data.valid).toBe(1)
    expect(res.body.data.rows[0].row).toBe(1)
  })

  it('refuses a file with more rows than can be invited at once', async () => {
    const many = Array.from({ length: imports.MAX_IMPORT_ROWS + 1 }, (_, i) => [
      `p${i}@example.com`,
      `Person ${i}`,
      '',
      '',
    ])

    const res = await (await owner())
      .post('/api/v1/users/import/preview', await sheet(many))
      .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

    expect(res.status).toBe(422)
    expect(res.body.error.message).toMatch(/most that can be invited/i)
  })

  it('is closed to anyone but an owner', async () => {
    const file = await sheet([['aster@example.com', 'Aster Bekele', '', '']])

    for (const who of [fx.admin.email, fx.employee.email]) {
      const client = await signIn(who)
      const res = await client
        .post('/api/v1/users/import/preview', file)
        .set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      expect(res.status, `${who} should not be able to preview an import`).toBe(403)
    }
  })
})

describe('commit', () => {
  it('invites everyone given, and emails each of them', async () => {
    const res = await (await owner()).post('/api/v1/users/import', {
      people: [
        { email: 'aster@example.com', fullName: 'Aster Bekele', role: 'EMPLOYEE' },
        { email: 'dawit@example.com', fullName: 'Dawit Haile', role: 'ADMIN' },
      ],
    })

    expect(res.status).toBe(200)
    expect(res.body.data.invited).toBe(2)
    expect(res.body.data.failed).toEqual([])

    const created = await prisma.user.findMany({
      where: { email: { in: ['aster@example.com', 'dawit@example.com'] } },
      select: { email: true, status: true, role: true, passwordHash: true },
    })
    expect(created).toHaveLength(2)
    // INVITED, never ACTIVE, and never with a password we chose for them.
    for (const u of created) {
      expect(u.status).toBe('INVITED')
      expect(u.passwordHash).toBeNull()
    }

    /*
     * Checked against the MAILER, not the outbox. Invitations are sent
     * directly rather than queued — they carry a single-use token and are
     * not retried — so they never appear in email_outbox or the admin email
     * log. Worth knowing when one goes missing: the recovery is Resend on
     * the users page, not a look in the log.
     */
    const invited = mailer.sent.filter(m => /invited to/i.test(m.subject)).map(m => m.to)
    expect(invited).toContain('aster@example.com')
    expect(invited).toContain('dawit@example.com')
  })

  /*
   * One bad row must not undo the good ones. Thirty-nine people should not
   * go un-invited because the fortieth collided with an account created
   * while the admin was reading the preview.
   */
  it('invites the good rows and reports the ones that failed', async () => {
    const res = await (await owner()).post('/api/v1/users/import', {
      people: [
        { email: 'aster@example.com', fullName: 'Aster Bekele' },
        { email: fx.employee.email, fullName: 'Clash' },
        { email: 'dawit@example.com', fullName: 'Dawit Haile' },
      ],
    })

    expect(res.body.data.invited).toBe(2)
    expect(res.body.data.failed).toHaveLength(1)
    expect(res.body.data.failed[0].email).toBe(fx.employee.email)
  })

  it('records the home location when one is given', async () => {
    await (await owner()).post('/api/v1/users/import', {
      people: [
        { email: 'aster@example.com', fullName: 'Aster Bekele', homeLocationId: fx.hqId },
      ],
    })

    const created = await prisma.user.findFirstOrThrow({
      where: { email: 'aster@example.com' },
      select: { homeLocationId: true },
    })
    expect(created.homeLocationId).toBe(fx.hqId)
  })

  it('is closed to anyone but an owner', async () => {
    const admin = await signIn(fx.admin.email)
    const res = await admin.post('/api/v1/users/import', {
      people: [{ email: 'aster@example.com', fullName: 'Aster Bekele' }],
    })

    expect(res.status).toBe(403)
    expect(await prisma.user.count({ where: { email: 'aster@example.com' } })).toBe(0)
  })

  /** The rows are re-checked here, so a client cannot post what it did not preview. */
  it('rejects a malformed address even though the preview would have caught it', async () => {
    const res = await (await owner()).post('/api/v1/users/import', {
      people: [{ email: 'not-an-address', fullName: 'Nope' }],
    })

    expect(res.status).toBe(422)
    expect(await prisma.user.count({ where: { fullName: 'Nope' } })).toBe(0)
  })

  it('refuses an empty list', async () => {
    const res = await (await owner()).post('/api/v1/users/import', { people: [] })
    expect(res.status).toBe(422)
  })
})
