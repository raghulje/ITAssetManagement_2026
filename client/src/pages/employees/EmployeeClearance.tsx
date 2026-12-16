import { Link, useNavigate, useParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import AppLayout from '../../layout/AppLayout'
import { Box } from '../../components/ui'
import { api } from '../../api/client'
import { employeesApi } from '../../api/employees'
import { useAuth } from '../../api/AuthContext'

type ClearancePerson = {
  id: number
  name: string
  employee_code?: string
  date_of_exit?: string | null
  email?: string | null
  designation?: string | null
  outstanding_assets?: number
}

type AssignmentRow = {
  module: string
  module_label: string
  item_id: number
  item_name: string
  identifier: string | null
  status: string
  qty: number | null
  checkout_id: number | null
  assigned_at: string | null
}

type ChecklistRow = AssignmentRow & {
  key: string
  recover: boolean
  note: string
}

function storedDomain() {
  try {
    const v = localStorage.getItem('refex_active_domain')
    return v === 'admin' || v === 'it' ? v : undefined
  } catch {
    return undefined
  }
}

export function EmployeeClearanceList() {
  const { activeDomain } = useAuth()
  const [rows, setRows] = useState<ClearancePerson[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    setLoading(true)
    const q = new URLSearchParams()
    if (activeDomain) q.set('domain', activeDomain)
    api<{ rows: ClearancePerson[] }>(`/employees/clearance${q.toString() ? `?${q}` : ''}`)
      .then((res) => {
        setRows(res.rows || [])
        setError('')
      })
      .catch((e: Error) => {
        setRows([])
        setError(e.message)
      })
      .finally(() => setLoading(false))
  }, [activeDomain])

  return (
    <AppLayout title="Exit clearance" subtitle="Staff leaving in 7 days with outstanding custody" backTo="/employees">
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      <Box title="Exiting staff pending">
        <div className="table-responsive">
          <table className="table table-hover">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Exit date</th>
                <th>Assets held</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-muted">
                    {loading ? 'Loading…' : 'No exiting staff with outstanding assets in this domain'}
                  </td>
                </tr>
              ) : rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.name}</strong>
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      {[row.employee_code, row.designation, row.email].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td>{row.date_of_exit || '—'}</td>
                  <td>{Number(row.outstanding_assets || 0)}</td>
                  <td>
                    <Link to={`/employees/${row.id}/clearance`} className="btn btn-theme btn-sm">
                      Open clearance
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Box>
    </AppLayout>
  )
}

export function EmployeeClearanceDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { activeDomain } = useAuth()
  const employeeId = Number(id)
  const [person, setPerson] = useState<ClearancePerson | null>(null)
  const [rows, setRows] = useState<ChecklistRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')

  const load = () => {
    if (!Number.isFinite(employeeId) || employeeId <= 0) return
    setLoading(true)
    Promise.all([
      employeesApi.get(employeeId),
      employeesApi.assignments(employeeId, { domain: activeDomain }),
    ])
      .then(([emp, assign]) => {
        setPerson(emp as ClearancePerson)
        const raw = (assign.rows || []) as unknown as AssignmentRow[]
        const list = raw.map((row) => ({
          ...row,
          key: `${row.module}-${row.item_id}-${row.checkout_id || 0}`,
          recover: true,
          note: 'Returned',
        }))
        setRows(list)
        setError('')
      })
      .catch((e: Error) => {
        setError(e.message)
        setRows([])
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, activeDomain])

  const selected = useMemo(() => rows.filter((r) => r.recover), [rows])

  const patchRow = (key: string, patch: Partial<ChecklistRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const recover = async () => {
    if (!selected.length) {
      setMsg('Select at least one item to recover')
      return
    }
    if (!confirm(`Recover ${selected.length} item(s) from this employee?`)) return
    setBusy(true)
    setMsg('')
    setError('')
    try {
      const res = await api<{
        status: string
        messages?: string[]
        payload?: { recovered: number; skipped: number; failed: Array<{ error: string }>; remaining: number }
      }>(`/employees/${employeeId}/clearance/recover`, {
        method: 'POST',
        json: {
          domain: storedDomain() || activeDomain,
          note: 'Exit clearance recovery',
          items: selected.map((row) => ({
            module: row.module,
            item_id: row.item_id,
            checkout_id: row.checkout_id,
            note: row.note || 'Returned',
            recover: true,
          })),
        },
      })
      const payload = res.payload
      const failed = payload?.failed?.length || 0
      setMsg(
        `Recovered ${payload?.recovered ?? 0}. Skipped ${payload?.skipped ?? 0}. Failed ${failed}. Remaining ${payload?.remaining ?? '—'}.`,
      )
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Recovery failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppLayout
      title={person ? `Clearance · ${person.name}` : 'Exit clearance'}
      subtitle={person?.date_of_exit ? `Exit ${person.date_of_exit}` : 'No-dues recovery checklist'}
      backTo="/employees/clearance"
    >
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      {msg ? <div className="callout callout-info"><p>{msg}</p></div> : null}

      <Box
        title="Assigned items"
        tools={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-default btn-sm" onClick={() => navigate('/employees/clearance')}>
              All exits
            </button>
            <button
              type="button"
              className="btn btn-theme btn-sm"
              disabled={busy || !selected.length}
              onClick={() => { void recover() }}
            >
              {busy ? 'Recovering…' : `Recover All Items (${selected.length})`}
            </button>
          </div>
        )}
      >
        <p className="help-block">
          Toggle items physically returned and note condition (for example “Returned” or “Charger Missing”). Recover runs domain-scoped check-ins.
        </p>
        <div className="clearance-grid">
          {loading ? <p className="text-muted">Loading assignments…</p> : null}
          {!loading && rows.length === 0 ? <p className="text-muted">No outstanding assignments — clearance looks clear.</p> : null}
          {rows.map((row) => (
            <article key={row.key} className={`clearance-card${row.recover ? ' is-on' : ''}`}>
              <label className="clearance-toggle">
                <input
                  type="checkbox"
                  checked={row.recover}
                  onChange={(e) => patchRow(row.key, { recover: e.target.checked })}
                />
                <span>Recover</span>
              </label>
              <div className="clearance-card-body">
                <p className="clearance-mod">{row.module_label}</p>
                <h3>{row.item_name}</h3>
                <p className="clearance-meta">
                  {[row.identifier, row.status, row.qty != null ? `Qty ${row.qty}` : null].filter(Boolean).join(' · ')}
                </p>
                <label className="clearance-note">
                  <span>Condition / note</span>
                  <input
                    className="form-control"
                    value={row.note}
                    onChange={(e) => patchRow(row.key, { note: e.target.value })}
                    placeholder="Returned, Charger Missing…"
                  />
                </label>
              </div>
            </article>
          ))}
        </div>
      </Box>
    </AppLayout>
  )
}
