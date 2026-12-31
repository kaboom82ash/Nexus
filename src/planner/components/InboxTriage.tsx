import { useEffect, useState } from 'react'
import { accountColor, accountLabel, allInboxes, allowChanges, canChange, providerOf, useMailAccounts } from '../mailAccounts'
import {
  GoogleAuthNeeded,
  archiveThread,
  createCalendarEvent,
  getInvite,
  hasInvite,
  MAIL_CATEGORIES,
  labelSearchTerm,
  listGmailLabels,
  mailCategory,
  markThreadRead,
  printThread,
  printThreads,
  searchThreads,
  sinceTerm,
  trashThread,
  searchThreadsPage,
  setThreadLabel,
  type GmailLabel,
  type MailCategory,
  type MailInvite,
  type ThreadSummary,
} from '../google'
import { newId, store, usePlanner } from '../store'
import { logActivity } from '../actions'
import { agoText } from '../freshness'
import { errorText, useAsync, useNav } from '../ui'
import { MailPreview } from './MailPreview'
import { ReplyComposer } from './MailTools'
import { QuickContactForm } from '../views/EmailView'
import { WhereTo } from '../views/Triage'
import { formatTime } from '../dates'
import { MAIL_HOURS_KEY, MAIL_WINDOWS, bumpMailCount, mailHours, refreshMailCounts, useMailCounts, windowShort, windowText } from '../mailCounts'
import { ProviderLogo } from './ProviderLogo'

/**
 * Email triage: a tab per inbox (or all of them), the last 24 hours to 14 days,
 * search, and quick actions on each email or on several picked at once. Nothing from an email is stored except a
 * link record when it is linked to a workstream.
 */

const TAB_KEY = 'nexus.planner.inboxTab'
const ALL = '__all__'
const CAT_KEY = 'nexus.planner.inboxCat'
const LABEL_KEY = 'nexus.planner.inboxLabel'
type CatFilter = 'all' | MailCategory
const CAT_ORDER: MailCategory[] = ['direct', 'notifications', 'newsletters', 'offers']
type Mode = null | 'preview' | 'tag' | 'contact' | 'link' | 'draft' | 'more' | 'invite'

const errText = (e: unknown) => (e instanceof GoogleAuthNeeded ? 'Google did not allow this. Try again and allow it in the Google window.' : errorText(e))

async function ensure(account?: string) {
  if (account && !canChange(account)) await allowChanges(account)
}

/** Link an email to a workstream (a link record on its project; nothing else is kept). */
export function linkEmailToWorkstream(t: ThreadSummary, projectId: string, workstreamId: string | null) {
  const existing = store.list('links').find((l) => l.kind === 'email' && !l.taskId && l.projectId === projectId && l.externalId === t.id)
  const meta = { from: t.from, fromEmail: t.fromEmail, date: t.date, ...(t.account ? { account: t.account } : {}), ...(workstreamId ? { workstreamId } : {}) }
  store.transact(`Linked email “${t.subject}”`, () => {
    if (existing) store.patch('links', existing.id, { meta: { ...existing.meta, ...meta } })
    else
      store.put('links', { id: newId(), updatedAt: new Date().toISOString(), taskId: null, projectId, kind: 'email', source: 'gmail', externalId: t.id, title: t.subject, url: t.url, meta, pinned: false })
    logActivity(projectId, null, `Linked email “${t.subject}”`)
  })
}

function linkedWs(threadId: string): string | null {
  const l = store.list('links').find((x) => x.kind === 'email' && !x.taskId && x.externalId === threadId)
  if (!l) return null
  const wsId = (l.meta as { workstreamId?: string }).workstreamId
  const ws = wsId ? store.get('workstreams', wsId) : undefined
  const pr = l.projectId ? store.get('projects', l.projectId) : undefined
  return ws ? ws.name : pr ? pr.name : null
}

