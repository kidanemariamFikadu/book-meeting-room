/**
 * Bulk user invitation from a spreadsheet (docs/05-api-spec.md section 6).
 *
 * The upload is a RAW BODY rather than multipart form data. One file with no
 * other fields does not need a multipart parser, and not adding one keeps a
 * dependency — and a well-known class of parser bug — out of the project.
 * The filename travels in a header instead.
 */

import { Router, raw } from 'express'
import { z } from 'zod'

import { actorOf, requireAuth } from '../../../middleware/auth.js'
import { validate } from '../../../middleware/validate.js'
import { importLimiter } from '../../../middleware/rateLimit.js'
import { ValidationError } from '../../../domain/errors.js'
import * as imports from '../../../services/UserImportService.js'

export const userImportRouter: Router = Router()

userImportRouter.use(requireAuth)

/**
 * Generous enough for 500 rows with formatting, small enough that an
 * accidental upload of something else is refused before it is parsed.
 */
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

const SPREADSHEET_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
  'application/octet-stream',
]

userImportRouter.get('/template', importLimiter, async (req, res, next) => {
  try {
    const file = await imports.buildTemplate(actorOf(req))

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    res.setHeader('Content-Disposition', 'attachment; filename="book-meeting-room-people.xlsx"')
    // A template that reflects the organization's current locations must not
    // be served from a cache after a location is added.
    res.setHeader('Cache-Control', 'no-store')
    res.send(file)
  } catch (err) {
    next(err)
  }
})

userImportRouter.post(
  '/preview',
  importLimiter,
  raw({ type: SPREADSHEET_TYPES, limit: MAX_UPLOAD_BYTES }),
  async (req, res, next) => {
    try {
      const body = req.body as Buffer
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new ValidationError('No file was uploaded')
      }

      const header = req.get('x-filename')
      const filename = typeof header === 'string' && header.length <= 255 ? header : 'upload.xlsx'

      res.json({ data: await imports.preview(actorOf(req), body, filename) })
    } catch (err) {
      next(err)
    }
  },
)

/*
 * The rows are re-validated by `invite` for every person, so a client that
 * posted something other than what it previewed gains nothing: the same
 * checks run again, one at a time, against the database as it is now.
 */
const commitSchema = z
  .object({
    people: z
      .array(
        z
          .object({
            email: z.string().trim().toLowerCase().email(),
            fullName: z.string().trim().min(1).max(120),
            role: z.enum(['EMPLOYEE', 'ADMIN', 'OWNER']).optional(),
            homeLocationId: z.string().uuid().nullable().optional(),
          })
          .strict(),
      )
      .min(1, 'There is nobody to invite')
      .max(imports.MAX_IMPORT_ROWS),
  })
  .strict()

userImportRouter.post('/', importLimiter, validate(commitSchema), async (req, res, next) => {
  try {
    const { people } = req.body as z.infer<typeof commitSchema>
    res.json({ data: await imports.commit(actorOf(req), people, req.ip) })
  } catch (err) {
    next(err)
  }
})
