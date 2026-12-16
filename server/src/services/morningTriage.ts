import { all, get } from '../db/index.js'
import { inventoryDomainClause } from './domainAuth.js'
import { draftViewerSeesAll, ensureAssetDrafts } from './assetDrafts.js'
import { isTruthyPerm } from './permissions.js'

export type MorningTriageCounts = {
  exiting_staff: number
  incomplete_drafts: number
  battery_alerts: number
  rtd: number
}

function domainCode(value: unknown) {
  const code = String(value || 'it').trim().toLowerCase()
  return code === 'admin' ? 'admin' : 'it'
}

function asPayload(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch { /* ignore */ }
  }
  return {}
}

function draftIncomplete(payload: Record<string, unknown>) {
  const serial = String(payload.serial || '').trim()
  const company = payload.company_id
  const legal = payload.legal_entity_id
  const companyEmpty = company == null || company === '' || Number(company) === 0
  const legalEmpty = legal == null || legal === '' || Number(legal) === 0
  return !serial || companyEmpty || legalEmpty
}

async function countRtd(permissions: Record<string, unknown> | null | undefined, domainRaw: unknown) {
  const domain = await inventoryDomainClause(permissions, domainRaw, 'a')
  const row = await get<{ c: number }>(`
    SELECT COUNT(*) as c FROM assets a
    JOIN status_labels s ON s.id = a.status_id
    WHERE a.deleted_at IS NULL
      AND a.assigned_to IS NULL
      AND s.type = 'deployable'
      ${domain.sql}
  `, domain.params)
  return Number(row?.c || 0)
}

/**
 * Employees with date_of_exit in [today, today+7] who still hold ≥1 assigned asset.
 * Consultants have no exit-date column in schema — employees only (graceful).
 */
async function countExitingStaff(permissions: Record<string, unknown> | null | undefined, domainRaw: unknown) {
  const domain = await inventoryDomainClause(permissions, domainRaw, 'a')
  const row = await get<{ c: number }>(`
    SELECT COUNT(DISTINCT e.id) as c
    FROM employees e
    INNER JOIN assets a
      ON a.assigned_type = 'employee'
     AND a.assigned_to = e.id
     AND a.deleted_at IS NULL
    WHERE e.deleted_at IS NULL
      AND e.date_of_exit IS NOT NULL
      AND DATE(e.date_of_exit) >= CURDATE()
      AND DATE(e.date_of_exit) <= DATE_ADD(CURDATE(), INTERVAL 7 DAY)
      ${domain.sql}
  `, domain.params)
  return Number(row?.c || 0)
}

async function countIncompleteDrafts(
  permissions: Record<string, unknown> | null | undefined,
  userId: number | null | undefined,
  domainRaw: unknown,
) {
  await ensureAssetDrafts()
  const domain = domainCode(domainRaw)
  const seeAll = draftViewerSeesAll(permissions)
  const params: unknown[] = [domain]
  let owner = ''
  if (!seeAll && userId) {
    owner = ' AND created_by = ?'
    params.push(userId)
  }
  const rows = await all<{ payload: unknown }>(`
    SELECT payload FROM asset_drafts
    WHERE domain_code = ?${owner}
    LIMIT 500
  `, params)
  return rows.filter((row) => draftIncomplete(asPayload(row.payload))).length
}

async function countBatteryAlerts(permissions: Record<string, unknown> | null | undefined) {
  const p = permissions || {}
  const canView = isTruthyPerm(p.superuser)
    || isTruthyPerm(p.admin)
    || isTruthyPerm(p['battery_issues.view'])
  if (!canView) return 0
  try {
    const row = await get<{ c: number }>(`
      SELECT COUNT(*) as c
      FROM battery_degradation_issues
      WHERE deleted_at IS NULL
        AND (closed_at IS NULL)
        AND (status IS NULL OR LOWER(TRIM(status)) NOT IN ('closed', 'completed', 'resolved', 'done'))
    `)
    return Number(row?.c || 0)
  } catch {
    return 0
  }
}

export async function getMorningTriage(opts: {
  permissions?: Record<string, unknown> | null
  userId?: number | null
  domain?: unknown
}): Promise<MorningTriageCounts> {
  const permissions = opts.permissions || null
  const domain = opts.domain
  const [exiting_staff, incomplete_drafts, battery_alerts, rtd] = await Promise.all([
    countExitingStaff(permissions, domain).catch(() => 0),
    countIncompleteDrafts(permissions, opts.userId, domain).catch(() => 0),
    countBatteryAlerts(permissions).catch(() => 0),
    countRtd(permissions, domain).catch(() => 0),
  ])
  return { exiting_staff, incomplete_drafts, battery_alerts, rtd }
}
