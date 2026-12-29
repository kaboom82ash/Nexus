import { useEffect, useState } from 'react'
import { getReplyContext, type ThreadSummary } from '../google'
import { errorText } from '../ui'

/**
 * The thread's messages as plain text, read when opened (not kept, and the
 * email is not marked read). Newest last; each without earlier quoted text.
 */
export function MailPreview({ t }: { t: ThreadSummary }) {
  const [msgs, setMsgs] = useState<{ from: string; date: string; text: string }[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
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
  if (err) return <p className="widget__error mprev">{errorText(err)}</p>
  if (!msgs) return <p className="small dim mprev">Loading the message…</p>
  return (
    <div className="mprev">
      {msgs.map((m, i) => (
        <div key={i} className="mprev__msg">
          <div className="mprev__head">
            <b>{m.from.replace(/<[^>]+>/, '').trim() || m.from}</b>
            <span className="dim small">{new Date(m.date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          </div>
          <div className="mprev__body">{m.text || '(no text)'}</div>
        </div>
      ))}
      <a className="btn btn--sm" href={t.url} target="_blank" rel="noreferrer">Open in Gmail ↗</a>
    </div>
  )
}
