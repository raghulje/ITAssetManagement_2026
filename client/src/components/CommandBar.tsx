import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../api/AuthContext'

type CommandItem = {
  id: string
  label: string
  hint: string
  path: string
  keywords: string
  /** Require assets.view (default true for ops links) */
  needAssetsView?: boolean
  /** Require assets.create */
  needAssetsCreate?: boolean
  /** Require assets.checkout */
  needAssetsCheckout?: boolean
}

const COMMANDS: CommandItem[] = [
  {
    id: 'create',
    label: 'Create Asset',
    hint: 'New hardware record',
    path: '/hardware/create',
    keywords: 'create new asset hardware add',
    needAssetsCreate: true,
  },
  {
    id: 'scan',
    label: 'Scan asset QR',
    hint: 'Field camera · audit / check-in',
    path: '/scan',
    keywords: 'scan camera qr field audit checkin',
    needAssetsView: true,
  },
  {
    id: 'drafts',
    label: 'Drafts Workbench',
    hint: 'Incomplete / stale drafts',
    path: '/hardware?status_type=Draft',
    keywords: 'drafts workbench stale incomplete',
    needAssetsView: true,
  },
  {
    id: 'bulk',
    label: 'Bulk Checkout',
    hint: 'Assign multiple RTD assets',
    path: '/hardware/bulkcheckout',
    keywords: 'bulk checkout assign',
    needAssetsCheckout: true,
  },
  {
    id: 'eol',
    label: 'EOL Due',
    hint: 'End of life & warranty window',
    path: '/hardware/eol/due',
    keywords: 'eol end of life warranty due',
    needAssetsView: true,
  },
  {
    id: 'checkin',
    label: 'Check-in Due',
    hint: 'Assets due for unassign',
    path: '/hardware/checkins/due',
    keywords: 'checkin check-in due unassign return',
    needAssetsView: true,
  },
  {
    id: 'clearance',
    label: 'Exit clearance',
    hint: 'No-dues recovery for exiting staff',
    path: '/employees/clearance',
    keywords: 'exit clearance offboard recover no dues',
    needAssetsView: true,
  },
  {
    id: 'audit',
    label: 'Audit Due',
    hint: 'Assets past next audit date',
    path: '/hardware/audit/due',
    keywords: 'audit due',
    needAssetsView: true,
  },
  {
    id: 'quickscan',
    label: 'Quickscan Checkin',
    hint: 'Scan tag → unassign',
    path: '/hardware/quickscancheckin',
    keywords: 'quickscan scan checkin unassign',
    needAssetsCheckout: true,
  },
]

function score(item: CommandItem, q: string) {
  if (!q) return 1
  const hay = `${item.label} ${item.hint} ${item.keywords}`.toLowerCase()
  const parts = q.toLowerCase().split(/\s+/).filter(Boolean)
  let s = 0
  for (const part of parts) {
    if (hay.includes(part)) s += 2
    else if (hay.split(/\s+/).some((w) => w.startsWith(part))) s += 1
    else return 0
  }
  if (item.label.toLowerCase().startsWith(q.toLowerCase())) s += 3
  return s
}

export function CommandBar() {
  const { can, isAdmin, activeDomain } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const allowed = useMemo(() => {
    return COMMANDS.filter((item) => {
      if (item.needAssetsCreate && !(can('assets.create') || isAdmin)) return false
      if (item.needAssetsCheckout && !(can('assets.checkout') || can('assets.checkin') || isAdmin)) return false
      if (item.needAssetsView !== false && !(can('assets.view') || isAdmin)) return false
      return true
    })
  }, [can, isAdmin, activeDomain])

  const ranked = useMemo(() => {
    const q = query.trim()
    return allowed
      .map((item) => ({ item, s: score(item, q) }))
      .filter((row) => row.s > 0)
      .sort((a, b) => b.s - a.s || a.item.label.localeCompare(b.item.label))
      .map((row) => row.item)
  }, [allowed, query])

  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
    setActive(0)
  }, [])

  const go = useCallback((item: CommandItem) => {
    close()
    navigate(item.path)
  }, [close, navigate])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        setOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    if (!open) return
    setActive(0)
    const t = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(t)
  }, [open])

  useEffect(() => {
    setActive(0)
  }, [query])

  if (!open) return null

  return (
    <div className="cmdk-root" role="dialog" aria-modal="true" aria-label="Command bar">
      <button type="button" className="cmdk-backdrop" aria-label="Close" onClick={close} />
      <div className="cmdk-panel">
        <div className="cmdk-head">
          <i className="fas fa-search" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to create, drafts, EOL, audit…"
            aria-label="Command search"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                close()
                return
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => Math.min(i + 1, Math.max(ranked.length - 1, 0)))
                return
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => Math.max(i - 1, 0))
                return
              }
              if (e.key === 'Enter') {
                e.preventDefault()
                const hit = ranked[active]
                if (hit) go(hit)
              }
            }}
          />
          <kbd className="cmdk-kbd">esc</kbd>
        </div>
        <p className="cmdk-domain">
          Active domain: <strong>{activeDomain === 'admin' ? 'ADMIN' : 'IT'}</strong>
          {' · '}
          Commands respect your permissions
        </p>
        <ul className="cmdk-list" role="listbox">
          {ranked.length === 0 ? (
            <li className="cmdk-empty">No matching commands</li>
          ) : ranked.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                className={`cmdk-item${index === active ? ' is-active' : ''}`}
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(item)}
              >
                <span className="cmdk-item-label">{item.label}</span>
                <span className="cmdk-item-hint">{item.hint}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="cmdk-foot">
          <kbd>↑↓</kbd> move · <kbd>↵</kbd> open · <kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd> toggle
        </p>
      </div>
    </div>
  )
}
