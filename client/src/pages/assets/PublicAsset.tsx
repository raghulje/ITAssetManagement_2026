import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getStorageBase } from '../../api/baseUrl'
import { api, ApiError, consultantsApi, internsApi, labelCodesApi, mastersApi, type SelectOption } from '../../api/client'
import { employeesApi } from '../../api/employees'
import { AppSelect, Field } from '../../components/ui'
import { DomainSelect } from '../../components/DomainSelect'
import { useAuth } from '../../api/AuthContext'
import { defaultDomainCode, type DomainCode } from '../../lib/domainScope'
import { useToast } from '../../components/Toast'
import { beginRefexOneSso } from '../../utils/loginNext'
import QrAssetCapturePanel, {
  firstPackStatus,
  isAppleManufacturer,
  MIN_SIDE_PHOTOS,
  stagedUploadMeta,
  uploadQrCapture,
  type StagedCapture,
} from '../../components/QrAssetCapturePanel'

type AcceptanceProbe = {
  pending: boolean
  acceptance_id?: number | null
  asset_id?: number
  asset_tag?: string
  asset_name?: string | null
  serial?: string | null
  model?: string | null
  status?: string
  custodian?: string | null
  create_on_accept?: boolean
}

type PublicAsset = {
  registered?: boolean
  id?: number
  asset_tag?: string
  old_asset_tag?: string | null
  name?: string | null
  serial?: string | null
  model?: string | null
  model_number?: string | null
  manufacturer?: string | null
  status?: string | null
  company?: string | null
  department?: string | null
  location?: string | null
  map_latitude?: number | null
  map_longitude?: number | null
  map_address?: string | null
  supplier?: string | null
  purchase_date?: string | null
  purchase_cost?: number | string | null
  order_number?: string | null
  po_number?: string | null
  grn_number?: string | null
  invoice_number?: string | null
  invoice_date?: string | null
  registered_by?: { id?: number; name?: string | null; email?: string | null; username?: string | null } | null
  registered_at?: string | null
  warranty_months?: number | null
  asset_eol_date?: string | null
  notes?: string | null
  assigned_to?: { id?: number; name?: string; type?: string } | null
  last_checkout?: string | null
  last_checkin?: string | null
  last_audit_date?: string | null
  next_audit_date?: string | null
  label_printed_at?: string | null
  last_agent_sync_at?: string | null
  agent_hostname?: string | null
  public_url?: string
  qr_image_url?: string | null
  barcode_image_url?: string | null
  token?: string
  code?: string
  kind?: string
}

type AssigneeKind = 'employee' | 'user' | 'consultant' | 'intern'

