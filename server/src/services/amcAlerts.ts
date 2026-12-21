import { all, get, run, now } from '../db/index.js'
import { ensureAmcColumns } from './amc.js'
import { mailConfigured, sendMail } from './mail.js'
import { brandedEmail } from './notify.js'

/**
 * IT asset AMC reminders.
 * Email is on. WhatsApp stays off until the template and params are provided.
 */
export const AMC_EMAIL_SEND_ENABLED = true
export const AMC_WHATSAPP_SEND_ENABLED = false
export const AMC_NOTIFY_SEND_ENABLED = AMC_EMAIL_SEND_ENABLED

export const AMC_REMINDER_DAYS = [60, 45, 30, 7, 6, 5, 4, 3, 2, 1] as const

export const AMC_NOTIFY_CHANNELS = ['email', 'whatsapp'] as const

export type AmcReminder = {
  asset_id: number
  asset_tag: string
  name: string | null
  amc_end: string
  days_left: number
  message: string
  channels: typeof AMC_NOTIFY_CHANNELS
}

function displayDate(ymd: string) {
  const [year, month, day] = String(ymd || '').slice(0, 10).split('-').map(Number)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  if (!year || !month || !day || !months[month - 1]) return ymd
  return `${day} ${months[month - 1]} ${year}`
}

function reminderMessage(tag: string, name: string | null, daysLeft: number, end: string) {
  const label = name ? `${tag} — ${name}` : tag
  const when = displayDate(end)
  if (daysLeft === 1) return `AMC for ${label} is going to end tomorrow (${when}).`
  if (daysLeft <= 7) return `AMC for ${label} is going to end in ${daysLeft} days (${when}).`
  return `AMC for ${label} ends in ${daysLeft} days, on ${when}.`
}

function reminderHeadline(daysLeft: number) {
  if (daysLeft === 1) return "This asset's AMC is going to end tomorrow."
  return `This asset's AMC is going to end in ${daysLeft} days.`
}

function assetUrl(assetId: number) {
  return `${appBase()}/hardware/${assetId}`
}

function appBase() {
  return (process.env.PUBLIC_APP_URL || process.env.FRONTEND_URL || 'http://localhost:3053').replace(/\/$/, '')
}

async function siteName() {
  const row = await get<{ site_name?: string }>(`SELECT site_name FROM settings WHERE id = 1`)
  return row?.site_name || 'Refex IT Asset Management'
}

/** IT assets whose AMC ends on a configured reminder day. */
export async function listDueAmcReminders(): Promise<AmcReminder[]> {
  await ensureAmcColumns()
  const rows = await all<{
    id: number
    asset_tag: string
    name: string | null
    amc_end: string
    days_left: number
  }>(`
    SELECT a.id, a.asset_tag, a.name, a.amc_end,
      DATEDIFF(a.amc_end, CURDATE()) AS days_left
    FROM assets a
    LEFT JOIN asset_domains d ON d.id = a.domain_id
    WHERE a.deleted_at IS NULL
      AND a.amc_enabled = 1
      AND a.amc_end IS NOT NULL
      AND (d.code = 'it' OR a.domain_id IS NULL)
      AND DATEDIFF(a.amc_end, CURDATE()) IN (${AMC_REMINDER_DAYS.join(', ')})
    ORDER BY a.amc_end, a.asset_tag
  `)
  return rows.map((row) => {
    const end = String(row.amc_end).slice(0, 10)
    const days = Number(row.days_left)
    return {
      asset_id: Number(row.id),
      asset_tag: String(row.asset_tag),
      name: row.name,
      amc_end: end,
      days_left: days,
      message: reminderMessage(String(row.asset_tag), row.name, days, end),
      channels: AMC_NOTIFY_CHANNELS,
    }
  })
}

