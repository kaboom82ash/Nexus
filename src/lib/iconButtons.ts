/**
 * Icon-only buttons: a button whose label starts with an icon (e.g. "🗄 Archive")
 * shows just the icon, and its words slide out on hover or keyboard focus,
 * over the buttons next to it (they don't move, so the row stays still).
 * Only an attribute (data-ico) and two widths (--ico-w, --ico-full) are added;
 * the label stays in the page, so screen readers still read it. Touch screens,
 * which can't hover, keep their words (glass.css). Turned off in Settings
 * ("Icon-only buttons"), which removes html.ico-btns.
 */
const PREFIX = /^[^\p{L}\p{N}\s“"'(]+/u
const KEY = 'nexus.iconButtons'
const seen = new WeakMap<HTMLElement, string>()

/** The button's first text, if the button starts with it (not with an element). */
function firstText(b: HTMLElement): Text | null {
  for (const n of Array.from(b.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      if ((n.textContent ?? '').trim()) return n as Text
      continue
    }
    return null
  }
  return null
}

function mark(force = false) {
  if (!document.documentElement.classList.contains('ico-btns')) return
  // 1. Which buttons changed, and which of them start with an icon.
  const todo: { b: HTMLElement; node: Text; prefix: string }[] = []
  const plain: HTMLElement[] = []
  document.querySelectorAll<HTMLElement>('.btn').forEach((b) => {
    const text = (b.textContent ?? '').trim()
    if (!force && seen.get(b) === text) return
    seen.set(b, text)
    const node = firstText(b)
    const lead = node ? (node.textContent ?? '').replace(/^\s+/, '') : ''
    const prefix = lead.match(PREFIX)?.[0] ?? ''
    const rest = text.slice(text.indexOf(prefix) + prefix.length)
    if (node && prefix && /\p{L}{2,}/u.test(rest) && !b.querySelector('input, select, textarea') && !b.hasAttribute('data-keep-label')) todo.push({ b, node, prefix })
    else plain.push(b)
  })
  if (!todo.length && !plain.length) return
  // 2. Let them take their natural size (no paint happens in between).
  for (const b of [...plain, ...todo.map((t) => t.b)]) b.removeAttribute('data-ico')
  // 3. Read: the full width, and the icon's width plus padding and border.
  const sizes = todo.map(({ b, node, prefix }) => {
    const start = (node.textContent ?? '').indexOf(prefix)
    const r = document.createRange()
    r.setStart(node, start)
    r.setEnd(node, start + prefix.length)
    const iw = r.getBoundingClientRect().width
    const cs = getComputedStyle(b)
    const box = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((s, k) => s + (parseFloat(cs[k as 'paddingLeft']) || 0), 0)
    return { full: Math.ceil(b.getBoundingClientRect().width), icon: Math.ceil(iw + box + 1) }
  })
  // 4. Write.
  for (const b of plain) {
    b.style.removeProperty('--ico-w')
    b.style.removeProperty('--ico-full')
  }
  todo.forEach(({ b }, i) => {
    const { full, icon } = sizes[i]
    if (!icon || full <= icon + 4) return
    b.style.setProperty('--ico-w', `${icon}px`)
    b.style.setProperty('--ico-full', `${full}px`)
    b.setAttribute('data-ico', '')
  })
}

export const iconButtonsOn = () => localStorage.getItem(KEY) !== 'off'
export function setIconButtons(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  document.documentElement.classList.toggle('ico-btns', on)
  if (on) mark(true)
}

export function watchIconButtons() {
  document.documentElement.classList.toggle('ico-btns', iconButtonsOn())
  mark(true)
  // Icon fonts arriving change the widths.
  void document.fonts?.ready.then(() => mark(true))
  document.fonts?.addEventListener?.('loadingdone', () => mark(true))
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      mark()
    })
  }).observe(document.body, { childList: true, subtree: true, characterData: true })
}
