import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { get, run, now } from '../db/index.js'
import { authRequired } from '../middleware/auth.js'
import { fail, okItem, okList, okMessage } from '../utils/response.js'
import { ensureAssetQr, publicAssetPageUrl } from '../services/assetQr.js'
import { requireItAssetManager } from '../services/permissions.js'
import { makeCaptureUploader, recordUpload, storageRoot } from '../services/uploads.js'
import {
  captureDiskPath,
  deregisterAssetCaptures,
  findAssetByQrToken,
  getAssetCapture,
  insertAssetCapture,
  listAssetCaptures,
  normalizeCaptureKind,
  presentCapture,
  publicCaptureUrl,
  sendCaptureFile,
  softDeleteAssetCapture,
} from '../services/assetCaptures.js'
import { logAction } from '../services/actionLog.js'
import { stampRegisteredBy } from '../services/assetRegistrar.js'
import { ensureP2pAssetColumns } from '../services/p2pColumns.js'
import { tableHasColumn } from '../services/domainAuth.js'

const router = Router()

async function resolveAssetIdByToken(token: string) {
  const asset = await findAssetByQrToken(token)
  if (asset?.id) return Number(asset.id)
  if (/^\d+$/.test(token)) {
    const row = await get<{ id: number }>(`SELECT id FROM assets WHERE id = ? AND deleted_at IS NULL`, [Number(token)])
    if (row?.id) return Number(row.id)
  }
  const { findLabelByTokenOrCode } = await import('../services/blankLabels.js')
  const label = await findLabelByTokenOrCode(token)
  if (label?.asset_id) return Number(label.asset_id)
  return null
}

async function pendingAcceptanceForAsset(assetId: number) {
  return get<Record<string, unknown>>(`
    SELECT ca.id, ca.assigned_to, ca.created_at, ca.note,
      a.asset_tag, a.name as asset_name, a.serial,
      m.name as model_name,
      s.name as status_name,
      CASE
        WHEN a.assigned_type = 'user' THEN (SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE id = a.assigned_to)
        WHEN a.assigned_type = 'employee' THEN (
          SELECT CONCAT(first_name, ' ', last_name, ' (', employee_code, ')') FROM employees WHERE id = a.assigned_to
        )
        ELSE NULL
      END as assigned_name,
      a.assigned_to as asset_assigned_to,
      a.assigned_type as asset_assigned_type
    FROM checkout_acceptances ca
    INNER JOIN assets a ON a.id = ca.checkoutable_id AND ca.checkoutable_type = 'asset'
    LEFT JOIN models m ON m.id = a.model_id
    LEFT JOIN status_labels s ON s.id = a.status_id
    WHERE ca.checkoutable_id = ?
      AND ca.accepted_at IS NULL
      AND ca.declined_at IS NULL
      AND ca.deleted_at IS NULL
      AND a.deleted_at IS NULL
    ORDER BY ca.id DESC
    LIMIT 1
  `, [assetId])
}

