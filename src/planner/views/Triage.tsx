import { InboxBadge, InboxHead } from '../components/Inboxes'
import { PRIMARY, accountColor, accountLabel, allInboxes, groupByInbox, useMailAccounts } from '../mailAccounts'
import { suggestWorkstream } from '../claudeHelpers'
import { hasClaudeKey } from '../claude'
import { useState } from 'react'
import { newId, store, usePlanner } from '../store'
import { createTask, ensureContact, ensureWorkstream, logActivity, projectTree, workstreamsOf } from '../actions'
import { dismissReminder, snoozeReminder } from '../reminders'
import { markRead } from '../feed'
import { linkThread } from '../components/TaskPanel'
import { tagEmail } from '../components/ProjectEmails'
import { wsTitle } from '../components/Emoji'
import { agoText } from '../freshness'
import { Empty, ProjectDot, errorText, useNav } from '../ui'
import { ProviderLogo } from '../components/ProviderLogo'
import {
  KIND_ICON,
  KIND_LABEL,
  dismissKey,
  followUpLater,
  refreshTriageMail,
  snoozeKey,
  snoozeUntil,
  useTriage,
  type TriageItem,
  type TriageKind,
} from '../triage'

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function titleOf(it: TriageItem): string {
  switch (it.kind) {
    case 'email':
      return it.thread.subject || '(no subject)'
    case 'digest':
      return it.feed.title
    case 'notice':
      return it.reminder.title
    case 'followup':
      return it.task.title
  }
}

/** Choose a project and workstream (or a new one). */
export function WhereTo({ projectId, workstreamId, onPick, onCancel, action, withWs = true, title, email }: {
  projectId: string | null
  workstreamId?: string | null
  onPick: (projectId: string, workstreamId: string | null, title: string) => void
  onCancel: () => void
  action: string
  withWs?: boolean
  title?: string
  /** Lets Claude suggest the workstream for this email. */
  email?: { subject: string; from: string; snippet: string }
}) {
  usePlanner()
  const tree = projectTree()
  const [hint, setHint] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [pid, setPid] = useState(projectId ?? tree[0]?.project.id ?? '')
  const streams = pid ? workstreamsOf(pid) : []
  const [wsId, setWsId] = useState<string>(workstreamId && streams.some((w) => w.id === workstreamId) ? workstreamId : streams[0]?.id ?? '')
  const [text, setText] = useState(title ?? '')
  const ok = !!pid && (title === undefined || !!text.trim())
  const go = () => ok && onPick(pid, withWs ? wsId || null : null, text.trim())
  return (
    <div className="tri__where">
      {title !== undefined && (
        <input className="tri__title-in" value={text} onChange={(e) => setText(e.target.value)} aria-label="Task title" onKeyDown={(e) => e.key === 'Enter' && go()} autoFocus />
      )}
      <div className="row wrap">
        <select
          value={pid}
          aria-label="Project"
          onChange={(e) => {
            setPid(e.target.value)
            setWsId(workstreamsOf(e.target.value)[0]?.id ?? '')
          }}
        >
          {tree.map(({ project, depth }) => (
            <option key={project.id} value={project.id}>
              {'  '.repeat(depth)}
              {project.icon ? `${project.icon} ` : ''}
              {project.name}
            </option>
          ))}
        </select>
        {withWs && (
          <select value={wsId} aria-label="Workstream" onChange={(e) => setWsId(e.target.value)}>
            {streams.map((w) => (
              <option key={w.id} value={w.id}>
                {wsTitle(w)}
              </option>
            ))}
            <option value="">General</option>
          </select>
        )}
        <button className="btn btn--sm btn--primary" disabled={!ok} onClick={go}>
          {action}
        </button>
        {email && withWs && hasClaudeKey() && (
          <button
            className="btn btn--sm"
            disabled={asking}
            title="Ask Claude which workstream this email belongs to (sends its sender, subject and snippet, and your project and workstream names)"
            onClick={async () => {
              setAsking(true)
              setHint(null)
              try {
                const r = await suggestWorkstream(email)
                if (r) {
                  setPid(r.projectId)
                  setWsId(r.workstreamId)
                  setHint(`✨ ${r.reason}`)
                } else setHint('✨ No workstream looks like a fit.')
              } catch (e) {
                setHint(errorText(e))
              } finally {
                setAsking(false)
              }
            }}
          >
            {asking ? '✨ Thinking…' : '✨ Suggest'}
          </button>
        )}
        <button className="btn btn--sm btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {hint && <div className="small dim tri__hint">{hint}</div>}
    </div>
  )
}

