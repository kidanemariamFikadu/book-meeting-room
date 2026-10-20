/**
 * Inviting many people at once, from a spreadsheet.
 *
 * The journey that matters is the whole one: take the template, fill it in,
 * upload it, see what is wrong BEFORE anyone is emailed, then invite. The
 * commit is the only irreversible step in the admin screens, so the preview
 * in front of it is the part worth testing hardest.
 *
 * Specification: docs/05-api-spec.md section 6.
 */

import ExcelJS from 'exceljs'
import { ACCOUNTS, expect, reseed, signIn, test } from './fixtures.js'

test.beforeEach(() => {
  reseed()
})

/** A filled-in sheet, in memory, as somebody using the template would make. */
async function sheet(rows: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('People')
  ws.addRow(['Email', 'Full name', 'Role', 'Home location'])
  for (const r of rows) ws.addRow(r)
  return Buffer.from(await wb.xlsx.writeBuffer())
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function openImport(page: import('@playwright/test').Page) {
  await signIn(page, ACCOUNTS.owner)
  await page.goto('/admin/users')
  await page.getByRole('button', { name: /Import from a spreadsheet/i }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

async function upload(page: import('@playwright/test').Page, buffer: Buffer, name = 'people.xlsx') {
  await page
    .getByLabel('Spreadsheet of people to invite')
    .setInputFiles({ name, mimeType: XLSX, buffer })
}

test.describe('bulk invitation', () => {
  test('the template downloads as a real spreadsheet', async ({ page }) => {
    const dialog = await openImport(page)

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('link', { name: /Download the template/i }).click(),
    ])

    expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
  })

  test('a clean sheet previews as ready, and invites nobody yet', async ({ page }) => {
    const dialog = await openImport(page)
    await upload(
      page,
      await sheet([
        ['aster@example.com', 'Aster Bekele', 'EMPLOYEE', 'Head Office'],
        ['dawit@example.com', 'Dawit Haile', 'ADMIN', ''],
      ]),
    )

    // The summary line as a whole: a bare '2' also matches a row number.
    await expect(dialog.getByText(/2.*ready to invite/i)).toBeVisible()
    // Said plainly, because the next click is the irreversible one.
    await expect(dialog.getByText(/Nothing has been sent yet/i)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Invite 2 people' })).toBeVisible()
  })

  /**
   * The problems are listed with their row numbers, not counted. The person
   * has to go back to Excel and fix them, and "3 rows had problems" does not
   * tell them where to look.
   */
  test('bad rows are listed by row number with what is wrong', async ({ page }) => {
    const dialog = await openImport(page)
    await upload(
      page,
      await sheet([
        ['not-an-address', '', 'WIZARD', 'Atlantis'],
        ['fine@example.com', 'Fine Person', '', ''],
      ]),
    )

    await expect(dialog.getByText(/to fix/i)).toBeVisible()
    await expect(dialog.getByText(/These rows are skipped/i)).toBeVisible()
    await expect(dialog.getByRole('cell', { name: /not an email address/ })).toBeVisible()
    // Only the good one is offered.
    await expect(dialog.getByRole('button', { name: 'Invite 1 person' })).toBeVisible()
  })

  test('somebody who already has an account is caught before they are emailed', async ({
    page,
  }) => {
    const dialog = await openImport(page)
    await upload(page, await sheet([[ACCOUNTS.alice, 'Alice Again', '', '']]))

    await expect(dialog.getByText(/already has an account/i)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /^Invite/ })).toHaveCount(0)
  })

  /** The whole point: they end up in the list, invited. */
  test('inviting creates the accounts and reports how many', async ({ page }) => {
    const dialog = await openImport(page)
    await upload(
      page,
      await sheet([
        ['aster@example.com', 'Aster Bekele', 'EMPLOYEE', 'Head Office'],
        ['dawit@example.com', 'Dawit Haile', 'ADMIN', ''],
      ]),
    )

    await dialog.getByRole('button', { name: 'Invite 2 people' }).click()
    await expect(dialog.getByText(/invited/i).first()).toBeVisible()
    await dialog.getByRole('button', { name: 'Done' }).click()

    await expect(page.getByText('aster@example.com')).toBeVisible()
    await expect(page.getByText('dawit@example.com')).toBeVisible()
  })

  test('a CSV works too, since that is what Save As usually produces', async ({ page }) => {
    const dialog = await openImport(page)
    await page.getByLabel('Spreadsheet of people to invite').setInputFiles({
      name: 'people.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Email,Full name,Role,Home location\naster@example.com,Aster Bekele,,\n'),
    })

    await expect(dialog.getByText(/ready to invite/i)).toBeVisible()
  })

  test('an unreadable file says so rather than failing silently', async ({ page }) => {
    const dialog = await openImport(page)
    await page.getByLabel('Spreadsheet of people to invite').setInputFiles({
      name: 'notes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(''),
    })

    await expect(dialog.getByText(/could not be read|empty/i)).toBeVisible()
  })
})
