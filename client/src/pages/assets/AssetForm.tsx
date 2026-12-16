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
import { AssetFormTag } from '../../components/mascot/TagGuide'
import {
  TAG_FORM_ACTION,
  TAG_FORM_FILL,
  TAG_FORM_READY,
  emitTagFormResult,
  emitTagFormStep,
  highlightTagField,
  matchSelectOption,
  pause,
  type TagFormAction,
  type TagFormFillStep,
} from '../../components/mascot/tagFormDrive'
import {
  driveSelectPick,
  hideTagRunner,
  moveTagRunnerTo,
  setTagRunnerSay,
  showTagRunner,
  tapElement,
  typewriterValue,
} from '../../components/mascot/tagDriveRunner'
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
  const tagDriveBusy = useRef(false)
  const submitFromTag = useRef(false)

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
  const companiesRef = useRef(companies)
  const departmentsRef = useRef(departments)
  const locationsRef = useRef(locations)
  const assetTypesRef = useRef(assetTypes)
  const manufacturersRef = useRef(manufacturers)
  const modelsRef = useRef(models)
  const statusesRef = useRef(statuses)
  const suppliersRef = useRef(suppliers)
  companiesRef.current = companies
  departmentsRef.current = departments
  locationsRef.current = locations
  assetTypesRef.current = assetTypes
  manufacturersRef.current = manufacturers
  modelsRef.current = models
  statusesRef.current = statuses
  suppliersRef.current = suppliers

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const edit = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    markDraftTouched()
    set(key, value)
  }

  const optionsForField = (field: string): SelectOption[] => {
    if (field === 'company_id') return companiesRef.current
    if (field === 'department_id') return departmentsRef.current
    if (field === 'rtd_location_id') return locationsRef.current
    if (field === 'category_id') return assetTypesRef.current
    if (field === 'manufacturer_id') return manufacturersRef.current
    if (field === 'model_id') return modelsRef.current
    if (field === 'status_id') return statusesRef.current
    if (field === 'supplier_id') return suppliersRef.current
    return []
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

  const saveDraftNow = (snapshot: FormState, force = false): Promise<{ ok: boolean; draftId: number | null; message?: string }> => {
    if (isEdit) return Promise.resolve({ ok: false, draftId: null, message: 'Drafts are only for create.' })
    if (force) {
      touchedRef.current = true
      setDraftTouched(true)
    }
    if (!touchedRef.current) return Promise.resolve({ ok: false, draftId: draftIdRef.current, message: 'Nothing to save yet.' })
    const key = JSON.stringify(snapshot)
    if (key === lastSavedRef.current && draftIdRef.current) {
      return Promise.resolve({ ok: true, draftId: draftIdRef.current })
    }
    const job = saveChain.current.then(async () => {
      if (key === lastSavedRef.current && draftIdRef.current && !force) {
        return { ok: true, draftId: draftIdRef.current as number }
      }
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
            if (params.get('tag_guide') === '1') next.set('tag_guide', '1')
            navigate(`/hardware/create?${next.toString()}`, { replace: true })
          }
        }
        return { ok: true, draftId: saved.id }
      } catch (e) {
        if (aliveRef.current) setDraftNote('Could not save the draft.')
        return { ok: false, draftId: draftIdRef.current, message: e instanceof Error ? e.message : 'Could not save the draft.' }
      }
    }).catch(() => ({ ok: false, draftId: draftIdRef.current, message: 'Could not save the draft.' }))
    saveChain.current = job.then(() => undefined).catch(() => undefined)
    return job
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
    const flush = () => { void saveDraftNow(formRef.current) }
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
    const fromTag = submitFromTag.current
    submitFromTag.current = false
    const failTag = (message: string) => {
      if (fromTag) emitTagFormResult({ ok: false, action: 'submit', message })
    }
    setError('')
    if (!form.category_id || !form.manufacturer_id || !form.model_id || !form.status_id) {
      const message = 'Asset type, manufacturer, model, and status are required'
      setError(message)
      setTab('details')
      failTag(message)
      return
    }
    if (!isEdit && !form.company_id && !form.legal_entity_id) {
      const message = 'Company or legal entity is required to generate the asset tag'
      setError(message)
      setTab('details')
      failTag(message)
      return
    }
    const cost = Number(form.purchase_cost)
    if (!form.purchase_cost.trim() || !Number.isFinite(cost) || cost <= 0) {
      const message = 'Purchase Cost (INR) is required'
      setError(message)
      setTab('details')
      failTag(message)
      return
    }
    if (!isEdit && (form.domain || 'it') === 'it' && form.serial.trim()) {
      try {
        const clash = await hardwareApi.serialCheck(form.serial.trim())
        if (clash.taken && clash.asset) {
          setSerialClash(clash.asset)
          const message = `Serial ${form.serial.trim()} is already on ${clash.asset.asset_tag}. Save is blocked.`
          setError(message)
          setTab('details')
          failTag(message)
          return
        }
      } catch {
        // The server still rejects a duplicate serial if this check cannot run.
      }
    }
    if (isEdit && (form.domain || 'it') === 'it' && serialClash) {
      const message = `Serial ${form.serial.trim()} is already on ${serialClash.asset_tag}. Save is blocked.`
      setError(message)
      setTab('details')
      failTag(message)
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
        if (fromTag) emitTagFormResult({ ok: true, action: 'submit', message: `Updated ${form.asset_tag || id}.` })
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
      if (fromTag) {
        emitTagFormResult({
          ok: true,
          action: 'submit',
          message: newId ? `Created asset #${newId}.` : 'Asset created.',
        })
      }
      navigate(newId ? `/hardware/${newId}` : '/hardware')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Save failed'
      setError(message)
      failTag(message)
    } finally {
      setBusy(false)
    }
  }

  const submitRef = useRef(submit)
  submitRef.current = submit

  useEffect(() => {
    if (loading) return
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent(TAG_FORM_READY, {
        detail: { mode: isEdit ? 'edit' : 'create' },
      }))
    }, 250)

    const applyStep = async (step: TagFormFillStep) => {
      const key = step.field as keyof FormState
      if (!(key in empty)) return
      const wrap = document.querySelector(`[data-tag-field="${step.field}"]`) as HTMLElement | null
      highlightTagField(step.field, 1400)
      emitTagFormStep(step.label, step.field)
      setTagRunnerSay(`Typing ${step.label}…`)
      await moveTagRunnerTo(wrap || step.field)

      if (step.byLabel) {
        if (key === 'model_id') await pause(500)
        const matched = matchSelectOption(optionsForField(step.field), step.value)
        if (!matched) {
          setError(`Tag could not match “${step.value}” for ${step.label}.`)
          return
        }
        setTagRunnerSay(`Picking ${step.label}…`)
        if (wrap) {
          const native = wrap.querySelector('select') as HTMLSelectElement | null
          if (native) {
            native.focus({ preventScroll: true })
            await pause(280)
            edit(key, matched as FormState[typeof key])
            await pause(320)
          } else {
            const driven = await driveSelectPick(wrap, { value: matched, label: step.value })
            if (!driven) edit(key, matched as FormState[typeof key])
            await pause(200)
          }
        } else {
          edit(key, matched as FormState[typeof key])
        }
        if (key === 'category_id') {
          set('model_id', '')
          await pause(550)
        }
        return
      }

      let nextValue = step.value
      if (key === 'serial') nextValue = nextValue.toUpperCase()
      const input = wrap?.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null
      setTagRunnerSay(`Typing ${step.label}…`)
      await typewriterValue(
        (v) => edit(key, v as FormState[typeof key]),
        nextValue,
        { input },
      )
      await pause(220)
    }

    const onFill = (event: Event) => {
      const detail = (event as CustomEvent<{ steps?: TagFormFillStep[] }>).detail
      const steps = detail?.steps || []
      if (!steps.length || tagDriveBusy.current) return
      tagDriveBusy.current = true
      void (async () => {
        showTagRunner('On it…')
        try {
          setTab('details')
          for (const step of steps) await applyStep(step)
          setTagRunnerSay('Your turn')
          emitTagFormResult({ ok: true, action: 'fill' })
          await pause(500)
        } catch (e) {
          emitTagFormResult({
            ok: false,
            action: 'fill',
            message: e instanceof Error ? e.message : 'Fill failed',
          })
        } finally {
          hideTagRunner()
          tagDriveBusy.current = false
        }
      })()
    }

    const onAction = (event: Event) => {
      const action = (event as CustomEvent<{ action?: TagFormAction }>).detail?.action
      if (!action) return
      void (async () => {
        if (action === 'cancel') {
          const cancelBtn = document.querySelector('.page-form-actions a.btn-default, .page-form a.btn-default') as HTMLElement | null
          showTagRunner('Stopping…')
          if (cancelBtn) await tapElement(cancelBtn)
          hideTagRunner()
          emitTagFormResult({ ok: true, action: 'cancel', message: 'Stopped.' })
          navigate(isEdit && id ? `/hardware/${id}` : '/hardware')
          return
        }
        if (action === 'draft') {
          const draftBtn = document.querySelector('[data-testid="asset-form-save-draft"]') as HTMLElement | null
          showTagRunner('Saving draft…')
          if (draftBtn) await tapElement(draftBtn)
          else await tapElement(null)
          const saved = await saveDraftNow(formRef.current, true)
          hideTagRunner()
          emitTagFormResult({
            ok: saved.ok,
            action: 'draft',
            draftId: saved.draftId,
            message: saved.ok
              ? `Draft saved${saved.draftId ? ` (#${saved.draftId})` : ''}.`
              : (saved.message || 'Could not save draft.'),
          })
          return
        }
        if (action === 'submit') {
          const submitBtn = document.querySelector('[data-testid="asset-form-submit"]') as HTMLElement | null
          showTagRunner(isEdit ? 'Updating…' : 'Creating…')
          if (submitBtn) await tapElement(submitBtn)
          submitFromTag.current = true
          await submitRef.current()
          hideTagRunner()
        }
      })()
    }

    window.addEventListener(TAG_FORM_FILL, onFill as EventListener)
    window.addEventListener(TAG_FORM_ACTION, onAction as EventListener)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener(TAG_FORM_FILL, onFill as EventListener)
      window.removeEventListener(TAG_FORM_ACTION, onAction as EventListener)
      hideTagRunner()
    }
  }, [loading, isEdit, id, navigate])

  if (loading) {
    return (
      <AppLayout title={isEdit ? 'Update Asset' : 'Create Asset'}>
        <p className="text-muted">Loading…</p>
      </AppLayout>
    )
  }

  const tagGuide = params.get('tag_guide') === '1' || Boolean(params.get('draft'))

  return (
    <AppLayout title={isEdit ? 'Update Asset' : 'Create Asset'} subtitle="Company, department & location masters">
      <div className={tagGuide ? 'tag-cobrowse-target' : undefined}>
      <AssetFormTag
        isEdit={isEdit}
        categoryId={form.category_id}
        manufacturerId={form.manufacturer_id}
        modelId={form.model_id}
        statusId={form.status_id}
        companyId={form.company_id}
        legalEntityId={form.legal_entity_id}
        purchaseCost={form.purchase_cost}
        serialClash={Boolean(serialClash)}
        error={error}
      />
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
          onSaveDraft={!isEdit ? () => { void saveDraftNow(formRef.current, true).then((r) => {
            if (r.ok) toast.success(r.draftId ? `Draft #${r.draftId} saved` : 'Draft saved')
            else toast.error(r.message || 'Could not save draft')
          }) } : undefined}
          draftLabel="Save draft"
          draftDisabled={busy}
        >
          <DomainSelect
            value={form.domain}
            allowed={domainScope.codes}
            onChange={(code) => edit('domain', code)}
            required
          />

          <div data-tag-field="company_id" data-testid="asset-form-company_id">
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
          </div>

          <MasterSelect
            label="Department"
            tagField="department_id"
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
            tagField="rtd_location_id"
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
            tagField="category_id"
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
            tagField="manufacturer_id"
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

          <Field label="Old Asset Tag" tagField="old_asset_tag">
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

          <Field label="Serial" tagField="serial">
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
              <Field label="Color" tagField="color">
                <input className="form-control" value={form.color} onChange={(e) => edit('color', e.target.value)} />
              </Field>
              <Field label="Material" tagField="material">
                <input className="form-control" value={form.material} onChange={(e) => edit('material', e.target.value)} />
              </Field>
              <Field label="Condition" tagField="spec_condition">
                <input className="form-control" value={form.spec_condition} onChange={(e) => edit('spec_condition', e.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Processor" tagField="processor">
                <input className="form-control" value={form.processor} onChange={(e) => edit('processor', e.target.value)} />
              </Field>
              <Field label="RAM" tagField="ram">
                <input className="form-control" value={form.ram} onChange={(e) => edit('ram', e.target.value)} />
              </Field>
              <Field label="Storage" tagField="storage">
                <input className="form-control" value={form.storage} onChange={(e) => edit('storage', e.target.value)} />
              </Field>
              <Field label="Operating System" tagField="os">
                <input className="form-control" value={form.os} onChange={(e) => edit('os', e.target.value)} />
              </Field>
              <Field label="MAC Address" tagField="mac_address">
                <input className="form-control" value={form.mac_address} onChange={(e) => edit('mac_address', e.target.value)} />
              </Field>
              <Field label="IP Address" tagField="ip_address">
                <input className="form-control" value={form.ip_address} onChange={(e) => edit('ip_address', e.target.value)} />
              </Field>
            </>
          )}

          <MasterSelect
            label="Model"
            tagField="model_id"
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

          <Field label="Status" required tagField="status_id">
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
            tagField="supplier_id"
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

          <Field label="Purchase Date" tagField="purchase_date">
            <DateField
              value={form.purchase_date}
              onChange={(v) => edit('purchase_date', v)}
            />
          </Field>

          <Field label="Purchase Cost (INR)" required tagField="purchase_cost">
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

          <Field label="Purchase Order Number" tagField="order_number">
            <input
              className="form-control"
              value={form.order_number}
              onChange={(e) => edit('order_number', e.target.value)}
              placeholder="Optional, e.g. PO-2026-00123"
            />
          </Field>

          <Field label="Warranty (months)" tagField="warranty_months">
            <input
              type="number"
              className="form-control"
              value={form.warranty_months}
              onChange={(e) => edit('warranty_months', e.target.value)}
            />
          </Field>

          <Field label="EOL Date" tagField="asset_eol_date">
            <DateField
              value={form.asset_eol_date}
              onChange={(v) => edit('asset_eol_date', v)}
              placeholder="Optional EOL date"
            />
            <span className="help-block">Optional override. If empty, EOL is purchase date + model EOL months.</span>
          </Field>

          <Field label="Notes" full tagField="notes">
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
      </div>
    </AppLayout>
  )
}
