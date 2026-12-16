/** CustomEvent protocol for Tag agent-style form co-browse */

export const TAG_FORM_READY = 'tag-form-ready'
export const TAG_FORM_FILL = 'tag-form-fill'
export const TAG_FORM_ACTION = 'tag-form-action'
export const TAG_FORM_RESULT = 'tag-form-result'
export const TAG_FORM_STEP = 'tag-form-step'
export const TAG_CHECKOUT_HIGHLIGHT = 'tag-checkout-highlight'

export type TagFormMode = 'create' | 'edit'

export type TagFormFillStep = {
  field: string
  value: string
  label: string
  /** When true, value is a human label to match against select options */
  byLabel?: boolean
}

export type TagFormAction = 'draft' | 'submit' | 'cancel'

export type TagFormResult = {
  ok: boolean
  action: TagFormAction | 'fill' | 'ready'
  message?: string
  draftId?: number | null
}

export function dispatchTagFormFill(steps: TagFormFillStep[]) {
  window.dispatchEvent(new CustomEvent(TAG_FORM_FILL, { detail: { steps } }))
}

export function dispatchTagFormAction(action: TagFormAction) {
  window.dispatchEvent(new CustomEvent(TAG_FORM_ACTION, { detail: { action } }))
}

export function waitForTagFormReady(timeoutMs = 12000): Promise<{ mode: TagFormMode }> {
  return new Promise((resolve, reject) => {
    const modeFromLocation = (): TagFormMode => (
      /\/hardware\/\d+\/edit\b/.test(window.location.pathname) ? 'edit' : 'create'
    )
    // Already on the form (same-route create/edit) — READY may have fired before we listened.
    if (document.querySelector('[data-tag-field]')) {
      resolve({ mode: modeFromLocation() })
      return
    }
    const timer = window.setTimeout(() => {
      window.removeEventListener(TAG_FORM_READY, onReady as EventListener)
      if (document.querySelector('[data-tag-field]')) {
        resolve({ mode: modeFromLocation() })
        return
      }
      reject(new Error('The form did not become ready in time.'))
    }, timeoutMs)
    const onReady = (event: Event) => {
      window.clearTimeout(timer)
      window.removeEventListener(TAG_FORM_READY, onReady as EventListener)
      const detail = (event as CustomEvent<{ mode?: TagFormMode }>).detail
      resolve({ mode: detail?.mode === 'edit' ? 'edit' : 'create' })
    }
    window.addEventListener(TAG_FORM_READY, onReady as EventListener)
  })
}

export function waitForTagFormResult(
  expect: TagFormAction | 'fill',
  timeoutMs = 20000,
): Promise<TagFormResult> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener(TAG_FORM_RESULT, onResult as EventListener)
      reject(new Error('The form did not finish that action in time.'))
    }, timeoutMs)
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<TagFormResult>).detail
      if (!detail || (expect === 'fill' ? detail.action !== 'fill' : detail.action !== expect)) return
      window.clearTimeout(timer)
      window.removeEventListener(TAG_FORM_RESULT, onResult as EventListener)
      resolve(detail)
    }
    window.addEventListener(TAG_FORM_RESULT, onResult as EventListener)
  })
}

export function emitTagFormResult(detail: TagFormResult) {
  window.dispatchEvent(new CustomEvent(TAG_FORM_RESULT, { detail }))
}

export function emitTagFormStep(label: string, field: string) {
  window.dispatchEvent(new CustomEvent(TAG_FORM_STEP, { detail: { label, field } }))
}

export function highlightTagField(field: string, holdMs = 700) {
  const el = document.querySelector(`[data-tag-field="${field}"]`) as HTMLElement | null
  if (!el) return
  el.classList.add('tag-field-active')
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const focusable = el.querySelector('input, select, textarea, button, [tabindex]') as HTMLElement | null
  focusable?.focus?.({ preventScroll: true })
  window.setTimeout(() => el.classList.remove('tag-field-active'), holdMs)
}

export function pause(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export function matchSelectOption(
  options: { id: number | string; text: string }[],
  label: string,
): string | null {
  const needle = label.toLowerCase().trim()
  if (!needle) return null
  const exact = options.find((o) => o.text.toLowerCase().trim() === needle)
  if (exact) return String(exact.id)
  const starts = options.find((o) => {
    const t = o.text.toLowerCase()
    return t.startsWith(needle) || needle.startsWith(t.split(/[\s·,/(-]/)[0] || '')
  })
  if (starts) return String(starts.id)
  const includes = options.find((o) => {
    const t = o.text.toLowerCase()
    return t.includes(needle) || needle.includes(t.split(/[\s·,/(-]/)[0] || '')
  })
  return includes ? String(includes.id) : null
}
