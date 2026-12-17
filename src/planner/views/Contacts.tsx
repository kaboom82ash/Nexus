import { useState } from 'react'
import { store, usePlanner } from '../store'
import { compareUrgency, ensureContact } from '../actions'
import { searchThreads, googleMock } from '../google'
import { composeUrl } from '../components/TaskPanel'
import { TaskRow } from '../components/TaskRow'
import { Card, Empty, InlineText, useAsync } from '../ui'
import type { Contact } from '../types'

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

export function Contacts() {
  const p = usePlanner()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const contacts = p
    .list('contacts')
    .filter((c) => !q || (c.name + ' ' + c.emails.join(' ') + ' ' + c.company).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
  const tasksOf = (id: string) => p.list('tasks').filter((t) => t.contactIds.includes(id)).sort(compareUrgency)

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
              setOpen(c.id)
            }
          }}
        />
      </div>
      {contacts.length === 0 && (
        <Empty icon="👤" title="No contacts yet">
          Add people to tasks with <code>+Name</code> in quick add, or link an email and add its sender.
        </Empty>
      )}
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
                  <button className="btn btn--sm" onClick={() => setOpen(isOpen ? null : c.id)}>
                    {isOpen ? 'Close' : 'Open'}
                  </button>
                </>
              }
            >
              <div className="small dim">
                {[c.emails.join(', '), c.phone, c.company, c.role].filter(Boolean).join(' · ') || 'No details yet'}
              </div>
              <LastEmailed contact={c} />
              {isOpen && (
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
                  <div className="row">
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
                  {tasks.map((t) => (
                    <TaskRow key={t.id} task={t} showProject />
                  ))}
                </>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