function ScanAssignee({
  token,
  assigned,
  onSaved,
}: {
  token: string
  assigned: { id?: number; name?: string; type?: string } | null | undefined
  onSaved: () => void
}) {
  const toast = useToast()
  const currentKind: AssigneeKind = assigned?.type === 'user' || assigned?.type === 'consultant' || assigned?.type === 'intern'
    ? assigned.type
    : 'employee'
  const [kind, setKind] = useState<AssigneeKind>(currentKind)
  const [value, setValue] = useState(assigned?.type === currentKind && assigned.id != null ? String(assigned.id) : '')
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<{ value: string; label: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const next: AssigneeKind = assigned?.type === 'user' || assigned?.type === 'consultant' || assigned?.type === 'intern' ? assigned.type : 'employee'
    setKind(next)
    setValue(assigned?.type === next && assigned.id != null ? String(assigned.id) : '')
  }, [assigned?.id, assigned?.type])

  useEffect(() => {
    let cancelled = false
    const load = kind === 'employee'
      ? employeesApi.selectlist(query || undefined).then((r) => r.results || [])
      : kind === 'user'
        ? api<{ results: { id: number; text: string }[] }>(`/users/selectlist${query ? `?search=${encodeURIComponent(query)}` : ''}`).then((r) => r.results || [])
        : kind === 'consultant'
          ? consultantsApi.selectlist(query || undefined).then((r) => r.results || [])
          : internsApi.selectlist(query || undefined).then((r) => r.results || [])
    load.then((rows) => {
      if (cancelled) return
      const mapped = rows.map((o) => ({ value: String(o.id), label: o.text }))
      const current = assigned?.type === kind && assigned.id != null
        ? [{ value: String(assigned.id), label: assigned.name || String(assigned.id) }]
        : []
      const rest = mapped.filter((o) => o.value !== current[0]?.value)
      setOptions([...current, ...rest])
    }).catch(() => {
      if (!cancelled) setOptions([])
    })
    return () => { cancelled = true }
  }, [kind, query, assigned?.id, assigned?.type, assigned?.name])

  const save = (clear = false) => {
    setBusy(true)
    setError('')
    api(`/public/assets/${encodeURIComponent(token)}/assign`, {
      method: 'POST',
      json: clear ? { assigned_to: null } : { assigned_type: kind, assigned_to: Number(value) },
    }).then(() => {
      toast.success(clear ? 'Assignment cleared' : 'Asset assigned')
      onSaved()
    }).catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }

  const otherAssignment = assigned?.name && assigned.type && !['employee', 'user', 'consultant', 'intern'].includes(assigned.type)
    ? assigned.name
    : null

  return (
    <div className="public-asset-assign">
      {otherAssignment ? <p className="public-asset-field-value">Currently {otherAssignment}</p> : null}
      <div className="public-asset-assign-kinds">
        {([
          ['employee', 'Employee'],
          ['user', 'App user'],
          ['consultant', 'Consultant'],
          ['intern', 'Intern'],
        ] as const).map(([k, label]) => (
          <label key={k} className="radio">
            <input
              type="radio"
              name="assignee-kind"
              checked={kind === k}
              onChange={() => {
                setKind(k)
                setValue(assigned?.type === k && assigned.id != null ? String(assigned.id) : '')
                setQuery('')
              }}
            />{' '}
            {label}
          </label>
        ))}
      </div>
      <AppSelect
        value={value}
        onChange={setValue}
        searchable
        options={options}
        onSearch={setQuery}
        placeholder={kind === 'employee' ? 'Search employee…' : kind === 'user' ? 'Search app user…' : kind === 'consultant' ? 'Search consultant…' : 'Search intern…'}
        searchPlaceholder="Type a name or ID…"
      />
      {error ? <p className="text-danger">{error}</p> : null}
      <div className="public-asset-assign-actions">
        <button type="button" className="btn btn-theme btn-sm" disabled={busy || !value} onClick={() => save(false)}>
          {busy ? 'Saving…' : 'Assign'}
        </button>
        {assigned?.id ? (
          <button type="button" className="btn btn-default btn-sm" disabled={busy} onClick={() => save(true)}>Clear</button>
        ) : null}
      </div>
    </div>
  )
}

function DetailField({ label, value }: { label: string; value: unknown }) {
  const text = value == null || value === '' ? '—' : String(value)
  return (
    <div className="public-asset-field">
      <span className="public-asset-field-label">{label}</span>
      <span className="public-asset-field-value" title={text}>{text}</span>
    </div>
  )
}

