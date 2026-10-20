/**
 * Inviting many people at once, from a spreadsheet.
 *
 * Three steps, in this order on purpose: take the template, upload what you
 * filled in, then see exactly who is about to be emailed before anyone is.
 * The commit sends a real invitation to every person in the list, so it is
 * the one action here that cannot be taken back — and it is shown last, with
 * a count, rather than being the thing that happens when you choose a file.
 *
 * Specification: docs/05-api-spec.md section 6.
 */

import { AlertTriangle, Check, Download, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { ApiError } from '../../api/client.js'
import {
  useCommitImport,
  usePreviewImport,
  type ImportPreview,
  type ImportResult,
} from '../../api/hooks.js'
import { Button, ErrorNotice, Modal, useToast } from '../../components/ui/index.js'
import s from './admin.module.css'

export function UserImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)

  const [filename, setFilename] = useState<string | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState<unknown>(null)

  const previewImport = usePreviewImport()
  const commitImport = useCommitImport()

  const reset = () => {
    setFilename(null)
    setPreview(null)
    setResult(null)
    setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  const close = () => {
    reset()
    onClose()
  }

  const choose = (file: File | undefined) => {
    if (!file) return
    setError(null)
    setResult(null)
    setFilename(file.name)
    previewImport.mutate(file, {
      onSuccess: setPreview,
      onError: err => {
        setPreview(null)
        setError(err)
      },
    })
  }

  const invite = () => {
    if (!preview) return
    const people = preview.rows
      .filter(r => r.problems.length === 0)
      .map(r => ({
        email: r.email,
        fullName: r.fullName,
        role: r.role,
        homeLocationId: r.homeLocationId,
      }))

    commitImport.mutate(people, {
      onSuccess: outcome => {
        setResult(outcome)
        setPreview(null)
        toast.show(
          outcome.invited === 1 ? '1 person invited' : `${outcome.invited} people invited`,
        )
      },
      onError: setError,
    })
  }

  return (
    <Modal
      open={open}
      onOpenChange={next => !next && close()}
      title="Invite people from a spreadsheet"
      description="Each person gets an email with a link and chooses their own password. Nobody is sent a password."
      wide
      footer={
        <>
          <Button onClick={close}>{result ? 'Done' : 'Cancel'}</Button>
          {preview && preview.valid > 0 && (
            <Button variant="primary" onClick={invite} loading={commitImport.isPending}>
              {preview.valid === 1 ? 'Invite 1 person' : `Invite ${preview.valid} people`}
            </Button>
          )}
        </>
      }
    >
      <ol className={s.steps}>
        <li>
          <strong>Take the template.</strong> It lists your locations and the roles that exist,
          so the common mistakes cannot be made.
          <div className={s.stepAction}>
            {/*
              A plain link, not a fetch. The browser downloads it with the
              session cookie attached, which is simpler and gives a real
              save dialog rather than a blob the page has to assemble.
            */}
            <a className={s.downloadLink} href="/api/v1/users/import/template" download>
              <Download size={15} aria-hidden /> Download the template
            </a>
          </div>
        </li>

        <li>
          <strong>Fill it in and upload it.</strong> One row per person. Excel or CSV.
          <div className={s.stepAction}>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={e => choose(e.target.files?.[0])}
              className={s.fileInput}
              aria-label="Spreadsheet of people to invite"
            />
          </div>
        </li>
      </ol>

      {previewImport.isPending && <p className={s.muted}>Reading the file…</p>}

      {error !== null && (
        <ErrorNotice
          title={
            error instanceof ApiError && error.status === 422
              ? 'That file could not be read'
              : 'Something went wrong'
          }
          error={error}
        />
      )}

      {preview && <Preview preview={preview} />}
      {result && <Result result={result} />}
    </Modal>
  )
}

/**
 * What is about to happen, before it happens.
 *
 * Problem rows are listed in full rather than counted, with the row number
 * from the file, because the person has to go back to Excel and fix them —
 * and "3 rows had problems" does not tell them where to look.
 */
function Preview({ preview }: { preview: ImportPreview }) {
  const bad = preview.rows.filter(r => r.problems.length > 0)

  return (
    <div className={s.previewWrap}>
      <p className={s.previewSummary}>
        <Check size={15} aria-hidden className={s.okIcon} />
        <strong>{preview.valid}</strong> ready to invite
        {preview.problems > 0 && (
          <>
            {' · '}
            <AlertTriangle size={15} aria-hidden className={s.warnIcon} />
            <strong>{preview.problems}</strong> to fix
          </>
        )}
      </p>

      {bad.length > 0 && (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.problemTable}`}>
            <caption className={s.tableCaption}>
              These rows are skipped. Fix them in the file and upload it again.
            </caption>
            <thead>
              <tr>
                <th scope="col">Row</th>
                <th scope="col">Email</th>
                <th scope="col">Problem</th>
              </tr>
            </thead>
            <tbody>
              {bad.map(r => (
                <tr key={r.row}>
                  <th scope="row">{r.row}</th>
                  <td className={s.muted}>{r.email || '—'}</td>
                  <td>{r.problems.join('. ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview.valid > 0 && (
        <p className={s.muted}>
          Nothing has been sent yet. Inviting emails every one of the {preview.valid} ready rows.
        </p>
      )}
    </div>
  )
}

function Result({ result }: { result: ImportResult }) {
  return (
    <div className={s.previewWrap}>
      <p className={s.previewSummary}>
        <Check size={15} aria-hidden className={s.okIcon} />
        <strong>{result.invited}</strong> invited
      </p>

      {result.failed.length > 0 && (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.problemTable}`}>
            <caption className={s.tableCaption}>
              These could not be invited. Everyone else was.
            </caption>
            <thead>
              <tr>
                <th scope="col">Email</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {result.failed.map(f => (
                <tr key={f.email}>
                  <th scope="row">{f.email}</th>
                  <td>{f.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