async function taggedAmcUsers() {
  const { getNotificationConfig } = await import('./notificationConfig.js')
  const ids = (await getNotificationConfig()).amc_recipient_user_ids
  if (!ids.length) return []
  const placeholders = ids.map(() => '?').join(',')
  return all<{ id: number; first_name: string; last_name: string; username: string; email: string | null; phone: string | null }>(`
    SELECT id, first_name, last_name, username, email, phone
    FROM users
    WHERE deleted_at IS NULL AND activated = 1 AND id IN (${placeholders})
    ORDER BY first_name, last_name, username
  `, ids)
}

async function taggedAmcEmails() {
  const users = await taggedAmcUsers()
  return [...new Set(users.map((user) => String(user.email || '').trim().toLowerCase()).filter((email) => email.includes('@')))]
}

async function alreadyNotified(kind: string, itemId: number, anchorDate: string) {
  const row = await get<{ id: number }>(`
    SELECT id FROM notification_log
    WHERE kind = ? AND item_type = 'asset' AND item_id = ? AND notified_on = ?
    LIMIT 1
  `, [kind, itemId, anchorDate])
  return Boolean(row)
}

async function markNotified(kind: string, itemId: number, anchorDate: string) {
  await run(`
    INSERT IGNORE INTO notification_log (kind, item_type, item_id, notified_on, created_at)
    VALUES (?, 'asset', ?, ?, ?)
  `, [kind, itemId, anchorDate, now()])
}

function assetEmail(site: string, item: AmcReminder) {
  const headline = reminderHeadline(item.days_left)
  const assetLabel = item.name ? `${item.asset_tag} — ${item.name}` : item.asset_tag
  const url = assetUrl(item.asset_id)
  const { html, text } = brandedEmail({
    title: 'AMC reminder',
    intro: headline,
    fields: [
      { label: 'Asset', value: assetLabel },
      { label: 'AMC period', value: 'Annually' },
      { label: 'AMC end date', value: displayDate(item.amc_end) },
      { label: 'Days left', value: item.days_left === 1 ? 'Tomorrow' : `${item.days_left} days` },
      { label: 'Asset link', value: url },
    ],
    ctaLabel: 'Open this asset',
    ctaUrl: url,
    footerNote: 'This is only a reminder. Please review the AMC before the end date.',
  })
  return {
    subject: `[${site}] ${headline.replace(/\.$/, '')} — ${item.asset_tag}`,
    html,
    text,
  }
}

async function sendEmail(to: string, subject: string, html: string, text: string, relatedId?: number) {
  await sendMail({
    to,
    subject,
    html,
    text,
    emailType: 'amc_reminder',
    relatedType: 'asset',
    relatedId,
  })
}

/**
 * Send the configured AMC reminder email now to one address.
 * Uses live due assets when any are on a reminder day; otherwise sends the configured wording.
 */
export async function sendAmcReminderEmailNow(to: string) {
  const email = String(to || '').trim().toLowerCase()
  if (!email.includes('@')) return { sent: false, skippedReason: 'Enter an email address' }
  if (!AMC_EMAIL_SEND_ENABLED) return { sent: false, skippedReason: 'AMC email is switched off' }
  if (!mailConfigured()) return { sent: false, skippedReason: 'SMTP is not configured' }

  const site = await siteName()
  const due = await listDueAmcReminders()
  if (!due.length) {
    return { sent: false, preview: false, emailedTo: email, dueCount: 0, skippedReason: 'No IT asset AMC is on a reminder day' }
  }

  const subjects: string[] = []
  for (const item of due) {
    const mail = assetEmail(site, item)
    await sendEmail(email, mail.subject, mail.html, mail.text, item.asset_id)
    subjects.push(mail.subject)
  }
  return { sent: true, preview: false, emailedTo: email, dueCount: due.length, subjects }
}

