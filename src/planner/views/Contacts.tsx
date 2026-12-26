import { useState } from 'react'
import { store, usePlanner } from '../store'
import { compareUrgency, ensureContact } from '../actions'
import { searchThreads, googleMock } from '../google'
import { composeUrl } from '../components/TaskPanel'
import { TaskRow } from '../components/TaskRow'
import { Card, Empty, InlineText, ProjectDot, Segmented, useAsync, useNav } from '../ui'
import type { Contact, Project, Task, Workstream } from '../types'

function LastEmailed({ contact }: { contact: Contact }) {
  const email = contact.emails[0]
  const res = useAsync(
    () => (email && !googleMock() ? searchThreads(`from:${email} OR to:${email}`, 1) : Promise.resolve([])),
    [email],
  )
  if (!email || googleMock()) return null
  if (res.loading) return <span className="small dim">…</span>
  const last = res.data?.[0]
  if (!last) return <span className="small dim">No emails found</span>
  return (
    <a className="small" href={last.url} target="_blank" rel="noreferrer" title={last.subject}>
      Last email {new Date(last.date).toLocaleDateString()}
    </a>
  )
}

type ContactView = 'cards' | 'list' | 'project' | 'workstream'
const VIEW_KEY = 'nexus.planner.contactsView.v1'

/** Details, actions and tasks for one person; shared by every view. */
function ContactDetail({ c, tasks }: { c: Contact; tasks: Task[] }) {
  const set = (ch: Partial<Contact>) => store.patch('contacts', c.id, ch, 'Updated contact')
  return (
    <>
      <div className="fields">
        <label>
          Emails (comma separated)
          <input defaultValue={c.emails.join(', ')} onBlur={(e) => set({ emails: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
        </label>
        <label>
          Phone
          <input defaultValue={c.phone} onBlur={(e) => set({ phone: e.target.value })} />
        </label>
        <label>
          Company
          <input defaultValue={c.company} onBlur={(e) => set({ company: e.target.value })} />
        </label>
        <label>
          Role
          <input defaultValue={c.role} onBlur={(e) => set({ role: e.target.value })} />
        </label>
      </div>
      <InlineText multiline className="notes" value={c.notes} placeholder="Notes about this person" onSave={(v) => set({ notes: v })} />
      <div className="row wrap">
        {c.emails[0] && (
          <a className="btn btn--sm" href={composeUrl(c.emails.slice(0, 1), '')} target="_blank" rel="noreferrer">
            ✉ Draft email
          </a>
        )}
        {c.phone && (
          <a className="btn btn--sm" href={`tel:${c.phone}`}>
            📞 Call
          </a>
        )}
        <button
          className="btn btn--sm btn--danger"
          onClick={() => {
            if (!confirm(`Delete ${c.name}? They are removed from ${tasks.length} tasks.`)) return
            store.transact(`Deleted ${c.name}`, () => {
              for (const t of tasks) store.patch('tasks', t.id, { contactIds: t.contactIds.filter((x) => x !== c.id) })
              store.remove('contacts', c.id)
            })
          }}
        >
          Delete
        </button>
      </div>
      <div className="panel-sub">Tasks</div>
      {tasks.length ? tasks.map((t) => <TaskRow key={t.id} task={t} showProject />) : <p className="small dim">Not on any task yet.</p>}
    </>
  )
}

/** One person as a compact row; tap to open their details underneath. */
function ContactLine({
  c,
  tasks,
  open,
  onToggle,
  projects,
  extra,
}: {
  c: Contact
  tasks: Task[]
  open: boolean
  onToggle: () => void
  projects?: Project[]
  extra?: React.ReactNode
}) {
  const nav = useNav()
  const openCount = tasks.filter((t) => t.status !== 'done').length
  return (
    <div className={`clist__item ${open ? 'is-open' : ''}`}>
      <div className="clist__row" role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onToggle())}>
        <span className="contactrow__avatar">{c.name.slice(0, 1).toUpperCase()}</span>
        <span className="clist__who">
          <b>{c.name}</b>
          <span className="small dim">{[c.role, c.company].filter(Boolean).join(' · ') || '\u00a0'}</span>
        </span>
        <span className="clist__email small">
          {c.emails[0] ? (
            <a href={`mailto:${c.emails[0]}`} onClick={(e) => e.stopPropagation()}>
              {c.emails[0]}
            </a>
          ) : (
            <span className="dim">No email</span>
          )}
        </span>
        <span className="clist__phone small">{c.phone ? <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()}>{c.phone}</a> : <span className="dim">—</span>}</span>
        {projects && (
          <span className="clist__projects">
            {projects.slice(0, 3).map((pr) => (
              <button
                key={pr.id}
                className="clist__proj"
                onClick={(e) => {
                  e.stopPropagation()
                  nav.go({ name: 'project', id: pr.id })
                }}
                title={`Open ${pr.name}`}
              >
                <ProjectDot project={pr} size={8} /> {pr.name}
              </button>
            ))}
            {projects.length > 3 && <span className="small dim">+{projects.length - 3}</span>}
          </span>
        )}
        {extra}
        <span className={`chip ${openCount ? '' : 'dim'}`}>{openCount} open</span>
        <span className="clist__chev" aria-hidden>
          {open ? '▾' : '▸'}
        </span>
      </div>
      {open && (
        <div className="clist__detail">
          <ContactDetail c={c} tasks={tasks} />
        </div>
      )}
    </div>
  )
}

