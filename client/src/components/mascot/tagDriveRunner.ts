/** Floating Tag mascot that runs to fields and taps buttons during co-browse */

import { pause } from './tagFormDrive'

export const TAG_SELECT_DRIVE = 'tag-select-drive'
export const TAG_DRIVE_SAY = 'tag-drive-say'

const TRAVEL_MS = 380
const CHAR_MS = 32
const LIVELY_CHARS = 40

let root: HTMLDivElement | null = null
let bubble: HTMLSpanElement | null = null
let stride: HTMLSpanElement | null = null

export function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function ensureRoot() {
  if (typeof document === 'undefined') return null
  if (root && document.body.contains(root)) return root
  root = document.createElement('div')
  root.className = 'tag-drive-runner'
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = `
    <span class="tag-drive-runner__stride">
      <img class="tag-drawing" src="/art/tag-mascot.png?v=3" alt="" width="88" height="88" draggable="false" />
    </span>
    <span class="tag-drive-runner__say" hidden></span>
  `
  document.body.appendChild(root)
  stride = root.querySelector('.tag-drive-runner__stride')
  bubble = root.querySelector('.tag-drive-runner__say')
  // Start off-screen bottom-right (near the real Tag guide)
  root.style.left = `${window.innerWidth - 130}px`
  root.style.top = `${window.innerHeight - 130}px`
  return root
}

export function showTagRunner(say?: string) {
  const el = ensureRoot()
  if (!el) return
  document.body.classList.add('tag-driving')
  el.classList.add('is-on')
  setTagRunnerSay(say || '')
}

export function hideTagRunner() {
  if (!root) return
  root.classList.remove('is-on', 'is-moving', 'is-tap')
  setTagRunnerSay('')
  document.body.classList.remove('tag-driving')
}

export function setTagRunnerSay(text: string) {
  if (!bubble) ensureRoot()
  if (!bubble) return
  if (!text) {
    bubble.hidden = true
    bubble.textContent = ''
    return
  }
  bubble.hidden = false
  bubble.innerHTML = `<b>Tag</b>${text}`
}

function resolveTarget(target: string | HTMLElement | null): HTMLElement | null {
  if (!target) return null
  if (typeof target !== 'string') return target
  if (target.startsWith('[') || target.startsWith('.') || target.startsWith('#')) {
    return document.querySelector(target) as HTMLElement | null
  }
  return document.querySelector(`[data-tag-field="${target}"]`) as HTMLElement | null
}

/** Move the floating Tag next to a field or control. */
export async function moveTagRunnerTo(target: string | HTMLElement | null) {
  const el = ensureRoot()
  const dest = resolveTarget(target)
  if (!el || !dest) return
  showTagRunner()
  dest.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
  await pause(prefersReducedMotion() ? 40 : 180)
  const rect = dest.getBoundingClientRect()
  const size = 88
  const left = Math.min(
    window.innerWidth - size - 8,
    Math.max(8, rect.right - 24),
  )
  const top = Math.min(
    window.innerHeight - size - 8,
    Math.max(8, rect.top + rect.height / 2 - size / 2),
  )
  if (prefersReducedMotion()) {
    el.style.transition = 'none'
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    return
  }
  el.classList.add('is-moving')
  stride?.classList.add('is-stride')
  el.style.transition = `left ${TRAVEL_MS}ms cubic-bezier(.22,.8,.2,1), top ${TRAVEL_MS}ms cubic-bezier(.22,.8,.2,1)`
  el.style.left = `${left}px`
  el.style.top = `${top}px`
  await pause(TRAVEL_MS)
  el.classList.remove('is-moving')
  stride?.classList.remove('is-stride')
}

/** Squish + click burst on an element, then resolve. */
export async function tapElement(target: string | HTMLElement | null) {
  const dest = resolveTarget(target)
  const el = ensureRoot()
  if (dest) await moveTagRunnerTo(dest)
  if (el) {
    el.classList.add('is-tap')
    await pause(prefersReducedMotion() ? 60 : 280)
    el.classList.remove('is-tap')
  }
  if (dest) {
    dest.classList.add('tag-click-burst')
    await pause(prefersReducedMotion() ? 40 : 220)
    dest.classList.remove('tag-click-burst')
  }
}

/** Type into a form field via React setter, letter by letter. */
export async function typewriterValue(
  setValue: (next: string) => void,
  full: string,
  opts?: { input?: HTMLElement | null },
) {
  const text = String(full ?? '')
  if (opts?.input) {
    opts.input.classList.add('tag-typing')
    opts.input.focus?.({ preventScroll: true })
  }
  if (prefersReducedMotion() || !text) {
    setValue(text)
    if (opts?.input) opts.input.classList.remove('tag-typing')
    return
  }
  setValue('')
  const lively = text.slice(0, LIVELY_CHARS)
  const rest = text.slice(LIVELY_CHARS)
  let built = ''
  for (const ch of lively) {
    built += ch
    setValue(built)
    await pause(CHAR_MS)
  }
  if (rest) setValue(text)
  if (opts?.input) opts.input.classList.remove('tag-typing')
}

/** Drive an AppSelect inside a field wrapper: open → pick by value or label. */
export async function driveSelectPick(
  fieldWrap: HTMLElement,
  opts: { value?: string; label?: string },
) {
  const selectRoot = fieldWrap.querySelector('[data-tag-select]') as HTMLElement | null
  if (!selectRoot) return false

  const dispatch = (detail: { action: 'open' | 'close' | 'pick'; value?: string; label?: string }) => {
    selectRoot.dispatchEvent(new CustomEvent(TAG_SELECT_DRIVE, { detail, bubbles: true }))
  }

  setTagRunnerSay('Picking…')
  dispatch({ action: 'open' })
  await pause(prefersReducedMotion() ? 40 : 450)

  dispatch({
    action: 'pick',
    value: opts.value,
    label: opts.label,
  })
  await pause(prefersReducedMotion() ? 40 : 350)
  return true
}

export async function withTagDriving<T>(fn: () => Promise<T>): Promise<T> {
  showTagRunner()
  try {
    return await fn()
  } finally {
    hideTagRunner()
  }
}
