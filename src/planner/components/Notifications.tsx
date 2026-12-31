import { AssistantView } from '../views/Assistant'
import { alertSoundOn, playChime, setAlertSound } from './NotificationAlert'
import { useEffect, useState } from 'react'
import { isNative } from '../../lib/native'
import { isAppleMobile, testPush, turnOffPush, turnOnPush, usePushState, type PushState } from '../../lib/push'
import { store, usePlanner } from '../store'
import { sortedProjects } from '../actions'
import { Empty, ProjectDot, useNav } from '../ui'
import {
  REPEAT_LABEL,
  addReminder,
  defaultWhen,
  dismissReminder,
  dueReminders,
  firePopups,
  isUp,
  popupsOn,
  setPopups,
  showsAt,
  snoozeReminder,
  toLocalInput,
  upcomingReminders,
  whenText,
} from '../reminders'
import type { Reminder, ReminderRepeat } from '../types'
import { ProjectFilterChips, useProjectFilter } from './ProjectFilter'

/** Re-render every `ms` so reminders appear when their time comes. Also fires browser pop-ups. */
export function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => {
      setNow(new Date())
      firePopups()
    }, ms)
    firePopups()
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Add or edit a notification. */
export function ReminderForm({ reminder, defaults, onDone }: { reminder?: Reminder; defaults?: Partial<Reminder>; onDone?: () => void }) {
  const base = reminder ?? defaults ?? {}
  const [title, setTitle] = useState(base.title ?? '')
  const [note, setNote] = useState(base.note ?? '')
  const [when, setWhen] = useState(base.at ? toLocalInput(new Date(base.at)) : defaultWhen())
  const [repeat, setRepeat] = useState<ReminderRepeat>(base.repeat ?? 'none')
  const [projectId, setProjectId] = useState(base.projectId ?? '')
  const ok = title.trim() && when
  const save = () => {
    if (!ok) return
    const at = new Date(when).toISOString()
    if (reminder) store.patch('reminders', reminder.id, { title: title.trim(), note, at, repeat, projectId: projectId || null, doneAt: null, snoozedUntil: null }, 'Changed notification')
    else addReminder({ title: title.trim(), note, at, repeat, projectId: projectId || null, taskId: base.taskId ?? null, routineId: base.routineId ?? null })
    if (!reminder) {
      setTitle('')
      setNote('')
    }
    onDone?.()
  }
  return (
    <div className="remform">
      <input className="remform__title" placeholder="Remind me to… e.g. Send the invoice" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} aria-label="Notification" />
      <div className="row wrap">
        <label className="remform__field">
          <span className="small dim">When</span>
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <label className="remform__field">
          <span className="small dim">Repeat</span>
          <select value={repeat} onChange={(e) => setRepeat(e.target.value as ReminderRepeat)}>
            {(Object.keys(REPEAT_LABEL) as ReminderRepeat[]).map((k) => (
              <option key={k} value={k}>
                {REPEAT_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="remform__field">
          <span className="small dim">Project</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">None</option>
            {sortedProjects().map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <div className="row">
        <button className="btn btn--primary btn--sm" disabled={!ok} onClick={save}>
          🔔 {reminder ? 'Save' : 'Set notification'}
        </button>
        {onDone && (
          <button className="btn btn--ghost btn--sm" onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </div>
  )
}

function ReminderRow({ r, now, big = false }: { r: Reminder; now: Date; big?: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const [edit, setEdit] = useState(false)
  const pr = r.projectId ? p.get('projects', r.projectId) : undefined
  const task = r.taskId ? p.get('tasks', r.taskId) : undefined
  const up = isUp(r, now)
  if (edit) return <ReminderForm reminder={r} onDone={() => setEdit(false)} />
  return (
    <div className={`remrow ${up ? 'is-up' : ''} ${r.doneAt ? 'is-done' : ''} ${big ? 'remrow--big' : ''}`}>
      <span className="remrow__bell" aria-hidden>
        {r.doneAt ? '✓' : up ? '🔔' : '⏰'}
      </span>
      <div className="remrow__main">
        <div className="remrow__title">{r.title}</div>
        <div className="remrow__sub small">
          {r.doneAt ? 'Done' : whenText(showsAt(r), now)}
          {r.repeat !== 'none' && ` · ${REPEAT_LABEL[r.repeat]}`}
          {pr && (
            <>
              {' · '}
              <button className="linkbtn" onClick={() => nav.go({ name: 'project', id: pr.id })}>
                <ProjectDot project={pr} /> {pr.name}
              </button>
            </>
          )}
          {task && (
            <>
              {' · '}
              <button className="linkbtn" onClick={() => nav.openTask(task.id)}>
                {task.title}
              </button>
            </>
          )}
        </div>
        {r.note && <div className="remrow__note small">{r.note}</div>}
      </div>
      <div className="remrow__acts">
        {up && (
          <>
            <button className="btn btn--sm" onClick={() => snoozeReminder(r, 60)} title="Show again in an hour">
              ⏱ 1h
            </button>
            <button className="btn btn--sm" onClick={() => snoozeReminder(r, 24 * 60)} title="Show again tomorrow">
              Tomorrow
            </button>
            <button className="btn btn--sm btn--primary" onClick={() => dismissReminder(r)} title={r.repeat !== 'none' ? 'Done for now; it comes back next time' : 'Done'}>
              ✓ Done
            </button>
          </>
        )}
        {!up && !r.doneAt && (
          <button className="icon-btn" title="Edit" onClick={() => setEdit(true)}>
            ✎
          </button>
        )}
        {r.doneAt && (
          <button className="btn btn--sm btn--ghost" onClick={() => store.patch('reminders', r.id, { doneAt: null }, 'Notification back on')}>
            Undo
          </button>
        )}
        <button className="icon-btn" title="Delete" onClick={() => store.remove('reminders', r.id, `Deleted “${r.title}”`)}>
          ✕
        </button>
      </div>
    </div>
  )
}

/** Home page: notifications whose time has come, with what's next. */
const AST_OPEN_KEY = 'nexus.planner.homeAssistOpen'

/**
 * The Dashboard's notifications card, with the Assistant folded in below.
 * Fires on `nexus:open-assistant` (the launchpad's "Next 90 minutes") by unfolding and scrolling into view.
 */
export function HomeNotices() {
  usePlanner()
  const nav = useNav()
  const now = useNow()
  const due = dueReminders(now)
  const soon = upcomingReminders(now, 1)
  const [open, setOpenState] = useState(() => localStorage.getItem(AST_OPEN_KEY) === '1')
  const setOpen = (v: boolean) => {
    setOpenState(v)
    localStorage.setItem(AST_OPEN_KEY, v ? '1' : '0')
  }
  useEffect(() => {
    const onOpen = () => {
      setOpen(true)
      requestAnimationFrame(() => document.getElementById('home-assist')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
    window.addEventListener('nexus:open-assistant', onOpen)
    return () => window.removeEventListener('nexus:open-assistant', onOpen)
  }, [])
  return (
    <section id="home-assist" className={`homenotes ${due.length ? 'is-up' : ''}`} aria-label="Notifications and assistant">
      <div className="homenotes__head">
        <span className="homenotes__title">🔔 {due.length ? `${due.length} notification${due.length > 1 ? 's' : ''}` : soon.length ? 'Coming up' : 'Notifications'}</span>
        <button className="linkbtn small" onClick={() => nav.go({ name: 'notifications' })}>
          All notifications ›
        </button>
      </div>
      {due.map((r) => (
        <ReminderRow key={r.id} r={r} now={now} big />
      ))}
      {soon.length > 0 && (
        <div className="homenotes__soon small dim">
          Next 24h: {soon.map((r) => `${r.title} (${whenText(showsAt(r), now)})`).join(' · ')}
        </div>
      )}
      {!due.length && !soon.length && <div className="homenotes__soon small dim">Nothing up in the next 24 hours.</div>}
      <div className={`homenotes__ast ${open ? 'is-open' : ''}`}>
        <button className="homenotes__asthead" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="homenotes__title">✨ Assistant</span>
          <span className="small dim">{open ? 'Fold ▴' : 'Next 90 minutes, meeting → tasks, status report, meeting prep ▾'}</span>
        </button>
        {open && <AssistantView embedded />}
      </div>
    </section>
  )
}

/** Small "🔔 Remind me" for the task panel. */
export function TaskReminders({ taskId, routineId, projectId, title }: { taskId?: string | null; routineId?: string | null; projectId: string | null; title: string }) {
  const p = usePlanner()
  const now = useNow(60_000)
  const [open, setOpen] = useState(false)
  const mine = p.list('reminders').filter((r) => !r.doneAt && (taskId ? r.taskId === taskId : !!routineId && r.routineId === routineId))
  return (
    <div className="taskrem">
      {mine.map((r) => (
        <ReminderRow key={r.id} r={r} now={now} />
      ))}
      {open ? (
        <ReminderForm defaults={{ title, taskId: taskId ?? null, routineId: routineId ?? null, projectId }} onDone={() => setOpen(false)} />
      ) : (
        <button className="btn btn--sm" onClick={() => setOpen(true)}>
          🔔 Remind me
        </button>
      )}
    </div>
  )
}

const DEVICE = isAppleMobile ? 'iPhone' : 'device'
const PUSH_HINT: Record<PushState, string> = {
  on: isNative
    ? 'On, even when Nexus is closed. Reminders you set on another device are added when you open this app.'
    : 'On. Reminders arrive within about a minute, even when Nexus is closed.',
  off: `Get reminders ${isAppleMobile ? 'on the Lock Screen and in Notification Center' : 'on this device'}, even when Nexus is closed.`,
  blocked: isAppleMobile
    ? 'Turned off in iOS. Open the Settings app → Notifications → Nexus and turn on Allow Notifications.'
    : 'Blocked in this browser. Allow notifications for this site in the browser’s settings.',
  'needs-home-screen':
    'Apple only allows this from the Home Screen. In Safari tap Share → Add to Home Screen, open Nexus from its new icon, then turn this on here.',
  unsupported: isAppleMobile ? 'This needs iOS 16.4 or later.' : 'This browser can’t receive notifications.',
}

/** Turn on notifications outside the app: Notification Center on an iPhone. */
function DeviceAlerts() {
  const state = usePushState()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const run = (what: () => Promise<void>, done: string) => {
    setBusy(true)
    setMsg('')
    what()
      .then(() => setMsg(done))
      .catch((e) => setMsg(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }
  return (
    <section className="card remcard">
      <div className="row wrap">
        <b>📱 Notify this {DEVICE}</b>
        {state === 'off' && (
          <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => run(turnOnPush, '')}>
            Turn on
          </button>
        )}
        {state === 'on' && (
          <>
            <button className="btn btn--sm" disabled={busy} onClick={() => run(testPush, 'Test sent. It should appear in a few seconds.')}>
              Send a test
            </button>
            <button className="btn btn--sm btn--ghost" disabled={busy} onClick={() => run(turnOffPush, '')}>
              Turn off
            </button>
          </>
        )}
      </div>
      <p className="settings__hint">{PUSH_HINT[state]}</p>
      {msg && (
        <p className="settings__hint" role="status">
          {msg}
        </p>
      )}
    </section>
  )
}

/** The Notifications page: set them, see what's up, coming and past. */
export function NotificationsView() {
  const p = usePlanner()
  const now = useNow()
  const [filter, setFilter] = useProjectFilter('notifications')
  const push = usePushState()
  const [pop, setPop] = useState(popupsOn())
  const [sound, setSound] = useState(alertSoundOn())
  const [showDone, setShowDone] = useState(false)
  const all = p.list('reminders')
  const counts: Record<string, number> = {}
  for (const r of all) if (r.projectId && !r.doneAt) counts[r.projectId] = (counts[r.projectId] ?? 0) + 1
  const shown = all.filter((r) => !filter || (filter === 'none' ? !r.projectId : r.projectId === filter))
  const up = shown.filter((r) => isUp(r, now)).sort((a, b) => +showsAt(a) - +showsAt(b))
  const later = shown.filter((r) => !r.doneAt && !isUp(r, now)).sort((a, b) => +showsAt(a) - +showsAt(b))
  const done = shown.filter((r) => r.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))
  return (
    <div className="view">
      <div className="view__head">
        <h2>🔔 <span className="htext">Notifications</span></h2>
        {!isAppleMobile && push !== 'on' && (
          <label className="small row" title="Also pop up a browser notification while the planner is open">
            <input
              type="checkbox"
              checked={pop}
              onChange={async (e) => {
                const ok = await setPopups(e.target.checked)
                setPop(ok)
              }}
            />{' '}
            Browser pop-ups
          </label>
        )}
        <label className="small row" title="Play a chime when a notification pops up on the page">
          <input type="checkbox" checked={sound} onChange={(e) => { setAlertSound(e.target.checked); setSound(e.target.checked); if (e.target.checked) playChime() }} /> 🔊 Sound
        </label>
        <button className="btn btn--sm btn--ghost" onClick={playChime}>Test sound</button>
      </div>
      <p className="settings__hint">When a notification’s time comes it pops up over the page you are on, with a chime, until you click away. It also stays at the top of the Dashboard until you mark it done or snooze it. Repeating ones come back each time.</p>
      <DeviceAlerts />
      <section className="card remcard">
        <ReminderForm defaults={filter && filter !== 'none' ? { projectId: filter } : undefined} />
      </section>
      <ProjectFilterChips value={filter} onChange={setFilter} counts={counts} extra={[{ value: 'none', label: 'No project', count: all.filter((r) => !r.projectId && !r.doneAt).length }]} />
      {shown.length === 0 && <Empty icon="🔔" title="No notifications yet">Add one above.</Empty>}
      {up.length > 0 && (
        <>
          <div className="panel-sub">Up now</div>
          {up.map((r) => (
            <ReminderRow key={r.id} r={r} now={now} big />
          ))}
        </>
      )}
      {later.length > 0 && (
        <>
          <div className="panel-sub">Coming up</div>
          {later.map((r) => (
            <ReminderRow key={r.id} r={r} now={now} />
          ))}
        </>
      )}
      {done.length > 0 && (
        <>
          <label className="small row panel-sub">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show {done.length} done
          </label>
          {showDone && done.map((r) => <ReminderRow key={r.id} r={r} now={now} />)}
        </>
      )}
    </div>
  )
}
