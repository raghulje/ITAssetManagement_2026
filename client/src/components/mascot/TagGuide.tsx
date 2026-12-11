import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { TagAssistant } from './TagAssistant'

export type TagPose = 'stand' | 'hello' | 'cheer' | 'think' | 'point' | 'oops' | 'asks' | 'waits' | 'yes'

export type TagCue = {
  pose: TagPose
  lines: string[]
  glow?: boolean
  hold?: number
}

const CONFETTI = ['#0f6b7a', '#2cc4d4', '#f59e0b', '#059669']

const SetCueContext = createContext<(cue: TagCue | null) => void>(() => {})
const CueContext = createContext<TagCue | null>(null)

export function MascotProvider({ children }: { children: ReactNode }) {
  const [override, setOverride] = useState<TagCue | null>(null)
  const setCue = useCallback((cue: TagCue | null) => setOverride(cue), [])
  return (
    <SetCueContext.Provider value={setCue}>
      <CueContext.Provider value={override}>{children}</CueContext.Provider>
    </SetCueContext.Provider>
  )
}

export function useMascotCue() {
  return useContext(SetCueContext)
}

function cueForRoute(pathname: string, search: string): TagCue {
  const status = new URLSearchParams(search).get('status_type')
  if (pathname === '/' ) {
    return {
      pose: 'stand',
      lines: [
        "Hi, I'm Tag. Tap me to find an asset or send a report.",
        'The cards open the matching list.',
        'In Stock means ready to assign.',
        'Assigned means someone already has it.',
      ],
    }
  }
  if (pathname === '/hardware/create' || /\/hardware\/[^/]+\/edit$/.test(pathname)) {
    return {
      pose: 'asks',
      glow: true,
      lines: [
        'Asset type, manufacturer, model, and status come first.',
        'Purchase Cost is required. The PO number can wait.',
        'Company or legal entity builds the asset tag.',
        'I never press Save for you.',
      ],
    }
  }
  if (/\/checkout$/.test(pathname)) {
    return {
      pose: 'point',
      lines: [
        'Assign this to an employee, an app user, a consultant, or an intern.',
        'Inactive consultants and interns stay out of this list.',
        'The asset needs to be In Stock first.',
        'Unassign it before you give it to someone else.',
      ],
    }
  }
  if (pathname === '/hardware' && status === 'RTD') {
    return {
      pose: 'cheer',
      lines: [
        'These assets are In Stock.',
        'In Stock means nobody has them yet, and they can be assigned.',
        'Available was the same state. We only say In Stock now.',
        'Open one when someone needs it.',
      ],
    }
  }
  if (pathname === '/hardware' && (status === 'Assigned' || status === 'Deployed')) {
    return {
      pose: 'stand',
      lines: [
        'These assets already have someone.',
        'The name in Assigned To is the current holder.',
        'Unassign before you hand one to a new person.',
        'A consultant shows as CON-00000001. An intern shows as INT-00000001.',
      ],
    }
  }
  if (pathname === '/hardware' && status === 'Draft') {
    return {
      pose: 'waits',
      lines: [
        'A draft is a create form you started and left.',
        'Files are not kept in the draft. The fields are.',
        'Open it to finish, or discard it.',
        'I was only waiting.',
      ],
    }
  }
  if (pathname === '/hardware') {
    return {
      pose: 'stand',
      lines: [
        'Search by asset tag, serial, or model.',
        'In Stock is the ready list. Assigned is the handed-out list.',
        'Generate missing QR only fills assets that have no code yet.',
        'Have a look around.',
      ],
    }
  }
  if (/^\/hardware\/[^/]+$/.test(pathname)) {
    return {
      pose: 'point',
      lines: [
        'Click a photo to open the gallery. Close is at the top right.',
        'The side arrows move through the other photos.',
        'Wrong capture? Retake that one. The rest stay.',
        'The QR on this page belongs to this asset.',
      ],
    }
  }
  if (pathname.startsWith('/consultants') || pathname.startsWith('/interns')) {
    return {
      pose: 'point',
      lines: [
        'Consultants are numbered CON-00000001. Interns are INT-00000001.',
        'The switch on the row marks them active or inactive.',
        'Inactive people drop out of Assign until you turn them back on.',
        'An asset they already hold stays with them.',
      ],
    }
  }
  if (pathname.startsWith('/employees')) {
    return {
      pose: 'stand',
      lines: [
        'Employees come from HRMS.',
        'Active employees are the ones you can assign an asset to.',
        'The dashboard Active employees card opens only that list.',
        'Ask me again if you want another tip.',
      ],
    }
  }
  return {
    pose: 'stand',
    lines: [
      "Hi, I'm Tag.",
      'I can point you at stock, assignment, and the people list.',
      'Tap me when you want the next tip.',
      'Still here.',
    ],
  }
}

