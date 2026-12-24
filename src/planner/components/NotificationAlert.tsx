import { useEffect, useRef, useState } from 'react'
import { usePlanner } from '../store'
import { useNav } from '../ui'
import { dismissReminder, dueReminders, showsAt, snoozeReminder, whenText } from '../reminders'

/**
 * When a notification's time comes it pops up over whatever page is open, with
 * a chime, and stays until you click away (or Snooze / Done). Each time is
 * shown once; a snoozed or repeating notification pops up again at its next time.
 */
const SEEN_KEY = 'nexus.planner.alertSeen.v1'
const SOUND_KEY = 'nexus.planner.alertSound'

export const alertSoundOn = () => localStorage.getItem(SOUND_KEY) !== 'off'
export const setAlertSound = (on: boolean) => localStorage.setItem(SOUND_KEY, on ? 'on' : 'off')

const stamp = (id: string, at: Date) => `${id}@${at.toISOString()}`
function readSeen(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

let audio: AudioContext | null = null
/** Browsers only allow sound after a click on the page; this unlocks it on the first one. */
function unlockAudio() {
  try {
    audio ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    if (audio.state === 'suspended') void audio.resume()
  } catch {
    /* no Web Audio */
  }
}

/** A short two-note chime made in the browser (no sound file). */
export function playChime() {
  try {
    unlockAudio()
    if (!audio) return
    const t0 = audio.currentTime + 0.02
    for (const [i, f] of [880, 1318.5, 880, 1318.5].entries()) {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.type = 'sine'
      o.frequency.value = f
      const t = t0 + i * 0.22
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5)
      o.connect(g).connect(audio.destination)
      o.start(t)
      o.stop(t + 0.55)
    }
  } catch {
    /* ignore */
  }
}

export function NotificationAlert() {
  const p = usePlanner()
  const nav = useNav()
  const [tick, setTick] = useState(0)
  const [open, setOpen] = useState<string[]>([])
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 15_000)
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      clearInterval(t)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  // Find notifications that just came up and haven't popped up for this time yet.
  useEffect(() => {
    const seen = readSeen()
    const fresh = dueReminders().filter((r) => !seen.includes(stamp(r.id, showsAt(r))))
    if (!fresh.length) return
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((r) => stamp(r.id, showsAt(r)))].slice(-300)))
    setOpen((o) => [...o, ...fresh.map((r) => r.id).filter((id) => !o.includes(id))])
    if (alertSoundOn()) playChime()
  }, [tick, p])

  useEffect(() => {
    if (open.length) boxRef.current?.focus()
  }, [open.length])

  const items = open.map((id) => p.get('reminders', id)).filter((r) => r && !r.doneAt)
  if (!items.length) return null
  const close = () => setOpen([])
  const drop = (id: string) => setOpen((o) => o.filter((x) => x !== id))

  return (
    <div className="nalert" onClick={close} role="presentation">
      <div
        className="nalert__box"
        role="alertdialog"
        aria-modal="true"
        aria-label="Notifications"
        tabIndex={-1}
        ref={boxRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && close()}
      >
        <div className="nalert__head">
          <span className="nalert__bell" aria-hidden>
            🔔
          </span>
          <b>{items.length === 1 ? 'Notification' : `${items.length} notifications`}</b>
          <span className="grow" />
          <button className="icon-btn" aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>
        {items.map((r) => {
          const pr = r!.projectId ? p.get('projects', r!.projectId) : undefined
          const task = r!.taskId ? p.get('tasks', r!.taskId) : undefined
          return (
            <div key={r!.id} className="nalert__item">
              <div className="nalert__title">{r!.title}</div>
              <div className="small dim">
                {whenText(showsAt(r!))}
                {pr ? ` · ${pr.icon} ${pr.name}` : ''}
                {task ? ` · ${task.title}` : ''}
              </div>
              {r!.note && <div className="nalert__note">{r!.note}</div>}
              <div className="row wrap">
                <button className="btn btn--sm" onClick={() => { snoozeReminder(r!, 10); drop(r!.id) }}>
                  ⏱ 10 min
                </button>
                <button className="btn btn--sm" onClick={() => { snoozeReminder(r!, 60); drop(r!.id) }}>
                  1 hour
                </button>
                {task && (
                  <button className="btn btn--sm" onClick={() => { nav.openTask(task.id); close() }}>
                    Open task
                  </button>
                )}
                <button className="btn btn--sm btn--primary" onClick={() => { dismissReminder(r!); drop(r!.id) }}>
                  ✓ Done
                </button>
              </div>
            </div>
          )
        })}
        <div className="small dim nalert__foot">Click outside to close; it stays on the Dashboard until you mark it done.</div>
      </div>
    </div>
  )
}