/** Login-free delivery receipt probe — pending acceptance only (minimal fields). */
router.get('/assets/:token/acceptance', async (req, res) => {
  const token = String(req.params.token || '').trim()
  if (!token) return fail(res, 'Token required', 400)
  const assetId = await resolveAssetIdByToken(token)
  if (!assetId) return fail(res, 'Asset not found', 404)

  const pending = await pendingAcceptanceForAsset(assetId)
  if (pending) {
    return okItem(res, {
      pending: true,
      acceptance_id: Number(pending.id),
      asset_id: assetId,
      asset_tag: pending.asset_tag,
      asset_name: pending.asset_name,
      serial: pending.serial,
      model: pending.model_name,
      status: 'Assigned',
      custodian: pending.assigned_name,
      created_at: pending.created_at,
    })
  }

  // Assigned but no acceptance row yet (common for employee checkout) — still offer delivery receipt.
  const assigned = await get<Record<string, unknown>>(`
    SELECT a.id, a.asset_tag, a.name, a.serial, a.assigned_to, a.assigned_type,
      m.name as model_name,
      CASE
        WHEN a.assigned_type = 'user' THEN (SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE id = a.assigned_to)
        WHEN a.assigned_type = 'employee' THEN (
          SELECT CONCAT(first_name, ' ', last_name, ' (', employee_code, ')') FROM employees WHERE id = a.assigned_to
        )
        ELSE NULL
      END as assigned_name
    FROM assets a
    LEFT JOIN models m ON m.id = a.model_id
    WHERE a.id = ? AND a.deleted_at IS NULL AND a.assigned_to IS NOT NULL
  `, [assetId])
  if (assigned) {
    return okItem(res, {
      pending: true,
      acceptance_id: null,
      asset_id: assetId,
      asset_tag: assigned.asset_tag,
      asset_name: assigned.name,
      serial: assigned.serial,
      model: assigned.model_name,
      status: 'Assigned',
      custodian: assigned.assigned_name,
      create_on_accept: true,
    })
  }

  return okItem(res, { pending: false, asset_id: assetId })
})

/** Login-free confirm acceptance for a QR token (signature / photo proof). */
router.post('/assets/:token/accept', async (req, res) => {
  const token = String(req.params.token || '').trim()
  if (!token) return fail(res, 'Token required', 400)
  const assetId = await resolveAssetIdByToken(token)
  if (!assetId) return fail(res, 'Asset not found', 404)

  const note = req.body?.note != null ? String(req.body.note) : 'Delivery accepted via QR'
  const ts = now()
  let pending = await pendingAcceptanceForAsset(assetId)
  if (!pending) {
    const asset = await get<{ id: number; assigned_to: number | null; assigned_type: string | null }>(`
      SELECT id, assigned_to, assigned_type FROM assets WHERE id = ? AND deleted_at IS NULL
    `, [assetId])
    if (!asset?.assigned_to) return fail(res, 'No pending acceptance for this asset', 404)
    // Create acceptance row for employee/user delivery when category didn't require it at checkout.
    let assignedUserId: number | null = null
    if (String(asset.assigned_type) === 'user') assignedUserId = Number(asset.assigned_to)
    await run(`
      INSERT INTO checkout_acceptances (checkoutable_id, checkoutable_type, assigned_to, created_at, updated_at)
      VALUES (?, 'asset', ?, ?, ?)
    `, [assetId, assignedUserId, ts, ts])
    pending = await pendingAcceptanceForAsset(assetId)
  }
  if (!pending) return fail(res, 'Could not open acceptance', 500)

  let signatureFilename: string | null = null
  const sigRaw = req.body?.signature_output || req.body?.signature || req.body?.photo_output
  if (sigRaw) {
    const b64 = String(sigRaw).replace(/^data:image\/\w+;base64,/, '')
    const buf = Buffer.from(b64, 'base64')
    if (buf.length > 0) {
      const filename = `siglog-${pending.id}-${Date.now()}.png`
      const rel = path.join('private_uploads', 'signatures', filename).replace(/\\/g, '/')
      const abs = path.join(storageRoot, rel)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, buf)
      signatureFilename = filename
      await recordUpload({
        type: 'acceptance',
        id: Number(pending.id),
        filename,
        original: filename,
        mime: 'image/png',
        diskPath: rel,
        size: buf.length,
        kind: 'signature',
        userId: req.user?.id,
      })
    }
  }

  await run(`
    UPDATE checkout_acceptances
    SET accepted_at = ?, signature_filename = COALESCE(?, signature_filename), note = ?, updated_at = ?
    WHERE id = ?
  `, [ts, signatureFilename, note, ts, pending.id])

  await logAction({
    userId: req.user?.id,
    actionType: 'accepted',
    itemType: 'asset',
    itemId: assetId,
    note: note || 'Delivery accepted via QR',
  })

  return okMessage(res, 'Asset accepted', {
    acceptance_id: Number(pending.id),
    signature: signatureFilename,
  })
})

