import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import AppLayout from '../layout/AppLayout'
import { api } from '../api/client'
import { useAuth } from '../api/AuthContext'
import { downloadXlsx } from '../utils/xlsx'

type CaptureStatus = 'done' | 'partial' | 'none'
type AssetRow = {
  id: number
  assetTag: string
  name: string
  serial: string
  company: string
  location: string
  assignedTo: string
  manufacturer: string
  sides: number
  serialPhotos: number
  licensePhotos: number
  videos: number
  licenseRequired: boolean
  status: CaptureStatus
  missing: string[]
  lastCapturedAt: string | null
  href: string
}
type Report = {
  domain: string
  generatedAt: string
  totals: { assets: number; done: number; notDone: number; partial: number; none: number; donePct: number }
  assets: AssetRow[]
}
type Schedule = {
  enabled: boolean
  frequency: 'daily' | 'weekly'
  weekday: number
  sendTime: string
  domain: 'it' | 'admin' | 'all'
  recipientUserIds: number[]
  extraEmails: string
  lastSentAt: string | null
  smtpConfigured: boolean
  appUsers: Array<{ id: number; name: string; email: string | null }>
}

const FILTERS = [
  ['ALL', 'All assets'],
  ['DONE', 'Capture done'],
  ['OPEN', 'Not done'],
  ['PARTIAL', 'Incomplete'],
  ['NONE', 'Not started'],
] as const

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function statusLabel(status: CaptureStatus) {
  return status === 'done' ? 'Capture done' : status === 'partial' ? 'Incomplete' : 'Not started'
}

