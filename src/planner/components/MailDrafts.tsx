import { useEffect, useState } from 'react'
import { GoogleAuthNeeded, draftUrl, type MailDraft } from '../google'
import { accountColor, accountLabel, allInboxes, allowChanges, canChange, providerOf, useMailAccounts } from '../mailAccounts'
import { cancelScheduled, listDrafts, rescheduleMail, scheduleDraft, scheduleOf, sendDraftNow, sendScheduledNow, serverSends, setAutoSend, settleSentDrafts } from '../scheduledMail'
import { usePlanner } from '../store'
import { agoText } from '../freshness'
import { errorText, useNav } from '../ui'
import { ScheduleSend } from './ScheduleSend'
import type { ScheduledMail } from '../types'
import { ProviderLogo } from './ProviderLogo'

const errText = (e: unknown) => (e instanceof GoogleAuthNeeded ? 'Google did not allow this. Try again and allow it in the Google window.' : errorText(e))
const whenText = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function InboxChip({ account }: { account: string }) {
  return (
    <span className="mdraft__inbox" style={{ ['--ic' as string]: accountColor(account) }} title={account === 'primary' ? 'Main Google sign-in' : account}>
      <ProviderLogo account={account} size={12} /> {accountLabel(account)}
    </span>
  )
}

/** Gmail drafts in every inbox, until they are sent. */
export function DraftsTab() {
  useMailAccounts()
  usePlanner()
  const nav = useNav()
  const inboxes = allInboxes()
  const [list, setList] = useState<MailDraft[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [n, setN] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [rowErr, setRowErr] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    setErr(null)
    Promise.allSettled(inboxes.map((a) => listDrafts(a, 50))).then((parts) => {
      if (!live) return
      const ok: MailDraft[] = []
      const bad: string[] = []
      const okInboxes: string[] = []
      parts.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          ok.push(...r.value)
          okInboxes.push(inboxes[i])
        } else bad.push(inboxes[i])
      })
      if (!ok.length && bad.length) {
        const first = parts.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        setErr(first?.reason instanceof GoogleAuthNeeded ? 'Google isn’t signed in. Connect Google in Settings, then try again.' : errText(first?.reason))
      }
      settleSentDrafts(ok, okInboxes)
      setFailed(bad)
      setList(ok.sort((a, b) => b.date.localeCompare(a.date)))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxes.join('|'), n])

  const sendNow = async (d: MailDraft) => {
    if (!window.confirm(`Send “${d.subject}” to ${d.to || 'its recipients'} now?`)) return
    try {
      if (d.account !== 'primary' && !canChange(d.account)) await allowChanges(d.account)
      await sendDraftNow(d)
      setList((l) => (l ?? []).filter((x) => !(x.id === d.id && x.account === d.account)))
      nav.toast(`Sent “${d.subject}”`)
    } catch (e) {
      setRowErr((m) => ({ ...m, [d.account + d.id]: errText(e) }))
    }
  }

  return (
    <section className="mdrafts2">
      <div className="small dim itri__count">
        {list ? `${list.length} draft${list.length === 1 ? '' : 's'} across ${inboxes.length} inbox${inboxes.length === 1 ? '' : 'es'}` : 'Reading drafts…'}
        <button className="btn btn--sm btn--ghost" onClick={() => setN(n + 1)} title="Look again">
          🔄
        </button>
      </div>
      {err && <p className="settings__hint">{err}</p>}
      {failed.length > 0 && list && list.length > 0 && <p className="small dim">Couldn’t read drafts from {failed.map(accountLabel).join(', ')}.</p>}
      {list && list.length === 0 && !err && <p className="small dim">No drafts. Draft with AI on the Triage tab saves replies here.</p>}
      <ul className="itri__list">
        {(list ?? []).map((d) => {
          const k = d.account + d.id
          const sch = scheduleOf(d.id, d.account)
          return (
            <li key={k} className="itri__row mdraft">
              <div className="itri__main">
                <div className="itri__top">
                  <InboxChip account={d.account} />
                  <b className="itri__from">To {d.to || '(no recipient yet)'}</b>
                  <span className="dim small">{agoText(d.date)}</span>
                  {sch && <span className="chip mdraft__when">{sch.autoSend ? '⏰ Sends' : '🔔 Reminder'} {whenText(sch.sendAt)}</span>}
                </div>
                <div className="itri__subject">{d.subject}</div>
                <div className="itri__snip small dim">{d.snippet}</div>
              </div>
              <div className="itri__acts">
                <a className="btn btn--sm" href={draftUrl(d.messageId, d.account)} target="_blank" rel="noreferrer" title="Open the draft in Gmail to edit it">
                  ✏ Open in Gmail
                </a>
                <button className={`btn btn--sm ${open === k ? 'is-on' : ''}`} onClick={() => setOpen(open === k ? null : k)} title={sch ? 'Change when it goes' : 'Send it later, or be reminded to'}>
                  ⏰ {sch ? 'Reschedule' : 'Schedule send'}
                </button>
                <button className="btn btn--sm" onClick={() => void sendNow(d)} title="Send this draft now">
                  📤 Send now
                </button>
              </div>
              {rowErr[k] && <p className="widget__error small">{rowErr[k]}</p>}
              {open === k && (
                <ScheduleSend
                  noAuto={providerOf(d.account) === 'outlook'}
                  initial={sch ? new Date(sch.sendAt) : undefined}
                  onCancel={() => setOpen(null)}
                  onSchedule={async (at, auto) => {
                    if (auto && d.account !== 'primary' && !canChange(d.account)) await allowChanges(d.account)
                    scheduleDraft({ account: d.account, draftId: d.id, messageId: d.messageId, threadId: d.threadId, subject: d.subject, recipients: d.to }, at, auto)
                    setOpen(null)
                    nav.toast(auto ? `“${d.subject}” sends ${whenText(at.toISOString())}` : `You’ll be reminded to send “${d.subject}” ${whenText(at.toISOString())}`)
                  }}
                />
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ScheduledRow({ m }: { m: ScheduledMail }) {
  const nav = useNav()
  const [edit, setEdit] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const waiting = m.status === 'scheduled'
  const due = Date.parse(m.sendAt) <= Date.now()
  return (
    <li className={`itri__row mdraft is-${m.status}`}>
      <div className="itri__main">
        <div className="itri__top">
          <InboxChip account={m.account} />
          <b className="itri__from">To {m.recipients || '(no recipient)'}</b>
          <span className={`chip mdraft__when ${m.status === 'failed' ? 'is-bad' : ''}`}>
            {m.status === 'sent'
              ? `✓ Sent ${m.sentAt ? whenText(m.sentAt) : ''}`
              : m.status === 'sending'
                ? '📤 Sending…'
                : m.status === 'failed'
                  ? '⚠ Not sent'
                  : m.autoSend
                    ? `⏰ ${due ? 'Due' : 'Sends'} ${whenText(m.sendAt)}`
                    : `🔔 Reminder ${whenText(m.sendAt)}`}
          </span>
        </div>
        <div className="itri__subject">{m.subject || '(no subject)'}</div>
        {m.error && m.status === 'failed' && <div className="small widget__error">{m.error}</div>}
      </div>
      {(waiting || m.status === 'failed') && (
        <div className="itri__acts">
          {waiting && providerOf(m.account) !== 'outlook' && (
            <label className="ssend__toggle small" title="On: Nexus sends it at that time. Off: you get a notification with a link to the draft, and send it yourself.">
              <input type="checkbox" role="switch" checked={m.autoSend} onChange={(e) => setAutoSend(m.id, e.target.checked)} /> Send automatically
            </label>
          )}
          <button className={`btn btn--sm ${edit ? 'is-on' : ''}`} onClick={() => setEdit(!edit)} title="Change when it goes">
            🕑 Change time
          </button>
          <button
            className="btn btn--sm"
            title="Send it now"
            onClick={async () => {
              if (!window.confirm(`Send “${m.subject}” now?`)) return
              setErr(null)
              try {
                if (m.account !== 'primary' && !canChange(m.account)) await allowChanges(m.account)
                await sendScheduledNow(m.id)
                nav.toast(`Sent “${m.subject}”`)
              } catch (e) {
                setErr(errText(e))
              }
            }}
          >
            📤 Send now
          </button>
          <a className="btn btn--sm" href={draftUrl(m.messageId ?? '', m.account)} target="_blank" rel="noreferrer" title="Open the draft in Gmail">
            ✏ Open draft
          </a>
          <button className="btn btn--sm" onClick={() => cancelScheduled(m.id)} title="Don’t send it; the draft stays in Gmail">
            ✕ Cancel send
          </button>
        </div>
      )}
      {err && <p className="widget__error small">{err}</p>}
      {edit && (
        <ScheduleSend
          initial={new Date(Math.max(Date.parse(m.sendAt), Date.now() + 3600_000))}
          onCancel={() => setEdit(false)}
          onSchedule={(at, auto) => {
            rescheduleMail(m.id, at)
            if (auto !== m.autoSend) setAutoSend(m.id, auto)
            setEdit(false)
          }}
        />
      )}
    </li>
  )
}

/** Emails set to go at a time: with automatic send on or off. */
export function ScheduledTab() {
  const p = usePlanner()
  const [showSent, setShowSent] = useState(false)
  const all = p.list('scheduledMail')
  const waiting = all.filter((m) => m.status === 'scheduled' || m.status === 'sending' || m.status === 'failed').sort((a, b) => a.sendAt.localeCompare(b.sendAt))
  const sent = all
    .filter((m) => m.status === 'sent' && Date.parse(m.sentAt ?? m.sendAt) > Date.now() - 30 * 86_400_000)
    .sort((a, b) => (b.sentAt ?? b.sendAt).localeCompare(a.sentAt ?? a.sendAt))
  return (
    <section className="mdrafts2">
      <p className="small dim">
        {serverSends()
          ? 'With “Send automatically” on, Nexus sends the draft from its inbox at that time, even with the app closed. Off: you get a notification with a link to the draft instead.'
          : 'With “Send automatically” on, this browser sends the draft at that time while Nexus is open. Sign in to sync (Settings) so the server sends it even when the app is closed.'}
      </p>
      {waiting.length === 0 ? (
        <p className="small dim">Nothing scheduled. Use ⏰ Schedule send on a draft, or in Draft with AI.</p>
      ) : (
        <ul className="itri__list">
          {waiting.map((m) => (
            <ScheduledRow key={m.id} m={m} />
          ))}
        </ul>
      )}
      {sent.length > 0 && (
        <>
          <button className="hfold__bar email__otherbar" onClick={() => setShowSent(!showSent)} aria-expanded={showSent}>
            <span>{showSent ? '▾' : '▸'}</span> ✓ Sent in the last 30 days <span className="dim">· {sent.length}</span>
          </button>
          {showSent && (
            <ul className="itri__list">
              {sent.map((m) => (
                <ScheduledRow key={m.id} m={m} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export const scheduledCount = (list: ScheduledMail[]) => list.filter((m) => m.status === 'scheduled' || m.status === 'sending' || m.status === 'failed').length
