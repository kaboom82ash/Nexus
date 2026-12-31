import { InboxTriage } from '../components/InboxTriage'
import { TriageList } from './Triage'
import { useTriage } from '../triage'
import { useMailCounts } from '../mailCounts'
import { DraftsTab, ScheduledTab, scheduledCount } from '../components/MailDrafts'
import { ByInbox, InboxBadge } from '../components/Inboxes'
import { MailPreview } from '../components/MailPreview'
import { ArchiveButton, FromButton, MailToolbar, ReplyButton, RowReply, SelectBox, useMailTools } from '../components/MailTools'
import { TagFilter, type TagPicks } from '../components/TagFilter'
import { PRIMARY, accountLabel, allInboxes, useMailAccounts } from '../mailAccounts'
import { useEffect, useState } from 'react'
import { newId, store, usePlanner } from '../store'
import { projectTree, workstreamsOf } from '../actions'
import { Empty, ProjectDot, Segmented, errorText, useAsync, useNav } from '../ui'
import { ProjectFilterChips, useProjectFilter } from '../components/ProjectFilter'
import { ProjectMailSearch, ReadButton, TaskFromEmail, buildMailQuery, useMarkRead, scansOf, wsScans } from '../components/ProjectMailSearch'
import { isTagged, tagEmail } from '../components/ProjectEmails'
import { GoogleAuthNeeded, getThread, googleMock, listGmailLabels, listLabelsByInbox, searchThreadsPage, tagsQuery, type GmailLabel, type ThreadSummary } from '../google'
import type { Contact, LinkedItem, Project } from '../types'

/**
 * Email, in two tabs:
 *  - Triage: a tab per inbox with what is new (see InboxTriage), then digest
 *    updates, notifications and follow-ups.
 *  - Tracked by project, two ways:
 *  - Chains: every email thread tagged to a project or linked to a task, one
 *    card per thread, grouped by project and workstream, with how long it has
 *    been quiet. Refresh reads the latest state from Gmail; Close moves a chain
 *    out of the way.
 *  - Filters: saved searches (each project's inbox scan, plus your own) with
 *    results ten at a time.
 * Only links and a few header details are stored; the mail stays in Gmail.
 */

type Tab = 'triage' | 'drafts' | 'scheduled' | 'tracked'
type Sub = 'chains' | 'filters'
const TAB_KEY = 'nexus.planner.emailTab'
const SUB_KEY = 'nexus.planner.emailSub'
export const MAIL_FILTERS_KEY = 'nexus.planner.mailFilters.v1'

interface SavedFilter {
  id: string
  name: string
  query: string
}

