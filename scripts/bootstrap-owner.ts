/**
 * Creates the organization and its first owner, interactively.
 *
 *   npm run bootstrap-owner
 *
 * This is how a production installation gets its first account. The seed
 * script refuses to run with NODE_ENV=production and would be wrong anyway —
 * it creates fictional rooms and accounts with a published password. The
 * alternative, shipping a default owner, is the single worst thing a
 * self-hosted application can do, so there isn't one.
 *
 * Deliberately interactive. The password is typed by the person who will use
 * it, never passed as an argument: an argument lands in the shell history, in
 * the process list, and in any CI log that echoes the command.
 *
 * Safe to run twice. It refuses once an owner exists rather than creating a
 * second one or overwriting the first.
 *
 * Specification: docs/09-configuration.md section 6, docs/08-security.md
 * section 8.
 */

import { Algorithm, hash } from '@node-rs/argon2'
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

/** Matches the cost used by the login path, so verification times agree. */
const ARGON2 = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const

const MIN_PASSWORD = 12

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'org'
  )
}

/** A readable list of IANA zones is not available, so this validates by trying. */
function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  /*
   * A line iterator rather than `readline/promises`.
   *
   * `rl.question()` from the promises API rejects with "readline was closed"
   * as soon as stdin ends, which is immediately when input is piped. That
   * makes the script impossible to drive from a script or a test, and the
   * failure looks like a bug in the prompt rather than in how it was fed.
   * Pulling lines from the async iterator works for a terminal and a pipe
   * alike.
   */
  const rl = createInterface({ input: stdin, crlfDelay: Infinity })
  const lines = rl[Symbol.asyncIterator]()

  const ask = async (question: string, fallback?: string): Promise<string> => {
    const suffix = fallback ? ` [${fallback}]` : ''
    stdout.write(`${question}${suffix}: `)

    const { value, done } = await lines.next()
    if (done) {
      throw new Error(
        `Input ended while waiting for "${question}". ` +
          'Run this in a terminal, or pipe one line per prompt.',
      )
    }
    const answer = String(value).trim()
    if (!stdin.isTTY) stdout.write(`${answer}\n`)
    return answer || fallback || ''
  }

  try {
    const existingOwner = await prisma.user.findFirst({
      where: { role: 'OWNER' },
      select: { email: true, organization: { select: { name: true } } },
    })

    if (existingOwner) {
      /*
       * Refused rather than offering to add another. If you have lost access,
       * the right recovery is a password reset through the normal flow or a
       * deliberate database change — not a command that quietly mints owners,
       * which is exactly the command an attacker with shell access wants.
       */
      console.error(
        `\nRefusing to run: ${existingOwner.organization.name} already has an owner ` +
          `(${existingOwner.email}).\n\n` +
          `To add another owner, sign in and invite them from Admin > Users.\n` +
          `To reset a lost password, use "Forgot password" on the sign-in page.\n`,
      )
      process.exitCode = 1
      return
    }

    console.log('\nBook Meeting Room — first-run setup\n')
    console.log('This creates your organization and its first owner account.')
    console.log('Nothing else is created: you add locations and rooms from the app.\n')

    const orgName = await ask('Organization name')
    if (!orgName) throw new Error('An organization name is required')

    const defaultTimezone = await ask('Default timezone (IANA, e.g. Africa/Addis_Ababa)', 'UTC')
    if (!isValidTimezone(defaultTimezone)) {
      throw new Error(
        `"${defaultTimezone}" is not a timezone this system recognises. ` +
          'Use an IANA name such as Europe/London or Africa/Addis_Ababa.',
      )
    }

    const fullName = await ask('Your full name')
    if (!fullName) throw new Error('A name is required')

    const email = (await ask('Your email address')).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error(`"${email}" does not look like an email address`)
    }

    /*
     * Not hidden as you type.
     *
     * Masking a password in a Node readline needs raw-mode keystroke handling
     * that breaks under Git Bash, PowerShell and most CI runners in different
     * ways, and a prompt that silently accepts nothing is worse than a
     * visible one. This runs once, on a machine you control. The warning
     * below says so plainly rather than pretending otherwise.
     */
    console.log('\nChoose a password. It will be VISIBLE as you type it.')
    console.log(`At least ${MIN_PASSWORD} characters.\n`)

    const password = await ask('Password')
    if (password.length < MIN_PASSWORD) {
      throw new Error(`That password is ${password.length} characters; use at least ${MIN_PASSWORD}`)
    }
    const again = await ask('Password again')
    if (password !== again) throw new Error('Those passwords do not match')

    const passwordHash = await hash(password, ARGON2)

    // One transaction: an organization with no owner is not a useful state to
    // leave behind if this fails halfway.
    const { organization, user } = await prisma.$transaction(async tx => {
      const organization = await tx.organization.create({
        data: {
          name: orgName,
          slug: slugify(orgName),
          defaultTimezone,
          settings: { create: {} },
        },
      })

      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          email,
          fullName,
          role: 'OWNER',
          status: 'ACTIVE',
          passwordHash,
        },
      })

      await tx.auditEvent.create({
        data: {
          organizationId: organization.id,
          actorId: user.id,
          actorLabel: fullName,
          actorSource: 'SYSTEM',
          eventType: 'USER_INVITED',
          entityType: 'user',
          entityId: user.id,
          reason: 'First owner created by bootstrap-owner',
          after: { email, role: 'OWNER' },
        },
      })

      return { organization, user }
    })

    console.log(`\nDone.\n`)
    console.log(`  Organization  ${organization.name}`)
    console.log(`  Timezone      ${organization.defaultTimezone}`)
    console.log(`  Owner         ${user.email}\n`)
    console.log('Sign in, then add a location and your first rooms.')
    console.log('Nobody else can sign in until you invite them from Admin > Users.\n')
  } finally {
    rl.close()
    await prisma.$disconnect()
  }
}

main().catch((err: unknown) => {
  console.error(`\n${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
  void prisma.$disconnect()
})
