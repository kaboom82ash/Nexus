import { Fragment } from 'react'
import { store, usePlanner } from '../store'
import { useNav, type View } from '../ui'

const LABELS: Partial<Record<View['name'], string>> = {
  today: 'Today',
  now: 'Now',
  week: 'This week',
  master: 'Master list',
  calendar: 'Calendar',
  routines: 'Routines',
  contacts: 'Contacts',
  settings: 'Settings',
  timeline: 'Timeline',
  exchange: 'Import & export',
  notifications: 'Notifications',
  triage: 'Triage',
  review: 'Weekly review',
  assistant: 'Assistant',
  inbox: 'Email',
  bookmarks: 'Bookmarks',
  files: 'Files',
  meetings: 'Meetings',
  utilities: 'Media & feeds',
  digest: 'Digest',
  aispend: 'AI spend',
}

type Crumb = { label: string; view?: View; task?: boolean }

/** The trail under the Nexus header: Dashboard › area › project › workstream › task. */
export function Breadcrumbs() {
  usePlanner()
  const nav = useNav()
  const v = nav.view
  const ncrumbs: Crumb[] = [{ label: 'Dashboard', view: { name: 'home' } }]
  const addProject = (projectId: string | null | undefined) => {
    const pr = projectId ? store.get('projects', projectId) : undefined
    if (!pr) return
    const chain = []
    let cur: typeof pr | undefined = pr
    for (let i = 0; cur && i < 20; i++) {
      chain.unshift(cur)
      cur = cur.parentId ? store.get('projects', cur.parentId) : undefined
    }
    const area = chain[0]?.areaId ? store.get('areas', chain[0].areaId) : undefined
    if (area) ncrumbs.push({ label: `${area.icon || '🗂'} ${area.name}`, view: { name: 'area', id: area.id } })
    for (const x of chain) ncrumbs.push({ label: `${x.icon ? `${x.icon} ` : ''}${x.name}`, view: { name: 'project', id: x.id } })
  }
  const task = nav.taskId ? store.get('tasks', nav.taskId) : undefined
  if (v.name === 'project') addProject(v.id)
  else if (v.name === 'workstream') {
    const ws = store.get('workstreams', v.id)
    addProject(ws?.projectId)
    if (ws) ncrumbs.push({ label: ws.name, view: v })
  } else if (v.name === 'area') {
    const a = store.get('areas', v.id)
    if (a) ncrumbs.push({ label: `${a.icon || '🗂'} ${a.name}`, view: v })
  } else if (v.name !== 'home') ncrumbs.push({ label: LABELS[v.name] ?? v.name, view: v })
  if (task) {
    // A task open beside a page that isn't its own: show where it lives too.
    const onOwnPage = (v.name === 'project' && v.id === task.projectId) || (v.name === 'workstream' && v.id === task.workstreamId)
    if (!onOwnPage && (v.name === 'project' || v.name === 'workstream' || v.name === 'home')) {
      ncrumbs.length = 1
      addProject(task.projectId)
      const ws = task.workstreamId ? store.get('workstreams', task.workstreamId) : undefined
      if (ws) ncrumbs.push({ label: ws.name, view: { name: 'workstream', id: ws.id } })
    } else if (v.name === 'project' && task.workstreamId) {
      const ws = store.get('workstreams', task.workstreamId)
      if (ws) ncrumbs.push({ label: ws.name, view: { name: 'workstream', id: ws.id } })
    }
    ncrumbs.push({ label: task.title || 'Task', task: true })
  }
  return (
    <nav className="ncrumbs noprint" aria-label="Breadcrumb">
      {ncrumbs.map((c, i) => {
        const last = i === ncrumbs.length - 1
        return (
          <Fragment key={i}>
            {i > 0 && <span className="ncrumbs__sep" aria-hidden>›</span>}
            {last || !c.view ? (
              <span className={`ncrumbs__item ${last ? 'is-here' : ''}`} aria-current={last ? 'page' : undefined}>
                {c.label}
              </span>
            ) : (
              <button className="ncrumbs__item ncrumbs__link" onClick={() => nav.go(c.view!)}>
                {c.label}
              </button>
            )}
          </Fragment>
        )
      })}
    </nav>
  )
}
