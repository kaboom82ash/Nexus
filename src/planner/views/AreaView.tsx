import { NewFromTemplate } from '../components/Templates'
import { useState } from 'react'
import { store, usePlanner } from '../store'
import { createProject, sortedProjects } from '../actions'
import { AREA_COLORS, areaIdOf, areaProjects, deleteArea, hoursByProject, setProjectArea } from '../areas'
import { LIGHT_LABEL, agoText, projectFreshness } from '../freshness'
import { projectRoutines, routineProgress } from '../routines'
import { RoutineRings } from '../components/RoutineRings'
import { EmojiIconButton } from '../components/Emoji'
import { Empty, InlineText, ProjectDot, useNav } from '../ui'

/** An area's page: its projects rolled up, and its hours this week against the target. */
export function AreaView({ id }: { id: string }) {
  const p = usePlanner()
  const nav = useNav()
  const area = p.get('areas', id)
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState('')
  if (!area) return <Empty icon="🗂" title="This area was deleted" />
  const projects = areaProjects(id).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
  const hours = hoursByProject()
  const spent = projects.reduce((s, pr) => s + (hours.get(pr.id) ?? 0), 0)
  const target = area.targetHours ?? 0
  const open = p.list('tasks').filter((t) => t.status !== 'done' && projects.some((pr) => pr.id === t.projectId))
  const overdue = open.filter((t) => t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10)).length
  const routines = projects.flatMap((pr) => projectRoutines(pr.id))
  const routinesDue = routines.filter((r) => routineProgress(r).state !== 'done').length
  const others = sortedProjects().filter((pr) => areaIdOf(pr) !== id)
  const set = (changes: Partial<typeof area>, label: string) => store.patch('areas', id, changes, label)
  const r1 = (n: number) => Math.round(n * 10) / 10

  return (
    <div className="view area" style={{ ['--ac' as string]: area.color }}>
      <div className="area__head">
        <EmojiIconButton value={area.icon} label={area.name} size="lg" onPick={(e) => set({ icon: e ?? '' }, 'Changed area icon')} />
        <h2 className="area__title">
          <InlineText value={area.name} onSave={(v) => v && set({ name: v }, 'Renamed area')} />
        </h2>
        <div className="area__colors" role="group" aria-label="Area colour">
          {AREA_COLORS.map((c) => (
            <button key={c} className={`area__color ${area.color === c ? 'is-on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => set({ color: c }, 'Changed area colour')} />
          ))}
        </div>
        <button
          className="btn btn--sm btn--ghost"
          onClick={() => {
            if (!confirm(`Delete the area “${area.name}”? Its projects stay; they just leave the area.`)) return
            deleteArea(id)
            nav.go({ name: 'home' })
          }}
        >
          Delete area
        </button>
      </div>

      <div className="area__stats">
        <div className="area__stat">
          <div className="area__num">{r1(spent)}h</div>
          <div className="small dim">spent this week{target ? ` of ${r1(target)}h target` : ''}</div>
          {target > 0 && (
            <div className="area__bar" aria-label={`${Math.round((spent / target) * 100)}% of target`}>
              <span style={{ width: `${Math.min(100, (spent / target) * 100)}%` }} />
            </div>
          )}
          <label className="small row area__target">
            Weekly target{' '}
            <input
              type="number"
              min={0}
              step={0.5}
              value={area.targetHours ?? ''}
              placeholder="hours"
              aria-label="Weekly target hours"
              onChange={(e) => set({ targetHours: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) }, 'Set area target')}
            />
          </label>
        </div>
        <div className="area__stat">
          <div className="area__num">{projects.length}</div>
          <div className="small dim">projects</div>
        </div>
        <div className="area__stat">
          <div className="area__num">{open.length}</div>
          <div className="small dim">open tasks{overdue ? ` · ${overdue} overdue` : ''}</div>
        </div>
        <div className="area__stat">
          <div className="area__num">{routinesDue}</div>
          <div className="small dim">routines due of {routines.length}</div>
        </div>
      </div>

      {projects.length === 0 ? (
        <Empty icon="🗂" title="No projects in this area yet">
          Add one below, or drag a project onto the area’s name in the menu.
        </Empty>
      ) : (
        <ul className="area__list">
          {projects.map((pr) => {
            const fr = projectFreshness(pr.id)
            const h = hours.get(pr.id) ?? 0
            const n = open.filter((t) => t.projectId === pr.id).length
            return (
              <li key={pr.id} className="area__proj">
                <button className="area__projhead linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                  <ProjectDot project={pr} size={12} />
                  <span className="area__projname">
                    {pr.icon ? `${pr.icon} ` : ''}
                    {pr.name}
                  </span>
                  {pr.status !== 'active' && <span className="chip">{pr.status}</span>}
                </button>
                <span className="small dim" title={LIGHT_LABEL[fr.light]}>
                  <i className={`light light--${fr.light}`} /> {fr.lastAt ? `worked ${agoText(fr.lastAt)}` : 'not started'}
                </span>
                <span className="small">{n} open</span>
                <span className="area__projhours small" title="Hours spent this week">
                  <span className="area__mini" aria-hidden>
                    <span style={{ width: `${spent ? (h / spent) * 100 : 0}%`, background: pr.color }} />
                  </span>
                  {r1(h)}h
                </span>
                <div className="area__rings">
                  <RoutineRings projectId={pr.id} color={pr.color} size={26} max={6} />
                </div>
                <button className="icon-btn" title="Take it out of this area" onClick={() => setProjectArea(pr.id, null)}>
                  ✕
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="area__add row wrap">
        <input
          placeholder="New project in this area"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newName.trim()) {
              createProject(newName.trim(), { areaId: id })
              setNewName('')
            }
          }}
        />
        <button
          className="btn btn--sm btn--primary"
          disabled={!newName.trim()}
          onClick={() => {
            createProject(newName.trim(), { areaId: id })
            setNewName('')
          }}
        >
          ＋ Project
        </button>
        <NewFromTemplate name={newName} extra={{ areaId: id }} onMade={() => setNewName('')} />
        {others.length > 0 && (
          <>
            <select value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Move a project into this area">
              <option value="">Move a project here…</option>
              {others.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
            </select>
            <button
              className="btn btn--sm"
              disabled={!adding}
              onClick={() => {
                setProjectArea(adding, id)
                setAdding('')
              }}
            >
              Move here
            </button>
          </>
        )}
      </div>
    </div>
  )
}

