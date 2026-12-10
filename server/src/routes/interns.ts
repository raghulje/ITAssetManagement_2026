import { Router } from 'express'
import { all, get, run, now, limitSql } from '../db/index.js'
import { fail, okItem, okList, okMessage } from '../utils/response.js'
import { logAction } from '../services/actionLog.js'
import { ensureInterns, internLabel, nextInternCode } from '../services/interns.js'

export const internsRouter = Router()

type InternRow = {
  id: number
  intern_code: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  company_name: string | null
  notes: string | null
  active: number
  created_at: string | null
  updated_at: string | null
  deleted_at: string | null
}

function present(row: InternRow) {
  return {
    ...row,
    active: Number(row.active) === 0 ? 0 : 1,
    name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
    text: internLabel(row),
  }
}

function wantsActive(value: unknown) {
  return value === true || value === 1 || value === '1' || value === 'true'
}

internsRouter.use(async (_req, res, next) => {
  try {
    await ensureInterns()
    next()
  } catch (e) {
    return fail(res, e instanceof Error ? e.message : 'Interns are not available', 500)
  }
})

internsRouter.get('/selectlist', async (req, res) => {
  const q = String(req.query.search || '').trim()
  const params: unknown[] = []
  let sql = `
    SELECT id, CONCAT(first_name, ' ', last_name, ' (', intern_code, ')') AS text
    FROM interns
    WHERE deleted_at IS NULL AND active = 1
  `
  if (q) {
    sql += ` AND (
      first_name LIKE ? OR last_name LIKE ? OR intern_code LIKE ? OR email LIKE ? OR company_name LIKE ?
    )`
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
  }
  sql += ' ORDER BY intern_code ASC LIMIT 50'
  const results = await all(sql, params)
  return res.json({ results, pagination: { more: false } })
})

internsRouter.get('/', async (req, res) => {
  const q = String(req.query.search || '').trim()
  const deleted = req.query.deleted === 'true' || req.query.status === 'deleted'
  const params: unknown[] = []
  let sql = `SELECT * FROM interns WHERE ${deleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'}`
  if (q) {
    sql += ` AND (
      first_name LIKE ? OR last_name LIKE ? OR intern_code LIKE ? OR email LIKE ? OR company_name LIKE ?
    )`
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
  }
  sql += ' ORDER BY id DESC'
  const limit = Math.min(Number(req.query.limit) || 200, 500)
  const offset = Number(req.query.offset) || 0
  const totalRow = await get<{ c: number }>(`SELECT COUNT(*) as c FROM (${sql}) AS _count_q`, params)
  const rows = await all<InternRow>(`${sql} ${limitSql(limit, offset)}`, params)
  return okList(res, rows.map(present), Number(totalRow?.c || 0))
})

internsRouter.get('/:id', async (req, res) => {
  const row = await get<InternRow>(`SELECT * FROM interns WHERE id = ?`, [req.params.id])
  if (!row) return fail(res, 'Intern not found', 404)
  return okItem(res, present(row))
})

internsRouter.post('/', async (req, res) => {
  const b = req.body || {}
  const first = String(b.first_name || '').trim()
  if (!first) return fail(res, 'First name is required')
  const ts = now()
  let code = ''
  let info: { insertId?: number } = {}
  for (let attempt = 0; attempt < 5; attempt++) {
    code = await nextInternCode()
    try {
      info = await run(`
        INSERT INTO interns (intern_code, first_name, last_name, email, phone, company_name, notes, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `, [
        code,
        first,
        String(b.last_name || '').trim(),
        String(b.email || '').trim() || null,
        String(b.phone || '').trim() || null,
        String(b.company_name || '').trim() || null,
        String(b.notes || '').trim() || null,
        ts,
        ts,
      ])
      break
    } catch (e) {
      const message = e instanceof Error ? e.message : ''
      if (!/duplicate/i.test(message) || attempt === 4) {
        return fail(res, message || 'Could not create intern', 500)
      }
    }
  }
  const id = Number(info.insertId)
  await logAction({
    userId: req.user?.id,
    actionType: 'create',
    itemType: 'intern',
    itemId: id,
    note: code,
  })
  const row = await get<InternRow>(`SELECT * FROM interns WHERE id = ?`, [id])
  return okMessage(res, `Intern ${code} created`, row ? present(row) : { id, intern_code: code })
})

internsRouter.patch('/:id/active', async (req, res) => {
  const id = Number(req.params.id)
  const existing = await get<InternRow>(`SELECT * FROM interns WHERE id = ? AND deleted_at IS NULL`, [id])
  if (!existing) return fail(res, 'Intern not found', 404)
  const active = wantsActive(req.body?.active) ? 1 : 0
  await run(`UPDATE interns SET active=?, updated_at=? WHERE id=?`, [active, now(), id])
  const row = await get<InternRow>(`SELECT * FROM interns WHERE id = ?`, [id])
  return okMessage(res, active ? 'Intern marked active' : 'Intern marked inactive', row ? present(row) : { id, active })
})

internsRouter.put('/:id', async (req, res) => {
  const id = Number(req.params.id)
  const existing = await get<InternRow>(`SELECT * FROM interns WHERE id = ? AND deleted_at IS NULL`, [id])
  if (!existing) return fail(res, 'Intern not found', 404)
  const b = req.body || {}
  const first = String(b.first_name || '').trim()
  if (!first) return fail(res, 'First name is required')
  await run(`
    UPDATE interns
    SET first_name=?, last_name=?, email=?, phone=?, company_name=?, notes=?, updated_at=?
    WHERE id=?
  `, [
    first,
    String(b.last_name || '').trim(),
    String(b.email || '').trim() || null,
    String(b.phone || '').trim() || null,
    String(b.company_name || '').trim() || null,
    String(b.notes || '').trim() || null,
    now(),
    id,
  ])
  const row = await get<InternRow>(`SELECT * FROM interns WHERE id = ?`, [id])
  return okMessage(res, 'Intern updated', row ? present(row) : { id })
})

internsRouter.delete('/:id', async (req, res) => {
  const id = Number(req.params.id)
  const existing = await get<{ id: number }>(`SELECT id FROM interns WHERE id = ? AND deleted_at IS NULL`, [id])
  if (!existing) return fail(res, 'Intern not found', 404)
  await run(`UPDATE interns SET deleted_at=?, updated_at=? WHERE id=?`, [now(), now(), id])
  return okMessage(res, 'Intern deleted')
})
