import { useEffect, useRef, useState } from 'react'
import { ClaudeKeyMissing, draftReply, hasClaudeKey } from '../claude'
import { GoogleAuthNeeded, archiveThread, createReplyDraft, getReplyContext, type ReplyContext, type ThreadSummary } from '../google'
import { PRIMARY, allowChanges, canChange } from '../mailAccounts'
import { scheduleDraft } from '../scheduledMail'
import { ScheduleSend } from './ScheduleSend'

/** How far back email lists look: days, or 0 for all. Remembered on this device. */
const DAYS_KEY = 'nexus.planner.mailDays'
const DAY_CHOICES = [7, 30, 60, 90, 0]

const errText = (e: unknown) =>
  e instanceof GoogleAuthNeeded ? 'Google did not allow Nexus to change mail. Try again and allow it in the Google window.' : e instanceof ClaudeKeyMissing ? 'Add your Claude key in Settings first.' : e instanceof Error ? e.message : String(e)

/** Shared email-list tools: show one sender's emails, archive, and pick emails to draft replies to. */
export function useMailTools(baseQuery: string) {
  const [fromWho, setFromWho] = useState<{ name: string; email: string } | null>(null)
  const [days, setDaysState] = useState<number>(() => {
    const v = Number(localStorage.getItem(DAYS_KEY) ?? '0')
    return DAY_CHOICES.includes(v) ? v : 0
  })
  const setDays = (d: number) => {
    localStorage.setItem(DAYS_KEY, String(d))
    setDaysState(d)
  }
  const [archived, setArchived] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState<Map<string, ThreadSummary>>(new Map())
  const [drafting, setDrafting] = useState(false)
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const ensure = async (account?: string) => {
    if (account && !canChange(account)) await allowChanges(account)
  }
  const unpick = (ids: string[]) =>
    setSel((m) => {
      const n = new Map(m)
      ids.forEach((id) => n.delete(id))
      return n
    })
  const archive = async (list: ThreadSummary[]) => {
    setErr(null)
    const done: string[] = []
    try {
      for (const t of list) {
        await ensure(t.account)
        await archiveThread(t.id, t.account)
        done.push(t.id)
      }
    } catch (e) {
      setErr(errText(e))
    }
    setArchived((s) => new Set([...s, ...done]))
    unpick(done)
  }
  return {
    fromWho,
    showFrom: (t: ThreadSummary) => t.fromEmail && setFromWho({ name: t.from || t.fromEmail, email: t.fromEmail }),
    clearFrom: () => setFromWho(null),
    query: [fromWho ? `from:${fromWho.email}` : baseQuery, days ? `newer_than:${days}d` : ''].filter(Boolean).join(' '),
    days,
    setDays,
    visible: (threads: ThreadSummary[]) => threads.filter((t) => !archived.has(t.id)),
    archive,
    selecting,
    setSelecting: (on: boolean) => {
      setSelecting(on)
      if (!on) {
        setSel(new Map())
        setDrafting(false)
      }
    },
    sel,
    isPicked: (t: ThreadSummary) => sel.has(t.id),
    toggle: (t: ThreadSummary) =>
      setSel((m) => {
        const n = new Map(m)
        if (n.has(t.id)) n.delete(t.id)
        else n.set(t.id, t)
        return n
      }),
    pickAll: (threads: ThreadSummary[]) => setSel(new Map(threads.map((t) => [t.id, t]))),
    drafting,
    setDrafting,
    replyFor,
    setReplyFor,
    ensure,
    err,
  }
}
export type MailTools = ReturnType<typeof useMailTools>

/** "🔍 From": show every email from this sender. */
export function FromButton({ t, tools }: { t: ThreadSummary; tools: MailTools }) {
  if (!t.fromEmail) return null
  return (
    <button className="btn btn--sm" onClick={() => tools.showFrom(t)} title={`Show emails from ${t.from || t.fromEmail}`} aria-label={`Emails from ${t.from || t.fromEmail}`}>
      🔍 From
    </button>
  )
}

/** "🗄 Archive": take the email out of the inbox. */
export function ArchiveButton({ t, tools }: { t: ThreadSummary; tools: MailTools }) {
  return (
    <button className="btn btn--sm" onClick={() => void tools.archive([t])} title={canChange(t.account) ? 'Archive in Gmail (out of the inbox, kept in All Mail)' : 'Archive in Gmail (asks Google once to allow changes for this inbox)'}>
      🗄 Archive
    </button>
  )
}

