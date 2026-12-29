import { useEffect, useMemo, useRef, useState } from 'react'
import { getReplyContext, type ThreadSummary } from '../google'
import { safeEmailHtml } from '../safeHtml'
import { errorText } from '../ui'

type Msg = { from: string; date: string; text: string; html?: string }

/**
 * One message's HTML in a locked-down frame: scripts can't run (no
 * allow-scripts), forms can't submit, it can't navigate the planner, and a
 * Content-Security-Policy lets it load nothing from the web except images
 * you choose to show. Links open in a new tab.
 */
function HtmlFrame({ html, showImages }: { html: string; showImages: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [h, setH] = useState(120)
  const { doc } = useMemo(() => safeEmailHtml(html, { showImages }), [html, showImages])
  const fit = () => {
    const b = ref.current?.contentDocument?.documentElement
    if (b) setH(Math.min(2400, Math.max(60, b.scrollHeight + 4)))
  }
  return (
    <iframe
      ref={ref}
      className="mprev__frame"
      title="Email message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      style={{ height: h }}
      onLoad={() => {
        fit()
        // Images arriving later change the height.
        ref.current?.contentDocument?.querySelectorAll('img').forEach((img) => img.addEventListener('load', fit))
      }}
    />
  )
}

/**
 * The thread's messages, read when opened (not kept, and the email is not
 * marked read). HTML emails show as they were designed; remote images are
 * held back until you ask, so senders can't tell you opened it.
 */
export function MailPreview({ t }: { t: ThreadSummary }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [showImages, setShowImages] = useState(false)
  const [asText, setAsText] = useState(false)
  useEffect(() => {
    let live = true
    getReplyContext(t.id, t.account).then(
      (c) => live && setMsgs(c.messages),
      (e) => live && setErr(e),
    )
    return () => {
      live = false
    }
  }, [t.id, t.account])
  const remote = useMemo(() => (msgs ?? []).reduce((n, m) => n + (m.html ? safeEmailHtml(m.html, { showImages: false }).remoteImages : 0), 0), [msgs])
  if (err) return <p className="widget__error mprev">{errorText(err)}</p>
  if (!msgs) return <p className="small dim mprev">Loading the message…</p>
  const anyHtml = msgs.some((m) => m.html)
  return (
    <div className="mprev">
      {anyHtml && (
        <div className="mprev__bar small">
          {remote > 0 && !asText && (
            showImages ? (
              <span className="dim">Images shown</span>
            ) : (
              <>
                <span className="dim">🛡 {remote} image{remote === 1 ? '' : 's'} hidden to stop open-tracking.</span>
                <button className="btn btn--sm" onClick={() => setShowImages(true)}>Show images</button>
              </>
            )
          )}
          <button className="btn btn--sm" onClick={() => setAsText(!asText)}>{asText ? 'Formatted view' : 'Plain text'}</button>
        </div>
      )}
      {msgs.map((m, i) => (
        <div key={i} className="mprev__msg">
          <div className="mprev__head">
            <b>{m.from.replace(/<[^>]+>/, '').trim() || m.from}</b>
            <span className="dim small">{new Date(m.date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          </div>
          {m.html && !asText ? <HtmlFrame html={m.html} showImages={showImages} /> : <div className="mprev__body">{m.text || '(no text)'}</div>}
        </div>
      ))}
      <a className="btn btn--sm" href={t.url} target="_blank" rel="noreferrer">Open in Gmail ↗</a>
    </div>
  )
}
