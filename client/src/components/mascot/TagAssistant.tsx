import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/AuthContext'
import { ApiError, api, consultantsApi, dashboardApi, hardwareApi, internsApi, mastersApi, usersApi, type MorningTriageCounts } from '../../api/client'
import { employeesApi } from '../../api/employees'
import { parsePoFile } from '../AssetAttachments'
import { formatAppDateTime } from '../../lib/datetime'
import { formatINR } from '../../utils/money'
import type { TagPose } from './TagGuide'
import { TagChart, chartPng, downloadChart, insightSlices, statusSlices, type ChartSlice, type TagInsight } from './TagChart'
import {
  ageBand,
  kitTokens,
  parseAuditPack,
  parseBulkAssign,
  parseBulkReturn,
  parseCostSnap,
  parseCreateDrive,
  parseCreateDriveFollowup,
  parseEditDrive,
  parseHistory,
  parseLocationHealth,
  parseOffboard,
  parseOnboard,
  parsePoDraft,
  parseReplace,
  parseVoiceBrowse,
  personScore,
  splitAssetRefs,
  summarizeHistory,
  type PackStep,
} from './tagWorkflows'
import {
  TAG_CHECKOUT_HIGHLIGHT,
  TAG_FORM_STEP,
  dispatchTagFormAction,
  dispatchTagFormFill,
  pause as drivePause,
  waitForTagFormReady,
  waitForTagFormResult,
  type TagFormFillStep,
} from './tagFormDrive'

function celebrate(title: string, detail: string) {
  window.dispatchEvent(new CustomEvent('tag-celebrate', { detail: { title, detail } }))
}

type ReportKind =
  | 'summary'
  | 'stock'
  | 'assigned'
  | 'depreciation'
  | 'maintenance'
  | 'unaccepted'
  | 'licenses'
  | 'accessories'
  | 'activity'
  | 'search'

type Person = { kind: 'user' | 'employee' | 'consultant' | 'intern'; id: number; name: string; detail: string }

type HolderKind = 'user' | 'employee' | 'consultant' | 'intern'

type HolderPick = {
  kind: HolderKind
  id: number
  name: string
  purpose: 'assign' | 'holdings'
  assetId?: number
  assetTag?: string
}

type Notice = { label: string; count: number; href: string }

type AssetCard = {
  id: number
  tag: string
  name: string
  serial: string
  status: string
  model: string
  holder: string
  company: string
  location: string
  cost: string
}

type Hit = { id: number; tag: string; name: string; status: string }

type ReportCard = {
  kind: ReportKind
  query: string
  title: string
  href: string
  columns: [string, string][]
  rows: Record<string, unknown>[]
  total: number
  insight?: TagInsight
}

type Proposal = {
  assetId: number
  tag: string
  summary: string
  action?: 'update' | 'checkout' | 'checkin' | 'replace'
  body: Record<string, string | number>
  newAssetId?: number
  applied?: boolean
  before?: { label: string; value: string }[]
  after?: { label: string; value: string }[]
  required?: string[]
  permissions?: { need: string; ok: boolean }[]
  lessons?: string[]
}

type PackCard = {
  title: string
  summary: string
  steps: PackStep[]
  applied?: boolean
  before?: { label: string; value: string }[]
  after?: { label: string; value: string }[]
  required?: string[]
  permissions?: { need: string; ok: boolean }[]
  lessons?: string[]
}

type HistoryLine = { when: string; action: string; who: string; detail: string }

type AuditLink = { label: string; href: string; count?: number }

type DraftHint = {
  id: number
  label: string
  missing: string[]
  href: string
  updated_at?: string | null
}

type DriveConfirm = {
  mode: 'create' | 'edit'
  resolved?: boolean
}

type NextChip = { id: string; label: string; prompt: string }

type TriageChip = { id: string; label: string; href?: string; prompt?: string }

type ChatItem = {
  id: number
  from: 'user' | 'tag'
  text: string
  at?: string
  asset?: AssetCard
  hits?: Hit[]
  report?: ReportCard
  proposal?: Proposal
  pack?: PackCard
  historyLines?: HistoryLine[]
  auditLinks?: AuditLink[]
  costSlices?: ChartSlice[]
  poAttach?: boolean
  createLink?: boolean
  walkLink?: { href: string; label: string }
  drafts?: DraftHint[]
  picks?: HolderPick[]
  notices?: Notice[]
  driveConfirm?: DriveConfirm
  nexts?: NextChip[]
}

type ThreadRow = { id: number; title: string; updated_at?: string | null }

const FEATURE_CHIPS: NextChip[] = [
  { id: 'attention', label: 'What needs attention', prompt: 'what needs attention' },
  { id: 'stock', label: 'In stock assets', prompt: 'list in stock assets' },
  { id: 'assigned', label: 'Assigned assets', prompt: 'list assigned assets' },
  { id: 'create', label: 'Create an asset', prompt: 'create an asset' },
  { id: 'audit', label: 'Audit pack', prompt: 'audit pack' },
  { id: 'cost', label: 'Cost snapshot', prompt: 'cost snapshot by company' },
  { id: 'draft', label: 'Finish this draft', prompt: 'finish this draft' },
  { id: 'po', label: 'Draft from PO', prompt: 'draft from PO' },
  { id: 'qr', label: 'Generate missing QR', prompt: 'generate missing qr' },
  { id: 'email', label: 'Email me the insights', prompt: 'email me an insightful report' },
  { id: 'who', label: 'Who am I', prompt: 'who am I' },
  { id: 'holdings', label: "Find someone's assets", prompt: '__holdings_draft__' },
]

/** Fix messy chat: typos, curly quotes, collapsed spacing — before parsers run. */
function normalizeTalk(raw: string) {
  let text = raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  const fixes: Array<[RegExp, string]> = [
    [/\basste?s?\b/gi, 'assets'],
    [/\bass+in+g\b/gi, 'assign'],
    [/\bunass+in+g\b/gi, 'unassign'],
    [/\binstock\b|\bin\-stock\b|\bintock\b/gi, 'in stock'],
    [/\bdeatils?\b|\bdetials?\b/gi, 'details'],
    [/\bwats\b|\bwht\b|\bwhtas\b/gi, 'what'],
    [/\bpls\b|\bplz\b|\bplzz\b/gi, 'please'],
    [/\bcud\b|\bcould\s+u\b/gi, 'could you'],
    [/\bcan\s+u\b/gi, 'can you'],
    [/\bserail\b|\bsrial\b/gi, 'serial'],
    [/\bhisotry\b|\bhistry\b/gi, 'history'],
    [/\batention\b|\battentin\b|\battentiom\b/gi, 'attention'],
    [/\bcreat\b/gi, 'create'],
  ]
  for (const [pattern, repl] of fixes) text = text.replace(pattern, repl)
  return text.trim()
}

function parseGreeting(text: string) {
  const t = text.trim().replace(/[!?.]+$/g, '').trim()
  if (!t) return null
  // English + common Tamil/Indian greetings (vanakkam / vankkam / namaste…)
  if (/^(hi+|hii+|he+y+|hello+|hola|yo|sup|hai+|good\s*(morning|afternoon|evening|noon)|gm|ge|vann?akk?am+|vankkam+|namaste|namaskar+|salaam|salam|da|macha|bro)$/i.test(t)) {
    return 'hello' as const
  }
  if (/^(thanks|thank\s*you|thx|ty|tysm|appreciate\s*it|cheers|nandri|thanks?\s*da)$/i.test(t)) {
    return 'thanks' as const
  }
  if (/^(bye|goodbye|good\s*night|gn|see\s*ya|cya|later|poi\s*ittu\s*varen)$/i.test(t)) {
    return 'bye' as const
  }
  if (/^(ok+|okay|cool|great|nice|awesome|perfect|got\s*it|sure|alright|all\s*right|yes+|yep|yeah|yup|no+|nope|seri|sari)$/i.test(t)) {
    return 'ack' as const
  }
  return null
}

function parseHelp(text: string) {
  const t = text.trim()
  if (/^(help|help me|need help|i need help|what can you do|what do you do|commands?|options?|menu|\?+|how (?:do|to) (?:use|start).*)$/i.test(t)) {
    return true
  }
  // Tanglish: “help venum”, “help theva”, “enna help”
  if (/^(help\s+(?:venum|venuma|venumaa|theva|thevai|please|pls|plz)|(?:enna|epdi)\s+help|help\s+enna)$/i.test(t)) {
    return true
  }
  if (/\bhelp\b.+\b(venum|venuma|theva|thevai|please|needed?)\b/i.test(t)) return true
  if (/\b(need|want|wanna)\s+help\b/i.test(t)) return true
  return false
}

/** Bare “asset” / “assets” — guide, don’t search the word itself. */
function parseVagueAsset(text: string) {
  return /^(assets?|hardware|devices?|inventory|items?|equipments?)$/i.test(text.trim())
}

/** Default when Tag does not understand — guide, don’t hard-lock to a fixed menu. */
function unknownReply(raw: string) {
  const shown = raw.trim().slice(0, 80)
  return {
    text: shown
      ? `I’m not sure what “${shown}” means in Asset Management. I can look up people & assets, list in-stock / assigned gear, create or assign, drafts / PO, audit & cost, QR, alerts, or email an insight — ask in plain English or tap a chip below.`
      : 'I’m not sure what you need. Ask about people & assets, stock, create/assign, drafts, audit, cost, QR, or alerts — or tap a chip below.',
  }
}

const DEVICE_OR_BRAND = /^(dell|hp|lenovo|apple|acer|asus|samsung|xiaomi|oneplus|laptop|laptops|desktop|desktops|mouse|monitor|iphone|ipad|android|mobile|phone|phones|tablet|macbook|yoga|thinkpad|surface|chromebook|printer|projector|asset|assets|hardware|device|devices|stock|assigned|draft|create|audit|cost|report|summary|windows|macos)$/i

