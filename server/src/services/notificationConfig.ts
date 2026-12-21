import { all, get, run, now } from '../db/index.js'
import { mailConfigured, smtpAdminHint } from './mail.js'
import { listOpsRecipientEmails, listRoleRecipientEmails } from './permissions.js'

export type EmailCategoryKey =
  | 'custody'
  | 'maintenance'
  | 'inventory'
  | 'crud'
  | 'eol_warranty'
  | 'license_renewal'
  | 'battery_calls'

/** Not turned off by the master emails_enabled switch. */
const INDEPENDENT_CATEGORIES = new Set<EmailCategoryKey>(['battery_calls'])

export type NotificationConfig = {
  /** Master switch. Asset, workflow, EOL, and license emails stay off. Battery call emails are on. */
  emails_enabled: boolean
  email_notifications: Record<EmailCategoryKey, boolean>
  /** Extra addresses (comma/newline) always BCC'd on ops digests */
  extra_ops_emails: string
  /** App users (users.id) who receive workflow / create / delete emails. */
  email_recipient_user_ids: number[]
  /** Also email IT Asset Manager role members for EOL/warranty / license renewals (default true) */
  eol_to_it_asset_manager: boolean
  /** Also email users whose role has notify.ops. Off unless explicitly enabled. */
  workflow_to_ops_roles: boolean
  /** App users tagged to receive IT asset AMC email and WhatsApp reminders. */
  amc_recipient_user_ids: number[]
}

const DEFAULT_CONFIG: NotificationConfig = {
  emails_enabled: false,
  email_notifications: {
    custody: false,
    maintenance: false,
    inventory: false,
    crud: false,
    eol_warranty: false,
    license_renewal: false,
    battery_calls: true,
  },
  extra_ops_emails: '',
  email_recipient_user_ids: [],
  eol_to_it_asset_manager: true,
  workflow_to_ops_roles: false,
  amc_recipient_user_ids: [],
}

function parseConfig(raw: unknown): NotificationConfig {
  let obj: Record<string, unknown> = {}
  if (typeof raw === 'string' && raw.trim()) {
    try { obj = JSON.parse(raw) as Record<string, unknown> } catch { obj = {} }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>
  }
  const en = { ...DEFAULT_CONFIG.email_notifications }
  for (const k of Object.keys(en) as EmailCategoryKey[]) en[k] = k === 'battery_calls'
  return {
    // Asset and workflow emails stay off. Battery Degradation emails stay on.
    emails_enabled: false,
    email_notifications: en,
    extra_ops_emails: String(obj.extra_ops_emails ?? ''),
    email_recipient_user_ids: parseIdList(obj.email_recipient_user_ids),
    eol_to_it_asset_manager: obj.eol_to_it_asset_manager === false ? false : true,
    workflow_to_ops_roles: obj.workflow_to_ops_roles === true || obj.workflow_to_ops_roles === 1 || obj.workflow_to_ops_roles === '1',
    amc_recipient_user_ids: parseIdList(obj.amc_recipient_user_ids),
  }
}

function parseIdList(raw: unknown): number[] {
  const arr = Array.isArray(raw) ? raw : []
  const ids = new Set<number>()
  for (const v of arr) {
    const n = Number(v)
    if (Number.isInteger(n) && n > 0) ids.add(n)
  }
  return [...ids]
}

export async function getNotificationConfig(): Promise<NotificationConfig> {
  try {
    const row = await get<{ notification_config?: unknown }>(
      `SELECT notification_config FROM settings WHERE id = 1`,
    )
    return parseConfig(row?.notification_config)
  } catch {
    return { ...DEFAULT_CONFIG, email_notifications: { ...DEFAULT_CONFIG.email_notifications } }
  }
}

export async function saveNotificationConfig(partial: Partial<NotificationConfig> & {
  email_notifications?: Partial<Record<EmailCategoryKey, boolean>>
}): Promise<NotificationConfig> {
  const current = await getNotificationConfig()
  const next: NotificationConfig = {
    emails_enabled: partial.emails_enabled !== undefined
      ? Boolean(partial.emails_enabled)
      : current.emails_enabled,
    email_notifications: {
      ...current.email_notifications,
      ...(partial.email_notifications || {}),
    },
    extra_ops_emails: partial.extra_ops_emails !== undefined
      ? String(partial.extra_ops_emails)
      : current.extra_ops_emails,
    email_recipient_user_ids: partial.email_recipient_user_ids !== undefined
      ? parseIdList(partial.email_recipient_user_ids)
      : current.email_recipient_user_ids,
    eol_to_it_asset_manager: partial.eol_to_it_asset_manager !== undefined
      ? Boolean(partial.eol_to_it_asset_manager)
      : current.eol_to_it_asset_manager,
    workflow_to_ops_roles: partial.workflow_to_ops_roles !== undefined
      ? Boolean(partial.workflow_to_ops_roles)
      : current.workflow_to_ops_roles,
    amc_recipient_user_ids: partial.amc_recipient_user_ids !== undefined
      ? parseIdList(partial.amc_recipient_user_ids)
      : current.amc_recipient_user_ids,
  }
  next.emails_enabled = false
  for (const k of Object.keys(next.email_notifications) as EmailCategoryKey[]) {
    next.email_notifications[k] = k === 'battery_calls'
  }
  await run(`UPDATE settings SET notification_config = ?, updated_at = ? WHERE id = 1`, [
    JSON.stringify(next),
    now(),
  ])
  return next
}

