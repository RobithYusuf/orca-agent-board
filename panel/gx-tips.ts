// Tooltips in Orca's style instead of the browser's own, copied from Commits Mini (its tips.ts) for
// the git preview: an element with `data-gx-tip` shows its text when pointed at (after a short
// wait, or at once right after another) or focused from the keyboard. A short label looks like
// Orca's tooltips (inverted, small); longer text, such as a commit's subject and details, a card
// like Orca's previews, its first line the title.
const DELAY_MS = 500
/** Moving on to another tip this soon after one shows it at once, as Orca's do. */
const WARM_MS = 400
const GAP = 6
const EDGE = 4

const esc = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function installTips(): { hide(): void } {
  const tip = document.createElement('div')
  tip.className = 'gx-tip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  document.body.append(tip)

  let target: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let hiddenAt = 0

  function place(left: number, top: number, avoidTop: number): void {
    const width = tip.offsetWidth
    const height = tip.offsetHeight
    let y = top
    // No room below: above the element instead.
    if (y + height > window.innerHeight - EDGE) y = avoidTop - GAP - height
    tip.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE))}px`
    tip.style.top = `${Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE))}px`
  }

  function showFor(element: HTMLElement, pointerX: number | null): void {
    const text = element.dataset.gxTip
    if (!text || !element.isConnected) return
    const [first, ...rest] = text.split('\n')
    const card = rest.length > 0 || text.length > 60
    tip.innerHTML = card ? `<div class="gx-tip-title">${esc(first)}</div>${rest.map((line) => `<div class="gx-tip-line">${esc(line)}</div>`).join('')}` : esc(text)
    // Not named `card`: the board's .card is a size container, which would collapse the tip.
    tip.classList.toggle('is-long', card)
    // Measured from the corner: where it stood last would narrow it.
    tip.style.left = '0px'
    tip.style.top = '0px'
    tip.hidden = false
    const box = element.getBoundingClientRect()
    // A wide row: by the pointer; a button: centered under it.
    const left = box.width > 160 && pointerX !== null ? pointerX - 12 : box.left + box.width / 2 - tip.offsetWidth / 2
    place(left, box.bottom + GAP, box.top)
  }

  function hide(): void {
    clearTimeout(timer)
    if (!tip.hidden) hiddenAt = Date.now()
    tip.hidden = true
    target = null
  }

  document.addEventListener(
    'pointermove',
    (event) => {
      const element = (event.target as Element | null)?.closest?.<HTMLElement>('[data-gx-tip]') ?? null
      if (element === target) return
      clearTimeout(timer)
      const warm = !tip.hidden || Date.now() - hiddenAt < WARM_MS
      if (!tip.hidden) {
        tip.hidden = true
        hiddenAt = Date.now()
      }
      target = element
      if (!element) return
      const x = event.clientX
      if (warm) showFor(element, x)
      else timer = setTimeout(() => target === element && showFor(element, x), DELAY_MS)
    },
    { passive: true }
  )
  // Keyboard: the focused item says what it is; rows show their text already.
  document.addEventListener('focusin', (event) => {
    const element = (event.target as Element).closest?.<HTMLElement>('[data-gx-tip]')
    if (!element || !element.matches(':focus-visible') || element.classList.contains('gx-row')) return
    clearTimeout(timer)
    target = element
    showFor(element, null)
  })
  document.addEventListener('focusout', hide)
  for (const name of ['pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(name, hide, { passive: true })
  document.addEventListener('scroll', hide, { capture: true, passive: true })
  document.documentElement.addEventListener('pointerleave', hide)
  window.addEventListener('blur', hide)
  return { hide }
}
