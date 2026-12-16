/** Parsers and pure helpers for Tag audit / busywork workflows */

import type { TagFormFillStep } from './tagFormDrive'

export type CostGroupBy = 'company' | 'category' | 'age'

export type PackStep = {
  assetId: number
  tag: string
  action: 'checkout' | 'checkin' | 'replace'
  body: Record<string, string | number>
  newAssetId?: number
  label: string
}

export function parseAuditPack(text: string) {
  return /^(?:please\s+)?(?:(?:run|open|show|send|email)\s+)?(?:an?\s+)?audit(?:\s+pack)?\b/i.test(text.trim())
    || /^(?:please\s+)?(?:stock\s+vs\s+assigned|audit\s+(?:report|summary))\b/i.test(text.trim())
}

export function parseLocationHealth(text: string) {
  const cleaned = text.trim()
  const wrong = cleaned.match(/^(?:please\s+)?(?:what(?:'s| is)\s+wrong\s+(?:at|in|with)|location\s+health\s+(?:for|at|in)|health\s+(?:of|at|in))\s+(.+?)\??$/i)
  if (wrong) return { place: wrong[1].replace(/[?.!]+$/g, '').trim() }
  const gaps = cleaned.match(/^(?:please\s+)?(?:location\s+gaps?|orphans?|mismatches?)\s+(?:at|in|for)\s+(.+?)\??$/i)
  if (gaps) return { place: gaps[1].replace(/[?.!]+$/g, '').trim() }
  return null
}

export function parseCostSnap(text: string) {
  const cleaned = text.trim()
  if (!/\b(cost|depreciat|book\s+value|valuation)\b/i.test(cleaned)) return null
  if (!/\b(snap(?:shot)?|by\s+company|by\s+categor|by\s+age|age\s+band|mail|email|chart)\b/i.test(cleaned)
    && !/^(?:please\s+)?(?:show|open|send|email)\s+(?:the\s+)?(?:cost|depreciation)\b/i.test(cleaned)) {
    return null
  }
  let groupBy: CostGroupBy = 'company'
  if (/\bcategor/i.test(cleaned) || /\basset\s+type/i.test(cleaned)) groupBy = 'category'
  else if (/\bage\b/i.test(cleaned)) groupBy = 'age'
  const send = /\b(send|email|e-mail|mail)\b/i.test(cleaned)
  return { groupBy, send }
}

export function parseHistory(text: string) {
  const cleaned = text.trim()
  const whoHad = cleaned.match(/^(?:please\s+)?who\s+had\s+(.+?)(?:\s+(?:last|before))?(?:\s+and\s+when(?:\s+was\s+it\s+last\s+moved)?)?\??$/i)
  if (whoHad) return { tag: whoHad[1].replace(/[?.!]+$/g, '').trim() }
  const hist = cleaned.match(/^(?:please\s+)?(?:history|custody|trail)\s+(?:of|for|on)\s+(.+)$/i)
  if (hist) return { tag: hist[1].replace(/[?.!]+$/g, '').trim() }
  const moved = cleaned.match(/^(?:please\s+)?when\s+was\s+(.+?)\s+last\s+moved\??$/i)
  if (moved) return { tag: moved[1].replace(/[?.!]+$/g, '').trim() }
  return null
}

export function parseBulkAssign(text: string) {
  const cleaned = text.trim()
  const multi = cleaned.match(/^(?:please\s+)?(?:bulk\s+)?assign\s+(.+?)\s+to\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.+)$/i)
  if (!multi) return null
  const left = multi[1].trim()
  // Single-tag assign stays on the existing parser (no commas / "and" / "these").
  if (!/,| and |these|all\b/i.test(left) && !/\d+\s+(?:laptops?|assets?|items?)/i.test(left)) return null
  return {
    rawAssets: left,
    role: (multi[2]?.toLowerCase() || null) as 'user' | 'employee' | 'consultant' | 'intern' | null,
    who: multi[3].replace(/[?.!]+$/g, '').trim(),
  }
}

export function parseBulkReturn(text: string) {
  const cleaned = text.trim()
  const ret = cleaned.match(/^(?:please\s+)?(?:bulk\s+)?(?:return|check\s*in|unassign)\s+(?:everything|all(?:\s+assets?)?)\s+(?:at|in|from|for)\s+(.+?)(?:\s+because\s+(.+))?$/i)
  if (ret) {
    return {
      placeOrWho: ret[1].replace(/[?.!]+$/g, '').trim(),
      reason: (ret[2] || 'Bulk return via Tag').trim(),
      mode: 'place' as const,
    }
  }
  const listed = cleaned.match(/^(?:please\s+)?(?:bulk\s+)?(?:return|check\s*in|unassign)\s+(.+?)(?:\s+because\s+(.+))?$/i)
  if (!listed) return null
  const left = listed[1].trim()
  if (!/,| and |these\b/i.test(left)) return null
  if (/\bto\b/i.test(left)) return null
  return {
    placeOrWho: left,
    reason: (listed[2] || 'Bulk return via Tag').trim(),
    mode: 'tags' as const,
  }
}

export function parseReplace(text: string) {
  const cleaned = text.trim()
  const a = cleaned.match(/^(?:please\s+)?replace\s+(.+?)(?:'s)?\s+(?:laptop|desktop|mobile|phone|asset)?\s*with\s+(.+?)(?:\s+(?:and\s+)?(?:check\s*(?:the\s+)?old\s+(?:one\s+)?in|return\s+(?:the\s+)?old))?(?:\s+because\s+(.+))?$/i)
  if (a) {
    return {
      holderOrOld: a[1].replace(/[?.!]+$/g, '').trim(),
      newTag: a[2].replace(/[?.!]+$/g, '').trim(),
      reason: (a[3] || 'Replace via Tag').trim(),
    }
  }
  const b = cleaned.match(/^(?:please\s+)?(?:swap|replace)\s+(.+?)\s+(?:with|for)\s+(.+?)(?:\s+because\s+(.+))?$/i)
  if (!b) return null
  return {
    holderOrOld: b[1].replace(/[?.!]+$/g, '').trim(),
    newTag: b[2].replace(/[?.!]+$/g, '').trim(),
    reason: (b[3] || 'Replace via Tag').trim(),
  }
}

export function parseOnboard(text: string) {
  const cleaned = text.trim()
  const a = cleaned.match(/^(?:please\s+)?(?:new\s+joiner|onboard(?:ing)?(?:\s+pack)?)\s*:?\s*(.+?)(?:\s+for\s+(.+))?$/i)
  if (a) {
    return {
      kit: a[1].replace(/[?.!]+$/g, '').trim(),
      who: (a[2] || '').replace(/[?.!]+$/g, '').trim(),
    }
  }
  const b = cleaned.match(/^(?:please\s+)?(?:onboard|set\s+up)\s+(.+?)\s+with\s+(.+)$/i)
  if (!b) return null
  return {
    who: b[1].replace(/[?.!]+$/g, '').trim(),
    kit: b[2].replace(/[?.!]+$/g, '').trim(),
  }
}

export function parseOffboard(text: string) {
  const cleaned = text.trim()
  const a = cleaned.match(/^(?:please\s+)?(?:offboard(?:ing)?(?:\s+pack)?|recover\s+all\s+assets|list\s+and\s+recover)\s+(?:for\s+)?(.+?)(?:\s+before\s+last\s+day)?(?:\s+because\s+(.+))?$/i)
  if (a) {
    return {
      who: a[1].replace(/[?.!]+$/g, '').trim(),
      reason: (a[2] || 'Offboarding recovery via Tag').trim(),
    }
  }
  return null
}

export function parsePoDraft(text: string) {
  return /^(?:please\s+)?(?:draft|create\s+draft|prefill|fill)\s+(?:an?\s+)?(?:asset\s+)?(?:from|using)\s+(?:(?:the|a|an)\s+)?(?:invoice|po|purchase\s+order|grn|goods\s+receipt)\b/i.test(text.trim())
    || /^(?:please\s+)?(?:invoice|po|grn)\s+(?:to\s+)?draft\b/i.test(text.trim())
}

/** Split “A, B and C” or bare tags into candidates */
export function splitAssetRefs(raw: string): string[] {
  return raw
    .replace(/\bthese\b/gi, ' ')
    .replace(/\b(?:laptops?|desktops?|mobiles?|phones?|assets?|items?)\b/gi, ' ')
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((part) => part.replace(/^(?:the\s+)?/i, '').trim())
    .filter((part) => part.length >= 2 && /[0-9A-Za-z-]/.test(part))
}

/** Kit phrase → preferred category search tokens */
export function kitTokens(kit: string): string[] {
  const lower = kit.toLowerCase()
  const tokens: string[] = []
  if (/\blaptop\b/.test(lower)) tokens.push('laptop')
  if (/\bmouse\b/.test(lower)) tokens.push('mouse')
  if (/\bbag\b|\bbackpack\b/.test(lower)) tokens.push('bag')
  if (/\bheadset\b|\bheadphone\b/.test(lower)) tokens.push('headset')
  if (/\bmonitor\b|\bscreen\b/.test(lower)) tokens.push('monitor')
  if (/\bkeyboard\b/.test(lower)) tokens.push('keyboard')
  if (/\bphone\b|\bmobile\b/.test(lower)) tokens.push('mobile')
  if (!tokens.length) {
    return kit
      .split(/\s*(?:\+|\/|,| and )\s*/i)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
  }
  return tokens
}

export function ageBand(purchaseDate: string | null | undefined): string {
  if (!purchaseDate) return 'Unknown age'
  const then = new Date(purchaseDate)
  if (Number.isNaN(then.getTime())) return 'Unknown age'
  const years = (Date.now() - then.getTime()) / (365.25 * 24 * 3600 * 1000)
  if (years < 1) return '0–1 years'
  if (years < 3) return '1–3 years'
  if (years < 5) return '3–5 years'
  return '5+ years'
}

/** Normalize people labels for fuzzy match (codes, @badges, punctuation). */
export function normalizePerson(value: string) {
  return value
    .toLowerCase()
    .replace(/@/g, ' ')
    .replace(/[()[\]{}.,_/\\|+]+/g, ' ')
    .replace(/\b(mr|mrs|ms|dr)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Score how well a directory label matches what the user said (higher is better). */
export function personScore(label: string, who: string) {
  const name = normalizePerson(label)
  const needle = normalizePerson(who)
  if (!needle || needle.length < 2) return 0
  if (name === needle) return 100
  if (name.startsWith(`${needle} `) || name.endsWith(` ${needle}`)) return 90
  if (name.includes(` ${needle} `) || name.includes(`(${needle})`)) return 85
  // Employee / username codes: EMP-123, murugesh.k
  const code = needle.replace(/\s+/g, '')
  if (code.length >= 3 && (name.includes(code) || name.replace(/\s+/g, '').includes(code))) return 80
  const nameParts = name.split(' ').filter(Boolean)
  const whoParts = needle.split(' ').filter(Boolean)
  if (!whoParts.length) return 0
  const hits = whoParts.filter((part) => nameParts.some((n) => n === part || n.startsWith(part) || part.startsWith(n)))
  if (hits.length === whoParts.length) return 70 + hits.length
  if (hits.length && hits.length >= Math.ceil(whoParts.length / 2)) return 40 + hits.length * 5
  // Single-token partial (Murugesh vs Murugesan)
  if (whoParts.length === 1 && nameParts.some((n) => n.startsWith(whoParts[0]) || whoParts[0].startsWith(n))) {
    const part = whoParts[0]
    if (part.length >= 4) return 35
  }
  return 0
}

const BRANDS = /\b(dell|hp|lenovo|apple|asus|acer|samsung|microsoft|beetel|cisco|logitech|canon|epson|brother)\b/i
const ASSET_KINDS = /\b(laptops?|desktops?|monitors?|phones?|mobiles?|tablets?|servers?|printers?|chairs?|desks?|tables?)\b/i

/** Slot fill for create/edit drive: cost, serial, brand, type, etc. */
export function parseDriveFillSlots(text: string): TagFormFillStep[] {
  let rest = text.trim().replace(/[?.!]+$/g, '')
  rest = rest
    .replace(/^(?:please\s+)?(?:create|add|register)\s+(?:an?\s+)?(?:new\s+)?(?:asset\s+)?/i, '')
    .replace(/^(?:please\s+)?(?:set|fill|update|enter|put|use)\s+/i, '')
    .trim()

  const steps: TagFormFillStep[] = []

  const cost = rest.match(/\b(?:cost|price|for)\s*(?:of\s+|is\s+|at\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d+)?)/i)
    || rest.match(/(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.\d+)?)/i)
  if (cost) {
    steps.push({ field: 'purchase_cost', value: cost[1].replace(/,/g, ''), label: 'Purchase cost' })
    rest = rest.replace(cost[0], ' ')
  }

  const serial = rest.match(/\bserial(?:\s*(?:no|number|#))?\s*[:=]?\s*([A-Za-z0-9-]{3,})/i)
  if (serial) {
    steps.push({ field: 'serial', value: serial[1], label: 'Serial' })
    rest = rest.replace(serial[0], ' ')
  }

  const po = rest.match(/\b(?:po|order(?:\s*number)?|purchase\s*order)\s*[:=]?\s*([A-Za-z0-9/-]+)/i)
  if (po) {
    steps.push({ field: 'order_number', value: po[1], label: 'PO number' })
    rest = rest.replace(po[0], ' ')
  }

  const date = rest.match(/\b(?:purchase\s+)?date\s*[:=]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i)
  if (date) {
    steps.push({ field: 'purchase_date', value: date[1], label: 'Purchase date' })
    rest = rest.replace(date[0], ' ')
  }

  const place = rest.match(/\b(?:in|at|near|around)\s+([A-Za-z][A-Za-z0-9 .'-]{1,40}?)(?=\s+(?:cost|serial|po|order|notes?|with)\b|$)/i)
  if (place) {
    steps.push({ field: 'rtd_location_id', value: place[1].trim(), label: 'Location', byLabel: true })
    rest = rest.replace(place[0], ' ')
  }

  const notes = rest.match(/\bnotes?\s*[:=]\s*(.+)$/i)
  if (notes) {
    steps.push({ field: 'notes', value: notes[1].trim(), label: 'Notes' })
    rest = rest.replace(notes[0], ' ')
  }

  const kind = rest.match(ASSET_KINDS)
  if (kind) {
    const singular = kind[1].replace(/s$/i, '')
    steps.unshift({ field: 'category_id', value: singular, label: 'Asset type', byLabel: true })
    rest = rest.replace(kind[0], ' ')
  }

  const brand = rest.match(BRANDS)
  if (brand) {
    steps.push({ field: 'manufacturer_id', value: brand[1], label: 'Manufacturer', byLabel: true })
    rest = rest.replace(brand[0], ' ')
  }

  const inch = rest.match(/\b(\d{2})\s*(?:inch|in|"|”)\b/i)
  if (inch) {
    const hint = `${inch[1]} inch`
    const existing = steps.find((s) => s.field === 'notes')
    if (existing) existing.value = `${existing.value} ${hint}`.trim()
    else steps.push({ field: 'notes', value: hint, label: 'Notes' })
    rest = rest.replace(inch[0], ' ')
  }

  rest = rest.replace(/\b(asset|new|an|a|the|with|and|set|fill|update|enter|put|use)\b/gi, ' ').replace(/\s+/g, ' ').trim()
  if (rest.length >= 3 && !steps.some((s) => s.field === 'notes')) {
    steps.push({ field: 'notes', value: rest, label: 'Notes' })
  }

  return steps
}

/** Speak-style create: “create Dell laptop cost 45000 serial ABC in Bazullah”. */
export function parseCreateDrive(text: string): { steps: TagFormFillStep[]; raw: string } | null {
  const cleaned = text.trim().replace(/[?.!]+$/g, '')
  if (!/^(?:please\s+)?(?:create|add|register)\b/i.test(cleaned)) return null
  if (/^(?:please\s+)?(?:create|add|register)\s+(?:an?\s+)?(?:new\s+)?asset\s*$/i.test(cleaned)) {
    return { steps: [], raw: cleaned }
  }
  // Bare “create an asset” with no slots → empty steps (open form only)
  if (!/\b(cost|serial|po|order|in|at|for|dell|hp|lenovo|laptop|desktop|phone|notes?)\b/i.test(cleaned)
    && /^(?:please\s+)?(?:create|add|register)\s+(?:an?\s+)?(?:new\s+)?asset\b/i.test(cleaned)
    && cleaned.split(/\s+/).length <= 4) {
    return { steps: [], raw: cleaned }
  }

  return { steps: parseDriveFillSlots(cleaned), raw: cleaned }
}

/** Follow-up while create form is open: “Dell laptop cost 1200 serial ABC”, “set cost 1500”. */
export function parseCreateDriveFollowup(text: string): TagFormFillStep[] | null {
  const cleaned = text.trim().replace(/[?.!]+$/g, '')
  if (/^(?:please\s+)?(?:create|add|register)\b/i.test(cleaned)) return null
  if (/^(?:save\s+draft|create|stop|cancel|update)\s*$/i.test(cleaned)) return null
  if (!/\b(cost|price|serial|po|order|date|notes?|dell|hp|lenovo|apple|laptop|desktop|phone|monitor|set|fill)\b/i.test(cleaned)
    && !/(?:rs\.?|inr|₹)\s*[0-9]/i.test(cleaned)) {
    return null
  }
  const steps = parseDriveFillSlots(cleaned)
  return steps.length ? steps : null
}

/** Edit drive: “edit AM-000010 set notes battery swell”, “change serial of TAG to X”. */
export function parseEditDrive(text: string): { tag: string; steps: TagFormFillStep[] } | null {
  const cleaned = text.trim().replace(/[?.!]+$/g, '')
  const editSet = cleaned.match(
    /^(?:please\s+)?(?:edit|update)\s+(\S+)\s+(?:and\s+)?(?:set|change)\s+(.+)$/i,
  )
  const onForm = cleaned.match(
    /^(?:please\s+)?(?:edit|open(?:\s+the)?\s+edit(?:\s+form)?(?:\s+for)?)\s+(\S+)\s+(?:on\s+the\s+form\s+)?(?:set|change)\s+(.+)$/i,
  )
  const match = editSet || onForm
  if (!match) {
    // “edit TAG notes: …”
    const notesEdit = cleaned.match(/^(?:please\s+)?edit\s+(\S+)\s+notes?\s*[:=]\s*(.+)$/i)
    if (!notesEdit) return null
    return {
      tag: notesEdit[1].trim(),
      steps: [{ field: 'notes', value: notesEdit[2].trim(), label: 'Notes' }],
    }
  }

  const tag = match[1].trim()
  let rest = match[2].trim()
  const steps: TagFormFillStep[] = []

  const serial = rest.match(/^(?:the\s+)?serial\s+(?:to\s+)?(.+)$/i)
  if (serial) steps.push({ field: 'serial', value: serial[1].trim(), label: 'Serial' })

  const notes = rest.match(/^(?:the\s+)?notes?\s+(?:to\s+)?(.+)$/i)
  if (notes) steps.push({ field: 'notes', value: notes[1].trim(), label: 'Notes' })

  const cost = rest.match(/^(?:the\s+)?(?:cost|purchase\s+cost)\s+(?:to\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d+)?)/i)
  if (cost) steps.push({ field: 'purchase_cost', value: cost[1].replace(/,/g, ''), label: 'Purchase cost' })

  const location = rest.match(/^(?:the\s+)?location\s+(?:to\s+)?(.+)$/i)
  if (location) steps.push({ field: 'rtd_location_id', value: location[1].trim(), label: 'Location', byLabel: true })

  const status = rest.match(/^(?:the\s+)?status\s+(?:to\s+)?(.+)$/i)
  if (status) steps.push({ field: 'status_id', value: status[1].trim(), label: 'Status', byLabel: true })

  if (!steps.length) {
    // “set notes battery swell” without “notes” keyword mid-phrase
    const looseNotes = rest.match(/^notes?\s+(.+)$/i) || rest.match(/^(.+)$/)
    if (looseNotes && /note/i.test(rest)) {
      steps.push({ field: 'notes', value: looseNotes[1].trim(), label: 'Notes' })
    }
  }

  if (!steps.length) return null
  return { tag, steps }
}

/**
 * Voice-style browse: “stock Dell 14 inch”, “laptops free in Nungambakkam”.
 */
export function parseVoiceBrowse(text: string) {
  const cleaned = text.trim()
  if (/\bassign\b|\bemail\b|\breport\b|\binsight\b|\baudit\b/i.test(cleaned)) return null
  if (/\bcreate\b|\badd\b|\bregister\b/i.test(cleaned)) return null

  const freeIn = cleaned.match(
    /^(?:please\s+)?(?:(?:show|list|find|get)\s+)?(?:(\w+)\s+)?(?:free|available|in\s+stock|unassigned|ready)\s+(?:(?:assets?|laptops?|desktops?|phones?|mobiles?)\s+)?(?:in|at|near|around)\s+(.+)$/i,
  )
  if (freeIn) {
    const kind = (freeIn[1] || '').toLowerCase()
    const place = freeIn[2].replace(/[?.!]+$/g, '').trim()
    const bits = [kind && !/^(assets?|items?)$/.test(kind) ? kind : '', place].filter(Boolean)
    return { status: 'RTD' as const, query: bits.join(' '), place }
  }

  const stockOf = cleaned.match(
    /^(?:please\s+)?(?:stock|in\s+stock|rtd|free|available)\s+(.+)$/i,
  )
  if (stockOf) {
    const rest = stockOf[1]
      .replace(/\b(in|at|near|around)\s+/gi, ' ')
      .replace(/\b(assets?|items?|ones?)\b/gi, ' ')
      .replace(/[?.!]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (rest.length >= 2) return { status: 'RTD' as const, query: rest, place: '' }
  }

  const laptopsPlace = cleaned.match(
    /^(?:please\s+)?(?:(\w+)\s+)?(?:free|available|in\s+stock)\s+(?:in|at)\s+(.+)$/i,
  )
  if (laptopsPlace) {
    const kind = (laptopsPlace[1] || '').toLowerCase()
    const place = laptopsPlace[2].replace(/[?.!]+$/g, '').trim()
    return {
      status: 'RTD' as const,
      query: [kind && !/^(assets?|items?)$/.test(kind) ? kind : '', place].filter(Boolean).join(' '),
      place,
    }
  }

  return null
}

export function summarizeHistory(rows: Record<string, unknown>[]) {
  const lines = rows.slice(0, 12).map((row) => {
    const action = String(row.action_type || row.action || 'update')
    const when = String(row.action_date || row.created_at || '')
    const who = String(row.target_name || row.admin || '—')
    const note = String(row.note || row.action_source || '').trim()
    return {
      when,
      action,
      who,
      detail: note || String(row.admin ? `by ${row.admin}` : ''),
    }
  })
  const checkouts = rows.filter((row) => String(row.action_type || '') === 'checkout')
  const lastCheckout = checkouts[0]
  const transfers = rows.filter((row) => /transfer|replace/i.test(String(row.action_type || '')))
  const lastMove = transfers[0] || rows.find((row) => /checkout|checkin|transfer|replace/i.test(String(row.action_type || '')))
  return {
    lines,
    lastHolder: lastCheckout
      ? String(lastCheckout.target_name || '—')
      : null,
    lastCheckoutAt: lastCheckout ? String(lastCheckout.action_date || '') : null,
    lastMovedAt: lastMove ? String(lastMove.action_date || '') : null,
    lastMoveAction: lastMove ? String(lastMove.action_type || '') : null,
  }
}
