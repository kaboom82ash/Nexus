import { useState } from 'react'
import { store, usePlanner } from '../store'
import { createProject, projectStats, sortedProjects } from '../actions'
import { formatHours, formatTime } from '../dates'
import { projectWeekLoad } from '../scheduleOps'
import { sessionIntervals } from '../scheduler'
import { startOfWeek, addDays } from '../dates'
import { Card, Empty, ProgressBar, useNav } from '../ui'
import { isConnected, isMockMode } from '../../lib/gmail'
import { useSyncStatus } from '../sync'

function nextSession(projectId: string): Date | null {
  const now = Date.now()
  const sessions = store.list('routineSessions').filter((s) => s.projectId === projectId)
  for (let w = 0; w < 2; w++) {
    const next = sessionIntervals(sessions, addDays(startOfWeek(new Date()), 7 * w)).find((x) => x.end > now)
    if (next) return new Date(next.start)
  }
  return null
}

function Onboarding() {
  const p = usePlanner()
  const nav = useNav()
  const sync = useSyncStatus()
  const steps = [
    {
      done: p.list('tasks').length > 0,
      title: 'Bring in your tasks',
      body: 'Import your Evernote Master Task List, or just start adding tasks.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Import',
    },
    {
      done: !isMockMode() && isConnected(),
      title: 'Connect Google',
      body: 'Gmail, Calendar and Drive, read-only. Uses ⚙ Global settings.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Set up',
    },
    {
      done: sync.state === 'synced' || sync.state === 'syncing',
      title: 'Save to Supabase',
      body: 'Sync between your computer and phone.',
      action: () => nav.go({ name: 'settings' }),
      label: 'Set up',
    },
    {
      done: p.list('fileSources').length > 0,
      title: 'Connect project folders',
      body: 'Open a project and click “+ Connect folder”.',
      action: () => sortedProjects()[0] && nav.go({ name: 'project', id: sortedProjects()[0].id }),
      label: 'Open a project',
    },
    {
      done: p.list('routineSessions').length > 0,
      title: 'Set work sessions',
      body: 'Recurring time for each project, e.g. GD Mon/Wed/Fri 9–11.',
      action: () => nav.go({ name: 'routines' }),
      label: 'Set sessions',
    },
  ]
  if (p.settings.onboardingDismissed || steps.every((s) => s.done)) return null
  return (
    <Card
      title="Get set up (every step can be skipped)"
      actions={
        <button className="btn btn--sm btn--ghost" onClick={() => store.setSettings({ onboardingDismissed: true })}>
          Hide
        </button>
      }
      className="onboard"
    >
      <ol className="onboard__steps">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? 'is-done' : ''}>
            <span className="onboard__mark">{s.done ? '✓' : ''}</span>
            <div className="grow">
              <b>{s.title}</b>
              <div className="small dim">{s.body}</div>
            </div>
            {!s.done && (
              <button className="btn btn--sm" onClick={s.action}>
                {s.label}
              </button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}

export function Home() {
  const p = usePlanner()
  const nav = useNav()
  const [name, setName] = useState('')
  const [showPaused, setShowPaused] = useState(false)
  const projects = sortedProjects().filter((x) => showPaused || x.status === 'active')

  return (
    <div className="view">
      <div className="view__head">
        <h2>Projects</h2>
        <div className="row">
          <input
            placeholder="New project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) {
                const pr = createProject(name.trim())
                setName('')
                nav.go({ name: 'project', id: pr.id })
              }
            }}
          />
          <button
            className="btn btn--primary"
            disabled={!name.trim()}
            onClick={() => {
              const pr = createProject(name.trim())
              setName('')
              nav.go({ name: 'project', id: pr.id })
            }}
          >
            + Project
          </button>
          <label className="small row">
            <input type="checkbox" checked={showPaused} onChange={(e) => setShowPaused(e.target.checked)} /> Show paused / done
          </label>
        </div>
      </div>
      <Onboarding />
      {projects.length === 0 ? (
        <Empty icon="📁" title="No projects yet">
          Type a name above and press Enter, or import your Evernote list in Settings.
        </Empty>
      ) : (
        <div className="pgrid">
          {projects.map((pr) => {
            const s = projectStats(pr.id)
            const load = projectWeekLoad(pr.id)
            const next = nextSession(pr.id)
            return (
              <button key={pr.id} className="pcard" style={{ borderTopColor: pr.color }} onClick={() => nav.go({ name: 'project', id: pr.id })}>
                <div className="pcard__head">
                  <span className="pcard__icon">{pr.icon}</span>
                  <span className="pcard__name">{pr.name}</span>
                  {pr.status !== 'active' && <span className="chip">{pr.status}</span>}
                </div>
                {pr.goal && <div className="pcard__goal">{pr.goal}</div>}
                <ProgressBar value={s.total ? s.done / s.total : 0} color={pr.color} />
                <div className="pcard__stats">
                  <span>
                    <b>{s.open}</b> open
                  </span>
                  {s.overdue > 0 && (
                    <span className="danger-text">
                      <b>{s.overdue}</b> overdue
                    </span>
                  )}
                  <span>
                    <b>{formatHours(s.hoursOpen)}</b> left
                  </span>
                  {load.available > 0 && (
                    <span>
                      <b>{formatHours(load.booked)}</b>/{formatHours(load.available)} this wk
                    </span>
                  )}
                </div>
                <div className="pcard__next">
                  {next
                    ? `Next session ${next.toLocaleDateString(undefined, { weekday: 'short' })} ${formatTime(next)}`
                    : p.list('routineSessions').some((x) => x.projectId === pr.id)
                      ? ''
                      : 'No work sessions set'}
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export { nextSession }