export async function isEmailCategoryEnabled(category: EmailCategoryKey | string): Promise<boolean> {
  // Only Battery Degradation emails send. Assign, maintenance, inventory, create/delete, EOL, and license stay off.
  return INDEPENDENT_CATEGORIES.has(category as EmailCategoryKey)
}

function splitEmails(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes('@'))
}

async function emailsForUserIds(ids: number[]): Promise<string[]> {
  if (!ids.length) return []
  const placeholders = ids.map(() => '?').join(',')
  const rows = await all<{ email: string | null }>(
    `SELECT email FROM users
     WHERE deleted_at IS NULL AND activated = 1 AND id IN (${placeholders})`,
    ids,
  )
  const emails: string[] = []
  for (const r of rows) {
    const e = String(r.email || '').trim().toLowerCase()
    if (e.includes('@')) emails.push(e)
  }
  return emails
}

export async function resolveWorkflowRecipients(): Promise<string[]> {
  const cfg = await getNotificationConfig()
  const emails = new Set<string>()
  for (const e of await emailsForUserIds(cfg.email_recipient_user_ids)) emails.add(e)
  if (cfg.workflow_to_ops_roles) {
    for (const e of await listOpsRecipientEmails()) emails.add(e)
  }
  for (const e of splitEmails(cfg.extra_ops_emails)) emails.add(e)
  const row = await get<{ alert_email?: string | null }>(`SELECT alert_email FROM settings WHERE id = 1`)
  const fallback = String(row?.alert_email || '').trim().toLowerCase()
  if (fallback.includes('@')) emails.add(fallback)
  return [...emails]
}

export async function resolveEolRecipients(): Promise<string[]> {
  const cfg = await getNotificationConfig()
  if (!(await isEmailCategoryEnabled('eol_warranty'))) return []
  const emails = new Set<string>()
  for (const e of await emailsForUserIds(cfg.email_recipient_user_ids)) emails.add(e)
  if (cfg.eol_to_it_asset_manager) {
    for (const e of await listRoleRecipientEmails('IT Asset Manager')) emails.add(e)
  }
  if (cfg.workflow_to_ops_roles) {
    for (const e of await listOpsRecipientEmails()) emails.add(e)
  }
  for (const e of splitEmails(cfg.extra_ops_emails)) emails.add(e)
  const row = await get<{ alert_email?: string | null }>(`SELECT alert_email FROM settings WHERE id = 1`)
  const fallback = String(row?.alert_email || '').trim().toLowerCase()
  if (fallback.includes('@')) emails.add(fallback)
  return [...emails]
}

export async function notificationAdminSnapshot() {
  const cfg = await getNotificationConfig()
  const settings = await get<{ alert_email?: string | null; site_name?: string }>(
    `SELECT alert_email, site_name FROM settings WHERE id = 1`,
  )
  const itam = await all<{ id: number; email: string | null; first_name: string; last_name: string; username: string }>(`
    SELECT u.id, u.email, u.first_name, u.last_name, u.username
    FROM users u
    INNER JOIN users_groups ug ON ug.user_id = u.id
    INNER JOIN permission_groups g ON g.id = ug.group_id
    WHERE g.name = 'IT Asset Manager' AND u.deleted_at IS NULL AND u.activated = 1
    ORDER BY u.first_name, u.last_name
  `)
  const appUsers = await all<{ id: number; email: string | null; phone: string | null; first_name: string; last_name: string; username: string }>(`
    SELECT id, email, phone, first_name, last_name, username
    FROM users
    WHERE deleted_at IS NULL AND activated = 1
    ORDER BY first_name, last_name, username
  `)
  const ops = await listOpsRecipientEmails()
  return {
    smtp_configured: mailConfigured(),
    smtp_hint: smtpAdminHint(),
    alert_email: settings?.alert_email || null,
    site_name: settings?.site_name || null,
    config: cfg,
    it_asset_managers: itam.map((u) => ({
      id: u.id,
      name: `${u.first_name} ${u.last_name}`.trim() || u.username,
      email: u.email,
    })),
    app_users: appUsers.map((u) => ({
      id: Number(u.id),
      name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username,
      email: u.email,
      phone: u.phone,
    })),
    resolved_ops_emails: ops,
    resolved_eol_emails: await resolveEolRecipients(),
    amc: await (await import('./amcAlerts.js')).amcReminderConfig(),
    categories: [
      { key: 'custody', label: 'Assign / unassign / replace (assets, licenses, accessories…)' },
      { key: 'maintenance', label: 'Maintenance scheduled / updated / completed' },
      { key: 'inventory', label: 'License / accessory / consumable / component added' },
      { key: 'crud', label: 'Asset created / deleted' },
      { key: 'eol_warranty', label: 'EOL & warranty prior reminders (30d / 7d / 1d)' },
      { key: 'license_renewal', label: 'Recurring license renewals (7d / last 3 days → IT Asset Manager)' },
      { key: 'battery_calls', label: 'Battery Degradation call / issue emails (independent of the switch above)' },
    ],
  }
}
