import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import AppLayout from '../../layout/AppLayout'
import { AppSelect, Box, EmployeeSelect, Field } from '../../components/ui'
import { consultantsApi, hardwareApi, internsApi, mastersApi, usersApi, type SelectOption } from '../../api/client'
import { useToast } from '../../components/Toast'
import { TAG_CHECKOUT_HIGHLIGHT, highlightTagField } from '../../components/mascot/tagFormDrive'

const tagAssignOnce = new Set<string>()

function useAssetReturnPath(assetId: string | number) {
  const [params] = useSearchParams()
  const fromEmployeeId = params.get('from') === 'employee' ? params.get('employee_id') : null
  const returnQs = useMemo(() => {
    if (!fromEmployeeId) return ''
    return `?from=employee&employee_id=${encodeURIComponent(fromEmployeeId)}`
  }, [fromEmployeeId])
  const assetPath = `/hardware/${assetId}${returnQs}`
  const afterActionPath = fromEmployeeId ? `/employees/${fromEmployeeId}` : assetPath
  return { returnQs, assetPath, afterActionPath, fromEmployeeId }
}

export function AssetCheckout() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const [params] = useSearchParams()
  const { returnQs, assetPath, afterActionPath } = useAssetReturnPath(id || '')
  const tagType = params.get('tag_type') || ''
  const tagId = params.get('tag_id') || ''
  const tagLabel = params.get('tag_label') || ''
  const tagApply = params.get('tag_apply') === '1'
  const [asset, setAsset] = useState<Record<string, unknown> | null>(null)
  const [targetType, setTargetType] = useState('employee')
  const [targetId, setTargetId] = useState('')
  const [note, setNote] = useState('')
  const [userOpts, setUserOpts] = useState<SelectOption[]>([])
  const [consultantOpts, setConsultantOpts] = useState<SelectOption[]>([])
  const [internOpts, setInternOpts] = useState<SelectOption[]>([])
  const [locationOpts, setLocationOpts] = useState<SelectOption[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    hardwareApi.get(id).then(setAsset).catch(() => setAsset(null))
  }, [id])

  useEffect(() => {
    usersApi.list({ limit: 100 })
      .then((r) => {
        const rows = r.rows.map((u) => ({
          id: Number(u.id),
          text: String(u.name || `${u.first_name || ''} ${u.last_name || ''}`.trim()),
        }))
        if (tagType === 'user' && tagId && tagLabel && !rows.some((row) => String(row.id) === tagId)) {
          rows.unshift({ id: Number(tagId), text: tagLabel })
        }
        setUserOpts(rows)
      })
      .catch(() => setUserOpts([]))
    mastersApi.locations()
      .then((r) => setLocationOpts(r.results || []))
      .catch(() => setLocationOpts([]))
    consultantsApi.selectlist()
      .then((r) => setConsultantOpts(r.results || []))
      .catch(() => setConsultantOpts([]))
    internsApi.selectlist()
      .then((r) => setInternOpts(r.results || []))
      .catch(() => setInternOpts([]))
  }, [tagId, tagLabel, tagType])

  useEffect(() => {
    if (!tagId || !['employee', 'user', 'consultant', 'intern'].includes(tagType)) return
    setTargetType(tagType)
    setTargetId(tagId)
    if (!tagLabel) return
    if (tagType === 'consultant') {
      setConsultantOpts((curr) => curr.some((row) => String(row.id) === tagId) ? curr : [{ id: Number(tagId), text: tagLabel }, ...curr])
    }
    if (tagType === 'intern') {
      setInternOpts((curr) => curr.some((row) => String(row.id) === tagId) ? curr : [{ id: Number(tagId), text: tagLabel }, ...curr])
    }
  }, [tagId, tagLabel, tagType])

  useEffect(() => {
    if (!tagApply || !asset) return
    const assetId = Number(asset.id || id)
    const assetTag = String(asset.asset_tag || '')
    const key = `${assetId}:${tagType}:${tagId}`
    const already = asset.assigned_to as { id?: number; name?: string } | null
    const allowed = Boolean((asset.available_actions as { checkout?: boolean } | undefined)?.checkout)
    if (already) {
      if (!tagAssignOnce.has(key)) {
        tagAssignOnce.add(key)
        window.dispatchEvent(new CustomEvent('tag-assign-result', {
          detail: { ok: false, message: `${assetTag} is already assigned to ${String(already.name || 'someone')}.` },
        }))
      }
      return
    }
    if (!allowed || !tagId || targetId !== tagId) return
    highlightTagField('assign_to', 1200)
    window.setTimeout(() => highlightTagField('assign_submit', 900), 500)
    const timer = window.setTimeout(async () => {
      if (tagAssignOnce.has(key)) return
      tagAssignOnce.add(key)
      setBusy(true)
      try {
        const body: Record<string, unknown> = { checkout_to_type: tagType }
        if (tagType === 'employee') body.assigned_employee = Number(tagId)
        if (tagType === 'user') body.assigned_user = Number(tagId)
        if (tagType === 'consultant' || tagType === 'intern') body.assigned_to = Number(tagId)
        await hardwareApi.checkout(assetId, body)
        toast.success('Asset assigned')
        window.dispatchEvent(new CustomEvent('tag-assign-result', { detail: { ok: true } }))
        navigate(`/hardware/${assetId}`)
      } catch (err) {
        tagAssignOnce.delete(key)
        const message = err instanceof Error ? err.message : 'Assign failed'
        setError(message)
        window.dispatchEvent(new CustomEvent('tag-assign-result', { detail: { ok: false, message } }))
      } finally {
        setBusy(false)
      }
    }, 1400)
    return () => window.clearTimeout(timer)
  }, [asset, id, navigate, tagApply, tagId, tagType, targetId, toast])

  useEffect(() => {
    const onHighlight = (event: Event) => {
      const fields = (event as CustomEvent<{ fields?: string[] }>).detail?.fields || []
      fields.forEach((field, index) => {
        window.setTimeout(() => highlightTagField(field, 1000), index * 350)
      })
    }
    window.addEventListener(TAG_CHECKOUT_HIGHLIGHT, onHighlight as EventListener)
    return () => window.removeEventListener(TAG_CHECKOUT_HIGHLIGHT, onHighlight as EventListener)
  }, [])

  if (!asset) {
    return (
      <AppLayout title="Assign Asset">
        <Box title="Assign"><p className="text-muted">Loading…</p></Box>
      </AppLayout>
    )
  }

  const assetId = Number(asset.id || id)
  const assetTag = String(asset.asset_tag || '')
  const modelName = typeof asset.model === 'object' && asset.model
    ? String((asset.model as { name?: string }).name || '')
    : String(asset.model || '')
  const alreadyAssigned = asset.assigned_to as { id?: number; name?: string } | null
  const canCheckout = Boolean((asset.available_actions as { checkout?: boolean } | undefined)?.checkout)

  if (alreadyAssigned) {
    const who = String(alreadyAssigned.name || alreadyAssigned.id || 'someone')
    return (
      <AppLayout title="Assign Asset" subtitle={assetTag}>
        <div className="callout callout-warning">
          <p>
            This asset is already assigned to <strong>{who}</strong>.
            Unassign it first before assigning to someone else.
          </p>
        </div>
        <Link to={`/hardware/${assetId}/checkin${returnQs}`} className="btn btn-primary">Unassign</Link>{' '}
        <Link to={assetPath} className="btn btn-default">Back to asset</Link>
      </AppLayout>
    )
  }

  if (!canCheckout) {
    return (
      <AppLayout title="Assign Asset" subtitle={assetTag}>
        <div className="callout callout-warning">
          <p>This asset cannot be assigned in its current status. Set it to In Stock (Ready to Assign) first.</p>
        </div>
        <Link to={assetPath} className="btn btn-default">Back to asset</Link>
      </AppLayout>
    )
  }

  return (
    <AppLayout title="Assign Asset" subtitle={assetTag}>
      <div className="row">
        <div className="col-md-7">
          <Box title={`Asset Tag ${assetTag}`} type="primary">
            {error && <div className="callout callout-danger"><p>{error}</p></div>}
            <form
              className={`form-horizontal${tagApply ? ' tag-cobrowse-target' : ''}`}
              onSubmit={async (e) => {
                e.preventDefault()
                setError('')
                if (!targetId) {
                  setError('Select who to assign this asset to')
                  return
                }
                setBusy(true)
                try {
                  const body: Record<string, unknown> = { checkout_to_type: targetType }
                  if (targetType === 'employee') body.assigned_employee = Number(targetId)
                  if (targetType === 'user') body.assigned_user = Number(targetId)
                  if (targetType === 'consultant' || targetType === 'intern') body.assigned_to = Number(targetId)
                  if (targetType === 'location') body.assigned_location = Number(targetId)
                  if (targetType === 'asset') body.assigned_asset = Number(targetId)
                  if (note.trim()) body.note = note.trim()
                  await hardwareApi.checkout(assetId, body)
                  toast.success('Asset assigned')
                  navigate(afterActionPath)
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Assign failed')
                } finally {
                  setBusy(false)
                }
              }}
            >
              <div className="form-group">
                <label className="control-label">Model</label>
                <div className="form-control-wrap">
                  <p className="form-control-static" style={{ paddingTop: 7 }}>{modelName || '—'}</p>
                </div>
              </div>
              <Field label="Assign to" required tagField="assign_to">
                <div style={{ display: 'flex', gap: 16, marginBottom: 8, flexWrap: 'wrap' }}>
                  {([
                    ['employee', 'Employee'],
                    ['user', 'App user'],
                    ['consultant', 'Consultant'],
                    ['intern', 'Intern'],
                    ['location', 'Location'],
                  ] as const).map(([t, label]) => (
                    <label key={t} className="radio">
                      <input
                        type="radio"
                        name="type"
                        checked={targetType === t}
                        onChange={() => {
                          setTargetType(t)
                          setTargetId('')
                        }}
                      />{' '}
                      {label}
                    </label>
                  ))}
                </div>
                {targetType === 'employee' ? (
                  <EmployeeSelect
                    value={targetId}
                    onChange={setTargetId}
                    required
                  />
                ) : (
                  <AppSelect
                    value={targetId}
                    onChange={setTargetId}
                    required
                    searchable
                    placeholder={
                      targetType === 'user' ? 'Search user…'
                        : targetType === 'consultant' ? 'Search consultant…'
                          : targetType === 'intern' ? 'Search intern…'
                            : 'Search office, floor or space…'
                    }
                    searchPlaceholder={
                      targetType === 'user' ? 'Type a user name…'
                        : targetType === 'consultant' ? 'Type a name or CON-00000001…'
                          : targetType === 'intern' ? 'Type a name or INT-00000001…'
                            : 'Type office, floor or cabin…'
                    }
                    onSearch={targetType === 'location' ? (q) => {
                      mastersApi.locations(q)
                        .then((r) => setLocationOpts(r.results || []))
                        .catch(() => undefined)
                    } : targetType === 'consultant' ? (q) => {
                      consultantsApi.selectlist(q)
                        .then((r) => setConsultantOpts(r.results || []))
                        .catch(() => undefined)
                    } : targetType === 'intern' ? (q) => {
                      internsApi.selectlist(q)
                        .then((r) => setInternOpts(r.results || []))
                        .catch(() => undefined)
                    } : undefined}
                    options={(targetType === 'user' ? userOpts : targetType === 'consultant' ? consultantOpts : targetType === 'intern' ? internOpts : locationOpts)
                      .map((o) => ({ value: String(o.id), label: o.text }))}
                  />
                )}
              </Field>
              <Field label="Notes" tagField="assign_note">
                <textarea
                  className="form-control"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional assignment note"
                  rows={3}
                />
              </Field>
              <div className="form-actions" data-tag-field="assign_submit" data-testid="asset-form-assign_submit">
                <button type="submit" className="btn btn-theme" disabled={busy}>
                  {busy ? 'Assigning…' : 'Assign'}
                </button>
                <Link to={assetPath} className="btn btn-default">Cancel</Link>
              </div>
            </form>
          </Box>
        </div>
        <div className="col-md-5">
          <div className="callout callout-info">
            <h4>Assign Tip</h4>
            <p>Employees come from the HRMS directory and are the same in IT and Admin. Locations show the full path (office · floor · cabin/seat) so Floor 1 is not ambiguous. Tag room fixtures to a cabin; assign laptops and phones to the occupant.</p>
          </div>
        </div>
      </div>
    </AppLayout>
  )
}

