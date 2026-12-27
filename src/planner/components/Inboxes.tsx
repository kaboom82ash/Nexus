import { usePlanner } from '../store'
import { PRIMARY, accountColor, accountLabel, groupByInbox, inboxesFor, linkProject, useMailAccounts } from '../mailAccounts'

/** Which inbox a thread came from; shown only once there is more than one inbox. */
export function InboxBadge({ account }: { account?: string }) {
  const list = useMailAccounts()
  if (!list.length) return null
  const color = accountColor(account)
  return (
    <span className="inboxbadge" style={{ color, borderColor: color }} title={account ?? 'Main Google sign-in'}>
      ✉ {accountLabel(account)}
    </span>
  )
}

/** Toggle which inboxes a project's email comes from. Hidden with only the main inbox unless `always`. */
export function ProjectInboxes({ projectId, always }: { projectId: string; always?: boolean }) {
  usePlanner()
  const list = useMailAccounts()
  if (!list.length)
    return always ? <span className="small dim">Only your main Google inbox is connected. Add more inboxes in Settings → Email inboxes.</span> : null
  const on = inboxesFor(projectId)
  const all = [PRIMARY, ...list.map((a) => a.email)]
  return (
    <div className="mtags" role="group" aria-label="Inboxes for this project">
      <span className="small dim">Inboxes:</span>
      {all.map((id) => {
        const active = on.includes(id)
        const color = accountColor(id)
        return (
          <button
            key={id}
            className={`mtag ${active ? 'is-on' : ''}`}
            style={active ? { borderColor: color, color } : undefined}
            aria-pressed={active}
            title={id === PRIMARY ? 'Main Google sign-in' : id}
            onClick={() => linkProject(projectId, id, !active)}
          >
            ✉ {accountLabel(id)}
          </button>
        )
      })}
    </div>
  )
}

/** Which inboxes a project reads, as badges (change them in the header's setup). */
export function InboxSummary({ projectId }: { projectId: string }) {
  usePlanner()
  const list = useMailAccounts()
  if (!list.length) return null
  return (
    <div className="small dim inboxsum">
      Inboxes: {inboxesFor(projectId).map((id) => <InboxBadge key={id} account={id} />)} <span>· change in the project header’s Style &amp; setup</span>
    </div>
  )
}

/** A heading for one inbox's part of a list. */
export function InboxHead({ account, count, extra }: { account: string; count: number; extra?: React.ReactNode }) {
  const color = accountColor(account)
  return (
    <div className="inboxhead" style={{ ['--ic' as string]: color }}>
      <span className="inboxacct__dot" style={{ background: color }} />
      <b>{accountLabel(account)}</b>
      <span className="small dim">{account === PRIMARY ? 'main inbox' : account}</span>
      <span className="small dim">· {count}</span>
      {extra}
    </div>
  )
}

/** Renders a list split into inbox sections when it spans more than one inbox. */
export function ByInbox<T>({ items, inboxOf, render }: { items: T[]; inboxOf: (t: T) => string | undefined; render: (part: T[]) => React.ReactNode }) {
  useMailAccounts()
  const groups = groupByInbox(items, inboxOf)
  if (groups.length < 2) return <>{render(items)}</>
  return (
    <>
      {groups.map((g) => (
        <div key={g.account} className="inboxsec">
          <InboxHead account={g.account} count={g.items.length} />
          {render(g.items)}
        </div>
      ))}
    </>
  )
}
