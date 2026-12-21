import { get, run } from '../db/index.js'
import { tableHasColumn } from './domainAuth.js'

export type AmcPeriod = 'annual'

export type AmcInput = {
  amc_enabled?: unknown
  amc_period?: unknown
  amc_start?: unknown
  amc_end?: unknown
}

export type AmcValues = {
  amc_enabled: 0 | 1
  amc_period: AmcPeriod | null
  amc_start: string | null
  amc_end: string | null
}

let ready = false

const COLUMNS: Array<[string, string]> = [
  ['amc_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['amc_period', 'VARCHAR(16) NULL'],
  ['amc_start', 'DATE NULL'],
  ['amc_end', 'DATE NULL'],
  ['amc_provider', 'VARCHAR(191) NULL'],
]

/** Add AMC columns used by IT assets. Safe to call repeatedly. */
export async function ensureAmcColumns() {
  if (ready) return
  for (const [name, def] of COLUMNS) {
    if (!(await tableHasColumn('assets', name))) {
      await run(`ALTER TABLE assets ADD COLUMN \`${name}\` ${def}`)
    }
  }
  ready = true
}

function asDate(value: unknown) {
  const text = String(value ?? '').trim().slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ''
}

function wantsAmc(value: unknown) {
  return value === true || value === 1 || value === '1' || value === 'yes'
}

/** AMC is stored only for IT assets. Admin assets stay without an AMC. */
export function parseAmc(domainCode: string | null | undefined, body: AmcInput): { error?: string; values: AmcValues } {
  const empty: AmcValues = { amc_enabled: 0, amc_period: null, amc_start: null, amc_end: null }
  if (domainCode !== 'it' || !wantsAmc(body.amc_enabled)) return { values: empty }
  const start = asDate(body.amc_start)
  const end = asDate(body.amc_end)
  if (!start || !end) return { error: 'Enter the AMC start date and end date', values: empty }
  if (end < start) return { error: 'AMC end date must be on or after the start date', values: empty }
  return {
    values: {
      amc_enabled: 1,
      amc_period: 'annual',
      amc_start: start,
      amc_end: end,
    },
  }
}

export async function saveAssetAmc(assetId: number, domainCode: string | null | undefined, body: AmcInput) {
  await ensureAmcColumns()
  const parsed = parseAmc(domainCode, body)
  if (parsed.error) return parsed
  await run(
    `UPDATE assets SET amc_enabled = ?, amc_period = ?, amc_start = ?, amc_end = ? WHERE id = ?`,
    [parsed.values.amc_enabled, parsed.values.amc_period, parsed.values.amc_start, parsed.values.amc_end, assetId],
  )
  return parsed
}

export function amcDate(value: unknown) {
  if (value == null || value === '') return null
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const yyyy = value.getFullYear()
    const mm = String(value.getMonth() + 1).padStart(2, '0')
    const dd = String(value.getDate()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd}`
  }
  const text = String(value).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null
}

export async function readAssetDomainCode(assetId: number) {
  const row = await get<{ code: string | null }>(`
    SELECT d.code
    FROM assets a
    LEFT JOIN asset_domains d ON d.id = a.domain_id
    WHERE a.id = ?
  `, [assetId])
  return row?.code || 'it'
}
