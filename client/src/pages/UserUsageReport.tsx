import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import AppLayout from '../layout/AppLayout'
import { api } from '../api/client'
import { downloadXlsx } from '../utils/xlsx'

type Task = {
  id: string
  href: string
  recordId: string
  project: string
  client: string
  stage: string
  title: string
  status: string
  dueAt: string | null
  overdue: boolean
}
type Person = {
  id: string
  name: string
  email: string
  role: string
  designation: string
  loggedIn: boolean
  firstSeenAt: string | null
  lastSeenAt: string | null
  requests: number
  signIns: number
  method: string
  lastSeenEver: string | null
  week: { day: string; active: boolean }[]
  weeks: { start: string; end: string; signIns: number; activeDays: number }[]
  calendar: { day: number; logged: boolean }[]
  counts: {
    assignedTotal: number
    open: number
    overdue: number
    dueOnDay: number
    assignedOnDay: number
    doneOnDay: number
    completedTotal: number
  }
  tasks: Task[]
}
type Report = {
  day: string
  today: string
  month: string | null
  timeZone: string
  week: string[]
  trackingSince: string | null
  totals: {
    users: number
    loggedIn: number
    notLoggedIn: number
    openTasks: number
    overdue: number
    doneOnDay: number
    dueOnDay: number
    signIns: number
  }
  people: Person[]
}

const FILTERS = [
  ['ALL', 'Everyone'],
  ['IN', 'Used the app'],
  ['OUT', 'Not used'],
  ['OPEN', 'Has open issues'],
  ['LATE', 'Has older open issues'],
] as const

const thisMonth = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const monthChoices = (today: string) => {
  const [year, month] = today.split('-').map(Number)
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - index, 1))
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
    const label = date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    return { key, label }
  })
}

function monthGrid(month: string, today: string, days: { day: number; logged: boolean }[]) {
  const [year, mon] = month.split('-').map(Number)
  const pad = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay()
  const logged = new Set(days.filter((item) => item.logged).map((item) => item.day))
  const last = days.length || new Date(Date.UTC(year, mon, 0)).getUTCDate()
  const todayDay = today.startsWith(month) ? Number(today.slice(8, 10)) : last
  const cells: ({ day: number; logged: boolean; future: boolean } | null)[] = Array.from({ length: pad }, () => null)
  for (let day = 1; day <= last; day += 1) cells.push({ day, logged: logged.has(day), future: day > todayDay })
  return cells
}