function SnoozeMenu({ onPick }: { onPick: (c: 'later' | 'tomorrow' | 'week') => void }) {
  return (
    <div className="tri__snooze" role="group" aria-label="Snooze until">
      <button className="btn btn--sm" onClick={() => onPick('later')}>3 hours</button>
      <button className="btn btn--sm" onClick={() => onPick('tomorrow')}>Tomorrow</button>
      <button className="btn btn--sm" onClick={() => onPick('week')}>Next week</button>
    </div>
  )
}

/** One item with its four choices. */
function TriageRow({ it }: { it: TriageItem }) {
  const p = usePlanner()
  const nav = useNav()
  const [mode, setMode] = useState<null | 'task' | 'tag' | 'snooze'>(null)
  const project = it.projectId ? p.get('projects', it.projectId) : undefined
  const ws = it.kind === 'email' && it.workstreamId ? p.get('workstreams', it.workstreamId) : undefined

  const dismiss = () => {
    if (it.kind === 'digest') markRead([it.feed])
    else if (it.kind === 'notice') dismissReminder(it.reminder)
    else if (it.kind === 'followup') store.patch('tasks', it.task.id, { followUpDate: null }, `Followed up: ${it.task.title}`)
    else dismissKey(it.key)
    nav.toast(`Dismissed “${titleOf(it)}”`)
  }
  const snooze = (c: 'later' | 'tomorrow' | 'week') => {
    const until = snoozeUntil(c)
    if (it.kind === 'notice') snoozeReminder(it.reminder, Math.round((until.getTime() - Date.now()) / 60_000))
    else if (it.kind === 'followup') followUpLater(it.task, c === 'week' ? 7 : 1)
    else snoozeKey(it.key, until)
    setMode(null)
  }

  const makeTask = (pid: string, wsId: string | null, title: string) => {
    const id = store.transact(`Task from triage: ${title}`, () => {
      const w = wsId ? store.get('workstreams', wsId)! : ensureWorkstream(pid)
      if (it.kind === 'email') {
        const t = it.thread
        const contact = t.fromEmail ? ensureContact(t.from || t.fromEmail, t.fromEmail) : null
        const task = createTask({ title, projectId: w.projectId, workstreamId: w.id, contactIds: contact ? [contact.id] : [], notes: t.snippet })
        linkThread(task, t)
        return task.id
      }
      if (it.kind === 'digest') {
        const f = it.feed
        const task = createTask({ title, projectId: w.projectId, workstreamId: w.id, notes: f.summary })
        store.put('links', { id: newId(), updatedAt: new Date().toISOString(), taskId: task.id, projectId: task.projectId, kind: 'url', source: 'web', externalId: f.url, title: f.title, url: f.url, meta: {}, pinned: false })
        markRead([f])
        return task.id
      }
      const r = (it as Extract<TriageItem, { kind: 'notice' }>).reminder
      const task = createTask({ title, projectId: w.projectId, workstreamId: w.id, notes: r.note })
      dismissReminder(r)
      return task.id
    })
    setMode(null)
    nav.openTask(id)
  }

  const tag = (pid: string) => {
    if (it.kind === 'email') tagEmail(pid, it.thread)
    else if (it.kind === 'digest') {
      // Keep it as a bookmark on the project.
      const f = it.feed
      const max = store.list('bookmarks').filter((b) => b.projectId === pid).reduce((m, b) => Math.max(m, b.sortOrder), 0)
      store.transact(`Kept “${f.title}”`, () => {
        store.put('bookmarks', { id: newId(), updatedAt: new Date().toISOString(), projectId: pid, workstreamId: null, title: f.title, url: f.url, notes: f.summary, prompt: null, allowSearch: false, lastRunAt: null, pinned: false, sortOrder: max + 1 })
        markRead([f])
        logActivity(pid, null, `Kept digest item “${f.title}”`)
      })
    } else if (it.kind === 'notice') store.patch('reminders', it.reminder.id, { projectId: pid }, 'Tagged notification')
    const to = p.get('projects', pid)
    setMode(null)
    nav.toast(`Tagged to ${to?.name ?? 'project'}`)
  }

  let sub: React.ReactNode = null
  let open: (() => void) | null = null
  if (it.kind === 'email') {
    sub = (
      <>
        {it.thread.from || it.thread.fromEmail} · {agoText(it.thread.date)}
        <InboxBadge account={it.thread.account} />
        <span className={`tri__why tri__why--${it.why}`} title={WHY_TITLE[it.why]}>
          {WHY_LABEL[it.why]}
        </span>
        {it.thread.snippet && <span className="tri__snip"> — {it.thread.snippet}</span>}
      </>
    )
    open = () => window.open(it.thread.url, '_blank', 'noopener')
  } else if (it.kind === 'digest') {
    sub = (
      <>
        {it.feed.sourceTitle || host(it.feed.url)}
        {it.feed.published ? ` · ${it.feed.published}` : ''}
        {it.feed.summary && <span className="tri__snip"> — {it.feed.summary}</span>}
      </>
    )
    open = () => {
      window.open(it.feed.url, '_blank', 'noopener')
      markRead([it.feed])
    }
  } else if (it.kind === 'notice') {
    sub = <>{it.reminder.note || 'Notification'} · {agoText(it.reminder.snoozedUntil ?? it.reminder.at)}</>
  } else {
    const t = it.task
    const people = t.contactIds.map((c) => p.get('contacts', c)?.name).filter(Boolean)
    sub = (
      <>
        Follow up {t.followUpDate === new Date().toISOString().slice(0, 10) ? 'today' : `since ${t.followUpDate}`}
        {t.status === 'waiting' ? ' · waiting' : ''}
        {people.length ? ` · ${people.join(', ')}` : ''}
      </>
    )
    open = () => nav.openTask(t.id)
  }
  const emails = it.kind === 'followup' ? it.task.contactIds.flatMap((c) => p.get('contacts', c)?.emails ?? []).slice(0, 3) : []

  return (
    <li className={`tri__item tri__item--${it.kind}`}>
      <span className="tri__icon" aria-hidden>
        {KIND_ICON[it.kind]}
      </span>
      <div className="tri__main">
        <div className="tri__head">
          {open ? (
            <button className="tri__title linkbtn" onClick={open}>
              {titleOf(it)}
            </button>
          ) : (
            <span className="tri__title">{titleOf(it)}</span>
          )}
          {project && (
            <span className="chip chip--project">
              <ProjectDot project={project} size={8} /> {project.name}
              {ws && ws.name !== 'General' ? ` / ${wsTitle(ws)}` : ''}
            </span>
          )}
        </div>
        <div className="tri__sub small dim">{sub}</div>
        <div className="tri__acts">
          {it.kind === 'followup' ? (
            <>
              <button className="btn btn--sm btn--primary" onClick={() => nav.openTask(it.task.id)}>
                ↗ Open task
              </button>
              {emails.length > 0 && (
                <a
                  className="btn btn--sm"
                  href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(emails.join(','))}&su=${encodeURIComponent(`Following up: ${it.task.title}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Opens a draft in Gmail. Nothing is sent until you press Send there."
                >
                  ✍️ Draft nudge
                </a>
              )}
            </>
          ) : (
            <button className={`btn btn--sm ${mode === 'task' ? 'is-on' : ''}`} onClick={() => setMode(mode === 'task' ? null : 'task')}>
              ＋ Task
            </button>
          )}
          {it.kind !== 'followup' && (
            <button className={`btn btn--sm ${mode === 'tag' ? 'is-on' : ''}`} onClick={() => setMode(mode === 'tag' ? null : 'tag')} title={it.kind === 'digest' ? 'Keep it as a bookmark on a project' : 'Tag it to a project'}>
              🏷 {it.kind === 'digest' ? 'Keep' : 'Tag'}
            </button>
          )}
          <button className={`btn btn--sm ${mode === 'snooze' ? 'is-on' : ''}`} onClick={() => setMode(mode === 'snooze' ? null : 'snooze')}>
            💤 Snooze
          </button>
          <button className="btn btn--sm btn--ghost" onClick={dismiss} title={it.kind === 'followup' ? 'Clear the follow-up date' : 'Dismiss'}>
            ✕ {it.kind === 'followup' ? 'Done' : 'Dismiss'}
          </button>
        </div>
        {mode === 'snooze' && <SnoozeMenu onPick={snooze} />}
        {mode === 'task' && (
          <WhereTo projectId={it.projectId} workstreamId={it.kind === 'email' ? it.workstreamId : null} title={titleOf(it)} email={it.kind === 'email' ? { subject: it.thread.subject, from: it.thread.from, snippet: it.thread.snippet } : undefined} action="Create task" onPick={makeTask} onCancel={() => setMode(null)} />
        )}
        {mode === 'tag' && <WhereTo projectId={it.projectId} withWs={false} action={it.kind === 'digest' ? 'Keep' : 'Tag'} onPick={(pid) => tag(pid)} onCancel={() => setMode(null)} />}
      </div>
    </li>
  )
}

const WHY_LABEL = { scan: '🔎 Project scan', people: '👥 Workstream people', important: '⭐ Important' } as const
const WHY_TITLE = {
  scan: 'Matched a project’s inbox scan',
  people: 'From someone on a workstream’s tasks',
  important: 'Not matched to a project, but Gmail marks it important or starred, or it’s from one of your contacts',
} as const

/** The list with kind filters; used on its own page and inside the weekly review. */
export function TriageList({ compact = false, noEmail = false }: { compact?: boolean; noEmail?: boolean }) {
  const t = useTriage()
  const loading = t.loading
  const mailProblem = noEmail ? null : t.mailProblem
  const items = noEmail ? t.items.filter((i) => i.kind !== 'email') : t.items
  const [kind, setKind] = useState<TriageKind | 'all'>('all')
  const [shown, setShown] = useState(compact ? 8 : 30)
  const [inbox, setInbox] = useState('all')
  const extraInboxes = useMailAccounts()
  const inboxOf = (i: TriageItem) => (i.kind === 'email' ? i.thread.account || PRIMARY : undefined)
  const mailGroups = groupByInbox(items.filter((i) => i.kind === 'email'), (i) => inboxOf(i))
  const split = extraInboxes.length > 0 && !noEmail
  const mailCount = (acct: string) => mailGroups.find((g) => g.account === acct)?.items.length ?? 0
  const count = (k: TriageKind) => items.filter((i) => i.kind === k).length
  const byKind = kind === 'all' ? items : items.filter((i) => i.kind === kind)
  const list = split && inbox !== 'all' ? byKind.filter((i) => inboxOf(i) === inbox) : byKind
  // With several inboxes, email is shown in one section per inbox, then everything else.
  const sections = !split
    ? [{ key: 'all', account: null as string | null, items: list }]
    : [
        ...groupByInbox(list.filter((i) => i.kind === 'email'), (i) => inboxOf(i)).map((g) => ({ key: g.account, account: g.account as string | null, items: g.items })),
        { key: 'other', account: null, items: list.filter((i) => i.kind !== 'email') },
      ].filter((g) => g.items.length)
  let budget = shown
  return (
    <div className="tri">
      <div className="tri__bar">
        <div className="pl-seg pl-seg--sm" role="tablist">
          <button className={`pl-seg__btn ${kind === 'all' ? 'is-on' : ''}`} onClick={() => setKind('all')}>
            All {items.length}
          </button>
          {(Object.keys(KIND_LABEL) as TriageKind[]).filter((k) => !noEmail || k !== 'email').map((k) => (
            <button key={k} className={`pl-seg__btn ${kind === k ? 'is-on' : ''}`} onClick={() => setKind(k)}>
              {KIND_ICON[k]} {KIND_LABEL[k]} {count(k)}
            </button>
          ))}
        </div>
        {!noEmail && (
          <button className="btn btn--sm btn--ghost" onClick={refreshTriageMail} title="Look at Gmail again">
            🔄 {loading ? 'Checking…' : 'Refresh'}
          </button>
        )}
      </div>
      {split && (kind === 'all' || kind === 'email') && (
        <div className="mtags" role="group" aria-label="Inbox">
          <span className="small dim">Inbox:</span>
          <button className={`mtag ${inbox === 'all' ? 'is-on' : ''}`} onClick={() => setInbox('all')}>
            All
          </button>
          {allInboxes().map((acct) => (
            <button
              key={acct}
              className={`mtag ${inbox === acct ? 'is-on' : ''}`}
              style={inbox === acct ? { borderColor: accountColor(acct), color: accountColor(acct) } : undefined}
              onClick={() => setInbox(inbox === acct ? 'all' : acct)}
              title={mailCount(acct) ? undefined : 'Scanned: nothing relevant in the last 14 days'}
            >
              <ProviderLogo account={acct} /> {accountLabel(acct)} {mailCount(acct)}
            </button>
          ))}
        </div>
      )}
      {mailProblem === 'auth' && (kind === 'all' || kind === 'email') && (
        <p className="settings__hint">Gmail isn’t connected, so email isn’t in the queue. Connect Google in Settings (or use “Keep me signed in”) and press Refresh.</p>
      )}
      {mailProblem === 'error' && (kind === 'all' || kind === 'email') && <p className="settings__hint">Gmail couldn’t be reached just now. Press Refresh to try again.</p>}
      {list.length === 0 ? (
        <Empty icon="📥" title="Inbox zero">
          {noEmail ? 'Nothing waiting: no unread digest updates, notifications or follow-ups.' : loading ? 'Still checking Gmail…' : 'Nothing waiting. New email from your project scans, digest updates, notifications and follow-ups land here.'}
        </Empty>
      ) : (
        sections.map((sec) => {
          if (budget <= 0) return null
          const part = sec.items.slice(0, budget)
          budget -= part.length
          return (
            <div key={sec.key} className="inboxsec">
              {split && (sec.account ? <InboxHead account={sec.account} count={sec.items.length} /> : <div className="inboxhead" style={{ ['--ic' as string]: '#64748b' }}><b>Updates, notifications & follow-ups</b><span className="small dim">· {sec.items.length}</span></div>)}
              <ul className="tri__list">
                {part.map((it) => (
                  <TriageRow key={it.key} it={it} />
                ))}
              </ul>
            </div>
          )
        })
      )}
      {list.length > shown && (
        <button className="btn btn--sm tri__more" onClick={() => setShown(shown + 30)}>
          Show {Math.min(30, list.length - shown)} more of {list.length - shown}
        </button>
      )}
    </div>
  )
}

/** The Triage page. */
export function TriageView() {
  const nav = useNav()
  return (
    <div className="view">
      <div className="view__head">
        <h2>📥 <span className="htext">Triage</span></h2>
        <button className="btn btn--sm" onClick={() => nav.go({ name: 'home' })}>
          ← Dashboard
        </button>
      </div>
      <p className="settings__hint">
        Everything new in one list: email from every connected inbox (last 14 days, not yet tagged): what matches a project’s scan or comes from the people on your workstreams, plus what Gmail marks important or starred or is from one of your contacts, most relevant first, unread digest updates,
        notifications that are up and follow-ups that are due. Make a task, tag it to a project, snooze it or dismiss it.
      </p>
      <TriageList />
    </div>
  )
}

