import { useEffect, useMemo, useRef, useState } from 'react'
import { JellyPill, useJellyGroup } from '../../components/motion/jelly'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import AppLayout from '../../layout/AppLayout'
import { DateField, EmployeeSelect, Field, FileInput, PageForm } from '../../components/ui'
import { MasterSelect, masterPayloadId } from '../../components/MasterSelect'
import { CompanyEntityFields } from '../../components/CompanyEntityFields'
import AssetAttachments, {
  uploadAssetFile,
  type PendingAttachment,
  type PoParseResult,
} from '../../components/AssetAttachments'
import PoDetailsAttach from '../../components/PoDetailsAttach'
import AssetReceivedCondition, {
  type PendingReceivedImage,
} from '../../components/AssetReceivedCondition'
import LocationMapPicker, { type MapLocationValue } from '../../components/LocationMapPicker'
import { hardwareApi, mastersApi, type SelectOption } from '../../api/client'
import { assetImageSrc, getApiBase } from '../../api/baseUrl'
import { useToast } from '../../components/Toast'
import { useAuth } from '../../api/AuthContext'
import { DomainSelect } from '../../components/DomainSelect'
import { defaultDomainCode } from '../../lib/domainScope'

type FormState = {
  company_id: string
  legal_entity_id: string
  department_id: string
  asset_tag: string
  old_asset_tag: string
  serial: string
  category_id: string
  manufacturer_id: string
  model_id: string
  status_id: string
  rtd_location_id: string
  map_latitude: string
  map_longitude: string
  map_address: string
  supplier_id: string
  purchase_date: string
  purchase_cost: string
  order_number: string
  warranty_months: string
  amc_enabled: string
  amc_period: string
  amc_start: string
  amc_end: string
  asset_eol_date: string
  notes: string
  received_condition: string
  assign_employee_id: string
  domain: string
  processor: string
  ram: string
  storage: string
  os: string
  mac_address: string
  ip_address: string
  color: string
  material: string
  spec_condition: string
}

const empty: FormState = {
  company_id: '',
  legal_entity_id: '',
  department_id: '',
  asset_tag: '',
  old_asset_tag: '',
  serial: '',
  category_id: '',
  manufacturer_id: '',
  model_id: '',
  status_id: '',
  rtd_location_id: '',
  map_latitude: '',
  map_longitude: '',
  map_address: '',
  supplier_id: '',
  purchase_date: '',
  purchase_cost: '',
  order_number: '',
  warranty_months: '12',
  amc_enabled: 'no',
  amc_period: 'annual',
  amc_start: '',
  amc_end: '',
  asset_eol_date: '',
  notes: '',
  received_condition: '',
  assign_employee_id: '',
  domain: 'it',
  processor: '',
  ram: '',
  storage: '',
  os: '',
  mac_address: '',
  ip_address: '',
  color: '',
  material: '',
  spec_condition: '',
}

function nestId(v: unknown): string {
  if (v == null || v === '') return ''
  if (typeof v === 'object' && v && 'id' in v) return String((v as { id: number }).id ?? '')
  return String(v)
}