/** The pick box on a row, while picking. */
export function SelectBox({ t, tools }: { t: ThreadSummary; tools: MailTools }) {
  if (!tools.selecting) return null
  return <input type="checkbox" className="msel" checked={tools.isPicked(t)} onChange={() => tools.toggle(t)} aria-label={`Pick “${t.subject}”`} />
}

/** Above the list: the sender being shown, and the pick / archive / draft-replies bar. */
export function MailToolbar({ tools, threads }: { tools: MailTools; threads: ThreadSummary[] }) {
  const n = tools.sel.size
  return (
    <div className="mtools noprint">
      {tools.fromWho && (
        <div className="mtools__from">
          <span>
            🔍 Emails from <b>{tools.fromWho.name}</b> <span className="dim">{tools.fromWho.email}</span>
          </span>
          <button className="btn btn--sm" onClick={tools.clearFrom}>
            ✕ Back to the list
          </button>
        </div>
      )}
      <div className="mtools__bar">
        <div className="mtags mtools__days" role="group" aria-label="How far back">
          {DAY_CHOICES.map((d) => (
            <button key={d} className={`mtag ${tools.days === d ? 'is-on' : ''}`} aria-pressed={tools.days === d} onClick={() => tools.setDays(d)} title={d ? `Emails from the last ${d} days` : 'Emails from any date'}>
              {d ? `${d}d` : 'All'}
            </button>
          ))}
        </div>
        <button className={`btn btn--sm ${tools.selecting ? 'btn--primary' : ''}`} aria-pressed={tools.selecting} onClick={() => tools.setSelecting(!tools.selecting)}>
          ☑ {tools.selecting ? 'Done picking' : 'Pick emails'}
        </button>
        {tools.selecting && (
          <>
            <button className="btn btn--sm" onClick={() => tools.pickAll(threads)} disabled={!threads.length}>
              Pick all shown
            </button>
            <span className="small dim">{n} picked</span>
            <button className="btn btn--sm" disabled={!n} onClick={() => void tools.archive([...tools.sel.values()])}>
              🗄 Archive {n || ''}
            </button>
            <button className={`btn btn--sm ${tools.drafting ? 'btn--primary' : ''}`} disabled={!n} onClick={() => tools.setDrafting(!tools.drafting)}>
              ✍ Draft replies {n || ''}
            </button>
          </>
        )}
      </div>
      {tools.err && <p className="widget__error small">{tools.err}</p>}
      {tools.selecting && tools.drafting && n > 0 && <DraftReplies key={[...tools.sel.keys()].join(',')} tools={tools} items={[...tools.sel.values()]} />}
    </div>
  )
}

type Step = { state: 'waiting' | 'reading' | 'writing' | 'saving' | 'done' | 'error'; text?: string; error?: string }

/** Claude writes a reply to each picked email; each is saved as a Gmail draft in its thread. Nothing is sent. */
function DraftReplies({ tools, items }: { tools: MailTools; items: ThreadSummary[] }) {
  const [instruction, setInstruction] = useState('')
  const [steps, setSteps] = useState<Record<string, Step>>({})
  const [running, setRunning] = useState(false)
  const stop = useRef<AbortController | null>(null)
  const set = (id: string, s: Step) => setSteps((m) => ({ ...m, [id]: s }))
  const run = async () => {
    setRunning(true)
    const ac = new AbortController()
    stop.current = ac
    const todo = items.filter((t) => steps[t.id]?.state !== 'done')
    todo.forEach((t) => set(t.id, { state: 'waiting' }))
    for (const t of todo) {
      if (ac.signal.aborted) break
      try {
        await tools.ensure(t.account)
        set(t.id, { state: 'reading' })
        const ctx = await getReplyContext(t.id, t.account)
        set(t.id, { state: 'writing' })
        const text = await draftReply({ usage: { feature: 'Email reply' }, subject: ctx.subject, messages: ctx.messages, to: ctx.to, instruction, signal: ac.signal })
        set(t.id, { state: 'saving', text })
        await createReplyDraft(ctx, text)
        set(t.id, { state: 'done', text })
      } catch (e) {
        set(t.id, { state: 'error', error: errText(e) })
        if (ac.signal.aborted || e instanceof ClaudeKeyMissing) break
      }
    }
    stop.current = null
    setRunning(false)
  }
  const done = items.filter((t) => steps[t.id]?.state === 'done').length
  const label: Record<Step['state'], string> = { waiting: '⏳ Waiting', reading: '📖 Reading the email…', writing: '✍ Writing…', saving: '💾 Saving to Gmail…', done: '✓ Draft saved in Gmail', error: '⚠' }
  return (
    <div className="mdrafts">
      <label className="mdrafts__field">
        <span>What should the replies say? (optional)</span>
        <textarea rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. Thank them, say yes, and suggest a call next week" disabled={running} />
      </label>
      <div className="row wrap">
        {running ? (
          <button className="btn btn--sm" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="btn btn--primary" disabled={!hasClaudeKey() || done === items.length} onClick={() => void run()}>
            {done === items.length ? '✓ All drafted' : `✍ Draft ${items.length - done} repl${items.length - done === 1 ? 'y' : 'ies'}`}
          </button>
        )}
        <span className="small dim">{hasClaudeKey() ? 'Claude writes each reply; it is saved as a draft in its Gmail thread for you to check and send. Nothing is sent from here.' : 'Needs the Claude key in Settings.'}</span>
      </div>
      {Object.keys(steps).length > 0 && (
        <ul className="mdrafts__list">
          {items
            .filter((t) => steps[t.id])
            .map((t) => {
              const s = steps[t.id]
              return (
                <li key={t.id} className={`mdrafts__item is-${s.state}`}>
                  <div className="mdrafts__head">
                    <b>{t.subject}</b>
                    <span className="small">
                      {label[s.state]} {s.error}
                    </span>
                    {s.state === 'done' && (
                      <a className="small" href={t.url} target="_blank" rel="noreferrer">
                        Open in Gmail ↗
                      </a>
                    )}
                  </div>
                  {s.text && (
                    <details>
                      <summary className="small">See the draft</summary>
                      <p className="mdrafts__text">{s.text}</p>
                    </details>
                  )}
                </li>
              )
            })}
        </ul>
      )}
    </div>
  )
}

