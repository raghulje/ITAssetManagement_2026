import { get, run, now } from '../db/index.js'

/** One deployable label: In Stock. Available was the same state under another name. */
export async function ensureInStockStatus() {
  const stock = await get<{ id: number }>(`
    SELECT id FROM status_labels
    WHERE deleted_at IS NULL AND type = 'deployable' AND name = 'In Stock'
    ORDER BY default_label DESC, id ASC
    LIMIT 1
  `)
  if (!stock?.id) return
  const ts = now()
  await run(`
    UPDATE assets a
    JOIN status_labels s ON s.id = a.status_id
    SET a.status_id = ?, a.updated_at = ?
    WHERE s.name = 'Available' AND s.type = 'deployable'
  `, [stock.id, ts])
  await run(`
    UPDATE status_labels
    SET deleted_at = COALESCE(deleted_at, ?), updated_at = ?
    WHERE name = 'Available' AND type = 'deployable' AND deleted_at IS NULL
  `, [ts, ts])
}