function SenderList({ t }: { t: ThreadSummary }) {
  const r = useAsync(() => searchThreads(`from:${t.fromEmail}`, 10, false, [t.account ?? 'primary']), [t.fromEmail, t.account])
  if (r.error) return <p className="widget__error small">{errText(r.error)}</p>
  if (!r.data) return <p className="small dim">Looking up {t.from || t.fromEmail}…</p>
  return (
    <div className="itri__more">
      <div className="small dim">
        Latest from <b>{t.from || t.fromEmail}</b> ({r.data.length})
      </div>
      <ul>
        {r.data.map((x) => (
          <li key={x.id}>
            <a href={x.url} target="_blank" rel="noreferrer">
              {x.subject}
            </a>
            <span className="dim small"> · {agoText(x.date)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function InviteBox({ t, onDone }: { t: ThreadSummary; onDone: (msg: string) => void }) {
  const [inv, setInv] = useState<MailInvite | null | undefined>(undefined)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    getInvite(t.id, t.account).then(
      (v) => live && setInv(v),
      (e) => live && setErr(errText(e)),
    )
    return () => {
      live = false
    }
  }, [t.id, t.account])
  if (err) return <p className="widget__error small">{err}</p>
  if (inv === undefined) return <p className="small dim">Reading the invite…</p>
  if (!inv) return <p className="small dim">No calendar invite found in this email.</p>
  const when = inv.allDay
    ? inv.start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
    : `${inv.start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} ${formatTime(inv.start)}–${formatTime(inv.end)}`
  return (
    <div className="itri__invite">
      <div>
        📅 <b>{inv.title}</b> · {when}
        {inv.location && <span className="dim"> · {inv.location}</span>}
      </div>
      <div className="row">
        <span className="small dim">Add this to your Google Calendar?</span>
        <button
          className="btn btn--sm btn--primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            try {
              await createCalendarEvent(inv.title, inv.start, inv.end, [inv.location && `Where: ${inv.location}`, inv.organizer && `From: ${inv.organizer}`, `Email: ${t.url}`].filter(Boolean).join('\n'))
              onDone(`Added “${inv.title}” to your calendar`)
            } catch (e) {
              setErr(errText(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Adding…' : 'Yes, add it'}
        </button>
      </div>
    </div>
  )
}

function Row({ t, labels, onGone, picked, onPick, showInbox }: { t: ThreadSummary; labels: GmailLabel[]; onGone: (id: string) => void; picked: boolean; onPick: (on: boolean) => void; showInbox: boolean }) {
  usePlanner()
  const nav = useNav()
  const [mode, setMode] = useState<Mode>(null)
  const [unread, setUnread] = useState(!!t.labelIds?.includes('UNREAD'))
  const [tags, setTags] = useState<Set<string>>(new Set(t.labelIds ?? []))
  const [err, setErr] = useState<string | null>(null)
  const userLabels = labels.filter((l) => l.type === 'user')
  const myTags = userLabels.filter((l) => tags.has(l.id))
  const toggle = (m: Mode) => setMode(mode === m ? null : m)
  const linked = linkedWs(t.id)
  const known = !!t.fromEmail && store.list('contacts').some((c) => c.emails.some((x) => x.toLowerCase() === t.fromEmail.toLowerCase()))
  const act = async (fn: () => Promise<void>) => {
    setErr(null)
    try {
      await ensure(t.account)
      await fn()
    } catch (e) {
      setErr(errText(e))
    }
  }
  return (
    <li className={`itri__row ${unread ? 'is-unread' : ''} ${picked ? 'is-picked' : ''}`}>
      <input type="checkbox" className="itri__pick" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Pick “${t.subject}”`} title="Pick this email" />
      <div className="itri__main" onClick={() => toggle('preview')} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && toggle('preview')}>
        <div className="itri__top">
          {unread && <i className="itri__dot" aria-label="Unread" />}
          {showInbox && (
            <span className="mdraft__inbox" style={{ ['--ic' as string]: accountColor(t.account || 'primary') }}>
              <ProviderLogo account={t.account || 'primary'} size={12} /> {accountLabel(t.account || 'primary')}
            </span>
          )}
          <b className="itri__from">{t.from || t.fromEmail}</b>
          <span className="dim small">{agoText(t.date)}</span>
          {hasInvite(t) && <span className="chip itri__invchip" title="Has a calendar invite">📅 Invite</span>}
          {myTags.map((l) => (
            <span key={l.id} className="mtag is-on itri__tag">
              {l.name}
            </span>
          ))}
          {linked && <span className="chip" title="Linked">🔗 {linked}</span>}
        </div>
        <div className="itri__subject">{t.subject}</div>
        <div className="itri__snip small dim">{t.snippet}</div>
      </div>
      <div className="itri__acts">
        {unread && (
          <button className="btn btn--sm" title="Mark read in Gmail" onClick={() => act(async () => { await markThreadRead(t.id, t.account); setUnread(false); bumpMailCount(t.account || 'primary', -1) })}>
            ✓ Read
          </button>
        )}
        <button className="btn btn--sm" title="Archive in Gmail (kept in All Mail)" onClick={() => act(async () => { await archiveThread(t.id, t.account); onGone(t.id); if (unread) bumpMailCount(t.account || 'primary', -1); nav.toast(`Archived “${t.subject}”`) })}>
          🗄 Archive
        </button>
        <button
          className="btn btn--sm"
          title="Move to Gmail’s Trash (deleted for good after 30 days)"
          onClick={() => {
            if (!window.confirm(`Move “${t.subject}” to the Trash in Gmail?`)) return
            void act(async () => { await trashThread(t.id, t.account); onGone(t.id); if (unread) bumpMailCount(t.account || 'primary', -1); nav.toast(`Moved “${t.subject}” to the Trash`) })
          }}
        >
          🗑 Delete
        </button>
        <button className={`btn btn--sm ${mode === 'tag' ? 'is-on' : ''}`} onClick={() => toggle('tag')} title="Tag with this inbox's Gmail labels">
          🏷 Tag
        </button>
        <button className={`btn btn--sm ${mode === 'preview' ? 'is-on' : ''}`} onClick={() => toggle('preview')}>
          👁 Preview
        </button>
        <button className={`btn btn--sm ${mode === 'contact' ? 'is-on' : ''}`} onClick={() => toggle('contact')} title={known ? 'Already in Contacts; update' : 'Save the sender to Contacts'}>
          👤{known ? '✓' : '+'} Contact
        </button>
        <button className={`btn btn--sm ${mode === 'link' ? 'is-on' : ''}`} onClick={() => toggle('link')} title="Link this email to a workstream">
          🔗 Workstream
        </button>
        <button className={`btn btn--sm ${mode === 'draft' ? 'is-on' : ''}`} onClick={() => toggle('draft')} title="Claude reads the thread and drafts a reply, saved as a Gmail draft when you choose">
          ✍ Draft with AI
        </button>
        <button className={`btn btn--sm ${mode === 'more' ? 'is-on' : ''}`} onClick={() => toggle('more')} title="Other emails from this sender">
          🔍 Find more
        </button>
        <button className="btn btn--sm" onClick={() => printThread(t.id, t.account).catch((e) => setErr(errText(e)))} title="Print this email, or choose “Save as PDF” as the printer">
          🖨 Print / PDF
        </button>
        {hasInvite(t) && (
          <button className={`btn btn--sm ${mode === 'invite' ? 'is-on' : ''}`} onClick={() => toggle('invite')} title="Add the invite to your calendar">
            📅 Add to calendar
          </button>
        )}
      </div>
      {err && <p className="widget__error small">{err}</p>}
      {mode === 'preview' && <MailPreview t={t} />}
      {mode === 'tag' && (
        <div className="mtags itri__tags" role="group" aria-label="Tags">
          {userLabels.length === 0 && <span className="small dim">This inbox has no Gmail labels yet.</span>}
          {userLabels.map((l) => {
            const on = tags.has(l.id)
            return (
              <button
                key={l.id}
                className={`mtag ${on ? 'is-on' : ''}`}
                onClick={() =>
                  act(async () => {
                    await setThreadLabel(t.id, l.id, !on, t.account)
                    setTags((s) => {
                      const n = new Set(s)
                      if (on) n.delete(l.id)
                      else n.add(l.id)
                      return n
                    })
                  })
                }
              >
                {on ? '✓ ' : ''}
                {l.name}
              </button>
            )
          })}
        </div>
      )}
      {mode === 'contact' && (
        <QuickContactForm
          name={t.from}
          email={t.fromEmail}
          onDone={(c) => {
            setMode(null)
            if (c) nav.toast(`Saved ${c.name} to Contacts`)
          }}
        />
      )}
      {mode === 'link' && (
        <WhereTo
          projectId={null}
          action="Link"
          email={{ subject: t.subject, from: t.from, snippet: t.snippet }}
          onCancel={() => setMode(null)}
          onPick={(pid, wsId) => {
            linkEmailToWorkstream(t, pid, wsId)
            setMode(null)
            nav.toast(`Linked to ${wsId ? store.get('workstreams', wsId)?.name : store.get('projects', pid)?.name}`)
          }}
        />
      )}
      {mode === 'draft' && <ReplyComposer threadId={t.id} account={t.account} url={t.url} onClose={() => setMode(null)} />}
      {mode === 'more' && <SenderList t={t} />}
      {mode === 'invite' && (
        <InviteBox
          t={t}
          onDone={(m) => {
            setMode(null)
            nav.toast(m)
          }}
        />
      )}
    </li>
  )
}

/**
 * The last list shown for each search, in memory only, so coming back to the
 * page or to a filter shows it at once while the fresh one loads.
 */
const shownLists = new Map<string, { threads: ThreadSummary[]; next: string | null }>()

function InboxList({ inboxes, hours, cat, label, labels, search }: { inboxes: string[]; hours: number; cat: CatFilter; label: GmailLabel | null; labels: GmailLabel[]; search: string }) {
  const nav = useNav()
  const catQ0 = cat === 'all' ? '' : MAIL_CATEGORIES.find((c) => c.key === cat)!.query
  const listKey = [`in:inbox ${sinceTerm(hours)}`, catQ0, label ? labelSearchTerm(label) : '', search].filter(Boolean).join(' ') + '|' + inboxes.join('|')
  const [list, setList] = useState<ThreadSummary[] | null>(() => shownLists.get(listKey)?.threads ?? null)
  const [next, setNext] = useState<string | null>(() => shownLists.get(listKey)?.next ?? null)
  const [refreshing, setRefreshing] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [read, setRead] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Map<string, ThreadSummary>>(new Map())
  const [bulkErr, setBulkErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ account: string; message: string }[]>([])
  const [n, setN] = useState(0)
  const catQ = cat === 'all' ? '' : MAIL_CATEGORIES.find((c) => c.key === cat)!.query
  const q = [`in:inbox ${sinceTerm(hours)}`, catQ, label ? labelSearchTerm(label) : '', search].filter(Boolean).join(' ')
  const many = inboxes.length > 1
  // Fewer per inbox when several are mixed: "Load more" brings the rest.
  const size = many ? Math.max(8, Math.ceil((cat === 'all' ? 24 : 15) / inboxes.length) + 2) : cat === 'all' ? 20 : 15
  useEffect(() => {
    let live = true
    const seen = shownLists.get(listKey)
    setList(seen?.threads ?? null)
    setNext(seen?.next ?? null)
    setRefreshing(!!seen)
    setErr(null)
    setPicked(new Map())
    searchThreadsPage(q, size, undefined, false, inboxes).then(
      (r) => {
        if (!live) return
        setList(r.threads)
        setNext(r.next)
        setFailed(r.failed ?? [])
        setRefreshing(false)
      },
      (e) => {
        if (!live) return
        setRefreshing(false)
        if (!seen) setErr(e)
      },
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, inboxes.join('|'), n])
  useEffect(() => {
    if (!list) return
    shownLists.set(listKey, { threads: list.filter((t) => !gone.has(t.id)), next })
    if (shownLists.size > 30) shownLists.delete(shownLists.keys().next().value as string)
  }, [list, next, gone, listKey])
  const more = async () => {
    if (!next) return
    try {
      const r = await searchThreadsPage(q, size, next, false, inboxes)
      setList((l) => [...(l ?? []), ...r.threads])
      setNext(r.next)
    } catch (e) {
      setErr(e)
    }
  }
  if (err)
    return (
      <div className="itri__err">
        <p className="settings__hint">{err instanceof GoogleAuthNeeded ? 'This inbox isn’t signed in. Connect Google in Settings, then try again.' : errorText(err)}</p>
        <button className="btn btn--sm" onClick={() => setN(n + 1)}>
          Try again
        </button>
      </div>
    )
  if (!list) return <p className="small dim">Checking {many ? 'all inboxes' : accountLabel(inboxes[0])}…</p>
  const shown = list.filter((t) => !gone.has(t.id))
  const isUnread = (t: ThreadSummary) => !!t.labelIds?.includes('UNREAD') && !read.has(t.id)
  // Everything at once: direct mail first, then notifications, newsletters and offers.
  const groups =
    cat === 'all'
      ? CAT_ORDER.map((k) => ({ k, items: shown.filter((t) => mailCategory(t) === k) })).filter((g) => g.items.length)
      : [{ k: cat as MailCategory, items: shown }]
  const what = [cat === 'all' ? '' : MAIL_CATEGORIES.find((c) => c.key === cat)!.label.toLowerCase(), label ? `tagged ${label.name}` : '', search ? `matching “${search}”` : ''].filter(Boolean).join(', ')
  const sel = [...picked.values()].filter((t) => !gone.has(t.id))
  const pick = (t: ThreadSummary, on: boolean) =>
    setPicked((m) => {
      const x = new Map(m)
      if (on) x.set(t.id, t)
      else x.delete(t.id)
      return x
    })
  /** Run an action on every picked email; those that worked are dropped from the picks. */
  const bulk = async (verb: string, fn: (t: ThreadSummary) => Promise<void>, after: (ok: ThreadSummary[]) => void) => {
    setBusy(true)
    setBulkErr(null)
    const ok: ThreadSummary[] = []
    const bad: string[] = []
    for (const acct of new Set(sel.map((t) => t.account || 'primary'))) {
      try {
        await ensure(acct)
      } catch (e) {
        bad.push(`${accountLabel(acct)}: ${errText(e)}`)
      }
    }
    for (const t of sel) {
      try {
        await fn(t)
        ok.push(t)
      } catch (e) {
        bad.push(`${t.subject}: ${errText(e)}`)
      }
    }
    after(ok)
    setPicked(new Map())
    setBusy(false)
    if (bad.length) setBulkErr(`${bad.length} couldn’t be changed. ${bad.slice(0, 3).join(' · ')}`)
    if (ok.length) nav.toast(`${verb} ${ok.length} email${ok.length === 1 ? '' : 's'}`)
  }
  const gotUnread = (ok: ThreadSummary[]) => {
    for (const t of ok) if (isUnread(t)) bumpMailCount(t.account || 'primary', -1)
  }
  return (
    <>
      <div className="small dim itri__count">
        <input
          type="checkbox"
          className="itri__pick"
          checked={shown.length > 0 && sel.length === shown.length}
          ref={(el) => {
            if (el) el.indeterminate = sel.length > 0 && sel.length < shown.length
          }}
          onChange={(e) => setPicked(e.target.checked ? new Map(shown.map((t) => [t.id, t])) : new Map())}
          aria-label="Pick all shown"
          title="Pick all shown"
        />
        {shown.length}
        {next ? '+' : ''} in {many ? `${inboxes.length} inboxes` : 'the inbox'} from the last {windowText(hours)}
        {what ? ` · ${what}` : ''}
        {refreshing && <span className="dim"> · updating…</span>}
        <button className="btn btn--sm btn--ghost" onClick={() => setN(n + 1)} title="Look again">
          🔄
        </button>
      </div>
      {failed.length > 0 && <p className="small dim">Couldn’t read {failed.map((f) => accountLabel(f.account)).join(', ')}.</p>}
      {sel.length > 0 && (
        <div className="itri__bulk" role="toolbar" aria-label="Picked emails">
          <b>{sel.length} picked</b>
          <button className="btn btn--sm" disabled={busy} title="Mark the picked emails read in Gmail" onClick={() => void bulk('Marked read', (t) => markThreadRead(t.id, t.account), (ok) => { gotUnread(ok); setRead((s) => new Set([...s, ...ok.map((t) => t.id)])) })}>
            ✓ Mark read
          </button>
          <button className="btn btn--sm" disabled={busy} title="Archive the picked emails in Gmail (kept in All Mail)" onClick={() => void bulk('Archived', (t) => archiveThread(t.id, t.account), (ok) => { gotUnread(ok); setGone((s) => new Set([...s, ...ok.map((t) => t.id)])) })}>
            🗄 Archive
          </button>
          <button
            className="btn btn--sm"
            disabled={busy}
            title="Move the picked emails to Gmail’s Trash (deleted for good after 30 days)"
            onClick={() => {
              if (!window.confirm(`Move ${sel.length} email${sel.length === 1 ? '' : 's'} to the Trash in Gmail?`)) return
              void bulk('Moved to the Trash', (t) => trashThread(t.id, t.account), (ok) => { gotUnread(ok); setGone((s) => new Set([...s, ...ok.map((t) => t.id)])) })
            }}
          >
            🗑 Delete
          </button>
          <button className="btn btn--sm" disabled={busy} title="Print the picked emails, or choose “Save as PDF” as the printer" onClick={() => printThreads(sel.map((t) => ({ id: t.id, account: t.account }))).catch((e) => setBulkErr(errText(e)))}>
            🖨 Print / PDF
          </button>
          <button className="btn btn--sm btn--ghost" onClick={() => setPicked(new Map())}>
            ✕ Clear
          </button>
        </div>
      )}
      {bulkErr && <p className="widget__error small">{bulkErr}</p>}
      {shown.length === 0 ? (
        <p className="small dim">Nothing here from the last {windowText(hours)}.</p>
      ) : (
        groups.map((g) => {
          const c = MAIL_CATEGORIES.find((x) => x.key === g.k)!
          return (
            <div key={g.k} className={`itri__group itri__group--${g.k}`}>
              {cat === 'all' && (
                <div className="itri__ghead" title={c.hint}>
                  {c.icon} {c.label} <span className="dim">· {g.items.length}</span>
                </div>
              )}
              <ul className="itri__list">
                {g.items.map((t) => (
                  <Row
                    key={`${t.id}|${read.has(t.id) ? 'r' : ''}`}
                    t={read.has(t.id) ? { ...t, labelIds: (t.labelIds ?? []).filter((l) => l !== 'UNREAD') } : t}
                    labels={labels}
                    onGone={(id) => setGone((s) => new Set(s).add(id))}
                    picked={picked.has(t.id)}
                    onPick={(on) => pick(t, on)}
                    showInbox={many}
                  />
                ))}
              </ul>
            </div>
          )
        })
      )}
      {next && (
        <button className="btn btn--sm" onClick={more}>
          Show more
        </button>
      )}
    </>
  )
}

/** The Email page's triage: a tab per inbox, or all of them together. */
export function InboxTriage() {
  useMailAccounts()
  const inboxes = allInboxes()
  const [tab, setTabState] = useState(() => localStorage.getItem(TAB_KEY) ?? inboxes[0])
  const [hours, setHoursState] = useState(mailHours)
  const [cat, setCatState] = useState<CatFilter>(() => (localStorage.getItem(CAT_KEY) as CatFilter) || 'all')
  const [labelId, setLabelId] = useState<string>(() => localStorage.getItem(LABEL_KEY) ?? '')
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setSearch(text.trim()), 500)
    return () => clearTimeout(id)
  }, [text])
  const counts = useMailCounts()
  const cur = tab === ALL && inboxes.length > 1 ? ALL : inboxes.includes(tab) ? tab : inboxes[0]
  const shownInboxes = cur === ALL ? inboxes : [cur]
  const labels = useAsync(() => listGmailLabels(false, shownInboxes), [shownInboxes.join('|')]).data ?? []
  const userLabels = labels.filter((l) => l.type === 'user')
  const label = userLabels.find((l) => l.id === labelId) ?? null
  const setCat = (c: CatFilter) => {
    localStorage.setItem(CAT_KEY, c)
    setCatState(c)
  }
  const setLabel = (id: string) => {
    localStorage.setItem(LABEL_KEY, id)
    setLabelId(id)
  }
  const setTab = (v: string) => {
    localStorage.setItem(TAB_KEY, v)
    setTabState(v)
    setLabel('')
    void refreshMailCounts()
  }
  const setHours = (h: number) => {
    localStorage.setItem(MAIL_HOURS_KEY, String(h))
    setHoursState(h)
    void refreshMailCounts()
  }
  const tabs = inboxes.length > 1 ? [ALL, ...inboxes] : inboxes
  return (
    <div className="itri">
      <div className="itri__bar">
        <div className="itri__tabs" role="tablist" aria-label="Inbox">
          {tabs.map((a) => {
            const nNew = a === ALL ? counts.total : counts.byInbox[a]
            return (
              <button
                key={a}
                role="tab"
                aria-selected={cur === a}
                className={`itri__tab ${cur === a ? 'is-on' : ''} ${a === ALL ? 'itri__tab--all' : ''}`}
                style={a === ALL ? undefined : { ['--ic' as string]: accountColor(a) }}
                onClick={() => setTab(a)}
                title={a === ALL ? 'Every inbox together, newest first' : a === 'primary' ? 'Main Google sign-in (Gmail)' : `${a} (${providerOf(a) === 'outlook' ? 'Outlook' : 'Gmail'})`}
              >
                {a === ALL ? '📬 All inboxes' : <><ProviderLogo account={a} /> {accountLabel(a)}</>}
                {nNew ? (
                  <span className="itri__new" aria-label={`${nNew} unread in the last ${windowText(hours)}`} title={`Unread in the last ${windowText(hours)}`}>
                    {nNew} new
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <div className="pl-seg pl-seg--sm" role="group" aria-label="How far back">
          {MAIL_WINDOWS.map((h) => (
            <button key={h} className={`pl-seg__btn ${hours === h ? 'is-on' : ''}`} onClick={() => setHours(h)} title={`The last ${windowText(h)}`} aria-pressed={hours === h}>
              {windowShort(h)}
            </button>
          ))}
        </div>
      </div>
      <div className="itri__filters">
        <input
          className="itri__search"
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && setSearch(text.trim())}
          placeholder="Search: words, from:name, has:attachment…"
          aria-label="Search these emails"
        />
        <div className="pl-seg pl-seg--sm" role="group" aria-label="Kind of email">
          <button className={`pl-seg__btn ${cat === 'all' ? 'is-on' : ''}`} onClick={() => setCat('all')} title="Everything, direct mail first">
            All
          </button>
          {MAIL_CATEGORIES.map((c) => (
            <button key={c.key} className={`pl-seg__btn ${cat === c.key ? 'is-on' : ''}`} onClick={() => setCat(c.key)} title={c.hint}>
              {c.icon} {c.label}
            </button>
          ))}
        </div>
        <label className="itri__labelpick small">
          🏷
          <select value={label ? label.id : ''} onChange={(e) => setLabel(e.target.value)} aria-label="Filter by Gmail label">
            <option value="">All labels</option>
            {userLabels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <InboxList key={`${cur}|${hours}|${cat}|${label?.id ?? ''}|${search}`} inboxes={shownInboxes} hours={hours} cat={cat} label={label} labels={labels} search={search} />
    </div>
  )
}
