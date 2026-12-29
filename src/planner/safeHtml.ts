/**
 * Make an email's HTML safe to show. The result is shown in a sandboxed
 * iframe with scripts off and a strict Content-Security-Policy as well, so
 * this cleaning is a second layer, not the only one.
 */
const DROP = 'script,iframe,frame,frameset,object,embed,applet,form,input,button,select,textarea,base,link,meta,noscript,svg,math,template,audio,video,source,track,portal'
const QUOTES = '.gmail_quote,.gmail_extra,blockquote[type="cite"],.yahoo_quoted,#appendonsend,#divRplyFwdMsg,.moz-cite-prefix'
const SAFE_URL = /^(https?:|mailto:|tel:|#)/i

export interface SafeEmail {
  /** A complete document for an iframe's srcdoc. */
  doc: string
  /** How many remote images were held back. */
  remoteImages: number
}

export function safeEmailHtml(html: string, opts: { showImages: boolean; dark?: boolean }): SafeEmail {
  const d = new DOMParser().parseFromString(html, 'text/html')
  d.querySelectorAll(DROP).forEach((n) => n.remove())
  // Earlier messages quoted below the reply are shown as their own messages.
  d.querySelectorAll(QUOTES).forEach((n) => n.remove())
  let remoteImages = 0
  d.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase()
      const v = a.value.trim()
      if (n.startsWith('on') || n === 'srcset' || n === 'formaction' || n === 'action' || n === 'ping' || n === 'background') el.removeAttribute(a.name)
      else if ((n === 'href' || n === 'xlink:href') && !SAFE_URL.test(v)) el.removeAttribute(a.name)
      else if (n === 'style' && /expression\(|javascript:|url\(/i.test(v)) el.setAttribute('style', v.replace(/expression\([^)]*\)|javascript:[^;"]*|url\([^)]*\)/gi, ''))
    }
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src') ?? ''
      if (/^data:image\//i.test(src)) return
      if (/^https?:/i.test(src)) {
        remoteImages++
        if (!opts.showImages) {
          el.setAttribute('data-src', src)
          el.removeAttribute('src')
          el.setAttribute('alt', el.getAttribute('alt') || '🖼')
        }
      } else el.removeAttribute('src')
    }
    if (el.tagName === 'A' && el.hasAttribute('href')) {
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer')
    }
  })
  // Remote CSS (and <style> url()s) could also report that the email was opened.
  d.querySelectorAll('style').forEach((st) => (st.textContent = (st.textContent ?? '').replace(/@import[^;]*;?|url\([^)]*\)/gi, '')))
  const img = opts.showImages ? 'data: https:' : 'data:'
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${img}; font-src data:`
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>
html,body{margin:0;padding:0;background:#fff;color:#222;font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;overflow-wrap:anywhere}
body{padding:12px 14px}img{max-width:100%;height:auto}table{max-width:100%}a{color:#1a5fd0}
img:not([src]){display:inline-block;min-width:16px;min-height:16px;background:#eee;border-radius:3px}
</style></head><body>${d.body.innerHTML}</body></html>`
  return { doc, remoteImages }
}