type Burst = { id: number; pose: TagPose; anim: 'tap' | 'dizzy'; say: string; bits: { x: number; y: number; r: number; c: string }[] }

export function TagGuide() {
  const { pathname, search } = useLocation()
  const override = useContext(CueContext)
  const home = override || cueForRoute(pathname, search)
  const [burst, setBurst] = useState<Burst | null>(null)
  const [open, setOpen] = useState(false)
  const [mood, setMood] = useState<TagPose | null>(null)
  const taps = useRef<number[]>([])
  const timer = useRef<number | null>(null)
  const close = useCallback(() => {
    setOpen(false)
    setMood(null)
  }, [])

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  const shown = burst && burst.pose ? burst : null
  const pose: TagPose = shown ? shown.pose : (open ? (mood || 'asks') : home.pose)

  const onTap = () => {
    const now = Date.now()
    taps.current = [...taps.current.filter((t) => now - t < 1600), now]
    const dizzy = taps.current.length >= 4
    if (dizzy) taps.current = []
    setBurst({
      id: now,
      pose: dizzy ? 'oops' : 'hello',
      anim: dizzy ? 'dizzy' : 'tap',
      say: dizzy ? "Whoa, I'm dizzy!" : '',
      bits: dizzy ? [] : Array.from({ length: 8 }, (_, i) => {
        const angle = Math.random() * Math.PI * 2
        const dist = 36 + 48 * Math.random()
        return {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist - 28,
          r: 540 * Math.random(),
          c: CONFETTI[i % CONFETTI.length],
        }
      }),
    })
    if (!dizzy) setOpen(true)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setBurst(null), dizzy ? 2400 : 700)
  }

  const button = (
    <>
      {open ? (
        <TagAssistant
          onMood={setMood}
          onClose={close}
        />
      ) : null}
      <button
        type="button"
        className={`tag-guide${home.glow && !open && !shown ? ' is-glow' : ''}${pose === 'asks' ? ' is-ask' : ''}${open ? ' is-open' : ''}`}
        data-pose={pose}
        onClick={onTap}
        aria-label="Tag, the asset assistant. Open Tag."
        aria-expanded={open}
      >
        <span className={`tag-guide__bob${shown ? ` is-${shown.anim}` : ' is-in'}`}>
          <TagDrawing pose={pose} dizzy={shown?.anim === 'dizzy'} />
        </span>
        {!open && !shown?.say ? <span className="tag-guide__hint">Ask me</span> : null}
        {shown?.say ? (
          <span className="tag-say" aria-live="polite">
            <b>Tag</b>
            {shown.say}
          </span>
        ) : null}
        {shown?.bits.map((bit, i) => (
          <i
            key={`${shown.id}-${i}`}
            className="tag-bit"
            style={{ background: bit.c, ['--x' as string]: `${bit.x}px`, ['--y' as string]: `${bit.y}px`, ['--r' as string]: `${bit.r}deg` }}
          />
        ))}
      </button>
    </>
  )
  if (typeof document === 'undefined') return button
  return createPortal(button, document.body)
}