function looksLikePersonQuery(query: string) {
  const t = query.trim()
  if (t.length < 2 || looksLikeAssetRef(t)) return false
  if (!/^[A-Za-z][A-Za-z .'-]*$/.test(t)) return false
  const words = t.split(/\s+/).filter(Boolean)
  if (words.length < 1 || words.length > 4) return false
  if (DEVICE_OR_BRAND.test(t)) return false
  return true
}

function looksLikeDeviceQuery(query: string) {
  const t = query.trim().toLowerCase()
  return /^(laptop|laptops|desktop|desktops|iphone|ipad|android|mobile|phone|phones|tablet|macbook|mouse|monitor|printer|projector|dell|hp|lenovo|apple|samsung)$/i.test(t)
}

function pickNextChips(used: Set<string>, exclude: string[] = [], count = 4): NextChip[] {
  const blocked = new Set([...exclude, ...used])
  const fresh = FEATURE_CHIPS.filter((chip) => !blocked.has(chip.id))
  const pool = fresh.length ? fresh : FEATURE_CHIPS.filter((chip) => !exclude.includes(chip.id))
  // Rotate so consecutive replies don't feel identical
  const offset = used.size % Math.max(pool.length, 1)
  return [...pool.slice(offset), ...pool.slice(0, offset)].slice(0, count)
}

function runChipPrompt(
  chip: NextChip,
  submit: (text: string) => Promise<void>,
  draftHoldings: () => void,
) {
  if (chip.prompt === '__holdings_draft__') {
    draftHoldings()
    return
  }
  void submit(chip.prompt)
}

const COST_COLORS = ['#17a2b4', '#f2761c', '#0c9f68', '#e5304a', '#0284c7', '#334155', '#2cc4d4', '#ffbe55']

const HREF: Record<ReportKind, string> = {
  summary: '/reports',
  stock: '/hardware?status_type=RTD',
  assigned: '/hardware?status_type=Assigned',
  depreciation: '/reports/depreciation',
  maintenance: '/reports/maintenances',
  unaccepted: '/reports/unaccepted',
  licenses: '/reports/licenses',
  accessories: '/reports/accessories',
  activity: '/reports/activity',
  search: '/hardware',
}

function domainCode() {
  try {
    const v = localStorage.getItem('refex_active_domain')
    return v === 'it' || v === 'admin' ? v : ''
  } catch {
    return ''
  }
}

function named(value: unknown) {
  if (value && typeof value === 'object' && 'name' in value) {
    const name = (value as { name?: string | null }).name
    return name ? String(name) : '—'
  }
  if (value == null || value === '') return '—'
  return String(value)
}

function parseChange(text: string) {
  const status = text.match(/^(?:please\s+)?(?:set|change|update)\s+(?:the\s+)?status\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (status) return { tag: status[1].trim(), field: 'status' as const, value: status[2].trim() }
  const rename = text.match(/^(?:please\s+)?rename\s+(.+?)\s+to\s+(.+)$/i)
  if (rename) return { tag: rename[1].trim(), field: 'name' as const, value: rename[2].trim() }
  const note = text.match(/^(?:please\s+)?(?:add\s+)?note\s+(?:on|for)\s+(.+?)\s*:\s*(.+)$/i)
  if (note) return { tag: note[1].trim(), field: 'notes' as const, value: note[2].trim() }
  const serial = text.match(/^(?:please\s+)?(?:set|change)\s+(?:the\s+)?serial\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (serial) return { tag: serial[1].trim(), field: 'serial' as const, value: serial[2].trim() }
  const location = text.match(/^(?:please\s+)?(?:set|change)\s+(?:the\s+)?location\s+of\s+(.+?)\s+to\s+(.+)$/i)
  if (location) return { tag: location[1].trim(), field: 'location' as const, value: location[2].trim() }
  return null
}

function cleanWho(value: string) {
  return value
    .replace(/@/g, ' ')
    .replace(/\b(please|thanks|thank you)\b/gi, ' ')
    .replace(/[?.!,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function tagOrCurrent(raw: string) {
  const tag = raw.replace(/^the\s+/i, '').trim()
  if (!tag || /^(it|this|that|him|her|them|the asset|this asset|that asset)$/i.test(tag)) return ''
  return tag
}

function parseAssign(text: string) {
  const cleaned = text.trim().replace(/^(?:(?:please|then|now|ok|okay|and|so|also|just)\s+)+/i, '')

  // Follow-ups on the open asset: “assign to Murugesh”, “give it to …”, “check it out to …”
  const follow = cleaned.match(
    /^(?:(?:assign|give|hand)(?:\s+(?:over|out))?(?:\s+(?:it|this|that|him|her|them|the\s+asset))?|check\s*it\s*out)\s+to\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.+)$/i,
  )
  if (follow) {
    return { tag: '', role: asRole(follow[1]?.toLowerCase()), who: cleanWho(follow[2] || '') }
  }

  // Bare “to Murugesh” after an asset is already in focus
  const bareTo = cleaned.match(/^to\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.+)$/i)
  if (bareTo && cleanWho(bareTo[2] || '').length >= 2) {
    return { tag: '', role: asRole(bareTo[1]?.toLowerCase()), who: cleanWho(bareTo[2]) }
  }

  const withTo = cleaned.match(
    /^(?:assign|give|hand)(?:\s+(?:over|out))?\s+(.+?)\s+to\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.*)$/i,
  )
  if (withTo) {
    return {
      tag: tagOrCurrent(withTo[1] || ''),
      role: asRole(withTo[2]?.toLowerCase()),
      who: cleanWho(withTo[3] || ''),
    }
  }
  const bare = cleaned.match(/^(\S+)\s+to\s+(?:an?\s+)?(?:(employee|consultant|intern|user)\s+)?(.+)$/i)
  if (bare && /[0-9-]/.test(bare[1])) {
    return { tag: bare[1].trim(), role: asRole(bare[2]?.toLowerCase()), who: cleanWho(bare[3]) }
  }
  const onlyTag = cleaned.match(/^(?:assign|give|hand)(?:\s+(?:over|out))?\s+(\S+)$/i)
  if (onlyTag && !/^to$/i.test(onlyTag[1])) {
    return { tag: tagOrCurrent(onlyTag[1]), role: null, who: '' }
  }
  return null
}

function parseUnassign(text: string) {
  const match = text.match(/^(?:please\s+)?(?:unassign|check\s*in|return)\s+(.+?)(?:\s+(?:because|reason)\s+(.+))?$/i)
  if (!match) return null
  return { tag: match[1].replace(/[?.!]+$/g, '').trim(), reason: match[2]?.trim() || '' }
}

function cleanPersonWho(raw: string) {
  return raw
    .replace(/[?.!,]+$/g, '')
    .replace(/^(?:an?\s+|the\s+|my\s+)/i, '')
    .replace(/\b(please|thanks|thank you)\b/gi, ' ')
    .replace(/\b(assets?|laptops?|desktops?|phones?|hardware|devices?|equipment|stuff|things?|inventory)\b/gi, ' ')
    .replace(/\b(assigned|with|for|of|to|under|the|a|an|me|my|find|show|list|get|search|look|up|can|you|could|would|check)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function looksLikeAssetRef(value: string) {
  const v = value.trim()
  return /[0-9]/.test(v) || v.includes('-') || /^AM[-_]/i.test(v)
}

function stripTalkLead(text: string) {
  return text
    .trim()
    .replace(/[?.!]+$/g, '')
    .replace(/^(?:(?:please|hey|hi|ok|okay|so|also)\s+)*/i, '')
    .replace(/^(?:(?:can|could|would)\s+you\s+)+/i, '')
    .replace(/^(?:please\s+)+/i, '')
    .replace(/^(?:i\s+(?:just\s+)?(?:want|wanna|need|would like)\s+to\s+)/i, '')
    .replace(/^(?:i(?:'d| would)\s+like\s+to\s+)/i, '')
    .replace(/^(?:i\s+want\s+)/i, '')
    .trim()
}

function splitRoleWho(raw: string) {
  const m = raw.trim().match(/^(employee|consultant|intern|user)\s+(.+)$/i)
  if (m) return { role: asRole(m[1].toLowerCase()), whoRaw: m[2] }
  return { role: null as HolderKind | null, whoRaw: raw }
}

function holdingsFromWho(whoRaw: string, roleRaw?: string | HolderKind | null) {
  const split = roleRaw ? { role: asRole(String(roleRaw).toLowerCase()), whoRaw } : splitRoleWho(whoRaw)
  const who = cleanPersonWho(split.whoRaw)
  if (who.length < 2) return null
  if (looksLikeAssetRef(who)) return null
  if (/\b(audit|cost|snapshot|attention|drafts?|create|assign|unassign|history|report|summary|overview|in stock|rtd|ready to assign|deployed|missing|serial|unaccepted|depreciat|maintenance|licen[cs]e|accessor|activity|insight)\b/i.test(who)) return null
  return { role: split.role, who }
}

/** Talk-style holdings: “can you find raghul's asset”, “i want to see asset of gowtham s”. */
function parseHoldings(text: string) {
  const cleaned = stripTalkLead(text)
  const roleNc = '(?:employee|consultant|intern|user)'
  const stuff = '(?:assets?|laptops?|desktops?|phones?|hardware|devices?|equipment|stuff|things?|inventory)'
  const see = '(?:show|list|find|get|search(?:\\s+for)?|look\\s*up|check|see|view|open|display|pull\\s*up)'

  // what does X have / show me what X has
  {
    const m = cleaned.match(new RegExp(`^what(?:'s| is|s)?\\s+does\\s+(?:an?\\s+)?(?:${roleNc}\\s+)?(.+?)\\s+have$`, 'i'))
      || cleaned.match(new RegExp(`^(?:show|list|find|tell\\s+me)\\s+(?:me\\s+)?what\\s+(?:an?\\s+)?(?:${roleNc}\\s+)?(.+?)\\s+has$`, 'i'))
      || cleaned.match(/^what(?:'s| is)\s+(?:an?\s+)?(?:(?:employee|consultant|intern|user)\s+)?(.+?)\s+(?:got|holding)$/i)
    if (m) {
      const hit = holdingsFromWho(m[1])
      if (hit) return hit
    }
  }

  // X's assets / find|show X's asset
  {
    const m = cleaned.match(new RegExp(
      `^(?:(?:${see})\\s+(?:me\\s+)?)?(?:an?\\s+)?(?:${roleNc}\\s+)?(.+?)(?:'s|’s)\\s+${stuff}$`,
      'i',
    ))
    if (m) {
      const hit = holdingsFromWho(m[1])
      if (hit) return hit
    }
  }

  // assets with|for|of|belonging to X  /  see asset of X
  {
    const m = cleaned.match(new RegExp(
      `^(?:(?:${see})\\s+(?:me\\s+)?)?(?:the\\s+)?${stuff}\\s+(?:assigned\\s+)?(?:with|for|of|to|under|belonging\\s+to|held\\s+by)\\s+(?:an?\\s+)?(.+)$`,
      'i',
    ))
      || cleaned.match(new RegExp(`^(?:assets|list assets)\\s+(?:with|for|of)\\s+(?:an?\\s+)?(.+)$`, 'i'))
    if (m) {
      const hit = holdingsFromWho(m[1])
      if (hit) return hit
    }
  }

  // find|show|see assets for X  /  find X assets  /  gowtham assets
  {
    const m = cleaned.match(new RegExp(
      `^(?:${see})\\s+(?:me\\s+)?(?:the\\s+)?${stuff}\\s+(?:for|of|with)\\s+(?:an?\\s+)?(.+)$`,
      'i',
    ))
      || cleaned.match(new RegExp(
        `^(?:${see})\\s+(?:me\\s+)?(?:an?\\s+)?(?:${roleNc}\\s+)?(.+?)\\s+${stuff}$`,
        'i',
      ))
      || cleaned.match(new RegExp(
        `^(?:an?\\s+)?(?:${roleNc}\\s+)?([A-Za-z][A-Za-z .'-]{1,40})\\s+${stuff}$`,
        'i',
      ))
    if (m) {
      const hit = holdingsFromWho(m[1])
      if (hit) return hit
    }
  }

  // bare “show me gowtham” / “find priya” (person, not a tag)
  {
    const m = cleaned.match(new RegExp(
      `^(?:${see})\\s+(?:me\\s+)?(?:an?\\s+)?(?:${roleNc}\\s+)?([A-Za-z][A-Za-z .'-]{1,40})$`,
      'i',
    ))
    if (m && looksLikePersonQuery(m[1])) {
      const hit = holdingsFromWho(m[1])
      if (hit) return hit
    }
  }

  return null
}

function parseAttention(text: string) {
  return /^(?:please\s+)?(?:what needs attention|notifications?|alerts?|what(?:'s| is) due|anything due)\??$/i.test(text)
}

function asRole(value: string | undefined): HolderKind | null {
  if (value === 'user' || value === 'employee' || value === 'consultant' || value === 'intern') return value
  return null
}

function roleLabel(kind: HolderKind) {
  if (kind === 'consultant') return 'Consultant'
  if (kind === 'intern') return 'Intern'
  if (kind === 'user') return 'App user'
  return 'Employee'
}

function pause(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function parseQr(text: string) {
  return /\b(?:generate|create|mint)\b[\s\S]{0,24}\bqr\b|\bmissing qr\b/i.test(text)
}

function draftGaps(payload: Record<string, unknown>) {
  const missing: string[] = []
  if (!String(payload.category_id || '').trim()) missing.push('Asset type')
  if (!String(payload.manufacturer_id || '').trim()) missing.push('Manufacturer')
  if (!String(payload.model_id || '').trim()) missing.push('Model')
  if (!String(payload.status_id || '').trim()) missing.push('Status')
  if (!String(payload.company_id || '').trim() && !String(payload.legal_entity_id || '').trim()) {
    missing.push('Company or legal entity')
  }
  const cost = Number(payload.purchase_cost)
  if (!String(payload.purchase_cost || '').trim() || !Number.isFinite(cost) || cost <= 0) {
    missing.push('Purchase Cost (INR)')
  }
  return missing
}

function parseCreate(text: string) {
  return /^(?:please\s+)?(?:create|add|register|open)\s+(?:an?\s+)?(?:new\s+)?asset\b/i.test(text.trim())
}

function parseEdit(text: string) {
  const match = text.trim().match(/^(?:please\s+)?(?:edit|open(?:\s+the)?\s+edit(?:\s+form)?(?:\s+for)?|change\s+form\s+for)\s+(.+)$/i)
  if (!match) return null
  return { tag: tagOrCurrent(match[1]) }
}

function parsePrint(text: string) {
  const match = text.trim().match(/^(?:please\s+)?(?:print|open)\s+(?:the\s+)?(?:qr|label|barcode)(?:\s+(?:for|of|on))?\s+(.+)$/i)
    || text.trim().match(/^(?:please\s+)?print\s+(.+)$/i)
  if (!match) return null
  if (/\bmissing qr\b|\bgenerate\b/i.test(text)) return null
  return { tag: tagOrCurrent(match[1]) }
}

function parseGallery(text: string) {
  const match = text.trim().match(/^(?:please\s+)?(?:open|show|view)\s+(?:the\s+)?(?:gallery|photos?|captures?|images?)(?:\s+(?:for|of|on))?\s+(.+)$/i)
  if (!match) return null
  return { tag: tagOrCurrent(match[1]) }
}

function parseFilter(text: string) {
  const cleaned = text.trim()
  if (/\breport\b|\binsight\b|\bemail\b|\bassign\b/i.test(cleaned)) return null
  const explicit = /^(?:please\s+)?(?:open|filter|go to)\b/i.test(cleaned)
    || /\bfilter\b.+\b(by|to|for)\b/i.test(cleaned)
    || /\bmissing serial\b|\bno serial\b|\bserial missing\b/i.test(cleaned)
  const softShow = /^(?:please\s+)?(?:show|list)\b/i.test(cleaned)
  if (!explicit && !softShow) return null
  let status = ''
  if (/\bin stock\b|\brtd\b|\bready to assign\b/i.test(cleaned)) status = 'RTD'
  else if (/\bassigned\b|\bdeployed\b/i.test(cleaned)) status = 'Assigned'
  else if (/\bdrafts?\b/i.test(cleaned)) status = 'Draft'
  const serialMissing = /\bmissing serial\b|\bno serial\b|\bserial missing\b/i.test(cleaned)
  if (!status && !serialMissing) return null
  const query = cleaned
    .replace(/^(?:please\s+)?(?:show|open|filter|list|go to)\s+/i, '')
    .replace(/\b(in stock|rtd|ready to assign|assigned|deployed|drafts?|assets?|hardware|with|for|the|a|an|list|filter|missing serial|no serial|serial missing)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // Bare “list/show in stock assets” stays the chat report; cobrowse when filter is explicit or there is a search leftover.
  if (softShow && !explicit && !query && !serialMissing) return null
  return { status, serialMissing, query }
}

function parseDraft(text: string) {
  return /^(?:please\s+)?(?:finish|resume|continue|open|show)\s+(?:this\s+|my\s+|the\s+)?drafts?\b/i.test(text.trim())
    || /^(?:please\s+)?(?:what(?:'s| is)\s+)?(?:still\s+)?missing\s+(?:on|in|for)\s+(?:my\s+|this\s+|the\s+)?drafts?\b/i.test(text.trim())
}

function samePerson(name: string, who: string) {
  return personScore(name, who) >= 70
}

function errText(error: unknown) {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Tag could not finish that.'
}

function parseAsk(raw: string) {
  const text = raw.trim()
  const send = /\b(send|email|e-mail|mail|forward)\b/i.test(text)
  const includeSelf = /\b(me|myself)\b/i.test(text)
  let kind: ReportKind | null = null
  if (/depreciat/i.test(text)) kind = 'depreciation'
  else if (/\bmaint(enance)?\b|\brepair\b/i.test(text)) kind = 'maintenance'
  else if (/unaccepted|\bacceptance\b/i.test(text)) kind = 'unaccepted'
  else if (/licen[cs]e/i.test(text)) kind = 'licenses'
  else if (/accessor/i.test(text)) kind = 'accessories'
  else if (/\bactivity\b|audit trail/i.test(text)) kind = 'activity'
  else if (/\bunassigned\b|in stock|ready to assign/i.test(text)) kind = 'stock'
  else if (/\bassigned\b|\bdeployed\b|checked out/i.test(text)) kind = 'assigned'
  else if (/\bsummary\b|\boverview\b|how many|\beol\b|\binsights?\b|\binsightful\b|\bdetailed report\b|\bcharts?\b|\bpie\b|\bbars?\b/i.test(text)) kind = 'summary'

  let query = text
    .replace(/@\S+/g, ' ')
    // Keep device words (laptop, iphone…) so bare device searches still work.
    .replace(/\b(please|hey|hi|ok|okay|can|could|would|you|i|want|wanna|need|see|view|send|email|e-mail|mail|forward|to|me|myself|my|the|a|an|report|reports|for|of|and|this|that|it|tag|show|find|search|lookup|look|up|who|has|asset|assets)\b/gi, ' ')
    .replace(/[?.!,'’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!query) {
    const device = text.match(/\b(laptops?|desktops?|iphones?|ipads?|android|mobiles?|phones?|tablets?|macbooks?|mouse|monitors?|printers?|projectors?|dell|hp|lenovo|apple|samsung)\b/i)
    if (device) query = device[1]
  }
  const tagLike = /[0-9]/.test(query) || query.includes('-')
  if (tagLike && query.length >= 2) return { send, includeSelf, kind: 'search' as ReportKind, query }
  if (kind) return { send, includeSelf, kind, query: '' }
  if (query.length >= 2) return { send, includeSelf, kind: 'search' as ReportKind, query }
  return { send, includeSelf, kind, query: '' }
}

function showCell(key: string, value: unknown) {
  if (key === 'purchase_cost' || key === 'book_value' || key === 'cost') return formatINR(value)
  if (key === 'action_date' || key === 'created_at' || key === 'start_date') return formatAppDateTime(value) || '—'
  return named(value)
}

async function loadInsight(): Promise<TagInsight | undefined> {
  const domain = domainCode()
  try {
    return await api<TagInsight>(`/reports/assistant/insights${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`)
  } catch {
    return undefined
  }
}

async function loadReport(kind: ReportKind, query: string): Promise<ReportCard> {
  const domain = domainCode()
  const d = domain ? `&domain=${encodeURIComponent(domain)}` : ''
  if (kind === 'summary') {
    const hub = await api<Record<string, number>>(`/reports/hub${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`)
    const rows = [
      { item: 'EOL due', count: hub.eol_due ?? 0 },
      { item: 'Due for unassign', count: hub.checkin_due ?? 0 },
      { item: 'Waiting for acceptance', count: hub.pending_acceptance ?? 0 },
      { item: 'Licenses exhausted', count: hub.licenses_exhausted ?? 0 },
    ]
    return {
      kind, query, title: 'Asset summary', href: HREF.summary, total: rows.length,
      columns: [['item', 'Item'], ['count', 'Count']],
      rows,
      insight: await loadInsight(),
    }
  }
  if (kind === 'stock' || kind === 'assigned') {
    const assignment = kind === 'assigned' ? 'assigned' : 'unassigned'
    const data = await api<{ total: number; rows: Record<string, unknown>[] }>(
      `/reports/custom?assignment_status=${assignment}&limit=8&fields=asset_tag,name,serial,status,assigned_to,location${d}`,
    )
    return {
      kind,
      query,
      title: kind === 'assigned' ? 'Assigned assets' : 'In stock assets',
      href: HREF[kind],
      total: data.total,
      columns: [['asset_tag', 'Tag'], ['asset_name', 'Name'], ['serial', 'Serial'], ['status', 'Status'], ['assigned_to', 'With'], ['location', 'Location']],
      rows: data.rows || [],
      insight: await loadInsight(),
    }
  }
  if (kind === 'search') throw new Error('Search stays on the asset list')
  const path: Record<Exclude<ReportKind, 'summary' | 'stock' | 'assigned' | 'search'>, string> = {
    depreciation: '/reports/depreciation',
    maintenance: '/reports/maintenances',
    unaccepted: '/reports/unaccepted',
    licenses: '/reports/licenses',
    accessories: '/reports/accessories',
    activity: '/reports/activity?limit=8',
  }
  const columns: Record<string, [string, string][]> = {
    depreciation: [['asset_tag', 'Tag'], ['name', 'Name'], ['purchase_cost', 'Cost'], ['book_value', 'Book value']],
    maintenance: [['asset_tag', 'Tag'], ['title', 'Title'], ['start_date', 'Start'], ['supplier_name', 'Supplier']],
    unaccepted: [['asset_tag', 'Tag'], ['asset_name', 'Name'], ['user_name', 'Waiting on']],
    licenses: [['name', 'License'], ['seats', 'Seats'], ['used', 'Used'], ['remaining', 'Left']],
    accessories: [['name', 'Accessory'], ['qty', 'Qty'], ['checked_out', 'Out'], ['remaining', 'Left']],
    activity: [['action_date', 'When'], ['action_type', 'Action'], ['item_name', 'Item'], ['admin', 'By']],
  }
  const data = await api<{ total: number; rows: Record<string, unknown>[] }>(`${path[kind]}${path[kind].includes('?') ? d.replace('&', '&') : `?${d.slice(1)}`}`)
  const rows = (data.rows || []).slice(0, 8)
  return {
    kind,
    query,
    title: {
      depreciation: 'Depreciation report',
      maintenance: 'Maintenance report',
      unaccepted: 'Unaccepted assets',
      licenses: 'License report',
      accessories: 'Accessory report',
      activity: 'Activity report',
    }[kind] || 'Report',
    href: HREF[kind],
    total: data.total ?? rows.length,
    columns: columns[kind],
    rows,
  }
}

function assetCard(row: Record<string, unknown>): AssetCard {
  const cost = row.purchase_cost
  return {
    id: Number(row.id),
    tag: named(row.asset_tag),
    name: named(row.name),
    serial: named(row.serial),
    status: named(row.status),
    model: named(row.model),
    holder: named(row.assigned_to),
    company: named(row.company),
    location: named(row.location),
    cost: cost == null || cost === '' ? '—' : formatINR(cost),
  }
}

export function TagAssistant({
  onClose,
  onMood,
}: {
  onClose: () => void
  onMood: (pose: TagPose) => void
}) {
  const { user, can } = useAuth()
  const navigate = useNavigate()
  const displayName = `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.username || 'there'
  const greeting = `Hi ${displayName}. You're signed in as ${user?.email || user?.username || 'this account'}. Ask me in plain English — find someone’s assets, list in-stock gear, create/assign, audit, cost snapshot, or email an insight report.`
  const [items, setItems] = useState<ChatItem[]>(() => [{
    id: 1,
    from: 'tag',
    text: greeting,
    nexts: pickNextChips(new Set(), [], 5),
  }])
  const [draft, setDraft] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [matches, setMatches] = useState<Person[]>([])
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [notices, setNotices] = useState<Notice[]>([])
  const [triageChips, setTriageChips] = useState<TriageChip[]>([])
  const seq = useRef(2)
  const last = useRef<{ kind: ReportKind; query: string; title: string; insight?: TagInsight } | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const poInputRef = useRef<HTMLInputElement>(null)
  const threadRef = useRef<number | null>(null)
  const greeted = useRef(false)
  const ticket = useRef(0)
  const saveChain = useRef(Promise.resolve())
  const greetingRef = useRef(greeting)
  const focusTag = useRef<string | null>(null)
  const usedFeatures = useRef<Set<string>>(new Set())
  const recognitionRef = useRef<{ stop: () => void; abort?: () => void; start: () => void } | null>(null)
  const submitRef = useRef<(text: string) => Promise<void>>(async () => undefined)

  const markFeature = (id: string) => {
    usedFeatures.current.add(id)
  }

  const nextFor = (exclude: string[] = [], count = 4) => pickNextChips(usedFeatures.current, exclude, count)

  const nextId = () => {
    seq.current += 1
    return seq.current
  }

  const loadThread = async (id: number) => {
    const mine = ++ticket.current
    const data = await api<{ messages: { id: number; role: string; body: Partial<ChatItem>; created_at?: string }[] }>(`/reports/assistant/threads/${id}`)
    if (mine !== ticket.current) return
    threadRef.current = id
    greeted.current = true
    setActiveId(id)
    const restored = (data.messages || []).map((row) => ({
      text: '',
      ...(row.body || {}),
      id: row.id,
      from: row.role === 'user' ? 'user' as const : 'tag' as const,
      at: row.created_at || row.body?.at,
    }))
    const latest = [...restored].reverse().find((item) => item.report)
    last.current = latest?.report
      ? { kind: latest.report.kind, query: latest.report.query, title: latest.report.title, insight: latest.report.insight }
      : null
    focusTag.current = [...restored].reverse().find((item) => item.asset?.tag)?.asset?.tag || null
    setItems(restored.length ? restored : [{
      id: 1,
      from: 'tag',
      text: greeting,
      at: new Date().toISOString(),
      nexts: pickNextChips(new Set(), [], 5),
    }])
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    inputRef.current?.focus()
    let cancel = false
    api<{ rows: ThreadRow[] }>('/reports/assistant/threads')
      .then(async (res) => {
        const rows = res.rows || []
        if (cancel) return
        setThreads(rows)
        if (rows[0] && ticket.current === 0) await loadThread(rows[0].id)
      })
      .catch(() => undefined)
    return () => {
      cancel = true
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  useEffect(() => {
    let cancel = false
    const domain = domainCode()
    Promise.all([
      dashboardApi.counts().catch(() => null),
      api<Record<string, number>>(`/reports/hub${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`).catch(() => null),
      dashboardApi.triage({ domain: domain || undefined }).catch(() => null as MorningTriageCounts | null),
    ]).then(([dash, hub, triage]) => {
      if (cancel) return
      const items: Notice[] = []
      const proactive: TriageChip[] = []
      const eol = Number(dash?.eol_due || hub?.eol_due || 0)
      const checkin = Number(hub?.checkin_due || 0)
      const waiting = Number(hub?.pending_acceptance || 0)
      const licenses = Number(hub?.licenses_exhausted || 0)
      const missing = Number(dash?.missing_serial || 0)
      const duplicates = Number(dash?.duplicate_assets || 0)
      if (eol) items.push({ label: 'End of life due', count: eol, href: '/hardware/eol/due' })
      if (checkin) items.push({ label: 'Due for unassign', count: checkin, href: '/hardware/checkins/due' })
      if (waiting) items.push({ label: 'Waiting for acceptance', count: waiting, href: '/reports/unaccepted' })
      if (licenses) items.push({ label: 'Licenses used up', count: licenses, href: '/reports/licenses' })
      if (domain === 'it' && missing) items.push({ label: 'Missing serial', count: missing, href: '/hardware?serial_missing=1' })
      if (domain === 'it' && duplicates) items.push({ label: 'Duplicate serials', count: duplicates, href: '/hardware/serial-duplicates' })
      if (triage) {
        if (triage.exiting_staff > 0) {
          proactive.push({
            id: 'triage-exit',
            label: `Review ${triage.exiting_staff} exit${triage.exiting_staff === 1 ? '' : 's'} pending`,
            href: '/employees/clearance',
          })
        }
        if (triage.incomplete_drafts > 0) {
          proactive.push({
            id: 'triage-drafts',
            label: `Fix ${triage.incomplete_drafts} incomplete draft${triage.incomplete_drafts === 1 ? '' : 's'}`,
            href: '/hardware?status_type=Draft',
            prompt: 'finish this draft',
          })
        }
        if (triage.battery_alerts > 0) {
          proactive.push({
            id: 'triage-battery',
            label: `Battery alerts · ${triage.battery_alerts}`,
            href: '/battery-issues',
          })
        }
        if (triage.rtd > 0) {
          proactive.push({
            id: 'triage-rtd',
            label: `RTD stock · ${triage.rtd}`,
            href: '/hardware?status_type=RTD',
            prompt: 'list in stock assets',
          })
        }
      }
      setNotices(items)
      setTriageChips(proactive)
      if (proactive.length) {
        setItems((curr) => {
          if (curr.length !== 1 || curr[0]?.from !== 'tag') return curr
          const first = curr[0]
          const featureNexts = first.nexts?.length ? first.nexts : pickNextChips(new Set(), [], 4)
          return [{
            ...first,
            text: `${greetingRef.current} Morning triage: ${proactive.map((c) => c.label).join(' · ')}.`,
            nexts: featureNexts,
          }]
        })
      }
    }).catch(() => undefined)
    return () => { cancel = true }
  }, [])

  const remember = (item: Omit<ChatItem, 'id'>, title?: string) => {
    const snapshot = { ...item }
    saveChain.current = saveChain.current.then(async () => {
      if (!threadRef.current) {
        const created = await api<ThreadRow>('/reports/assistant/threads', {
          method: 'POST',
          json: { title: (title || snapshot.text || 'Chat').slice(0, 80) },
        })
        threadRef.current = created.id
        setActiveId(created.id)
        setThreads((curr) => [created, ...curr.filter((row) => row.id !== created.id)])
        if (!greeted.current) {
          greeted.current = true
          await api(`/reports/assistant/threads/${created.id}/messages`, {
            method: 'POST',
            json: { role: 'tag', body: { from: 'tag', text: greetingRef.current } },
          })
        }
      }
      await api(`/reports/assistant/threads/${threadRef.current}/messages`, {
        method: 'POST',
        json: { role: snapshot.from, body: snapshot },
      })
      const id = threadRef.current
      const stamped = new Date().toISOString()
      setThreads((curr) => {
        const row = curr.find((item) => item.id === id)
        const next = { id: id || 0, title: row?.title || (title || snapshot.text || 'Chat').slice(0, 80), updated_at: stamped }
        return [next, ...curr.filter((item) => item.id !== id)]
      })
    }).catch(() => undefined)
  }

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [items, busy])

  const mention = draft.match(/(^|\s)@\s*([^\s@]*)$/)
  const frag = mention ? mention[2] : null

  useEffect(() => {
    if (frag == null || frag.length < 1) {
      setMatches([])
      return
    }
    let cancel = false
    const timer = window.setTimeout(() => {
      Promise.all([
        usersApi.list({ search: frag, limit: 6, activated: '1' }).then((r) => (r.rows || []).map((row) => ({
          kind: 'user' as const,
          id: Number(row.id),
          name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.username || 'User'),
          detail: String(row.username || row.email || ''),
        }))),
        employeesApi.list({ search: frag, limit: 6, active: '1' }).then((r) => (r.rows || []).map((row) => ({
          kind: 'employee' as const,
          id: Number(row.id),
          name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.employee_code || 'Employee'),
          detail: String(row.employee_code || row.email || ''),
        }))),
        consultantsApi.selectlist(frag).then((r) => (r.results || []).slice(0, 6).map((row) => ({
          kind: 'consultant' as const,
          id: Number(row.id),
          name: row.text.replace(/\s*\([^)]*\)\s*$/, ''),
          detail: row.text.match(/\(([^)]+)\)/)?.[1] || 'Consultant',
        }))),
        internsApi.selectlist(frag).then((r) => (r.results || []).slice(0, 6).map((row) => ({
          kind: 'intern' as const,
          id: Number(row.id),
          name: row.text.replace(/\s*\([^)]*\)\s*$/, ''),
          detail: row.text.match(/\(([^)]+)\)/)?.[1] || 'Intern',
        }))),
      ]).then(([users, employees, consultants, interns]) => {
        if (cancel) return
        const seen = new Set(people.map((p) => `${p.kind}:${p.id}`))
        setMatches([...users, ...employees, ...consultants, ...interns].filter((p) => p.detail && !seen.has(`${p.kind}:${p.id}`)).slice(0, 8))
      }).catch(() => {
        if (!cancel) setMatches([])
      })
    }, 220)
    return () => {
      cancel = true
      window.clearTimeout(timer)
    }
  }, [frag, people])

  const push = (item: Omit<ChatItem, 'id'>, title?: string) => {
    let stamped: Omit<ChatItem, 'id'> = { ...item, at: item.at || new Date().toISOString() }
    if (item.from === 'tag' && !item.nexts?.length && !item.picks && !item.driveConfirm) {
      const transient = /^(Typing |Opening |Looking |Highlighting |Assigning |Searching )/i.test(item.text)
      const shortAck = item.text.length < 8
      if (!transient && !shortAck) {
        stamped = { ...stamped, nexts: nextFor([], 4) }
      }
    }
    setItems((curr) => [...curr, { ...stamped, id: nextId() }])
    remember(stamped, title)
  }

  const showAsset = async (id: number) => {
    onMood('think')
    setBusy(true)
    try {
      const row = await hardwareApi.get(id)
      const card = assetCard(row)
      focusTag.current = card.tag
      onMood('yes')
      push({ from: 'tag', text: 'Here is that asset.', asset: card })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const deliver = async (kind: ReportKind, query: string, send: boolean, includeSelf: boolean, note: string) => {
    onMood('think')
    setBusy(true)
    try {
      if (kind === 'search') {
        const talkHoldings = parseHoldings(note)
        if (talkHoldings) {
          setBusy(false)
          markFeature('holdings')
          await askHoldings(talkHoldings.role, talkHoldings.who)
          return
        }
        // Bare names (“gowtham s”) → try people first, then assets.
        if (looksLikePersonQuery(query)) {
          const holders = await searchHolders(query, null)
          if (holders.length) {
            setBusy(false)
            markFeature('holdings')
            if (holders.length > 1) {
              onMood('point')
              push({
                from: 'tag',
                text: 'Whose assets should I list?',
                picks: holders.map((holder) => ({ ...holder, purpose: 'holdings' as const })),
              })
              return
            }
            await showHoldings(holders[0])
            return
          }
        }
        const list = await hardwareApi.list({ search: query, limit: 6 })
        const rows = list.rows || []
        if (!rows.length) {
          const again = parseHoldings(note)
            || (looksLikePersonQuery(query) ? holdingsFromWho(query) : null)
            || (/\b(have|has|of|with|for|want|see|assets?|'s|’s)\b/i.test(note) && !looksLikeAssetRef(query)
              ? holdingsFromWho(query)
              : null)
          if (again && !looksLikeAssetRef(again.who)) {
            setBusy(false)
            markFeature('holdings')
            await askHoldings(again.role, again.who)
            return
          }
          onMood('asks')
          push({
            from: 'tag',
            text: `No asset matched “${query}”. Try a tag/serial, a person name (“gowtham”), a device (“laptop”), or tap a chip for something I can do.`,
            nexts: nextFor([], 5),
          })
          return
        }
        if (rows.length === 1) {
          const full = await hardwareApi.get(String(rows[0].id))
          const card = assetCard(full)
          focusTag.current = card.tag
          onMood('yes')
          push({ from: 'tag', text: 'One asset matches.', asset: card })
        } else {
          onMood('point')
          push({
            from: 'tag',
            text: `${list.total} assets match. Open one for the full record.`,
            hits: rows.map((row) => ({
              id: Number(row.id),
              tag: named(row.asset_tag),
              name: named(row.name),
              status: named(row.status),
            })),
          })
        }
        last.current = { kind: 'search', query, title: `Assets matching ${query}` }
      } else {
        const report = await loadReport(kind, query)
        last.current = { kind, query, title: report.title, insight: report.insight }
        if (kind === 'stock' || kind === 'assigned') {
          const lead = report.rows[0]
          const tagGuess = lead
            ? String(lead.asset_tag || lead[report.columns[0]?.[0]] || '').trim()
            : ''
          if (tagGuess && tagGuess !== '—') focusTag.current = tagGuess
        }
        onMood('yes')
        push({
          from: 'tag',
          text: !report.rows.length
            ? `${report.title} has no rows.`
            : kind === 'summary'
              ? `${report.title}. I can email this chart to you.`
              : kind === 'stock'
                ? `${report.title}. Here are the latest rows. Choose Assign on a row, or say “assign to” and the person’s name — I’ll use ${focusTag.current || 'the open asset'}.`
                : `${report.title}. Here are the latest rows. Open the full report for the complete list.`,
          report,
        })
      }
      if (send) await emailCurrent(includeSelf, note)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const emailCurrent = async (includeSelf: boolean, note: string) => {
    const job = last.current
    if (!job) {
      push({ from: 'tag', text: 'Ask for a report first. Then I can email it.' })
      return
    }
    const tagged = people
    if (!tagged.length && !includeSelf) {
      push({ from: 'tag', text: 'Say “email me”, or type @ and pick a person. I only write to people in this system.' })
      return
    }
    onMood('think')
    const res = await api<{ payload?: { sent?: string[]; title?: string; missing?: string[] } }>('/reports/assistant/send', {
      method: 'POST',
      json: {
        kind: job.kind,
        query: job.query,
        domain: domainCode(),
        note,
        chart_png: job.insight && (job.kind === 'summary' || /png|chart|picture|image|attachment|insight/i.test(note))
          ? chartPng(job.title, insightSlices(job.insight))
          : undefined,
        include_self: includeSelf || tagged.length === 0,
        to_user_ids: tagged.filter((p) => p.kind === 'user').map((p) => p.id),
        to_employee_ids: tagged.filter((p) => p.kind === 'employee').map((p) => p.id),
      },
    })
    const sent = res.payload?.sent || []
    onMood('cheer')
    push({ from: 'tag', text: sent.length ? `Sent “${res.payload?.title || job.title}” to ${sent.join(', ')}.` : 'Sent.' })
    celebrate('Report sent', sent.length ? `Sent to ${sent.join(', ')}.` : 'The report is on its way.')
  }

  const proposeChange = async (change: { tag: string; field: 'status' | 'name' | 'notes' | 'serial' | 'location'; value: string }) => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.list({ search: change.tag, limit: 6 })
      const rows = list.rows || []
      const exact = rows.find((row) => String(row.asset_tag || '').toLowerCase() === change.tag.toLowerCase())
      const chosen = exact || (rows.length === 1 ? rows[0] : null)
      if (!chosen) {
        onMood(rows.length ? 'point' : 'oops')
        push(rows.length ? {
          from: 'tag',
          text: 'Which asset should I change?',
          hits: rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${change.tag}.` })
        return
      }
      const full = await hardwareApi.get(String(chosen.id))
      const card = assetCard(full)
      let body: Record<string, string | number> = {}
      let summary = ''
      let afterValue = change.value
      if (change.field === 'status') {
        const labels = await mastersApi.statuslabels()
        const match = (labels.results || []).find((row) => row.text.toLowerCase() === change.value.toLowerCase())
          || (labels.results || []).find((row) => row.text.toLowerCase().includes(change.value.toLowerCase()))
        if (!match) {
          onMood('oops')
          push({ from: 'tag', text: `No status is named ${change.value}.` })
          return
        }
        body = { status_id: match.id }
        afterValue = match.text
        summary = `Change the status of ${card.tag} from ${card.status} to ${match.text}.`
      } else if (change.field === 'name') {
        body = { name: change.value }
        summary = `Rename ${card.tag} from ${card.name} to ${change.value}.`
      } else if (change.field === 'notes') {
        body = { notes: change.value }
        summary = `Set the note on ${card.tag} to “${change.value}”.`
      } else if (change.field === 'serial') {
        afterValue = change.value.toUpperCase()
        body = { serial: change.value }
        summary = `Change the serial of ${card.tag} from ${card.serial} to ${afterValue}.`
      } else {
        body = { location_text: change.value }
        summary = `Set the place text on ${card.tag} from ${card.location} to ${change.value}.`
      }
      const allow = can('assets.edit')
      const before = change.field === 'status'
        ? [{ label: 'Status', value: card.status }]
        : change.field === 'name'
          ? [{ label: 'Name', value: card.name }]
          : change.field === 'notes'
            ? [{ label: 'Note', value: 'Current note stays until Apply' }]
            : change.field === 'serial'
              ? [{ label: 'Serial', value: card.serial }]
              : [{ label: 'Location', value: card.location }]
      const after = change.field === 'status'
        ? [{ label: 'Status', value: afterValue }]
        : change.field === 'name'
          ? [{ label: 'Name', value: afterValue }]
          : change.field === 'notes'
            ? [{ label: 'Note', value: afterValue }]
            : change.field === 'serial'
              ? [{ label: 'Serial', value: afterValue }]
              : [{ label: 'Location', value: afterValue }]
      const permissions = [{ need: 'assets.edit', ok: allow }]
      const lessons = [
        'Nothing is written until you choose Apply.',
        'I never save behind your back.',
        allow ? 'You have edit access for this change.' : 'Your account is missing assets.edit, so Apply stays off.',
      ]
      onMood('asks')
      push({
        from: 'tag',
        text: allow
          ? `${summary} Review the before and after, then Apply when you are ready.`
          : `${summary} Saving this needs asset edit access.`,
        proposal: {
          assetId: card.id,
          tag: card.tag,
          summary,
          body,
          before,
          after,
          permissions,
          lessons,
          required: change.field === 'serial' ? ['Serial must be unique'] : undefined,
        },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const applyProposal = async (proposal: Proposal) => {
    const blocked = (proposal.permissions || []).find((row) => !row.ok)
    if (blocked) {
      onMood('oops')
      push({ from: 'tag', text: `Apply is blocked. This needs ${blocked.need}.` })
      return
    }
    onMood('think')
    setBusy(true)
    try {
      if (proposal.action === 'checkout') await hardwareApi.checkout(proposal.assetId, proposal.body)
      else if (proposal.action === 'checkin') await hardwareApi.checkin(proposal.assetId, proposal.body)
      else if (proposal.action === 'replace') {
        await hardwareApi.replace(proposal.assetId, {
          new_asset_id: Number(proposal.newAssetId || proposal.body.new_asset_id),
          reason: String(proposal.body.reason || proposal.body.note || 'Replace via Tag'),
        })
      } else await hardwareApi.update(proposal.assetId, proposal.body)
      onMood('yes')
      const verb = proposal.action === 'checkout'
        ? 'Assigned'
        : proposal.action === 'checkin'
          ? 'Unassigned'
          : proposal.action === 'replace'
            ? 'Replaced'
            : 'Updated'
      setItems((curr) => curr.map((item) => (
        item.proposal && item.proposal.assetId === proposal.assetId && item.proposal.summary === proposal.summary
          ? { ...item, proposal: { ...item.proposal, applied: true } }
          : item
      )))
      push({ from: 'tag', text: `${verb} ${proposal.tag}. ${proposal.summary}` })
      celebrate(
        verb === 'Assigned'
          ? 'Asset assigned'
          : verb === 'Unassigned'
            ? 'Back in stock'
            : verb === 'Replaced'
              ? 'Asset replaced'
              : 'Asset updated',
        `${proposal.tag}. ${proposal.summary}`,
      )
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const applyPack = async (pack: PackCard) => {
    const blocked = (pack.permissions || []).find((row) => !row.ok)
    if (blocked) {
      onMood('oops')
      push({ from: 'tag', text: `Apply is blocked. This needs ${blocked.need}.` })
      return
    }
    if (!pack.steps.length) {
      onMood('asks')
      push({ from: 'tag', text: 'This pack has no steps to apply.' })
      return
    }
    onMood('think')
    setBusy(true)
    let ok = 0
    const failed: string[] = []
    try {
      for (const step of pack.steps) {
        try {
          if (step.action === 'checkout') await hardwareApi.checkout(step.assetId, step.body)
          else if (step.action === 'checkin') await hardwareApi.checkin(step.assetId, step.body)
          else if (step.action === 'replace' && step.newAssetId) {
            await hardwareApi.replace(step.assetId, {
              new_asset_id: step.newAssetId,
              reason: String(step.body.reason || step.body.note || 'Replace via Tag'),
            })
          }
          ok += 1
        } catch (error) {
          failed.push(`${step.tag}: ${errText(error)}`)
        }
      }
      setItems((curr) => curr.map((item) => (
        item.pack && item.pack.summary === pack.summary
          ? { ...item, pack: { ...item.pack, applied: true } }
          : item
      )))
      onMood(failed.length && !ok ? 'oops' : 'yes')
      push({
        from: 'tag',
        text: failed.length
          ? `Applied ${ok} of ${pack.steps.length}. ${failed.slice(0, 3).join(' · ')}${failed.length > 3 ? '…' : ''}`
          : `Applied all ${ok} step${ok === 1 ? '' : 's'}. ${pack.title}.`,
      })
      if (ok) celebrate(pack.title, `${ok} step${ok === 1 ? '' : 's'} done.`)
    } finally {
      setBusy(false)
    }
  }

  const openThread = async (id: number) => {
    if (id === threadRef.current) return
    setBusy(true)
    try {
      await loadThread(id)
    } catch (error) {
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const newChat = () => {
    ticket.current += 1
    threadRef.current = null
    greeted.current = false
    last.current = null
    focusTag.current = null
    usedFeatures.current = new Set()
    setActiveId(null)
    seq.current += 1
    setItems([{
      id: seq.current,
      from: 'tag',
      text: greeting,
      at: new Date().toISOString(),
      nexts: pickNextChips(new Set(), [], 5),
    }])
  }

  const draftHoldings = () => {
    setDraft('what does ')
    inputRef.current?.focus()
  }

  const resolveTag = (raw: string) => {
    if (/^(it|this|that)$/i.test(raw)) return focusTag.current
    return raw
  }

  const locateAsset = async (raw: string) => {
    const tag = resolveTag(raw)
    if (!tag) return { card: null as AssetCard | null, rows: [] as Record<string, unknown>[] }
    const list = await hardwareApi.list({ search: tag, limit: 6 })
    const rows = list.rows || []
    const exact = rows.find((row) => String(row.asset_tag || '').toLowerCase() === tag.toLowerCase())
    const chosen = exact || (rows.length === 1 ? rows[0] : null)
    if (!chosen) return { card: null, rows }
    const full = await hardwareApi.get(String(chosen.id))
    const card = assetCard(full)
    focusTag.current = card.tag
    return { card, rows }
  }

  const searchHolders = async (who: string, role: HolderKind | null) => {
    const needle = cleanWho(who)
    const queries = Array.from(new Set([
      needle,
      needle.split(/\s+/)[0] || '',
      needle.replace(/\s+/g, ''),
    ].filter((q) => q.length >= 2)))
    const jobs: Promise<{ kind: HolderKind; id: number; name: string }[]>[] = []
    const take = (kind: HolderKind, results: { id: number; text: string }[]) =>
      (results || []).slice(0, 10).map((row) => ({ kind, id: Number(row.id), name: row.text }))
    for (const q of queries.slice(0, 2)) {
      if (!role || role === 'user') {
        jobs.push(usersApi.list({ search: q, limit: 8, activated: '1' }).then((res) => (res.rows || []).map((row) => ({
          kind: 'user' as const,
          id: Number(row.id),
          name: `${`${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.username || 'User')}${row.username ? ` (${row.username})` : ''}`,
        }))).catch(() => []))
      }
      if (!role || role === 'employee') {
        jobs.push(api<{ results: { id: number; text: string }[] }>(`/employees/selectlist?search=${encodeURIComponent(q)}&limit=10`).then((res) => take('employee', res.results || [])).catch(() => []))
        jobs.push(employeesApi.list({ search: q, limit: 8, active: '1' }).then((res) => (res.rows || []).map((row) => ({
          kind: 'employee' as const,
          id: Number(row.id),
          name: `${`${row.first_name || ''} ${row.last_name || ''}`.trim() || String(row.employee_code || 'Employee')}${row.employee_code ? ` (${row.employee_code})` : ''}`,
        }))).catch(() => []))
      }
      if (!role || role === 'consultant') {
        jobs.push(consultantsApi.selectlist(q).then((res) => take('consultant', res.results || [])).catch(() => []))
      }
      if (!role || role === 'intern') {
        jobs.push(internsApi.selectlist(q).then((res) => take('intern', res.results || [])).catch(() => []))
      }
    }
    const found = (await Promise.all(jobs)).flat()
    const seen = new Set<string>()
    const unique = found.filter((row) => {
      const key = `${row.kind}:${row.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const ranked = unique
      .map((row) => ({ ...row, score: personScore(row.name, needle) }))
      .sort((a, b) => b.score - a.score)
    const strong = ranked.filter((row) => row.score >= 70)
    const soft = ranked.filter((row) => row.score >= 35)
    const pick = strong.length ? strong : soft.length ? soft : ranked
    return pick.slice(0, 6).map(({ kind, id, name }) => ({ kind, id, name }))
  }

  const walkAssign = async (card: AssetCard, holder: { kind: HolderKind; id: number; name: string }) => {
    if (card.holder !== '—') {
      onMood('asks')
      push({
        from: 'tag',
        text: `${card.tag} is already with ${card.holder}. Unassign it first. Say “unassign ${card.tag} because returned to stock”.`,
      })
      return
    }
    if (!can('assets.checkout')) {
      onMood('oops')
      push({ from: 'tag', text: `Assigning ${card.tag} to ${holder.name} needs checkout access.` })
      return
    }
    document.body.classList.add('tag-walking')
    try {
      onMood('point')
      push({ from: 'tag', text: `Opening In Stock and searching ${card.tag}.` })
      navigate(`/hardware?status_type=RTD&q=${encodeURIComponent(card.tag)}`)
      await pause(1100)
      push({ from: 'tag', text: `Opening ${card.tag}.` })
      navigate(`/hardware/${card.id}`)
      await pause(1100)
      push({ from: 'tag', text: `Opening Assign and selecting ${holder.name}.` })
      const done = new Promise<{ ok?: boolean; message?: string }>((resolve) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener('tag-assign-result', onResult)
          resolve({ ok: false, message: 'The assign page did not finish.' })
        }, 20000)
        const onResult = (event: Event) => {
          window.clearTimeout(timer)
          window.removeEventListener('tag-assign-result', onResult)
          resolve((event as CustomEvent<{ ok?: boolean; message?: string }>).detail || { ok: false })
        }
        window.addEventListener('tag-assign-result', onResult)
      })
      const qs = new URLSearchParams({
        tag_type: holder.kind,
        tag_id: String(holder.id),
        tag_label: holder.name,
        tag_apply: '1',
      })
      navigate(`/hardware/${card.id}/checkout?${qs}`)
      await pause(500)
      window.dispatchEvent(new CustomEvent(TAG_CHECKOUT_HIGHLIGHT, {
        detail: { fields: ['assign_to', 'assign_submit'] },
      }))
      push({ from: 'tag', text: `Highlighting ${holder.name} on Assign — applying now…` })
      const result = await done
      if (!result.ok) {
        onMood('oops')
        push({ from: 'tag', text: result.message || 'Assign did not finish.' })
        return
      }
      onMood('yes')
      focusTag.current = card.tag
      push({ from: 'tag', text: `Completed. ${card.tag} is now assigned to ${holder.name}.` })
      celebrate('Asset assigned', `${card.tag} is now with ${holder.name}.`)
    } finally {
      document.body.classList.remove('tag-walking')
    }
  }

  const proposeAssign = async (tag: string, role: HolderKind | null, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I assign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: tag.match(/^(it|this|that)$/i) ? 'Open an asset first, or give me the asset tag.' : `I could not find ${tag}.` })
        return
      }
      const holders = await searchHolders(who, role)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active ${role ? roleLabel(role).toLowerCase() : 'person'} matches “${who}”. ${located.card.tag} is still the asset. Say “assign it to” and another name.` })
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: `Which person should get ${located.card.tag}?`,
          picks: holders.map((holder) => ({
            ...holder,
            purpose: 'assign' as const,
            assetId: located.card!.id,
            assetTag: located.card!.tag,
          })),
        })
        return
      }
      await walkAssign(located.card, holders[0])
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const proposeUnassign = async (tag: string, reason: string) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I unassign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${tag}.` })
        return
      }
      if (located.card.holder === '—') {
        onMood('yes')
        push({ from: 'tag', text: `${located.card.tag} is already in stock.` })
        return
      }
      if (!reason) {
        onMood('asks')
        push({ from: 'tag', text: `${located.card.tag} is with ${located.card.holder}. Say “unassign ${located.card.tag} because …” so the reason is saved.` })
        return
      }
      const allow = can('assets.checkout')
      const summary = `Unassign ${located.card.tag} from ${located.card.holder}. Reason: ${reason}.`
      onMood('asks')
      push({
        from: 'tag',
        text: allow
          ? `${summary} Review the before and after, then Apply when you are ready.`
          : `${summary} Unassigning this needs checkout access.`,
        proposal: {
          assetId: located.card.id,
          tag: located.card.tag,
          summary,
          action: 'checkin',
          body: { note: reason },
          before: [
            { label: 'With', value: located.card.holder },
            { label: 'Status', value: located.card.status },
          ],
          after: [
            { label: 'With', value: '—' },
            { label: 'Status', value: 'In Stock' },
            { label: 'Reason', value: reason },
          ],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'A reason is kept on the asset history.',
            'Nothing is written until you choose Apply.',
            allow ? 'You have checkout access for this return.' : 'Your account is missing assets.checkout, so Apply stays off.',
          ],
          required: ['Reason'],
        },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const showHoldings = async (holder: { kind: HolderKind; id: number; name: string }) => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.list({ assigned_to: holder.id, assigned_type: holder.kind, limit: 8 })
      const rows = list.rows || []
      onMood(rows.length ? 'yes' : 'asks')
      push(rows.length ? {
        from: 'tag',
        text: `${holder.name} has ${list.total} asset${list.total === 1 ? '' : 's'}.`,
        hits: rows.map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: named(row.name),
          status: named(row.status),
        })),
      } : { from: 'tag', text: `${holder.name} has no assets in this domain.` })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const askHoldings = async (role: HolderKind | null, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const holders = await searchHolders(who, role)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active ${role ? roleLabel(role).toLowerCase() : 'person'} matches “${who}”.` })
        setBusy(false)
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: 'Whose assets should I list?',
          picks: holders.map((holder) => ({ ...holder, purpose: 'holdings' as const })),
        })
        setBusy(false)
        return
      }
      setBusy(false)
      await showHoldings(holders[0])
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
      setBusy(false)
    }
  }

  const chooseHolder = async (pick: HolderPick) => {
    if (pick.purpose === 'holdings') {
      await showHoldings(pick)
      return
    }
    if (!pick.assetId) return
    onMood('think')
    setBusy(true)
    try {
      const full = await hardwareApi.get(pick.assetId)
      await walkAssign(assetCard(full), pick)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runMissingQr = async () => {
    onMood('think')
    setBusy(true)
    document.body.classList.add('tag-walking')
    try {
      push({ from: 'tag', text: 'Opening assets and generating the QR codes that are still missing.' })
      navigate('/hardware')
      await pause(800)
      const res = await hardwareApi.generateMissingQr()
      const generated = Number(res.generated || 0)
      const already = Number(res.already || 0)
      const failed = Number(res.failed || 0)
      onMood(failed && !generated ? 'oops' : 'yes')
      push({
        from: 'tag',
        text: generated
          ? `Completed. Generated a QR and public link for ${generated.toLocaleString('en-IN')} asset${generated === 1 ? '' : 's'}. ${already.toLocaleString('en-IN')} already had one.${failed ? ` ${failed.toLocaleString('en-IN')} failed.` : ''}`
          : `Completed. Every asset in this domain already has a QR. ${already.toLocaleString('en-IN')} ready.`,
      })
      if (!(failed && !generated)) {
        celebrate(
          generated ? 'QR codes ready' : 'QR codes checked',
          generated
            ? `${generated.toLocaleString('en-IN')} new ${generated === 1 ? 'code' : 'codes'}.`
            : 'Every asset in this domain already has one.',
        )
      }
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const walkTagged = async (tag: string, person: Person) => {
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(tag)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I assign?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${tag}.` })
        return
      }
      await walkAssign(located.card, person)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const speakNotices = () => {
    if (!notices.length) {
      onMood('yes')
      push({ from: 'tag', text: 'Nothing needs attention right now. End of life, acceptance, licenses, and serial checks are clear.' })
      return
    }
    onMood('point')
    push({
      from: 'tag',
      text: 'These are the items worth opening first. The links stay beside this chat.',
      notices,
    })
  }

  const confirmDriveAction = async (
    itemId: number,
    mode: 'create' | 'edit',
    action: 'draft' | 'submit' | 'cancel',
  ) => {
    setItems((curr) => curr.map((row) => (
      row.id === itemId && row.driveConfirm
        ? { ...row, driveConfirm: { ...row.driveConfirm, resolved: true } }
        : row
    )))
    if (action === 'cancel') {
      dispatchTagFormAction('cancel')
      onMood('yes')
      push({ from: 'tag', text: 'Stopped. Nothing was submitted.' })
      return
    }
    if (mode === 'edit' && action === 'draft') {
      push({ from: 'tag', text: 'Edit has no draft — choose Update or Stop.' })
      return
    }
    onMood('think')
    setBusy(true)
    try {
      dispatchTagFormAction(action)
      const result = await waitForTagFormResult(action, 45000)
      if (!result.ok) {
        onMood('oops')
        push({ from: 'tag', text: result.message || 'That action did not finish.' })
        return
      }
      onMood('yes')
      if (action === 'draft') {
        celebrate('Draft saved', result.message || 'Draft is on the create form.')
        push({
          from: 'tag',
          text: result.message || 'Draft saved. You can keep editing or Create when ready.',
          walkLink: result.draftId
            ? { href: `/hardware/create?draft=${result.draftId}&tag_guide=1`, label: 'Open draft' }
            : undefined,
        })
        return
      }
      celebrate(mode === 'edit' ? 'Updated' : 'Created', result.message || 'Done.')
      push({ from: 'tag', text: result.message || (mode === 'edit' ? 'Updated.' : 'Created.') })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runFormDrive = async (opts: {
    href: string
    linkLabel: string
    mode: 'create' | 'edit'
    steps: TagFormFillStep[]
    openText: string
  }) => {
    onMood('point')
    setBusy(true)
    document.body.classList.add('tag-walking')
    const stepListener = (event: Event) => {
      const detail = (event as CustomEvent<{ label?: string }>).detail
      if (detail?.label) push({ from: 'tag', text: `Typing ${detail.label}…` })
    }
    window.addEventListener(TAG_FORM_STEP, stepListener as EventListener)
    try {
      push({
        from: 'tag',
        text: opts.openText,
        walkLink: { href: opts.href, label: opts.linkLabel },
      })
      navigate(opts.href)
      await waitForTagFormReady(15000)
      await drivePause(400)
      if (opts.steps.length) {
        dispatchTagFormFill(opts.steps)
        const filled = await waitForTagFormResult('fill', 60000)
        if (!filled.ok) {
          onMood('oops')
          push({ from: 'tag', text: filled.message || 'I could not finish filling the form.' })
          return
        }
      }
      onMood('asks')
      push({
        from: 'tag',
        text: opts.mode === 'edit'
          ? 'Fields are filled on screen. Update the asset, or Stop.'
          : opts.steps.length
            ? 'I filled what you said. Save draft, Create, or Stop — I will not submit until you choose.'
            : 'Create form is open. Tell me values (cost, serial, brand…), or Save draft / Create when ready.',
        driveConfirm: { mode: opts.mode },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      window.removeEventListener(TAG_FORM_STEP, stepListener as EventListener)
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const walkCreate = async (steps: TagFormFillStep[] = []) => {
    if (!can('assets.create')) {
      onMood('oops')
      push({
        from: 'tag',
        text: 'Creating an asset needs assets.create. I can still open the form for you to look, but Save will stay blocked.',
        walkLink: { href: '/hardware/create?tag_guide=1', label: 'Open the create form' },
      })
      return
    }
    await runFormDrive({
      href: '/hardware/create?tag_guide=1',
      linkLabel: 'Create Asset',
      mode: 'create',
      steps,
      openText: steps.length
        ? 'Opening Create Asset and typing the values you said — watch the form.'
        : 'Opening Create Asset. I will drive the fields when you tell me values.',
    })
  }

  const walkEdit = async (tag: string, steps: TagFormFillStep[] = []) => {
    const target = tag || focusTag.current
    if (!target) {
      onMood('asks')
      push({ from: 'tag', text: 'Which asset should I open for edit? Give me the tag, or open one first.' })
      return
    }
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(target)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset should I edit?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${target}.` })
        return
      }
      focusTag.current = located.card.tag
      const allow = can('assets.edit')
      if (!allow) {
        onMood('oops')
        push({
          from: 'tag',
          text: `Opening ${located.card.tag}. Your account is missing assets.edit, so Update stays blocked.`,
          walkLink: { href: `/hardware/${located.card.id}/edit?tag_guide=1`, label: `Edit ${located.card.tag}` },
        })
        navigate(`/hardware/${located.card.id}/edit?tag_guide=1`)
        return
      }
      setBusy(false)
      await runFormDrive({
        href: `/hardware/${located.card.id}/edit?tag_guide=1`,
        linkLabel: `Edit ${located.card.tag}`,
        mode: 'edit',
        steps,
        openText: steps.length
          ? `Opening edit for ${located.card.tag} and applying your changes on the form.`
          : `Opening the edit form for ${located.card.tag}.`,
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
      setBusy(false)
    }
  }

  const walkPrint = async (tag: string) => {
    const target = tag || focusTag.current
    if (!target) {
      onMood('asks')
      push({ from: 'tag', text: 'Which asset label should I print? Give me the tag, or open one first.' })
      return
    }
    onMood('think')
    setBusy(true)
    document.body.classList.add('tag-walking')
    try {
      const located = await locateAsset(target)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset label should I print?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${target}.` })
        return
      }
      focusTag.current = located.card.tag
      onMood('point')
      push({
        from: 'tag',
        text: `Opening ${located.card.tag} — watching the print dialog open for the QR label.`,
        walkLink: { href: `/hardware/${located.card.id}?tag_print=1`, label: `Print ${located.card.tag}` },
      })
      navigate(`/hardware/${located.card.id}?tag_print=1`)
      await pause(1100)
      push({ from: 'tag', text: `Print dialog should be up for ${located.card.tag}. Confirm in the browser print window.` })
      onMood('yes')
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const walkGallery = async (tag: string) => {
    const target = tag || focusTag.current
    if (!target) {
      onMood('asks')
      push({ from: 'tag', text: 'Which asset gallery should I open? Give me the tag, or open one first.' })
      return
    }
    onMood('think')
    setBusy(true)
    document.body.classList.add('tag-walking')
    try {
      const located = await locateAsset(target)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset gallery should I open?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${target}.` })
        return
      }
      focusTag.current = located.card.tag
      onMood('point')
      push({
        from: 'tag',
        text: `Opening the captures gallery for ${located.card.tag}. Scrolling to photos so you can click one to enlarge.`,
        walkLink: { href: `/hardware/${located.card.id}?tab=captures`, label: `${located.card.tag} captures` },
      })
      navigate(`/hardware/${located.card.id}?tab=captures`)
      await pause(900)
      push({ from: 'tag', text: `Captures tab is open for ${located.card.tag}.` })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const walkFilter = async (filter: { status: string; serialMissing: boolean; query: string }) => {
    const qs = new URLSearchParams()
    if (filter.status) qs.set('status_type', filter.status)
    if (filter.serialMissing) qs.set('serial_missing', '1')
    if (filter.query) qs.set('q', filter.query)
    const href = `/hardware${qs.toString() ? `?${qs}` : ''}`
    const label = filter.serialMissing
      ? 'Missing serials'
      : filter.status === 'RTD'
        ? 'In Stock'
        : filter.status === 'Assigned'
          ? 'Assigned'
          : filter.status === 'Draft'
            ? 'Drafts'
            : 'Assets'
    onMood('point')
    setBusy(true)
    document.body.classList.add('tag-walking')
    try {
      push({
        from: 'tag',
        text: filter.query
          ? `Opening ${label} and searching “${filter.query}”.`
          : `Opening the ${label} list.`,
        walkLink: { href, label },
      })
      navigate(href)
      await pause(900)
      onMood('yes')
    } finally {
      document.body.classList.remove('tag-walking')
      setBusy(false)
    }
  }

  const finishDrafts = async () => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.drafts()
      const rows = list.rows || []
      if (!rows.length) {
        onMood('yes')
        push({
          from: 'tag',
          text: 'You have no abandoned create drafts in this domain. Say “create an asset” when you want a new one.',
          createLink: can('assets.create'),
        })
        return
      }
      const hints: DraftHint[] = []
      for (const row of rows.slice(0, 6)) {
        try {
          const full = await hardwareApi.draft(row.id)
          const missing = draftGaps(full.payload || {})
          hints.push({
            id: row.id,
            label: row.label || `Draft ${row.id}`,
            missing: missing.length ? missing : ['Ready to save once you review the form'],
            href: `/hardware/create?draft=${row.id}&tag_guide=1`,
            updated_at: row.updated_at,
          })
        } catch {
          hints.push({
            id: row.id,
            label: row.label || `Draft ${row.id}`,
            missing: ['Could not read this draft'],
            href: `/hardware/create?draft=${row.id}&tag_guide=1`,
            updated_at: row.updated_at,
          })
        }
      }
      const first = hints[0]
      onMood('asks')
      push({
        from: 'tag',
        text: hints.length === 1
          ? `I found one draft (${first.label}). Still missing: ${first.missing.join(', ')}. Opening it now.`
          : `I found ${list.total} draft${list.total === 1 ? '' : 's'}. The latest is ${first.label}. Still missing: ${first.missing.join(', ')}. Pick one below, or I can open the latest.`,
        drafts: hints,
        walkLink: { href: first.href, label: `Resume ${first.label}` },
      })
      if (hints.length === 1) {
        document.body.classList.add('tag-walking')
        navigate(first.href)
        try {
          await waitForTagFormReady(12000)
          await drivePause(400)
          const readyEnough = first.missing.length === 1
            && first.missing[0].startsWith('Ready to save')
          onMood('asks')
          push({
            from: 'tag',
            text: readyEnough
              ? 'Draft is open and looks complete. Create when you are ready, or Stop.'
              : `Draft is open. Still missing: ${first.missing.join(', ')}. Fill those on screen, then Create or Save draft.`,
            driveConfirm: { mode: 'create' },
          })
        } catch {
          await pause(900)
        }
        document.body.classList.remove('tag-walking')
      }
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runAuditPack = async (send: boolean) => {
    onMood('think')
    setBusy(true)
    try {
      const domain = domainCode()
      const [insight, dash, hub, missingSerial, due] = await Promise.all([
        loadInsight(),
        dashboardApi.counts().catch(() => null),
        api<Record<string, number>>(`/reports/hub${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`).catch(() => null),
        hardwareApi.list({ serial_missing: '1', limit: 1 }).catch(() => ({ total: 0, rows: [] })),
        api<{ rows?: Record<string, unknown>[] }>('/hardware/checkins/due').catch(() => ({ rows: [] })),
      ])
      const stock = Number(insight?.stock ?? dash?.rtd ?? 0)
      const assigned = Number(insight?.assigned ?? dash?.deployed ?? 0)
      const missingSerialCount = Number(missingSerial.total || dash?.missing_serial || 0)
      const dueRows = due.rows || []
      const overdue = dueRows.filter((row) => {
        const raw = String(row.expected_checkin || '')
        if (!raw) return false
        const d = new Date(raw)
        return !Number.isNaN(d.getTime()) && d.getTime() < Date.now()
      }).length
      const locationGaps = Number(dash?.missing_location || 0)
      const links: AuditLink[] = [
        { label: 'In stock', href: '/hardware?status_type=RTD', count: stock },
        { label: 'Assigned', href: '/hardware?status_type=Assigned', count: assigned },
        { label: 'Missing serial', href: '/hardware?serial_missing=1', count: missingSerialCount },
        { label: 'Due for return', href: '/hardware/checkins/due', count: dueRows.length },
      ]
      if (locationGaps) links.push({ label: 'Location gaps', href: '/hardware?q=', count: locationGaps })
      const report = await loadReport('summary', '')
      if (insight) report.insight = insight
      last.current = { kind: 'summary', query: '', title: 'Audit pack', insight }
      onMood('yes')
      push({
        from: 'tag',
        text: `Audit pack: ${stock.toLocaleString('en-IN')} in stock vs ${assigned.toLocaleString('en-IN')} assigned. Missing serial ${missingSerialCount.toLocaleString('en-IN')}. Returns due ${dueRows.length.toLocaleString('en-IN')}${overdue ? ` (${overdue} overdue)` : ''}. Say “generate missing QR” or “email me” to send this pack.`,
        report,
        auditLinks: links,
        notices: notices.length ? notices : undefined,
      })
      if (send) await emailCurrent(true, 'Audit pack — stock vs assigned and attention items')
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runLocationHealth = async (place: string) => {
    onMood('think')
    setBusy(true)
    try {
      const [listed, due] = await Promise.all([
        hardwareApi.list({ search: place, limit: 80 }),
        api<{ rows?: Record<string, unknown>[] }>('/hardware/checkins/due').catch(() => ({ rows: [] })),
      ])
      const rows = listed.rows || []
      if (!rows.length) {
        onMood('asks')
        push({ from: 'tag', text: `I could not find assets matching “${place}”. Try the office or floor name used on location records.` })
        return
      }
      const noSerial = rows.filter((row) => !String(row.serial || '').trim())
      const noHolderAssigned = rows.filter((row) => {
        const status = String(named(row.status)).toLowerCase()
        const holder = named(row.assigned_to)
        return holder === '—' && /assign|deploy/i.test(status)
      })
      const stockHere = rows.filter((row) => named(row.assigned_to) === '—')
      const assignedHere = rows.filter((row) => named(row.assigned_to) !== '—')
      const placeLower = place.toLowerCase()
      const overdueHere = (due.rows || []).filter((row) => {
        const loc = `${named(row.location)} ${named(row.asset_tag)} ${named(row.name)}`.toLowerCase()
        if (!loc.includes(placeLower) && !String(row.location_text || '').toLowerCase().includes(placeLower)) return false
        const raw = String(row.expected_checkin || '')
        const d = new Date(raw)
        return raw && !Number.isNaN(d.getTime()) && d.getTime() < Date.now()
      })
      const issues: Hit[] = [
        ...noSerial.slice(0, 6).map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: 'Missing serial',
          status: named(row.status),
        })),
        ...noHolderAssigned.slice(0, 4).map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: 'Status says assigned, no holder',
          status: named(row.status),
        })),
        ...overdueHere.slice(0, 4).map((row) => ({
          id: Number(row.id || row.asset_id),
          tag: named(row.asset_tag),
          name: `Overdue return · ${String(row.expected_checkin || '')}`,
          status: named(row.assigned_to || row.status),
        })),
      ]
      onMood(issues.length ? 'point' : 'yes')
      push({
        from: 'tag',
        text: issues.length
          ? `Location health for “${place}”: ${listed.total} assets in view (${assignedHere.length} assigned, ${stockHere.length} in stock). ${noSerial.length} missing serial, ${noHolderAssigned.length} status mismatches, ${overdueHere.length} overdue returns.`
          : `Location health for “${place}”: ${listed.total} assets look fine in this sample — no missing serials, mismatches, or overdue returns spotted.`,
        hits: issues.length ? issues : rows.slice(0, 8).map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: named(row.name),
          status: named(row.status),
        })),
        walkLink: { href: `/hardware?q=${encodeURIComponent(place)}`, label: `Open ${place}` },
        auditLinks: [
          { label: 'Missing serial here', href: `/hardware?serial_missing=1&q=${encodeURIComponent(place)}`, count: noSerial.length },
          { label: 'Due returns', href: '/hardware/checkins/due', count: overdueHere.length },
        ],
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runCostSnap = async (groupBy: 'company' | 'category' | 'age', send: boolean) => {
    onMood('think')
    setBusy(true)
    try {
      const domain = domainCode()
      const data = await api<{ total: number; rows: Record<string, unknown>[] }>(
        `/reports/depreciation${domain ? `?domain=${encodeURIComponent(domain)}` : ''}`,
      )
      let rows = data.rows || []
      if (groupBy !== 'age') {
        const list = await hardwareApi.list({ limit: 200, sort: 'id', order: 'desc' })
        const byId = new Map((list.rows || []).map((row) => [Number(row.id), row]))
        rows = rows.map((row) => {
          const full = byId.get(Number(row.id))
          return {
            ...row,
            company: full ? named(full.company) : '—',
            category: full ? named((full as { category?: unknown }).category || full.model) : named(row.name),
          }
        })
      }
      const buckets = new Map<string, { cost: number; book: number; count: number }>()
      for (const row of rows) {
        const key = groupBy === 'company'
          ? String(row.company || 'Unknown company')
          : groupBy === 'category'
            ? String(row.category || 'Unknown category')
            : ageBand(String(row.purchase_date || '') || null)
        const curr = buckets.get(key) || { cost: 0, book: 0, count: 0 }
        curr.cost += Number(row.purchase_cost) || 0
        curr.book += Number(row.book_value) || 0
        curr.count += 1
        buckets.set(key, curr)
      }
      const ranked = [...buckets.entries()]
        .sort((a, b) => b[1].cost - a[1].cost)
        .slice(0, 8)
      const slices: ChartSlice[] = ranked.map(([label, val], i) => ({
        label,
        value: Math.round(val.cost),
        color: COST_COLORS[i % COST_COLORS.length],
      }))
      const reportRows = ranked.map(([label, val]) => ({
        group: label,
        assets: val.count,
        purchase_cost: formatINR(val.cost),
        book_value: formatINR(val.book),
      }))
      const title = groupBy === 'company'
        ? 'Cost by company'
        : groupBy === 'category'
          ? 'Cost by category'
          : 'Cost by age band'
      const report: ReportCard = {
        kind: 'depreciation',
        query: groupBy,
        title,
        href: HREF.depreciation,
        total: buckets.size,
        columns: [['group', 'Group'], ['assets', 'Assets'], ['purchase_cost', 'Cost'], ['book_value', 'Book']],
        rows: reportRows,
      }
      last.current = { kind: 'depreciation', query: groupBy, title }
      onMood('yes')
      push({
        from: 'tag',
        text: `${title}. Top ${ranked.length} groups from ${rows.length.toLocaleString('en-IN')} costed assets. Say “email me” to mail this snapshot.`,
        report,
        costSlices: slices,
      })
      if (send) await emailCurrent(true, `${title} snapshot`)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runHistory = async (tag: string) => {
    const target = tag || focusTag.current || ''
    if (!target) {
      onMood('asks')
      push({ from: 'tag', text: 'Which asset history? Give me the tag, or open one first.' })
      return
    }
    onMood('think')
    setBusy(true)
    try {
      const located = await locateAsset(target)
      if (!located.card) {
        onMood(located.rows.length ? 'point' : 'oops')
        push(located.rows.length ? {
          from: 'tag',
          text: 'Which asset history should I open?',
          hits: located.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${target}.` })
        return
      }
      const hist = await hardwareApi.history(located.card.id)
      const summary = summarizeHistory(hist.rows || [])
      focusTag.current = located.card.tag
      onMood('yes')
      push({
        from: 'tag',
        text: summary.lastHolder
          ? `${located.card.tag} was last checked out to ${summary.lastHolder}${summary.lastCheckoutAt ? ` on ${formatAppDateTime(summary.lastCheckoutAt)}` : ''}. ${summary.lastMovedAt ? `Last move (${summary.lastMoveAction}) ${formatAppDateTime(summary.lastMovedAt)}.` : 'No later move logged.'} Currently with ${located.card.holder}.`
          : `${located.card.tag} has ${summary.lines.length ? 'activity below' : 'no custody events yet'}. Currently with ${located.card.holder}.`,
        asset: located.card,
        historyLines: summary.lines,
        walkLink: { href: `/hardware/${located.card.id}?tab=activity`, label: `${located.card.tag} activity` },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const checkoutBodyFor = (holder: { kind: HolderKind; id: number }, note: string) => {
    const body: Record<string, string | number> = {
      checkout_to_type: holder.kind,
      note,
    }
    if (holder.kind === 'employee') body.assigned_employee = holder.id
    else if (holder.kind === 'user') body.assigned_user = holder.id
    else if (holder.kind === 'consultant') body.assigned_to = holder.id
    else body.assigned_to = holder.id
    return body
  }

  const proposeBulkAssign = async (rawAssets: string, role: HolderKind | null, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const refs = splitAssetRefs(rawAssets)
      if (!refs.length) {
        onMood('asks')
        push({ from: 'tag', text: 'List the asset tags to assign, separated by commas. Example: assign AM-1, AM-2 to Priya.' })
        return
      }
      const holders = await searchHolders(who, role)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active person matches “${who}”.` })
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: 'Which person should get this bulk assign?',
          picks: holders.map((holder) => ({ ...holder, purpose: 'assign' as const })),
        })
        // Stash intent on draft for follow-up is hard; ask them to restate with @mention.
        push({ from: 'tag', text: `Type @ and pick one person, then say “assign ${refs.slice(0, 5).join(', ')} to” their name.` })
        return
      }
      const holder = holders[0]
      const steps: PackStep[] = []
      const missing: string[] = []
      for (const ref of refs.slice(0, 12)) {
        const located = await locateAsset(ref)
        if (!located.card) {
          missing.push(ref)
          continue
        }
        if (located.card.holder !== '—') {
          missing.push(`${located.card.tag} (already with ${located.card.holder})`)
          continue
        }
        steps.push({
          assetId: located.card.id,
          tag: located.card.tag,
          action: 'checkout',
          body: checkoutBodyFor(holder, `Bulk assign via Tag to ${holder.name}`),
          label: `Assign ${located.card.tag} → ${holder.name}`,
        })
      }
      if (!steps.length) {
        onMood('oops')
        push({ from: 'tag', text: `Nothing ready to assign. ${missing.slice(0, 4).join(' · ')}` })
        return
      }
      const allow = can('assets.checkout')
      onMood('asks')
      push({
        from: 'tag',
        text: `Bulk assign ${steps.length} asset${steps.length === 1 ? '' : 's'} to ${holder.name}.${missing.length ? ` Skipped: ${missing.slice(0, 3).join(' · ')}.` : ''} Review, then Apply.`,
        pack: {
          title: 'Bulk assign',
          summary: `Assign ${steps.map((s) => s.tag).join(', ')} to ${holder.name}`,
          steps,
          before: [{ label: 'With', value: 'In stock' }],
          after: [{ label: 'With', value: holder.name }, { label: 'Assets', value: String(steps.length) }],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'Each asset is checked out one by one when you Apply.',
            'Already-assigned tags were skipped.',
            allow ? 'You have checkout access.' : 'Missing assets.checkout — Apply stays off.',
          ],
          required: ['Recipient'],
        },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const proposeBulkReturn = async (placeOrWho: string, reason: string, mode: 'place' | 'tags') => {
    onMood('think')
    setBusy(true)
    try {
      let rows: Record<string, unknown>[] = []
      if (mode === 'tags') {
        for (const ref of splitAssetRefs(placeOrWho).slice(0, 12)) {
          const located = await locateAsset(ref)
          if (located.card && located.card.holder !== '—') {
            rows.push({ id: located.card.id, asset_tag: located.card.tag, assigned_to: located.card.holder })
          }
        }
      } else {
        const list = await hardwareApi.list({ search: placeOrWho, assigned: '1', limit: 40 })
        rows = (list.rows || []).filter((row) => named(row.assigned_to) !== '—')
        if (!rows.length) {
          const holders = await searchHolders(placeOrWho, 'employee')
          if (holders.length === 1) {
            const held = await hardwareApi.list({ assigned_to: holders[0].id, assigned_type: holders[0].kind, limit: 40 })
            rows = (held.rows || []).filter((row) => named(row.assigned_to) !== '—')
          }
        }
      }
      if (!rows.length) {
        onMood('asks')
        push({ from: 'tag', text: `No assigned assets matched “${placeOrWho}” for a bulk return.` })
        return
      }
      const steps: PackStep[] = rows.slice(0, 20).map((row) => ({
        assetId: Number(row.id),
        tag: named(row.asset_tag),
        action: 'checkin' as const,
        body: { note: reason },
        label: `Return ${named(row.asset_tag)} from ${named(row.assigned_to)}`,
      }))
      const allow = can('assets.checkout')
      onMood('asks')
      push({
        from: 'tag',
        text: `Bulk return ${steps.length} asset${steps.length === 1 ? '' : 's'} linked to “${placeOrWho}”. Reason: ${reason}. Apply when ready.`,
        pack: {
          title: 'Bulk return',
          summary: `Return ${steps.map((s) => s.tag).join(', ')} · ${reason}`,
          steps,
          before: [{ label: 'Assigned', value: String(steps.length) }],
          after: [{ label: 'In stock', value: String(steps.length) }, { label: 'Reason', value: reason }],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'Each asset is checked in with the same reason.',
            'Nothing is written until Apply.',
          ],
          required: ['Reason'],
        },
        hits: steps.slice(0, 8).map((step) => ({
          id: step.assetId,
          tag: step.tag,
          name: step.label,
          status: 'Assigned',
        })),
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const proposeReplace = async (holderOrOld: string, newTag: string, reason: string) => {
    onMood('think')
    setBusy(true)
    try {
      let oldCard: AssetCard | null = null
      const asTag = await locateAsset(holderOrOld)
      if (asTag.card && asTag.card.holder !== '—') oldCard = asTag.card
      if (!oldCard) {
        const holders = await searchHolders(holderOrOld, null)
        if (holders.length === 1) {
          const held = await hardwareApi.list({ assigned_to: holders[0].id, assigned_type: holders[0].kind, limit: 12 })
          const laptops = (held.rows || []).filter((row) => /laptop|notebook/i.test(`${named(row.name)} ${named(row.model)} ${named(row.asset_tag)}`))
          const pick = laptops[0] || (held.rows || [])[0]
          if (pick) {
            const full = await hardwareApi.get(String(pick.id))
            oldCard = assetCard(full)
          }
        } else if (holders.length > 1) {
          onMood('point')
          push({
            from: 'tag',
            text: 'Whose laptop should I replace?',
            picks: holders.map((holder) => ({ ...holder, purpose: 'holdings' as const })),
          })
          return
        }
      }
      const neu = await locateAsset(newTag)
      if (!oldCard) {
        onMood('oops')
        push({ from: 'tag', text: `I could not find an assigned asset for “${holderOrOld}”.` })
        return
      }
      if (!neu.card) {
        onMood(neu.rows.length ? 'point' : 'oops')
        push(neu.rows.length ? {
          from: 'tag',
          text: 'Which replacement asset?',
          hits: neu.rows.map((row) => ({
            id: Number(row.id),
            tag: named(row.asset_tag),
            name: named(row.name),
            status: named(row.status),
          })),
        } : { from: 'tag', text: `I could not find ${newTag}.` })
        return
      }
      if (neu.card.holder !== '—') {
        onMood('asks')
        push({ from: 'tag', text: `${neu.card.tag} is already with ${neu.card.holder}. Pick an in-stock replacement.` })
        return
      }
      const allow = can('assets.checkout')
      const summary = `Replace ${oldCard.tag} (with ${oldCard.holder}) with ${neu.card.tag}. Old asset returns to stock. Reason: ${reason}.`
      onMood('asks')
      push({
        from: 'tag',
        text: allow
          ? `${summary} Review before/after, then Apply.`
          : `${summary} This needs checkout access.`,
        proposal: {
          assetId: oldCard.id,
          tag: oldCard.tag,
          summary,
          action: 'replace',
          newAssetId: neu.card.id,
          body: { new_asset_id: neu.card.id, reason },
          before: [
            { label: 'Current', value: `${oldCard.tag} · ${oldCard.holder}` },
            { label: 'Replacement', value: `${neu.card.tag} · in stock` },
          ],
          after: [
            { label: 'With person', value: `${neu.card.tag} · ${oldCard.holder}` },
            { label: 'Old asset', value: `${oldCard.tag} · in stock` },
            { label: 'Reason', value: reason },
          ],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'Replace checks the old asset in and assigns the new one to the same employee.',
            'Works for employee assignments.',
            'Nothing is written until Apply.',
          ],
          required: ['Reason', 'In-stock replacement'],
        },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const proposeOnboard = async (kit: string, who: string) => {
    onMood('think')
    setBusy(true)
    try {
      const personName = who || (people[0]?.name || '')
      if (!personName) {
        onMood('asks')
        push({ from: 'tag', text: 'Who is the new joiner? Say “new joiner: laptop + mouse for EMP-123” or type @ and their name.' })
        return
      }
      const holders = people.length === 1
        ? [{ kind: people[0].kind, id: people[0].id, name: people[0].name }]
        : await searchHolders(personName, null)
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active person matches “${personName}”.` })
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: 'Which new joiner?',
          picks: holders.map((holder) => ({ ...holder, purpose: 'assign' as const })),
        })
        return
      }
      const holder = holders[0]
      const tokens = kitTokens(kit)
      if (!tokens.length) {
        onMood('asks')
        push({ from: 'tag', text: 'List the kit pieces, e.g. laptop + mouse + bag.' })
        return
      }
      const steps: PackStep[] = []
      const used = new Set<number>()
      for (const token of tokens.slice(0, 6)) {
        const list = await hardwareApi.list({ search: token, status_type: 'RTD', limit: 12 })
        const pick = (list.rows || []).find((row) => !used.has(Number(row.id)) && !row.assigned_to)
        if (!pick) continue
        used.add(Number(pick.id))
        steps.push({
          assetId: Number(pick.id),
          tag: named(pick.asset_tag),
          action: 'checkout',
          body: checkoutBodyFor(holder, `Onboarding pack via Tag · ${token}`),
          label: `${token}: ${named(pick.asset_tag)} → ${holder.name}`,
        })
      }
      if (!steps.length) {
        onMood('oops')
        push({ from: 'tag', text: `No in-stock assets matched the kit (${tokens.join(', ')}).` })
        return
      }
      const allow = can('assets.checkout')
      onMood('asks')
      push({
        from: 'tag',
        text: `Onboarding pack for ${holder.name}: ${steps.map((s) => s.tag).join(', ')}. Apply to assign them together.`,
        pack: {
          title: 'Onboarding pack',
          summary: `Onboard ${holder.name} · ${steps.map((s) => s.tag).join(', ')}`,
          steps,
          before: [{ label: 'Kit', value: tokens.join(' + ') }],
          after: [{ label: 'With', value: holder.name }, { label: 'Assets', value: String(steps.length) }],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'I pick the first matching in-stock asset per kit item.',
            'Review tags before Apply if you need a specific serial.',
          ],
        },
        hits: steps.map((step) => ({
          id: step.assetId,
          tag: step.tag,
          name: step.label,
          status: 'In Stock',
        })),
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
      setPeople([])
    }
  }

  const proposeOffboard = async (who: string, reason: string) => {
    onMood('think')
    setBusy(true)
    try {
      const holders = people.length === 1
        ? [{ kind: people[0].kind, id: people[0].id, name: people[0].name }]
        : await searchHolders(who, null)
      setPeople([])
      if (!holders.length) {
        onMood('oops')
        push({ from: 'tag', text: `No active person matches “${who}”.` })
        return
      }
      if (holders.length > 1) {
        onMood('point')
        push({
          from: 'tag',
          text: 'Whose assets should I recover?',
          picks: holders.map((holder) => ({ ...holder, purpose: 'holdings' as const })),
        })
        return
      }
      const holder = holders[0]
      let rows: Record<string, unknown>[] = []
      if (holder.kind === 'employee') {
        const res = await employeesApi.assets(holder.id, { domain: domainCode() || undefined, limit: 40 })
        rows = res.rows || []
      }
      if (!rows.length) {
        const list = await hardwareApi.list({ assigned_to: holder.id, assigned_type: holder.kind, limit: 40 })
        rows = list.rows || []
      }
      rows = rows.filter((row) => named(row.assigned_to) !== '—' || row.assigned_to)
      if (!rows.length) {
        onMood('yes')
        push({ from: 'tag', text: `${holder.name} has no assets to recover in this domain.` })
        return
      }
      const steps: PackStep[] = rows.slice(0, 25).map((row) => ({
        assetId: Number(row.id),
        tag: named(row.asset_tag),
        action: 'checkin' as const,
        body: { note: reason },
        label: `Recover ${named(row.asset_tag)}`,
      }))
      const allow = can('assets.checkout')
      onMood('asks')
      push({
        from: 'tag',
        text: `Offboarding pack for ${holder.name}: ${steps.length} asset${steps.length === 1 ? '' : 's'} to recover before last day. Apply to check them all in.`,
        pack: {
          title: 'Offboarding pack',
          summary: `Recover assets from ${holder.name} · ${reason}`,
          steps,
          before: [{ label: 'With', value: holder.name }, { label: 'Assets', value: String(steps.length) }],
          after: [{ label: 'With', value: '—' }, { label: 'Reason', value: reason }],
          permissions: [{ need: 'assets.checkout', ok: allow }],
          lessons: [
            'Lists every assigned asset we can see for this person.',
            'Apply checks them in with the offboarding reason.',
          ],
          required: ['Reason'],
        },
        hits: steps.slice(0, 10).map((step) => ({
          id: step.assetId,
          tag: step.tag,
          name: step.label,
          status: 'Assigned',
        })),
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const runVoiceBrowse = async (browse: { status: string; query: string; place: string }) => {
    onMood('think')
    setBusy(true)
    try {
      const list = await hardwareApi.list({
        status_type: browse.status || 'RTD',
        search: browse.query || undefined,
        limit: 8,
      })
      const rows = list.rows || []
      if (!rows.length) {
        onMood('asks')
        push({
          from: 'tag',
          text: `No in-stock assets matched “${browse.query}”. Try a shorter brand, size, or place name.`,
          walkLink: {
            href: `/hardware?status_type=RTD${browse.query ? `&q=${encodeURIComponent(browse.query)}` : ''}`,
            label: 'Open In Stock',
          },
        })
        return
      }
      const firstTag = named(rows[0].asset_tag)
      if (firstTag !== '—') focusTag.current = firstTag
      onMood('yes')
      push({
        from: 'tag',
        text: `${list.total.toLocaleString('en-IN')} in stock matching “${browse.query}”. Say “assign to …” and a name — I’ll use ${firstTag}.`,
        hits: rows.map((row) => ({
          id: Number(row.id),
          tag: named(row.asset_tag),
          name: named(row.name),
          status: named(row.status),
        })),
        walkLink: {
          href: `/hardware?status_type=RTD&q=${encodeURIComponent(browse.query)}`,
          label: 'Open filtered list',
        },
      })
      document.body.classList.add('tag-walking')
      navigate(`/hardware?status_type=RTD&q=${encodeURIComponent(browse.query)}`)
      await pause(700)
      document.body.classList.remove('tag-walking')
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const askPoDraft = () => {
    onMood('asks')
    push({
      from: 'tag',
      text: 'Attach a PO, invoice, or GRN PDF/image. I will read supplier, cost, date, and PO number into a create draft — then you Apply / Save on the form.',
      poAttach: true,
    })
    window.setTimeout(() => poInputRef.current?.click(), 200)
  }

  const ingestPoFile = async (file: File) => {
    onMood('think')
    setBusy(true)
    try {
      const parsed = await parsePoFile(file)
      const payload: Record<string, unknown> = {
        order_number: parsed.order_number || '',
        purchase_date: parsed.purchase_date || '',
        purchase_cost: parsed.purchase_cost ?? '',
        warranty_months: parsed.warranty_months ?? 12,
        supplier_id: parsed.supplier_id || '',
        notes: `Prefill from ${file.name} via Tag (${parsed.method}, ${parsed.confidence} confidence)`,
        _po_supplier_name: parsed.supplier_name || '',
      }
      const saved = await hardwareApi.saveDraft({
        domain: domainCode() || undefined,
        payload,
      })
      const missing = draftGaps(payload)
      const href = `/hardware/create?draft=${saved.id}&tag_guide=1`
      onMood('asks')
      push({
        from: 'tag',
        text: `Draft #${saved.id} ready from ${file.name}. Filled: ${[
          parsed.order_number ? `PO ${parsed.order_number}` : null,
          parsed.purchase_cost != null ? formatINR(parsed.purchase_cost) : null,
          parsed.supplier_name || null,
          parsed.purchase_date || null,
        ].filter(Boolean).join(' · ') || 'partial fields'}. Still missing: ${missing.join(', ') || 'review on form'}. Opening create — I will not press Save.`,
        drafts: [{
          id: saved.id,
          label: parsed.order_number || file.name,
          missing: missing.length ? missing : ['Review and save'],
          href,
          updated_at: saved.updated_at,
        }],
        walkLink: { href, label: 'Open draft form' },
      })
      document.body.classList.add('tag-walking')
      navigate(href)
      await pause(900)
      document.body.classList.remove('tag-walking')
      celebrate('Draft from document', `Draft #${saved.id} opened for review.`)
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      setBusy(false)
    }
  }

  const continueOpenDriveFill = async (steps: TagFormFillStep[]) => {
    onMood('point')
    setBusy(true)
    setItems((curr) => curr.map((row) => (
      row.driveConfirm && !row.driveConfirm.resolved
        ? { ...row, driveConfirm: { ...row.driveConfirm, resolved: true } }
        : row
    )))
    const stepListener = (event: Event) => {
      const detail = (event as CustomEvent<{ label?: string }>).detail
      if (detail?.label) push({ from: 'tag', text: `Typing ${detail.label}…` })
    }
    window.addEventListener(TAG_FORM_STEP, stepListener as EventListener)
    try {
      dispatchTagFormFill(steps)
      const filled = await waitForTagFormResult('fill', 60000)
      if (!filled.ok) {
        onMood('oops')
        push({ from: 'tag', text: filled.message || 'I could not finish filling the form.' })
        return
      }
      onMood('asks')
      push({
        from: 'tag',
        text: 'I filled what you said. Save draft, Create, or Stop — I will not submit until you choose.',
        driveConfirm: { mode: 'create' },
      })
    } catch (error) {
      onMood('oops')
      push({ from: 'tag', text: errText(error) })
    } finally {
      window.removeEventListener(TAG_FORM_STEP, stepListener as EventListener)
      setBusy(false)
    }
  }

  const submit = async (text: string) => {
    const original = text.trim()
    if (!original || busy) return
    const cleaned = normalizeTalk(original)
    if (!cleaned) return
    const ask = parseAsk(cleaned)
    push({ from: 'user', text: original }, original)
    setDraft('')
    setMatches([])
    const greet = parseGreeting(cleaned)
    if (greet) {
      const first = displayName.split(/\s+/)[0] || 'there'
      onMood('hello')
      const lines: Record<NonNullable<typeof greet>, string> = {
        hello: `Hey ${first}! Try “what does Gowtham have”, “list in stock assets”, or tap a suggestion below.`,
        thanks: `Anytime, ${first}. Want another lookup?`,
        bye: `Catch you later, ${first}. I’m here when you need assets again.`,
        ack: `Got it. What should we do next?`,
      }
      push({ from: 'tag', text: lines[greet], nexts: nextFor([], 5) })
      return
    }
    if (parseHelp(cleaned)) {
      onMood('asks')
      push({
        from: 'tag',
        text: 'I can find someone’s assets, list in-stock / assigned gear, create or assign, finish drafts, draft from a PO, run audit / cost snapshots, generate missing QR, flag what needs attention, and email an insight report. Ask in plain English or tap a chip.',
        nexts: nextFor([], 6),
      })
      return
    }
    if (parseVagueAsset(cleaned)) {
      onMood('asks')
      push({
        from: 'tag',
        text: 'Which assets? Try “list in stock assets”, “list assigned assets”, a person (“gowtham”), or a device (“laptop”, “iphone”).',
        nexts: nextFor([], 5),
      })
      return
    }
    if (/\bwho am i\b|\bmy details\b|\bmy account\b/i.test(cleaned)) {
      markFeature('who')
      const roles = (user?.groups || []).filter(Boolean).join(', ')
      onMood('hello')
      push({
        from: 'tag',
        text: `${displayName}. Email ${user?.email || 'is not on this account'}. Username ${user?.username || '—'}.${roles ? ` Roles: ${roles}.` : ''}`,
      })
      return
    }
    const openDrive = items.some((row) => row.driveConfirm && !row.driveConfirm.resolved)
    if (openDrive) {
      const follow = parseCreateDriveFollowup(cleaned)
      if (follow?.length) {
        await continueOpenDriveFill(follow)
        return
      }
    }
    if (parseAuditPack(cleaned)) {
      markFeature('audit')
      await runAuditPack(/\b(send|email|e-mail|mail)\b/i.test(cleaned))
      return
    }
    const locationHealth = parseLocationHealth(cleaned)
    if (locationHealth) {
      await runLocationHealth(locationHealth.place)
      return
    }
    const costSnap = parseCostSnap(cleaned)
    if (costSnap) {
      markFeature('cost')
      await runCostSnap(costSnap.groupBy, costSnap.send || ask.includeSelf)
      return
    }
    const historyAsk = parseHistory(cleaned)
    if (historyAsk) {
      await runHistory(historyAsk.tag)
      return
    }
    const bulkAssign = parseBulkAssign(cleaned)
    if (bulkAssign) {
      await proposeBulkAssign(bulkAssign.rawAssets, bulkAssign.role, bulkAssign.who)
      return
    }
    const bulkReturn = parseBulkReturn(cleaned)
    if (bulkReturn) {
      await proposeBulkReturn(bulkReturn.placeOrWho, bulkReturn.reason, bulkReturn.mode)
      return
    }
    const replaceAsk = parseReplace(cleaned)
    if (replaceAsk) {
      await proposeReplace(replaceAsk.holderOrOld, replaceAsk.newTag, replaceAsk.reason)
      return
    }
    const onboard = parseOnboard(cleaned)
    if (onboard) {
      await proposeOnboard(onboard.kit, onboard.who)
      return
    }
    const offboard = parseOffboard(cleaned)
    if (offboard) {
      await proposeOffboard(offboard.who, offboard.reason)
      return
    }
    if (parsePoDraft(cleaned)) {
      markFeature('po')
      askPoDraft()
      return
    }
    if (parseDraft(cleaned)) {
      markFeature('draft')
      await finishDrafts()
      return
    }
    const createDrive = parseCreateDrive(cleaned)
    if (createDrive) {
      markFeature('create')
      await walkCreate(createDrive.steps)
      return
    }
    if (parseCreate(cleaned)) {
      markFeature('create')
      await walkCreate([])
      return
    }
    const editDrive = parseEditDrive(cleaned)
    if (editDrive) {
      await walkEdit(editDrive.tag, editDrive.steps)
      return
    }
    const edit = parseEdit(cleaned)
    if (edit) {
      await walkEdit(edit.tag, [])
      return
    }
    const print = parsePrint(cleaned)
    if (print) {
      await walkPrint(print.tag)
      return
    }
    const gallery = parseGallery(cleaned)
    if (gallery) {
      await walkGallery(gallery.tag)
      return
    }
    const filter = parseFilter(cleaned)
    if (filter) {
      await walkFilter(filter)
      return
    }
    if (parseAttention(cleaned)) {
      markFeature('attention')
      speakNotices()
      return
    }
    if (parseQr(cleaned)) {
      markFeature('qr')
      await runMissingQr()
      return
    }
    const voiceBrowse = parseVoiceBrowse(cleaned)
    if (voiceBrowse) {
      await runVoiceBrowse(voiceBrowse)
      return
    }
    const assign = parseAssign(cleaned)
    if (assign) {
      const picked = people
      setPeople([])
      const tag = assign.tag || focusTag.current || ''
      if (!tag) {
        onMood('asks')
        push({
          from: 'tag',
          text: assign.who
            ? `Who should get assigned to ${assign.who}? Open a laptop first, tap Assign on a stock row, or say “assign TAG to ${assign.who}”.`
            : 'Which asset? Open one first, tap Assign on a stock row, or say “assign TAG to” and the person’s name.',
        })
        return
      }
      if (picked.length === 1) {
        await walkTagged(tag, picked[0])
        return
      }
      if (picked.length > 1) {
        const located = await locateAsset(tag)
        if (!located.card) {
          push({ from: 'tag', text: `I could not find ${tag}.` })
          return
        }
        push({
          from: 'tag',
          text: `Which person should get ${located.card.tag}?`,
          picks: picked.map((person) => ({
            kind: person.kind,
            id: person.id,
            name: person.name,
            purpose: 'assign' as const,
            assetId: located.card!.id,
            assetTag: located.card!.tag,
          })),
        })
        return
      }
      if (!assign.who) {
        onMood('asks')
        push({ from: 'tag', text: `I have ${tag}. Say “assign to” and their name, or type @ and pick them.` })
        return
      }
      await proposeAssign(tag, assign.role, assign.who)
      return
    }
    if (/^(?:(?:please|then|now|ok|okay|and|so|also|just)\s+)*(?:assign|give|hand)\b/i.test(cleaned)) {
      onMood('asks')
      push({
        from: 'tag',
        text: focusTag.current
          ? `I still have ${focusTag.current}. Say “assign to Murugesh” (or @ them).`
          : 'Say “assign TAG to” and the person’s name. After a laptop is open, “assign to” their name is enough.',
      })
      return
    }
    const unassign = parseUnassign(cleaned)
    if (unassign) {
      await proposeUnassign(unassign.tag, unassign.reason)
      return
    }
    const holdings = parseHoldings(cleaned)
    if (holdings) {
      markFeature('holdings')
      await askHoldings(holdings.role, holdings.who)
      return
    }
    const change = parseChange(cleaned)
    if (change) {
      await proposeChange(change)
      return
    }
    if (/@\S/.test(cleaned) && people.length === 0) {
      onMood('asks')
      push({ from: 'tag', text: 'Pick the person from the list that opens after @. I only email people already in this system.' })
      return
    }
    if (ask.send && !ask.kind) {
      markFeature('email')
      setBusy(true)
      onMood('think')
      try {
        await emailCurrent(ask.includeSelf || people.length === 0, cleaned)
      } catch (error) {
        onMood('oops')
        push({ from: 'tag', text: errText(error) })
      } finally {
        setBusy(false)
      }
      return
    }
    if (!ask.kind) {
      onMood('asks')
      const unknown = unknownReply(cleaned)
      push({
        from: 'tag',
        text: unknown.text,
        nexts: nextFor([], 6),
      })
      return
    }
    if (ask.kind === 'stock') markFeature('stock')
    if (ask.kind === 'assigned') markFeature('assigned')
    if (ask.send) markFeature('email')
    await deliver(ask.kind, ask.query, ask.send, ask.includeSelf, cleaned)
  }
  submitRef.current = submit

  const toggleMic = () => {
    type SpeechRec = {
      continuous: boolean
      interimResults: boolean
      lang: string
      onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null
      onerror: ((event: { error?: string }) => void) | null
      onend: (() => void) | null
      start: () => void
      stop: () => void
      abort: () => void
    }
    const SpeechRecognitionCtor = (
      window as unknown as {
        SpeechRecognition?: new () => SpeechRec
        webkitSpeechRecognition?: new () => SpeechRec
      }
    ).SpeechRecognition
      || (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRec
        }
      ).webkitSpeechRecognition

    if (!SpeechRecognitionCtor) {
      onMood('asks')
      push({ from: 'tag', text: 'Voice input is not supported in this browser. Type the same phrase instead.' })
      return
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop()
      setListening(false)
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = 'en-IN'
    recognition.onresult = (event) => {
      let interim = ''
      let finalText = ''
      for (let i = 0; i < event.results.length; i += 1) {
        const row = event.results[i]
        if (row.isFinal) finalText += row[0].transcript
        else interim += row[0].transcript
      }
      const live = (finalText || interim).trim()
      if (live) setDraft(live)
      if (finalText.trim()) {
        setListening(false)
        void submitRef.current(finalText.trim())
      }
    }
    recognition.onerror = (event) => {
      setListening(false)
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        onMood('oops')
        push({ from: 'tag', text: 'Microphone permission was blocked. Allow the mic, or type instead.' })
      }
    }
    recognition.onend = () => setListening(false)
    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
      onMood('asks')
    } catch {
      setListening(false)
      push({ from: 'tag', text: 'Could not start the microphone. Type instead.' })
    }
  }

  const pickMention = (person: Person) => {
    setPeople((curr) => curr.some((p) => p.kind === person.kind && p.id === person.id) ? curr : [...curr, person])
    setDraft((curr) => curr.replace(/(^|\s)@[^\s@]*$/, '$1'))
    setMatches([])
    inputRef.current?.focus()
  }

  return (
    <section className="tag-panel" role="dialog" aria-label="Tag assistant">
      <header className="tag-panel__head">
        <div className="tag-panel__brand">
          <div className="tag-panel__brand-row">
            <h2 className="tag-panel__title">Tag</h2>
            <p className="tag-panel__live" aria-label="Live">Live</p>
          </div>
          <p className="tag-panel__sub">Signed in as {displayName}</p>
        </div>
        <div className="tag-panel__head-actions">
          <button type="button" className="tag-panel__new" onClick={newChat}>New chat</button>
          <button type="button" className="tag-panel__close" onClick={onClose} aria-label="Close Tag">×</button>
        </div>
      </header>
      <div className="tag-panel__body">
      <aside className="tag-chats" aria-label="Chats">
        <p className="tag-chats__label">Chats</p>
        {threads.map((thread) => (
          <button
            type="button"
            key={thread.id}
            className={thread.id === activeId ? 'is-on' : undefined}
            onClick={() => void openThread(thread.id)}
          >
            <b>{thread.title}</b>
            <small>{thread.updated_at ? formatAppDateTime(thread.updated_at) : ''}</small>
          </button>
        ))}
        {threads.length === 0 ? <p>Start a chat — it will show up here.</p> : null}
      </aside>
      <div className="tag-panel__main">
      {notices.length ? (
        <div className="tag-notices" aria-label="Needs attention">
          {notices.map((notice) => (
            <Link key={notice.href} to={notice.href}><b>{notice.count.toLocaleString('en-IN')}</b> {notice.label}</Link>
          ))}
        </div>
      ) : null}
      <div className="tag-panel__log" ref={logRef} aria-live="polite">
        {items.map((item) => (
          <article key={item.id} className={`tag-msg is-${item.from}`}>
            <p>{item.text}</p>
            {item.at ? <time className="tag-msg__time" dateTime={item.at}>{formatAppDateTime(item.at)}</time> : null}
            {item.asset ? (
              <dl className="tag-asset">
                <div><dt>Tag</dt><dd><Link to={`/hardware/${item.asset.id}`}>{item.asset.tag}</Link></dd></div>
                <div><dt>Name</dt><dd>{item.asset.name}</dd></div>
                <div><dt>Serial</dt><dd>{item.asset.serial}</dd></div>
                <div><dt>Status</dt><dd>{item.asset.status}</dd></div>
                <div><dt>Model</dt><dd>{item.asset.model}</dd></div>
                <div><dt>With</dt><dd>{item.asset.holder}</dd></div>
                <div><dt>Company</dt><dd>{item.asset.company}</dd></div>
                <div><dt>Location</dt><dd>{item.asset.location}</dd></div>
                <div><dt>Cost</dt><dd>{item.asset.cost}</dd></div>
              </dl>
            ) : null}
            {item.hits ? (
              <ul className="tag-hits">
                {item.hits.map((hit) => (
                  <li key={hit.id}>
                    <button type="button" onClick={() => showAsset(hit.id)} disabled={busy}>
                      <b>{hit.tag}</b>
                      <span>{hit.name} · {hit.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.picks ? (
              <ul className="tag-hits">
                {item.picks.map((pick) => (
                  <li key={`${pick.purpose}-${pick.kind}-${pick.id}`}>
                    <button type="button" onClick={() => void chooseHolder(pick)} disabled={busy}>
                      <b>{pick.name}</b>
                      <span>{roleLabel(pick.kind)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.notices ? (
              <ul className="tag-hits">
                {item.notices.map((notice) => (
                  <li key={notice.href}>
                    <Link to={notice.href}><b>{notice.count.toLocaleString('en-IN')}</b> {notice.label}</Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.report ? (
              <div className="tag-report">
                <ul>
                  {item.report.rows.map((row, index) => {
                    const [lead, ...rest] = item.report!.columns
                    const detail = rest.map(([key]) => showCell(key, row[key])).filter((part) => part && part !== '—').join(' · ')
                    const tagText = showCell(lead[0], row[lead[0]])
                    return (
                      <li key={index}>
                        <b>{tagText}</b>
                        {detail ? <span>{detail}</span> : null}
                        {item.report?.kind === 'stock' && can('assets.checkout') && tagText !== '—' ? (
                          <button
                            type="button"
                            className="tag-mini"
                            disabled={busy}
                            onClick={() => {
                              focusTag.current = tagText
                              if (people.length === 1) {
                                void walkTagged(tagText, people[0])
                                setPeople([])
                                return
                              }
                              setDraft(`assign ${tagText} to `)
                              inputRef.current?.focus()
                            }}
                          >Assign</button>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
                {item.report.insight ? (
                  <>
                    <TagChart title="Stock, assigned, and EOL" slices={insightSlices(item.report.insight)} />
                    {item.report.insight.statuses.length ? (
                      <TagChart title="Status mix" slices={statusSlices(item.report.insight)} />
                    ) : null}
                    <div className="tag-actions">
                      <button type="button" onClick={() => downloadChart('stock-assigned-eol', insightSlices(item.report!.insight!))}>Download PNG</button>
                      <button type="button" onClick={() => downloadChart('status-mix', statusSlices(item.report!.insight!))}>Download status PNG</button>
                    </div>
                  </>
                ) : null}
                <Link to={item.report.href}>Open the full report</Link>
              </div>
            ) : null}
            {item.auditLinks?.length ? (
              <ul className="tag-hits">
                {item.auditLinks.map((link) => (
                  <li key={link.href + link.label}>
                    <Link to={link.href}>
                      {link.count != null ? <b>{link.count.toLocaleString('en-IN')}</b> : null}
                      {' '}{link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.costSlices?.length ? (
              <div className="tag-report">
                <TagChart title="Cost mix" slices={item.costSlices} />
                <div className="tag-actions">
                  <button type="button" onClick={() => downloadChart('cost-snapshot', item.costSlices!)}>Download PNG</button>
                </div>
              </div>
            ) : null}
            {item.historyLines?.length ? (
              <ul className="tag-hits">
                {item.historyLines.map((line, index) => (
                  <li key={`${line.when}-${line.action}-${index}`}>
                    <b>{line.action}</b>
                    <span>{line.when ? formatAppDateTime(line.when) : '—'} · {line.who}{line.detail ? ` · ${line.detail}` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.proposal ? (
              <div className={`tag-proposal${item.proposal.applied ? ' is-done' : ''}`}>
                {(item.proposal.before?.length || item.proposal.after?.length) ? (
                  <div className="tag-diff">
                    {item.proposal.before?.length ? (
                      <div>
                        <strong>Before</strong>
                        {item.proposal.before.map((row) => (
                          <p key={`b-${row.label}`}><span>{row.label}</span><b>{row.value}</b></p>
                        ))}
                      </div>
                    ) : null}
                    {item.proposal.after?.length ? (
                      <div>
                        <strong>After</strong>
                        {item.proposal.after.map((row) => (
                          <p key={`a-${row.label}`}><span>{row.label}</span><b>{row.value}</b></p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {item.proposal.required?.length ? (
                  <p className="tag-proposal__meta"><b>Required:</b> {item.proposal.required.join(', ')}</p>
                ) : null}
                {item.proposal.permissions?.length ? (
                  <ul className="tag-perms">
                    {item.proposal.permissions.map((row) => (
                      <li key={row.need} className={row.ok ? 'is-ok' : 'is-no'}>
                        {row.ok ? 'Allowed' : 'Missing'} · {row.need}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {item.proposal.lessons?.length ? (
                  <ul className="tag-lessons">
                    {item.proposal.lessons.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                ) : null}
                {!item.proposal.applied ? (
                  <button
                    type="button"
                    disabled={busy || Boolean(item.proposal.permissions?.some((row) => !row.ok))}
                    onClick={() => void applyProposal(item.proposal!)}
                  >Apply</button>
                ) : (
                  <p className="tag-proposal__meta">Applied.</p>
                )}
              </div>
            ) : null}
            {item.pack ? (
              <div className={`tag-proposal${item.pack.applied ? ' is-done' : ''}`}>
                <p className="tag-proposal__meta"><b>{item.pack.title}</b> · {item.pack.steps.length} step{item.pack.steps.length === 1 ? '' : 's'}</p>
                <ul className="tag-lessons">
                  {item.pack.steps.slice(0, 10).map((step) => (
                    <li key={`${step.assetId}-${step.label}`}>{step.label}</li>
                  ))}
                  {item.pack.steps.length > 10 ? <li>…and {item.pack.steps.length - 10} more</li> : null}
                </ul>
                {(item.pack.before?.length || item.pack.after?.length) ? (
                  <div className="tag-diff">
                    {item.pack.before?.length ? (
                      <div>
                        <strong>Before</strong>
                        {item.pack.before.map((row) => (
                          <p key={`pb-${row.label}`}><span>{row.label}</span><b>{row.value}</b></p>
                        ))}
                      </div>
                    ) : null}
                    {item.pack.after?.length ? (
                      <div>
                        <strong>After</strong>
                        {item.pack.after.map((row) => (
                          <p key={`pa-${row.label}`}><span>{row.label}</span><b>{row.value}</b></p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {item.pack.required?.length ? (
                  <p className="tag-proposal__meta"><b>Required:</b> {item.pack.required.join(', ')}</p>
                ) : null}
                {item.pack.permissions?.length ? (
                  <ul className="tag-perms">
                    {item.pack.permissions.map((row) => (
                      <li key={row.need} className={row.ok ? 'is-ok' : 'is-no'}>
                        {row.ok ? 'Allowed' : 'Missing'} · {row.need}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {item.pack.lessons?.length ? (
                  <ul className="tag-lessons">
                    {item.pack.lessons.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                ) : null}
                {!item.pack.applied ? (
                  <button
                    type="button"
                    disabled={busy || Boolean(item.pack.permissions?.some((row) => !row.ok))}
                    onClick={() => void applyPack(item.pack!)}
                  >Apply pack</button>
                ) : (
                  <p className="tag-proposal__meta">Pack applied.</p>
                )}
              </div>
            ) : null}
            {item.poAttach ? (
              <div className="tag-actions">
                <button type="button" disabled={busy} onClick={() => poInputRef.current?.click()}>Choose PO / invoice / GRN</button>
              </div>
            ) : null}
            {item.drafts?.length ? (
              <ul className="tag-hits">
                {item.drafts.map((draft) => (
                  <li key={draft.id}>
                    <Link to={draft.href} onClick={() => {
                      document.body.classList.add('tag-walking')
                      window.setTimeout(() => document.body.classList.remove('tag-walking'), 1200)
                    }}>
                      <b>{draft.label}</b>
                      <span>Still missing: {draft.missing.join(', ')}</span>
                      {draft.updated_at ? <span>{formatAppDateTime(draft.updated_at)}</span> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            {item.createLink ? (
              <div className="tag-actions">
                <Link to="/hardware/create?tag_guide=1">Open the create form</Link>
              </div>
            ) : null}
            {item.walkLink ? (
              <div className="tag-actions">
                <Link to={item.walkLink.href}>{item.walkLink.label}</Link>
              </div>
            ) : null}
            {item.driveConfirm && !item.driveConfirm.resolved ? (
              <div className="tag-actions">
                {item.driveConfirm.mode === 'create' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void confirmDriveAction(item.id, 'create', 'draft')}
                  >Save draft</button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmDriveAction(item.id, item.driveConfirm!.mode, 'submit')}
                >{item.driveConfirm.mode === 'edit' ? 'Update' : 'Create'}</button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmDriveAction(item.id, item.driveConfirm!.mode, 'cancel')}
                >Stop</button>
              </div>
            ) : null}
            {item.nexts?.length ? (
              <div className="tag-actions tag-nexts" aria-label="Try next">
                <span className="tag-nexts__label">Try next</span>
                {item.nexts.map((chip) => (
                  <button
                    key={`${item.id}-${chip.id}`}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      markFeature(chip.id)
                      runChipPrompt(chip, submit, draftHoldings)
                    }}
                  >{chip.label}</button>
                ))}
              </div>
            ) : null}
          </article>
        ))}
        {busy ? (
          <div className="tag-msg is-busy" aria-live="polite">
            <p>Looking that up…</p>
          </div>
        ) : null}
      </div>
      {triageChips.length && items.filter((row) => row.from === 'user').length < 2 ? (
        <div className="tag-panel__prompts tag-triage-chips" aria-label="Morning triage">
          <p className="tag-panel__prompts-label">Needs attention</p>
          {triageChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={busy}
              onClick={() => {
                if (chip.prompt) {
                  void submit(chip.prompt)
                  return
                }
                if (chip.href) {
                  navigate(chip.href)
                  onClose()
                }
              }}
            >{chip.label}</button>
          ))}
        </div>
      ) : null}
      {items.filter((row) => row.from === 'user').length < 2 ? (
        <div className="tag-panel__prompts tag-suggest" aria-label="Try asking">
          <p className="tag-panel__prompts-label">Try asking</p>
          {FEATURE_CHIPS.slice(0, 8).map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={busy}
              onClick={() => {
                markFeature(chip.id)
                runChipPrompt(chip, submit, draftHoldings)
              }}
            >{chip.label}</button>
          ))}
        </div>
      ) : null}
      {people.length ? (
        <ul className="tag-people">
          {people.map((person) => (
            <li key={`${person.kind}-${person.id}`}>
              @{person.name}
              <button type="button" aria-label={`Remove ${person.name}`} onClick={() => setPeople((curr) => curr.filter((p) => p !== person))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
      {matches.length ? (
        <ul className="tag-mentions">
          {matches.map((person) => (
            <li key={`${person.kind}-${person.id}`}>
              <button type="button" onClick={() => pickMention(person)}>
                <b>{person.name}</b>
                <span>{roleLabel(person.kind)} · {person.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        ref={poInputRef}
        type="file"
        accept="application/pdf,image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void ingestPoFile(file)
        }}
      />
      <div className="tag-panel__composer">
        <label className="tag-panel__composer-label" htmlFor="tag-ask-input">Ask Tag</label>
        <form className="tag-panel__form" onSubmit={(event) => { event.preventDefault(); void submit(draft) }}>
          <input
            id="tag-ask-input"
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Audit, history, create, assign, or speak…"
            aria-label="Ask Tag"
            disabled={busy}
          />
          <button
            type="button"
            className={`tag-panel__mic${listening ? ' is-on' : ''}`}
            aria-label={listening ? 'Stop listening' : 'Speak to Tag'}
            title={listening ? 'Stop listening' : 'Speak to Tag'}
            disabled={busy}
            onClick={toggleMic}
          >
            <i className={`fas ${listening ? 'fa-stop' : 'fa-microphone'}`} />
          </button>
          <button type="submit" disabled={busy || !draft.trim()}>Send</button>
        </form>
      </div>
      </div>
      </div>
    </section>
  )
}
