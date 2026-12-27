import { useRef, useState } from 'react'
import { ClaudeKeyMissing, draftReply, hasClaudeKey } from '../claude'
import { GoogleAuthNeeded, archiveThread, createReplyDraft, getReplyContext, type ThreadSummary } from '../google'
import { allowChanges, canChange } from '../mailAccounts'

const errText = (e: unknown) =>
  e instanceof GoogleAuthNeeded ? 'Google did not allow Nexus to change mail. Try again and allow it in the Google window.' : e instanceof ClaudeKeyMissing ? 'Add your Claude key in Settings first.' : e instanceof Error ? e.message : String(e)

/** Shared email-list tools: show one sender's emails, archive, and pick emails to draft replies to. */
export function useMailTools(baseQuery: string) {
  const [fromWho, setFromWho] = useState<{ name: string; email: string } | null>(null)
  const [archived, setArchived] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState<Map<string, ThreadSummary>>(new Map())
  const [drafting, setDrafting] = useState(false)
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
    query: fromWho ? `from:${fromWho.email}` : baseQuery,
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
        const text = await draftReply({ subject: ctx.subject, messages: ctx.messages, to: ctx.to, instruction, signal: ac.signal })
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
