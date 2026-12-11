import type { Request, Response } from 'express'
import { all, get, now, run } from '../db/index.js'
import { fail, okItem, okList } from '../utils/response.js'

export async function ensureTagChats() {
  await run(`
    CREATE TABLE IF NOT EXISTS tag_threads (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id INT UNSIGNED NOT NULL,
      title VARCHAR(160) NOT NULL DEFAULT 'New chat',
      created_at DATETIME NULL,
      updated_at DATETIME NULL,
      PRIMARY KEY (id),
      KEY idx_tag_threads_user (user_id, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
  await run(`
    CREATE TABLE IF NOT EXISTS tag_messages (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      thread_id INT UNSIGNED NOT NULL,
      user_id INT UNSIGNED NOT NULL,
      role VARCHAR(16) NOT NULL,
      body MEDIUMTEXT NOT NULL,
      created_at DATETIME NULL,
      PRIMARY KEY (id),
      KEY idx_tag_messages_thread (thread_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
}

async function ownThread(req: Request, id: number) {
  return get<{ id: number; user_id: number; title: string }>(`
    SELECT id, user_id, title FROM tag_threads WHERE id = ? AND user_id = ?
  `, [id, req.user?.id || 0])
}

export async function listTagThreads(req: Request, res: Response) {
  const rows = await all(`
    SELECT id, title, created_at, updated_at
    FROM tag_threads
    WHERE user_id = ?
    ORDER BY updated_at DESC, id DESC
    LIMIT 40
  `, [req.user?.id || 0])
  return okList(res, rows)
}

export async function createTagThread(req: Request, res: Response) {
  const title = String(req.body?.title || 'New chat').trim().slice(0, 160) || 'New chat'
  const ts = now()
  const created = await run(`
    INSERT INTO tag_threads (user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)
  `, [req.user?.id, title, ts, ts])
  return okItem(res, { id: created.insertId, title, created_at: ts, updated_at: ts }, 201)
}

export async function readTagThread(req: Request, res: Response) {
  const thread = await ownThread(req, Number(req.params.id))
  if (!thread) return fail(res, 'Chat not found', 404)
  const messages = await all<{ id: number; role: string; body: string; created_at: string }>(`
    SELECT id, role, body, created_at
    FROM tag_messages
    WHERE thread_id = ? AND user_id = ?
    ORDER BY id ASC
    LIMIT 200
  `, [thread.id, req.user?.id || 0])
  return okItem(res, {
    id: thread.id,
    title: thread.title,
    messages: messages.map((row) => {
      let body: unknown = row.body
      try { body = JSON.parse(row.body) } catch { body = { text: row.body } }
      return { id: row.id, role: row.role, body, created_at: row.created_at }
    }),
  })
}

export async function addTagMessage(req: Request, res: Response) {
  const thread = await ownThread(req, Number(req.params.id))
  if (!thread) return fail(res, 'Chat not found', 404)
  const role = req.body?.role === 'user' ? 'user' : 'tag'
  const payload = req.body?.body && typeof req.body.body === 'object' ? req.body.body : { text: String(req.body?.text || '') }
  const body = JSON.stringify(payload).slice(0, 30000)
  if (!body || body === '{}') return fail(res, 'Message is empty')
  const ts = now()
  const created = await run(`
    INSERT INTO tag_messages (thread_id, user_id, role, body, created_at) VALUES (?, ?, ?, ?, ?)
  `, [thread.id, req.user?.id, role, body, ts])
  await run(`UPDATE tag_threads SET updated_at = ? WHERE id = ?`, [ts, thread.id])
  return okItem(res, { id: created.insertId, role, created_at: ts }, 201)
}
