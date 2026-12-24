import { useState } from 'react'
import { projectTree } from '../actions'
import { ProjectDot } from '../ui'
import { usePlanner } from '../store'

/** A filter remembered per page: '' = every project, otherwise a project id. */
export function useProjectFilter(key: string): [string, (v: string) => void] {
  const storeKey = `nexus.planner.filter.${key}`
  const [v, setV] = useState(() => localStorage.getItem(storeKey) ?? '')
  return [
    v,
    (next: string) => {
      setV(next)
      if (next) localStorage.setItem(storeKey, next)
      else localStorage.removeItem(storeKey)
    },
  ]
}

/** Chips: All, then each active project with how many items it has here. */
export function ProjectFilterChips({ value, onChange, counts, extra }: { value: string; onChange: (v: string) => void; counts: Record<string, number>; extra?: { value: string; label: string; count: number }[] }) {
  usePlanner()
  const total = Object.values(counts).reduce((s, n) => s + n, 0) + (extra ?? []).reduce((s, x) => s + x.count, 0)
  const projects = projectTree((x) => x.status === 'active' || !!counts[x.id])
  return (
    <div className="rfilter" role="group" aria-label="Filter by project">
      <button className={`rfilter__chip ${value === '' ? 'is-on' : ''}`} aria-pressed={value === ''} onClick={() => onChange('')}>
        All <span className="rfilter__n">{total}</span>
      </button>
      {extra?.map((x) => (
        <button key={x.value} className={`rfilter__chip ${value === x.value ? 'is-on' : ''}`} aria-pressed={value === x.value} onClick={() => onChange(x.value)}>
          {x.label} <span className="rfilter__n">{x.count}</span>
        </button>
      ))}
      {projects.map(({ project: pr }) => (
        <button
          key={pr.id}
          className={`rfilter__chip ${value === pr.id ? 'is-on' : ''} ${counts[pr.id] ? '' : 'is-empty'}`}
          aria-pressed={value === pr.id}
          style={{ ['--pc' as string]: pr.color }}
          onClick={() => onChange(pr.id)}
        >
          <ProjectDot project={pr} /> {pr.name} <span className="rfilter__n">{counts[pr.id] ?? 0}</span>
        </button>
      ))}
    </div>
  )
}
