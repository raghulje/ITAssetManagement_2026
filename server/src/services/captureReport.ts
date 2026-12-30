import { all, get, run, now } from '../db/index.js'
import { inventoryDomainClause, tableHasColumn } from './domainAuth.js'
import { ensureAssetCapturesTable } from './assetCaptures.js'
import { mailConfigured, sendMail } from './mail.js'
import { brandedEmail } from './notify.js'

const TZ = 'Asia/Kolkata'
const MIN_SIDE_PHOTOS = 4

export type CaptureStatus = 'done' | 'partial' | 'none'

export type CaptureAssetRow = {
  id: number
  assetTag: string
  name: string
  serial: string
  company: string
  location: string
  assignedTo: string
  manufacturer: string
  sides: number
  serialPhotos: number
  licensePhotos: number
  videos: number
  licenseRequired: boolean
  status: CaptureStatus
  missing: string[]
  lastCapturedAt: string | null
  href: string
}

export type CaptureReport = {
  domain: string
  generatedAt: string
  totals: {
    assets: number
    done: number
    notDone: number
    partial: number
    none: number
    donePct: number
  }
  assets: CaptureAssetRow[]
}

type ScheduleRow = {
  enabled: number
  frequency: string
  weekday: number
  send_time: string
  domain_code: string
  recipient_user_ids: string | null
  extra_emails: string | null
  last_sent_key: string | null
  last_sent_at: string | null
}

export type CaptureSchedule = {
  enabled: boolean
  frequency: 'daily' | 'weekly'
  weekday: number
  sendTime: string
  domain: 'it' | 'admin' | 'all'
  recipientUserIds: number[]
  extraEmails: string
  lastSentAt: string | null
  smtpConfigured: boolean
  appUsers: Array<{ id: number; name: string; email: string | null }>
}

function isAppleManufacturer(name: unknown) {
  const value = String(name || '').trim().toLowerCase()
  return value === 'apple' || value.startsWith('apple ') || value.startsWith('apple,')
}

function parseIds(raw: string | null) {
  if (!raw) return [] as number[]
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map(Number).filter((id) => id > 0) : []
  } catch {
    return []
  }
}

function parseEmails(raw: string | null) {
  return String(raw || '')
    .split(/[,\s;]+/)
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.includes('@'))
}

function kolkataParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ''
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
    weekday: weekdayMap[get('weekday')] ?? 0,
  }
}

function appBase() {
  return (process.env.PUBLIC_APP_URL || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '')
}

