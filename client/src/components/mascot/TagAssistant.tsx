import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/AuthContext'
import { ApiError, api, consultantsApi, dashboardApi, hardwareApi, internsApi, mastersApi, usersApi } from '../../api/client'
import { employeesApi } from '../../api/employees'
import { formatAppDateTime } from '../../lib/datetime'
import { formatINR } from '../../utils/money'
import type { TagPose } from './TagGuide'
import { TagChart, chartPng, downloadChart, insightSlices, statusSlices, type TagInsight } from './TagChart'

type ReportKind =
  | 'summary'
  | 'stock'
  | 'assigned'
  | 'depreciation'
  | 'maintenance'
  | 'unaccepted'
  | 'licenses'
  | 'accessories'
  | 'activity'
  | 'search'

type Person = { kind: 'user' | 'employee' | 'consultant' | 'intern'; id: number; name: string; detail: string }

type HolderKind = 'user' | 'employee' | 'consultant' | 'intern'

type HolderPick = {
  kind: HolderKind
  id: number
  name: string
  purpose: 'assign' | 'holdings'
  assetId?: number
  assetTag?: string
}

type Notice = { label: string; count: number; href: string }

type AssetCard = {
  id: number
  tag: string
  name: string
  serial: string
  status: string
  model: string
  holder: string
  company: string
  location: string
  cost: string
}

type Hit = { id: number; tag: string; name: string; status: string }

type ReportCard = {
  kind: ReportKind
  query: string
  title: string
  href: string
  columns: [string, string][]
  rows: Record<string, unknown>[]
  total: number
  insight?: TagInsight
}

type Proposal = {
  assetId: number
  tag: string
  summary: string
  action?: 'update' | 'checkout' | 'checkin'
  body: Record<string, string | number>
  applied?: boolean
}

type ChatItem = {
  id: number
  from: 'user' | 'tag'
  text: string
  at?: string
  asset?: AssetCard
  hits?: Hit[]
  report?: ReportCard
  proposal?: Proposal
  createLink?: boolean
  picks?: HolderPick[]
  notices?: Notice[]
}

type ThreadRow = { id: number; title: string; updated_at?: string | null }

const SUGGESTIONS = [
  'In stock assets',
  'Assign an asset',
  'What needs attention',
  'Email me the insights',
  'Generate missing QR',
]

const HREF: Record<ReportKind, string> = {
  summary: '/reports',
  stock: '/hardware?status_type=RTD',
  assigned: '/hardware?status_type=Assigned',
  depreciation: '/reports/depreciation',
  maintenance: '/reports/maintenances',
  unaccepted: '/reports/unaccepted',
  licenses: '/reports/licenses',
  accessories: '/reports/accessories',
  activity: '/reports/activity',
  search: '/hardware',
}

function domainCode() {
  try {
    const v = localStorage.getItem('refex_active_domain')
    return v === 'it' || v === 'admin' ? v : ''
  } catch {
    return ''
  }
}

function named(value: unknown) {
  if (value && typeof value === 'object' && 'name' in value) {
    const name = (value as { name?: string | null }).name
    return name ? String(name) : '—'
  }
  if (value == null || value === '') return '—'
  return String(value)
}

