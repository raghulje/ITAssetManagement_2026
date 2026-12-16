import { get, run } from '../db/index.js'

let ready: Promise<void> | null = null

export function ensureInterns(): Promise<void> {
  if (!ready) {
    ready = run(`
      CREATE TABLE IF NOT EXISTS interns (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        intern_code VARCHAR(32) NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL DEFAULT '',
        email VARCHAR(191) NULL,
        phone VARCHAR(64) NULL,
        company_name VARCHAR(191) NULL,
        notes TEXT NULL,
        active TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NULL,
        updated_at DATETIME NULL,
        deleted_at DATETIME NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_interns_code (intern_code),
        KEY idx_interns_name (first_name, last_name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `).then(async () => {
      const col = await get<{ column_type: string }>(`
        SELECT COLUMN_TYPE AS column_type
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assets' AND COLUMN_NAME = 'assigned_type'
      `)
      const type = String(col?.column_type || '')
      if (type && !type.includes('intern')) {
        await run(`
          ALTER TABLE assets
          MODIFY COLUMN assigned_type ENUM('user','location','asset','employee','consultant','intern') NULL
        `)
      }
      await run(`
        ALTER TABLE interns
        MODIFY COLUMN intern_code VARCHAR(32) NOT NULL
      `)
      await run(`
        UPDATE interns
        SET intern_code = CONCAT('INT-', LPAD(SUBSTRING(intern_code, 5), 10, '0'))
        WHERE intern_code REGEXP '^INT-[0-9]{1,9}$'
      `)
    }).catch((err) => {
      ready = null
      throw err
    })
  }
  return ready
}

export async function nextInternCode(): Promise<string> {
  await ensureInterns()
  const row = await get<{ n: number }>(`
    SELECT COALESCE(MAX(CAST(SUBSTRING(intern_code, 5) AS UNSIGNED)), 0) AS n
    FROM interns
    WHERE intern_code REGEXP '^INT-[0-9]+$'
  `)
  const next = Number(row?.n || 0) + 1
  return `INT-${String(next).padStart(10, '0')}`
}

export function internLabel(row: { first_name?: string | null; last_name?: string | null; intern_code?: string | null }) {
  const name = `${row.first_name || ''} ${row.last_name || ''}`.trim()
  const code = String(row.intern_code || '').trim()
  return code ? `${name} (${code})` : name
}
