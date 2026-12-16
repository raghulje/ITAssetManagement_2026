import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import AppLayout from '../../layout/AppLayout'
import { api, hardwareApi } from '../../api/client'
import { markAssetScanSession, tokenFromQrText } from '../../lib/assetScan'
import { useAuth } from '../../api/AuthContext'

type ScanCard = {
  id: number
  tag: string
  name: string
  serial: string
  model: string
  status: string
  holder: string
  assigned: boolean
}

function nestName(v: unknown) {
  if (v && typeof v === 'object' && 'name' in v) return String((v as { name?: string }).name || '—')
  return v != null && String(v).trim() ? String(v) : '—'
}

function cardFromAsset(row: Record<string, unknown>): ScanCard {
  const assigned = Boolean(row.assigned_to)
  return {
    id: Number(row.id),
    tag: String(row.asset_tag || `Asset #${row.id}`),
    name: String(row.name || nestName(row.model) || '—'),
    serial: String(row.serial || '—'),
    model: nestName(row.model) !== '—' ? nestName(row.model) : String(row.model_name || '—'),
    status: assigned ? 'Assigned' : nestName(row.status),
    holder: assigned ? nestName(row.assigned_to) : 'In stock',
    assigned,
  }
}

function cardFromPublic(row: {
  id?: number
  asset_tag?: string
  name?: string | null
  serial?: string | null
  model?: string | null
  status?: string | null
  assigned_to?: { name?: string } | null
}): ScanCard | null {
  if (!row.id) return null
  const assigned = Boolean(row.assigned_to?.name)
  return {
    id: Number(row.id),
    tag: String(row.asset_tag || `Asset #${row.id}`),
    name: String(row.name || row.model || '—'),
    serial: String(row.serial || '—'),
    model: String(row.model || '—'),
    status: assigned ? 'Assigned' : String(row.status || '—'),
    holder: assigned ? String(row.assigned_to?.name || '—') : 'In stock',
    assigned,
  }
}