/** QR scan asset detail — JWT + IT Asset Manager only. Lookup by permanent qr_token (or legacy numeric id). */
router.get('/assets/:token', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  if (!token) return fail(res, 'Token required', 400)

  let asset = await get<Record<string, unknown>>(`
    SELECT a.id, a.asset_tag, a.old_asset_tag, a.name, a.serial, a.qr_token, a.qr_url, a.qr_image_path,
      a.purchase_date, a.purchase_cost, a.order_number, a.warranty_months, a.asset_eol_date,
      a.map_latitude, a.map_longitude, a.map_address,
      a.notes, a.last_checkout, a.last_checkin, a.last_audit_date, a.next_audit_date,
      a.assigned_to, a.assigned_type, a.label_printed_at, a.label_print_count,
      a.last_agent_sync_at, a.agent_hostname,
      m.name as model_name, m.model_number,
      mf.name as manufacturer_name,
      s.name as status_name, s.type as status_type,
      co.name as company_name,
      dep.name as department_name,
      loc.name as location_name,
      rtd.name as rtd_location_name,
      sup.name as supplier_name,
      CASE
        WHEN a.assigned_type = 'user' THEN (SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE id = a.assigned_to)
        WHEN a.assigned_type = 'employee' THEN (
          SELECT CONCAT(first_name, ' ', last_name, ' (', employee_code, ')') FROM employees WHERE id = a.assigned_to
        )
        WHEN a.assigned_type = 'consultant' THEN (
          SELECT CONCAT(first_name, ' ', last_name, ' (', consultant_code, ')') FROM consultants WHERE id = a.assigned_to
        )
        WHEN a.assigned_type = 'intern' THEN (
          SELECT CONCAT(first_name, ' ', last_name, ' (', intern_code, ')') FROM interns WHERE id = a.assigned_to
        )
        WHEN a.assigned_type = 'location' THEN (SELECT name FROM locations WHERE id = a.assigned_to)
        WHEN a.assigned_type = 'asset' THEN (SELECT asset_tag FROM assets WHERE id = a.assigned_to)
        ELSE NULL
      END as assigned_name
    FROM assets a
    LEFT JOIN models m ON m.id = a.model_id
    LEFT JOIN manufacturers mf ON mf.id = m.manufacturer_id
    LEFT JOIN status_labels s ON s.id = a.status_id
    LEFT JOIN companies co ON co.id = a.company_id
    LEFT JOIN departments dep ON dep.id = a.department_id
    LEFT JOIN locations loc ON loc.id = a.location_id
    LEFT JOIN locations rtd ON rtd.id = a.rtd_location_id
    LEFT JOIN suppliers sup ON sup.id = a.supplier_id
    WHERE a.deleted_at IS NULL AND a.qr_token = ?
    LIMIT 1
  `, [token])

  // Fallback: numeric id only if QR not yet minted (admin preview) — prefer token
  if (!asset && /^\d+$/.test(token)) {
    asset = await get<Record<string, unknown>>(`
      SELECT a.id, a.asset_tag, a.old_asset_tag, a.name, a.serial, a.qr_token, a.qr_url, a.qr_image_path,
        a.purchase_date, a.purchase_cost, a.order_number, a.warranty_months, a.asset_eol_date,
        a.map_latitude, a.map_longitude, a.map_address,
        a.notes, a.last_checkout, a.last_checkin, a.last_audit_date, a.next_audit_date,
        a.assigned_to, a.assigned_type, a.label_printed_at, a.label_print_count,
        a.last_agent_sync_at, a.agent_hostname,
        m.name as model_name, m.model_number,
        mf.name as manufacturer_name,
        s.name as status_name, s.type as status_type,
        co.name as company_name,
        dep.name as department_name,
        loc.name as location_name,
        rtd.name as rtd_location_name,
        sup.name as supplier_name,
        CASE
          WHEN a.assigned_type = 'user' THEN (SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE id = a.assigned_to)
          WHEN a.assigned_type = 'employee' THEN (
            SELECT CONCAT(first_name, ' ', last_name, ' (', employee_code, ')') FROM employees WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'consultant' THEN (
            SELECT CONCAT(first_name, ' ', last_name, ' (', consultant_code, ')') FROM consultants WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'intern' THEN (
            SELECT CONCAT(first_name, ' ', last_name, ' (', intern_code, ')') FROM interns WHERE id = a.assigned_to
          )
          WHEN a.assigned_type = 'location' THEN (SELECT name FROM locations WHERE id = a.assigned_to)
          WHEN a.assigned_type = 'asset' THEN (SELECT asset_tag FROM assets WHERE id = a.assigned_to)
          ELSE NULL
        END as assigned_name
      FROM assets a
      LEFT JOIN models m ON m.id = a.model_id
      LEFT JOIN manufacturers mf ON mf.id = m.manufacturer_id
      LEFT JOIN status_labels s ON s.id = a.status_id
      LEFT JOIN companies co ON co.id = a.company_id
      LEFT JOIN departments dep ON dep.id = a.department_id
      LEFT JOIN locations loc ON loc.id = a.location_id
      LEFT JOIN locations rtd ON rtd.id = a.rtd_location_id
      LEFT JOIN suppliers sup ON sup.id = a.supplier_id
      WHERE a.deleted_at IS NULL AND a.id = ?
      LIMIT 1
    `, [Number(token)])
    if (asset?.id) {
      const qr = await ensureAssetQr(Number(asset.id))
      asset.qr_token = qr.qr_token
      asset.qr_url = qr.public_url
      asset.qr_image_path = qr.qr_image_path
    }
  }

  if (!asset) {
    const { findLabelByTokenOrCode, presentLabel } = await import('../services/blankLabels.js')
    const label = await findLabelByTokenOrCode(token)
    if (label?.status === 'registered' && label.asset_id) {
      asset = await get<Record<string, unknown>>(`
        SELECT a.id, a.asset_tag, a.old_asset_tag, a.name, a.serial, a.qr_token, a.qr_url, a.qr_image_path,
          a.purchase_date, a.purchase_cost, a.order_number, a.warranty_months, a.asset_eol_date,
          a.map_latitude, a.map_longitude, a.map_address,
          a.notes, a.last_checkout, a.last_checkin, a.last_audit_date, a.next_audit_date,
          a.assigned_to, a.assigned_type, a.label_printed_at, a.label_print_count,
          a.last_agent_sync_at, a.agent_hostname,
          m.name as model_name, m.model_number,
          mf.name as manufacturer_name,
          s.name as status_name, s.type as status_type,
          co.name as company_name,
          dep.name as department_name,
          loc.name as location_name,
          rtd.name as rtd_location_name,
          sup.name as supplier_name,
          CASE
            WHEN a.assigned_type = 'user' THEN (SELECT CONCAT(first_name, ' ', last_name) FROM users WHERE id = a.assigned_to)
            WHEN a.assigned_type = 'employee' THEN (
              SELECT CONCAT(first_name, ' ', last_name, ' (', employee_code, ')') FROM employees WHERE id = a.assigned_to
            )
            WHEN a.assigned_type = 'consultant' THEN (
              SELECT CONCAT(first_name, ' ', last_name, ' (', consultant_code, ')') FROM consultants WHERE id = a.assigned_to
            )
            WHEN a.assigned_type = 'intern' THEN (
              SELECT CONCAT(first_name, ' ', last_name, ' (', intern_code, ')') FROM interns WHERE id = a.assigned_to
            )
            WHEN a.assigned_type = 'location' THEN (SELECT name FROM locations WHERE id = a.assigned_to)
            WHEN a.assigned_type = 'asset' THEN (SELECT asset_tag FROM assets WHERE id = a.assigned_to)
            ELSE NULL
          END as assigned_name
        FROM assets a
        LEFT JOIN models m ON m.id = a.model_id
        LEFT JOIN manufacturers mf ON mf.id = m.manufacturer_id
        LEFT JOIN status_labels s ON s.id = a.status_id
        LEFT JOIN companies co ON co.id = a.company_id
        LEFT JOIN departments dep ON dep.id = a.department_id
        LEFT JOIN locations loc ON loc.id = a.location_id
        LEFT JOIN locations rtd ON rtd.id = a.rtd_location_id
        LEFT JOIN suppliers sup ON sup.id = a.supplier_id
        WHERE a.deleted_at IS NULL AND a.id = ?
        LIMIT 1
      `, [label.asset_id])
    } else if (label && label.status === 'blank') {
      const shown = presentLabel(label)
      return okItem(res, {
        registered: false,
        token: shown.token,
        code: shown.code,
        kind: shown.kind,
        public_url: shown.public_url,
        qr_image_url: shown.qr_image_url,
        barcode_image_url: shown.barcode_image_url,
      })
    }
  }

  if (!asset) return fail(res, 'Asset not found', 404)

  const extras = await publicPurchaseExtras(Number(asset.id))
  const manufacturerName = await publicManufacturerName(Number(asset.id), asset.manufacturer_name)
  const qrToken = String(asset.qr_token || token)
  const imagePath = asset.qr_image_path
    ? `/storage/${String(asset.qr_image_path).replace(/\\/g, '/').replace(/^public\//, '')}`
    : null

  return okItem(res, {
    registered: true,
    id: asset.id,
    asset_tag: asset.asset_tag,
    old_asset_tag: asset.old_asset_tag || null,
    name: asset.name,
    serial: asset.serial,
    model: asset.model_name,
    model_number: asset.model_number,
    manufacturer: manufacturerName,
    status: asset.assigned_to ? 'Assigned' : asset.status_name,
    status_type: asset.assigned_to ? 'deployed' : asset.status_type,
    company: asset.company_name,
    department: asset.department_name,
    location: asset.location_name || asset.rtd_location_name,
    map_latitude: asset.map_latitude != null ? Number(asset.map_latitude) : null,
    map_longitude: asset.map_longitude != null ? Number(asset.map_longitude) : null,
    map_address: asset.map_address || null,
    supplier: asset.supplier_name,
    purchase_date: asset.purchase_date,
    purchase_cost: asset.purchase_cost,
    order_number: extras?.po_number || asset.order_number,
    po_number: extras?.po_number || asset.order_number || null,
    grn_number: extras?.grn_number || null,
    invoice_number: extras?.invoice_number || null,
    invoice_date: extras?.invoice_date || null,
    registered_by: extras?.registered_by || null,
    registered_at: extras?.registered_at || null,
    warranty_months: asset.warranty_months,
    asset_eol_date: asset.asset_eol_date,
    notes: asset.notes,
    assigned_to: asset.assigned_to
      ? { id: asset.assigned_to, name: asset.assigned_name, type: asset.assigned_type }
      : null,
    last_checkout: asset.last_checkout,
    last_checkin: asset.last_checkin,
    last_audit_date: asset.last_audit_date,
    next_audit_date: asset.next_audit_date,
    label_printed_at: asset.label_printed_at,
    label_print_count: asset.label_print_count,
    last_agent_sync_at: asset.last_agent_sync_at,
    agent_hostname: asset.agent_hostname,
    public_url: asset.qr_url || publicAssetPageUrl(qrToken),
    qr_token: qrToken,
    qr_image_url: imagePath,
  })
})

