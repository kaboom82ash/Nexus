import { newId, store, usePlanner } from '../store'
import { createTask, ensureContact, ensureWorkstream, logActivity } from '../actions'
import type { ThreadSummary } from '../google'
import { WsMailList, useMailVersion, wsFreshCount, wsMailQuery } from './WsMail'
import { agoText } from '../freshness'
import { useNav } from '../ui'
import type { LinkedItem } from '../types'

/** Emails tagged to a project itself (not to one of its tasks). Only a reference is kept. */
export function projectTaggedEmails(projectIds: string[]): LinkedItem[] {
  const ids = new Set(projectIds)
  return store
    .list('links')
    .filter((l) => l.kind === 'email' && !l.taskId && !!l.projectId && ids.has(l.projectId))
    .sort((a, b) => String(b.meta?.date ?? b.updatedAt).localeCompare(String(a.meta?.date ?? a.updatedAt)))
}

export function isTagged(projectId: string, threadId: string) {
  return store.list('links').some((l) => l.kind === 'email' && !l.taskId && l.projectId === projectId && l.externalId === threadId)
}

export function tagEmail(projectId: string, t: ThreadSummary) {
  if (isTagged(projectId, t.id)) return
  store.transact(`Tagged email “${t.subject}”`, () => {
    store.put('links', {
      id: newId(),
      updatedAt: new Date().toISOString(),
      taskId: null,
      projectId,
      kind: 'email',
      source: 'gmail',
      externalId: t.id,
      title: t.subject,
      url: t.url,
      meta: { from: t.from, fromEmail: t.fromEmail, date: t.date, ...(t.account ? { account: t.account } : {}) },
      pinned: false,
    })
    logActivity(projectId, null, `Tagged email “${t.subject}”`)
  })
}

/** Emails tagged to the project, then each workstream's recent email. */
export function ProjectMailSections({ projectIds }: { projectIds: string[] }) {
  const p = usePlanner()
  const nav = useNav()
  useMailVersion()
  const tagged = projectTaggedEmails(projectIds)
  const streams = projectIds.flatMap((pid) =>
    p
      .list('workstreams')
      .filter((w) => w.projectId === pid)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .filter((w) => wsMailQuery(w.id)),
  )
  const makeTask = (l: LinkedItem) => {
    if (!l.projectId) return
    const meta = (l.meta ?? {}) as { from?: string; fromEmail?: string; date?: string; snippet?: string }
    const id = store.transact(`Task from “${l.title}”`, () => {
      const ws = ensureWorkstream(l.projectId!)
      const contact = meta.fromEmail ? ensureContact(meta.from || meta.fromEmail, meta.fromEmail) : null
      const task = createTask({ title: l.title, projectId: l.projectId!, workstreamId: ws.id, contactIds: contact ? [contact.id] : [], notes: meta.snippet ?? '' })
      store.patch('links', l.id, { taskId: task.id }, 'Moved email to task')
      return task.id
    })
    nav.openTask(id)
  }
  return (
    <div className="pmail">
      <section className="pmail__sec">
        <div className="pmail__head">📌 Tagged to the project {tagged.length > 0 && <span className="chip chip--sm">{tagged.length}</span>}</div>
        {tagged.length === 0 ? (
          <p className="small dim">Tag an email below with 📌 to keep it here.</p>
        ) : (
          tagged.map((l) => {
            const meta = (l.meta ?? {}) as { from?: string; date?: string }
            const pr = l.projectId && projectIds.length > 1 ? p.get('projects', l.projectId) : undefined
            return (
              <div key={l.id} className="mailrow mailrow--compact">
                <a className="mailrow__main" href={l.url} target="_blank" rel="noreferrer">
                  <div className="mailrow__subject">{l.title || '(no subject)'}</div>
                  <div className="mailrow__meta">
                    {meta.from ?? ''}
                    {meta.date ? ` · ${agoText(meta.date)}` : ''}
                    {pr ? ` · ${pr.icon} ${pr.name}` : ''}
                  </div>
                </a>
                <button className="btn btn--sm" onClick={() => makeTask(l)} title="Turn it into a task (the email moves to the task)">
                  + Task
                </button>
                <button className="icon-btn" aria-label={`Untag ${l.title}`} title="Untag" onClick={() => store.remove('links', l.id, 'Untagged email')}>
                  ✕
                </button>
              </div>
            )
          })
        )}
      </section>
      {streams.map((w) => {
        const n = wsFreshCount(w.id)
        const pr = projectIds.length > 1 ? p.get('projects', w.projectId) : undefined
        return (
          <details key={w.id} className="pmail__sec pmail__ws" open={n > 0}>
            <summary className="pmail__head">
              🗂 {w.name}
              {pr && <span className="dim small"> · {pr.name}</span>}
              {n > 0 && <span className="wsmail is-new">✉<b>{n}</b></span>}
            </summary>
            <WsMailList wsId={w.id} compact />
          </details>
        )
      })}
    </div>
  )
}

/** Total of tagged emails and new workstream email, for the quick-link badge. Pair with useMailVersion. */
export function projectMailCount(projectIds: string[]): { tagged: number; fresh: number } {
  const tagged = projectTaggedEmails(projectIds).length
  const fresh = store
    .list('workstreams')
    .filter((w) => projectIds.includes(w.projectId))
    .reduce((s, w) => s + wsFreshCount(w.id), 0)
  return { tagged, fresh }
}
