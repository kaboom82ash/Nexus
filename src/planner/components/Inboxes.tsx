import { usePlanner } from '../store'
import { PRIMARY, accountColor, accountLabel, inboxesFor, linkProject, useMailAccounts } from '../mailAccounts'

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

/** Toggle which inboxes a project's email comes from. Hidden with only the main inbox. */
export function ProjectInboxes({ projectId }: { projectId: string }) {
  usePlanner()
  const list = useMailAccounts()
  if (!list.length) return null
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