function LabelRegisterForm({
  token,
  code,
  onDone,
  onSubmitted,
}: {
  token: string
  code: string
  onDone: () => void
  onSubmitted: () => void
}) {
  const toast = useToast()
  const { domainScope, activeDomain } = useAuth()
  const [domain, setDomain] = useState<DomainCode>(activeDomain || defaultDomainCode(domainScope))
  const [companyId, setCompanyId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [modelId, setModelId] = useState('')
  const [statusId, setStatusId] = useState('')
  const [locationId, setLocationId] = useState('')
  const [serial, setSerial] = useState('')
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [companies, setCompanies] = useState<SelectOption[]>([])
  const [types, setTypes] = useState<SelectOption[]>([])
  const [models, setModels] = useState<Array<SelectOption & { manufacturer_name?: string | null }>>([])
  const [statuses, setStatuses] = useState<SelectOption[]>([])
  const [locations, setLocations] = useState<SelectOption[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [staged, setStaged] = useState<StagedCapture[]>([])
  const [done, setDone] = useState(false)
  const selectedModel = models.find((row) => String(row.id) === modelId)
  const manufacturerName = selectedModel?.manufacturer_name || ''
  const licenseRequired = !isAppleManufacturer(manufacturerName)

  useEffect(() => {
    Promise.all([
      mastersApi.companies(),
      mastersApi.assetTypes(undefined, domain),
      mastersApi.statuslabels(),
      mastersApi.locations(),
    ]).then(([c, t, s, l]) => {
      setCompanies(c.results || [])
      setTypes(t.results || [])
      setStatuses(s.results || [])
      setLocations(l.results || [])
      if (!companyId && c.results?.[0]) setCompanyId(String(c.results[0].id))
      if (!statusId && s.results?.[0]) setStatusId(String(s.results[0].id))
      if (!categoryId) {
        const laptop = t.results?.find((x) => /laptop/i.test(x.text)) || t.results?.[0]
        if (laptop) setCategoryId(String(laptop.id))
      }
    }).catch(() => undefined)
  }, [domain])

  useEffect(() => {
    if (!categoryId) {
      setModels([])
      return
    }
    mastersApi.models(undefined, categoryId)
      .then((m) => {
        const rows = m.results || []
        setModels(rows)
        setModelId((prev) => (prev && rows.some((r) => String(r.id) === prev) ? prev : ''))
      })
      .catch(() => setModels([]))
  }, [categoryId])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!modelId || !statusId || !companyId) {
      setError('Company, asset type/model, and status are required')
      return
    }
    if (!serial.trim()) {
      setError('Serial number is required')
      return
    }
    const pack = firstPackStatus(staged, { licenseRequired })
    if (!pack.sidesOk) {
      setError(`Capture all sides — at least ${MIN_SIDE_PHOTOS} photos are required`)
      return
    }
    if (!pack.serialOk) {
      setError('A photo of the serial number is required')
      return
    }
    if (!pack.licenseOk) {
      setError('A photo of the Windows license key is required')
      return
    }
    if (!pack.videoOk) {
      setError('A 10-second video is required')
      return
    }
    setBusy(true)
    setError('')
    try {
      await labelCodesApi.register(token, {
        domain,
        company_id: Number(companyId),
        category_id: Number(categoryId) || undefined,
        model_id: Number(modelId),
        status_id: Number(statusId),
        rtd_location_id: locationId ? Number(locationId) : null,
        location_id: locationId ? Number(locationId) : null,
        serial: serial.trim(),
        name: name.trim() || null,
        notes: notes.trim() || null,
      })
      const failed: string[] = []
      for (const item of staged) {
        try {
          await uploadQrCapture(token, item.file, item.kind, stagedUploadMeta(item))
        } catch {
          failed.push(item.kind)
        }
      }
      staged.forEach((item) => URL.revokeObjectURL(item.previewUrl))
      if (failed.length) {
        toast.success(`Registered ${code}`)
        setError(`Asset saved, but ${failed.length} capture(s) failed to upload. Add the remaining photos/video on this page.`)
        onDone()
        return
      }
      toast.success(`Registered ${code} with ${staged.length} capture(s)`)
      setDone(true)
      onSubmitted()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Register failed')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="callout callout-success">
        <p>Successfully submitted</p>
      </div>
    )
  }

  return (
    <form className="form-horizontal" onSubmit={(e) => { void submit(e) }}>
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      <p className="help-block">
        First-time registration: enter the serial number, capture all sides (min {MIN_SIDE_PHOTOS} photos), photograph the serial{licenseRequired ? ' and the Windows license key' : ''}, and record a 10-second video. Submit stores everything on this asset.
      </p>
      <DomainSelect value={domain} onChange={setDomain} allowed={domainScope.codes} required />
      <Field label="Company" required>
        <AppSelect
          value={companyId}
          onChange={setCompanyId}
          required
          searchable
          options={companies.map((o) => ({ value: String(o.id), label: o.text }))}
        />
      </Field>
      <Field label="Asset type" required>
        <AppSelect
          value={categoryId}
          onChange={(v) => { setCategoryId(v); setModelId('') }}
          required
          searchable
          options={types.map((o) => ({ value: String(o.id), label: o.text }))}
        />
      </Field>
      <Field label="Model" required>
        <AppSelect
          value={modelId}
          onChange={setModelId}
          required
          searchable
          placeholder="Select model…"
          options={models.map((o) => ({ value: String(o.id), label: o.text }))}
        />
      </Field>
      <Field label="Status" required>
        <AppSelect
          value={statusId}
          onChange={setStatusId}
          required
          options={statuses.map((o) => ({ value: String(o.id), label: o.text }))}
        />
      </Field>
      <Field label="Location">
        <AppSelect
          value={locationId}
          onChange={setLocationId}
          searchable
          placeholder="Optional"
          options={[{ value: '', label: '— None —' }, ...locations.map((o) => ({ value: String(o.id), label: o.text }))]}
        />
      </Field>
      <Field label="Serial" required>
        <input
          className="form-control"
          value={serial}
          onChange={(e) => setSerial(e.target.value.toUpperCase())}
          required
          placeholder="As printed on the asset"
          style={{ textTransform: 'uppercase' }}
          autoCapitalize="characters"
        />
      </Field>
      <Field label="Name">
        <input className="form-control" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Notes">
        <textarea className="form-control" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <QrAssetCapturePanel
        token={token}
        assetTag={code}
        staged
        stagedItems={staged}
        onStagedChange={setStaged}
        submitBusy={busy}
        manufacturer={manufacturerName}
      />
      <div className="form-actions">
        <button type="submit" className="btn btn-theme" disabled={busy}>
          {busy ? 'Saving…' : 'Submit registration'}
        </button>
      </div>
    </form>
  )
}

function GateCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="public-asset-page">
      <div className="public-asset-card">
        <header className="public-asset-header">
          <div>
            <p className="public-asset-brand">Refex · Asset Management</p>
            <h1>{title}</h1>
          </div>
        </header>
        {children}
      </div>
    </div>
  )
}

function DeliveryReceiptPanel({
  token,
  probe,
  onDone,
}: {
  token: string
  probe: AcceptanceProbe
  onDone: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  const [photoData, setPhotoData] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const drawing = useRef(false)

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current
    if (!c) return null
    const rect = c.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current
    const ctx = c?.getContext('2d')
    const p = point(e)
    if (!c || !ctx || !p) return
    drawing.current = true
    c.setPointerCapture(e.pointerId)
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return
    const ctx = canvasRef.current?.getContext('2d')
    const p = point(e)
    if (!ctx || !p) return
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
  }

  const onPointerUp = () => { drawing.current = false }

  const clearSig = () => {
    const c = canvasRef.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
  }

  const onPhoto = async (file: File | null) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPhotoData(String(reader.result || ''))
    reader.readAsDataURL(file)
  }

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      const signature = canvasRef.current?.toDataURL('image/png')
      await api(`/public/assets/${encodeURIComponent(token)}/accept`, {
        method: 'POST',
        json: {
          note: 'Delivery accepted via QR',
          signature_output: signature,
          photo_output: photoData || undefined,
        },
      })
      setDone(true)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Acceptance failed')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="delivery-receipt is-done">
        <h2>Accepted</h2>
        <p>Thanks — delivery receipt saved for {probe.asset_tag}.</p>
      </div>
    )
  }

  return (
    <div className="delivery-receipt">
      <p className="public-asset-brand">Refex · Delivery receipt</p>
      <h1>{probe.asset_tag || 'Asset'}</h1>
      <p className="public-asset-subtitle">Confirm you received this device</p>
      <div className="public-asset-grid" style={{ marginBottom: 16 }}>
        <DetailField label="Name" value={probe.asset_name} />
        <DetailField label="Model" value={probe.model} />
        <DetailField label="Serial" value={probe.serial} />
        <DetailField label="Custodian" value={probe.custodian} />
        <DetailField label="Status" value={probe.status || 'Assigned · unaccepted'} />
      </div>
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      <label className="delivery-label">Sign here</label>
      <canvas
        ref={canvasRef}
        className="delivery-canvas"
        width={640}
        height={200}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <div className="delivery-actions">
        <button type="button" className="btn btn-default" onClick={clearSig}>Clear signature</button>
        <button type="button" className="btn btn-default" onClick={() => photoRef.current?.click()}>
          {photoData ? 'Retake photo' : 'Optional photo'}
        </button>
        <input
          ref={photoRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => { void onPhoto(e.target.files?.[0] || null) }}
        />
      </div>
      {photoData ? <img className="delivery-photo" src={photoData} alt="Proof photo" /> : null}
      <button type="button" className="btn btn-theme delivery-confirm" disabled={busy} onClick={() => { void confirm() }}>
        {busy ? 'Saving…' : 'Confirm Acceptance'}
      </button>
    </div>
  )
}