export async function ensureCaptureReportSchedule() {
  await run(`
    CREATE TABLE IF NOT EXISTS capture_report_schedule (
      id TINYINT UNSIGNED NOT NULL,
      enabled TINYINT(1) NOT NULL DEFAULT 0,
      frequency VARCHAR(16) NOT NULL DEFAULT 'weekly',
      weekday TINYINT UNSIGNED NOT NULL DEFAULT 1,
      send_time CHAR(5) NOT NULL DEFAULT '09:00',
      domain_code VARCHAR(16) NOT NULL DEFAULT 'it',
      recipient_user_ids TEXT NULL,
      extra_emails TEXT NULL,
      last_sent_key VARCHAR(32) NULL,
      last_sent_at DATETIME NULL,
      updated_at DATETIME NULL,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
  const row = await get<{ id: number }>(`SELECT id FROM capture_report_schedule WHERE id = 1`)
  if (!row) {
    await run(`
      INSERT INTO capture_report_schedule (id, enabled, frequency, weekday, send_time, domain_code, updated_at)
      VALUES (1, 0, 'weekly', 1, '09:00', 'it', ?)
    `, [now()])
  }
}

async function loadScheduleRow() {
  await ensureCaptureReportSchedule()
  return get<ScheduleRow>(`SELECT * FROM capture_report_schedule WHERE id = 1`)
}

export async function listCaptureReportUsers() {
  const rows = await all<{ id: number; first_name: string; last_name: string; username: string; email: string | null }>(`
    SELECT id, first_name, last_name, username, email
    FROM users
    WHERE deleted_at IS NULL AND activated = 1
    ORDER BY first_name, last_name, username
  `)
  return rows.map((row) => ({
    id: Number(row.id),
    name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.username,
    email: row.email,
  }))
}

export async function getCaptureSchedule(): Promise<CaptureSchedule> {
  const row = await loadScheduleRow()
  const frequency = row?.frequency === 'daily' ? 'daily' : 'weekly'
  const domain = row?.domain_code === 'admin' || row?.domain_code === 'all' ? row.domain_code : 'it'
  return {
    enabled: Number(row?.enabled) === 1,
    frequency,
    weekday: Math.min(6, Math.max(0, Number(row?.weekday ?? 1))),
    sendTime: /^\d{2}:\d{2}$/.test(String(row?.send_time || '')) ? String(row?.send_time) : '09:00',
    domain,
    recipientUserIds: parseIds(row?.recipient_user_ids || null),
    extraEmails: String(row?.extra_emails || ''),
    lastSentAt: row?.last_sent_at || null,
    smtpConfigured: mailConfigured(),
    appUsers: await listCaptureReportUsers(),
  }
}

export async function saveCaptureSchedule(input: {
  enabled?: unknown
  frequency?: unknown
  weekday?: unknown
  sendTime?: unknown
  domain?: unknown
  recipientUserIds?: unknown
  extraEmails?: unknown
}) {
  await ensureCaptureReportSchedule()
  const frequency = String(input.frequency || '') === 'daily' ? 'daily' : 'weekly'
  const weekday = Math.min(6, Math.max(0, Number(input.weekday ?? 1)))
  const sendTime = /^\d{2}:\d{2}$/.test(String(input.sendTime || '')) ? String(input.sendTime) : '09:00'
  const domain = input.domain === 'admin' || input.domain === 'all' ? input.domain : 'it'
  const ids = Array.isArray(input.recipientUserIds)
    ? [...new Set(input.recipientUserIds.map(Number).filter((id) => id > 0))]
    : []
  const extra = parseEmails(String(input.extraEmails || '')).join(', ')
  await run(`
    UPDATE capture_report_schedule
    SET enabled = ?, frequency = ?, weekday = ?, send_time = ?, domain_code = ?,
        recipient_user_ids = ?, extra_emails = ?, updated_at = ?
    WHERE id = 1
  `, [input.enabled ? 1 : 0, frequency, weekday, sendTime, domain, JSON.stringify(ids), extra, now()])
  return getCaptureSchedule()
}

function classify(row: {
  sides: number
  serialPhotos: number
  licensePhotos: number
  videos: number
  licenseRequired: boolean
}) {
  const missing: string[] = []
  if (row.sides < MIN_SIDE_PHOTOS) missing.push(`Sides ${row.sides}/${MIN_SIDE_PHOTOS}`)
  if (row.serialPhotos < 1) missing.push('Serial photo')
  if (row.licenseRequired && row.licensePhotos < 1) missing.push('Windows license photo')
  if (row.videos < 1) missing.push('Video')
  const any = row.sides + row.serialPhotos + row.licensePhotos + row.videos > 0
  const status: CaptureStatus = missing.length === 0 ? 'done' : any ? 'partial' : 'none'
  return { status, missing }
}

export async function captureReport(opts: {
  permissions?: Record<string, unknown> | null
  domain?: unknown
}): Promise<CaptureReport> {
  await ensureAssetCapturesTable()
  const requested = opts.domain === 'all' ? undefined : opts.domain
  const domain = await inventoryDomainClause(opts.permissions, requested, 'a')
  const hasAssetMfr = await tableHasColumn('assets', 'manufacturer_id')
  const rows = await all<{
    id: number
    asset_tag: string
    name: string | null
    serial: string | null
    company_name: string | null
    location_name: string | null
    manufacturer_name: string | null
    assigned_to_name: string | null
    sides: number
    serial_photos: number
    license_photos: number
    videos: number
    last_captured_at: string | null
  }>(`
    SELECT a.id, a.asset_tag, a.name, a.serial,
      c.name AS company_name,
      l.name AS location_name,
      ${hasAssetMfr ? 'COALESCE(am.name, mm.name)' : 'mm.name'} AS manufacturer_name,
      COALESCE(
        CASE
          WHEN a.assigned_to IS NULL THEN ''
          WHEN a.assigned_type = 'employee' THEN (
            SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, '')))
            FROM employees WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'consultant' THEN (
            SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, '')))
            FROM consultants WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'intern' THEN (
            SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, '')))
            FROM interns WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'location' THEN (
            SELECT name FROM locations WHERE id = a.assigned_to
          )
          ELSE (
            SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, '')))
            FROM users WHERE id = a.assigned_to
          )
        END,
        ''
      ) AS assigned_to_name,
      COALESCE(SUM(CASE WHEN cap.capture_kind = 'photo' OR (cap.capture_kind IS NULL AND cap.mime_type LIKE 'image/%') THEN 1 ELSE 0 END), 0) AS sides,
      COALESCE(SUM(CASE WHEN cap.capture_kind = 'serial' THEN 1 ELSE 0 END), 0) AS serial_photos,
      COALESCE(SUM(CASE WHEN cap.capture_kind IN ('license', 'license_key') THEN 1 ELSE 0 END), 0) AS license_photos,
      COALESCE(SUM(CASE WHEN cap.capture_kind = 'video' OR cap.mime_type LIKE 'video/%' THEN 1 ELSE 0 END), 0) AS videos,
      MAX(COALESCE(cap.captured_at, cap.created_at)) AS last_captured_at
    FROM assets a
    LEFT JOIN companies c ON c.id = a.company_id
    LEFT JOIN locations l ON l.id = a.location_id
    LEFT JOIN models m ON m.id = a.model_id
    LEFT JOIN manufacturers mm ON mm.id = m.manufacturer_id
    ${hasAssetMfr ? 'LEFT JOIN manufacturers am ON am.id = a.manufacturer_id' : ''}
    LEFT JOIN asset_captures cap ON cap.asset_id = a.id AND cap.deleted_at IS NULL
    WHERE a.deleted_at IS NULL
      ${domain.sql}
    GROUP BY a.id
    ORDER BY a.asset_tag ASC
  `, domain.params)

  const assets = rows.map((row) => {
    const licenseRequired = !isAppleManufacturer(row.manufacturer_name)
    const counts = {
      sides: Number(row.sides) || 0,
      serialPhotos: Number(row.serial_photos) || 0,
      licensePhotos: Number(row.license_photos) || 0,
      videos: Number(row.videos) || 0,
      licenseRequired,
    }
    const result = classify(counts)
    return {
      id: Number(row.id),
      assetTag: String(row.asset_tag || ''),
      name: String(row.name || ''),
      serial: String(row.serial || ''),
      company: String(row.company_name || ''),
      location: String(row.location_name || ''),
      assignedTo: String(row.assigned_to_name || ''),
      manufacturer: String(row.manufacturer_name || ''),
      ...counts,
      status: result.status,
      missing: result.missing,
      lastCapturedAt: row.last_captured_at,
      href: `/hardware/${row.id}?tab=captures`,
    }
  })

  const done = assets.filter((row) => row.status === 'done').length
  const partial = assets.filter((row) => row.status === 'partial').length
  const none = assets.filter((row) => row.status === 'none').length
  const total = assets.length
  return {
    domain: String(opts.domain || 'it'),
    generatedAt: new Date().toISOString(),
    totals: {
      assets: total,
      done,
      notDone: partial + none,
      partial,
      none,
      donePct: total ? Math.round((done / total) * 100) : 0,
    },
    assets,
  }
}

async function mappedEmails(schedule: CaptureSchedule) {
  const selected = new Set(schedule.recipientUserIds)
  const fromUsers = schedule.appUsers
    .filter((user) => selected.has(user.id))
    .map((user) => String(user.email || '').trim().toLowerCase())
  return [...new Set([...fromUsers, ...parseEmails(schedule.extraEmails)].filter((email) => email.includes('@')))]
}

function reportEmail(report: CaptureReport, site: string) {
  const notDone = report.assets.filter((row) => row.status !== 'done')
  const preview = notDone.slice(0, 25)
  const lines = preview.map((row) => `${row.assetTag}${row.name ? ` — ${row.name}` : ''} (${row.missing.join(', ') || 'Not captured'})`)
  const more = notDone.length > preview.length ? `; and ${notDone.length - preview.length} more on the capture report` : ''
  const { html, text } = brandedEmail({
    title: 'Asset capture report',
    intro: `${report.totals.done} of ${report.totals.assets} assets have a complete capture pack. ${report.totals.notDone} still need capture.`,
    fields: [
      { label: 'Assets', value: String(report.totals.assets) },
      { label: 'Capture done', value: `${report.totals.done} (${report.totals.donePct}%)` },
      { label: 'Capture not done', value: String(report.totals.notDone) },
      { label: 'Started, still incomplete', value: String(report.totals.partial) },
      { label: 'No captures yet', value: String(report.totals.none) },
      { label: 'Still to capture', value: lines.length ? `${lines.join('; ')}${more}` : 'None' },
    ],
    ctaLabel: 'Open capture report',
    ctaUrl: `${appBase()}/capture-report`,
    footerNote: 'A complete pack is 4 side photos, a serial photo, a 10-second video, and a Windows license photo unless the device is Apple.',
  })
  return {
    subject: `[${site}] Asset capture report — ${report.totals.done} done, ${report.totals.notDone} not done`,
    html,
    text,
  }
}

async function siteName() {
  const row = await get<{ site_name?: string }>(`SELECT site_name FROM settings WHERE id = 1`)
  return String(row?.site_name || 'Refex')
}

export async function sendCaptureReportEmail(opts?: { force?: boolean }) {
  const schedule = await getCaptureSchedule()
  if (!opts?.force && !schedule.enabled) return { sent: false, skippedReason: 'Capture report schedule is off' }
  if (!mailConfigured()) return { sent: false, skippedReason: 'SMTP is not configured' }
  const emails = await mappedEmails(schedule)
  if (!emails.length) return { sent: false, skippedReason: 'Map at least one recipient with an email address' }

  const domain = schedule.domain
  const permissions = { superuser: '1', admin: '1' }
  const report = await captureReport({ permissions, domain: domain === 'all' ? undefined : domain })
  const mail = reportEmail(report, await siteName())
  const sentTo: string[] = []
  for (const to of emails) {
    await sendMail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      emailType: 'capture_report',
      relatedType: 'report',
    })
    sentTo.push(to)
  }
  const stamp = kolkataParts()
  const key = schedule.frequency === 'weekly' ? `${stamp.day}-w${schedule.weekday}` : stamp.day
  await run(`UPDATE capture_report_schedule SET last_sent_key = ?, last_sent_at = ? WHERE id = 1`, [key, now()])
  return { sent: true, emailedTo: sentTo.join(', '), done: report.totals.done, notDone: report.totals.notDone }
}

function scheduleDue(schedule: CaptureSchedule, lastKey: string | null) {
  if (!schedule.enabled) return false
  const stamp = kolkataParts()
  if (stamp.time < schedule.sendTime) return false
  if (schedule.frequency === 'weekly' && stamp.weekday !== schedule.weekday) return false
  const key = schedule.frequency === 'weekly' ? `${stamp.day}-w${schedule.weekday}` : stamp.day
  return lastKey !== key
}

let timer: ReturnType<typeof setInterval> | null = null
let running = false

export function startCaptureReportScheduler() {
  const minutes = Number(process.env.CAPTURE_REPORT_INTERVAL_MINUTES ?? 5)
  if (!minutes || minutes < 1) {
    console.log('Capture report scheduler disabled (CAPTURE_REPORT_INTERVAL_MINUTES=0)')
    return
  }
  console.log(`Asset capture report scheduler enabled every ${minutes} minute(s). Emails go only to mapped recipients.`)
  const tick = async () => {
    if (running) return
    running = true
    try {
      const row = await loadScheduleRow()
      const schedule = await getCaptureSchedule()
      if (!scheduleDue(schedule, row?.last_sent_key || null)) return
      const result = await sendCaptureReportEmail()
      if (result.sent) console.log(`Asset capture report emailed to ${result.emailedTo}`)
      else console.log(`Asset capture report skipped: ${result.skippedReason}`)
    } catch (e) {
      console.error('Capture report scheduler failed:', e instanceof Error ? e.message : e)
    } finally {
      running = false
    }
  }
  setTimeout(() => { void tick() }, 35_000)
  timer = setInterval(() => { void tick() }, minutes * 60_000)
  return timer
}