export default function AssetCaptureReport() {
  const { activeDomain } = useAuth()
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('ALL')
  const [layout, setLayout] = useState<'cards' | 'table'>('cards')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<Report | null>(null)
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [userQuery, setUserQuery] = useState('')
  const [page, setPage] = useState(1)

  const load = () => {
    setLoading(true)
    Promise.all([
      api<Report>(`/capture-report?domain=${encodeURIComponent(activeDomain)}`),
      api<Schedule>('/capture-report/schedule'),
    ])
      .then(([report, nextSchedule]) => {
        setData(report)
        setSchedule(nextSchedule)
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
  }, [activeDomain])

  const needle = query.trim().toLowerCase()
  const pageSize = layout === 'table' ? 40 : 24
  const assets = useMemo(() => {
    if (!data) return []
    return data.assets
      .filter((row) =>
        filter === 'DONE' ? row.status === 'done'
          : filter === 'OPEN' ? row.status !== 'done'
            : filter === 'PARTIAL' ? row.status === 'partial'
              : filter === 'NONE' ? row.status === 'none'
                : true,
      )
      .filter((row) => !needle || [row.assetTag, row.name, row.serial, row.company, row.location, row.assignedTo, row.manufacturer].join(' ').toLowerCase().includes(needle))
  }, [data, filter, needle])
  const pageCount = Math.max(1, Math.ceil(assets.length / pageSize))
  const safePage = Math.min(page, pageCount)
  const visible = assets.slice((safePage - 1) * pageSize, safePage * pageSize)

  useEffect(() => { setPage(1) }, [filter, query, layout, activeDomain])

  const count = (key: (typeof FILTERS)[number][0]) =>
    (data?.assets || []).filter((row) =>
      key === 'DONE' ? row.status === 'done'
        : key === 'OPEN' ? row.status !== 'done'
          : key === 'PARTIAL' ? row.status === 'partial'
            : key === 'NONE' ? row.status === 'none'
              : true,
    ).length

  const download = () => {
    if (!data) return
    const header = ['Asset tag', 'Name', 'Serial', 'Company', 'Location', 'Assigned to', 'Manufacturer', 'Status', 'Sides', 'Serial photo', 'License photo', 'Video', 'Missing', 'Last capture']
    const rows = data.assets.map((row) => [
      row.assetTag, row.name, row.serial, row.company, row.location, row.assignedTo, row.manufacturer,
      statusLabel(row.status), `${row.sides}/4`, row.serialPhotos ? 'Yes' : 'No',
      row.licenseRequired ? (row.licensePhotos ? 'Yes' : 'No') : 'Not required',
      row.videos ? 'Yes' : 'No', row.missing.join(', '), row.lastCapturedAt || '',
    ])
    downloadXlsx(`asset-capture-report-${activeDomain}.xlsx`, [
      {
        name: 'Summary',
        rows: [
          ['Asset capture report'],
          ['A complete pack is 4 side photos, a serial photo, a 10-second video, and a Windows license photo unless the device is Apple.'],
          [],
          ['Count', 'Assets'],
          ['Assets', data.totals.assets],
          ['Capture done', data.totals.done],
          ['Capture not done', data.totals.notDone],
          ['Incomplete', data.totals.partial],
          ['Not started', data.totals.none],
        ],
        styles: ['t', '', '', 'h'],
      },
      { name: 'Assets', rows: [header, ...rows], styles: ['h'], freezeHeader: true },
      { name: 'Not done', rows: [header, ...rows.filter((row) => row[7] !== 'Capture done')], styles: ['h'], freezeHeader: true },
    ])
  }

  const saveSchedule = () => {
    if (!schedule) return
    setSaving(true)
    setNotice('')
    api<Schedule>('/capture-report/schedule', {
      method: 'PUT',
      json: {
        enabled: schedule.enabled,
        frequency: schedule.frequency,
        weekday: schedule.weekday,
        sendTime: schedule.sendTime,
        domain: schedule.domain,
        recipientUserIds: schedule.recipientUserIds,
        extraEmails: schedule.extraEmails,
      },
    })
      .then((saved) => {
        setSchedule(saved)
        setNotice('Schedule saved. Emails go only to the people and addresses mapped here.')
      })
      .catch((e: Error) => setNotice(e.message))
      .finally(() => setSaving(false))
  }

  const sendNow = () => {
    setSending(true)
    setNotice('')
    api<{ sent?: boolean; skippedReason?: string; emailedTo?: string }>('/capture-report/send', { method: 'POST' })
      .then((result) => {
        setNotice(result.sent ? `Report sent to ${result.emailedTo}` : (result.skippedReason || 'Report was not sent'))
        return api<Schedule>('/capture-report/schedule')
      })
      .then(setSchedule)
      .catch((e: Error) => setNotice(e.message))
      .finally(() => setSending(false))
  }

  if (loading && !data) {
    return (
      <AppLayout title="Asset capture report">
        <div className="cr-page" aria-busy="true">
          <div className="cr-skel cr-skel-panel" />
          <div className="cr-kpis">{Array.from({ length: 5 }, (_, index) => <div key={index} className="cr-skel cr-skel-kpi" />)}</div>
        </div>
      </AppLayout>
    )
  }
  if (!data || !schedule) {
    return (
      <AppLayout title="Asset capture report">
        <div className="callout callout-danger"><p>{error || 'Could not load the asset capture report.'}</p></div>
        <button type="button" className="btn btn-default" onClick={load}>Try again</button>
      </AppLayout>
    )
  }

  const cards = [
    { key: 'ALL', icon: 'fas fa-barcode', tone: 'teal', value: data.totals.assets, label: 'Assets', sub: `${activeDomain === 'admin' ? 'Admin' : 'IT'} assets in this view`, meter: null as number | null },
    { key: 'DONE', icon: 'fas fa-camera', tone: 'green', value: data.totals.done, label: 'Capture done', sub: `${data.totals.donePct}% complete`, meter: data.totals.donePct },
    { key: 'OPEN', icon: 'fas fa-exclamation-circle', tone: 'rose', value: data.totals.notDone, label: 'Capture not done', sub: `${data.totals.partial} incomplete · ${data.totals.none} not started`, meter: data.totals.assets ? Math.round((data.totals.notDone / data.totals.assets) * 100) : 0 },
    { key: 'PARTIAL', icon: 'fas fa-adjust', tone: 'amber', value: data.totals.partial, label: 'Incomplete', sub: 'Some captures, pack not finished', meter: null },
    { key: 'NONE', icon: 'fas fa-camera-slash', tone: 'slate', value: data.totals.none, label: 'Not started', sub: 'No current captures', meter: null },
  ] as const

  const mappedUsers = schedule.appUsers.filter((user) => {
    const q = userQuery.trim().toLowerCase()
    return !q || `${user.name} ${user.email || ''}`.toLowerCase().includes(q)
  })

  return (
    <AppLayout title="Asset capture report" subtitle={`${data.totals.done} done · ${data.totals.notDone} not done`}>
      <div className={`cr-page${loading ? ' is-refreshing' : ''}`}>
        <section className="cr-panel cr-toolbar">
          <div>
            <p className="cr-kicker">{activeDomain === 'admin' ? 'Admin assets' : 'IT assets'}</p>
            <p className="cr-lead">
              How many assets have a complete field capture, and which ones still need photos or video.
              A pack is done when it has 4 side photos, a serial photo, a 10-second video, and a Windows license photo unless the device is Apple.
            </p>
            <div className="cr-usage">
              <div className="cr-usage-copy">
                <b>{data.totals.done}</b>
                <span>of {data.totals.assets} assets captured</span>
              </div>
              <div className="cr-usage-track"><span style={{ width: `${data.totals.donePct}%` }} /></div>
              <em>{data.totals.donePct}%</em>
            </div>
          </div>
          <div className="cr-tools">
            <button type="button" className="btn btn-theme btn-sm" onClick={download}>
              <i className="fas fa-download" /> Download Excel
            </button>
          </div>
        </section>

        <div className="cr-kpis">
          {cards.map((card) => {
            const active = filter === card.key
            return (
              <button key={card.key} type="button" className={`cr-kpi tone-${card.tone}${active ? ' is-active' : ''}`} aria-pressed={active} onClick={() => setFilter(card.key)}>
                <span className="cr-kpi-glow" aria-hidden />
                <span className="cr-kpi-head">
                  <span className="cr-kpi-icon" aria-hidden><i className={card.icon} /></span>
                  <span>
                    <span className="cr-kpi-label">{card.label}</span>
                    <small>{card.sub}</small>
                  </span>
                </span>
                <b>{card.value}</b>
                {card.meter != null ? <span className="cr-kpi-meter"><span style={{ width: `${card.meter}%` }} /></span> : <span className="cr-kpi-rule" />}
              </button>
            )
          })}
        </div>

        <section className="cr-panel cr-people">
          <div className="cr-people-head">
            <div>
              <p className="cr-kicker">Assets</p>
              <h2>{assets.length} {assets.length === 1 ? 'asset' : 'assets'}</h2>
            </div>
            <div className="cr-seg" role="tablist" aria-label="Asset layout">
              <button type="button" role="tab" aria-selected={layout === 'cards'} className={layout === 'cards' ? 'is-on' : ''} onClick={() => setLayout('cards')}><i className="fas fa-th-large" /> Cards</button>
              <button type="button" role="tab" aria-selected={layout === 'table'} className={layout === 'table' ? 'is-on' : ''} onClick={() => setLayout('table')}><i className="fas fa-table" /> Table</button>
            </div>
          </div>
          <div className="cr-bar">
            <div className="cr-filters" role="tablist" aria-label="Capture status">
              {FILTERS.map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? 'is-on' : ''} onClick={() => setFilter(key)}>
                  {label}<span>{count(key)}</span>
                </button>
              ))}
            </div>
            <label className="cr-search">
              <i className="fas fa-search" aria-hidden />
              <input type="search" placeholder="Search tag, serial, location or person…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search assets" />
            </label>
          </div>

          {assets.length === 0 ? (
            <div className="cr-empty"><i className="fas fa-inbox" /><p>No assets match this filter.</p></div>
          ) : layout === 'table' ? (
            <div className="cr-table-wrap">
              <table className="cr-table">
                <thead>
                  <tr>
                    <th>Asset</th><th>Status</th><th>Location</th><th>Assigned to</th><th>Sides</th><th>Serial</th><th>License</th><th>Video</th><th>Missing</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link to={row.href}><b>{row.assetTag}</b></Link>
                        <div className="cr-muted">{row.name || row.serial || '—'}</div>
                      </td>
                      <td><span className={`cr-state ${row.status}`}>{statusLabel(row.status)}</span></td>
                      <td>{row.location || '—'}</td>
                      <td>{row.assignedTo || '—'}</td>
                      <td>{row.sides}/4</td>
                      <td>{row.serialPhotos ? 'Yes' : 'No'}</td>
                      <td>{row.licenseRequired ? (row.licensePhotos ? 'Yes' : 'No') : 'Apple'}</td>
                      <td>{row.videos ? 'Yes' : 'No'}</td>
                      <td>{row.missing.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="cr-grid">
              {visible.map((row) => (
                <li key={row.id} className={`cr-card tone-${row.status === 'done' ? 'green' : row.status === 'partial' ? 'amber' : 'gray'}`}>
                  <div className="cr-top">
                    <span className={`cr-mark ${row.status}`} aria-hidden><i className={row.status === 'done' ? 'fas fa-check' : 'fas fa-camera'} /></span>
                    <span className="cr-who">
                      <b>{row.assetTag}</b>
                      <small>{[row.name, row.manufacturer].filter(Boolean).join(' · ') || row.serial || 'Asset'}</small>
                      <small>{[row.location, row.assignedTo].filter(Boolean).join(' · ') || 'No location or assignee'}</small>
                    </span>
                    <span className={`cr-state ${row.status}`}>{statusLabel(row.status)}</span>
                  </div>
                  <div className="cr-checks">
                    <span className={row.sides >= 4 ? 'ok' : 'miss'}>Sides <b>{row.sides}/4</b></span>
                    <span className={row.serialPhotos ? 'ok' : 'miss'}>Serial <b>{row.serialPhotos ? 'Yes' : 'No'}</b></span>
                    <span className={!row.licenseRequired || row.licensePhotos ? 'ok' : 'miss'}>License <b>{row.licenseRequired ? (row.licensePhotos ? 'Yes' : 'No') : 'Apple'}</b></span>
                    <span className={row.videos ? 'ok' : 'miss'}>Video <b>{row.videos ? 'Yes' : 'No'}</b></span>
                  </div>
                  <div className="cr-foot">
                    <span className="cr-muted">{row.missing.length ? row.missing.join(' · ') : 'Complete capture pack'}</span>
                    <Link to={row.href}>Open captures</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {assets.length > pageSize ? (
            <div className="cr-pager">
              <button type="button" className="btn btn-default btn-sm" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</button>
              <span>{safePage} of {pageCount}</span>
              <button type="button" className="btn btn-default btn-sm" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Next</button>
            </div>
          ) : null}
        </section>

        <section className="cr-panel cr-schedule">
          <p className="cr-kicker">Schedule</p>
          <h2>Email this report</h2>
          <p className="cr-lead">Map the people who should receive the capture report, then choose when it is sent. Only mapped recipients get the email.</p>
          <label className="cr-switch">
            <input type="checkbox" checked={schedule.enabled} onChange={(event) => setSchedule({ ...schedule, enabled: event.target.checked })} />
            Send this report on a schedule
          </label>
          <div className="cr-schedule-grid">
            <label className="cr-field">Frequency
              <select value={schedule.frequency} onChange={(event) => setSchedule({ ...schedule, frequency: event.target.value === 'daily' ? 'daily' : 'weekly' })}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <label className="cr-field">Weekday
              <select value={schedule.weekday} disabled={schedule.frequency !== 'weekly'} onChange={(event) => setSchedule({ ...schedule, weekday: Number(event.target.value) })}>
                {WEEKDAYS.map((name, index) => <option key={name} value={index}>{name}</option>)}
              </select>
            </label>
            <label className="cr-field">Time (IST)
              <input type="time" value={schedule.sendTime} onChange={(event) => setSchedule({ ...schedule, sendTime: event.target.value })} />
            </label>
            <label className="cr-field">Assets in the email
              <select value={schedule.domain} onChange={(event) => setSchedule({ ...schedule, domain: event.target.value === 'admin' || event.target.value === 'all' ? event.target.value : 'it' })}>
                <option value="it">IT assets</option>
                <option value="admin">Admin assets</option>
                <option value="all">IT and Admin</option>
              </select>
            </label>
          </div>
          <label className="cr-field">Map recipients
            <input type="search" placeholder="Search app users…" value={userQuery} onChange={(event) => setUserQuery(event.target.value)} />
          </label>
          <div className="cr-users">
            {mappedUsers.map((user) => {
              const checked = schedule.recipientUserIds.includes(user.id)
              return (
                <label key={user.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) => setSchedule({
                      ...schedule,
                      recipientUserIds: event.target.checked
                        ? [...schedule.recipientUserIds, user.id]
                        : schedule.recipientUserIds.filter((id) => id !== user.id),
                    })}
                  />
                  <span>{user.name}{user.email ? <small> — {user.email}</small> : <small> — no email</small>}</span>
                </label>
              )
            })}
            {mappedUsers.length === 0 ? <p className="cr-muted">No matching app users.</p> : null}
          </div>
          <p className="cr-note">{schedule.recipientUserIds.length === 1 ? '1 person mapped.' : `${schedule.recipientUserIds.length} people mapped.`}</p>
          <label className="cr-field">Also send to these emails
            <textarea value={schedule.extraEmails} onChange={(event) => setSchedule({ ...schedule, extraEmails: event.target.value })} placeholder="name@company.com, another@company.com" />
          </label>
          <div className="cr-actions">
            <button type="button" className="btn btn-theme" disabled={saving} onClick={saveSchedule}>{saving ? 'Saving…' : 'Save schedule'}</button>
            <button type="button" className="btn btn-default" disabled={sending || !schedule.smtpConfigured} onClick={sendNow}>{sending ? 'Sending…' : 'Send now'}</button>
          </div>
          <p className="cr-note">
            {schedule.smtpConfigured ? 'SMTP is ready.' : 'SMTP is not configured, so scheduled mail cannot leave yet.'}
            {schedule.lastSentAt ? ` Last sent ${schedule.lastSentAt}.` : ' Not sent yet.'}
          </p>
          {notice ? <p className={notice.toLowerCase().includes('sent') || notice.toLowerCase().includes('saved') ? 'cr-ok' : 'cr-bad'}>{notice}</p> : null}
        </section>
      </div>
    </AppLayout>
  )
}
