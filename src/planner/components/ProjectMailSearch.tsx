import { useEffect, useMemo, useState } from 'react'
import { newId, store, usePlanner } from '../store'
import { createTask, createWorkstream, ensureContact, workstreamsOf } from '../actions'
import { ByInbox, InboxBadge, InboxSummary } from './Inboxes'
import { accountLabel, inboxesFor } from '../mailAccounts'
import { GoogleAuthNeeded, googleMock, labelSearchTerm, listLabelsByInbox, markThreadRead, mergeLabels, searchThreadsPage, tagsQuery, type GmailLabel, type ThreadSummary } from '../google'
import { ArchiveButton, FromButton, MailToolbar, ReplyButton, RowReply, SelectBox, useMailTools } from './MailTools'
import { TagFilter, type TagPicks } from './TagFilter'
import { MailPreview } from './MailPreview'
import { PRIMARY, allowChanges, canChange } from '../mailAccounts'
import { errorText, useAsync, useNav } from '../ui'
import { linkThread } from './TaskPanel'
import { isTagged, tagEmail } from './ProjectEmails'
import type { MailCriteria, MailScan, Priority, Project, Workstream } from '../types'

/**
 * The project's inbox scan: saved criteria (senders, words, labels, filters)
 * turned into a Gmail search, tag (label) filters on top, ten results a page,
 * and "+ Task" into a workstream you choose. Only criteria and links are kept.
 */

const PAGE = 10
const EMPTY: MailCriteria = { from: [], words: '', labels: [], hasAttachment: false, newerThanDays: null, inboxOnly: false, extra: '' }

export function criteriaIsSet(c: MailCriteria | null | undefined): boolean {
  return !!c && (c.from.length > 0 || !!c.words.trim() || c.labels.length > 0 || c.hasAttachment || !!c.newerThanDays || c.inboxOnly || !!c.extra.trim())
}

/** The Gmail search a project's criteria stand for. */
export function buildMailQuery(c: MailCriteria, labels: GmailLabel[]): string {
  const parts: string[] = []
  const froms = c.from.map((f) => f.trim()).filter(Boolean)
  if (froms.length === 1) parts.push(`from:${froms[0]}`)
  else if (froms.length > 1) parts.push(`{${froms.map((f) => `from:${f}`).join(' ')}}`)
  if (c.words.trim()) parts.push(c.words.trim())
  const ls = c.labels.map((n) => labels.find((l) => l.name === n) ?? { id: n, name: n, type: 'user' as const })
  if (ls.length === 1) parts.push(labelSearchTerm(ls[0]))
  else if (ls.length > 1) parts.push(`{${ls.map(labelSearchTerm).join(' ')}}`)
  if (c.hasAttachment) parts.push('has:attachment')
  if (c.newerThanDays) parts.push(`newer_than:${c.newerThanDays}d`)
  if (c.inboxOnly) parts.push('in:inbox')
  if (c.extra.trim()) parts.push(c.extra.trim())
  return parts.join(' ')
}

/** A project's or workstream's scans: its named list, or its older single scan. */
export function scansOf(owner: Project | Workstream | undefined): MailScan[] {
  if (!owner) return []
  if (owner.mailScans?.length) return owner.mailScans
  return criteriaIsSet(owner.mailCriteria) ? [{ id: 'main', name: 'Scan', criteria: owner.mailCriteria! }] : []
}
export const wsScans = (ws: Workstream | undefined) => scansOf(ws)

/** One Gmail search that finds what any of the scans finds. */
export function scansQuery(scans: MailScan[], labels: GmailLabel[]): string {
  const qs = scans.map((x) => buildMailQuery(x.criteria, labels)).filter(Boolean)
  if (qs.length <= 1) return qs[0] ?? ''
  return `{${qs.map((q) => `(${q})`).join(' ')}}`
}

function saveScans(project: Project, ws: Workstream | undefined, list: MailScan[], label: string) {
  if (ws) store.patch('workstreams', ws.id, { mailScans: list.length ? list : null, mailCriteria: null }, label)
  // A project keeps only its remembered workstream for new tasks in mailCriteria.
  else store.patch('projects', project.id, { mailScans: list.length ? list : null, mailCriteria: { ...EMPTY, defaultWorkstreamId: project.mailCriteria?.defaultWorkstreamId ?? null } }, label)
}

