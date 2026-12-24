import { useState } from 'react'
import { store, usePlanner } from '../store'
import { useNav, Card } from '../ui'
import type { Project, RoutineItem, Template } from '../types'
import {
  createFromTemplate,
  describeProjectTemplate,
  routineFromTemplate,
  saveProjectTemplate,
  saveRoutineTemplate,
  templatesOf,
} from '../templates'

/** "From template…" next to "+ Project": makes a project from a saved setup. */
export function NewFromTemplate({ name, extra, onMade }: { name: string; extra?: Partial<Project>; onMade?: () => void }) {
  usePlanner()
  const nav = useNav()
  const list = templatesOf('project')
  if (!list.length) return null
  return (
    <select
      className="tpl__pick"
      value=""
      title="Set up a new project from a template: workstreams, routines, work time, email scan and folders"
      aria-label="New project from a template"
      onChange={(e) => {
        const t = store.get('templates', e.target.value)
        if (!t) return
        const nm = name.trim() || prompt(`Name for the new project (from “${t.name}”)`, t.name)?.trim()
        if (!nm) return
        const pr = createFromTemplate(t, nm, extra)
        onMade?.()
        nav.toast(`Set up ${pr.name} from “${t.name}”`)
        nav.go({ name: 'project', id: pr.id })
      }}
    >
      <option value="">📐 From template…</option>
      {list.map((t) => (
        <option key={t.id} value={t.id}>
          {t.icon} {t.name}
        </option>
      ))}
    </select>
  )
}

/** In a project's Style & setup: save its setup as a template. */
export function SaveTemplateRow({ project }: { project: Project }) {
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [withTasks, setWithTasks] = useState(false)
  if (!open)
    return (
      <div className="pstyle__row">
        <span className="pstyle__label">Template</span>
        <button className="btn btn--sm" onClick={() => { setName(`${project.name} setup`); setOpen(true) }}>
          📐 Save as template
        </button>
        <span className="small dim">Reuse its workstreams, routines, work time, email scan and cloud folders for the next client, launch or tax year.</span>
      </div>
    )
  return (
    <div className="pstyle__row tpl__save">
      <span className="pstyle__label">Template</span>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" aria-label="Template name" />
      <label className="small row">
        <input type="checkbox" checked={withTasks} onChange={(e) => setWithTasks(e.target.checked)} /> Include open tasks as a starter checklist
      </label>
      <button
        className="btn btn--sm btn--primary"
        disabled={!name.trim()}
        onClick={() => {
          saveProjectTemplate(project.id, name.trim(), '', withTasks)
          setOpen(false)
          nav.toast(`Saved the template “${name.trim()}”. Use “From template…” next to + Project.`)
        }}
      >
        Save
      </button>
      <button className="btn btn--sm btn--ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  )
}

/** In the routine dialog: save this routine (worksheet included) as a template. */
export function SaveRoutineTemplate({ item }: { item: RoutineItem }) {
  const nav = useNav()
  return (
    <button
      className="btn btn--sm btn--ghost"
      title="Save this routine, with its prompt and worksheet, to add to other projects"
      onClick={() => {
        const t = saveRoutineTemplate(item)
        nav.toast(`Saved the routine template “${t.name}”`)
      }}
    >
      📐 Save as template
    </button>
  )
}

/** On a routine list: add a routine from a template. */
export function AddRoutineFromTemplate({ projectId, workstreamId }: { projectId: string | null; workstreamId?: string | null }) {
  usePlanner()
  const nav = useNav()
  const list = templatesOf('routine')
  if (!list.length) return null
  return (
    <select
      className="tpl__pick tpl__pick--sm"
      value=""
      aria-label="Add a routine from a template"
      onChange={(e) => {
        const t = store.get('templates', e.target.value)
        if (!t) return
        const r = routineFromTemplate(t, projectId, workstreamId ?? null)
        nav.toast(`Added the routine ${r.title}`)
      }}
    >
      <option value="">📐 Routine from template…</option>
      {list.map((t) => (
        <option key={t.id} value={t.id}>
          {t.icon} {t.name}
        </option>
      ))}
    </select>
  )
}

function TemplateRow({ t }: { t: Template }) {
  return (
    <li className="tpl__row">
      <span className="tpl__icon">{t.icon}</span>
      <span className="grow">
        <b>{t.name}</b>
        <span className="small dim"> · {t.kind === 'project' ? describeProjectTemplate(t) || 'empty' : t.description}</span>
      </span>
      <button
        className="btn btn--sm btn--ghost"
        onClick={() => {
          const n = prompt('Rename template', t.name)?.trim()
          if (n) store.patch('templates', t.id, { name: n }, 'Renamed template')
        }}
      >
        Rename
      </button>
      <button
        className="btn btn--sm btn--ghost danger-text"
        onClick={() => confirm(`Delete the template “${t.name}”? Projects made from it are not touched.`) && store.remove('templates', t.id, 'Deleted template')}
      >
        Delete
      </button>
    </li>
  )
}

/** Settings card listing templates. */
export function TemplatesCard() {
  usePlanner()
  const projects = templatesOf('project')
  const routines = templatesOf('routine')
  return (
    <Card title="📐 Templates">
      <p className="small dim">
        Save a project from its <b>Style &amp; setup</b> panel, or a routine from its window. Start new ones with <b>From template…</b> next to
        + Project (Home or an area page) and <b>Routine from template…</b> on the Routines page.
      </p>
      {!projects.length && !routines.length && <p className="small dim">No templates yet.</p>}
      {projects.length > 0 && (
        <>
          <h4>Projects</h4>
          <ul className="tpl__list">{projects.map((t) => <TemplateRow key={t.id} t={t} />)}</ul>
        </>
      )}
      {routines.length > 0 && (
        <>
          <h4>Routines</h4>
          <ul className="tpl__list">{routines.map((t) => <TemplateRow key={t.id} t={t} />)}</ul>
        </>
      )}
    </Card>
  )
}