function amcEndDate(start: string) {
  const [year, month, day] = start.split('-').map(Number)
  if (!year || !month || !day) return ''
  const date = new Date(year, month - 1, day)
  date.setFullYear(date.getFullYear() + 1)
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function amcDurationYears(start: string, end: string) {
  if (!start || !end || end < start) return ''
  const [sy, sm, sd] = start.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  if (!sy || !sm || !sd || !ey || !em || !ed) return ''
  const startDate = new Date(sy, sm - 1, sd)
  const endDate = new Date(ey, em - 1, ed)
  const years = ey - sy
  const anniversary = new Date(sy + years, sm - 1, sd)
  if (endDate.getTime() === anniversary.getTime()) {
    return years === 1 ? '1 year' : `${years} years`
  }
  const days = Math.round((endDate.getTime() - startDate.getTime()) / 86400000)
  const value = Math.round((days / 365.25) * 10) / 10
  return value === 1 ? '1 year' : `${value} years`
}

function dateVal(v: unknown): string {
  if (v == null || v === '') return ''
  if (typeof v === 'object' && v && 'date' in v) return String((v as { date: string }).date || '').slice(0, 10)
  return String(v).slice(0, 10)
}

export default function AssetForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const toast = useToast()
  const { domainScope, activeDomain } = useAuth()
  const isEdit = Boolean(id)
  const fromEmployeeId = params.get('from') === 'employee' ? params.get('employee_id') : null
  const returnQs = useMemo(() => {
    if (!fromEmployeeId) return ''
    return `?from=employee&employee_id=${encodeURIComponent(fromEmployeeId)}`
  }, [fromEmployeeId])
  const assetReturnPath = id
    ? (fromEmployeeId ? `/employees/${fromEmployeeId}` : `/hardware/${id}${returnQs}`)
    : '/hardware'
  const [tab, setTab] = useState<'details' | 'attachments'>('details')
  const tabJelly = useJellyGroup('asset-form')
  const [form, setForm] = useState<FormState>({
    ...empty,
    domain: activeDomain || defaultDomainCode(domainScope),
  })
  const [error, setError] = useState('')
  const [serialClash, setSerialClash] = useState<{ id: number; asset_tag: string; name?: string | null } | null>(null)
  const [loadedSerial, setLoadedSerial] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(isEdit)
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([])
  const [imagePath, setImagePath] = useState<string | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [pendingImage, setPendingImage] = useState<File | null>(null)
  const [pendingImagePreview, setPendingImagePreview] = useState<string | null>(null)
  const [imageBusy, setImageBusy] = useState(false)
  const [imageMsg, setImageMsg] = useState('')
  const [pendingReceived, setPendingReceived] = useState<PendingReceivedImage[]>([])
  const [draftNote, setDraftNote] = useState('')
  const [draftTouched, setDraftTouched] = useState(false)
  const touchedRef = useRef(false)
  const draftIdRef = useRef<number | null>(params.get('draft') ? Number(params.get('draft')) : null)
  const initialDraftId = useRef(params.get('draft'))
  const formRef = useRef(form)
  formRef.current = form
  const lastSavedRef = useRef('')
  const aliveRef = useRef(true)
  const saveChain = useRef<Promise<void>>(Promise.resolve())

  const markDraftTouched = () => {
    touchedRef.current = true
    setDraftTouched(true)
  }

  const [companies, setCompanies] = useState<SelectOption[]>([])
  const [departments, setDepartments] = useState<SelectOption[]>([])
  const [locations, setLocations] = useState<SelectOption[]>([])
  const [assetTypes, setAssetTypes] = useState<SelectOption[]>([])
  const [manufacturers, setManufacturers] = useState<SelectOption[]>([])
  const [models, setModels] = useState<SelectOption[]>([])
  const [loadedOfficeId, setLoadedOfficeId] = useState('')
  const [statuses, setStatuses] = useState<SelectOption[]>([])
  const [suppliers, setSuppliers] = useState<SelectOption[]>([])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const edit = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    markDraftTouched()
    set(key, value)
  }

  useEffect(() => {
    Promise.all([
      mastersApi.companies(),
      mastersApi.departments(),
      mastersApi.locations(),
      mastersApi.assetTypes(undefined, form.domain || defaultDomainCode(domainScope)),
      mastersApi.manufacturers(),
      mastersApi.statuslabels(),
      mastersApi.suppliers(),
    ])
      .then(([c, d, l, types, mfr, s, sup]) => {
        setCompanies(c.results || [])
        setDepartments(d.results || [])
        setLocations(l.results || [])
        setAssetTypes(types.results || [])
        setManufacturers(mfr.results || [])
        setStatuses(s.results || [])
        setSuppliers(sup.results || [])
        if (!isEdit) {
          const defaultType = types.results?.find((t) => /laptop/i.test(t.text)) || types.results?.[0]
          setForm((f) => ({
            ...f,
            company_id: f.company_id || (c.results?.[0] ? String(c.results[0].id) : ''),
            department_id: f.department_id || '',
            rtd_location_id: f.rtd_location_id || (l.results?.[0] ? String(l.results[0].id) : ''),
            category_id: f.category_id || (defaultType ? String(defaultType.id) : ''),
            status_id: f.status_id || String(
              s.results?.find((o) => /^in stock$/i.test(o.text))?.id
              || s.results?.[0]?.id
              || '',
            ),
          }))
        }
      })
      .catch((e: Error) => setError(e.message))
  }, [isEdit])

  useEffect(() => {
    if (form.domain !== 'it') {
      setSerialClash(null)
      return
    }
    const serial = form.serial.trim()
    if (!serial || (isEdit && serial === loadedSerial)) {
      setSerialClash(null)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      hardwareApi.serialCheck(serial, isEdit && id ? Number(id) : undefined)
        .then((r) => {
          if (cancelled) return
          setSerialClash(r.taken && r.asset ? r.asset : null)
        })
        .catch(() => {
          if (!cancelled) setSerialClash(null)
        })
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [form.serial, form.domain, isEdit, id, loadedSerial])

  const seenDomain = useRef<string | null>(null)
  useEffect(() => {
    let cancelled = false
    const domain = form.domain || defaultDomainCode(domainScope)
    const previous = seenDomain.current
    seenDomain.current = domain
    const switched = previous != null && previous !== domain
    mastersApi
      .assetTypes(undefined, domain)
      .then((types) => {
        if (cancelled) return
        setAssetTypes(types.results || [])
        if (!isEdit && switched) {
          const defaultType = types.results?.find((t) => /laptop/i.test(t.text)) || types.results?.[0]
          setForm((f) => ({
            ...f,
            category_id: defaultType ? String(defaultType.id) : '',
            model_id: '',
          }))
        }
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [form.domain, isEdit, domainScope])

  // Models for the selected asset type (Laptop / Desktop / …)
  useEffect(() => {
    if (!form.category_id) {
      setModels([])
      return
    }
    let cancelled = false
    mastersApi
      .models(undefined, form.category_id)
      .then((m) => {
        if (cancelled) return
        const rows = m.results || []
        setModels(rows)
        setForm((f) => {
          if (f.model_id && rows.some((r) => String(r.id) === String(f.model_id))) return f
          return { ...f, model_id: '' }
        })
      })
      .catch(() => {
        if (!cancelled) setModels([])
      })
    return () => { cancelled = true }
  }, [form.category_id])

  useEffect(() => {
    if (!id) return
    setLoading(true)
    hardwareApi
      .get(id)
      .then((a) => {
        const serial = String(a.serial || '').toUpperCase()
        setLoadedSerial(serial)
        setForm({
          company_id: nestId(a.company),
          legal_entity_id: nestId(a.legal_entity),
          department_id: nestId(a.department),
          asset_tag: String(a.asset_tag || ''),
          old_asset_tag: String(a.old_asset_tag || ''),
          serial,
          category_id: nestId(a.category),
          manufacturer_id: nestId(a.manufacturer),
          model_id: nestId(a.model),
          status_id: nestId(a.status),
          rtd_location_id: nestId(a.rtd_location) || nestId(a.location),
          map_latitude: a.map_latitude != null && a.map_latitude !== '' ? String(a.map_latitude) : '',
          map_longitude: a.map_longitude != null && a.map_longitude !== '' ? String(a.map_longitude) : '',
          map_address: String(a.map_address || ''),
          supplier_id: nestId(a.supplier),
          purchase_date: dateVal(a.purchase_date),
          purchase_cost: a.purchase_cost != null ? String(a.purchase_cost) : '',
          order_number: String(a.order_number || ''),
          warranty_months: a.warranty_months != null ? String(a.warranty_months) : '12',
          amc_enabled: a.amc_enabled ? 'yes' : 'no',
          amc_period: 'annual',
          amc_start: dateVal(a.amc_start),
          amc_end: dateVal(a.amc_end),
          asset_eol_date: dateVal(a.asset_eol_date),
          notes: String(a.notes || ''),
          received_condition: String(a.received_condition || ''),
          assign_employee_id: '',
          domain: String((a.domain as { code?: string } | null)?.code || defaultDomainCode(domainScope)),
          processor: String((a.domain_attrs as Record<string, string> | null)?.processor || ''),
          ram: String((a.domain_attrs as Record<string, string> | null)?.ram || ''),
          storage: String((a.domain_attrs as Record<string, string> | null)?.storage || ''),
          os: String((a.domain_attrs as Record<string, string> | null)?.os || ''),
          mac_address: String((a.domain_attrs as Record<string, string> | null)?.mac_address || ''),
          ip_address: String((a.domain_attrs as Record<string, string> | null)?.ip_address || ''),
          color: String((a.domain_attrs as Record<string, string> | null)?.color || ''),
          material: String((a.domain_attrs as Record<string, string> | null)?.material || ''),
          spec_condition: String((a.domain_attrs as Record<string, string> | null)?.condition || ''),
        })
        setLoadedOfficeId(nestId(a.rtd_location) || nestId(a.location))
        setImagePath(a.image ? String(a.image) : null)
        setImageUrl(a.image_url ? String(a.image_url) : null)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [id])

  // Preview auto-generated tag when creating (company/entity + asset type)
  useEffect(() => {
    if (isEdit) return
    const companyId = form.company_id
    const legalEntityId = form.legal_entity_id
    const categoryId = form.category_id
    if (!categoryId || (!companyId && !legalEntityId)) {
      setForm((f) => (f.asset_tag ? { ...f, asset_tag: '' } : f))
      return
    }
    let cancelled = false
    const t = window.setTimeout(() => {
      hardwareApi
        .nextTag({
          company_id: companyId || undefined,
          legal_entity_id: legalEntityId || undefined,
          category_id: categoryId,
        })
        .then((r) => {
          if (cancelled) return
          const tag = String((r as { asset_tag?: string }).asset_tag || '')
          setForm((f) => ({ ...f, asset_tag: tag }))
        })
        .catch(() => {
          if (!cancelled) setForm((f) => ({ ...f, asset_tag: '' }))
        })
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [isEdit, form.company_id, form.legal_entity_id, form.category_id])

  useEffect(() => {
    if (!pendingImage) {
      setPendingImagePreview(null)
      return
    }
    const url = URL.createObjectURL(pendingImage)
    setPendingImagePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [pendingImage])

  const uploadImage = async (file: File, assetId: string | number = id || '') => {
    if (!assetId) return
    setImageBusy(true)
    setImageMsg('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const t = localStorage.getItem('refex_token')
      const res = await fetch(`${getApiBase()}/hardware/${assetId}/files?kind=image`, {
        method: 'POST',
        headers: t ? { Authorization: `Bearer ${t}` } : {},
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error((data.messages || []).join(', ') || 'Upload failed')
      const a = await hardwareApi.get(assetId)
      setImagePath(a.image ? String(a.image) : null)
      setImageUrl(a.image_url ? String(a.image_url) : (data?.payload?.url ? String(data.payload.url) : null))
      setPendingImage(null)
      setImageMsg('Image uploaded')
      toast.success('Image uploaded')
    } catch (e) {
      setImageMsg(e instanceof Error ? e.message : 'Upload failed')
      toast.error(e instanceof Error ? e.message : 'Upload failed')
      throw e
    } finally {
      setImageBusy(false)
    }
  }

  const onPickImage = (f: File | null) => {
    markDraftTouched()
    if (!f) return
    if (isEdit && id) {
      void uploadImage(f)
      return
    }
    setPendingImage(f)
    setImageMsg(`${f.name} queued — will upload when you create the asset`)
  }

  const saveDraftNow = (snapshot: FormState) => {
    if (isEdit || !touchedRef.current) return
    const key = JSON.stringify(snapshot)
    if (key === lastSavedRef.current) return
    saveChain.current = saveChain.current.then(async () => {
      if (key === lastSavedRef.current || !touchedRef.current) return
      try {
        const saved = await hardwareApi.saveDraft({
          id: draftIdRef.current,
          domain: snapshot.domain || 'it',
          payload: snapshot,
        })
        draftIdRef.current = saved.id
        lastSavedRef.current = key
        if (aliveRef.current) {
          setDraftNote('Draft saved. Chosen files stay only while this page is open.')
          if (!initialDraftId.current) {
            initialDraftId.current = String(saved.id)
            const next = new URLSearchParams(window.location.search)
            next.set('draft', String(saved.id))
            navigate(`/hardware/create?${next.toString()}`, { replace: true })
          }
        }
      } catch {
        if (aliveRef.current) setDraftNote('Could not save the draft.')
      }
    }).catch(() => undefined)
  }

  useEffect(() => {
    if (isEdit) return
    const draftId = initialDraftId.current
    if (!draftId) return
    let cancelled = false
    hardwareApi.draft(draftId)
      .then((row) => {
        if (cancelled) return
        draftIdRef.current = row.id
        const payload = row.payload || {}
        setForm((current) => {
          const next = { ...current }
          for (const key of Object.keys(empty) as (keyof FormState)[]) {
            if (payload[key] != null) next[key] = String(payload[key])
          }
          return next
        })
        setDraftNote('Draft restored. Files are not kept in the draft, so choose them again if you still want to attach them.')
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message || 'Could not open this draft')
      })
    return () => { cancelled = true }
  }, [isEdit])

  useEffect(() => {
    if (isEdit || !draftTouched) return
    const timer = window.setTimeout(() => saveDraftNow(form), 700)
    return () => window.clearTimeout(timer)
  }, [form, draftTouched, isEdit])

  useEffect(() => {
    if (isEdit) return
    aliveRef.current = true
    const flush = () => saveDraftNow(formRef.current)
    window.addEventListener('pagehide', flush)
    return () => {
      aliveRef.current = false
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [isEdit])

  const applyPoExtracted = async (parsed: PoParseResult) => {
    markDraftTouched()
    const targetsFilled = Boolean(
      form.supplier_id
      || form.purchase_date
      || form.purchase_cost
      || form.order_number
      || (form.warranty_months && form.warranty_months !== '12'),
    )
    if (targetsFilled) {
      const ok = window.confirm(
        'Some purchase fields already have values. Replace them with values from the PO?',
      )
      if (!ok) return
    }

    let supplierId = parsed.supplier_id != null ? String(parsed.supplier_id) : ''
    if (!supplierId && parsed.supplier_name && parsed.create_suggested) {
      const create = window.confirm(
        `Supplier “${parsed.supplier_name}” was not found in Masters.\n\nCreate it now and select it?`,
      )
      if (create) {
        try {
          const res = await mastersApi.createSupplier({ name: parsed.supplier_name })
          const created = masterPayloadId(res, parsed.supplier_name)
          supplierId = String(created.id)
          const list = await mastersApi.suppliers()
          setSuppliers(list.results || [])
          if (!list.results?.some((s) => String(s.id) === supplierId)) {
            setSuppliers((prev) => [...prev, created])
          }
          toast.success(`Supplier “${parsed.supplier_name}” created`)
        } catch (e) {
          toast.error(e instanceof Error ? e.message : 'Could not create supplier')
        }
      }
    } else if (!supplierId && parsed.supplier_name) {
      toast.error(`Supplier “${parsed.supplier_name}” not matched — add under Masters → Suppliers`)
    }

    const filled: string[] = []
    setForm((f) => {
      const next = { ...f }
      if (supplierId) {
        next.supplier_id = supplierId
        filled.push('Supplier')
      }
      if (parsed.purchase_date) {
        next.purchase_date = parsed.purchase_date
        filled.push('Purchase Date')
      }
      if (parsed.purchase_cost != null) {
        next.purchase_cost = String(parsed.purchase_cost)
        filled.push('Purchase Cost')
      }
      if (parsed.order_number) {
        next.order_number = parsed.order_number
        filled.push('Purchase Order Number')
      }
      if (parsed.warranty_months != null) {
        next.warranty_months = String(parsed.warranty_months)
        filled.push('Warranty')
      }
      return next
    })

    if (tab !== 'details') setTab('details')
    if (filled.length) {
      toast.success(`Filled from PO: ${filled.join(', ')}`)
    } else {
      toast.error('Could not read purchase fields from this PO — enter them manually')
    }
    if (parsed.warnings?.length) {
      setError(parsed.warnings.slice(0, 3).join(' · '))
    }
  }

  const submit = async () => {
    setError('')
    if (!form.category_id || !form.manufacturer_id || !form.model_id || !form.status_id) {
      setError('Asset type, manufacturer, model, and status are required')
      setTab('details')
      return
    }
    if (!isEdit && !form.company_id && !form.legal_entity_id) {
      setError('Company or legal entity is required to generate the asset tag')
      setTab('details')
      return
    }
    const cost = Number(form.purchase_cost)
    if (!form.purchase_cost.trim() || !Number.isFinite(cost) || cost <= 0) {
      setError('Purchase Cost (INR) is required')
      setTab('details')
      return
    }
    if (!isEdit && (form.domain || 'it') === 'it' && form.serial.trim()) {
      try {
        const clash = await hardwareApi.serialCheck(form.serial.trim())
        if (clash.taken && clash.asset) {
          setSerialClash(clash.asset)
          setError(`Serial ${form.serial.trim()} is already on ${clash.asset.asset_tag}. Save is blocked.`)
          setTab('details')
          return
        }
      } catch {
        // The server still rejects a duplicate serial if this check cannot run.
      }
    }
    if ((form.domain || 'it') === 'it' && form.amc_enabled === 'yes') {
      if (!form.amc_start || !form.amc_end) {
        setError('Enter the AMC start date and end date')
        return
      }
      if (form.amc_end < form.amc_start) {
        setError('AMC end date must be on or after the start date')
        return
      }
    }
    if (isEdit && (form.domain || 'it') === 'it' && serialClash) {
      setError(`Serial ${form.serial.trim()} is already on ${serialClash.asset_tag}. Save is blocked.`)
      setTab('details')
      return
    }
    setBusy(true)
    try {
      const body: Record<string, unknown> = {
        serial: form.serial || null,
        category_id: form.category_id ? Number(form.category_id) : null,
        manufacturer_id: form.manufacturer_id ? Number(form.manufacturer_id) : null,
        model_id: Number(form.model_id),
        status_id: Number(form.status_id),
        company_id: form.company_id ? Number(form.company_id) : null,
        legal_entity_id: form.legal_entity_id ? Number(form.legal_entity_id) : null,
        department_id: form.department_id ? Number(form.department_id) : null,
        rtd_location_id: form.rtd_location_id ? Number(form.rtd_location_id) : null,
        ...(!isEdit || form.rtd_location_id !== loadedOfficeId
          ? {
              location_id: form.rtd_location_id ? Number(form.rtd_location_id) : null,
              location_text: null,
            }
          : {}),
        map_latitude: form.map_latitude ? Number(form.map_latitude) : null,
        map_longitude: form.map_longitude ? Number(form.map_longitude) : null,
        map_address: form.map_address.trim() || null,
        supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
        purchase_date: form.purchase_date || null,
        purchase_cost: form.purchase_cost ? Number(form.purchase_cost) : null,
        order_number: form.order_number || null,
        warranty_months: form.warranty_months ? Number(form.warranty_months) : null,
        amc_enabled: form.domain === 'it' && form.amc_enabled === 'yes',
        amc_period: form.domain === 'it' && form.amc_enabled === 'yes' ? 'annual' : null,
        amc_start: form.domain === 'it' && form.amc_enabled === 'yes' ? form.amc_start : null,
        amc_end: form.domain === 'it' && form.amc_enabled === 'yes' ? form.amc_end : null,
        asset_eol_date: form.asset_eol_date || null,
        notes: form.notes || null,
        received_condition: form.received_condition.trim() || null,
        old_asset_tag: form.old_asset_tag.trim() || null,
        domain: form.domain || defaultDomainCode(domainScope),
        domain_attrs: form.domain === 'admin'
          ? { color: form.color, material: form.material, condition: form.spec_condition }
          : {
            processor: form.processor,
            ram: form.ram,
            storage: form.storage,
            os: form.os,
            mac_address: form.mac_address,
            ip_address: form.ip_address,
          },
      }

      if (isEdit && id) {
        await hardwareApi.update(id, body)
        toast.success('Asset updated')
        navigate(fromEmployeeId ? `/employees/${fromEmployeeId}` : `/hardware/${id}${returnQs}`)
        return
      }

      const created = await hardwareApi.create(body) as {
        payload?: { id?: number }
        id?: number
      }
      const newId = Number(created.payload?.id || created.id)
      if (newId && form.assign_employee_id) {
        await hardwareApi.checkout(newId, {
          checkout_to_type: 'employee',
          assigned_employee: Number(form.assign_employee_id),
        })
      }
      if (newId && pendingFiles.length) {
        for (const p of pendingFiles) {
          await uploadAssetFile(newId, p.file, p.kind)
        }
      }
      if (newId && pendingImage) {
        try {
          await uploadImage(pendingImage, newId)
        } catch {
          toast.error('Asset created, but image upload failed — use Edit to retry')
        }
      }
      if (newId && pendingReceived.length) {
        try {
          for (const p of pendingReceived) {
            await uploadAssetFile(newId, p.file, 'received')
          }
        } catch {
          toast.error('Asset created, but some received-condition photos failed — use Edit to retry')
        }
      }
      toast.success(form.assign_employee_id ? 'Asset created and assigned' : 'Asset created')
      if (draftIdRef.current) {
        const draftId = draftIdRef.current
        touchedRef.current = false
        lastSavedRef.current = JSON.stringify(formRef.current)
        await hardwareApi.discardDraft(draftId).catch(() => undefined)
        draftIdRef.current = null
      }
      navigate(newId ? `/hardware/${newId}` : '/hardware')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <AppLayout title={isEdit ? 'Update Asset' : 'Create Asset'}>
        <p className="text-muted">Loading…</p>
      </AppLayout>
    )
  }

  return (
    <AppLayout title={isEdit ? 'Update Asset' : 'Create Asset'} subtitle="Company, department & location masters">
      {error ? <div className="callout callout-danger"><p>{error}</p></div> : null}
      {!isEdit && draftNote ? <p className="help-block">{draftNote}</p> : null}

      {isEdit ? (
      <div className="nav-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'details'}
          className={tab === 'details' ? 'active jelly-option' : 'jelly-option'}
          onClick={() => setTab('details')}
        >
          {tab === 'details' ? <JellyPill group={tabJelly} radius={10} className="jelly-fill-theme" /> : null}
          Details
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'attachments'}
          className={tab === 'attachments' ? 'active jelly-option' : 'jelly-option'}
          onClick={() => setTab('attachments')}
        >
          {tab === 'attachments' ? <JellyPill group={tabJelly} radius={10} className="jelly-fill-theme" /> : null}
          Attachments
        </button>
      </div>
      ) : null}

      {(!isEdit || tab === 'details') && (
        <PageForm
          cancelTo={isEdit ? assetReturnPath : '/hardware'}
          onSubmit={() => { void submit() }}
          submitLabel={busy ? 'Saving…' : isEdit ? 'Update' : 'Create'}
          submitDisabled={busy}
        >
          <DomainSelect
            value={form.domain}
            allowed={domainScope.codes}
            onChange={(code) => edit('domain', code)}
            required
          />

          <CompanyEntityFields
            required
            companyId={form.company_id}
            legalEntityId={form.legal_entity_id}
            companies={companies}
            onCompaniesChange={setCompanies}
            onCompanyChange={(v) => edit('company_id', v)}
            onLegalEntityChange={(v) => set('legal_entity_id', v)}
            onLegalEntityTouched={markDraftTouched}
          />

          <MasterSelect
            label="Department"
            value={form.department_id}
            options={departments}
            onChange={(v) => edit('department_id', v)}
            onOptionsChange={setDepartments}
            emptyLabel="— Select department —"
            help="From HRMS department names, or add manually"
            create={async (name) => {
              const res = await mastersApi.createDepartment({
                name,
                company_id: form.company_id ? Number(form.company_id) : null,
              })
              return masterPayloadId(res, name)
            }}
          />

          <MasterSelect
            label="Default Location"
            required
            value={form.rtd_location_id}
            options={locations}
            onChange={(v) => edit('rtd_location_id', v)}
            onOptionsChange={setLocations}
            allowEmpty={false}
            emptyLabel="Select location…"
            help="Shows office · floor · cabin/seat. Pick the exact space, not just Floor 1."
            create={async (name) => {
              const res = await mastersApi.createLocation({
                name,
                company_id: form.company_id ? Number(form.company_id) : null,
              })
              return masterPayloadId(res, name)
            }}
          />

          <Field label="Map location (optional)" full>
            <LocationMapPicker
              value={{
                latitude: form.map_latitude ? Number(form.map_latitude) : null,
                longitude: form.map_longitude ? Number(form.map_longitude) : null,
                address: form.map_address,
              }}
              onChange={(next: MapLocationValue) => {
                markDraftTouched()
                setForm((f) => ({
                  ...f,
                  map_latitude: next.latitude != null ? String(next.latitude) : '',
                  map_longitude: next.longitude != null ? String(next.longitude) : '',
                  map_address: next.address || '',
                }))
              }}
            />
            <span className="help-block">
              Pin a precise place with Google Maps — shown only when a pin is set.
            </span>
          </Field>

          <MasterSelect
            label="Asset type"
            required
            value={form.category_id}
            options={assetTypes}
            onChange={(v) => {
              edit('category_id', v)
              set('model_id', '')
            }}
            onOptionsChange={setAssetTypes}
            allowEmpty={false}
            emptyLabel="Select type…"
            help="Laptop, Desktop, Landline phone… Add types under Masters → Asset types."
            create={async (name) => {
              const res = await mastersApi.createCategory({
                name,
                category_type: 'asset',
                domain: form.domain || defaultDomainCode(domainScope),
              })
              return masterPayloadId(res, name)
            }}
          />

          <MasterSelect
            label="Manufacturer"
            required
            value={form.manufacturer_id}
            options={manufacturers}
            onChange={(v) => edit('manufacturer_id', v)}
            onOptionsChange={setManufacturers}
            allowEmpty={false}
            emptyLabel="Select manufacturer…"
            help="Who made it — HP, Lenovo, Apple, BEETEL… Add more under Masters → Manufacturers."
            create={async (name) => {
              const res = await mastersApi.createManufacturer({ name })
              return masterPayloadId(res, name)
            }}
          />

          <Field label="Asset Tag">
            <input
              className="form-control"
              value={form.asset_tag || (isEdit ? '' : 'Select company & asset type…')}
              readOnly
              disabled
            />
            <p className="help-block" style={{ marginBottom: 0 }}>
              {isEdit
                ? 'Auto-generated — not editable'
                : 'Auto-generated from company/entity + asset type + FY + sequence (e.g. MEMF-LAPTOP-2026-27-0001)'}
            </p>
          </Field>

          <Field label="Old Asset Tag">
            <input
              className="form-control"
              value={form.old_asset_tag}
              onChange={(e) => edit('old_asset_tag', e.target.value)}
              placeholder="Previous / imported tag"
            />
            <p className="help-block" style={{ marginBottom: 0 }}>
              Legacy tag from import or previous system (optional)
            </p>
          </Field>

          <Field label="Serial">
            <input
              className="form-control"
              value={form.serial}
              onChange={(e) => edit('serial', e.target.value.toUpperCase())}
              style={{ textTransform: 'uppercase' }}
              autoCapitalize="characters"
              aria-invalid={serialClash ? true : undefined}
            />
            {form.domain === 'it' && serialClash ? (
              <p className="help-block serial-clash" style={{ marginBottom: 0 }}>
                <span className="count-badge">Duplicate</span>
                {' '}Already on{' '}
                <Link to={`/hardware/${serialClash.id}`}>{serialClash.asset_tag}</Link>
                {serialClash.name ? ` (${serialClash.name})` : ''}. Save is blocked.
              </p>
            ) : null}
          </Field>

          {form.domain === 'admin' ? (
            <>
              <Field label="Color">
                <input className="form-control" value={form.color} onChange={(e) => edit('color', e.target.value)} />
              </Field>
              <Field label="Material">
                <input className="form-control" value={form.material} onChange={(e) => edit('material', e.target.value)} />
              </Field>
              <Field label="Condition">
                <input className="form-control" value={form.spec_condition} onChange={(e) => edit('spec_condition', e.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Processor">
                <input className="form-control" value={form.processor} onChange={(e) => edit('processor', e.target.value)} />
              </Field>
              <Field label="RAM">
                <input className="form-control" value={form.ram} onChange={(e) => edit('ram', e.target.value)} />
              </Field>
              <Field label="Storage">
                <input className="form-control" value={form.storage} onChange={(e) => edit('storage', e.target.value)} />
              </Field>
              <Field label="Operating System">
                <input className="form-control" value={form.os} onChange={(e) => edit('os', e.target.value)} />
              </Field>
              <Field label="MAC Address">
                <input className="form-control" value={form.mac_address} onChange={(e) => edit('mac_address', e.target.value)} />
              </Field>
              <Field label="IP Address">
                <input className="form-control" value={form.ip_address} onChange={(e) => edit('ip_address', e.target.value)} />
              </Field>
            </>
          )}

          <MasterSelect
            label="Model"
            required
            value={form.model_id}
            options={models}
            onChange={(v) => edit('model_id', v)}
            onOptionsChange={setModels}
            allowEmpty={false}
            emptyLabel={form.category_id ? 'Select model…' : 'Select asset type first…'}
            disabled={!form.category_id}
            help="Models for the selected asset type (or add a new model)"
            create={async (name) => {
              if (!form.category_id) throw new Error('Select asset type first')
              const res = await mastersApi.createModel({
                name,
                category_id: Number(form.category_id),
                manufacturer_id: form.manufacturer_id ? Number(form.manufacturer_id) : null,
              })
              return masterPayloadId(res, name)
            }}
          />

          <Field label="Status" required>
            <select
              className="form-control"
              value={form.status_id}
              onChange={(e) => edit('status_id', e.target.value)}
              required
            >
              <option value="">Select status…</option>
              {statuses.map((o) => (
                <option key={o.id} value={o.id}>{o.text}</option>
              ))}
            </select>
          </Field>

          {!isEdit && (
            <Field label="Assign to Employee (optional)">
              <EmployeeSelect
                value={form.assign_employee_id}
                onChange={(v) => edit('assign_employee_id', v)}
                emptyOption="— Do not assign yet —"
              />
              <p className="help-block">Assigns this asset to the HRMS employee after create. Same directory for IT and Admin assets.</p>
            </Field>
          )}

          <PoDetailsAttach
            pending={pendingFiles}
            onPendingChange={(files) => { markDraftTouched(); setPendingFiles(files) }}
            stagingMode={!isEdit}
            assetId={isEdit ? id : null}
            onPoExtracted={applyPoExtracted}
          />

          <MasterSelect
            label="Supplier / Vendor"
            value={form.supplier_id}
            options={suppliers}
            onChange={(v) => edit('supplier_id', v)}
            onOptionsChange={setSuppliers}
            emptyLabel="— Select supplier —"
            help="Add a vendor here, or manage / import under Masters → Suppliers"
            create={async (name) => {
              const res = await mastersApi.createSupplier({ name })
              return masterPayloadId(res, name)
            }}
          />

          <Field label="Purchase Date">
            <DateField
              value={form.purchase_date}
              onChange={(v) => edit('purchase_date', v)}
            />
          </Field>

          <Field label="Purchase Cost (INR)" required>
            <input
              type="number"
              min="0.01"
              step="0.01"
              className="form-control"
              value={form.purchase_cost}
              onChange={(e) => edit('purchase_cost', e.target.value)}
              placeholder="e.g. 45000"
              required
            />
          </Field>

          <Field label="Purchase Order Number">
            <input
              className="form-control"
              value={form.order_number}
              onChange={(e) => edit('order_number', e.target.value)}
              placeholder="Optional, e.g. PO-2026-00123"
            />
          </Field>

          <Field label="Warranty (months)">
            <input
              type="number"
              className="form-control"
              value={form.warranty_months}
              onChange={(e) => edit('warranty_months', e.target.value)}
            />
          </Field>

          {form.domain === 'it' ? (
            <>
              <Field label="Do we have AMC for this asset?">
                <select
                  className="form-control"
                  value={form.amc_enabled}
                  onChange={(e) => edit('amc_enabled', e.target.value)}
                >
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </Field>
              {form.amc_enabled === 'yes' ? (
                <>
                  <Field label="AMC period">
                    <input className="form-control" value="Annually" readOnly />
                  </Field>
                  <Field label="AMC start date" required>
                    <DateField
                      value={form.amc_start}
                      onChange={(v) => {
                        markDraftTouched()
                        setForm((current) => ({
                          ...current,
                          amc_start: v,
                          amc_end: current.amc_end || (v ? amcEndDate(v) : ''),
                        }))
                      }}
                      placeholder="AMC start date"
                    />
                  </Field>
                  <Field label="AMC end date" required>
                    <DateField
                      value={form.amc_end}
                      onChange={(v) => edit('amc_end', v)}
                      placeholder="AMC end date"
                    />
                  </Field>
                  <Field label="AMC duration">
                    <input
                      className="form-control"
                      value={amcDurationYears(form.amc_start, form.amc_end) || '—'}
                      readOnly
                    />
                    <span className="help-block">Calculated from the AMC start date and end date.</span>
                  </Field>
                </>
              ) : null}
            </>
          ) : null}

          <Field label="EOL Date">
            <DateField
              value={form.asset_eol_date}
              onChange={(v) => edit('asset_eol_date', v)}
              placeholder="Optional EOL date"
            />
            <span className="help-block">Optional override. If empty, EOL is purchase date + model EOL months.</span>
          </Field>

          <Field label="Notes" full>
            <textarea
              className="form-control"
              value={form.notes}
              onChange={(e) => edit('notes', e.target.value)}
            />
          </Field>

          <Field label="Asset image" full>
            {(() => {
              const src = assetImageSrc(imageUrl || imagePath) || pendingImagePreview
              return src ? (
                <img
                  src={src}
                  alt=""
                  style={{ display: 'block', maxWidth: '100%', maxHeight: 200, marginBottom: 10 }}
                />
              ) : (
                <p className="help-block" style={{ marginTop: 0 }}>No image yet</p>
              )
            })()}
            <FileInput
              accept="image/*"
              disabled={imageBusy}
              label={isEdit ? 'Upload image' : 'Choose image'}
              onChange={(f) => onPickImage(f)}
            />
            {imageMsg ? <span className="help-block">{imageMsg}</span> : null}
          </Field>

          <Field label="Asset received condition" full>
            <AssetReceivedCondition
              assetId={isEdit ? id : null}
              stagingMode={!isEdit}
              description={form.received_condition}
              onDescriptionChange={(v) => edit('received_condition', v)}
              pending={pendingReceived}
              onPendingChange={(files) => { markDraftTouched(); setPendingReceived(files) }}
            />
          </Field>

          {!isEdit ? (
            <AssetAttachments
              embedded
              stagingMode
              pending={pendingFiles}
              onPendingChange={(files) => { markDraftTouched(); setPendingFiles(files) }}
              hideKinds={['po']}
            />
          ) : null}
        </PageForm>
      )}

      {isEdit && tab === 'attachments' && (
        <>
          <AssetAttachments
            assetId={id}
            pending={pendingFiles}
            onPendingChange={(files) => { markDraftTouched(); setPendingFiles(files) }}
            hideKinds={['po']}
          />
          <div className="box-footer" style={{ marginTop: 8, padding: '12px 0' }}>
            <button
              type="button"
              className="btn btn-theme"
              disabled={busy}
              onClick={() => { void submit() }}
            >
              <i className="fas fa-check" /> {busy ? 'Saving…' : 'Update'}
            </button>
            {' '}
            <button type="button" className="btn btn-default" onClick={() => setTab('details')}>
              Back to Details
            </button>
          </div>
        </>
      )}
    </AppLayout>
  )
}