function TagDrawing({ pose, dizzy }: { pose: TagPose; dizzy?: boolean }) {
  const sleepy = pose === 'waits'
  const worried = pose === 'oops'
  const happy = pose === 'cheer' || pose === 'yes' || pose === 'hello'
  const thinking = pose === 'think'
  const asking = pose === 'asks'
  const arm = (side: 'l' | 'r') => {
    const left = side === 'l'
    let rotate = left ? 12 : -12
    if (pose === 'hello' && !left) rotate = -38
    if (pose === 'cheer') rotate = -55
    if (pose === 'think' && !left) rotate = -28
    if (pose === 'point' && left) rotate = -30
    if (pose === 'asks' && left) rotate = -34
    if (pose === 'yes') rotate = left ? -50 : -18
    if (pose === 'oops' || pose === 'waits') rotate = left ? 4 : -4
    const x = left ? 44 : 116
    const wave = !left && pose === 'hello'
    const length = 16
    return (
      <g className={wave ? 'tag-wave' : undefined}>
        <g transform={`translate(${x} 108) rotate(${rotate})`}>
          <rect x={left ? -length : 0} y="-4" width={length} height="8" rx="4" fill="#0f6b7a" />
          <circle cx={left ? -length : length} cy="0" r="5" fill="#134e59" />
        </g>
      </g>
    )
  }

  return (
    <svg className="tag-drawing" viewBox="0 0 160 176" width="132" height="146" aria-hidden>
      <path d="M80 8c16 6 22 16 10 26" fill="none" stroke="#0f6b7a" strokeWidth="3" strokeLinecap="round" />
      {arm('l')}
      {arm('r')}
      <rect x="46" y="34" width="68" height="118" rx="18" fill="#f3fbfc" stroke="#0f6b7a" strokeWidth="3" />
      <circle cx="80" cy="52" r="7" fill="#fff" stroke="#0f6b7a" strokeWidth="3" />
      <rect x="58" y="66" width="44" height="8" rx="4" fill="#0f6b7a" />
      {worried ? <path d="M62 84l10 5M98 84l-10 5" stroke="#14343a" strokeWidth="2.4" strokeLinecap="round" /> : null}
      {asking ? <path d="M64 82c4-5 8-5 12 0" fill="none" stroke="#14343a" strokeWidth="2.2" strokeLinecap="round" /> : null}
      <path d="M98 42c16 4 24 16 18 28" fill="none" stroke="#0f6b7a" strokeWidth="3" strokeLinecap="round" />
      <circle cx="114" cy="72" r="6" fill="#0f6b7a" />
      <circle cx="114" cy="72" r="2.4" fill="#d7fbff" />
      <ellipse cx="62" cy="108" rx="5" ry="2.4" fill="#f6c1c1" opacity="0.9" />
      <ellipse cx="98" cy="108" rx="5" ry="2.4" fill="#f6c1c1" opacity="0.9" />
      <g className={sleepy ? 'is-sleepy' : undefined}>
        {dizzy
          ? (
            <>
              <circle cx="68" cy="100" r="6" fill="#fff" stroke="#14343a" strokeWidth="1.4" />
              <circle cx="92" cy="100" r="6" fill="#fff" stroke="#14343a" strokeWidth="1.4" />
              <circle cx="68" cy="100" r="3.2" fill="none" stroke="#14343a" strokeWidth="1.4" />
              <circle cx="92" cy="100" r="3.2" fill="none" stroke="#14343a" strokeWidth="1.4" />
            </>
          )
          : (
            <>
              <ellipse cx="68" cy="100" rx="7" ry={sleepy ? 2 : 6.2} fill="#fff" stroke="#14343a" strokeWidth="1.4" />
              <ellipse cx="92" cy="100" rx="7" ry={sleepy ? 2 : 6.2} fill="#fff" stroke="#14343a" strokeWidth="1.4" />
              <ellipse cx="68.4" cy="100.4" rx={thinking ? 2.2 : 3} ry={sleepy ? 1 : thinking ? 2.4 : 3.4} fill="#14343a" />
              <ellipse cx="92.4" cy="100.4" rx={thinking ? 2.2 : 3} ry={sleepy ? 1 : thinking ? 2.4 : 3.4} fill="#14343a" />
              <circle cx="69.6" cy="98.6" r="1.2" fill="#fff" />
              <circle cx="93.6" cy="98.6" r="1.2" fill="#fff" />
            </>
          )}
      </g>
      {happy ? (
        <path d="M68 112c4 8 20 8 24 0" fill="none" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
      ) : worried ? (
        <path d="M70 118c4-6 16-6 20 0" fill="none" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
      ) : asking ? (
        <ellipse cx="80" cy="116" rx="4" ry="3.4" fill="none" stroke="#0f6b7a" strokeWidth="2.2" />
      ) : (
        <path d="M70 114c3 5 17 5 20 0" fill="none" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
      )}
      {pose === 'yes' ? <path d="M108 70l6 6 12-14" fill="none" stroke="#059669" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
      <g fill="#0f6b7a">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <rect key={i} x={58 + i * 6} y="136" width={i % 2 ? 2 : 3} height="10" rx="0.5" />
        ))}
      </g>
    </svg>
  )
}