router.post('/assets/:token/assign', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  const asset = await findAssetByQrToken(token)
  if (!asset) return fail(res, 'Asset not found', 404)
  const type = String(req.body?.assigned_type || '').trim()
  const raw = req.body?.assigned_to
  const assignedTo = raw == null || raw === '' ? null : Number(raw)
  const ts = now()
  if (!assignedTo) {
    await run(
      `UPDATE assets SET assigned_to = NULL, assigned_type = NULL, last_checkin = ?, updated_at = ? WHERE id = ?`,
      [ts, ts, asset.id],
    )
    return okMessage(res, 'Assignment cleared')
  }
  if (!['employee', 'user', 'consultant', 'intern'].includes(type)) {
    return fail(res, 'Choose an employee, app user, consultant, or intern')
  }
  if (type === 'employee') {
    const row = await get<{ id: number }>(`SELECT id FROM employees WHERE id = ? AND deleted_at IS NULL`, [assignedTo])
    if (!row) return fail(res, 'Employee not found', 404)
  } else if (type === 'user') {
    const row = await get<{ id: number }>(`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL`, [assignedTo])
    if (!row) return fail(res, 'App user not found', 404)
  } else if (type === 'consultant') {
    const row = await get<{ id: number; active: number }>(`SELECT id, active FROM consultants WHERE id = ? AND deleted_at IS NULL`, [assignedTo])
    if (!row) return fail(res, 'Consultant not found', 404)
    if (Number(row.active) === 0) return fail(res, 'This consultant is inactive', 422)
  } else {
    const row = await get<{ id: number; active: number }>(`SELECT id, active FROM interns WHERE id = ? AND deleted_at IS NULL`, [assignedTo])
    if (!row) return fail(res, 'Intern not found', 404)
    if (Number(row.active) === 0) return fail(res, 'This intern is inactive', 422)
  }
  await run(`
    UPDATE assets SET
      assigned_to = ?, assigned_type = ?, last_checkout = ?,
      checkout_counter = checkout_counter + 1, updated_at = ?
    WHERE id = ?
  `, [assignedTo, type, ts, ts, asset.id])
  await logAction({
    userId: req.user?.id,
    actionType: 'checkout',
    itemType: 'asset',
    itemId: asset.id,
    targetType: type,
    targetId: assignedTo,
    note: 'Assigned from QR scan',
  })
  return okMessage(res, 'Asset assigned')
})