/** "✍ Reply": Claude reads the thread and drafts a reply, shown under the email. */
export function ReplyButton({ t, tools }: { t: ThreadSummary; tools: MailTools }) {
  const on = tools.replyFor === t.id
  return (
    <button className={`btn btn--sm ${on ? 'btn--primary' : ''}`} aria-expanded={on} onClick={() => tools.setReplyFor(on ? null : t.id)} title="Claude reads the email thread and drafts a reply for you to check">
      ✍ Reply
    </button>
  )
}

/** The reply drafted for one email, shown under its row. */
export function RowReply({ t, tools, context }: { t: ThreadSummary; tools: MailTools; context?: string }) {
  if (tools.replyFor !== t.id) return null
  return <ReplyComposer threadId={t.id} account={t.account} url={t.url} context={context} onClose={() => tools.setReplyFor(null)} />
}

/**
 * Reads an email thread, has Claude write a reply, and lets you edit it, ask for a
 * rewrite, and save it as a draft in that Gmail thread, or schedule it to send
 * (or to remind you to send it) at a set time. The text is never stored by Nexus.
 */
export function ReplyComposer({ threadId, account, url, context, onClose }: { threadId: string; account?: string; url: string; context?: string; onClose: () => void }) {
  const [phase, setPhase] = useState<'reading' | 'writing' | 'ready' | 'saving' | 'saved' | 'scheduled' | 'error'>('reading')
  const [draft, setDraft] = useState<{ id: string; messageId: string; subject: string } | null>(null)
  const [scheduling, setScheduling] = useState(false)
  const [when, setWhen] = useState<{ at: Date; auto: boolean } | null>(null)
  const [ctx, setCtx] = useState<ReplyContext | null>(null)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const stop = useRef<AbortController | null>(null)

  const write = async (c: ReplyContext, instruction: string, previous?: string) => {
    if (!hasClaudeKey()) {
      setPhase('ready')
      setErr('Add your Claude key in Settings so Claude can write the reply. You can still type one here and save it.')
      return
    }
    setPhase('writing')
    setErr(null)
    const ac = new AbortController()
    stop.current = ac
    try {
      setText(await draftReply({ usage: { feature: 'Email reply' }, subject: c.subject, messages: c.messages, to: c.to, instruction, context, previous, signal: ac.signal }))
      setPhase('ready')
    } catch (e) {
      setErr(errText(e))
      setPhase('ready')
    } finally {
      stop.current = null
    }
  }

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const c = await getReplyContext(threadId, account)
        if (!live) return
        setCtx(c)
        await write(c, '')
      } catch (e) {
        if (!live) return
        setErr(errText(e))
        setPhase('error')
      }
    })()
    return () => {
      live = false
      stop.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, account])

  const save = async () => {
    if (!ctx || !text.trim()) return
    setPhase('saving')
    setErr(null)
    try {
      if (account && !canChange(account)) await allowChanges(account)
      setDraft(await createReplyDraft(ctx, text.trim()))
      setPhase('saved')
    } catch (e) {
      setErr(errText(e))
      setPhase('ready')
    }
  }

  const schedule = async (at: Date, auto: boolean) => {
    if (!ctx || !text.trim()) return
    if (account && !canChange(account)) await allowChanges(account)
    const d = draft ?? (await createReplyDraft(ctx, text.trim()))
    setDraft(d)
    scheduleDraft({ account: account || PRIMARY, draftId: d.id, messageId: d.messageId, threadId, subject: d.subject, recipients: ctx.to }, at, auto)
    setWhen({ at, auto })
    setScheduling(false)
    setPhase('scheduled')
  }

  const busy = phase === 'reading' || phase === 'writing' || phase === 'saving'
  const done = phase === 'saved' || phase === 'scheduled'
  return (
    <div className="mreply">
      <div className="mreply__head">
        <b>✍ Reply{ctx ? ` to ${ctx.to.replace(/<.*>/, '').trim() || ctx.to}` : ''}</b>
        <button className="btn btn--sm" onClick={onClose} aria-label="Close the reply">
          ✕
        </button>
      </div>
      {phase === 'reading' && <p className="small dim">📖 Reading the email thread…</p>}
      {phase === 'writing' && (
        <p className="small dim">
          ✍ Claude is writing a reply to {ctx?.messages.length ?? 0} message{ctx?.messages.length === 1 ? '' : 's'}…{' '}
          <button className="linkbtn" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        </p>
      )}
      {err && <p className="widget__error small">{err}</p>}
      {ctx && phase !== 'reading' && (
        <>
          <textarea className="mreply__text" rows={8} value={text} onChange={(e) => setText(e.target.value)} disabled={busy || done} aria-label="Reply" placeholder={phase === 'writing' ? 'Writing…' : 'Type the reply'} />
          {!done && (
            <div className="mreply__redo">
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Change it: e.g. shorter, say no politely, suggest Tuesday" aria-label="How to change the reply" disabled={busy} onKeyDown={(e) => e.key === 'Enter' && note.trim() && void write(ctx, note, text)} />
              <button className="btn btn--sm" disabled={busy || !hasClaudeKey()} onClick={() => void write(ctx, note, text || undefined)}>
                ↻ {text ? 'Rewrite' : 'Write'}
              </button>
            </div>
          )}
          <div className="row wrap">
            {phase === 'scheduled' && when ? (
              <>
                <span className="small">
                  {when.auto ? `⏰ Scheduled: sends at ${when.at.toLocaleString()}.` : `🔔 Saved as a draft; you’ll be reminded to send it at ${when.at.toLocaleString()}.`} See it on the Email page’s Scheduled tab.
                </span>
                <a className="btn btn--sm" href={url} target="_blank" rel="noreferrer">
                  Open in Gmail ↗
                </a>
              </>
            ) : phase === 'saved' ? (
              <>
                <span className="small">✓ Saved as a draft in the Gmail thread. Nothing was sent.</span>
                <a className="btn btn--sm btn--primary" href={url} target="_blank" rel="noreferrer">
                  Open in Gmail ↗
                </a>
                <button className={`btn btn--sm ${scheduling ? 'is-on' : ''}`} onClick={() => setScheduling(!scheduling)} title="Send it later, or be reminded to">
                  ⏰ Schedule send
                </button>
              </>
            ) : (
              <>
                <button className="btn btn--sm btn--primary" disabled={busy || !text.trim()} onClick={() => void save()}>
                  {phase === 'saving' ? 'Saving…' : '💾 Save as Gmail draft'}
                </button>
                <button className={`btn btn--sm ${scheduling ? 'is-on' : ''}`} disabled={busy || !text.trim()} onClick={() => setScheduling(!scheduling)} title="Save it as a draft and send it later, or be reminded to">
                  ⏰ Schedule send
                </button>
                <button className="btn btn--sm" disabled={!text.trim()} onClick={() => void navigator.clipboard?.writeText(text)}>
                  Copy
                </button>
                <span className="small dim">You check it and send it from Gmail, or schedule it.</span>
              </>
            )}
          </div>
          {scheduling && phase !== 'scheduled' && <ScheduleSend onSchedule={schedule} onCancel={() => setScheduling(false)} />}
        </>
      )}
    </div>
  )
}
