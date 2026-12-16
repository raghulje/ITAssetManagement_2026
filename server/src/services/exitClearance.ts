import { get, run, now } from '../db/index.js'
import { logAction } from './actionLog.js'
import { listEmployeeAssignments, type AssignmentRow } from './employeeAssignments.js'
import { tableHasColumn } from './domainAuth.js'

export type ClearanceItemInput = {
  module: string
  item_id: number
  checkout_id?: number | null
  note?: string | null
  recover?: boolean
}

export type ClearanceRecoverResult = {
  recovered: number
  skipped: number
  failed: Array<{ module: string; item_id: number; error: string }>
  remaining: number
}

async function checkinAsset(opts: {
  assetId: number
  userId?: number | null
  note: string
}) {
  const asset = await get<Record<string, unknown>>(`SELECT * FROM assets WHERE id = ? AND deleted_at IS NULL`, [opts.assetId])
  if (!asset) throw new Error('Asset not found')
  if (!asset.assigned_to) return false
  const prevTarget = Number(asset.assigned_to)
  const prevType = String(asset.assigned_type || '')
  const locationId = asset.rtd_location_id || asset.location_id
  const ts = now()
  await run(`
    UPDATE assets SET
      assigned_to = NULL, assigned_type = NULL,
      location_id = COALESCE(?, location_id),
      expected_checkin = NULL, last_checkin = ?,
      checkin_counter = checkin_counter + 1, updated_at = ?
    WHERE id = ?
  `, [locationId || null, ts, ts, opts.assetId])
  await run(`UPDATE license_seats SET asset_id = NULL, updated_at = ? WHERE asset_id = ?`, [ts, opts.assetId])
  await logAction({
    userId: opts.userId,
    actionType: 'checkin',
    itemType: 'asset',
    itemId: opts.assetId,
    targetType: prevType || null,
    targetId: prevTarget || null,
    locationId: locationId ? Number(locationId) : null,
    note: opts.note,
  })
  return true
}

async function checkinLicense(opts: {
  licenseId: number
  checkoutId?: number | null
  userId?: number | null
  note: string
}) {
  const empCol = await tableHasColumn('license_seats', 'assigned_employee_id')
  let seatId = opts.checkoutId ? Number(opts.checkoutId) : 0
  if (!seatId) {
    const seat = await get<{ id: number }>(
      empCol
        ? `SELECT id FROM license_seats WHERE license_id = ? AND (assigned_to IS NOT NULL OR assigned_employee_id IS NOT NULL OR asset_id IS NOT NULL) LIMIT 1`
        : `SELECT id FROM license_seats WHERE license_id = ? AND (assigned_to IS NOT NULL OR asset_id IS NOT NULL) LIMIT 1`,
      [opts.licenseId],
    )
    seatId = Number(seat?.id || 0)
  }
  if (!seatId) return false
  const ts = now()
  if (empCol) {
    await run(
      `UPDATE license_seats SET assigned_to = NULL, assigned_employee_id = NULL, asset_id = NULL, notes = NULL, updated_at = ? WHERE id = ?`,
      [ts, seatId],
    )
  } else {
    await run(
      `UPDATE license_seats SET assigned_to = NULL, asset_id = NULL, notes = NULL, updated_at = ? WHERE id = ?`,
      [ts, seatId],
    )
  }
  await logAction({
    userId: opts.userId,
    actionType: 'checkin',
    itemType: 'license',
    itemId: opts.licenseId,
    note: opts.note,
  })
  return true
}

async function checkinAccessory(opts: {
  accessoryId: number
  checkoutId?: number | null
  userId?: number | null
  note: string
}) {
  if (opts.checkoutId) {
    await run(`DELETE FROM accessories_checkout WHERE id = ? AND accessory_id = ?`, [opts.checkoutId, opts.accessoryId])
  } else {
    await run(
      `DELETE FROM accessories_checkout WHERE accessory_id = ? AND id = (SELECT id FROM (SELECT id FROM accessories_checkout WHERE accessory_id = ? LIMIT 1) AS _t)`,
      [opts.accessoryId, opts.accessoryId],
    )
  }
  await logAction({
    userId: opts.userId,
    actionType: 'checkin',
    itemType: 'accessory',
    itemId: opts.accessoryId,
    note: opts.note,
  })
  return true
}