export function AssetCheckin() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { assetPath, afterActionPath } = useAssetReturnPath(id || '')
  const [asset, setAsset] = useState<Record<string, unknown> | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    hardwareApi.get(id).then(setAsset).catch(() => setAsset(null))
  }, [id])

  if (!asset) {
    return (
      <AppLayout title="Unassign Asset">
        <Box title="Unassign"><p className="text-muted">Loading…</p></Box>
      </AppLayout>
    )
  }

  const assetId = Number(asset.id || id)
  const assetTag = String(asset.asset_tag || '')
  const assigned = asset.assigned_to as { name?: string } | string | null
  const assignedName = typeof assigned === 'object' && assigned ? assigned.name : assigned

  return (
    <AppLayout title="Unassign Asset" subtitle={assetTag}>
      <div className="col-md-7" style={{ padding: 0 }}>
        <Box title={`Unassign ${assetTag}`} type="primary">
          {error && <div className="callout callout-danger"><p>{error}</p></div>}
          <form
            className="form-horizontal"
            onSubmit={async (e) => {
              e.preventDefault()
              setError('')
              if (!reason.trim()) {
                setError('Reason is required to unassign')
                return
              }
              setBusy(true)
              try {
                await hardwareApi.checkin(assetId, { status_id: 1, reason: reason.trim() })
                toast.success('Asset unassigned')
                navigate(afterActionPath)
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unassign failed')
              } finally {
                setBusy(false)
              }
            }}
          >
            <p>Currently assigned to: <strong>{String(assignedName || '—')}</strong></p>
            <Field label="Reason" required>
              <textarea
                className="form-control"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this asset being unassigned?"
                rows={3}
                required
              />
              <span className="help-block">Stored on both the asset and employee history.</span>
            </Field>
            <div className="form-actions">
              <button type="submit" className="btn btn-theme" disabled={busy}>
                {busy ? 'Unassigning…' : 'Unassign'}
              </button>
              <Link to={assetPath} className="btn btn-default">Cancel</Link>
            </div>
          </form>
        </Box>
      </div>
    </AppLayout>
  )
}
