/**
 * Neon icons: every emoji on the page gets a coloured glow, without changing
 * the page's elements (React owns those). Emoji are found in text nodes and
 * marked with the CSS Custom Highlight API; ::highlight() rules in
 * planner.css give each colour its glow. Each emoji keeps the same colour
 * everywhere (picked from its code point). Browsers without the API just
 * show plain emoji, and the icon badges still get their neon rims from CSS.
 */

/** The neon colours in order, for giving icons in a list one each. */
export const NEON = ['#00f0ff', '#ff2bd6', '#39ff14', '#e6ff00', '#ff9a1f', '#5b8cff']

const COLORS = ['neon-c', 'neon-m', 'neon-y', 'neon-g', 'neon-o', 'neon-b'] as const
const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu

type HL = { new (...r: Range[]): unknown }
const api = () => {
  const c = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS
  const H = (globalThis as unknown as { Highlight?: HL }).Highlight
  return c?.highlights && H ? { highlights: c.highlights, Highlight: H } : null
}

function scan() {
  const a = api()
  if (!a) return
  const buckets: Range[][] = COLORS.map(() => [])
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const el = n.parentElement
      if (!el || el.closest('input, textarea, [contenteditable="true"], script, style, .no-neon')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue
    if (!text || text.length > 4000) continue
    EMOJI.lastIndex = 0
    for (let m = EMOJI.exec(text); m; m = EMOJI.exec(text)) {
      const r = new Range()
      r.setStart(n, m.index)
      r.setEnd(n, m.index + m[0].length)
      buckets[(m[0].codePointAt(0) ?? 0) % COLORS.length].push(r)
    }
  }
  COLORS.forEach((name, i) => a.highlights.set(name, new a.Highlight(...buckets[i])))
}

function clear() {
  const a = api()
  if (a) for (const c of COLORS) a.highlights.delete(c)
}

let observer: MutationObserver | null = null
let timer: number | null = null

export function setNeon(on: boolean) {
  document.documentElement.classList.toggle('neon', on)
  if (!on) {
    observer?.disconnect()
    observer = null
    clear()
    return
  }
  if (observer || !api()) return
  const schedule = () => {
    if (timer != null) return
    timer = window.setTimeout(() => {
      timer = null
      scan()
    }, 120)
  }
  observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  scan()
}