function parseChange(text: string) {
  const status = text.match(/^(?:please\s+)?(?:set|change|update)\s+(?:the\s+)?status\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (status) return { tag: status[1].trim(), field: 'status' as const, value: status[2].trim() }
  const rename = text.match(/^(?:please\s+)?rename\s+(.+?)\s+to\s+(.+)$/i)
  if (rename) return { tag: rename[1].trim(), field: 'name' as const, value: rename[2].trim() }
  const note = text.match(/^(?:please\s+)?(?:add\s+)?note\s+(?:on|for)\s+(.+?)\s*:\s*(.+)$/i)
  if (note) return { tag: note[1].trim(), field: 'notes' as const, value: note[2].trim() }
  const serial = text.match(/^(?:please\s+)?(?:set|change)\s+(?:the\s+)?serial\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (serial) return { tag: serial[1].trim(), field: 'serial' as const, value: serial[2].trim() }
  const location = text.match(/^(?:please\s+)?(?:set|change)\s+(?:the\s+)?location\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (location) return { tag: location[1].trim(), field: 'location' as const, value: location[2].trim() }
  return null
}

function parseAssign(text: string) {
  const match = text.trim().match(/^(?:please\s+)?(?:assign|give|hand)\s+(\S+)(?:\s+to(?:\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.*?))?)?$/i)
  if (!match) return null
  const who = (match[3] || '').replace(/^@/, '').replace(/[?.!]+$/g, '').trim()
  return {
    tag: match[1].trim(),
    role: asRole(match[2]?.toLowerCase()),
    who,
  }
}

function parseUnassign(text: string) {
  const match = text.match(/^(?:please\s+)?(?:unassign|check\s*in|return)\s+(.+?)(?:\s+(?:because|reason)\s+(.+))?$/i)
  if (!match) return null
  return { tag: match[1].replace(/[?.!]+$/g, '').trim(), reason: match[2]?.trim() || '' }
}

function parseHoldings(text: string) {
  const have = text.match(/^(?:please\s+)?what does\s+(?:an?\s+)?(?:(employee|consultant|intern)\s+)?(.+?)\s+have\??$/i)
  const listed = text.match(/^(?:please\s+)?(?:assets|list assets)\s+(?:with|for|of)\s+(?:an?\s+)?(?:(employee|consultant|intern)\s+)?(.+?)\??$/i)
  const match = have || listed
  if (!match) return null
  const who = match[2].replace(/[?.!]+$/g, '').trim()
  if (who.length < 2) return null
  return {
    role: asRole(match[1]?.toLowerCase()),
    who,
  }
}

function parseAttention(text: string) {
  return /^(?:please\s+)?(?:what needs attention|notifications?|alerts?|what(?:'s| is) due|anything due)\??$/i.test(text)
}

function asRole(value: string | undefined): HolderKind | null {
  if (value === 'user' || value === 'employee' || value === 'consultant' || value === 'intern') return value
  return null
}

function roleLabel(kind: HolderKind) {
  if (kind === 'consultant') return 'Consultant'
  if (kind === 'intern') return 'Intern'
  if (kind === 'user') return 'App user'
  return 'Employee'
}

function pause(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function parseQr(text: string) {
  return /\b(?:generate|create|mint)\b[\s\S]{0,24}\bqr\b|\bmissing qr\b/i.test(text)
}

function samePerson(name: string, who: string) {
  const label = name.toLowerCase()
  const needle = who.toLowerCase()
  return label === needle || label.startsWith(`${needle} `) || label.includes(`(${needle})`)
}

function errText(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Tag could not finish that.'
}

function parseAsk(raw: string) {
  const text = raw.trim()
  const send = /\b(send|email|e-mail|mail|forward)\b/i.test(text)
  const includeSelf = /\b(me|myself)\b/i.test(text)
  let kind: ReportKind | null = null
  if (/depreciat/i.test(text)) kind = 'depreciation'
  else if (/\bmaint(enance)?\b|\brepair\b/i.test(text)) kind = 'maintenance'
  else if (/unaccepted|\bacceptance\b/i.test(text)) kind = 'unaccepted'
  else if (/licen[cs]e/i.test(text)) kind = 'licenses'
  else if (/accessor/i.test(text)) kind = 'accessories'
  else if (/\bactivity\b|audit trail/i.test(text)) kind = 'activity'
  else if (/\bunassigned\b|in stock|ready to assign/i.test(text)) kind = 'stock'
  else if (/\bassigned\b|\bdeployed\b|checked out/i.test(text)) kind = 'assigned'
  else if (/\bsummary\b|\boverview\b|how many|\beol\b|\binsights?\b|\binsightful\b|\bdetailed report\b|\bcharts?\b|\bpie\b|\bbars?\b/i.test(text)) kind = 'summary'

  const query = text
    .replace(/@\S+/g, ' ')
    .replace(/\b(please|send|email|e-mail|mail|forward|to|me|myself|my|the|a|an|report|reports|for|of|and|this|that|it|tag|show|find|search|lookup|look|up|who|has|asset|assets)\b/gi, ' ')
    .replace(/[?.!,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const tagLike = /[0-9]/.test(query) || query.includes('-')
  if (tagLike && query.length >= 2) return { send, includeSelf, kind: 'search' as ReportKind, query }
  if (kind) return { send, includeSelf, kind, query: '' }
  if (query.length >= 2) return { send, includeSelf, kind: 'search' as ReportKind, query }
  return { send, includeSelf, kind, query: '' }
}

function showCell(key: string, value: unknown) {
  if (key === 'purchase_cost' || key === 'book_value' || key === 'cost') return formatINR(value)
  if (key === 'action_date' || key === 'created_at' || key === 'start_date') return formatAppDateTime(value) || '—'
  return named(value)
}

async function loadInsight(): Promise<TagInsight | undefined> {
  const domain = domainCode()
  try {
    return await api<TagInsight>(`/reports/assistant/insights${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`)
  } catch {
    return undefined
  }
}

async function loadReport(kind: ReportKind, query: string): Promise<ReportCard> {
  const domain = domainCode()
  const d = domain ? `&domain=${encodeURIComponent(domain)}` : ''
  if (kind === 'summary') {
    const hub = await api<Record<string, number>>(`/reports/hub${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`)
    const rows = [
      { item: 'EOL due', count: hub.eol_due ?? 0 },
      { item: 'Due for unassign', count: hub.checkin_due ?? 0 },
      { item: 'Waiting for acceptance', count: hub.pending_acceptance ?? 0 },
      { item: 'Licenses exhausted', count: hub.licenses_exhausted ?? 0 },
    ]
    return {
      kind, query, title: 'Asset summary', href: HREF.summary, total: rows.length,
      columns: [['item', 'Item'], ['count', 'Count']],
      rows,
      insight: await loadInsight(),
    }
  }
  if (kind === 'stock' || kind === 'assigned') {
    const assignment = kind === 'assigned' ? 'assigned' : 'unassigned'
    const data = await api<{ total: number; rows: Record<string, unknown>[] }>(
      `/reports/custom?assignment_status=${assignment}&limit=8&fields=asset_tag,name,serial,status,assigned_to,location${d}`,
    )
    return {
      kind,
      query,
      title: kind === 'assigned' ? 'Assigned assets' : 'In stock assets',
      href: HREF[kind],
      total: data.total,
      columns: [['asset_tag', 'Tag'], ['asset_name', 'Name'], ['serial', 'Serial'], ['status', 'Status'], ['assigned_to', 'With'], ['location', 'Location']],
      rows: data.rows || [],
      insight: await loadInsight(),
    }
  }
  if (kind === 'search') throw new Error('Search stays on the asset list')
  const path: Record<Exclude<ReportKind, 'summary' | 'stock' | 'assigned' | 'search'>, string> = {
    depreciation: '/reports/depreciation',
    maintenance: '/reports/maintenances',
    unaccepted: '/reports/unaccepted',
    licenses: '/reports/licenses',
    accessories: '/reports/accessories',
    activity: '/reports/activity?limit=8',
  }
  const columns: Record<string, [string, string][]> = {
    depreciation: [['asset_tag', 'Tag'], ['name', 'Name'], ['purchase_cost', 'Cost'], ['book_value', 'Book value']],
    maintenance: [['asset_tag', 'Tag'], ['title', 'Title'], ['start_date', 'Start'], ['supplier_name', 'Supplier']],
    unaccepted: [['asset_tag', 'Tag'], ['asset_name', 'Name'], ['user_name', 'Waiting on']],
    licenses: [['name', 'License'], ['seats', 'Seats'], ['used', 'Used'], ['remaining', 'Left']],
    accessories: [['name', 'Accessory'], ['qty', 'Qty'], ['checked_out', 'Out'], ['remaining', 'Left']],
    activity: [['action_date', 'When'], ['action_type', 'Action'], ['item_name', 'Item'], ['admin', 'By']],
  }
  const data = await api<{ total: number; rows: Record<string, unknown>[] }>(`${path[kind]}${path[kind].includes('?') ? d.replace('&', '&') : `?${d.slice(1)}`}`)
  const rows = (data.rows || []).slice(0, 8)
  return {
    kind,
    query,
    title: {
      depreciation: 'Depreciation report',
      maintenance: 'Maintenance report',
      unaccepted: 'Unaccepted assets',
      licenses: 'License report',
      accessories: 'Accessory report',
      activity: 'Activity report',
    }[kind] || 'Report',
    href: HREF[kind],
    total: data.total ?? rows.length,
    columns: columns[kind],
    rows,
  }
}

function assetCard(row: Record<string, unknown>): AssetCard {
  const cost = row.purchase_cost
  return {
    id: Number(row.id),
    tag: named(row.asset_tag),
    name: named(row.name),
    serial: named(row.serial),
    status: named(row.status),
    model: named(row.model),
    holder: named(row.assigned_to),
    company: named(row.company),
    location: named(row.location),
    cost: cost == null || cost === '' ? '—' : formatINR(cost),
  }
}

export function TagAssistant({
  onClose,
  onMood,
}: {
  onClose: () => void
  onMood: (pose: TagPose) => void
}) {
  const { user, can } = useAuth()
  const navigate = useNavigate()
  const displayName = `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.username || 'there'
  const greeting = `Hi ${displayName}. You're signed in as ${user?.email || user?.username || 'this account'}. I can list in-stock assets, assign one to a person you @, and email you an insight report.`
  const [items, setItems] = useState<ChatItem[]>([{ id: 1, from: 'tag', text: greeting }])
  const [draft, setDraft] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [matches, setMatches] = useState<Person[]>([])
  const [busy, setBusy] = useState(false)
  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [notices, setNotices] = useState<Notice[]>([])
  const seq = useRef(2)
  const last = useRef<{ kind: ReportKind; query: string; title: string; insight?: TagInsight } | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const threadRef = useRef<number | null>(null)
  const greeted = useRef(false)
  const ticket = useRef(0)
  const saveChain = useRef(Promise.resolve())
  const greetingRef = useRef(greeting)
  const focusTag = useRef<string | null>(null)

  const nextId = () => {
    seq.current += 1
    return seq.current
  }

  const loadThread = async (id: number) => {
    const mine = ++ticket.current
    const data = await api<{ messages: { id: number; role: string; body: Partial<ChatItem>; created_at?: string }[] }>(`/reports/assistant/threads/${id}`)
    if (mine !== ticket.current) return
    threadRef.current = id
    greeted.current = true
    setActiveId(id)
    const restored = (data.messages || []).map((row) => ({
      text: '',
      ...(row.body || {}),
      id: row.id,
      from: row.role === 'user' ? 'user' as const : 'tag' as const,
      at: row.created_at || row.body?.at,
    }))
    const latest = [...restored].reverse().find((item) => item.report)
    last.current = latest?.report
      ? { kind: latest.report.kind, query: latest.report.query, title: latest.report.title, insight: latest.report.insight }
      : null
    setItems(restored.length ? restored : [{ id: 1, from: 'tag', text: greeting, at: new Date().toISOString() }])
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    inputRef.current?.focus()
    let cancel = false
    api<{ rows: ThreadRow[] }>('/reports/assistant/threads')
      .then(async (res) => {
        const rows = res.rows || []
        if (cancel) return
        setThreads(rows)
        if (rows[0] && ticket.current === 0) await loadThread(rows[0].id)
      })
      .catch(() => undefined)
    return () => {
      cancel = true
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  useEffect(() => {
    let cancel = false
    const domain = domainCode()
    Promise.all([
      dashboardApi.counts().catch(() => null),
      api<Record<string, number>>(`/reports/hub${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`).catch(() => null),
    ]).then(([dash, hub]) => {
      if (cancel) return
      const items: Notice[] = []
      const eol = Number(dash?.eol_due || hub?.eol_due || 0)
      const checkin = Number(hub?.checkin_due || 0)
      const waiting = Number(hub?.pending_acceptance || 0)
      const licenses = Number(hub?.licenses_exhausted || 0)
      const missing = Number(dash?.missing_serial || 0)
      const duplicates = Number(dash?.duplicate_assets || 0)
      if (eol) items.push({ label: 'End of life due', count: eol, href: '/hardware/eol/due' })
      if (checkin) items.push({ label: 'Due for unassign', count: checkin, href: '/hardware/checkins/due' })
      if (waiting) items.push({ label: 'Waiting for acceptance', count: waiting, href: '/reports/unaccepted' })
      if (licenses) items.push({ label: 'Licenses used up', count: licenses, href: '/reports/licenses' })
      if (domain === 'it' && missing) items.push({ label: 'Missing serial', count: missing, href: '/hardware?serial_missing=1' })
      if (domain === 'it' && duplicates) items.push({ label: 'Duplicate serials', count: duplicates, href: '/hardware/serial-duplicates' })
      setNotices(items)
    }).catch(() => undefined)
    return () => { cancel = true }
  }, [])

  const remember = (item: Omit<ChatItem, 'id'>, title?: string) => {
    const snapshot = { ...item }
    saveChain.current = saveChain.current.then(async () => {
      if (!threadRef.current) {
        const created = await api<ThreadRow>('/reports/assistant/threads', {
          method: 'POST',
          json: { title: (title || snapshot.text || 'Chat').slice(0, 80) },
        })
        threadRef.current = created.id
        setActiveId(created.id)
        setThreads((curr) => [created, ...curr.filter((row) => row.id !== created.id)])
        if (!greeted.current) {
          greeted.current = true
          await api(`/reports/assistant/threads/${created.id}/messages`, {
            method: 'POST',
            json: { role: 'tag', body: { from: 'tag', text: greetingRef.current } },
          })
        }
      }
      await api(`/reports/assistant/threads/${threadRef.current}/messages`, {
        method: 'POST',
        json: { role: snapshot.from, body: snapshot },
      })
      const id = threadRef.current
      const stamped = new Date().toISOString()
      setThreads((curr) => {
        const row = curr.find((item) => item.id === id)
        const next = { id: id || 0, title: row?.title || (title || snapshot.text || 'Chat').slice(0, 80), updated_at: stamped }
        return [next, ...curr.filter((item) => item.id !== id)]
      })
    }).catch(() => undefined)
  }

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [items, busy])

  const mention = draft.match(/(^|\s)@([^\s@]*)$/)
  const frag = mention ? mention[2] : null

  useEffect(() => {
    if (frag == null || frag.length < 1) {
      setMatches([])
      return
    }
    let cancel = false
    const timer = window.setTimeout(() => {
      Promise.all([
        usersApi.list({ search: frag, limit: 6, activated: '1' }).then((r) => (r.rows || []).map((row) => ({
          kind: 'user' as const,
          id: Number(row.id),
          name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.username || 'User'),
          detail: String(row.username || row.email || ''),
        }))),
        employeesApi.list({ search: frag, limit: 6, active: '1' }).then((r) => (r.rows || []).map((row) => ({
          kind: 'employee' as const,
          id: Number(row.id),
          name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.employee_code || 'Employee'),
          detail: String(row.employee_code || row.email || ''),
        }))),
        consultantsApi.selectlist(frag).then((r) => (r.results || []).slice(0, 6).map((row) => ({
          kind: 'consultant' as const,
          id: Number(row.id),
          name: row.text.replace(/\s*\([^)]*\)\s*$/, ''),
          detail: row.text.match(/\(([^)]+)\)/)?.[1] || 'Consultant',
        }))),
        internsApi.selectlist(frag).then((r) => (r.results || []).slice(0, 6).map((row) => ({
          kind: 'intern' as const,
          id: Number(row.id),
          name: row.text.replace(/\s*\([^)]*\)\s*$/, ''),
          detail: row.text.match(/\(([^)]+)\)/)?.[1] || 'Intern',
        }))),
      ]).then(([users, employees, consultants, interns]) => {
        if (cancel) return
        const seen = new Set(people.map((p) => `${p.kind}:${p.id}`))
        setMatches([...users, ...employees, ...consultants, ...interns].filter((p) => p.detail && !seen.has(`${p.kind}:${p.id}`)).slice(0, 8))
      }).catch(() => {
        if (!cancel) setMatches([])
      })
    }, 220)
    return () => {
      cancel = true
      window.clearTimeout(timer)
    }
  }, [frag, people])

  const push = (item: Omit<ChatItem, 'id'>, title?: string) => {
    const stamped = { ...item, at: item.at || new Date().toISOString() }
    setItems((curr) => [...curr, { ...stamped, id: nextId() }])
    remember(stamped, title)
  }

  const showAsset = async (id: number) => {
    onMood('think')
    setBusy(true)
    try {
      const row = await hardwareApi.get(id)
      const card = assetCard(row)
      focusTag.current = card.tag
      onMood('yes')
      push({ from: 'tag', text: 'Here is that asset.', asset: card })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const deliver = async (kind: ReportKind, query: string, send: boolean, includeSelf: boolean, note: string) => {
    onMood('think')
    setBusy(true)
    try {
      if (kind === 'search') {
        const list = await hardwareApi.list({ search: query, limit: 6 })
        const rows = list.rows || []
        if (!rows.length) {
          onMood('oops')
          push({ from: 'tag', text: `Nothing matches “${query}”. Try an asset tag, a serial, or part of the name.` })
          return
        }
        if (rows.length === 1) {
          const full = await hardwareApi.get(String(rows[0].id))
          const card = assetCard(full)
          focusTag.current = card.tag
          onMood('yes')
          push({ from: 'tag', text: 'One asset matches.', asset: card })
        } else {
          onMood('point')
          push({
            from: 'tag',
            text: `${list.total} assets match. Open one for the full record.`,
            hits: rows.map((row) => ({
              id: Number(row.id),
              tag: named(row.asset_tag),
              name: named(row.name),
              status: named(row.status),
            })),
          })
        }
        last.current = { kind: 'search', query, title: `Assets matching ${query}` }
      } else {
        const report = await loadReport(kind, query)
        last.current = { kind, query, title: report.title, insight: report.insight }
        onMood('yes')
        push({
          from: 'tag',
          text: !report.rows.length
            ? `${report.title} has no rows.`
            : kind === 'summary'
              ? `${report.title}. I can email this chart to you.`
              : kind === 'stock'
                ? `${report.title}. Here are the latest rows. Choose Assign on a row, or say “assign TAG to” and pick the person with @.`
                : `${report.title}. Here are the latest rows. Open the full report for the complete list.`,
          report,
        })
      }
      if (send) await emailCurrent(includeSelf, note)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const emailCurrent = async (includeSelf: boolean, note: string) => {
    const job = last.current
    if (!job) {
      push({ from: 'tag', text: 'Ask for a report first. Then I can email it.' })
      return
    }
    const tagged = people
    if (!tagged.length && !includeSelf) {
      push({ from: 'tag', text: 'Say “email me”, or type @ and pick a person. I only write to people in this system.' })
      return
    }
    onMood('think')
    const res = await api<{ payload?: { sent?: string[]; title?: string; missing?: string[] } }>('/reports/assistant/send', {
      method: 'POST',
      json: {
        kind: job.kind,
        query: job.query,
        domain: domainCode(),
        note,
        chart_png: job.insight && (job.kind === 'summary' || /png|chart|picture|image|attachment|insight/i.test(note))
          ? chartPng(job.title, insightSlices(job.insight))
          : undefined,
        include_self: includeSelf || tagged.length === 0,
        to_user_ids: tagged.filter((p) => p.kind === 'user').map((p) => p.id),
        to_employee_ids: tagged.filter((p) => p.kind === 'employee').map((p) => p.id),
      },
    })
    const sent = res.payload?.sent || []
    onMood('cheer')
    push({ from: 'tag', text: sent.length ? `Sent “${res.payload?.title || job.title}” to ${sent.join(', ')}.` : 'Sent.' })
  }

  const proposeChange = async (change: { tag: string; field: 'status' | 'name' | 'notes' | 'serial' | 'location'; value: string }) => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.list({ search: change.tag, limit: 6 })
      const rows = list.rows || []
      const exact = rows.find((row) => String(row.asset_tag || '').toLowerCase() === change.tag.toLowerCase())
      const chosen = exact || (rows.length === 1 ? rows[0] : null)
      if (!chosen) {
        onMood(rows.length ? 'point' : 'oops')
        push(rows.length ? {
          from: 'tag',
          text: 'Which asset should I change?',
          hits: rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${change.tag}.` })
        return
      }
      const full = await hardwareApi.get(String(chosen.id))
      const card = assetCard(full)
      let body: Record<string, string | number> = {}
      let summary = ''
      if (change.field === 'status') {
        const labels = await mastersApi.statuslabels()
        const match = (labels.results || []).find((row) => row.text.toLowerCase() === change.value.toLowerCase())
          || (labels.results || []).find((row) => row.text.toLowerCase().includes(change.value.toLowerCase()))
        if (!match) {
          onMood('oops')
          push({ from: 'tag', text: `No status is named ${change.value}.` })
          return
        }
        body = { status_id: match.id }
        summary = `Change the status of ${card.tag} from ${card.status} to ${match.text}.`
      } else if (change.field === 'name') {
        body = { name: change.value }
        summary = `Rename ${card.tag} from ${card.name} to ${change.value}.`
      } else if (change.field === 'notes') {
        body = { notes: change.value }
        summary = `Set the note on ${card.tag} to “${change.value}”.`
      } else if (change.field === 'serial') {
        body = { serial: change.value }
        summary = `Change the serial of ${card.tag} from ${card.serial} to ${change.value.toUpperCase()}.`
      } else {
        body = { location_text: change.value }
        summary = `Set the place text on ${card.tag} from ${card.location} to ${change.value}.`
      }
      const allow = can('assets.edit')
      onMood('asks')
      push({
        from: 'tag',
        text: allow ? `${summary} Nothing is saved until you choose Apply.` : `${summary} Saving this needs asset edit access.`,
        proposal: allow ? { assetId: card.id, tag: card.tag, summary, body } : undefined,
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const applyProposal = async (proposal: Proposal) => {
    onMood('think')
    setBusy(true)
    try {
      if (proposal.action === 'checkout') await hardwareApi.checkout(proposal.assetId, proposal.body)
      else if (proposal.action === 'checkin') await hardwareApi.checkin(proposal.assetId, proposal.body)
      else await hardwareApi.update(proposal.assetId, proposal.body)
      onMood('yes')
      const verb = proposal.action === 'checkout' ? 'Assigned' : proposal.action === 'checkin' ? 'Unassigned' : 'Updated'
      push({ from: 'tag', text: `${verb} ${proposal.tag}. ${proposal.summary}` })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const openThread = async (id: number) => {
    if (id === threadRef.current) return
    setBusy(true)
    try {
      await loadThread(id)
    } catch (error) {
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const newChat = () => {
    ticket.current += 1
    threadRef.current = null
    greeted.current = false
    last.current = null
    setActiveId(null)
    seq.current += 1
    setItems([{ id: seq.current, from: 'tag', text: greeting, at: new Date().toISOString() }])
  }

  const resolveTag = (raw: string) => {
    if (/^(it|this|that)$/i.test(raw)) return focusTag.current
    return raw
  }

  const locateAsset = async (raw: string) => {
    const tag = resolveTag(raw)
    if (!tag) return { card: null as AssetCard | null, rows: [] as Record<string, unknown>[] }
    const list = await hardwareApi.list({ search: tag, limit: 6 })
    const rows = list.rows || []
    const exact = rows.find((row) => String(row.asset_tag || '').toLowerCase() === tag.toLowerCase())
    const chosen = exact || (rows.length === 1 ? rows[0] : null)
    if (!chosen) return { card: null, rows }
    const full = await hardwareApi.get(String(chosen.id))
    const card = assetCard(full)
    focusTag.current = card.tag
    return { card, rows }
  }

  const searchHolders = async (who: string, role: HolderKind | null) => {
    const jobs: Promise<{ kind: HolderKind; id: number; name: string }[]>[] = []
    const take = (kind: HolderKind, results: { id: number; text: string }[]) =>
      (results || []).slice(0, 8).map((row) => ({ kind, id: Number(row.id), name: row.text }))
    if (!role || role === 'user') {
      jobs.push(usersApi.list({ search: who, limit: 6, activated: '1' }).then((res) => (res.rows || []).map((row) => ({
        kind: 'user' as const,
        id: Number(row.id),
        name: `${`${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.username || 'User')}${row.username ? ` (${row.username})` : ''}`,
      }))).catch(() => []))
    }
    if (!role || role === 'employee') {
      jobs.push(api<{ results: { id: number; text: string }[] }>(`/employees/selectlist?search=${encodeURIComponent(who)}&limit=8`).then((res) => take('employee', res.results || [])).catch(() => []))
    }
    if (!role || role === 'consultant') {
      jobs.push(consultantsApi.selectlist(who).then((res) => take('consultant', res.results || [])).catch(() => []))
    }
    if (!role || role === 'intern') {
      jobs.push(internsApi.selectlist(who).then((res) => take('intern', res.results || [])).catch(() => []))
    }
    const found = (await Promise.all(jobs)).flat()
    const exact = found.filter((row) => samePerson(row.name, who))
    return (exact.length ? exact : found).slice(0, 6)
  }

  const walkAssign = async (card: AssetCard, holder: { kind: HolderKind; id: number; name: string }) => {
    if (card.holder !== '—') {
      onMood('asks')
      push({
        from: 'tag',
        text: `${card.tag} is already with ${card.holder}. Unassign it first. Say “unassign ${card.tag} because returned to stock”.`,
      })
      return
    }
    if (!can('assets.checkout')) {
      onMood('oops')
      push({ from: 'tag', text: `Assigning ${card.tag} to ${holder.name} needs checkout access.` })
      return
    }
    document.body.classList.add('tag-walking')
    try {
      onMood('point')
      push({ from: 'tag', text: `Opening In Stock and searching ${card.tag}.` })
      navigate(`/hardware?status_type=RTD&q=${encodeURIComponent(card.tag)}`)
      await pause(1100)
      push({ from: 'tag', text: `Opening ${card.tag}.` })
      navigate(`/hardware/${card.id}`)
      await pause(1100)
      push({ from: 'tag', text: `Opening Assign and selecting ${holder.name}.` })
      const done = new Promise<{ ok?: boolean; message?: string }>((resolve) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener('tag-assign-result', onResult)
          resolve({ ok: false, message: 'The assign page did not finish.' })
        }, 15000)
        const onResult = (event: Event) => {
          window.clearTimeout(timer)
          window.removeEventListener('tag-assign-result', onResult)
          resolve((event as CustomEvent<{ ok?: boolean; message?: string }>).detail || { ok: false })
        }
        window.addEventListener('tag-assign-result', onResult)
      })
      const qs = new URLSearchParams({
        tag_type: holder.kind,
        tag_id: String(holder.id),
        tag_label: holder.name,
        tag_apply: '1',
      })
      navigate(`/hardware/${card.id}/checkout?${qs}`)
      const result = await done
      if (!result.ok) {
        onMood('oops')
        push({ from: 'tag', text: result.message || 'Assign did not finish.' })
        return
      }
      onMood('yes')
      focusTag.current = card.tag
      push({ from: 'tag', text: `Completed. ${card.tag} is now assigned to ${holder.name}.` })
    } finally {
      document.body.classList.remove('tag-walking')
    }
  }

  const proposeAssign = async (tag: string, role: HolderKind | null, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I assign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: tag.match(/^(it|this|that)$/i) ? 'Open an asset first, or give me the asset tag.' : `I could not find ${tag}.` })
        return
      }
      const holders = await searchHolders(who, role)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active ${role ? roleLabel(role).toLowerCase() : 'person'} matches “${who}”.` })
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: `Which person should get ${located.card.tag}?`,
          picks: holders.map((holder) => ({
            ...holder,
            purpose: 'assign' as const,
            assetId: located.card!.id,
            assetTag: located.card!.tag,
          })),
        })
        return
      }
      await walkAssign(located.card, holders[0])
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const proposeUnassign = async (tag: string, reason: string) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I unassign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${tag}.` })
        return
      }
      if (located.card.holder === '—') {
        onMood('yes')
        push({ from: 'tag', text: `${located.card.tag} is already in stock.` })
        return
      }
      if (!reason) {
        onMood('asks')
        push({ from: 'tag', text: `${located.card.tag} is with ${located.card.holder}. Say “unassign ${located.card.tag} because …” so the reason is saved.` })
        return
      }
      const allow = can('assets.checkout')
      const summary = `Unassign ${located.card.tag} from ${located.card.holder}. Reason: ${reason}.`
      onMood('asks')
      push({
        from: 'tag',
        text: allow ? `${summary} Nothing is saved until you choose Apply.` : `${summary} Unassigning this needs checkout access.`,
        proposal: allow ? { assetId: located.card.id, tag: located.card.tag, summary, action: 'checkin', body: { note: reason } } : undefined,
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const showHoldings = async (holder: { kind: HolderKind; id: number; name: string }) => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.list({ assigned_to: holder.id, assigned_type: holder.kind, limit: 8 })
      const rows = list.rows || []
      onMood(rows.length ? 'yes' : 'asks')
      push(rows.length ? {
        from: 'tag',
        text: `${holder.name} has ${list.total} asset${list.total === 1 ? '' : 's'}.`,
        hits: rows.map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: named(row.name),
          status: named(row.status),
        })),
      } : { from: 'tag', text: `${holder.name} has no assets in this domain.` })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const askHoldings = async (role: HolderKind | null, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const holders = await searchHolders(who, role)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active ${role ? roleLabel(role).toLowerCase() : 'person'} matches “${who}”.` })
        setBusy(false)
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: 'Whose assets should I list?',
          picks: holders.map((holder) => ({ ...holder, purpose: 'holdings' as const })),
        })
        setBusy(false)
        return
      }
      setBusy(false)
      await showHoldings(holders[0])
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
      setBusy(false)
    }
  }

  const chooseHolder = async (pick: HolderPick) => {
    if (pick.purpose === 'holdings') {
      await showHoldings(pick)
      return
    }
    if (!pick.assetId) return
    onMood('think')
    setBusy(true)
    try {
      const full = await hardwareApi.get(pick.assetId)
      await walkAssign(assetCard(full), pick)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runMissingQr = async () => {
    onMood('think')
    setBusy(true)
    document.body.classList.add('tag-walking')
    try {
      push({ from: 'tag', text: 'Opening assets and generating the QR codes that are still missing.' })
      navigate('/hardware')
      await pause(800)
      const res = await hardwareApi.generateMissingQr()
      const generated = Number(res.generated || 0)
      const already = Number(res.already || 0)
      const failed = Number(res.failed || 0)
      onMood(failed && !generated ? 'oops' : 'yes')
      push({
        from: 'tag',
        text: generated
          ? `Completed. Generated a QR and public link for ${generated.toLocaleString('en-IN')} asset${generated === 1 ? '' : 's'}. ${already.toLocaleString('en-IN')} already had one.${failed ? ` ${failed.toLocaleString('en-IN')} failed.` : ''}`
          : `Completed. Every asset in this domain already has a QR. ${already.toLocaleString('en-IN')} ready.`,
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const walkTagged = async (tag: string, person: Person) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I assign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${tag}.` })
        return
      }
      await walkAssign(located.card, person)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const speakNotices = () => {
    if (!notices.length) {
      onMood('yes')
      push({ from: 'tag', text: 'Nothing needs attention right now. End of life, acceptance, licenses, and serial checks are clear.' })
      return
    }
    onMood('point')
    push({
      from: 'tag',
      text: 'These are the items worth opening first. The links stay beside this chat.',
      notices,
    })
  }

  const submit = async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned || busy) return
    const ask = parseAsk(cleaned)
    push({ from: 'user', text: cleaned }, cleaned)
    setDraft('')
    setMatches([])
    if (/\bwho am i\b|\bmy details\b|\bmy account\b/i.test(cleaned)) {
      const roles = (user?.groups || []).filter(Boolean).join(', ')
      onMood('hello')
      push({
        from: 'tag',
        text: `${displayName}. Email ${user?.email || 'is not on this account'}. Username ${user?.username || '—'}.${roles ? ` Roles: ${roles}.` : ''}`,
      })
      return
    }
    if (/^(?:please\s+)?(?:create|add|register)\s+(?:an?\s+)?(?:new\s+)?asset\b/i.test(cleaned)) {
      onMood('point')
      push({
        from: 'tag',
        text: 'I can open the new-asset form. I will not save it. Purchase cost, asset type, manufacturer, model, and status stay on the form for you.',
        createLink: true,
      })
      return
    }
    if (parseAttention(cleaned)) {
      speakNotices()
      return
    }
    if (parseQr(cleaned)) {
      await runMissingQr()
      return
    }
    const assign = parseAssign(cleaned)
    if (assign) {
      const picked = people
      setPeople([])
      if (picked.length === 1) {
        await walkTagged(assign.tag, picked[0])
        return
      }
      if (picked.length > 1) {
        const located = await locateAsset(assign.tag)
        if (!located.card) {
          push({ from: 'tag', text: `I could not find ${assign.tag}.` })
          return
        }
        push({
          from: 'tag',
          text: `Which person should get ${located.card.tag}?`,
          picks: picked.map((person) => ({
            kind: person.kind,
            id: person.id,
            name: person.name,
            purpose: 'assign' as const,
            assetId: located.card!.id,
            assetTag: located.card!.tag,
          })),
        })
        return
      }
      if (!assign.who) {
        onMood('asks')
        push({ from: 'tag', text: `Type @ and pick who should get ${assign.tag}. I will open In Stock, the asset, and Assign, then finish it.` })
        return
      }
      await proposeAssign(assign.tag, assign.role, assign.who)
      return
    }
    const unassign = parseUnassign(cleaned)
    if (unassign) {
      await proposeUnassign(unassign.tag, unassign.reason)
      return
    }
    const holdings = parseHoldings(cleaned)
    if (holdings) {
      await askHoldings(holdings.role, holdings.who)
      return
    }
    const change = parseChange(cleaned)
    if (change) {
      await proposeChange(change)
      return
    }
    if (/@\S/.test(cleaned) && people.length === 0) {
      onMood('asks')
      push({ from: 'tag', text: 'Pick the person from the list that opens after @. I only email people already in this system.' })
      return
    }
    if (ask.send && !ask.kind) {
      setBusy(true)
      onMood('think')
      try {
        await emailCurrent(ask.includeSelf || people.length === 0, cleaned)
      } catch (error) {
        onMood('oops')
        push({ from: 'tag', text: errText(error) })
      } finally {
        setBusy(false)
      }
      return
    }
    if (!ask.kind) {
      onMood('asks')
      push({
        from: 'tag',
        text: 'Try “find AM-000010”, “in stock report”, “depreciation report”, or “email me the summary”.',
      })
      return
    }
    await deliver(ask.kind, ask.query, ask.send, ask.includeSelf, cleaned)
  }

  const pickMention = (person: Person) => {
    setPeople((curr) => curr.some((p) => p.kind === person.kind && p.id === person.id) ? curr : [...curr, person])
    setDraft((curr) => curr.replace(/(^|\s)@[^\s@]*$/, '$1'))
    setMatches([])
    inputRef.current?.focus()
  }

  return (
    <section className="tag-panel" role="dialog" aria-label="Tag assistant">
      <header className="tag-panel__head">
        <div>
          <strong>Tag</strong>
          <p>{displayName}</p>
        </div>
        <button type="button" className="tag-panel__close" onClick={onClose} aria-label="Close Tag">×</button>
      </header>
      <div className="tag-panel__body">
      <aside className="tag-chats" aria-label="Chats">
        <button type="button" className="is-new" onClick={newChat}>New chat</button>
        {threads.map((thread) => (
          <button
            type="button"
            key={thread.id}
            className={thread.id === activeId ? 'is-on' : undefined}
            onClick={() => void openThread(thread.id)}
          >
            <b>{thread.title}</b>
            <small>{thread.updated_at ? formatAppDateTime(thread.updated_at) : ''}</small>
          </button>
        ))}
        {threads.length === 0 ? <p>New chats stay in this list.</p> : null}
      </aside>
      <div className="tag-panel__main">
      {notices.length ? (
        <div className="tag-notices" aria-label="Needs attention">
          {notices.map((notice) => (
            <Link key={notice.href} to={notice.href}><b>{notice.count.toLocaleString('en-IN')}</b> {notice.label}</Link>
          ))}
        </div>
      ) : null}
      <div className="tag-panel__log" ref={logRef} aria-live="polite">
        {items.map((item) => (
          <article key={item.id} className={`tag-msg is-${item.from}`}>
            <p>{item.text}</p>
            {item.at ? <time className="tag-msg__time" dateTime={item.at}>{formatAppDateTime(item.at)}</time> : null}
            {item.asset ? (
              <dl className="tag-asset">
                <div><dt>Tag</dt><dd><Link to={`/hardware/${item.asset.id}`}>{item.asset.tag}</Link></dd></div>
                <div><dt>Name</dt><dd>{item.asset.name}</dd></div>
                <div><dt>Serial</dt><dd>{item.asset.serial}</dd></div>
                <div><dt>Status</dt><dd>{item.asset.status}</dd></div>
                <div><dt>Model</dt><dd>{item.asset.model}</dd></div>
                <div><dt>With</dt><dd>{item.asset.holder}</dd></div>
                <div><dt>Company</dt><dd>{item.asset.company}</dd></div>
                <div><dt>Location</dt><dd>{item.asset.location}</dd></div>
                <div><dt>Cost</dt><dd>{item.asset.cost}</dd></div>
              </dl>
            ) : null}
            {item.hits ? (
              <ul className="tag-hits">
                {item.hits.map((hit) => (
                  <li key={hit.id}>
                    <button type="button" onClick={() => showAsset(hit.id)} disabled={busy}>
                      <b>{hit.tag}</b>
                      <span>{hit.name} · {hit.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.picks ? (
              <ul className="tag-hits">
                {item.picks.map((pick) => (
                  <li key={`${pick.purpose}-${pick.kind}-${pick.id}`}>
                    <button type="button" onClick={() => void chooseHolder(pick)} disabled={busy}>
                      <b>{pick.name}</b>
                      <span>{roleLabel(pick.kind)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.notices ? (
              <ul className="tag-hits">
                {item.notices.map((notice) => (
                  <li key={notice.href}>
                    <Link to={notice.href}><b>{notice.count.toLocaleString('en-IN')}</b> {notice.label}</Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.report ? (
              <div className="tag-report">
                <ul>
                  {item.report.rows.map((row, index) => {
                    const [lead, ...rest] = item.report!.columns
                    const detail = rest.map(([key]) => showCell(key, row[key])).filter((part) => part && part !== '—').join(' · ')
                    const tagText = showCell(lead[0], row[lead[0]])
                    return (
                      <li key={index}>
                        <b>{tagText}</b>
                        {detail ? <span>{detail}</span> : null}
                        {item.report?.kind === 'stock' && can('assets.checkout') && tagText !== '—' ? (
                          <button
                            type="button"
                            className="tag-mini"
                            disabled={busy}
                            onClick={() => {
                              setDraft(`assign ${tagText} to `)
                              inputRef.current?.focus()
                            }}
                          >Assign</button>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
                {item.report.insight ? (
                  <>
                    <TagChart title="Stock, assigned, and EOL" slices={insightSlices(item.report.insight)} />
                    {item.report.insight.statuses.length ? (
                      <TagChart title="Status mix" slices={statusSlices(item.report.insight)} />
                    ) : null}
                    <div className="tag-actions">
                      <button type="button" onClick={() => downloadChart('stock-assigned-eol', insightSlices(item.report!.insight!))}>Download PNG</button>
                      <button type="button" onClick={() => downloadChart('status-mix', statusSlices(item.report!.insight!))}>Download status PNG</button>
                    </div>
                  </>
                ) : null}
                <Link to={item.report.href}>Open the full report</Link>
              </div>
            ) : null}
            {item.proposal && !item.proposal.applied ? (
              <div className="tag-proposal">
                <button type="button" disabled={busy} onClick={() => void applyProposal(item.proposal!)}>Apply</button>
              </div>
            ) : null}
            {item.createLink ? (
              <div className="tag-actions">
                <Link to="/hardware/create">Open the create form</Link>
              </div>
            ) : null}
          </article>
        ))}
        {busy ? <p className="tag-msg is-tag">Looking that up…</p> : null}
      </div>
        {items.length < 4 ? (
        <div className="tag-suggest">
          {SUGGESTIONS.map((label) => (
            <button key={label} type="button" disabled={busy} onClick={() => {
              if (label === 'Assign an asset') {
                setDraft('assign ')
                inputRef.current?.focus()
                return
              }
              const prompts: Record<string, string> = {
                'Who am I': 'who am I',
                'In stock assets': 'list in stock assets',
                'What needs attention': 'what needs attention',
                'Email me the insights': 'email me an insightful report',
                'Generate missing QR': 'generate missing qr',
              }
              void submit(prompts[label] || label)
            }}
            >{label}</button>
          ))}
        </div>
      ) : null}
      {people.length ? (
        <ul className="tag-people">
          {people.map((person) => (
            <li key={`${person.kind}-${person.id}`}>
              @{person.name}
              <button type="button" aria-label={`Remove ${person.name}`} onClick={() => setPeople((curr) => curr.filter((p) => p !== person))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
      {matches.length ? (
        <ul className="tag-mentions">
          {matches.map((person) => (
            <li key={`${person.kind}-${person.id}`}>
              <button type="button" onClick={() => pickMention(person)}>
                <b>{person.name}</b>
                <span>{roleLabel(person.kind)} · {person.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="tag-panel__form" onSubmit={(event) => { event.preventDefault(); void submit(draft) }}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Find a tag, assign it, or ask for a report"
          aria-label="Ask Tag"
          disabled={busy}
        />
        <button type="submit" disabled={busy || !draft.trim()}>Send</button>
      </form>
      </div>
      </div>
    </section>
  )
}
