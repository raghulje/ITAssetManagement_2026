import { Link, useSearchParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { JellyPill, useJellyGroup } from '../../components/motion/jelly'
import AppLayout from '../../layout/AppLayout'
import { AppSelect, Box, StatusBadge } from '../../components/ui'
import { ThColumnFilter } from '../../components/ThColumnFilter'
import { ModuleInsights } from '../../components/ModuleInsights'
import AssetPeriodPicker, { getEmptyPeriodState, type PeriodState } from '../../components/AssetPeriodPicker'
import { api, dashboardApi, hardwareApi, labelCodesApi, mastersApi, type SelectOption } from '../../api/client'
import { openLabelPrintWindow, printAssetLabels, type LabelPrintSheet } from '../../lib/printLabelPreview'
import { downloadAuthedCsv, downloadCsv } from '../../utils/csv'
import { useAuth } from '../../api/AuthContext'

type DraftListRow = {
  id: number
  label: string
  serial: string
  asset_tag: string
  order_number: string
  company_id: number | null
  legal_entity_id: number | null
  created_by_name: string
  updated_at: string | null
}

type DraftEditRow = {
  id: number
  serial: string
  asset_tag: string
  company_id: string
  legal_entity_id: string
  payload: Record<string, unknown>
  dirty: boolean
}

type Row = Record<string, unknown>

type ColDef = {
  key: string
  label: string
  sortable?: boolean
  exportable?: boolean
  render?: (row: Row) => React.ReactNode
}

function flattenAsset(a: Row): Row {
  const status = a.status as Row | undefined
  const assigned = a.assigned_to as Row | null | undefined
  const model = a.model as Row | undefined
  const location = a.location as Row | undefined
  const company = a.company as Row | undefined
  const isAssigned = Boolean(assigned && (assigned.id != null || assigned.name))
  const assigneeLabel = assigned?.name
    ? String(assigned.name)
    : assigned?.id != null
      ? `Assignee #${assigned.id}`
      : null
  return {
    id: a.id,
    asset_tag: a.asset_tag,
    old_asset_tag: a.old_asset_tag,
    name: a.name,
    serial: a.serial,
    model: model?.name,
    status: isAssigned ? 'Assigned' : status?.name,
    status_type: isAssigned ? 'deployed' : status?.status_type,
    assigned_to: assigneeLabel,
    is_assigned: isAssigned,
    location: location?.name,
    company: company?.name,
    available_actions: a.available_actions,
    registered_by: registrarLabel(a.registered_by),
  }
}

function registrarName(user: { id?: number; name?: string | null; username?: string | null }) {
  const name = String(user.name || '').trim()
  if (name) return name
  const username = String(user.username || '').trim()
  if (username) return username
  return user.id != null ? `User #${user.id}` : ''
}

function registrarLabel(value: unknown) {
  if (!value || typeof value !== 'object') return ''
  return registrarName(value as { id?: number; name?: string | null; username?: string | null })
}

const LIST_COLUMNS = ['asset_tag', 'old_asset_tag', 'serial', 'model', 'status', 'assigned_to', 'registered_by', 'location', 'company', 'actions']

export default function AssetsList() {
  const [params] = useSearchParams()
  const { activeDomain, isAdmin } = useAuth()
  const pageJelly = useJellyGroup('assets-page')
  const statusType = params.get('status_type')
  const q = params.get('q') || ''
  const serialMissing = params.get('serial_missing') === '1'

  const [search, setSearch] = useState(q)
  const [searchInput, setSearchInput] = useState(q)
  const [companyId, setCompanyId] = useState(() => params.get('company_id') || '')
  const [locationId, setLocationId] = useState(() => params.get('location_id') || '')
  const [period, setPeriod] = useState<PeriodState>(() => getEmptyPeriodState())
  const [sort, setSort] = useState('id')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [rows, setRows] = useState<Row[]>([])
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [companies, setCompanies] = useState<SelectOption[]>([])
  const [locations, setLocations] = useState<SelectOption[]>([])
  /** Displayed Status column value, e.g. Assigned / In Stock */
  const [statusFilter, setStatusFilter] = useState('')
  /** Displayed Assigned To column value, e.g. Unassigned / person name */
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [registeredBy, setRegisteredBy] = useState('')
  const [registrars, setRegistrars] = useState<Array<{ id: number; name: string; email?: string | null; count?: number }>>([])
  const [statusOptions, setStatusOptions] = useState<string[]>([])
  const [assigneeOptions, setAssigneeOptions] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [selectAllMatching, setSelectAllMatching] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkMsg, setBulkMsg] = useState('')
  const [dash, setDash] = useState<Record<string, number>>({})
  const [draftRows, setDraftRows] = useState<DraftListRow[]>([])
  const [workbenchOn, setWorkbenchOn] = useState(false)
  const [workbenchRows, setWorkbenchRows] = useState<DraftEditRow[]>([])
  const [workbenchBusy, setWorkbenchBusy] = useState(false)
  const [workbenchMsg, setWorkbenchMsg] = useState('')
  const [entityOptions, setEntityOptions] = useState<Record<string, SelectOption[]>>({})
  const [draftSelected, setDraftSelected] = useState<Set<number>>(() => new Set())
  const pageSize = 15
  const draftsMode = statusType === 'Draft'
  const printableDrafts = useMemo(
    () => draftRows.filter((d) => Boolean(String(d.asset_tag || '').trim())),
    [draftRows],
  )

  const listFilterParams = useMemo(() => {
    const p: Record<string, string | number | undefined> = {
      status_type: statusType || undefined,
      search: search || undefined,
      company_id: companyId || undefined,
      location_id: locationId || undefined,
      period_from: period.range.from || undefined,
      period_to: period.range.to || undefined,
      domain: activeDomain,
      sort,
      order,
    }
    if (statusFilter) p.status_value = statusFilter
    if (assigneeFilter) p.assigned_name = assigneeFilter
    if (registeredBy) p.registered_by = registeredBy
    if (serialMissing) p.serial_missing = '1'
    return p
  }, [statusType, search, companyId, locationId, period.range.from, period.range.to, activeDomain, sort, order, statusFilter, assigneeFilter, registeredBy, serialMissing])

  // Apply filter keys from insight deep-links without clearing local filters on status tabs
  useEffect(() => {
    if (params.has('company_id')) setCompanyId(params.get('company_id') || '')
    if (params.has('location_id')) setLocationId(params.get('location_id') || '')
    if (params.has('period_from') || params.has('period_to')) {
      const from = params.get('period_from') || ''
      const to = params.get('period_to') || ''
      setPeriod({
        mode: '',
        range: { from, to },
        summaryLabel: from && to ? `${from} – ${to}` : from || to,
      })
    }
    if (params.has('q')) {
      const nextQ = params.get('q') || ''
      setSearch(nextQ)
      setSearchInput(nextQ)
    }
  }, [params])

  // Debounced search (no separate search icon button)
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350)
    return () => clearTimeout(t)
  }, [searchInput])

  // Insights follow the same company / location / search filters as the list
  useEffect(() => {
    let cancelled = false
    dashboardApi
      .counts({
        company_id: companyId || undefined,
        location_id: locationId || undefined,
        search: search || undefined,
        period_from: period.range.from || undefined,
        period_to: period.range.to || undefined,
        domain: activeDomain,
      })
      .then((c) => {
        if (!cancelled) setDash(c as Record<string, number>)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [companyId, locationId, search, period.range.from, period.range.to, activeDomain])

  const filterQuery = useMemo(() => {
    const q = new URLSearchParams()
    if (companyId) q.set('company_id', companyId)
    if (locationId) q.set('location_id', locationId)
    if (search) q.set('q', search)
    if (period.range.from) q.set('period_from', period.range.from)
    if (period.range.to) q.set('period_to', period.range.to)
    const s = q.toString()
    return s ? `&${s}` : ''
  }, [companyId, locationId, search, period.range.from, period.range.to])

  const titleMap: Record<string, string> = {
    Assigned: 'Assigned Assets',
    Deployed: 'Assigned Assets',
    RTD: 'In Stock',
    ReadyToAssign: 'In Stock',
    Pending: 'Pending',
    Deleted: 'Deleted Assets',
    Draft: 'Drafts',
  }

  const cell = (v: unknown) => {
    const s = v == null || v === '' ? '' : String(v)
    return s ? s : <span className="cell-muted">—</span>
  }

  const allColumns: ColDef[] = useMemo(() => [
    {
      key: 'asset_tag',
      label: 'Asset Tag',
      sortable: true,
      render: (r) => (
        <Link to={`/hardware/${r.id}`} className="asset-tag-link">{String(r.asset_tag)}</Link>
      ),
    },
    {
      key: 'old_asset_tag',
      label: 'Old Asset Tag',
      sortable: true,
      render: (r) => cell(r.old_asset_tag),
    },
    { key: 'serial', label: 'Serial', sortable: true, render: (r) => cell(r.serial) },
    { key: 'model', label: 'Model', sortable: true, render: (r) => cell(r.model) },
    {
      key: 'status',
      label: 'Status',
      sortable: false,
      render: (r) => (
        <StatusBadge
          status={String(r.status || '')}
          type={String(r.is_assigned ? 'deployed' : r.status_type || '')}
        />
      ),
    },
    {
      key: 'assigned_to',
      label: 'Assigned To',
      render: (r) => (r.assigned_to ? String(r.assigned_to) : <span className="cell-muted">—</span>),
    },
    {
      key: 'registered_by',
      label: 'Registered by',
      render: (r) => {
        const name = String(r.registered_by || '').trim()
        if (!name) return cell(r.registered_by)
        const count = registrars.find((user) => registrarName(user) === name)?.count
        return (
          <span className="registrar-cell">
            <span>{name}</span>
            {count != null ? (
              <span className="count-badge" title={`${count.toLocaleString('en-IN')} assets`}>{count.toLocaleString('en-IN')}</span>
            ) : null}
          </span>
        )
      },
    },
    { key: 'location', label: 'Location', sortable: true, render: (r) => cell(r.location) },
    { key: 'company', label: 'Company', sortable: true, render: (r) => cell(r.company) },
    {
      key: 'actions',
      label: 'Actions',
      exportable: false,
      render: (r) => (
        <div className="row-actions">
          <Link to={`/hardware/${r.id}`} className="icon-btn icon-btn-view" title="View" aria-label="View">
            <i className="fas fa-eye" />
          </Link>
          <Link to={`/hardware/${r.id}/edit`} className="icon-btn icon-btn-edit" title="Edit" aria-label="Edit">
            <i className="fas fa-pencil-alt" />
          </Link>
          {!r.is_assigned && r.status_type === 'deployable' && (
            <Link to={`/hardware/${r.id}/checkout`} className="icon-btn icon-btn-assign" title="Assign" aria-label="Assign">
              <i className="fas fa-user-plus" />
            </Link>
          )}
          {Boolean(r.is_assigned) && (
            <Link to={`/hardware/${r.id}/checkin`} className="icon-btn icon-btn-unassign" title="Unassign" aria-label="Unassign">
              <i className="fas fa-user-minus" />
            </Link>
          )}
        </div>
      ),
    },
  ], [registrars])

  const visibleColumns = allColumns.filter((c) => LIST_COLUMNS.includes(c.key))
  const exportableColumns = allColumns.filter((c) => c.exportable !== false && c.key !== 'actions')

  useEffect(() => {
    mastersApi.companies().then((r) => setCompanies(r.results || [])).catch(() => setCompanies([]))
    mastersApi.locations().then((r) => setLocations(r.results || [])).catch(() => setLocations([]))
  }, [])

  // Facet options from actual Status / Assigned To column values (scoped by current list filters)
  useEffect(() => {
    if (draftsMode) return
    let cancelled = false
    hardwareApi
      .facets({
        status_type: statusType || undefined,
        search: search || undefined,
        company_id: companyId || undefined,
        location_id: locationId || undefined,
        period_from: period.range.from || undefined,
        period_to: period.range.to || undefined,
        domain: activeDomain,
      })
      .then((f) => {
        if (cancelled) return
        setStatusOptions(f.statuses || [])
        setAssigneeOptions(f.assignees || [])
        setRegistrars(f.registrars || [])
      })
      .catch(() => {
        if (!cancelled) {
          setStatusOptions([])
          setAssigneeOptions([])
          setRegistrars([])
        }
      })
    return () => { cancelled = true }
  }, [draftsMode, statusType, search, companyId, locationId, period.range.from, period.range.to, activeDomain])

  const loadEntitiesForCompany = async (companyId: string) => {
    if (!companyId || entityOptions[companyId]) return
    try {
      const res = await mastersApi.legalEntities(companyId)
      setEntityOptions((prev) => ({ ...prev, [companyId]: res.results || [] }))
    } catch {
      setEntityOptions((prev) => ({ ...prev, [companyId]: [] }))
    }
  }

  const openWorkbench = async () => {
    setWorkbenchBusy(true)
    setWorkbenchMsg('')
    setError('')
    try {
      const rows: DraftEditRow[] = []
      for (const draft of draftRows) {
        const detail = await hardwareApi.draft(draft.id)
        const payload = detail.payload || {}
        const companyId = String(payload.company_id || draft.company_id || '')
        if (companyId) await loadEntitiesForCompany(companyId)
        rows.push({
          id: draft.id,
          serial: String(payload.serial || draft.serial || ''),
          asset_tag: String(payload.asset_tag || draft.asset_tag || ''),
          company_id: companyId,
          legal_entity_id: String(payload.legal_entity_id || draft.legal_entity_id || ''),
          payload,
          dirty: false,
        })
      }
      setWorkbenchRows(rows)
      setWorkbenchOn(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open workbench')
      setWorkbenchOn(false)
    } finally {
      setWorkbenchBusy(false)
    }
  }

  const patchWorkbench = (id: number, patch: Partial<DraftEditRow>) => {
    setWorkbenchRows((prev) => prev.map((row) => (
      row.id === id ? { ...row, ...patch, dirty: true } : row
    )))
  }

  const saveAllDrafts = async () => {
    const dirty = workbenchRows.filter((r) => r.dirty)
    if (!dirty.length) {
      setWorkbenchMsg('Nothing changed')
      return
    }
    setWorkbenchBusy(true)
    setWorkbenchMsg('')
    setError('')
    let saved = 0
    try {
      for (const row of dirty) {
        const payload = {
          ...row.payload,
          serial: row.serial.trim(),
          asset_tag: row.asset_tag.trim(),
          company_id: row.company_id ? Number(row.company_id) : null,
          legal_entity_id: row.legal_entity_id ? Number(row.legal_entity_id) : null,
          domain: activeDomain,
        }
        await hardwareApi.saveDraft({ id: row.id, domain: activeDomain, payload })
        saved += 1
      }
      setWorkbenchRows((prev) => prev.map((r) => ({ ...r, dirty: false, payload: {
        ...r.payload,
        serial: r.serial.trim(),
        asset_tag: r.asset_tag.trim(),
        company_id: r.company_id ? Number(r.company_id) : null,
        legal_entity_id: r.legal_entity_id ? Number(r.legal_entity_id) : null,
      } })))
      setWorkbenchMsg(`Saved ${saved} draft${saved === 1 ? '' : 's'}`)
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setWorkbenchBusy(false)
    }
  }

  const autoAssignQrBatch = async () => {
    const needing = workbenchRows.filter((r) => !r.asset_tag.trim())
    if (!needing.length) {
      setWorkbenchMsg('Every draft already has an asset tag')
      return
    }
    setWorkbenchBusy(true)
    setWorkbenchMsg('')
    setError('')
    try {
      const res = await labelCodesApi.generate({ count: needing.length, kind: 'qr' })
      const codes = (res.payload?.rows || []).map((r) => r.code).filter(Boolean)
      if (!codes.length) throw new Error('No QR codes returned')
      const nextRows = workbenchRows.map((row) => ({ ...row }))
      let codeIdx = 0
      for (let i = 0; i < nextRows.length; i += 1) {
        if (nextRows[i].asset_tag.trim()) continue
        const code = codes[codeIdx]
        codeIdx += 1
        if (!code) break
        nextRows[i] = {
          ...nextRows[i],
          asset_tag: code,
          dirty: true,
          payload: { ...nextRows[i].payload, asset_tag: code },
        }
        await hardwareApi.saveDraft({
          id: nextRows[i].id,
          domain: activeDomain,
          payload: {
            ...nextRows[i].payload,
            serial: nextRows[i].serial.trim(),
            asset_tag: code,
            company_id: nextRows[i].company_id ? Number(nextRows[i].company_id) : null,
            legal_entity_id: nextRows[i].legal_entity_id ? Number(nextRows[i].legal_entity_id) : null,
            domain: activeDomain,
          },
        })
        nextRows[i] = { ...nextRows[i], dirty: false }
      }
      setWorkbenchRows(nextRows)
      setWorkbenchMsg(`Assigned ${Math.min(codes.length, needing.length)} QR tag${needing.length === 1 ? '' : 's'} from a new blank batch`)
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'QR batch assign failed')
    } finally {
      setWorkbenchBusy(false)
    }
  }

  const load = () => {
    setLoading(true)
    if (draftsMode) {
      hardwareApi.drafts()
        .then((res) => {
          setDraftRows((res.rows || []).map((r) => ({
            id: r.id,
            label: r.label,
            serial: r.serial || '',
            asset_tag: r.asset_tag || '',
            order_number: r.order_number || '',
            company_id: r.company_id ?? null,
            legal_entity_id: r.legal_entity_id ?? null,
            created_by_name: r.created_by_name || '',
            updated_at: r.updated_at,
          })))
          setTotal(res.total || (res.rows || []).length)
          setError('')
        })
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false))
      return
    }
    hardwareApi.list({
      ...listFilterParams,
      limit: pageSize,
      offset: page * pageSize,
    })
      .then((res) => {
        setRows(res.rows.map(flattenAsset))
        setTotal(res.total)
        setError('')
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [listFilterParams, page])

  useEffect(() => {
    setPage(0)
    setSelected(new Set())
    setSelectAllMatching(false)
  }, [listFilterParams])

  const toggleSort = (key: string) => {
    if (sort === key) setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(key)
      setOrder('asc')
    }
  }

  const fetchMatchingIds = async () => {
    const batch = 20000
    const ids: number[] = []
    let offset = 0
    let totalCount = Infinity
    while (ids.length < totalCount) {
      const res = await hardwareApi.list({ ...listFilterParams, ids_only: 1, limit: batch, offset })
      totalCount = Number(res.total || 0)
      const chunk = (res.rows || []).map((r) => Number(r.id)).filter((id) => Number.isFinite(id) && id > 0)
      ids.push(...chunk)
      if (!chunk.length) break
      offset += batch
    }
    return ids
  }

  const fetchMatchingRows = async () => {
    const batch = 500
    const data: Row[] = []
    let offset = 0
    let totalCount = Infinity
    while (data.length < totalCount) {
      const res = await hardwareApi.list({ ...listFilterParams, limit: batch, offset })
      totalCount = Number(res.total || 0)
      const chunk = (res.rows || []).map(flattenAsset)
      data.push(...chunk)
      if (!chunk.length) break
      offset += batch
    }
    return data
  }

  const [qrBusy, setQrBusy] = useState(false)

  const generateMissingQr = async () => {
    setQrBusy(true)
    setBulkMsg('')
    try {
      const res = await hardwareApi.generateMissingQr()
      const generated = Number(res.generated || 0)
      const already = Number(res.already || 0)
      const failed = Number(res.failed || 0)
      if (generated === 0 && failed === 0) {
        setBulkMsg(`Every asset already has a QR. ${already.toLocaleString('en-IN')} ready.`)
      } else {
        setBulkMsg(
          `Generated QR and public URL for ${generated.toLocaleString('en-IN')} asset(s). ${already.toLocaleString('en-IN')} already had one.${failed ? ` ${failed.toLocaleString('en-IN')} failed.` : ''}`,
        )
      }
      load()
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : 'QR generation failed')
    } finally {
      setQrBusy(false)
    }
  }

  const exportQrUrls = async () => {
    setQrBusy(true)
    setBulkMsg('')
    try {
      await downloadAuthedCsv(hardwareApi.qrExportPath(), `assets-qr-urls-${new Date().toISOString().slice(0, 10)}.csv`)
      setBulkMsg('Exported QR URLs')
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : 'QR export failed')
    } finally {
      setQrBusy(false)
    }
  }

  const exportRows = async () => {
    const cols = exportableColumns
    const data = await fetchMatchingRows()
    downloadCsv(
      `assets-export-${new Date().toISOString().slice(0, 10)}.csv`,
      cols.map((c) => c.label),
      data.map((r) => cols.map((c) => String(r[c.key] ?? ''))),
    )
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const rowIds = rows.map((r) => Number(r.id)).filter((id) => Number.isFinite(id) && id > 0)
  const pageSelected = rowIds.length > 0 && rowIds.every((id) => selected.has(id))
  const selectedCount = selectAllMatching ? total : selected.size
  const headerChecked = selectAllMatching || pageSelected

  const clearSelection = () => {
    setSelected(new Set())
    setSelectAllMatching(false)
  }

  const toggleRow = (id: number) => {
    if (selectAllMatching) {
      setSelectAllMatching(false)
      setSelected(new Set(rowIds.filter((rowId) => rowId !== id)))
      return
    }
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const togglePage = () => {
    if (selectAllMatching || pageSelected) {
      if (selectAllMatching) {
        clearSelection()
        return
      }
      setSelected((prev) => {
        const next = new Set(prev)
        for (const id of rowIds) next.delete(id)
        return next
      })
      return
    }
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of rowIds) next.add(id)
      return next
    })
  }

  const selectEveryMatching = async () => {
    setBulkBusy(true)
    setBulkMsg('')
    try {
      const ids = await fetchMatchingIds()
      setSelected(new Set(ids))
      setSelectAllMatching(true)
      setBulkMsg(`Selected all ${ids.length.toLocaleString('en-IN')} matching records`)
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : 'Could not select all records')
    } finally {
      setBulkBusy(false)
    }
  }

  const bulkDelete = async () => {
    if (!selectedCount) return
    const count = selectedCount
    if (!confirm(`Delete ${count.toLocaleString('en-IN')} selected asset(s)?`)) return
    setBulkBusy(true)
    setBulkMsg('')
    try {
      const ids = selectAllMatching ? await fetchMatchingIds() : [...selected]
      for (const id of ids) await hardwareApi.remove(id)
      clearSelection()
      setBulkMsg(`Deleted ${ids.length.toLocaleString('en-IN')} asset(s)`)
      load()
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : 'Bulk delete failed')
    } finally {
      setBulkBusy(false)
    }
  }

  const printSelected = async () => {
    if (draftsMode) {
      const tags = draftRows
        .filter((d) => draftSelected.has(d.id) && String(d.asset_tag || '').trim())
        .map((d) => String(d.asset_tag).trim())
      if (!tags.length) return
      if (tags.length > 30 && !confirm(`Print ${tags.length.toLocaleString('en-IN')} labels?`)) return
      const preview = openLabelPrintWindow()
      setBulkBusy(true)
      setBulkMsg('')
      try {
        const res = await api<{ labels?: LabelPrintSheet[] }>('/labels', {
          method: 'POST',
          json: { asset_tags: tags },
        })
        const labels = (res.labels || []).filter((label) => label.qr_base64)
        if (!labels.length) throw new Error('No labels returned — tags must already exist on assets')
        await printAssetLabels(labels, preview)
        setBulkMsg(`Print dialog opened for ${labels.length.toLocaleString('en-IN')} label(s)`)
      } catch (e) {
        if (preview && !preview.closed) preview.close()
        setBulkMsg(e instanceof Error ? e.message : 'Print failed')
      } finally {
        setBulkBusy(false)
      }
      return
    }
    if (!selectedCount) return
    const count = selectedCount
    if (count > 30 && !confirm(`Print ${count.toLocaleString('en-IN')} labels? Each asset prints on its own sheet.`)) return
    const preview = openLabelPrintWindow()
    setBulkBusy(true)
    setBulkMsg('')
    try {
      const ids = selectAllMatching ? await fetchMatchingIds() : [...selected]
      const res = await api<{ labels?: LabelPrintSheet[] }>('/labels', {
        method: 'POST',
        json: { asset_tags: ids.map(String) },
      })
      const labels = (res.labels || []).filter((label) => label.qr_base64)
      if (!labels.length) throw new Error('No labels returned')
      await printAssetLabels(labels, preview)
      setBulkMsg(`Print dialog opened for ${labels.length.toLocaleString('en-IN')} label(s)`)
    } catch (e) {
      if (preview && !preview.closed) preview.close()
      setBulkMsg(e instanceof Error ? e.message : 'Print failed')
    } finally {
      setBulkBusy(false)
    }
  }

  const toggleDraftRow = (id: number, printable: boolean) => {
    if (!printable) return
    setDraftSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const exportSelected = async () => {
    const cols = exportableColumns
    setBulkBusy(true)
    try {
      const allMatching = selectAllMatching || (total > 0 && selected.size >= total)
      let data: Row[]
      if (allMatching) {
        data = await fetchMatchingRows()
      } else {
        const onThisPage = rows.filter((r) => selected.has(Number(r.id)))
        data = onThisPage.length === selected.size
          ? onThisPage
          : (await fetchMatchingRows()).filter((r) => selected.has(Number(r.id)))
      }
      if (!data.length) return
      downloadCsv(
        `assets-selected-${new Date().toISOString().slice(0, 10)}.csv`,
        cols.map((c) => c.label),
        data.map((r) => cols.map((c) => String(r[c.key] ?? ''))),
      )
      setBulkMsg(`Exported ${data.length.toLocaleString('en-IN')} asset(s)`)
    } catch (e) {
      setBulkMsg(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <AppLayout title={serialMissing ? 'Missing serial' : (titleMap[statusType || ''] || 'Assets')} subtitle={`${total} items`}>
      {error && <div className="callout callout-danger"><p>{error}</p></div>}
      {bulkMsg ? <p className="help-block">{bulkMsg}</p> : null}
      <ModuleInsights
        title="Asset inventory"
        cards={[
          { label: 'Total assets', value: dash.assets ?? total, tone: 'teal', to: `/hardware${filterQuery ? `?${filterQuery.slice(1)}` : ''}` },
          { label: 'Assigned', value: dash.deployed ?? 0, tone: 'amber', to: `/hardware?status_type=Assigned${filterQuery}` },
          { label: 'In stock', value: dash.rtd ?? 0, tone: 'default', to: `/hardware?status_type=RTD${filterQuery}` },
          // Pending — not used at Refex for now; restore when needed
          // { label: 'Pending', value: dash.pending ?? 0, tone: 'slate', to: `/hardware?status_type=Pending${filterQuery}` },
          // { label: 'Audit due', value: dash.audit_due ?? 0, tone: 'rose', to: `/hardware/audit/due${filterQuery ? `?${filterQuery.slice(1)}` : ''}` }, // Audit feature — restore when needed
          { label: 'EOL due', value: dash.eol_due ?? 0, tone: 'rose', to: `/hardware/eol/due${filterQuery ? `?${filterQuery.slice(1)}` : ''}` },
          ...(activeDomain === 'it' ? [
            {
              label: 'Missing serial',
              value: dash.missing_serial ?? 0,
              tone: 'rose' as const,
              icon: 'fas fa-barcode',
              active: serialMissing,
              hint: serialMissing ? 'Showing this filter' : 'Empty serial numbers',
              to: serialMissing
                ? `/hardware${filterQuery ? `?${filterQuery.slice(1)}` : ''}`
                : `/hardware?serial_missing=1${filterQuery}`,
            },
            {
              label: 'Duplicates',
              value: dash.duplicate_serials ?? 0,
              tone: 'amber' as const,
              icon: 'fas fa-clone',
              hint: `${(dash.duplicate_assets ?? 0).toLocaleString('en-IN')} assets`,
              to: '/hardware/serial-duplicates',
            },
          ] : []),
        ]}
      />
      <Box type="primary">
        <div className="asset-toolbar">
          <div className="asset-toolbar-bar">
            <div className="asset-toolbar-actions">
              <Link to="/hardware/create" className="btn btn-theme btn-sm"><i className="fas fa-plus" /> Create New</Link>
              <Link to="/maintenances/create" className="btn btn-default btn-sm"><i className="fas fa-wrench" /> Add Maintenance</Link>
            </div>
            <div className="asset-toolbar-tools">
              <button
                type="button"
                className="btn btn-theme btn-sm"
                onClick={() => { void generateMissingQr() }}
                disabled={qrBusy}
              >
                <i className="fas fa-qrcode" /> {qrBusy ? 'Working…' : 'Generate missing QR'}
              </button>
              <button
                type="button"
                className="btn btn-default btn-sm"
                onClick={() => { void exportQrUrls() }}
                disabled={qrBusy}
              >
                <i className="fas fa-link" /> Export QR Url
              </button>
              {/* Scan module hidden — restore when the scanner is configured.
              <Link to="/scan" className="btn btn-theme btn-sm">
                <i className="fas fa-camera" /> Scan
              </Link>
              */}
              <Link to="/hardware/latest-data" className="btn btn-default btn-sm">
                <i className="fas fa-file-excel" /> Compare latest data
              </Link>
              <button
                type="button"
                className="btn btn-default btn-sm"
                onClick={() => { void exportRows() }}
              >
                <i className="fas fa-download" /> Export
              </button>
              <button type="button" className="btn btn-default btn-sm" onClick={load} disabled={loading} title="Refresh">
                <i className={`fas fa-sync ${loading ? 'fa-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

          {draftsMode ? (
            <>
              <p className="help-block">
                {isAdmin
                  ? 'All drafts in this domain. Open one to keep filling it in, or use the Quick Edit Workbench for serial / tag / company.'
                  : 'Drafts you started in this domain. Open one to keep filling it in, or use the Quick Edit Workbench for serial / tag / company.'}
              </p>
              <div className="draft-workbench-toolbar">
                <button
                  type="button"
                  className={`btn btn-sm ${workbenchOn ? 'btn-theme' : 'btn-default'}`}
                  disabled={workbenchBusy || (!workbenchOn && draftRows.length === 0)}
                  onClick={() => {
                    if (workbenchOn) {
                      setWorkbenchOn(false)
                      setWorkbenchMsg('')
                      return
                    }
                    void openWorkbench()
                  }}
                >
                  {workbenchOn ? 'Close Quick Edit Workbench' : 'Toggle Quick Edit Workbench'}
                </button>
                {workbenchOn ? (
                  <>
                    <button type="button" className="btn btn-theme btn-sm" disabled={workbenchBusy} onClick={() => { void saveAllDrafts() }}>
                      Save All Drafts
                    </button>
                    <button type="button" className="btn btn-default btn-sm" disabled={workbenchBusy} onClick={() => { void autoAssignQrBatch() }}>
                      Auto-Assign Next QR Batch
                    </button>
                  </>
                ) : null}
                {workbenchMsg ? <span className="draft-workbench-msg">{workbenchMsg}</span> : null}
              </div>
              {draftSelected.size > 0 ? (
                <div className="bulk-bar bulk-bar--sticky" role="status">
                  <span className="bulk-bar-count">
                    <strong>[{draftSelected.size.toLocaleString('en-IN')} Assets Selected]</strong>
                    <span className="text-muted"> · drafts with asset tags</span>
                  </span>
                  <button type="button" className="btn btn-theme btn-sm" disabled={bulkBusy} onClick={() => { void printSelected() }}>
                    <i className="fas fa-print" /> Print Selected QR Labels
                  </button>
                  <button type="button" className="btn btn-link btn-sm" onClick={() => setDraftSelected(new Set())}>Clear</button>
                </div>
              ) : null}
              {printableDrafts.length && !workbenchOn ? (
                <p className="help-block">
                  {printableDrafts.length.toLocaleString('en-IN')} draft{printableDrafts.length === 1 ? '' : 's'} have asset tags and can be selected for QR print.
                </p>
              ) : null}
              {workbenchOn ? (
                <div className="table-responsive data-table-desktop draft-workbench">
                  <table className="table table-hover data-list-table">
                    <thead>
                      <tr>
                        <th>Draft</th>
                        <th>Serial</th>
                        <th>Asset tag</th>
                        <th>Company</th>
                        <th>Legal entity</th>
                        <th className="col-actions">Full form</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workbenchRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="cell-muted" style={{ textAlign: 'center', padding: '36px 12px' }}>
                            {workbenchBusy ? 'Loading drafts…' : 'No drafts'}
                          </td>
                        </tr>
                      ) : workbenchRows.map((row) => (
                        <tr key={row.id} className={row.dirty ? 'draft-workbench-row is-dirty' : 'draft-workbench-row'}>
                          <td>#{row.id}</td>
                          <td>
                            <input
                              className="form-control input-sm"
                              value={row.serial}
                              onChange={(e) => patchWorkbench(row.id, { serial: e.target.value })}
                              aria-label={`Serial for draft ${row.id}`}
                            />
                          </td>
                          <td>
                            <input
                              className="form-control input-sm"
                              value={row.asset_tag}
                              onChange={(e) => patchWorkbench(row.id, { asset_tag: e.target.value })}
                              aria-label={`Asset tag for draft ${row.id}`}
                            />
                          </td>
                          <td>
                            <select
                              className="form-control input-sm"
                              value={row.company_id}
                              onChange={(e) => {
                                const companyId = e.target.value
                                patchWorkbench(row.id, { company_id: companyId, legal_entity_id: '' })
                                void loadEntitiesForCompany(companyId)
                              }}
                              aria-label={`Company for draft ${row.id}`}
                            >
                              <option value="">— Company —</option>
                              {companies.map((c) => (
                                <option key={c.id} value={String(c.id)}>{c.text}</option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              className="form-control input-sm"
                              value={row.legal_entity_id}
                              onChange={(e) => patchWorkbench(row.id, { legal_entity_id: e.target.value })}
                              aria-label={`Legal entity for draft ${row.id}`}
                              disabled={!row.company_id}
                            >
                              <option value="">— Entity —</option>
                              {(entityOptions[row.company_id] || []).map((e) => (
                                <option key={e.id} value={String(e.id)}>
                                  {e.code ? `${e.code} · ${e.text}` : e.text}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="col-actions">
                            <Link to={`/hardware/create?draft=${row.id}`} className="btn btn-default btn-sm">Open</Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
              <div className="table-responsive data-table-desktop">
                <table className="table table-hover data-list-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>
                        <input
                          type="checkbox"
                          checked={printableDrafts.length > 0 && printableDrafts.every((d) => draftSelected.has(d.id))}
                          disabled={!printableDrafts.length}
                          onChange={() => {
                            const allOn = printableDrafts.every((d) => draftSelected.has(d.id))
                            if (allOn) {
                              setDraftSelected(new Set())
                              return
                            }
                            setDraftSelected(new Set(printableDrafts.map((d) => d.id)))
                          }}
                          aria-label="Select printable drafts"
                          title="Only drafts with an asset tag can be selected"
                        />
                      </th>
                      <th>Draft</th>
                      <th>Serial</th>
                      <th>Asset tag</th>
                      <th>Purchase Order Number</th>
                      <th>Updated</th>
                      <th>Created by</th>
                      <th className="col-actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draftRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="cell-muted" style={{ textAlign: 'center', padding: '36px 12px' }}>
                          {loading ? 'Loading…' : 'No drafts yet'}
                        </td>
                      </tr>
                    ) : draftRows.map((draft) => {
                      const printable = Boolean(String(draft.asset_tag || '').trim())
                      return (
                      <tr key={draft.id} className={draftSelected.has(draft.id) ? 'is-selected' : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={draftSelected.has(draft.id)}
                            disabled={!printable}
                            onChange={() => toggleDraftRow(draft.id, printable)}
                            aria-label={printable ? `Select draft ${draft.id}` : 'Assign an asset tag before selecting'}
                            title={printable ? 'Select for QR print' : 'Assign an asset tag before selecting'}
                          />
                        </td>
                        <td>
                          <Link to={`/hardware/create?draft=${draft.id}`} className="asset-tag-link">{draft.label}</Link>
                        </td>
                        <td>{draft.serial || <span className="cell-muted">—</span>}</td>
                        <td>{draft.asset_tag || <span className="cell-muted">—</span>}</td>
                        <td>{draft.order_number || <span className="cell-muted">—</span>}</td>
                        <td>{draft.updated_at ? new Date(draft.updated_at.replace(' ', 'T')).toLocaleString('en-IN') : '—'}</td>
                        <td>{draft.created_by_name || <span className="cell-muted">—</span>}</td>
                        <td className="col-actions">
                          <div className="row-actions">
                            <Link to={`/hardware/create?draft=${draft.id}`} className="btn btn-theme btn-sm">Continue</Link>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => {
                                if (!confirm('Delete this draft?')) return
                                void hardwareApi.discardDraft(draft.id).then(() => load()).catch((e: Error) => setError(e.message))
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              )}
            </>
          ) : (
          <>
          <div className="asset-toolbar">
          <div className="asset-toolbar-filters">
            <div className="search-inline">
              <i className="fas fa-search" aria-hidden />
              <input
                placeholder="Search tag, serial, model…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label="Search assets"
              />
            </div>

            <AppSelect
              className="filter-app-select"
              value={companyId}
              onChange={setCompanyId}
              searchable
              placeholder="All companies"
              options={[
                { value: '', label: 'All companies' },
                ...companies.map((c) => ({ value: String(c.id), label: c.text })),
              ]}
            />

            <AppSelect
              className="filter-app-select"
              value={locationId}
              onChange={setLocationId}
              searchable
              placeholder="All locations"
              options={[
                { value: '', label: 'All locations' },
                ...locations.map((l) => ({ value: String(l.id), label: l.text })),
              ]}
            />

            <AppSelect
              className="filter-app-select"
              value={registeredBy}
              onChange={setRegisteredBy}
              searchable
              placeholder="Registered by"
              options={[
                { value: '', label: 'All registrars' },
                ...registrars.map((user) => ({
                  value: String(user.id),
                  label: registrarName(user),
                  badge: user.count,
                })),
              ]}
            />

            <AssetPeriodPicker
              className="filter-period-picker"
              mode={period.mode}
              range={period.range}
              summaryLabel={period.summaryLabel}
              onChange={setPeriod}
            />

            {(companyId || locationId || search || statusFilter || assigneeFilter || registeredBy || period.range.from) && (
              <button
                type="button"
                className="btn btn-default btn-sm asset-toolbar-clear"
                onClick={() => {
                  setCompanyId('')
                  setLocationId('')
                  setSearch('')
                  setSearchInput('')
                  setStatusFilter('')
                  setAssigneeFilter('')
                  setRegisteredBy('')
                  setPeriod(getEmptyPeriodState())
                }}
              >
                Clear
              </button>
            )}
          </div>
          </div>

        {selectedCount > 0 && !draftsMode ? (
          <div className="bulk-bar bulk-bar--sticky" role="status">
            <span className="bulk-bar-count">
              <strong>[{selectedCount.toLocaleString('en-IN')} Assets Selected]</strong>
              {selectAllMatching ? ' · all matching' : ''}
            </span>
            {!selectAllMatching && total > selected.size ? (
              <button type="button" className="btn btn-default btn-sm" disabled={bulkBusy} onClick={() => { void selectEveryMatching() }}>
                Select all {total.toLocaleString('en-IN')}
              </button>
            ) : null}
            <button type="button" className="btn btn-theme btn-sm" disabled={bulkBusy} onClick={() => { void printSelected() }}>
              <i className="fas fa-print" /> Print Selected QR Labels
            </button>
            <button type="button" className="btn btn-default btn-sm" disabled={bulkBusy} onClick={() => { void exportSelected() }}>
              <i className="fas fa-download" /> Export selected
            </button>
            {statusType !== 'Deleted' ? (
              <button type="button" className="btn btn-danger btn-sm" disabled={bulkBusy} onClick={() => { void bulkDelete() }}>
                <i className="fas fa-trash" /> {bulkBusy ? 'Working…' : 'Delete selected'}
              </button>
            ) : null}
            <button type="button" className="btn btn-link btn-sm" onClick={clearSelection}>Clear</button>
          </div>
        ) : null}

        <div className="table-responsive data-table-desktop">
          <table className="table table-hover data-list-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>
                  <input
                    type="checkbox"
                    checked={headerChecked}
                    disabled={!rowIds.length}
                    onChange={togglePage}
                    aria-label="Select this page"
                  />
                </th>
                {visibleColumns.map((c) => (
                  <th key={c.key} className={c.key === 'actions' ? 'col-actions' : undefined}>
                    {c.key === 'status' ? (
                      <ThColumnFilter
                        label="Status"
                        value={statusFilter}
                        options={statusOptions}
                        onChange={setStatusFilter}
                        allLabel="All"
                      />
                    ) : c.key === 'assigned_to' ? (
                      <ThColumnFilter
                        label="Assigned To"
                        value={assigneeFilter}
                        options={assigneeOptions}
                        onChange={setAssigneeFilter}
                        allLabel="All"
                      />
                    ) : c.key === 'registered_by' ? (
                      <ThColumnFilter
                        label="Registered by"
                        value={registeredBy}
                        options={registrars.map((user) => ({
                          value: String(user.id),
                          label: registrarName(user),
                          badge: user.count,
                        }))}
                        onChange={setRegisteredBy}
                        allLabel="All"
                      />
                    ) : c.sortable ? (
                      <button type="button" className="th-sort" onClick={() => toggleSort(c.key)}>
                        {c.label}
                        {sort === c.key ? (order === 'asc' ? ' ↑' : ' ↓') : ''}
                      </button>
                    ) : c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={Math.max(visibleColumns.length + 1, 1)} className="cell-muted" style={{ textAlign: 'center', padding: '36px 12px' }}>
                    {loading ? 'Loading…' : 'No matching records found'}
                  </td>
                </tr>
              )}
              {rows.map((row, i) => {
                const id = Number(row.id)
                return (
                  <tr key={String(row.id ?? i)} className={selectAllMatching || selected.has(id) ? 'is-selected' : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectAllMatching || selected.has(id)}
                        onChange={() => toggleRow(id)}
                        aria-label={`Select ${String(row.asset_tag || id)}`}
                      />
                    </td>
                    {visibleColumns.map((c) => (
                      <td
                        key={c.key}
                        className={
                          c.key === 'actions' ? 'col-actions'
                            : c.key === 'company' ? 'col-company'
                              : c.key === 'location' ? 'col-location'
                                : undefined
                        }
                        title={c.key === 'company' || c.key === 'location' ? String(row[c.key] || '') : undefined}
                      >
                        {c.render ? c.render(row) : cell(row[c.key])}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="data-table-mobile" aria-label="Assets">
          {rows.length === 0 ? (
            <p className="text-muted data-card-empty">{loading ? 'Loading…' : 'No matching records found'}</p>
          ) : rows.map((row, i) => {
            const id = Number(row.id)
            const actionCol = visibleColumns.find((c) => c.key === 'actions')
            const bodyCols = visibleColumns.filter((c) => c.key !== 'actions')
            const titleCol = bodyCols.find((c) => c.key === 'asset_tag') || bodyCols[0]
            const metaCols = bodyCols.filter((c) => c !== titleCol)
            return (
              <article key={String(row.id ?? i)} className={`data-card${selectAllMatching || selected.has(id) ? ' is-selected' : ''}`}>
                <div className="data-card-top">
                  <input
                    type="checkbox"
                    checked={selectAllMatching || selected.has(id)}
                    onChange={() => toggleRow(id)}
                    aria-label={`Select ${String(row.asset_tag || id)}`}
                  />
                  <div className="data-card-title">
                    {titleCol?.render ? titleCol.render(row) : cell(row[titleCol?.key || 'asset_tag'])}
                  </div>
                </div>
                {metaCols.length > 0 ? (
                  <dl className="data-card-fields">
                    {metaCols.map((c) => (
                      <div key={c.key} className="data-card-field">
                        <dt>{c.label}</dt>
                        <dd>{c.render ? c.render(row) : cell(row[c.key])}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {actionCol ? (
                  <div className="data-card-actions">
                    {actionCol.render ? actionCol.render(row) : null}
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>

        <div className="pagination" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 12 }}>
          <button type="button" disabled={page <= 0} onClick={() => setPage(0)} title="First page">«</button>
          <button type="button" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Prev</button>
          {Array.from({ length: pageCount }, (_, i) => i)
            .filter((i) => i === 0 || i === pageCount - 1 || Math.abs(i - page) <= 2)
            .reduce<number[]>((acc, i) => {
              if (acc.length && i - acc[acc.length - 1] > 1) acc.push(-1)
              acc.push(i)
              return acc
            }, [])
            .map((i, idx) => (
              i < 0
                ? <span key={`gap-${idx}`} className="text-muted" style={{ padding: '0 4px' }}>…</span>
                : (
                  <button
                    key={i}
                    type="button"
                    className={i === page ? 'active jelly-option' : 'jelly-option'}
                    onClick={() => setPage(i)}
                  >
                    {i === page ? <JellyPill group={pageJelly} radius={12} className="jelly-fill-theme" quick /> : null}
                    {i + 1}
                  </button>
                )
            ))}
          <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
          <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(pageCount - 1)} title="Last page">»</button>
          <span className="text-muted" style={{ padding: '0 8px', alignSelf: 'center' }}>
            {total === 0 ? '0 items' : `${page * pageSize + 1}–${Math.min(total, (page + 1) * pageSize)} of ${total}`}
          </span>
        </div>
          </>
          )}
      </Box>
    </AppLayout>
  )
}