export default function AssetScanner() {
  const { can, isAdmin } = useAuth()
  const canMutate = can('assets.checkin') || can('assets.checkout') || can('assets.edit') || isAdmin
  const [error, setError] = useState('')
  const [manual, setManual] = useState('')
  const [starting, setStarting] = useState(true)
  const [busy, setBusy] = useState(false)
  const [actionMsg, setActionMsg] = useState('')
  const [card, setCard] = useState<ScanCard | null>(null)
  const locked = useRef(false)
  const readerRef = useRef<{ isScanning: boolean; pause?: () => void; resume?: () => void; stop: () => Promise<void> } | null>(null)

  const resumeScan = useCallback(() => {
    locked.current = false
    setCard(null)
    setActionMsg('')
    setError('')
    try {
      readerRef.current?.resume?.()
    } catch { /* ignore */ }
  }, [])

  const resolveToken = useCallback(async (raw: string) => {
    const token = tokenFromQrText(raw)
    if (!token) {
      setError('That code is not an asset label. Point the camera at the asset QR.')
      locked.current = false
      return
    }
    setBusy(true)
    setError('')
    setActionMsg('')
    try {
      // Prefer QR token page (ITAM), then asset tag lookup
      let next: ScanCard | null = null
      try {
        const pub = await api<{
          registered?: boolean
          id?: number
          asset_tag?: string
          name?: string | null
          serial?: string | null
          model?: string | null
          status?: string | null
          assigned_to?: { name?: string } | null
        }>(`/public/assets/${encodeURIComponent(token)}`)
        if (pub?.registered !== false && pub.id) next = cardFromPublic(pub)
      } catch {
        /* fall through to by-tag */
      }
      if (!next) {
        const byTag = await api<Record<string, unknown>>(`/hardware/bytag/${encodeURIComponent(token)}`)
        next = cardFromAsset(byTag)
      }
      if (!next?.id) throw new Error('Asset not found for this code')
      try { readerRef.current?.pause?.() } catch { /* ignore */ }
      setCard(next)
    } catch (e) {
      locked.current = false
      setError(e instanceof Error ? e.message : 'Could not load asset')
      try { readerRef.current?.resume?.() } catch { /* ignore */ }
    } finally {
      setBusy(false)
    }
  }, [])

  const onDecoded = useCallback((text: string) => {
    if (locked.current || busy) return
    locked.current = true
    void resolveToken(text)
  }, [busy, resolveToken])

  useEffect(() => {
    markAssetScanSession()
    let cancelled = false
    let reader: { isScanning: boolean; pause?: () => void; resume?: () => void; stop: () => Promise<void> } | null = null

    const boot = (async () => {
      const { Html5Qrcode } = await import('html5-qrcode')
      if (cancelled) return
      const cameras = await Html5Qrcode.getCameras()
      if (cancelled) return
      if (!cameras.length) {
        setError('No camera was found. Paste the QR link or asset tag below.')
        setStarting(false)
        return
      }
      const preferred = cameras.find((c) => /back|rear|environment/i.test(c.label)) || cameras[0]
      const next = new Html5Qrcode('asset-qr-reader')
      reader = next
      readerRef.current = next
      const box = Math.min(260, Math.floor(Math.min(window.innerWidth, 420) * 0.62))
      await next.start(
        preferred.id,
        { fps: 8, qrbox: { width: box, height: box }, aspectRatio: 1 },
        (text) => { onDecoded(text) },
        () => undefined,
      )
      if (cancelled) {
        if (next.isScanning) await next.stop().catch(() => undefined)
        return
      }
      setStarting(false)
    })()

    boot.catch((e: unknown) => {
      if (cancelled) return
      const message = e instanceof Error ? e.message : 'Could not start the camera'
      setError(`${message}. Allow camera access, or paste the QR link below.`)
      setStarting(false)
    })

    return () => {
      cancelled = true
      void boot.finally(() => {
        if (reader?.isScanning) reader.stop().catch(() => undefined)
        readerRef.current = null
      })
    }
  }, [onDecoded])

  const submitManual = (e: FormEvent) => {
    e.preventDefault()
    if (locked.current || busy) return
    locked.current = true
    void resolveToken(manual)
  }

  const verifyPresent = async () => {
    if (!card || !canMutate) return
    setBusy(true)
    setActionMsg('')
    setError('')
    try {
      await hardwareApi.audit(card.id, { note: 'Field scan verify' })
      setActionMsg(`Verified present · ${card.tag}`)
      window.setTimeout(() => resumeScan(), 900)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Audit failed')
    } finally {
      setBusy(false)
    }
  }

  const quickCheckin = async () => {
    if (!card || !canMutate) return
    if (!card.assigned) {
      setError('This asset is already in stock.')
      return
    }
    setBusy(true)
    setActionMsg('')
    setError('')
    try {
      await hardwareApi.checkin(card.id, { note: 'Field scan quick check-in' })
      setActionMsg(`Checked in · ${card.tag} is back in stock`)
      window.setTimeout(() => resumeScan(), 900)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check-in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppLayout title="Scan" subtitle="Field camera · verify or check in" backTo="/hardware" hideHeader>
      <div className="asset-scan-viewport">
        <header className="asset-scan-top">
          <div>
            <p className="asset-scan-brand">Refex · Field scan</p>
            <h1>Point at the QR</h1>
          </div>
          <Link to="/hardware" className="btn btn-default btn-sm">Assets</Link>
        </header>

        {error ? <div className="asset-scan-banner is-error" role="alert">{error}</div> : null}
        {actionMsg ? <div className="asset-scan-banner is-ok" role="status">{actionMsg}</div> : null}
        {starting ? <p className="asset-scan-hint">Starting camera…</p> : null}
        {busy && !card ? <p className="asset-scan-hint">Looking up asset…</p> : null}

        <div className="asset-scan-stage">
          <div id="asset-qr-reader" className="asset-scan-reader" />
          <div className="asset-scan-frame" aria-hidden />
        </div>

        <form onSubmit={submitManual} className="asset-scan-manual">
          <label htmlFor="asset-scan-manual">Or paste QR link / asset tag</label>
          <div className="asset-scan-manual-row">
            <input
              id="asset-scan-manual"
              className="form-control"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="AM-000123 or https://…/asset/…"
              autoComplete="off"
            />
            <button type="submit" className="btn btn-theme" disabled={busy}>Lookup</button>
          </div>
        </form>
      </div>

      {card ? (
        <div className="scan-drawer-root" role="dialog" aria-modal="true" aria-label="Scanned asset">
          <button type="button" className="scan-drawer-backdrop" aria-label="Close" onClick={resumeScan} />
          <div className="scan-drawer">
            <div className="scan-drawer-handle" aria-hidden />
            <div className="scan-drawer-head">
              <div>
                <p className="scan-drawer-kicker">{card.status}</p>
                <h2>{card.tag}</h2>
                <p className="scan-drawer-sub">{card.name}</p>
              </div>
              <button type="button" className="btn btn-default btn-sm" onClick={resumeScan}>Scan next</button>
            </div>
            <dl className="scan-drawer-grid">
              <div><dt>Model</dt><dd>{card.model}</dd></div>
              <div><dt>Serial</dt><dd>{card.serial}</dd></div>
              <div><dt>Custodian</dt><dd>{card.holder}</dd></div>
              <div><dt>Status</dt><dd>{card.status}</dd></div>
            </dl>
            <div className="scan-drawer-actions">
              <button
                type="button"
                className="btn btn-theme scan-drawer-btn"
                disabled={busy || !canMutate}
                onClick={() => { void verifyPresent() }}
              >
                Verify Present (Audit)
              </button>
              <button
                type="button"
                className="btn btn-success scan-drawer-btn"
                disabled={busy || !canMutate || !card.assigned}
                onClick={() => { void quickCheckin() }}
                title={card.assigned ? 'Return to in-stock / RTD' : 'Already in stock'}
              >
                Quick Check-In
              </button>
            </div>
            {!canMutate ? (
              <p className="scan-drawer-note">You can view this asset, but audit / check-in needs custody permission.</p>
            ) : null}
            <Link to={`/hardware/${card.id}`} className="scan-drawer-link">Open full record</Link>
          </div>
        </div>
      ) : null}
    </AppLayout>
  )
}