async function checkinConsumable(opts: {
  consumableId: number
  checkoutId?: number | null
  userId?: number | null
  note: string
}) {
  // Consumables are typically consumed — for exit clearance we still release the assignment row.
  if (opts.checkoutId) {
    await run(`DELETE FROM consumables_users WHERE id = ? AND consumable_id = ?`, [opts.checkoutId, opts.consumableId])
  } else {
    await run(
      `DELETE FROM consumables_users WHERE consumable_id = ? AND id = (SELECT id FROM (SELECT id FROM consumables_users WHERE consumable_id = ? LIMIT 1) AS _t)`,
      [opts.consumableId, opts.consumableId],
    )
  }
  await logAction({
    userId: opts.userId,
    actionType: 'checkin',
    itemType: 'consumable',
    itemId: opts.consumableId,
    note: opts.note,
  })
  return true
}

async function checkinComponent(opts: {
  componentId: number
  checkoutId?: number | null
  userId?: number | null
  note: string
}) {
  if (opts.checkoutId) {
    await run(`DELETE FROM components_assets WHERE id = ? AND component_id = ?`, [opts.checkoutId, opts.componentId])
  } else {
    await run(`DELETE FROM components_assets WHERE component_id = ? LIMIT 1`, [opts.componentId])
  }
  await logAction({
    userId: opts.userId,
    actionType: 'checkin',
    itemType: 'component',
    itemId: opts.componentId,
    note: opts.note,
  })
  return true
}

function matchRow(assignments: AssignmentRow[], item: ClearanceItemInput) {
  return assignments.find((row) => (
    row.module === item.module
    && row.item_id === item.item_id
    && (item.checkout_id == null || Number(row.checkout_id || 0) === Number(item.checkout_id))
  ))
}

export async function recoverEmployeeClearance(opts: {
  employeeId: number
  permissions?: Record<string, unknown> | null
  domain?: unknown
  userId?: number | null
  items?: ClearanceItemInput[] | null
  defaultNote?: string
}): Promise<ClearanceRecoverResult> {
  const listed = await listEmployeeAssignments(opts.employeeId, opts.permissions || null, opts.domain)
  const selected = (opts.items || [])
    .filter((item) => item.recover !== false)
    .map((item) => ({
      module: String(item.module || ''),
      item_id: Number(item.item_id),
      checkout_id: item.checkout_id != null ? Number(item.checkout_id) : null,
      note: String(item.note || opts.defaultNote || 'Exit clearance recovery').trim() || 'Exit clearance recovery',
    }))
    .filter((item) => item.module && item.item_id > 0)

  const queue = selected.length
    ? selected.map((item) => {
      const hit = matchRow(listed.rows, item)
      return {
        module: item.module,
        item_id: item.item_id,
        checkout_id: item.checkout_id ?? hit?.checkout_id ?? null,
        note: item.note,
      }
    })
    : listed.rows.map((row) => ({
      module: row.module,
      item_id: row.item_id,
      checkout_id: row.checkout_id,
      note: opts.defaultNote || 'Exit clearance recovery',
    }))

  let recovered = 0
  let skipped = 0
  const failed: ClearanceRecoverResult['failed'] = []

  for (const item of queue) {
    try {
      let did = false
      if (item.module === 'asset') {
        did = await checkinAsset({ assetId: item.item_id, userId: opts.userId, note: item.note })
      } else if (item.module === 'license') {
        did = await checkinLicense({
          licenseId: item.item_id,
          checkoutId: item.checkout_id,
          userId: opts.userId,
          note: item.note,
        })
      } else if (item.module === 'accessory') {
        did = await checkinAccessory({
          accessoryId: item.item_id,
          checkoutId: item.checkout_id,
          userId: opts.userId,
          note: item.note,
        })
      } else if (item.module === 'consumable') {
        did = await checkinConsumable({
          consumableId: item.item_id,
          checkoutId: item.checkout_id,
          userId: opts.userId,
          note: item.note,
        })
      } else if (item.module === 'component') {
        did = await checkinComponent({
          componentId: item.item_id,
          checkoutId: item.checkout_id,
          userId: opts.userId,
          note: item.note,
        })
      } else {
        skipped += 1
        continue
      }
      if (did) recovered += 1
      else skipped += 1
    } catch (e) {
      failed.push({
        module: item.module,
        item_id: item.item_id,
        error: e instanceof Error ? e.message : 'Recover failed',
      })
    }
  }

  const after = await listEmployeeAssignments(opts.employeeId, opts.permissions || null, opts.domain)
  await logAction({
    userId: opts.userId,
    actionType: 'update',
    itemType: 'employee',
    itemId: opts.employeeId,
    targetType: 'employee',
    targetId: opts.employeeId,
    note: `Exit clearance: recovered ${recovered}, skipped ${skipped}, failed ${failed.length}, remaining ${after.rows.length}`,
  })

  return {
    recovered,
    skipped,
    failed,
    remaining: after.rows.length,
  }
}