export function AssetFormTag({
  isEdit,
  categoryId,
  manufacturerId,
  modelId,
  statusId,
  companyId,
  legalEntityId,
  purchaseCost,
  serialClash,
  error,
}: {
  isEdit: boolean
  categoryId: string
  manufacturerId: string
  modelId: string
  statusId: string
  companyId: string
  legalEntityId: string
  purchaseCost: string
  serialClash: boolean
  error: string
}) {
  const setCue = useMascotCue()
  useEffect(() => {
    const cost = Number(purchaseCost)
    const identity = Boolean(categoryId && manufacturerId && modelId && statusId)
    const company = isEdit || Boolean(companyId || legalEntityId)
    const priced = purchaseCost.trim() !== '' && Number.isFinite(cost) && cost > 0
    let cue: TagCue
    if (serialClash) {
      cue = {
        pose: 'oops',
        lines: [
          'That serial is already on another asset.',
          'Save stays blocked until the serial is unique.',
          'Open the other asset from the message under the field.',
          'Still here.',
        ],
      }
    } else if (error) {
      cue = {
        pose: 'oops',
        lines: [
          error.length > 90 ? `${error.slice(0, 87)}…` : error,
          'Fix that, then save again.',
          'Purchase Cost has to be more than zero.',
          'I never press Save for you.',
        ],
      }
    } else if (!identity) {
      cue = {
        pose: 'asks',
        glow: true,
        lines: [
          'Asset type, manufacturer, model, and status come first.',
          'In Stock is the status for something ready to assign.',
          'Available is gone. Use In Stock.',
          'Your move: fill those in.',
        ],
      }
    } else if (!company) {
      cue = {
        pose: 'asks',
        glow: true,
        lines: [
          'Company or legal entity builds the asset tag.',
          'Pick one before you save a new asset.',
          'The tag number is generated for you.',
          'I never press Save.',
        ],
      }
    } else if (!priced) {
      cue = {
        pose: 'asks',
        glow: true,
        lines: [
          'Purchase Cost in INR is required.',
          'The purchase order number is optional.',
          'The PO file is optional too.',
          'Cost has to be more than zero.',
        ],
      }
    } else {
      cue = {
        pose: 'yes',
        lines: [
          'This one can be saved.',
          'In Stock assets show on the In Stock list.',
          'You can assign it after it is saved.',
          'Nice work.',
        ],
      }
    }
    setCue(cue)
    return () => setCue(null)
  }, [setCue, isEdit, categoryId, manufacturerId, modelId, statusId, companyId, legalEntityId, purchaseCost, serialClash, error])
  return null
}
