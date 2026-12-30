import { all, get, run } from '../db/index.js'

/**
 * Daily usage per app user: one row per user per calendar day in Asia/Kolkata.
 * A sign-in session lasts a week, so "used the app" means they opened it that day.
 * Requests are written at most once every few minutes per person.
 */

const TZ = 'Asia/Kolkata'
const WRITE_EVERY_MS = 5 * 60 * 1000
const lastWrite = new Map<number, { at: number; day: string; requests: number }>()
let tableReady: Promise<void> | null = null
let backfillDone = false

export function dayKeyOf(date: Date, tz = TZ) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function zonedMidnightUtc(day: string) {
  return new Date(`${day}T00:00:00+05:30`)
}

function utcStamp(date: Date) {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function dayBounds(day: string) {
  const start = zonedMidnightUtc(day)
  const next = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { start, end: next, startSql: utcStamp(start), endSql: utcStamp(next) }
}

function monthBounds(month: string) {
  const start = zonedMidnightUtc(`${month}-01`)
  const [year, mon] = month.split('-').map(Number)
  const nextMonth = mon === 12 ? `${year + 1}-01-01` : `${year}-${String(mon + 1).padStart(2, '0')}-01`
  const end = zonedMidnightUtc(nextMonth)
  return { start, end, startSql: utcStamp(start), endSql: utcStamp(end) }
}

function monthWeeks(month: string) {
  const [year, mon] = month.split('-').map(Number)
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  const weeks: { start: string; end: string; days: string[] }[] = []
  for (let day = 1; day <= last; day += 7) {
    const endDay = Math.min(day + 6, last)
    const days: string[] = []
    for (let date = day; date <= endDay; date += 1) days.push(`${month}-${String(date).padStart(2, '0')}`)
    weeks.push({ start: days[0], end: days[days.length - 1], days })
  }
  return weeks
}

export async function ensureUserActivityTable() {
  if (!tableReady) {
    tableReady = (async () => {
      await run(`
        CREATE TABLE IF NOT EXISTS user_activity (
          id INT UNSIGNED NOT NULL AUTO_INCREMENT,
          user_id INT UNSIGNED NOT NULL,
          day CHAR(10) NOT NULL,
          first_seen_at DATETIME NOT NULL,
          last_seen_at DATETIME NOT NULL,
          requests INT NOT NULL DEFAULT 0,
          sign_ins INT NOT NULL DEFAULT 0,
          last_method VARCHAR(16) NOT NULL DEFAULT '',
          PRIMARY KEY (id),
          UNIQUE KEY uk_user_activity_user_day (user_id, day),
          KEY idx_user_activity_day (day)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `)
      await backfillSignIns()
    })().catch((err) => {
      tableReady = null
      throw err
    })
  }
  await tableReady
}

async function backfillSignIns() {
  if (backfillDone) return
  const existing = await get<{ c: number }>('SELECT COUNT(*) as c FROM user_activity')
  if (Number(existing?.c || 0) > 0) {
    backfillDone = true
    return
  }
  const logs = await all<{ user_id: number; action_type: string; action_date: string }>(`
    SELECT user_id, action_type, action_date
    FROM action_logs
    WHERE deleted_at IS NULL
      AND user_id IS NOT NULL
      AND action_type IN ('login', 'login_saml')
      AND action_date IS NOT NULL
    ORDER BY action_date ASC
  `)
  for (const log of logs) {
    const seen = new Date(`${String(log.action_date).replace(' ', 'T')}Z`)
    if (Number.isNaN(seen.getTime())) continue
    const day = dayKeyOf(seen)
    const method = log.action_type === 'login_saml' ? 'SAML' : 'PASSWORD'
    await run(`
      INSERT INTO user_activity (user_id, day, first_seen_at, last_seen_at, requests, sign_ins, last_method)
      VALUES (?, ?, ?, ?, 1, 1, ?)
      ON DUPLICATE KEY UPDATE
        last_seen_at = IF(VALUES(last_seen_at) > last_seen_at, VALUES(last_seen_at), last_seen_at),
        first_seen_at = IF(VALUES(first_seen_at) < first_seen_at, VALUES(first_seen_at), first_seen_at),
        sign_ins = sign_ins + 1,
        last_method = VALUES(last_method)
    `, [log.user_id, day, utcStamp(seen), utcStamp(seen), method])
  }
  backfillDone = true
}

async function write(userId: number, day: string, requests: number, signIns: number, method: string) {
  await ensureUserActivityTable()
  const stamp = utcStamp(new Date())
  await run(`
    INSERT INTO user_activity (user_id, day, first_seen_at, last_seen_at, requests, sign_ins, last_method)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      last_seen_at = VALUES(last_seen_at),
      requests = requests + VALUES(requests),
      sign_ins = sign_ins + VALUES(sign_ins),
      last_method = IF(VALUES(last_method) = '', last_method, VALUES(last_method))
  `, [userId, day, stamp, stamp, requests, signIns, method])
}

export async function noteRequest(userId: number) {
  const day = dayKeyOf(new Date())
  const seen = lastWrite.get(userId)
  if (seen && seen.day === day && Date.now() - seen.at < WRITE_EVERY_MS) {
    seen.requests += 1
    return
  }
  const requests = (seen && seen.day === day ? seen.requests : 0) + 1
  lastWrite.set(userId, { at: Date.now(), day, requests: 0 })
  await write(userId, day, requests, 0, '')
}

export async function noteSignIn(userId: number, method: 'PASSWORD' | 'SAML') {
  const day = dayKeyOf(new Date())
  lastWrite.set(userId, { at: Date.now(), day, requests: 0 })
  await write(userId, day, 1, 1, method)
}

type ActivityRow = {
  user_id: number
  day: string
  first_seen_at: string
  last_seen_at: string
  requests: number
  sign_ins: number
  last_method: string
}

type IssueRow = {
  id: number
  assigned_to: number | null
  status: string
  name: string | null
  phone: string | null
  assigned_at: string | null
  created_at: string | null
  closed_at: string | null
  closed_by: number | null
}

function inSpan(value: string | null | undefined, startSql: string, endSql: string) {
  if (!value) return false
  const stamp = String(value).replace('T', ' ').slice(0, 19)
  return stamp >= startSql && stamp < endSql
}

function isOpenIssue(issue: IssueRow) {
  if (issue.closed_at) return false
  const status = String(issue.status || '').toLowerCase()
  return status !== 'closed' && status !== 'completed' && status !== 'resolved'
}

export async function userReport(dayParam?: string, monthParam?: string) {
  await ensureUserActivityTable()
  const today = dayKeyOf(new Date())
  const requestedMonth = /^\d{4}-\d{2}$/.test(monthParam ?? '') ? monthParam! : ''
  const month = requestedMonth && requestedMonth <= today.slice(0, 7) ? requestedMonth : ''
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayParam ?? '') ? dayParam! : today
  const bounds = month ? monthBounds(month) : dayBounds(day)
  const weeks = month ? monthWeeks(month) : []
  const week = month
    ? []
    : Array.from({ length: 7 }, (_, index) => dayKeyOf(new Date(bounds.start.getTime() - (6 - index) * 864e5 + 12 * 3600e3)))

  const [users, activity, groups, issues] = await Promise.all([
    all<{
      id: number
      first_name: string
      last_name: string
      email: string | null
      designation: string | null
      jobtitle: string | null
    }>(`
      SELECT id, first_name, last_name, email, designation, jobtitle
      FROM users
      WHERE deleted_at IS NULL AND activated = 1
      ORDER BY first_name, last_name
    `),
    all<ActivityRow>('SELECT user_id, day, first_seen_at, last_seen_at, requests, sign_ins, last_method FROM user_activity'),
    all<{ user_id: number; name: string }>(`
      SELECT ug.user_id, g.name
      FROM users_groups ug
      INNER JOIN permission_groups g ON g.id = ug.group_id
    `).catch(() => [] as { user_id: number; name: string }[]),
    all<IssueRow>(`
      SELECT id, assigned_to, status, name, phone, assigned_at, created_at, closed_at, closed_by
      FROM battery_degradation_issues
      WHERE deleted_at IS NULL
    `).catch(() => [] as IssueRow[]),
  ])

  const roles = new Map<number, string[]>()
  for (const row of groups) {
    const list = roles.get(Number(row.user_id)) || []
    list.push(String(row.name))
    roles.set(Number(row.user_id), list)
  }

  const now = Date.now()
  const people = users.map((user) => {
    const mine = activity.filter((row) => Number(row.user_id) === Number(user.id))
    const inMonth = month ? mine.filter((row) => String(row.day).startsWith(month)) : []
    const onDay = month ? undefined : mine.find((row) => row.day === day)
    const last = mine.reduce<string | null>((latest, row) => {
      const seen = String(row.last_seen_at)
      return !latest || seen > latest ? seen : latest
    }, null)
    const assigned = issues.filter((issue) => Number(issue.assigned_to) === Number(user.id))
    const open = assigned.filter(isOpenIssue)
    const overdue = open.filter((issue) => {
      const stamp = issue.assigned_at || issue.created_at
      if (!stamp) return false
      return new Date(`${String(stamp).replace(' ', 'T')}Z`).getTime() < bounds.start.getTime() && now >= bounds.start.getTime()
    })
    const dueOnDay = open.filter((issue) => inSpan(issue.assigned_at || issue.created_at, bounds.startSql, bounds.endSql))
    const doneOnDay = issues.filter((issue) => (
      Number(issue.closed_by) === Number(user.id) || Number(issue.assigned_to) === Number(user.id)
    ) && inSpan(issue.closed_at, bounds.startSql, bounds.endSql))
    const assignedOnDay = assigned.filter((issue) => inSpan(issue.assigned_at || issue.created_at, bounds.startSql, bounds.endSql))
    const name = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email || `User #${user.id}`
    return {
      id: String(user.id),
      name,
      email: user.email || '',
      role: (roles.get(Number(user.id)) || []).join(', ') || 'App user',
      designation: String(user.designation || user.jobtitle || ''),
      loggedIn: month ? inMonth.length > 0 : Boolean(onDay),
      firstSeenAt: onDay?.first_seen_at ?? null,
      lastSeenAt: onDay?.last_seen_at ?? null,
      requests: month ? inMonth.reduce((sum, row) => sum + Number(row.requests || 0), 0) : Number(onDay?.requests || 0),
      signIns: month ? inMonth.reduce((sum, row) => sum + Number(row.sign_ins || 0), 0) : Number(onDay?.sign_ins || 0),
      method: onDay?.last_method ?? '',
      lastSeenEver: last,
      week: week.map((key) => ({ day: key, active: mine.some((row) => row.day === key) })),
      weeks: weeks.map((item) => ({
        start: item.start,
        end: item.end,
        signIns: item.days.reduce((sum, key) => sum + Number(mine.find((row) => row.day === key)?.sign_ins || 0), 0),
        activeDays: item.days.filter((key) => mine.some((row) => row.day === key)).length,
      })),
      calendar: weeks.flatMap((item) => item.days).map((key) => ({
        day: Number(key.slice(8)),
        logged: mine.some((row) => row.day === key),
      })),
      counts: {
        assignedTotal: assigned.length,
        open: open.length,
        overdue: overdue.length,
        dueOnDay: dueOnDay.length,
        assignedOnDay: assignedOnDay.length,
        doneOnDay: doneOnDay.length,
        completedTotal: assigned.filter((issue) => !isOpenIssue(issue)).length,
      },
      tasks: open
        .sort((a, b) => String(a.assigned_at || a.created_at || '').localeCompare(String(b.assigned_at || b.created_at || '')))
        .map((issue) => ({
          id: String(issue.id),
          href: `/battery-issues/${issue.id}`,
          recordId: `BI-${issue.id}`,
          project: issue.name || 'Battery issue',
          client: issue.phone || '',
          stage: issue.status,
          title: issue.name || 'Battery issue',
          status: issue.status,
          dueAt: issue.assigned_at || issue.created_at,
          overdue: overdue.some((row) => row.id === issue.id),
        })),
    }
  })

  const loggedIn = people.filter((person) => person.loggedIn).length
  return {
    day,
    today,
    month: month || null,
    timeZone: TZ,
    week,
    trackingSince: activity.reduce<string | null>((first, row) => (!first || row.day < first ? row.day : first), null),
    totals: {
      users: people.length,
      loggedIn,
      notLoggedIn: people.length - loggedIn,
      openTasks: people.reduce((sum, person) => sum + person.counts.open, 0),
      overdue: people.reduce((sum, person) => sum + person.counts.overdue, 0),
      doneOnDay: people.reduce((sum, person) => sum + person.counts.doneOnDay, 0),
      dueOnDay: people.reduce((sum, person) => sum + person.counts.dueOnDay, 0),
      signIns: people.reduce((sum, person) => sum + person.signIns, 0),
    },
    people,
  }
}
