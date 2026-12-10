import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

export type TagPose = 'stand' | 'hello' | 'cheer' | 'think' | 'point' | 'oops' | 'asks' | 'waits' | 'yes'

export type TagCue = {
  pose: TagPose
  lines: string[]
  glow?: boolean
  hold?: number
}

const TAP_POSES: TagPose[] = ['hello', 'cheer', 'think', 'point']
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
        "Hi, I'm Tag. I watch the asset register.",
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
        'A consultant shows as CON-0001. An intern shows as INT-0001.',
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
        'Consultants are numbered CON-0001. Interns are INT-0001.',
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
  const step = useRef(0)
  const taps = useRef<number[]>([])
  const timer = useRef<number | null>(null)

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current)
  }, [])

  const shown = burst && burst.pose ? burst : null
  const pose: TagPose = shown ? shown.pose : home.pose
  const hold = home.hold ?? 2400

  const onTap = () => {
    const now = Date.now()
    taps.current = [...taps.current.filter((t) => now - t < 1600), now]
    const dizzy = taps.current.length >= 4
    if (dizzy) taps.current = []
    const n = step.current % TAP_POSES.length
    if (!dizzy) step.current += 1
    const bits = !dizzy && n === 1
      ? Array.from({ length: 12 }, (_, i) => {
          const angle = Math.random() * Math.PI * 2
          const dist = 46 + 70 * Math.random()
          return {
            x: Math.cos(angle) * dist,
            y: Math.sin(angle) * dist - 36,
            r: 540 * Math.random(),
            c: CONFETTI[i % CONFETTI.length],
          }
        })
      : []
    setBurst({
      id: now,
      pose: dizzy ? 'oops' : TAP_POSES[n],
      anim: dizzy ? 'dizzy' : 'tap',
      say: dizzy ? "Whoa, I'm dizzy!" : home.lines[n % home.lines.length],
      bits,
    })
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setBurst(null), hold)
  }

  return (
    <button
      type="button"
      className={`tag-guide${home.glow && !shown ? ' is-glow' : ''}${pose === 'asks' ? ' is-ask' : ''}`}
      data-pose={pose}
      onClick={onTap}
      aria-label="Tag, the asset guide. Tap for a tip."
    >
      <span className={`tag-guide__bob${shown ? ` is-${shown.anim}` : ' is-in'}`}>
        <TagDrawing pose={pose} dizzy={shown?.anim === 'dizzy'} />
      </span>
      {shown ? (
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
  )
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
    <svg className="tag-drawing" viewBox="0 0 160 176" width="118" height="130" aria-hidden>
      <path d="M80 8c16 6 22 16 10 26" fill="none" stroke="#0f6b7a" strokeWidth="3" strokeLinecap="round" />
      {arm('l')}
      {arm('r')}
      <rect x="46" y="34" width="68" height="118" rx="18" fill="#f3fbfc" stroke="#0f6b7a" strokeWidth="3" />
      <circle cx="80" cy="52" r="7" fill="#fff" stroke="#0f6b7a" strokeWidth="3" />
      <rect x="58" y="66" width="44" height="8" rx="4" fill="#0f6b7a" />
      {worried ? <path d="M62 84l10 5M98 84l-10 5" stroke="#14343a" strokeWidth="2.4" strokeLinecap="round" /> : null}
      {asking ? <path d="M64 82c4-5 8-5 12 0" fill="none" stroke="#14343a" strokeWidth="2.2" strokeLinecap="round" /> : null}
      <g className={sleepy ? 'is-sleepy' : undefined}>
        {dizzy
          ? (
            <>
              <circle cx="68" cy="100" r="5" fill="none" stroke="#14343a" strokeWidth="2" />
              <circle cx="92" cy="100" r="5" fill="none" stroke="#14343a" strokeWidth="2" />
            </>
          )
          : (
            <>
              <ellipse cx="68" cy="100" rx="4.2" ry={sleepy ? 1.6 : thinking ? 3.2 : 4.6} fill="#14343a" />
              <ellipse cx="92" cy="100" rx="4.2" ry={sleepy ? 1.6 : thinking ? 3.2 : 4.6} fill="#14343a" />
              {happy ? <circle cx="69.4" cy="98.4" r="1.3" fill="#fff" /> : null}
            </>
          )}
      </g>
      {happy ? (
        <path d="M70 112c3 6 17 6 20 0" fill="none" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
      ) : worried ? (
        <path d="M72 118c3-5 13-5 16 0" fill="none" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
      ) : asking ? (
        <circle cx="80" cy="116" r="3.2" fill="none" stroke="#0f6b7a" strokeWidth="2.2" />
      ) : (
        <path d="M72 114h16" stroke="#0f6b7a" strokeWidth="2.4" strokeLinecap="round" />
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