export function Contacts() {
  const p = usePlanner()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [view, setViewState] = useState<ContactView>(() => (localStorage.getItem(VIEW_KEY) as ContactView) || 'cards')
  const setView = (v: ContactView) => {
    setViewState(v)
    localStorage.setItem(VIEW_KEY, v)
  }
  const contacts = p
    .list('contacts')
    .filter((c) => !q || (c.name + ' ' + c.emails.join(' ') + ' ' + c.company + ' ' + c.role).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
  const allTasks = p.list('tasks')
  const tasksOf = (id: string) => allTasks.filter((t) => t.contactIds.includes(id)).sort(compareUrgency)
  const projectsById = new Map(p.list('projects').map((x) => [x.id, x]))
  const projectsOf = (tasks: Task[]) =>
    [...new Set(tasks.map((t) => t.projectId).filter(Boolean) as string[])].map((id) => projectsById.get(id)).filter(Boolean) as Project[]
  const toggle = (id: string) => setOpen(open === id ? null : id)
  const line = (c: Contact, tasks: Task[], key: string, opts: { projects?: Project[]; extra?: React.ReactNode } = {}) => (
    <ContactLine key={key} c={c} tasks={tasks} open={open === key} onToggle={() => toggle(key)} {...opts} />
  )

  // Groups for the project and workstream views. A person shows under every
  // project/workstream they have a task in; the counts there are for that group.
  const groupBy = (keyOf: (t: Task) => string | null) => {
    const groups = new Map<string, Map<string, Task[]>>()
    const loose: Contact[] = []
    for (const c of contacts) {
      const ts = tasksOf(c.id)
      let placed = false
      for (const t of ts) {
        const k = keyOf(t)
        if (!k) continue
        placed = true
        if (!groups.has(k)) groups.set(k, new Map())
        const g = groups.get(k)!
        if (!g.has(c.id)) g.set(c.id, [])
        g.get(c.id)!.push(t)
      }
      if (!placed) loose.push(c)
    }
    return { groups, loose }
  }
  const byId = new Map(contacts.map((c) => [c.id, c]))
  const projectOrder = (a: Project, b: Project) => a.name.localeCompare(b.name)

  let body: React.ReactNode
  if (view === 'cards') {
    body = (
      <div className="contactgrid">
        {contacts.map((c) => {
          const tasks = tasksOf(c.id)
          const openTasks = tasks.filter((t) => t.status !== 'done')
          const isOpen = open === c.id
          const set = (ch: Partial<Contact>) => store.patch('contacts', c.id, ch, 'Updated contact')
          return (
            <Card
              key={c.id}
              className={isOpen ? 'span-2' : ''}
              title={
                <span className="row">
                  <span className="contactrow__avatar">{c.name.slice(0, 1).toUpperCase()}</span>
                  <InlineText value={c.name} onSave={(v) => v && set({ name: v })} />
                </span>
              }
              actions={
                <>
                  <span className="chip">{openTasks.length} open</span>
                  <button className="btn btn--sm" onClick={() => toggle(c.id)}>
                    {isOpen ? 'Close' : 'Open'}
                  </button>
                </>
              }
            >
              <div className="small dim">{[c.emails.join(', '), c.phone, c.company, c.role].filter(Boolean).join(' · ') || 'No details yet'}</div>
              <LastEmailed contact={c} />
              {isOpen && <ContactDetail c={c} tasks={tasks} />}
            </Card>
          )
        })}
      </div>
    )
  } else if (view === 'list') {
    body = (
      <div className="clist">
        <div className="clist__headrow small dim">
          <span />
          <span>Name</span>
          <span>Email</span>
          <span>Phone</span>
          <span>Projects</span>
          <span>Tasks</span>
          <span />
        </div>
        {contacts.map((c) => {
          const ts = tasksOf(c.id)
          return line(c, ts, c.id, { projects: projectsOf(ts) })
        })}
      </div>
    )
  } else if (view === 'project') {
    const { groups, loose } = groupBy((t) => t.projectId)
    const projects = [...groups.keys()].map((id) => projectsById.get(id)).filter(Boolean) as Project[]
    body = (
      <>
        {projects.sort(projectOrder).map((pr) => {
          const g = groups.get(pr.id)!
          return (
            <section key={pr.id} className="cgroup" style={{ ['--pc' as string]: pr.color }}>
              <header className="cgroup__head">
                <ProjectDot project={pr} /> <b>{pr.name}</b>
                <span className="small dim">
                  {g.size} {g.size === 1 ? 'person' : 'people'}
                </span>
              </header>
              <div className="clist">{[...g.entries()].map(([cid, ts]) => line(byId.get(cid)!, ts.sort(compareUrgency), `${pr.id}:${cid}`))}</div>
            </section>
          )
        })}
        {loose.length > 0 && (
          <section className="cgroup">
            <header className="cgroup__head">
              <b>Not on a project</b>
              <span className="small dim">{loose.length}</span>
            </header>
            <div className="clist">{loose.map((c) => line(c, tasksOf(c.id), `none:${c.id}`))}</div>
          </section>
        )}
      </>
    )
  } else {
    const { groups, loose } = groupBy((t) => t.workstreamId ?? (t.projectId ? `p:${t.projectId}` : null))
    const wsById = new Map(p.list('workstreams').map((w) => [w.id, w]))
    const byProject = new Map<string, { ws: Workstream | null; key: string }[]>()
    for (const k of groups.keys()) {
      const ws = k.startsWith('p:') ? null : wsById.get(k) ?? null
      const pid = ws ? ws.projectId : k.slice(2)
      if (!projectsById.has(pid)) continue
      if (!byProject.has(pid)) byProject.set(pid, [])
      byProject.get(pid)!.push({ ws, key: k })
    }
    const projects = [...byProject.keys()].map((id) => projectsById.get(id)!).sort(projectOrder)
    body = (
      <>
        {projects.map((pr) => (
          <section key={pr.id} className="cgroup" style={{ ['--pc' as string]: pr.color }}>
            <header className="cgroup__head">
              <ProjectDot project={pr} /> <b>{pr.name}</b>
            </header>
            {byProject
              .get(pr.id)!
              .sort((a, b) => (a.ws ? a.ws.name : '\uffff').localeCompare(b.ws ? b.ws.name : '\uffff'))
              .map(({ ws, key }) => {
                const g = groups.get(key)!
                return (
                  <div key={key} className="cgroup__ws" style={ws?.color ? { ['--wc' as string]: ws.color } : undefined}>
                    <div className="cgroup__wshead">
                      {ws ? `${ws.icon ?? '🧭'} ${ws.name}` : '📌 No workstream'}
                      <span className="small dim"> · {g.size}</span>
                    </div>
                    <div className="clist">{[...g.entries()].map(([cid, ts]) => line(byId.get(cid)!, ts.sort(compareUrgency), `${key}:${cid}`))}</div>
                  </div>
                )
              })}
          </section>
        ))}
        {loose.length > 0 && (
          <section className="cgroup">
            <header className="cgroup__head">
              <b>Not on a workstream</b>
              <span className="small dim">{loose.length}</span>
            </header>
            <div className="clist">{loose.map((c) => line(c, tasksOf(c.id), `none:${c.id}`))}</div>
          </section>
        )}
      </>
    )
  }

  return (
    <div className="view">
      <div className="view__head">
        <h2>Contacts</h2>
        <input className="search" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
        <input
          placeholder="+ New contact name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && name.trim()) {
              const c = ensureContact(name.trim())
              setName('')
              setOpen(view === 'cards' || view === 'list' ? c.id : `none:${c.id}`)
            }
          }}
        />
      </div>
      <div className="row wrap contacts__bar">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'cards', label: '▦ Cards' },
            { value: 'list', label: '☰ List' },
            { value: 'project', label: '📁 By project' },
            { value: 'workstream', label: '🧭 By workstream' },
          ]}
        />
        <span className="small dim">
          {contacts.length} {contacts.length === 1 ? 'person' : 'people'}
        </span>
      </div>
      {contacts.length === 0 ? (
        <Empty icon="👤" title={q ? 'Nobody matches' : 'No contacts yet'}>
          {q ? 'Try another name, email or company.' : <>Add people to tasks with <code>+Name</code> in quick add, or link an email and add its sender.</>}
        </Empty>
      ) : (
        body
      )}
    </div>
  )
}