/** Email due AMC reminders. WhatsApp stays off. */
export async function runAmcReminders() {
  const due = await listDueAmcReminders()
  if (!AMC_EMAIL_SEND_ENABLED) {
    return {
      sent: false,
      skippedReason: 'AMC email is switched off',
      dueCount: due.length,
      channels: AMC_NOTIFY_CHANNELS,
    }
  }
  if (!mailConfigured()) {
    return { sent: false, skippedReason: 'SMTP is not configured', dueCount: due.length, channels: ['email'] }
  }

  const pending: AmcReminder[] = []
  for (const item of due) {
    const kind = `asset_amc_${item.days_left}d`
    if (!(await alreadyNotified(kind, item.asset_id, item.amc_end))) pending.push(item)
  }
  if (!pending.length) {
    return {
      sent: false,
      skippedReason: due.length ? 'AMC reminders for today were already emailed' : 'No IT asset AMC is on a reminder day',
      dueCount: due.length,
      channels: ['email'],
      whatsapp: AMC_WHATSAPP_SEND_ENABLED,
    }
  }

  const recipients = await taggedAmcEmails()
  if (!recipients.length) {
    return {
      sent: false,
      skippedReason: 'No AMC recipients are tagged in Settings → Notifications',
      dueCount: pending.length,
      channels: ['email'],
    }
  }

  const site = await siteName()
  let emailed = 0
  for (const item of pending) {
    const mail = assetEmail(site, item)
    for (const to of recipients) {
      await sendEmail(to, mail.subject, mail.html, mail.text, item.asset_id)
    }
    await markNotified(`asset_amc_${item.days_left}d`, item.asset_id, item.amc_end)
    emailed += 1
  }

  return {
    sent: true,
    dueCount: emailed,
    emailedTo: recipients.join(', '),
    channels: ['email'],
    whatsapp: AMC_WHATSAPP_SEND_ENABLED,
  }
}

export async function amcReminderConfig() {
  const managers = await taggedAmcUsers()
  return {
    domain: 'it',
    send_enabled: AMC_EMAIL_SEND_ENABLED,
    email_send_enabled: AMC_EMAIL_SEND_ENABLED,
    whatsapp_send_enabled: AMC_WHATSAPP_SEND_ENABLED,
    channels: AMC_NOTIFY_CHANNELS,
    milestones: [
      { days: 60, label: '60 days before the AMC end date' },
      { days: 45, label: '45 days before the AMC end date' },
      { days: 30, label: '30 days before the AMC end date' },
      { days: 7, label: 'Each of the last 7 days, for example “going to end in 7 days”' },
    ],
    recipient_user_ids: managers.map((user) => Number(user.id)),
    recipients: managers.map((user) => ({
      id: Number(user.id),
      name: `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username,
      email: user.email,
      phone: user.phone,
    })),
  }
}

let amcTimer: ReturnType<typeof setInterval> | null = null
let amcRunning = false

/** Daily AMC email reminders. AMC_ALERT_INTERVAL_MINUTES=0 disables. WhatsApp is not sent. */
export function startAmcAlertScheduler() {
  const minutes = Number(process.env.AMC_ALERT_INTERVAL_MINUTES ?? process.env.EOL_ALERT_INTERVAL_MINUTES ?? 1440)
  if (!minutes || minutes < 1) {
    console.log('AMC alert scheduler disabled (AMC_ALERT_INTERVAL_MINUTES=0)')
    return
  }
  const ms = minutes * 60_000
  console.log(`AMC email reminder scheduler enabled every ${minutes} minute(s) (60d / 45d / 30d / last 7 days). WhatsApp is off.`)

  const tick = async () => {
    if (amcRunning) {
      console.warn('AMC alert skipped (previous run still in progress)')
      return
    }
    amcRunning = true
    try {
      const result = await runAmcReminders()
      if (result.sent) console.log(`AMC email reminders sent to ${result.emailedTo}: ${result.dueCount}`)
      else console.log(`AMC email reminders skipped: ${result.skippedReason}`)
    } catch (e) {
      console.error('AMC alert scheduler failed:', e instanceof Error ? e.message : e)
    } finally {
      amcRunning = false
    }
  }

  setTimeout(() => { void tick() }, 25_000)
  amcTimer = setInterval(() => { void tick() }, ms)
}

export function stopAmcAlertScheduler() {
  if (amcTimer) clearInterval(amcTimer)
  amcTimer = null
}