export default function PublicAsset() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { user, can, loading: authLoading, isItAssetManager } = useAuth()
  const [asset, setAsset] = useState<PublicAsset | null>(null)
  const [blank, setBlank] = useState<PublicAsset | null>(null)
  const [acceptance, setAcceptance] = useState<AcceptanceProbe | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [redirecting, setRedirecting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  const finishAndGoHome = () => {
    setSubmitted(true)
    window.setTimeout(() => navigate('/', { replace: true }), 1500)
  }

  const loadManagerView = () => {
    if (!token) return
    setLoading(true)
    setForbidden(false)
    api<PublicAsset>(`/public/assets/${encodeURIComponent(token)}`)
      .then((data) => {
        if (data?.registered === false) {
          setBlank(data)
          setAsset(null)
        } else {
          setAsset(data)
          setBlank(null)
        }
        setError('')
      })
      .catch((e: Error) => {
        setAsset(null)
        setBlank(null)
        if (e instanceof ApiError && e.status === 401) {
          setRedirecting(true)
          void beginRefexOneSso(`/asset/${token}`)
          return
        }
        if (e instanceof ApiError && e.status === 403) {
          setForbidden(true)
          setError('')
          return
        }
        setError(e.message || 'Asset not found')
      })
      .finally(() => setLoading(false))
  }

  const load = () => {
    if (isItAssetManager) loadManagerView()
  }

  useEffect(() => {
    if (!token || authLoading) return
    let cancelled = false
    setLoading(true)
    setForbidden(false)
    setRedirecting(false)
    api<AcceptanceProbe>(`/public/assets/${encodeURIComponent(token)}/acceptance`)
      .then((probe) => {
        if (cancelled) return
        if (probe?.pending) {
          setAcceptance(probe)
          setLoading(false)
          return
        }
        setAcceptance(null)
        if (!user) {
          // No pending receipt and not signed in — ask for SSO only if they need the full ITAM view.
          setRedirecting(true)
          void beginRefexOneSso(`/asset/${token}`)
          return
        }
        if (!isItAssetManager) {
          setForbidden(true)
          setLoading(false)
          return
        }
        loadManagerView()
      })
      .catch(() => {
        if (cancelled) return
        setAcceptance(null)
        if (!user) {
          setRedirecting(true)
          void beginRefexOneSso(`/asset/${token}`)
          return
        }
        if (!isItAssetManager) {
          setForbidden(true)
          setLoading(false)
          return
        }
        loadManagerView()
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, user, authLoading, isItAssetManager])

  if (submitted) {
    return (
      <GateCard title="Successfully submitted">
        <p>Successfully submitted</p>
        <p className="text-muted">Returning to the home page…</p>
      </GateCard>
    )
  }

  if (authLoading || loading || redirecting) {
    return (
      <GateCard title={redirecting ? 'Signing in' : 'Loading'}>
        <p className="text-muted">
          {redirecting ? 'Redirecting to RefexOne to sign in…' : 'Loading…'}
        </p>
      </GateCard>
    )
  }

  if (acceptance?.pending && token) {
    return (
      <div className="public-asset-page">
        <div className="public-asset-card">
          <DeliveryReceiptPanel
            token={token}
            probe={acceptance}
            onDone={() => setAcceptance({ ...acceptance, pending: false })}
          />
          {isItAssetManager ? (
            <button type="button" className="btn btn-default btn-sm" style={{ marginTop: 12 }} onClick={loadManagerView}>
              Open full ITAM view
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  if (forbidden) {
    return (
      <GateCard title="Access denied">
        <p className="public-asset-subtitle">Only IT Asset Managers can view full scanned asset details.</p>
        <p className="text-muted">There is no pending delivery acceptance on this QR right now.</p>
      </GateCard>
    )
  }

  if (blank) {
    const qrSrc = blank.qr_image_url
      ? (blank.qr_image_url.startsWith('http') ? blank.qr_image_url : `${getStorageBase()}${blank.qr_image_url}`)
      : null
    const canRegister = Boolean(user && can('assets.create'))
    return (
      <div className="public-asset-page">
        <div className="public-asset-card">
          <header className="public-asset-header">
            <div>
              <p className="public-asset-brand">Refex · Asset Management</p>
              <h1>{blank.code}</h1>
              <p className="public-asset-subtitle">Blank label — not registered yet</p>
            </div>
            {qrSrc ? <img className="public-asset-qr" src={qrSrc} alt={blank.code} /> : null}
          </header>
          {canRegister ? (
            <LabelRegisterForm
              token={String(blank.token || token)}
              code={String(blank.code)}
              onDone={load}
              onSubmitted={finishAndGoHome}
            />
          ) : (
            <p className="text-muted">This sticker is unused. You need permission to create assets to register it.</p>
          )}
        </div>
      </div>
    )
  }

  if (!asset) {
    return (
      <div className="public-asset-page">
        <div className="public-asset-card">
          <h1>Asset not found</h1>
          <p className="text-muted">Token: {token}</p>
          {error ? <p className="text-danger">{error}</p> : null}
        </div>
      </div>
    )
  }

  const qrSrc = asset.qr_image_url
    ? (asset.qr_image_url.startsWith('http') ? asset.qr_image_url : `${getStorageBase()}${asset.qr_image_url}`)
    : null

  return (
    <div className="public-asset-page">
      <div className="public-asset-card">
        <header className="public-asset-header">
          <div>
            <p className="public-asset-brand">Refex · Asset Management</p>
            <h1>{asset.asset_tag}</h1>
            <p className="public-asset-subtitle">{asset.name || asset.model || 'Asset details'}</p>
          </div>
          {qrSrc ? (
            <img className="public-asset-qr" src={qrSrc} alt={`QR for ${asset.asset_tag}`} />
          ) : null}
        </header>

        <div className="public-asset-grid">
          <DetailField label="Asset Tag" value={asset.asset_tag} />
          <DetailField label="Old Asset Tag" value={asset.old_asset_tag} />
          <DetailField label="Name" value={asset.name} />
          <DetailField label="Serial" value={asset.serial} />
          <DetailField label="Model" value={[asset.model, asset.model_number].filter(Boolean).join(' · ')} />
          <DetailField label="Manufacturer" value={asset.manufacturer} />
          <DetailField label="Status" value={asset.status} />
          <div className="public-asset-field public-asset-field-wide">
            <span className="public-asset-field-label">Assigned To</span>
            <ScanAssignee token={token || ''} assigned={asset.assigned_to} onSaved={load} />
          </div>
          <DetailField label="Company" value={asset.company} />
          <DetailField label="Department" value={asset.department} />
          <DetailField label="Location" value={asset.location} />
          {asset.map_latitude != null && asset.map_longitude != null ? (
            <DetailField
              label="Map pin"
              value={`${asset.map_address || ''} · Lat ${Number(asset.map_latitude).toFixed(6)}, Lng ${Number(asset.map_longitude).toFixed(6)}`}
            />
          ) : null}
          <DetailField label="Supplier" value={asset.supplier} />
          <DetailField label="Purchase Order Number" value={asset.po_number || asset.order_number} />
          <DetailField label="GRN Number" value={asset.grn_number} />
          <DetailField label="Invoice Number" value={asset.invoice_number} />
          <DetailField label="Invoice Date" value={asset.invoice_date} />
          <DetailField
            label="Registered by"
            value={asset.registered_by
              ? [asset.registered_by.name, asset.registered_by.email, asset.registered_by.id != null ? `User #${asset.registered_by.id}` : '']
                .filter(Boolean)
                .join(' · ')
              : null}
          />
          <DetailField label="Purchase Date" value={asset.purchase_date} />
          <DetailField label="Purchase Cost" value={asset.purchase_cost} />
          <DetailField label="Warranty (months)" value={asset.warranty_months} />
          <DetailField label="EOL Date" value={asset.asset_eol_date} />
          <DetailField label="Last Checkout" value={asset.last_checkout} />
          <DetailField label="Last Checkin" value={asset.last_checkin} />
          <DetailField label="Label Printed" value={asset.label_printed_at} />
          <DetailField label="Agent Hostname" value={asset.agent_hostname} />
          <DetailField label="Last Agent Sync" value={asset.last_agent_sync_at} />
        </div>

        {asset.notes ? (
          <div className="public-asset-notes">
            <strong>Notes</strong>
            <p>{asset.notes}</p>
          </div>
        ) : null}

        {token ? (
          <>
            {asset.id ? (
              <p className="help-block">
                After submit, photos and video appear on the asset record.{' '}
                <Link to={`/hardware/${asset.id}?tab=captures`}>Open Captures tab</Link>
              </p>
            ) : null}
            <QrAssetCapturePanel
              token={token}
              assetTag={String(asset.asset_tag || token)}
              assetId={asset.id}
              manufacturer={asset.manufacturer}
              onSubmitted={finishAndGoHome}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}