router.get('/assets/:token/captures', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  const asset = await findAssetByQrToken(token)
  if (!asset) return fail(res, 'Asset not found', 404)
  const rows = await listAssetCaptures(asset.id)
  return okList(res, rows.map((r) => presentCapture(r, publicCaptureUrl(token, r.id))))
})

router.post('/assets/:token/captures', authRequired, requireItAssetManager, (req, res) => {
  const upload = makeCaptureUploader('private_uploads/asset_captures')
  upload(req, res, async (err) => {
    if (err) return fail(res, err.message)
    if (!req.file) return fail(res, 'file required')
    try {
      const token = String(req.params.token || '').trim()
      const asset = await findAssetByQrToken(token)
      if (!asset) return fail(res, 'Register the asset before capturing photos or video', 404)
      const mime = String(req.file.mimetype || '')
      const kind = normalizeCaptureKind(String(req.body?.kind || ''), mime)
      const rel = path.relative(storageRoot, req.file.path).replace(/\\/g, '/')
      const lat = req.body?.latitude != null && req.body?.latitude !== '' ? Number(req.body.latitude) : null
      const lng = req.body?.longitude != null && req.body?.longitude !== '' ? Number(req.body.longitude) : null
      await stampRegisteredBy(asset.id, req.user?.id).catch(() => undefined)
      const id = await insertAssetCapture({
        assetId: asset.id,
        userId: req.user?.id,
        storagePath: rel,
        originalName: req.file.originalname,
        mime,
        size: req.file.size,
        kind,
        capturedAt: String(req.body?.captured_at || '').trim() || null,
        latitude: Number.isFinite(lat as number) ? lat : null,
        longitude: Number.isFinite(lng as number) ? lng : null,
        accuracyM: req.body?.accuracy_m != null && req.body?.accuracy_m !== '' ? Number(req.body.accuracy_m) : null,
        address: String(req.body?.address || '').trim() || null,
        localityHeader: String(req.body?.locality_header || '').trim() || null,
      })
      const row = await getAssetCapture(id, asset.id)
      return okMessage(res, 'Capture saved', row ? presentCapture(row, publicCaptureUrl(token, row.id)) : { id }, 201)
    } catch (e) {
      return fail(res, e instanceof Error ? e.message : 'Could not save capture', 500)
    }
  })
})