const spanLabel = (start: string, end: string) => {
  const part = (key: string) => {
    const day = Number(key.slice(8, 10))
    const name = new Date(`${key}T12:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
    return { day, name }
  }
  const from = part(start)
  const to = part(end)
  return from.name === to.name ? `${from.day}–${to.day} ${to.name}` : `${from.day} ${from.name}–${to.day} ${to.name}`
}

function asDate(value: string | null) {
  if (!value) return null
  const raw = String(value).trim()
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) return new Date(raw)
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T')
  return new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized) ? `${normalized}Z` : raw)
}

function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || '?'
}

function metaOf(person: Person) {
  return [person.designation, person.role && person.role !== person.designation ? person.role : ''].filter(Boolean).join(' · ')
}

export default function UserUsageReport() {
  const [view, setView] = useState<'day' | 'month'>('day')
  const [layout, setLayout] = useState<'cards' | 'table'>('cards')
  const [day, setDay] = useState('')
  const [month, setMonth] = useState(thisMonth)
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('ALL')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState('')
  const [data, setData] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const reportPath = view === 'month'
    ? `/user-report?month=${encodeURIComponent(month)}`
    : `/user-report${day ? `?day=${encodeURIComponent(day)}` : ''}`

  const load = () => {
    setLoading(true)
    api<Report>(reportPath)
      .then((res) => {
        setData(res)
        setError('')
      })
      .catch((e: Error) => {
        setError(e.message)
        setData(null)
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportPath])

  const tz = data?.timeZone || 'Asia/Kolkata'
  const time = (value: string | null) => {
    const date = asDate(value)
    return date && !Number.isNaN(date.getTime())
      ? date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: tz })
      : '—'
  }
  const when = (value: string | null) => {
    const date = asDate(value)
    return date && !Number.isNaN(date.getTime())
      ? date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz })
      : 'Never in this report'
  }
  const dayLabel = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })
  const weekday = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })
  const dayNum = (key: string) => String(Number(key.slice(8, 10)))

  const needle = query.trim().toLowerCase()
  const people = useMemo(() => {
    if (!data) return []
    return data.people
      .filter((person) =>
        filter === 'IN' ? person.loggedIn : filter === 'OUT' ? !person.loggedIn : filter === 'OPEN' ? person.counts.open > 0 : filter === 'LATE' ? person.counts.overdue > 0 : true,
      )
      .filter((person) => !needle || [person.name, person.email, person.designation, person.role].join(' ').toLowerCase().includes(needle))
      .sort((a, b) => b.counts.overdue - a.counts.overdue || b.counts.open - a.counts.open || Number(b.loggedIn) - Number(a.loggedIn) || a.name.localeCompare(b.name))
  }, [data, filter, needle])

  const count = (key: (typeof FILTERS)[number][0]) =>
    (data?.people || []).filter((person) =>
      key === 'IN' ? person.loggedIn : key === 'OUT' ? !person.loggedIn : key === 'OPEN' ? person.counts.open > 0 : key === 'LATE' ? person.counts.overdue > 0 : true,
    ).length

  const download = () => {
    if (!data) return
    const header = ['#', 'Name', 'Role', 'Designation', 'Email', data.month ? `Used the app in ${data.month}` : `Used the app on ${data.day}`, 'First seen', 'Last seen', 'Sign-ins', 'Requests', 'Last seen ever', 'Open issues', 'Older open', data.month ? 'Assigned that month' : 'Assigned that day', data.month ? 'Done that month' : 'Done that day', 'Completed (all time)', 'Assigned (all time)', ...(data.month ? (data.people[0]?.weeks ?? []).map((item) => spanLabel(item.start, item.end)) : data.week.map((key) => dayLabel(key)))]
    const userRows = data.people.map((person, index) => [
      index + 1,
      person.name,
      person.role,
      person.designation,
      person.email,
      person.loggedIn ? 'Yes' : 'No',
      person.loggedIn ? time(person.firstSeenAt) : '',
      person.loggedIn ? time(person.lastSeenAt) : '',
      person.signIns,
      person.requests,
      person.lastSeenEver ? when(person.lastSeenEver) : 'Not seen',
      person.counts.open,
      person.counts.overdue,
      person.counts.assignedOnDay,
      person.counts.doneOnDay,
      person.counts.completedTotal,
      person.counts.assignedTotal,
      ...(data.month ? person.weeks.map((item) => item.signIns) : person.week.map((item) => (item.active ? 'Used' : '—'))),
    ])
    const taskRows = data.people.flatMap((person) =>
      person.tasks.map((task) => [person.name, person.role, task.recordId, task.project, task.client, task.status, task.dueAt ? when(task.dueAt) : '—', task.overdue ? 'Still open from before' : '']),
    )
    const t = data.totals
    downloadXlsx(`user-usage-report-${data.day}.xlsx`, [
      {
        name: 'Summary',
        rows: [
          [`User usage report · ${dayLabel(data.day)}`],
          [`Time zone ${tz} · usage recorded since ${data.trackingSince ? dayLabel(data.trackingSince) : 'today'}`],
          [],
          ['Count', 'People'],
          ['Active users', t.users],
          ['Used the app', t.loggedIn],
          ['Did not use the app', t.notLoggedIn],
          ['People with open issues', count('OPEN')],
          ['People with older open issues', count('LATE')],
          [],
          ['Battery issues', 'Count'],
          ['Open issues (all people)', t.openTasks],
          ['Older open', t.overdue],
          ['Assigned that day', t.dueOnDay],
          ['Closed that day', t.doneOnDay],
        ],
        styles: ['t', '', '', 'h', '', '', '', '', '', '', 'h'],
      },
      { name: 'Users', rows: [header, ...userRows], styles: ['h'], freezeHeader: true },
      { name: 'Not used the app', rows: [header, ...userRows.filter((row) => row[5] === 'No')], styles: ['h'], freezeHeader: true },
      { name: 'Open issues', rows: [['Person', 'Role', 'Issue', 'Name', 'Phone', 'Status', 'Assigned', 'Note'], ...taskRows], styles: ['h'], freezeHeader: true },
    ])
  }

  if (loading && !data) {
    return (
      <AppLayout title="User usage report">
        <div className="ur-page" aria-busy="true">
          <div className="ur-skel ur-skel-panel" />
          <div className="ur-kpis">
            {Array.from({ length: 6 }, (_, index) => <div key={index} className="ur-skel ur-skel-kpi" />)}
          </div>
          <div className="ur-skel ur-skel-panel" />
          <div className="ur-grid">
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="ur-skel ur-skel-card" />)}
          </div>
        </div>
      </AppLayout>
    )
  }
  if (!data) {
    return (
      <AppLayout title="User usage report">
        <div className="callout callout-danger"><p>{error || 'Could not load the user usage report.'}</p></div>
        <button type="button" className="btn btn-default" onClick={load}>Try again</button>
      </AppLayout>
    )
  }

  const isToday = data.day === data.today
  const usedShare = data.totals.users ? Math.round((data.totals.loggedIn / data.totals.users) * 100) : 0
  const monthLabel = data.month ? (monthChoices(data.today).find((item) => item.key === data.month)?.label ?? data.month) : ''
  const cards = [
    { key: 'ALL', icon: 'fas fa-users', tone: 'teal', value: data.totals.users, label: 'Active users', sub: `${count('OPEN')} have open issues`, meter: null as number | null },
    { key: 'IN', icon: 'fas fa-check', tone: 'green', value: data.month ? data.totals.signIns : data.totals.loggedIn, label: data.month ? 'Sign-ins this month' : isToday ? 'Used the app today' : 'Used the app that day', sub: data.month ? `${data.totals.loggedIn} people signed in` : `${usedShare}% of users`, meter: data.month ? (data.totals.users ? Math.round((data.totals.loggedIn / data.totals.users) * 100) : 0) : usedShare },
    { key: 'OUT', icon: 'fas fa-moon', tone: 'slate', value: data.totals.notLoggedIn, label: data.month ? 'Did not sign in' : isToday ? 'Not used today' : 'Did not use the app', sub: 'No sign-in or activity', meter: data.totals.users ? Math.round((data.totals.notLoggedIn / data.totals.users) * 100) : 0 },
    { key: 'OPEN', icon: 'fas fa-battery-half', tone: 'amber', value: data.totals.openTasks, label: 'Open issues', sub: `${data.totals.dueOnDay} assigned ${data.month ? 'this month' : isToday ? 'today' : 'that day'}`, meter: null },
    { key: 'LATE', icon: 'fas fa-clock', tone: 'rose', value: data.totals.overdue, label: 'Older open issues', sub: `${count('LATE')} people still open`, meter: null },
    { key: 'DONE', icon: 'fas fa-flag-checkered', tone: 'green', value: data.totals.doneOnDay, label: data.month ? 'Closed this month' : isToday ? 'Closed today' : 'Closed that day', sub: 'Battery issues closed', meter: null },
  ] as const

  const statusLabel = (person: Person) => person.loggedIn ? (data.month ? 'Signed in' : 'Used the app') : data.month ? 'No sign-in' : 'Not used'
  const activityLabel = (person: Person) => {
    if (data.month) return `${person.signIns} sign-in${person.signIns === 1 ? '' : 's'} this month`
    if (!person.loggedIn) return person.lastSeenEver ? `Last seen ${when(person.lastSeenEver)}` : 'Not seen since recording began'
    const method = person.signIns ? ` · ${person.signIns} sign-in${person.signIns === 1 ? '' : 's'}${person.method ? ` (${person.method === 'SAML' ? 'Refex One' : 'password'})` : ''}` : ' · already signed in'
    return `${time(person.firstSeenAt)} – ${time(person.lastSeenAt)}${method}`
  }

  return (
    <AppLayout title="User usage report" subtitle={data.month ? `Sign-ins in ${monthLabel}` : `Who used the app on ${dayLabel(data.day)}`}>
      <div className={`ur-page${loading ? ' is-refreshing' : ''}`}>
        <section className="ur-panel ur-toolbar">
          <div className="ur-toolbar-copy">
            <p className="ur-kicker">{data.month ? monthLabel : dayLabel(data.day)}</p>
            <p className="ur-lead">
              {data.month
                ? `Sign-ins this month, with each week listed on the person. Usage is recorded from ${data.trackingSince ? dayLabel(data.trackingSince) : 'today'}.`
                : `Who used Asset Management on the day, and each person's assigned battery issues. A sign-in lasts a week, so "used the app" means they opened it that day. Usage is recorded from ${data.trackingSince ? dayLabel(data.trackingSince) : 'today'}.`}
            </p>
            <div className="ur-usage" aria-label="Share of users who used the app">
              <div className="ur-usage-copy">
                <b>{data.totals.loggedIn}</b>
                <span>of {data.totals.users} used the app {data.month ? 'this month' : isToday ? 'today' : 'that day'}</span>
              </div>
              <div className="ur-usage-track"><span style={{ width: `${usedShare}%` }} /></div>
              <em>{usedShare}%</em>
            </div>
          </div>
          <div className="ur-tools">
            <div className="ur-seg" role="tablist" aria-label="Report period">
              <button type="button" role="tab" aria-selected={view === 'day'} className={view === 'day' ? 'is-on' : ''} onClick={() => setView('day')}>Day</button>
              <button type="button" role="tab" aria-selected={view === 'month'} className={view === 'month' ? 'is-on' : ''} onClick={() => setView('month')}>Month</button>
            </div>
            {view === 'day' ? (
              <label className="ur-day">
                <span>Day</span>
                <input type="date" value={day || data.day} max={data.today} onChange={(event) => setDay(event.target.value)} />
              </label>
            ) : (
              <div className="ur-months" role="tablist" aria-label="Month">
                {monthChoices(data.today).map((item) => (
                  <button key={item.key} type="button" role="tab" aria-selected={data.month === item.key} className={data.month === item.key ? 'is-on' : ''} onClick={() => setMonth(item.key)}>
                    {item.label}
                  </button>
                ))}
              </div>
            )}
            {view === 'day' && !isToday ? (
              <button type="button" className="btn btn-default btn-sm" onClick={() => setDay('')}>Today</button>
            ) : null}
            <button type="button" className="btn btn-theme btn-sm ur-download" onClick={download} title="Excel: summary, every user, people who did not use the app, and open battery issues">
              <i className="fas fa-download" /> Download Excel
            </button>
          </div>
        </section>

        <div className="ur-kpis">
          {cards.map((card) => {
            const active = card.key !== 'DONE' && filter === card.key
            return (
              <button
                key={card.key}
                type="button"
                className={`ur-kpi tone-${card.tone}${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => card.key !== 'DONE' && setFilter(card.key)}
              >
                <span className="ur-kpi-glow" aria-hidden />
                <span className="ur-kpi-head">
                  <span className="ur-kpi-icon" aria-hidden><i className={card.icon} /></span>
                  <span>
                    <span className="ur-kpi-label">{card.label}</span>
                    <small>{card.sub}</small>
                  </span>
                </span>
                <b>{card.value}</b>
                {card.meter != null ? <span className="ur-kpi-meter"><span style={{ width: `${card.meter}%` }} /></span> : <span className="ur-kpi-rule" />}
              </button>
            )
          })}
        </div>

        <section className="ur-panel ur-people">
          <div className="ur-people-head">
            <div>
              <p className="ur-kicker">People</p>
              <h2>{people.length} {people.length === 1 ? 'person' : 'people'}</h2>
            </div>
            <div className="ur-seg" role="tablist" aria-label="People layout">
              <button type="button" role="tab" aria-selected={layout === 'cards'} className={layout === 'cards' ? 'is-on' : ''} onClick={() => setLayout('cards')}>
                <i className="fas fa-th-large" /> Cards
              </button>
              <button type="button" role="tab" aria-selected={layout === 'table'} className={layout === 'table' ? 'is-on' : ''} onClick={() => setLayout('table')}>
                <i className="fas fa-table" /> Table
              </button>
            </div>
          </div>

          <div className="ur-bar">
            <div className="ur-filters" role="tablist" aria-label="People">
              {FILTERS.map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? 'is-on' : ''} onClick={() => setFilter(key)}>
                  {label}
                  <span>{count(key)}</span>
                </button>
              ))}
            </div>
            <label className="ur-search">
              <i className="fas fa-search" aria-hidden />
              <input type="search" placeholder="Search name, email or role…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search people" />
            </label>
          </div>

          {people.length === 0 ? (
            <div className="ur-empty">
              <i className="fas fa-user-slash" aria-hidden />
              <p>Nobody matches this filter.</p>
            </div>
          ) : layout === 'table' ? (
            <div className="ur-table-wrap">
              <table className="ur-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Status</th>
                    <th>Activity</th>
                    <th>{data.month ? 'Weeks' : 'Last 7 days'}</th>
                    <th>Open</th>
                    <th>Older</th>
                    <th>Assigned</th>
                    <th>Closed</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((person) => (
                    <tr key={person.id} className={person.loggedIn ? 'is-on' : ''}>
                      <td>
                        <div className="ur-table-person">
                          <span className={`ur-avatar${person.loggedIn ? ' on' : ''}`} aria-hidden>{initialsOf(person.name)}</span>
                          <span>
                            <b>{person.name}</b>
                            <small>{metaOf(person)}</small>
                            <small className="ur-mail">{person.email}</small>
                          </span>
                        </div>
                      </td>
                      <td><span className={`ur-state ${person.loggedIn ? 'on' : 'off'}`}>{statusLabel(person)}</span></td>
                      <td className="ur-table-activity">{activityLabel(person)}</td>
                      <td>
                        {data.month ? (
                          <span className="ur-week-mini">
                            {person.weeks.map((item) => (
                              <i key={item.start} className={item.signIns ? 'on' : ''} title={`${spanLabel(item.start, item.end)}: ${item.signIns} sign-ins`}>{item.signIns || '·'}</i>
                            ))}
                          </span>
                        ) : (
                          <span className="ur-week-mini">
                            {person.week.map((item) => (
                              <i key={item.day} className={item.active ? 'on' : ''} title={`${dayLabel(item.day)}: ${item.active ? 'used the app' : 'not used'}`}>{dayNum(item.day)}</i>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className={person.counts.open ? 'is-warm' : ''}>{person.counts.open}</td>
                      <td className={person.counts.overdue ? 'is-hot' : ''}>{person.counts.overdue}</td>
                      <td>{person.counts.dueOnDay}</td>
                      <td className={person.counts.doneOnDay ? 'is-good' : ''}>{person.counts.doneOnDay}</td>
                      <td>{person.lastSeenEver ? when(person.lastSeenEver) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="ur-grid">
              {people.map((person) => {
                const tone = person.counts.overdue ? 'red' : person.loggedIn ? 'green' : 'gray'
                const expanded = open === person.id
                return (
                  <li key={person.id} className={`ur-card tone-${tone}${expanded ? ' is-open' : ''}`}>
                    <div className="ur-top">
                      <span className={`ur-avatar${person.loggedIn ? ' on' : ''}`} aria-hidden>{initialsOf(person.name)}</span>
                      <span className="ur-who">
                        <b>{person.name}</b>
                        {metaOf(person) ? <small>{metaOf(person)}</small> : null}
                        <small className="ur-mail">{person.email}</small>
                      </span>
                      <span className={`ur-state ${person.loggedIn ? 'on' : 'off'}`}>{statusLabel(person)}</span>
                    </div>
                    <p className="ur-seen">{activityLabel(person)}</p>
                    {data.month ? (
                      <div className="ur-cal" aria-label="Days of the month">
                        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((name) => (
                          <span key={name} className="ur-cal-h">{name}</span>
                        ))}
                        {monthGrid(data.month, data.today, person.calendar).map((cell, cellIndex) =>
                          cell ? (
                            <span key={cell.day} className={`ur-cal-d${cell.future ? ' later' : cell.logged ? ' yes' : ' no'}`} title={cell.future ? `${cell.day}: not yet` : `${cell.day}: ${cell.logged ? 'logged in' : 'not logged in'}`}>
                              <b>{cell.day}</b>
                            </span>
                          ) : (
                            <span key={`blank-${cellIndex}`} className="ur-cal-d blank" />
                          ),
                        )}
                      </div>
                    ) : (
                      <span className="ur-week" aria-label="Last 7 days">
                        {person.week.map((item) => (
                          <i key={item.day} className={item.active ? 'on' : ''} title={`${dayLabel(item.day)}: ${item.active ? 'used the app' : 'not used'}`}>
                            <em>{weekday(item.day)}</em>
                            <b>{dayNum(item.day)}</b>
                          </i>
                        ))}
                      </span>
                    )}
                    <div className="ur-stats">
                      <span className={person.counts.open ? 'warm' : ''}><b>{person.counts.open}</b><small>Open</small></span>
                      <span className={person.counts.overdue ? 'hot' : ''}><b>{person.counts.overdue}</b><small>Older</small></span>
                      <span><b>{person.counts.dueOnDay}</b><small>Assigned</small></span>
                      <span className={person.counts.doneOnDay ? 'good' : ''}><b>{person.counts.doneOnDay}</b><small>Closed</small></span>
                    </div>
                    <div className="ur-foot">
                      <span className="ur-total">{person.counts.assignedTotal} assigned in all · {person.counts.completedTotal} closed</span>
                      {person.tasks.length ? (
                        <button type="button" className="btn btn-theme btn-sm ur-toggle" onClick={() => setOpen(expanded ? '' : person.id)} aria-expanded={expanded}>
                          {expanded ? 'Hide issues' : `Show ${person.tasks.length} open issue${person.tasks.length === 1 ? '' : 's'}`}
                        </button>
                      ) : (
                        <span className="ur-none">No open battery issues</span>
                      )}
                    </div>
                    {expanded ? (
                      <ul className="ur-tasks">
                        {person.tasks.map((task) => (
                          <li key={task.id} className={task.overdue ? 'late' : ''}>
                            <Link to={task.href}><b>{task.recordId}</b> · {task.project}</Link>
                            <small>{task.client || task.status}</small>
                            <small>{task.dueAt ? `Assigned ${when(task.dueAt)}` : task.status}</small>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </AppLayout>
  )
}
