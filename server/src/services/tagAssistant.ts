import type { Request, Response } from 'express'
import { all, get } from '../db/index.js'
import { fail, okMessage } from '../utils/response.js'
import { logAction } from './actionLog.js'
import { actionLogDomainSql, inventoryDomainClause } from './domainAuth.js'
import { countEolDue } from './eolAlerts.js'
import { sendMail } from './mail.js'

const KINDS = new Set([
  'summary',
  'stock',
  'assigned',
  'depreciation',
  'maintenance',
  'unaccepted',
  'licenses',
  'accessories',
  'activity',
  'search',
])

const EMAIL_CAP = 40
const RECIPIENT_CAP = 5

type Built = { title: string; headers: string[]; rows: string[][]; total: number }

function idsOf(raw: unknown) {
  const list = Array.isArray(raw) ? raw : []
  return [...new Set(list.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, RECIPIENT_CAP)
}

function esc(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function cell(value: unknown) {
  if (value == null || value === '') return '—'
  if (value instanceof Date) return value.toISOString().slice(0, 16).replace('T', ' ')
  const text = String(value)
  return text.length > 180 ? `${text.slice(0, 177)}…` : text
}

function money(value: unknown) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return `INR ${n.toLocaleString('en-IN')}`
}

async function countOf(sql: string, params: unknown[]) {
  return Number((await get<{ c: number }>(sql, params))?.c || 0)
}

async function buildReport(req: Request, kind: string, query: string): Promise<Built> {
  const domainRaw = req.body?.domain
  const domain = await inventoryDomainClause(req.user?.permissions, domainRaw, 'a')
  const domainL = await inventoryDomainClause(req.user?.permissions, domainRaw, 'l')
  const domainAcc = await inventoryDomainClause(req.user?.permissions, domainRaw, 'a')

  if (kind === 'summary') {
    const stock = await countOf(`
      SELECT COUNT(*) as c FROM assets a
      LEFT JOIN status_labels s ON s.id = a.status_id
      WHERE a.deleted_at IS NULL AND a.assigned_to IS NULL AND s.type = 'deployable' ${domain.sql}
    `, domain.params)
    const assigned = await countOf(`
      SELECT COUNT(*) as c FROM assets a
      WHERE a.deleted_at IS NULL AND a.assigned_to IS NOT NULL ${domain.sql}
    `, domain.params)
    const eol = await countEolDue({ permissions: req.user?.permissions, domain: domainRaw })
    const unaccepted = await countOf(`
      SELECT COUNT(*) as c FROM checkout_acceptances ca
      JOIN assets a ON a.id = ca.checkoutable_id AND ca.checkoutable_type = 'asset'
      WHERE ca.accepted_at IS NULL AND ca.declined_at IS NULL AND ca.deleted_at IS NULL ${domain.sql}
    `, domain.params)
    const rows = [
      ['In stock', String(stock)],
      ['Assigned', String(assigned)],
      ['EOL due', String(eol)],
      ['Waiting for acceptance', String(unaccepted)],
    ]
    return { title: 'Asset summary', headers: ['Item', 'Count'], rows, total: rows.length }
  }

  if (kind === 'search') {
    const like = `%${query.replace(/[%_]/g, '')}%`
    const where = `
      a.deleted_at IS NULL AND (
        a.asset_tag LIKE ? OR a.name LIKE ? OR a.serial LIKE ? OR a.order_number LIKE ?
      ) ${domain.sql}
    `
    const params = [like, like, like, like, ...domain.params]
    const total = await countOf(`SELECT COUNT(*) as c FROM assets a WHERE ${where}`, params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.asset_tag, a.name, a.serial, s.name as status,
        CASE
          WHEN a.assigned_type='user' THEN (SELECT CONCAT(first_name,' ',last_name) FROM users WHERE id=a.assigned_to)
          WHEN a.assigned_type='employee' THEN (SELECT CONCAT(first_name,' ',last_name) FROM employees WHERE id=a.assigned_to)
          WHEN a.assigned_type='consultant' THEN (SELECT CONCAT(first_name,' ',last_name) FROM consultants WHERE id=a.assigned_to)
          WHEN a.assigned_type='intern' THEN (SELECT CONCAT(first_name,' ',last_name) FROM interns WHERE id=a.assigned_to)
          ELSE NULL
        END as holder
      FROM assets a
      LEFT JOIN status_labels s ON s.id = a.status_id
      WHERE ${where}
      ORDER BY a.id DESC
      LIMIT ${EMAIL_CAP}
    `, params)
    return {
      title: `Assets matching “${query}”`,
      headers: ['Tag', 'Name', 'Serial', 'Status', 'With'],
      rows: found.map((r) => [cell(r.asset_tag), cell(r.name), cell(r.serial), cell(r.status), cell(r.holder)]),
      total,
    }
  }

  if (kind === 'stock' || kind === 'assigned') {
    const assigned = kind === 'assigned'
    const extra = assigned
      ? 'a.assigned_to IS NOT NULL'
      : "a.assigned_to IS NULL AND s.type = 'deployable'"
    const where = `a.deleted_at IS NULL AND ${extra} ${domain.sql}`
    const total = await countOf(`
      SELECT COUNT(*) as c FROM assets a
      LEFT JOIN status_labels s ON s.id = a.status_id
      WHERE ${where}
    `, domain.params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.asset_tag, a.name, a.serial, s.name as status, loc.name as location
      FROM assets a
      LEFT JOIN status_labels s ON s.id = a.status_id
      LEFT JOIN locations loc ON loc.id = a.location_id
      WHERE ${where}
      ORDER BY a.id DESC
      LIMIT ${EMAIL_CAP}
    `, domain.params)
    return {
      title: assigned ? 'Assigned assets' : 'In stock assets',
      headers: ['Tag', 'Name', 'Serial', 'Status', 'Location'],
      rows: found.map((r) => [cell(r.asset_tag), cell(r.name), cell(r.serial), cell(r.status), cell(r.location)]),
      total,
    }
  }

  if (kind === 'depreciation') {
    const where = `a.deleted_at IS NULL AND a.purchase_cost IS NOT NULL ${domain.sql}`
    const total = await countOf(`SELECT COUNT(*) as c FROM assets a WHERE ${where}`, domain.params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.asset_tag, a.name, a.purchase_cost,
        ROUND(a.purchase_cost * GREATEST(0, 1 - (DATEDIFF(CURDATE(), a.purchase_date) / (d.months * 30.44))), 2) as book_value
      FROM assets a
      LEFT JOIN models m ON m.id = a.model_id
      LEFT JOIN depreciations d ON d.id = m.depreciation_id
      WHERE ${where}
      ORDER BY a.id DESC
      LIMIT ${EMAIL_CAP}
    `, domain.params)
    return {
      title: 'Depreciation report',
      headers: ['Tag', 'Name', 'Purchase cost', 'Book value'],
      rows: found.map((r) => [cell(r.asset_tag), cell(r.name), money(r.purchase_cost), money(r.book_value)]),
      total,
    }
  }

  if (kind === 'maintenance') {
    const where = `m.deleted_at IS NULL ${domain.sql}`
    const total = await countOf(`
      SELECT COUNT(*) as c FROM maintenances m
      LEFT JOIN assets a ON a.id = m.asset_id
      WHERE ${where}
    `, domain.params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.asset_tag, m.title, m.start_date, s.name as supplier_name
      FROM maintenances m
      LEFT JOIN assets a ON a.id = m.asset_id
      LEFT JOIN suppliers s ON s.id = m.supplier_id
      WHERE ${where}
      ORDER BY m.start_date DESC
      LIMIT ${EMAIL_CAP}
    `, domain.params)
    return {
      title: 'Maintenance report',
      headers: ['Tag', 'Title', 'Start', 'Supplier'],
      rows: found.map((r) => [cell(r.asset_tag), cell(r.title), cell(r.start_date), cell(r.supplier_name)]),
      total,
    }
  }

  if (kind === 'unaccepted') {
    const where = `ca.accepted_at IS NULL AND ca.declined_at IS NULL AND ca.deleted_at IS NULL ${domain.sql}`
    const total = await countOf(`
      SELECT COUNT(*) as c FROM checkout_acceptances ca
      JOIN assets a ON a.id = ca.checkoutable_id AND ca.checkoutable_type = 'asset'
      WHERE ${where}
    `, domain.params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.asset_tag, a.name as asset_name, CONCAT(u.first_name, ' ', u.last_name) as user_name, ca.created_at
      FROM checkout_acceptances ca
      JOIN assets a ON a.id = ca.checkoutable_id AND ca.checkoutable_type = 'asset'
      JOIN users u ON u.id = ca.assigned_to
      WHERE ${where}
      ORDER BY ca.id DESC
      LIMIT ${EMAIL_CAP}
    `, domain.params)
    return {
      title: 'Unaccepted assets',
      headers: ['Tag', 'Name', 'Waiting on', 'Since'],
      rows: found.map((r) => [cell(r.asset_tag), cell(r.asset_name), cell(r.user_name), cell(r.created_at)]),
      total,
    }
  }

  if (kind === 'licenses') {
    const where = `l.deleted_at IS NULL ${domainL.sql}`
    const total = await countOf(`SELECT COUNT(*) as c FROM licenses l WHERE ${where}`, domainL.params)
    const found = await all<Record<string, unknown>>(`
      SELECT l.name, l.seats,
        (SELECT COUNT(*) FROM license_seats WHERE license_id = l.id AND (assigned_to IS NOT NULL OR asset_id IS NOT NULL)) as used
      FROM licenses l
      WHERE ${where}
      ORDER BY l.name
      LIMIT ${EMAIL_CAP}
    `, domainL.params)
    return {
      title: 'License report',
      headers: ['License', 'Seats', 'Used', 'Remaining'],
      rows: found.map((r) => {
        const seats = Number(r.seats) || 0
        const used = Number(r.used) || 0
        return [cell(r.name), String(seats), String(used), String(seats - used)]
      }),
      total,
    }
  }

  if (kind === 'accessories') {
    const where = `a.deleted_at IS NULL ${domainAcc.sql}`
    const total = await countOf(`SELECT COUNT(*) as c FROM accessories a WHERE ${where}`, domainAcc.params)
    const found = await all<Record<string, unknown>>(`
      SELECT a.name, a.qty,
        COALESCE((SELECT SUM(assigned_qty) FROM accessories_checkout WHERE accessory_id = a.id), 0) as checked_out
      FROM accessories a
      WHERE ${where}
      ORDER BY a.name
      LIMIT ${EMAIL_CAP}
    `, domainAcc.params)
    return {
      title: 'Accessory report',
      headers: ['Accessory', 'Qty', 'Checked out', 'Remaining'],
      rows: found.map((r) => {
        const qty = Number(r.qty) || 0
        const out = Number(r.checked_out) || 0
        return [cell(r.name), String(qty), String(out), String(qty - out)]
      }),
      total,
    }
  }

  const logDomain = await actionLogDomainSql(req.user?.permissions, domainRaw, 'al')
  const total = await countOf(`SELECT COUNT(*) as c FROM action_logs al WHERE al.deleted_at IS NULL ${logDomain.sql}`, logDomain.params)
  const found = await all<Record<string, unknown>>(`
    SELECT al.action_date, al.action_type, al.item_type, u.username as admin,
      CASE
        WHEN al.item_type = 'asset' THEN (SELECT CONCAT(asset_tag, ' ', COALESCE(name,'')) FROM assets WHERE id = al.item_id)
        ELSE CONCAT(COALESCE(al.item_type,''), '#', COALESCE(al.item_id,''))
      END as item_name
    FROM action_logs al
    LEFT JOIN users u ON u.id = al.user_id
    WHERE al.deleted_at IS NULL ${logDomain.sql}
    ORDER BY al.action_date DESC, al.id DESC
    LIMIT ${EMAIL_CAP}
  `, logDomain.params)
  return {
    title: 'Activity report',
    headers: ['When', 'Action', 'Item', 'By'],
    rows: found.map((r) => [cell(r.action_date), cell(r.action_type), cell(r.item_name), cell(r.admin)]),
    total,
  }
}

const BAR_COLORS = ['#17a2b4', '#f2761c', '#0c9f68', '#e5304a', '#0284c7', '#334155', '#2cc4d4', '#ffbe55']

function htmlBars(report: Built) {
  if (report.rows.length < 2 || report.headers.length < 2) return ''
  const nums = report.rows.map((row) => Number(String(row[1]).replace(/[^0-9.-]/g, '')))
  if (nums.some((n) => !Number.isFinite(n))) return ''
  const max = Math.max(...nums, 1)
  return report.rows.map((row, i) => {
    const width = Math.max(4, Math.round((nums[i] / max) * 100))
    const color = BAR_COLORS[i % BAR_COLORS.length]
    return `<p style="margin:8px 0 12px;font-size:13px;">${esc(row[0])} <b>${esc(row[1])}</b><br/>
      <span style="display:inline-block;height:12px;width:${width}%;min-width:8px;background:${color};border-radius:8px;"></span></p>`
  }).join('')
}

function chartPng(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const b64 = raw.replace(/^data:image\/png;base64,/i, '').trim()
  if (!b64 || b64.length > 600000) return null
  const buf = Buffer.from(b64, 'base64')
  if (buf.length < 8 || buf.length > 450000) return null
  if (buf[0] !== 0x89 || buf.toString('ascii', 1, 4) !== 'PNG') return null
  return buf
}

export async function assistantInsights(req: Request) {
  const domainRaw = req.query.domain || req.body?.domain
  const domain = await inventoryDomainClause(req.user?.permissions, domainRaw, 'a')
  const stock = await countOf(`
    SELECT COUNT(*) as c FROM assets a
    LEFT JOIN status_labels s ON s.id = a.status_id
    WHERE a.deleted_at IS NULL AND a.assigned_to IS NULL AND s.type = 'deployable' ${domain.sql}
  `, domain.params)
  const assigned = await countOf(`
    SELECT COUNT(*) as c FROM assets a
    WHERE a.deleted_at IS NULL AND a.assigned_to IS NOT NULL ${domain.sql}
  `, domain.params)
  const statuses = await all<{ name: string; c: number }>(`
    SELECT COALESCE(s.name, 'No status') as name, COUNT(*) as c
    FROM assets a
    LEFT JOIN status_labels s ON s.id = a.status_id
    WHERE a.deleted_at IS NULL ${domain.sql}
    GROUP BY COALESCE(s.name, 'No status')
    ORDER BY c DESC
    LIMIT 6
  `, domain.params)
  const eol = await countEolDue({ permissions: req.user?.permissions, domain: domainRaw })
  return {
    stock,
    assigned,
    eol_due: eol,
    statuses: statuses.map((row) => ({ label: String(row.name || 'No status'), value: Number(row.c) || 0 })),
  }
}

function htmlTable(report: Built) {
  const bars = htmlBars(report)
  const head = report.headers.map((h) => `<th style="text-align:left;padding:6px 8px;border-bottom:1px solid #d7e6e8;">${esc(h)}</th>`).join('')
  const body = report.rows.map((row) => (
    `<tr>${row.map((c) => `<td style="padding:6px 8px;border-bottom:1px solid #eef5f6;">${esc(c)}</td>`).join('')}</tr>`
  )).join('')
  const more = report.total > report.rows.length
    ? `<p style="color:#5b7276;font-size:13px;">Showing ${report.rows.length} of ${report.total}.</p>`
    : `<p style="color:#5b7276;font-size:13px;">${report.total} row${report.total === 1 ? '' : 's'}.</p>`
  return `
    <div style="font-family:Segoe UI,sans-serif;color:#14343a;">
      <h2 style="margin:0 0 8px;color:#0f6b7a;">${esc(report.title)}</h2>
      ${bars}
      ${more}
      <table style="border-collapse:collapse;width:100%;font-size:13px;">
        <thead><tr>${head}</tr></thead>
        <tbody>${body || '<tr><td>No matching rows.</td></tr>'}</tbody>
      </table>
      <p style="color:#5b7276;font-size:12px;">Sent by Tag from Refex Asset Management.</p>
    </div>
  `
}

function textTable(report: Built) {
  const lines = [report.title, '']
  if (report.rows.length) {
    lines.push(report.headers.join(' | '))
    for (const row of report.rows) lines.push(row.join(' | '))
  } else {
    lines.push('No matching rows.')
  }
  if (report.total > report.rows.length) lines.push('', `Showing ${report.rows.length} of ${report.total}.`)
  return lines.join('\n')
}

type Recipient = { name: string; email: string }

async function recipientsFor(req: Request) {
  const userIds = idsOf(req.body?.to_user_ids)
  const employeeIds = idsOf(req.body?.to_employee_ids)
  const includeSelf = req.body?.include_self === true
    || req.body?.include_self === 'true'
    || (!userIds.length && !employeeIds.length)
  const people: Recipient[] = []
  const missing: string[] = []

  if (includeSelf) {
    const email = String(req.user?.email || '').trim()
    if (!email.includes('@')) missing.push('your account has no email address')
    else {
      const name = `${req.user?.first_name || ''} ${req.user?.last_name || ''}`.trim() || 'you'
      people.push({ name, email })
    }
  }

  if (userIds.length) {
    const marks = userIds.map(() => '?').join(',')
    const rows = await all<{ id: number; first_name: string; last_name: string; email: string }>(`
      SELECT id, first_name, last_name, email FROM users
      WHERE deleted_at IS NULL AND activated = 1 AND id IN (${marks})
        AND email IS NOT NULL AND TRIM(email) <> ''
    `, userIds)
    const found = new Set(rows.map((r) => Number(r.id)))
    for (const id of userIds) if (!found.has(id)) missing.push(`user ${id}`)
    for (const r of rows) people.push({ name: `${r.first_name} ${r.last_name}`.trim(), email: r.email.trim() })
  }

  if (employeeIds.length) {
    const marks = employeeIds.map(() => '?').join(',')
    const rows = await all<{ id: number; first_name: string; last_name: string; email: string }>(`
      SELECT id, first_name, last_name, email FROM employees
      WHERE deleted_at IS NULL AND id IN (${marks})
        AND email IS NOT NULL AND TRIM(email) <> ''
    `, employeeIds)
    const found = new Set(rows.map((r) => Number(r.id)))
    for (const id of employeeIds) if (!found.has(id)) missing.push(`employee ${id}`)
    for (const r of rows) people.push({ name: `${r.first_name} ${r.last_name}`.trim(), email: r.email.trim() })
  }

  const seen = new Set<string>()
  const unique = people.filter((p) => {
    const key = p.email.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { people: unique, missing }
}

export async function sendAssistantReport(req: Request, res: Response) {
  const kind = String(req.body?.kind || '').trim()
  const query = String(req.body?.query || '').trim().slice(0, 80)
  const note = String(req.body?.note || '').trim().slice(0, 400)
  if (!KINDS.has(kind)) return fail(res, 'Choose a report Tag can send')
  if (kind === 'search' && query.length < 2) return fail(res, 'Tell Tag which asset to look up')

  const report = await buildReport(req, kind, query)
  const picture = chartPng(req.body?.chart_png)
  const { people, missing } = await recipientsFor(req)
  if (!people.length) {
    return fail(res, missing[0] || 'Tag could not find an email address for that person')
  }

  const actor = `${req.user?.first_name || ''} ${req.user?.last_name || ''}`.trim() || req.user?.username || 'A colleague'
  const subject = `${report.title} — Refex assets`
  const intro = note ? `${actor} asked: ${note}\n\n` : `${actor} sent this from Tag.\n\n`
  const htmlIntro = note
    ? `<p><strong>${esc(actor)}</strong> asked: ${esc(note)}</p>`
    : `<p><strong>${esc(actor)}</strong> sent this from Tag.</p>`

  const sent: string[] = []
  const failed: string[] = []
  for (const person of people) {
    try {
      await sendMail({
        to: person.email,
        subject,
        text: `${intro}${textTable(report)}`,
        html: `${htmlIntro}${picture ? '<p>The chart is attached as a PNG.</p>' : ''}${htmlTable(report)}`,
        emailType: 'tag-assistant',
        relatedType: 'report',
        attachments: picture ? [{ filename: 'tag-report.png', content: picture, contentType: 'image/png' }] : undefined,
      })
      sent.push(person.name || person.email)
    } catch (err) {
      failed.push(err instanceof Error ? err.message : 'Email failed')
    }
  }

  if (!sent.length) return fail(res, failed[0] || 'Email failed', 502)

  await logAction({
    userId: req.user?.id,
    actionType: 'emailed',
    itemType: 'report',
    note: `Tag sent ${report.title} to ${sent.join(', ')}`,
    meta: { kind, query, total: report.total },
  })

  return okMessage(res, `Sent to ${sent.join(', ')}`, {
    sent,
    missing,
    failed,
    total: report.total,
    title: report.title,
  })
}
