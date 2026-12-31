import { useState } from 'react'
import { quickTimes, serverSends } from '../scheduledMail'
import { toLocalInput } from '../reminders'
import { errorText } from '../ui'

const AUTO_KEY = 'nexus.planner.autoSend'
export const autoSendDefault = () => localStorage.getItem(AUTO_KEY) !== 'off'

/** Pick when a draft goes, and whether Nexus sends it or reminds you to. */
export function ScheduleSend({ onSchedule, onCancel, initial, busyText = 'Scheduling…', noAuto }: { onSchedule: (at: Date, auto: boolean) => Promise<void> | void; onCancel: () => void; initial?: Date; busyText?: string; noAuto?: boolean }) {
  const first = initial ?? quickTimes()[2]?.at ?? new Date(Date.now() + 3600_000)
  const [when, setWhen] = useState(toLocalInput(first))
  const [auto, setAuto] = useState(autoSendDefault)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const at = new Date(when)
  const bad = isNaN(+at) || +at < Date.now() + 30_000
  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      localStorage.setItem(AUTO_KEY, auto ? 'on' : 'off')
      await onSchedule(at, auto && !noAuto)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ssend">
      <div className="ssend__quick">
        {quickTimes().map((q) => (
          <button key={q.label} className={`mtag ${toLocalInput(q.at) === when ? 'is-on' : ''}`} onClick={() => setWhen(toLocalInput(q.at))}>
            {q.label}
          </button>
        ))}
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Send at" />
      </div>
      {noAuto ? <p className="small dim">Outlook drafts can’t be sent by Nexus’s server: you’ll get a reminder with a link to send it yourself.</p> : <label className="ssend__auto">
        <input type="checkbox" role="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>
          <b>Send automatically</b>
          <span className="small dim">
            {auto
              ? serverSends()
                ? ' Nexus sends it from your inbox at that time, even if the app is closed.'
                : ' This browser sends it at that time while Nexus is open (sign in to sync so the server can send it when it is closed).'
              : ' Nothing is sent: you get a notification at that time with a link to the draft, and press Send in Gmail.'}
          </span>
        </span>
      </label>}
      {err && <p className="widget__error small">{err}</p>}
      <div className="row wrap">
        <button className="btn btn--sm btn--primary" disabled={busy || bad} onClick={() => void go()}>
          {busy ? busyText : auto && !noAuto ? `⏰ Send at ${at.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '🔔 Remind me then'}
        </button>
        <button className="btn btn--sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        {bad && <span className="small dim">Pick a time in the future.</span>}
      </div>
    </div>
  )
}