function CriteriaEditor({ project, ws, scan, labels, onDone }: { project: Project; ws?: Workstream; /** The workstream scan being edited; none = a new one. */ scan?: MailScan; labels: GmailLabel[]; onDone: (savedId?: string) => void }) {
  const owner = ws ?? project
  const own = scan?.criteria
  const isFirst = !ws && !scansOf(project).length
  const start = own ?? { ...EMPTY, extra: isFirst ? project.gmailQuery ?? '' : '' }
  const [name, setName] = useState(scan?.name ?? `Scan ${scansOf(owner).length + 1}`)
  const [c, setC] = useState<MailCriteria>(start)
  const [fromText, setFromText] = useState(start.from.join(', '))
  const cur = { ...c, from: fromText.split(/[,;\s]+/).filter(Boolean) }
  const set = (x: Partial<MailCriteria>) => setC({ ...c, ...x })
  const save = () => {
    const list = scansOf(owner)
    const id = scan?.id ?? newId()
    const next = { id, name: name.trim() || 'Scan', criteria: { ...cur, defaultWorkstreamId: ws ? ws.id : null } }
    saveScans(project, ws, scan ? list.map((x) => (x.id === scan.id ? next : x)) : [...list, next], `Saved email scan “${next.name}”`)
    onDone(id)
  }
  return (
    <div className="mcrit">
      <label className="mcrit__field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Suppliers, Invoices, Client A" aria-label="Scan name" />
      </label>
      <label className="mcrit__field">
        <span>From</span>
        <input value={fromText} onChange={(e) => setFromText(e.target.value)} placeholder="people or domains, e.g. jordan@acme.com, acme.com" />
      </label>
      <label className="mcrit__field">
        <span>Words</span>
        <input value={c.words} onChange={(e) => set({ words: e.target.value })} placeholder={`e.g. "${project.name}" OR invoice`} />
      </label>
      <div className="mcrit__field">
        <span>Tags</span>
        <div className="mcrit__labels">
          {labels.map((l) => {
            const on = c.labels.includes(l.name)
            return (
              <button key={l.id} type="button" className={`mtag ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => set({ labels: on ? c.labels.filter((x) => x !== l.name) : [...c.labels, l.name] })}>
                🏷 {l.name}
              </button>
            )
          })}
        </div>
      </div>
      <div className="row wrap mcrit__checks">
        <label className="small row">
          <input type="checkbox" checked={c.inboxOnly} onChange={(e) => set({ inboxOnly: e.target.checked })} /> Inbox only
        </label>
        <label className="small row">
          <input type="checkbox" checked={c.hasAttachment} onChange={(e) => set({ hasAttachment: e.target.checked })} /> Has attachment
        </label>
        <label className="small row">
          From the last{' '}
          <select value={c.newerThanDays ?? ''} onChange={(e) => set({ newerThanDays: e.target.value ? Number(e.target.value) : null })}>
            <option value="">any time</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="365">year</option>
          </select>
        </label>
      </div>
      <label className="mcrit__field">
        <span>More</span>
        <input value={c.extra} onChange={(e) => set({ extra: e.target.value })} placeholder="any Gmail search terms, e.g. -category:promotions" />
      </label>
      <div className="mcrit__preview small">
        Gmail search: <code>{buildMailQuery(cur, labels) || '(nothing yet)'}</code>
      </div>
      <div className="row">
        <button className="btn btn--sm btn--primary" onClick={save}>
          Save scan
        </button>
        <button className="btn btn--sm btn--ghost" onClick={() => onDone()}>
          Cancel
        </button>
        {!!scan && (
          <button
            className="btn btn--sm btn--ghost"
            onClick={() => {
              saveScans(project, ws, scansOf(owner).filter((x) => x.id !== scan.id), `Deleted email scan “${scan.name}”`)
              onDone('')
            }}
          >
            Delete scan
          </button>
        )}
      </div>
    </div>
  )
}

/** "+ Task" from an email: choose the workstream (and priority); remembered per project. */
export function TaskFromEmail({ project, projectIds, t, onDone, wsId: fixedWs }: { project: Project; projectIds: string[]; t: ThreadSummary; onDone: () => void; /** Start on this workstream (a workstream's own scan). */ wsId?: string }) {
  const p = usePlanner()
  const nav = useNav()
  const groups = projectIds.map((pid) => ({ pr: p.get('projects', pid), ws: workstreamsOf(pid) })).filter((g) => g.pr)
  const remembered = fixedWs ?? project.mailCriteria?.defaultWorkstreamId
  const first = groups.flatMap((g) => g.ws).find((w) => w.id === remembered) ?? groups[0]?.ws[0]
  const [wsId, setWsId] = useState(first?.id ?? '__new')
  const [newName, setNewName] = useState('')
  const [prio, setPrio] = useState<Priority>('med')
  const [title, setTitle] = useState(t.subject)
  const ok = title.trim() && (wsId !== '__new' || newName.trim())
  const create = () => {
    if (!ok) return
    const id = store.transact(`Task from “${t.subject}”`, () => {
      const ws = wsId === '__new' ? createWorkstream(project.id, newName.trim()) : store.get('workstreams', wsId)!
      const contact = t.fromEmail ? ensureContact(t.from || t.fromEmail, t.fromEmail) : null
      const task = createTask({ title: title.trim(), projectId: ws.projectId, workstreamId: ws.id, priority: prio, contactIds: contact ? [contact.id] : [], notes: t.snippet })
      linkThread(task, t)
      if (!fixedWs) store.patch('projects', project.id, { mailCriteria: { ...(project.mailCriteria ?? EMPTY), defaultWorkstreamId: ws.id } })
      return task.id
    })
    onDone()
    nav.openTask(id)
  }
  return (
    <div className="mtask">
      <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Task title" onKeyDown={(e) => e.key === 'Enter' && create()} />
      <div className="row wrap">
        <label className="small row">
          Workstream
          <select value={wsId} onChange={(e) => setWsId(e.target.value)} aria-label="Workstream">
            {groups.map((g) =>
              groups.length > 1 ? (
                <optgroup key={g.pr!.id} label={g.pr!.name}>
                  {g.ws.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </optgroup>
              ) : (
                g.ws.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))
              ),
            )}
            <option value="__new">+ New workstream…</option>
          </select>
        </label>
        {wsId === '__new' && <input autoFocus placeholder="New workstream name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New workstream name" />}
        <label className="small row">
          Priority
          <select value={prio} onChange={(e) => setPrio(e.target.value as Priority)} aria-label="Priority">
            <option value="high">🔴 High</option>
            <option value="med">🟡 Medium</option>
            <option value="low">🔵 Low</option>
          </select>
        </label>
        <button className="btn btn--sm btn--primary" disabled={!ok} onClick={create}>
          Create task
        </button>
        <button className="btn btn--sm btn--ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Mark-read state for a list of emails: unread until marked, and the last error. */
export function useMarkRead() {
  const [readNow, setReadNow] = useState<Set<string>>(new Set())
  const [readErr, setReadErr] = useState<string | null>(null)
  const isUnread = (t: ThreadSummary) => !!t.labelIds?.includes('UNREAD') && !readNow.has(t.id)
  const markRead = async (t: ThreadSummary) => {
    setReadErr(null)
    try {
      if (t.account && !canChange(t.account)) await allowChanges(t.account)
      await markThreadRead(t.id, t.account)
      setReadNow((s) => new Set(s).add(t.id))
    } catch (e) {
      setReadErr(e instanceof GoogleAuthNeeded ? 'Google did not allow Nexus to change mail. Try again and allow it in the Google window.' : errorText(e))
    }
  }
  return { isUnread, markRead, readErr }
}

/** "✓ Read" for an unread email. */
export function ReadButton({ t, onRead }: { t: ThreadSummary; onRead: (t: ThreadSummary) => void }) {
  return (
    <button className="btn btn--sm" onClick={() => onRead(t)} title={canChange(t.account) ? 'Mark read in Gmail' : 'Mark read in Gmail (asks Google once to allow changes for this inbox)'}>
      ✓ Read
    </button>
  )
}

export function ProjectMailSearch({ project, projectIds, fallbackQuery, ws, scanId }: { project: Project; projectIds: string[]; /** Used when no scan is saved yet. */ fallbackQuery: string; /** A workstream's own scans instead of the project's. */ ws?: Workstream; /** Which scan to open first ('all' = every scan). */ scanId?: string }) {
  usePlanner()
  const [interactive, setInteractive] = useState(false)
  const [editing, setEditing] = useState<false | 'edit' | 'new'>(false)
  const scans = scansOf(ws ?? project)
  const [scanSel, setScanSel] = useState<string>(() => scanId ?? (scans.length > 1 ? 'all' : scans[0]?.id ?? ''))
  const curScan = scanSel === 'all' ? undefined : scans.find((x) => x.id === scanSel) ?? (scanSel === 'all' || scans.length > 1 ? undefined : scans[0])
  const showAll = scans.length > 1 && !curScan
  const [picks, setPicks] = useState<TagPicks>({})
  const [tokens, setTokens] = useState<(string | undefined)[]>([undefined])
  const [page, setPage] = useState(0)
  const [taskFor, setTaskFor] = useState<string | null>(null)
  const [previewFor, setPreviewFor] = useState<string | null>(null)
  const inboxes = inboxesFor(project.id)
  const inboxKey = inboxes.join(',')
  const labelsRes = useAsync(() => listLabelsByInbox(interactive, inboxes), [interactive, inboxKey])
  const byInbox = useMemo(() => labelsRes.data ?? {}, [labelsRes.data])
  const labels = useMemo(() => mergeLabels(byInbox), [byInbox])
  const own = curScan?.criteria
  const saved = showAll || criteriaIsSet(own)
  const query = showAll ? scansQuery(scans, labels) : saved ? buildMailQuery(own!, labels) : fallbackQuery
  const base = query
  const tools = useMailTools(query)
  const q = tools.query
  // Each inbox's own tag picks, as extra search words for that inbox only.
  const extraFor: Record<string, string> = Object.fromEntries(inboxes.map((a) => [a, tagsQuery(byInbox[a] ?? [], picks[a] ?? [])]).filter(([, q]) => q))
  const extraKey = JSON.stringify(extraFor)
  useEffect(() => {
    setTokens([undefined])
    setPage(0)
  }, [q, inboxKey, extraKey])
  const res = useAsync(() => searchThreadsPage(q, PAGE, tokens[page], interactive, inboxes, extraFor), [q, page, tokens[page], interactive, inboxKey, extraKey])
  // Tags on each email come from its own inbox's labels.
  const labelOf = (account: string | undefined, id: string) => (byInbox[account || PRIMARY] ?? []).find((l) => l.id === id)
  const { isUnread, markRead, readErr } = useMarkRead()
  const threads = tools.visible(res.data?.threads ?? [])
  const next = res.data?.next ?? null
  const estimate = res.data?.estimate ?? 0
  const pages = Math.max(page + 1 + (next ? 1 : 0), Math.ceil(estimate / PAGE))
  const goNext = () => {
    if (!next) return
    setTokens((t) => {
      const copy = t.slice(0, page + 1)
      copy[page + 1] = next
      return copy
    })
    setPage(page + 1)
  }

  return (
    <div className="pmailsearch">
      <div className="pmail__head pmailsearch__head">
        <span>🔎 Inbox scan{scans.length > 1 ? 's' : ''} for this {ws ? 'workstream' : 'project'}</span>
        {!showAll && (
          <button className={`btn btn--sm ${editing === 'edit' ? 'btn--primary' : ''}`} onClick={() => setEditing(editing === 'edit' ? false : 'edit')} aria-expanded={editing === 'edit'}>
            ✎ {saved ? 'Edit scan' : 'Set up scan'}
          </button>
        )}
        {scans.length > 0 && (
          <button className={`btn btn--sm ${editing === 'new' ? 'btn--primary' : ''}`} onClick={() => setEditing(editing === 'new' ? false : 'new')} aria-expanded={editing === 'new'}>
            ＋ New scan
          </button>
        )}
      </div>
      {scans.length > 0 && (
        <div className="mtags wsscans" role="group" aria-label="Email scans">
          {scans.length > 1 && (
            <button className={`mtag ${showAll ? 'is-on' : ''}`} aria-pressed={showAll} onClick={() => { setScanSel('all'); setEditing(false) }}>
              All scans
            </button>
          )}
          {scans.map((x) => (
            <button key={x.id} className={`mtag ${curScan?.id === x.id ? 'is-on' : ''}`} aria-pressed={curScan?.id === x.id} onClick={() => { setScanSel(x.id); setEditing(false) }} title={buildMailQuery(x.criteria, labels)}>
              🔎 {x.name}
            </button>
          ))}
        </div>
      )}
      {editing ? (
        <CriteriaEditor
          key={editing === 'new' ? 'new' : curScan?.id ?? 'one'}
          project={project}
          ws={ws}
          scan={editing === 'new' ? undefined : curScan}
          labels={labels}
          onDone={(id) => {
            setEditing(false)
            if (id !== undefined) setScanSel(id || (scans.length > 2 ? 'all' : ''))
          }}
        />
      ) : (
        <div className="small dim pmailsearch__q" title="The Gmail search this list runs">
          {showAll ? `All ${scans.length} scans` : saved ? (curScan ? `Scan “${curScan.name}”` : 'Saved scan') : ws ? 'No scan saved yet, using the people on its tasks' : 'No scan saved yet, using'}: <code>{base || '(everything)'}</code>
        </div>
      )}
      <InboxSummary projectId={project.id} />
      {readErr && <p className="widget__error small">{readErr}</p>}
      {res.data?.failed?.map((f) => (
        <p key={f.account} className="widget__error small">
          {accountLabel(f.account)}: {f.message}
        </p>
      ))}
      {Object.keys(byInbox).length > 0 && <TagFilter inboxes={inboxes} labelsByInbox={byInbox} value={picks} onChange={setPicks} />}
      <MailToolbar tools={tools} threads={threads} />
      {googleMock() && <p className="settings__hint">Sample emails until a Google Client ID is set.</p>}
      {res.error instanceof GoogleAuthNeeded || labelsRes.error instanceof GoogleAuthNeeded ? (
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
      <div className="pmailsearch__list">
        <ByInbox items={threads} inboxOf={(t) => t.account} render={(part) => part.map((t) => (
          <div key={t.id} className={`mailrow mailrow--compact pmailsearch__row ${isUnread(t) ? 'is-unread' : ''}`}>
            <div className="pmailsearch__line">
              <SelectBox t={t} tools={tools} />
              <a className="mailrow__main" href={t.url} target="_blank" rel="noreferrer">
                <div className="mailrow__subject">
                  {isUnread(t) && <span className="munread" title="Unread" aria-label="Unread" />}
                  {t.subject}
                  <InboxBadge account={t.account} />
                </div>
                <div className="mailrow__meta">
                  {t.from} · {new Date(t.date).toLocaleDateString()}
                  {t.attachments.length > 0 && ` · 📎 ${t.attachments.length}`}
                  {(t.labelIds ?? [])
                    .map((id) => labelOf(t.account, id))
                    .filter((l): l is GmailLabel => !!l && l.type === 'user')
                    .map((l) => (
                      <span key={l.id} className="mtag mtag--sm">
                        🏷 {l.name}
                      </span>
                    ))}
                </div>
                {t.snippet && <div className="mailrow__snippet">{t.snippet}</div>}
              </a>
            </div>
            <div className="pmailsearch__acts">
              <button className={`btn btn--sm ${previewFor === t.id ? 'btn--primary' : ''}`} onClick={() => setPreviewFor(previewFor === t.id ? null : t.id)} aria-expanded={previewFor === t.id} title="Read the message here">
                👁 {previewFor === t.id ? 'Hide' : 'Preview'}
              </button>
              {isUnread(t) && (
                <ReadButton t={t} onRead={markRead} />
              )}
              <ReplyButton t={t} tools={tools} />
              <FromButton t={t} tools={tools} />
              <ArchiveButton t={t} tools={tools} />
              <button className={`btn btn--sm ${taskFor === t.id ? 'btn--primary' : ''}`} onClick={() => setTaskFor(taskFor === t.id ? null : t.id)} title="Make a task from this email, in a workstream you choose">
                + Task
              </button>
              <button
                className="btn btn--sm"
                disabled={isTagged(project.id, t.id)}
                onClick={() => tagEmail(project.id, t)}
                title={isTagged(project.id, t.id) ? 'Tagged to this project' : 'Tag to this project (keeps a link, not the email)'}
              >
                📌
              </button>
            </div>
            {previewFor === t.id && <MailPreview t={t} />}
            <RowReply t={t} tools={tools} context={`Project: ${project.name}${ws ? `, workstream: ${ws.name}` : ''}`} />
            {taskFor === t.id && <TaskFromEmail project={project} projectIds={projectIds} t={t} wsId={ws?.id} onDone={() => setTaskFor(null)} />}
          </div>
        ))} />
        {res.data && threads.length === 0 && <p className="settings__hint">No matching emails.</p>}
      </div>
      {(page > 0 || next) && (
        <div className="mpager" role="navigation" aria-label="Email pages">
          <button className="btn btn--sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
            ‹ Prev
          </button>
          <span className="small">
            Page <b>{page + 1}</b> of {next && pages <= page + 1 ? `${page + 2}+` : pages} · {page * PAGE + 1}–{page * PAGE + threads.length}
            {estimate ? ` of about ${estimate}` : ''}
          </span>
          <button className="btn btn--sm" disabled={!next} onClick={goNext}>
            Next ›
          </button>
        </div>
      )}
    </div>
  )
}