router.delete('/assets/:token/captures', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  const asset = await findAssetByQrToken(token)
  if (!asset) return fail(res, 'Asset not found', 404)
  const result = await deregisterAssetCaptures(asset.id)
  if (!result.removed) return fail(res, 'No current captures to deregister')
  await logAction({
    userId: req.user?.id,
    actionType: 'deregistered',
    itemType: 'asset',
    itemId: asset.id,
    note: 'Field captures deregistered for recapture at a new location',
    meta: { photos_removed: result.removed, source: 'qr' },
  })
  return okMessage(res, 'Captures deregistered. Recapture at the new location and Submit.', result)
})

router.get('/assets/:token/captures/:id/file', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  const asset = await findAssetByQrToken(token)
  if (!asset) return fail(res, 'Asset not found', 404)
  const row = await getAssetCapture(Number(req.params.id), asset.id, { includeDeleted: true })
  if (!row) return fail(res, 'Capture not found', 404)
  const abs = captureDiskPath(String((row as { storage_path: string }).storage_path))
  if (!abs) return fail(res, 'File missing on disk', 404)
  return sendCaptureFile(res, abs, row)
})

router.delete('/assets/:token/captures/:id', authRequired, requireItAssetManager, async (req, res) => {
  const token = String(req.params.token || '').trim()
  const asset = await findAssetByQrToken(token)
  if (!asset) return fail(res, 'Asset not found', 404)
  const row = await softDeleteAssetCapture(Number(req.params.id), asset.id)
  if (!row) return fail(res, 'Capture not found', 404)
  return okMessage(res, 'Capture deleted')
})

