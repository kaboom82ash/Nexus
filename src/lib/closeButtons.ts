/**
 * Marks every button whose whole label is an "✕" / "×" with .xbtn, so close
 * and remove buttons all get the same large, round glass style (glass.css)
 * however each component styles them.
 */
const X = /^[✕×✖✗]$/

function mark(root: ParentNode) {
  root.querySelectorAll?.('button:not(.xbtn)').forEach((b) => {
    if (X.test((b.textContent ?? '').trim())) {
      b.classList.add('xbtn')
      if (!b.getAttribute('aria-label') && !b.getAttribute('title')) b.setAttribute('aria-label', 'Close')
    }
  })
}

export function watchCloseButtons() {
  mark(document)
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      mark(document)
    })
  }).observe(document.body, { childList: true, subtree: true, characterData: true })
}
