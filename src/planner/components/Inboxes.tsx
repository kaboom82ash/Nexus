import { usePlanner } from '../store'
import { PRIMARY, accountColor, accountLabel, groupByInbox, inboxesFor, linkProject, useMailAccounts } from '../mailAccounts'
import { ProviderLogo } from './ProviderLogo'

/** Which inbox a thread came from; shown only once there is more than one inbox. */
export function InboxBadge({ account, always }: { account?: string; always?: boolean }) {
  const list = useMailAccounts()
  if (!list.length && !always) return null
  const color = accountColor(account)
  return (
    <span className="inboxbadge" style={{ color, borderColor: color }} title={account ?? 'Main Google sign-in'}>
      <ProviderLogo account={account} size={12} /> {accountLabel(account)}
    </span>
  )
}

/** Toggle which inboxes a project's email comes from. Every inbox, the main one too, must be assigned. */
export function ProjectInboxes({ projectId }: { projectId: string; always?: boolean }) {
  usePlanner()
  const list = useMailAccounts()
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
            <ProviderLogo account={id} /> {accountLabel(id)}
          </button>
        )
      })}
      {on.length === 0 && <span className="small dim">None assigned: this project shows no email until you pick an inbox.</span>}
    </div>
  )
}

/** Which inboxes a project reads, as badges (change them in the header's setup). */
export function InboxSummary({ projectId }: { projectId: string }) {
  usePlanner()
  useMailAccounts()
  const ids = inboxesFor(projectId)
  return (
    <div className="small dim inboxsum">
      Inboxes: {ids.length ? ids.map((id) => <InboxBadge key={id} account={id} always />) : <b>none assigned</b>} <span>· change in the project header’s Style &amp; setup</span>
    </div>
  )
}

/** A heading for one inbox's part of a list. */
export function InboxHead({ account, count, extra }: { account: string; count: number; extra?: React.ReactNode }) {
  const color = accountColor(account)
  return (
    <div className="inboxhead" style={{ ['--ic' as string]: color }}>
      <span className="inboxacct__dot" style={{ background: color }} />
      <ProviderLogo account={account} />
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