async function publicPurchaseExtras(assetId: number) {
  try {
    await ensureP2pAssetColumns()
  } catch {
    return null
  }
  const row = await get<{
    grn_number: string | null
    invoice_number: string | null
    invoice_date: string | null
    po_number: string | null
    registered_by: number | null
    registered_at: string | null
    registered_by_name: string | null
    registered_by_email: string | null
    registered_by_username: string | null
  }>(`
    SELECT a.grn_number, a.invoice_number, a.invoice_date, a.po_number, a.registered_by, a.registered_at,
      TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS registered_by_name,
      u.email AS registered_by_email,
      u.username AS registered_by_username
    FROM assets a
    LEFT JOIN users u ON u.id = a.registered_by
    WHERE a.id = ?
  `, [assetId])
  if (!row) return null
  return {
    grn_number: row.grn_number,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    po_number: row.po_number,
    registered_at: row.registered_at,
    registered_by: row.registered_by
      ? {
        id: Number(row.registered_by),
        name: row.registered_by_name,
        email: row.registered_by_email,
        username: row.registered_by_username,
      }
      : null,
  }
}

async function publicManufacturerName(assetId: number, fallback: unknown) {
  if (!(await tableHasColumn('assets', 'manufacturer_id'))) return fallback || null
  const row = await get<{ name: string | null }>(`
    SELECT mf.name
    FROM assets a
    LEFT JOIN manufacturers mf ON mf.id = a.manufacturer_id
    WHERE a.id = ?
  `, [assetId])
  return row?.name || fallback || null
}

export default router