function readFilters(): SavedFilter[] {
  try {
    const v = JSON.parse(localStorage.getItem(MAIL_FILTERS_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
function writeFilters(f: SavedFilter[]) {
  localStorage.setItem(MAIL_FILTERS_KEY, JSON.stringify(f))
}

/* ---------- Quick add contact ---------- */

export function QuickContactForm({ name = '', email = '', onDone }: { name?: string; email?: string; onDone: (c: Contact | null) => void }) {
  const [n, setN] = useState(name)
  const [e, setE] = useState(email)
  const [company, setCompany] = useState('')
  const [role, setRole] = useState('')
  const existing = store.list('contacts').find((c) => (e && c.emails.some((x) => x.toLowerCase() === e.toLowerCase())) || (n && c.name.toLowerCase() === n.trim().toLowerCase()))
  const save = () => {
    if (!n.trim()) return
    let c: Contact
    if (existing) {
      c = store.patch(
        'contacts',
        existing.id,
        {
          emails: e && !existing.emails.some((x) => x.toLowerCase() === e.toLowerCase()) ? [...existing.emails, e] : existing.emails,
          company: company || existing.company,
          role: role || existing.role,
        },
        `Updated contact ${existing.name}`,
      )!
    } else {
      c = store.put('contacts', { id: newId(), updatedAt: new Date().toISOString(), name: n.trim(), emails: e ? [e.trim()] : [], phone: '', company, role, notes: '' }, `Added contact ${n.trim()}`)
    }
    onDone(c)
  }
  return (
    <div className="qcontact" onKeyDown={(ev) => ev.key === 'Enter' && save()}>
      <input autoFocus placeholder="Name" value={n} onChange={(ev) => setN(ev.target.value)} aria-label="Name" />
      <input placeholder="Email" type="email" value={e} onChange={(ev) => setE(ev.target.value)} aria-label="Email" />
      <input placeholder="Company" value={company} onChange={(ev) => setCompany(ev.target.value)} aria-label="Company" />
      <input placeholder="Role" value={role} onChange={(ev) => setRole(ev.target.value)} aria-label="Role" />
      <button className="btn btn--sm btn--primary" disabled={!n.trim()} onClick={save}>
        {existing ? 'Update contact' : 'Add contact'}
      </button>
      <button className="btn btn--sm btn--ghost" onClick={() => onDone(null)}>
        Cancel
      </button>
      {existing && <span className="small dim">Already a contact: {existing.name}</span>}
    </div>
  )
}

function ContactButton({ name, email }: { name: string; email: string }) {
  const p = usePlanner()
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const known = !!email && p.list('contacts').some((c) => c.emails.some((x) => x.toLowerCase() === email.toLowerCase()))
  if (open)
    return (
      <QuickContactForm
        name={name}
        email={email}
        onDone={(c) => {
          setOpen(false)
          if (c) nav.toast(`Saved ${c.name} to Contacts`)
        }}
      />
    )
  return (
    <button className={`btn btn--sm ${known ? 'btn--ghost' : ''}`} onClick={() => setOpen(true)} title={known ? 'Already in Contacts; click to update' : 'Add the sender to Contacts'}>
      👤{known ? '✓' : '+'}
    </button>
  )
}

/** Prints only the page area (choose “Save as PDF” in the print dialog). */
export function printPage() {
  document.body.classList.add('print-main')
  const done = () => {
    document.body.classList.remove('print-main')
    window.removeEventListener('afterprint', done)
  }
  window.addEventListener('afterprint', done)
  window.print()
  setTimeout(done, 1500)
}

/* ---------- Chains ---------- */

interface Chain {
  key: string
  projectId: string
  threadId: string
  /** The extra inbox the thread lives in (absent = main). */
  account?: string
  subject: string
  url: string
  from: string
  fromEmail: string
  date: string
  snippet: string
  count: number | null
  closed: boolean
  links: LinkedItem[]
  taskIds: string[]
  workstreamId: string | null
}

const metaOf = (l: LinkedItem) => (l.meta ?? {}) as { from?: string; fromEmail?: string; date?: string; snippet?: string; messageCount?: number; closed?: boolean; account?: string }

function chainsOf(links: LinkedItem[]): Chain[] {
  const by = new Map<string, Chain>()
  for (const l of links) {
    if (l.kind !== 'email' || !l.projectId) continue
    const key = `${l.projectId}:${l.externalId || l.id}`
    const m = metaOf(l)
    const task = l.taskId ? store.get('tasks', l.taskId) : undefined
    let c = by.get(key)
    if (!c) {
      c = { key, projectId: l.projectId, threadId: l.externalId, account: m.account || undefined, subject: l.title || '(no subject)', url: l.url, from: m.from ?? '', fromEmail: m.fromEmail ?? '', date: String(m.date ?? l.updatedAt), snippet: m.snippet ?? '', count: m.messageCount ?? null, closed: !!m.closed, links: [], taskIds: [], workstreamId: null }
      by.set(key, c)
    }
    c.links.push(l)
    if (String(m.date ?? '') > c.date) {
      c.date = String(m.date)
      c.from = m.from ?? c.from
      c.fromEmail = m.fromEmail ?? c.fromEmail
      c.snippet = m.snippet ?? c.snippet
    }
    if (m.messageCount) c.count = Math.max(c.count ?? 0, m.messageCount)
    if (m.closed) c.closed = true
    if (task) {
      c.taskIds.push(task.id)
      c.workstreamId ??= task.workstreamId
    }
  }
  return [...by.values()].sort((a, b) => b.date.localeCompare(a.date))
}

function quietDays(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000))
}

function ChainCard({ c }: { c: Chain }) {
  const p = usePlanner()
  const nav = useNav()
  const days = quietDays(c.date)
  const setClosed = (closed: boolean) =>
    store.transact(closed ? `Closed “${c.subject}”` : `Reopened “${c.subject}”`, () => {
      for (const l of c.links) store.patch('links', l.id, { meta: { ...l.meta, closed } })
    })
  return (
    <div className={`chain ${c.closed ? 'is-closed' : ''}`}>
      <div className="chain__main">
        <a className="chain__subject" href={c.url} target="_blank" rel="noreferrer">
          🧵 {c.subject}
          <InboxBadge account={c.account} />
        </a>
        <div className="small dim">
          {c.from}
          {c.date ? ` · ${new Date(c.date).toLocaleDateString()}` : ''}
          {c.count ? ` · ${c.count} message${c.count === 1 ? '' : 's'}` : ''}
        </div>
        {c.snippet && <div className="chain__snippet small">{c.snippet}</div>}
        {c.taskIds.length > 0 && (
          <div className="row wrap">
            {c.taskIds.map((id) => {
              const t = p.get('tasks', id)
              return t ? (
                <button key={id} className="chip-btn small" onClick={() => nav.openTask(id)}>
                  {t.status === 'done' ? '✓' : '☐'} {t.title}
                </button>
              ) : null
            })}
          </div>
        )}
      </div>
      <div className="chain__side">
        {!c.closed && <span className={`chain__age ${days > 14 ? 'is-old' : days > 5 ? 'is-mid' : ''}`} title="Days since the last message">{days === 0 ? 'today' : `${days}d quiet`}</span>}
        <div className="row noprint">
          {c.fromEmail && <ContactButton name={c.from} email={c.fromEmail} />}
          <button className="btn btn--sm btn--ghost" onClick={() => setClosed(!c.closed)} title={c.closed ? 'Track this chain again' : 'Done with this chain; hide it'}>
            {c.closed ? '↺ Reopen' : '✓ Close'}
          </button>
        </div>
      </div>
    </div>
  )
}

function ChainsTab({ filter, term, showClosed }: { filter: string; term: string; showClosed: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const all = chainsOf(p.list('links'))
  const shown = all
    .filter((c) => (showClosed ? true : !c.closed))
    .filter((c) => !filter || c.projectId === filter)
    .filter((c) => !term || `${c.subject} ${c.from} ${c.fromEmail} ${c.snippet}`.toLowerCase().includes(term))
  const projects = projectTree().map((x) => x.project).filter((pr) => shown.some((c) => c.projectId === pr.id))

  const refresh = async () => {
    setBusy(true)
    setMsg(null)
    const open = shown.filter((c) => !c.closed && c.threadId).slice(0, 40)
    let ok = 0
    try {
      for (const c of open) {
        const t = await getThread(c.threadId, true, c.account)
        store.transact('Refreshed email chain', () => {
          for (const l of c.links)
            store.patch('links', l.id, { title: t.subject || l.title, meta: { ...l.meta, from: t.from, fromEmail: t.fromEmail, date: t.date, snippet: t.snippet, messageCount: t.messageCount ?? null } })
        })
        ok++
      }
      setMsg(`Updated ${ok} chain${ok === 1 ? '' : 's'} from Gmail.`)
    } catch (e) {
      setMsg(e instanceof GoogleAuthNeeded ? 'Connect Gmail (Settings) to refresh chains.' : `Updated ${ok}; then: ${errorText(e)}`)
    } finally {
      setBusy(false)
    }
  }

  if (!all.length)
    return (
      <Empty icon="🧵" title="No email chains yet">
        Tag an email to a project (📌 in a project’s Email tile or the Filters tab) or link one to a task, and it is tracked here.
      </Empty>
    )
  return (
    <>
      <div className="row wrap noprint">
        <button className="btn btn--sm" disabled={busy} onClick={refresh} title="Read the latest message of each open chain from Gmail">
          {busy ? '⟳ Refreshing…' : '⟳ Refresh from Gmail'}
        </button>
        {msg && <span className="small dim">{msg}</span>}
      </div>
      {!shown.length && <p className="small dim">Nothing matches.</p>}
      {projects.map((pr) => {
        const mine = shown.filter((c) => c.projectId === pr.id)
        const streams = workstreamsOf(pr.id)
        const groupsOf = (list: Chain[]) =>
          [
            { key: 'project', label: '📌 Tagged to the project', items: list.filter((c) => !c.workstreamId) },
            ...streams.map((w) => ({ key: w.id, label: `${w.icon ?? '🧭'} ${w.name}`, items: list.filter((c) => c.workstreamId === w.id), ws: w.id })),
          ].filter((g) => g.items.length)
        return (
          <section key={pr.id} className="hub__project" style={{ ['--pc' as string]: pr.color }}>
            <header className="hub__phead">
              <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                <ProjectDot project={pr} /> <b>{pr.name}</b>
              </button>
              <span className="dim small">
                {mine.length} chain{mine.length === 1 ? '' : 's'}
                {mine.some((c) => !c.closed && quietDays(c.date) > 14) ? ` · ${mine.filter((c) => !c.closed && quietDays(c.date) > 14).length} quiet over 2 weeks` : ''}
              </span>
            </header>
            <ByInbox items={mine} inboxOf={(c) => c.account} render={(part) => groupsOf(part).map((g) => (
              <div key={g.key} className="hub__group">
                <div className="hub__ghead">
                  {g.label} <span className="dim small">{g.items.length}</span>
                </div>
                {g.items.map((c) => (
                  <ChainCard key={c.key} c={c} />
                ))}
              </div>
            ))} />
          </section>
        )
      })}
    </>
  )
}

/* ---------- Filters ---------- */

function FilterResults({ query }: { query: string }) {
  const p = usePlanner()
  const [interactive, setInteractive] = useState(false)
  const [tokens, setTokens] = useState<(string | undefined)[]>([undefined])
  const [page, setPage] = useState(0)
  const [taskFor, setTaskFor] = useState<{ t: ThreadSummary; pid: string } | null>(null)
  const [previewFor, setPreviewFor] = useState<string | null>(null)
  const accounts = useMailAccounts()
  const [inbox, setInbox] = useState('all')
  const inboxes = inbox === 'all' ? allInboxes() : [inbox]
  const tools = useMailTools(query)
  const q = tools.query
  useEffect(() => {
    setTokens([undefined])
    setPage(0)
  }, [q, inbox])
  const [picks, setPicks] = useState<TagPicks>({})
  const { isUnread, markRead, readErr } = useMarkRead()
  const labelsRes = useAsync(() => listLabelsByInbox(interactive, inboxes), [interactive, inboxes.join(',')])
  const byInbox = labelsRes.data ?? {}
  const extraFor: Record<string, string> = Object.fromEntries(inboxes.map((a) => [a, tagsQuery(byInbox[a] ?? [], picks[a] ?? [])]).filter(([, q]) => q))
  const extraKey = JSON.stringify(extraFor)
  useEffect(() => {
    setTokens([undefined])
    setPage(0)
  }, [extraKey])
  const res = useAsync(() => searchThreadsPage(q, 10, tokens[page], interactive, inboxes, extraFor), [q, page, tokens[page], interactive, inboxes.join(','), extraKey])
  const threads = tools.visible(res.data?.threads ?? [])
  const next = res.data?.next ?? null
  const projects = projectTree((x) => x.status === 'active').map((x) => x.project)
  return (
    <div>
      {googleMock() && <p className="settings__hint">Sample emails until a Google Client ID is set.</p>}
      {accounts.length > 0 && (
        <div className="row small">
          <label>
            Inbox{' '}
            <select value={inbox} onChange={(e) => setInbox(e.target.value)} aria-label="Inbox">
              <option value="all">All inboxes</option>
              <option value={PRIMARY}>{accountLabel(PRIMARY)} · Gmail</option>
              {accounts.map((a) => (
                <option key={a.email} value={a.email}>
                  {a.label} ({a.email}) · {a.provider === 'outlook' ? 'Outlook' : 'Gmail'}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {Object.keys(byInbox).length > 0 && <TagFilter inboxes={inboxes} labelsByInbox={byInbox} value={picks} onChange={setPicks} />}
      {readErr && <p className="widget__error small">{readErr}</p>}
      <MailToolbar tools={tools} threads={threads} />
      {res.data?.failed?.map((f) => (
        <p key={f.account} className="widget__error small">
          {accountLabel(f.account)}: {f.message}
        </p>
      ))}
      {res.error instanceof GoogleAuthNeeded ? (
        <p className="settings__hint">
          Gmail is not connected.{' '}
          <button className="btn btn--sm btn--primary" onClick={() => setInteractive(true)}>
            Connect Gmail
          </button>
        </p>
      ) : (
        !!res.error && <p className="widget__error">{errorText(res.error)}</p>
      )}
      {res.loading && <p className="small dim">Searching…</p>}
      <ByInbox items={threads} inboxOf={(t) => t.account} render={(part) => part.map((t) => {
        const tagged = projects.filter((pr) => isTagged(pr.id, t.id))
        return (
          <div key={t.id} className={`mailrow mailrow--compact pmailsearch__row ${isUnread(t) ? 'is-unread' : ''}`}>
            <div className="pmailsearch__line">
              <SelectBox t={t} tools={tools} />
              <a className="mailrow__main" href={t.url} target="_blank" rel="noreferrer">
                <div className="mailrow__subject">
                  {isUnread(t) && <span className="munread" aria-label="Unread" />}
                  {t.subject}
                  <InboxBadge account={t.account} />
                </div>
                <div className="mailrow__meta">
                  {t.from} · {new Date(t.date).toLocaleDateString()}
                  {t.attachments.length > 0 && ` · 📎 ${t.attachments.length}`}
                  {(t.labelIds ?? [])
                    .map((lid) => (byInbox[t.account || PRIMARY] ?? []).find((l) => l.id === lid))
                    .filter((l): l is GmailLabel => !!l && l.type === 'user')
                    .map((l) => (
                      <span key={l.id} className="mtag mtag--sm">
                        🏷 {l.name}
                      </span>
                    ))}
                  {tagged.map((pr) => (
                    <span key={pr.id} className="mtag mtag--sm">
                      📌 {pr.name}
                    </span>
                  ))}
                </div>
                {t.snippet && <div className="mailrow__snippet">{t.snippet}</div>}
              </a>
            </div>
            <div className="pmailsearch__acts noprint">
              <button className={`btn btn--sm ${previewFor === t.id ? 'btn--primary' : ''}`} onClick={() => setPreviewFor(previewFor === t.id ? null : t.id)} aria-expanded={previewFor === t.id} title="Read the message here">
                👁 {previewFor === t.id ? 'Hide' : 'Preview'}
              </button>
                {isUnread(t) && <ReadButton t={t} onRead={markRead} />}
                <ReplyButton t={t} tools={tools} />
                <FromButton t={t} tools={tools} />
                <ArchiveButton t={t} tools={tools} />
                <select
                  className="efilter__tag"
                  value=""
                  aria-label="Tag to a project"
                  title="Tag to a project: the chain is then tracked on the Chains tab"
                  onChange={(e) => e.target.value && tagEmail(e.target.value, t)}
                >
                  <option value="">📌 Tag…</option>
                  {projects.map((pr) => (
                    <option key={pr.id} value={pr.id} disabled={isTagged(pr.id, t.id)}>
                      {pr.icon} {pr.name}
                    </option>
                  ))}
                </select>
                <select
                  className="efilter__tag"
                  value=""
                  aria-label="Make a task in a project"
                  onChange={(e) => e.target.value && setTaskFor({ t, pid: e.target.value })}
                >
                  <option value="">+ Task…</option>
                  {projects.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.icon} {pr.name}
                    </option>
                  ))}
                </select>
                {t.fromEmail && <ContactButton name={t.from} email={t.fromEmail} />}
            </div>
            {previewFor === t.id && <MailPreview t={t} />}
            <RowReply t={t} tools={tools} />
            {taskFor?.t.id === t.id && p.get('projects', taskFor.pid) && (
              <TaskFromEmail project={p.get('projects', taskFor.pid) as Project} projectIds={[taskFor.pid]} t={t} onDone={() => setTaskFor(null)} />
            )}
          </div>
        )
      })} />
      {res.data && !threads.length && <p className="settings__hint">No matching emails.</p>}
      {(page > 0 || next) && (
        <div className="mpager noprint">
          <button className="btn btn--sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
            ‹ Prev
          </button>
          <span className="small">Page {page + 1}</span>
          <button
            className="btn btn--sm"
            disabled={!next}
            onClick={() => {
              setTokens((tk) => {
                const c = tk.slice(0, page + 1)
                c[page + 1] = next ?? undefined
                return c
              })
              setPage(page + 1)
            }}
          >
            Next ›
          </button>
        </div>
      )}
    </div>
  )
}

function FiltersTab() {
  const p = usePlanner()
  const [mine, setMine] = useState<SavedFilter[]>(readFilters)
  const scans = projectTree((x) => x.status === 'active').map((x) => x.project).filter((pr) => scansOf(pr).length)
  const activeIds = new Set(scans.map((pr) => pr.id))
  const wsScanList = p.list('workstreams').filter((w) => activeIds.has(w.projectId) || p.get('projects', w.projectId)?.status === 'active').flatMap((w) => wsScans(w).map((sc) => ({ w, sc })))
  const [sel, setSel] = useState<string>(() => localStorage.getItem('nexus.planner.emailFilterSel') ?? '')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const labels = useAsync(() => listGmailLabels(false, allInboxes()), []).data ?? []
  const pick = (id: string) => {
    setSel(id)
    localStorage.setItem('nexus.planner.emailFilterSel', id)
  }
  const save = (list: SavedFilter[]) => {
    writeFilters(list)
    setMine(list)
  }
  const options = [...scans.flatMap((pr) => scansOf(pr).map((sc, _i, all) => ({ id: `p:${pr.id}:${sc.id}`, label: `${pr.icon} ${pr.name}${all.length > 1 ? ` · ${sc.name}` : ''}`, hint: buildMailQuery(sc.criteria, labels) }))), ...wsScanList.map(({ w, sc }) => ({ id: `w:${w.id}:${sc.id}`, label: `${w.icon ?? '🧭'} ${w.name}${wsScans(w).length > 1 ? ` · ${sc.name}` : ''} · ${p.get('projects', w.projectId)?.name ?? ''}`, hint: buildMailQuery(sc.criteria, labels) })), ...mine.map((f) => ({ id: `f:${f.id}`, label: `🔎 ${f.name}`, hint: f.query }))]
  const current = options.find((o) => o.id === sel) ?? options[0]
  const [, curProjectId, curProjectScan] = current?.id.startsWith('p:') ? current.id.split(':') : []
  const curProject = curProjectId ? p.get('projects', curProjectId) : undefined
  const [, curWsId, curScanId] = current?.id.startsWith('w:') ? current.id.split(':') : []
  const curWs = curWsId ? p.get('workstreams', curWsId) : undefined
  const curWsProject = curWs ? p.get('projects', curWs.projectId) : undefined
  const curFilter = current?.id.startsWith('f:') ? mine.find((f) => `f:${f.id}` === current.id) : undefined
  return (
    <>
      <div className="efilters noprint" role="group" aria-label="Saved filters">
        {options.map((o) => (
          <button key={o.id} className={`rfilter__chip ${current?.id === o.id ? 'is-on' : ''}`} aria-pressed={current?.id === o.id} onClick={() => pick(o.id)} title={o.hint}>
            {o.label}
          </button>
        ))}
        <button className="btn btn--sm" onClick={() => setAdding(!adding)} aria-expanded={adding}>
          ＋ New filter
        </button>
      </div>
      {adding && (
        <div className="efilter__new noprint">
          <input placeholder="Filter name, e.g. Invoices" value={name} onChange={(e) => setName(e.target.value)} aria-label="Filter name" />
          <input className="grow" placeholder='Gmail search, e.g. from:acme.com has:attachment newer_than:30d' value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Gmail search" />
          <button
            className="btn btn--sm btn--primary"
            disabled={!name.trim() || !query.trim()}
            onClick={() => {
              const f = { id: newId(), name: name.trim(), query: query.trim() }
              save([...mine, f])
              pick(`f:${f.id}`)
              setAdding(false)
              setName('')
              setQuery('')
            }}
          >
            Save filter
          </button>
          <span className="small dim">Uses Gmail search words: from:, to:, subject:, label:, has:attachment, newer_than:7d, is:unread…</span>
        </div>
      )}
      {!options.length && !adding && (
        <Empty icon="🔎" title="No saved filters yet">
          Set up an inbox scan on a project’s or workstream’s Email tile, or add your own filter with ＋ New filter.
        </Empty>
      )}
      {curWs && curWsProject && <ProjectMailSearch key={current!.id} project={curWsProject} projectIds={[curWsProject.id]} ws={curWs} scanId={curScanId} fallbackQuery="" />}
      {curProject && (
        <ProjectMailSearch key={current!.id} scanId={curProjectScan} project={curProject} projectIds={[curProject.id, ...p.list('projects').filter((x) => x.parentId === curProject.id).map((x) => x.id)]} fallbackQuery="" />
      )}
      {curFilter && (
        <>
          <div className="row small dim noprint">
            <code>{curFilter.query}</code>
            <span className="grow" />
            <button
              className="linkbtn danger-text"
              onClick={() => {
                if (!confirm(`Delete the filter “${curFilter.name}”?`)) return
                save(mine.filter((f) => f.id !== curFilter.id))
                pick('')
              }}
            >
              Delete filter
            </button>
          </div>
          <FilterResults query={curFilter.query} />
        </>
      )}
    </>
  )
}

/* ---------- Page ---------- */

export function EmailView({ initialTab }: { initialTab?: Tab } = {}) {
  const nav = useNav()
  const p = usePlanner()
  const mailCounts = useMailCounts()
  const otherCount = useTriage().items.filter((i) => i.kind !== 'email').length
  const [tab, setTabState] = useState<Tab>(() => {
    if (initialTab) return initialTab
    const v = localStorage.getItem(TAB_KEY)
    return v === 'tracked' || v === 'chains' || v === 'filters' ? 'tracked' : v === 'drafts' || v === 'scheduled' ? v : 'triage'
  })
  const setTab = (t: Tab) => {
    setTabState(t)
    localStorage.setItem(TAB_KEY, t)
  }
  const [sub, setSubState] = useState<Sub>(() => (localStorage.getItem(SUB_KEY) === 'filters' || localStorage.getItem(TAB_KEY) === 'filters' ? 'filters' : 'chains'))
  const setSub = (v: Sub) => {
    setSubState(v)
    localStorage.setItem(SUB_KEY, v)
  }
  const [showOther, setShowOther] = useState(false)
  const [filter, setFilter] = useProjectFilter('inbox')
  const [q, setQ] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  const [contact, setContact] = useState(false)
  const chains = chainsOf(p.list('links'))
  const nScheduled = scheduledCount(p.list('scheduledMail'))
  const counts: Record<string, number> = {}
  for (const c of chains) if (!c.closed) counts[c.projectId] = (counts[c.projectId] ?? 0) + 1
  return (
    <div className="view hub email">
      <div className="view__head">
        <h2>📧 <span className="htext">Email</span></h2>
        <div className="row wrap noprint">
          {tab === 'tracked' && sub === 'chains' && <input className="hub__search" type="search" placeholder="Search subject or sender" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search email chains" />}
          <button className={`btn btn--sm ${contact ? 'btn--primary' : ''}`} onClick={() => setContact(!contact)} aria-expanded={contact}>
            👤 + Contact
          </button>
          <button className="btn btn--sm" onClick={printPage} title="Print this page, or choose “Save as PDF” as the printer">
            🖨 Print / PDF
          </button>
        </div>
      </div>
      {contact && (
        <div className="noprint">
          <QuickContactForm
            onDone={(c) => {
              setContact(false)
              if (c) nav.toast(`Saved ${c.name} to Contacts`)
            }}
          />
        </div>
      )}
      <div className="noprint">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'triage', label: `📥 Triage${mailCounts.total ? ` (${mailCounts.total} new)` : ''}` },
            { value: 'drafts', label: '📝 Drafts' },
            { value: 'scheduled', label: `⏰ Scheduled${nScheduled ? ` (${nScheduled})` : ''}` },
            { value: 'tracked', label: `🧵 Tracked by project (${chains.filter((c) => !c.closed).length})` },
          ]}
        />
      </div>
      {tab === 'drafts' ? (
        <DraftsTab />
      ) : tab === 'scheduled' ? (
        <ScheduledTab />
      ) : tab === 'triage' ? (
        <>
          <InboxTriage />
          <section className="email__other">
            <button className="hfold__bar email__otherbar" onClick={() => setShowOther(!showOther)} aria-expanded={showOther}>
              <span>{showOther ? '▾' : '▸'}</span> 📌 Digest updates, notifications and follow-ups <span className="dim">· {otherCount}</span>
            </button>
            {showOther && <TriageList noEmail />}
          </section>
        </>
      ) : (
        <>
          <div className="noprint email__sub">
            <div className="pl-seg pl-seg--sm" role="group" aria-label="Show">
              <button className={`pl-seg__btn ${sub === 'chains' ? 'is-on' : ''}`} onClick={() => setSub('chains')}>
                🧵 Chains by project
              </button>
              <button className={`pl-seg__btn ${sub === 'filters' ? 'is-on' : ''}`} onClick={() => setSub('filters')}>
                🔎 Saved scans
              </button>
            </div>
          </div>
          {sub === 'chains' ? (
        <>
          <div className="noprint">
            <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} />
            <label className="small row">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed chains
            </label>
          </div>
          <ChainsTab filter={filter} term={q.trim().toLowerCase()} showClosed={showClosed} />
        </>
      ) : (
            <FiltersTab />
          )}
        </>
      )}
    </div>
  )
}
