import { useState } from 'react'
import { usePlanner } from '../store'
import { blockingPrereqs, linkWorkstreams, openTaskCount, sortedProjects, unlinkWorkstreams, workstreamsOf, wsRelations } from '../actions'
import { useNav } from '../ui'
import type { Workstream, WsLinkKind } from '../types'

const KIND_LABEL: Record<WsLinkKind, string> = {
  prereq: 'Needs first (prerequisite)',
  post: 'Comes after this (follow-on)',
  related: 'Depends on each other',
}

/** Badge for a workstream waiting on unfinished prerequisites. */
export function BlockedBadge({ wsId }: { wsId: string }) {
  usePlanner()
  const waiting = blockingPrereqs(wsId)
  if (!waiting.length) return null
  return (
    <span className="wsblocked" title={`Waiting on: ${waiting.map((w) => `${w.name} (${openTaskCount(w.id)} open)`).join(', ')}`}>
      ⛓ {waiting.length === 1 ? waiting[0].name : `${waiting.length} prereqs`}
    </span>
  )
}

/** Prerequisites, follow-ons and related workstreams, with a picker to add more (any project). */
export function WsLinks({ wsId }: { wsId: string }) {
  const p = usePlanner()
  const nav = useNav()
  const me = p.get('workstreams', wsId)
  const [kind, setKind] = useState<WsLinkKind>('prereq')
  const [other, setOther] = useState('')
  if (!me) return null
  const rel = wsRelations(wsId)
  const linked = new Set([...rel.prereqs, ...rel.posts, ...rel.related].map((w) => w.id))
  const options = sortedProjects()
    .filter((x) => x.status !== 'done')
    .map((pr) => ({ pr, streams: workstreamsOf(pr.id).filter((w) => w.id !== wsId && !linked.has(w.id)) }))
    .filter((g) => g.streams.length)

  const row = (w: Workstream, tag: string) => {
    const pr = p.get('projects', w.projectId)
    const open = openTaskCount(w.id)
    return (
      <li key={`${tag}${w.id}`} className="wslink">
        <span className={`wslink__state ${open ? '' : 'is-done'}`} title={open ? plural(open, 'open task') : 'All tasks done'}>
          {open ? open : '✓'}
        </span>
        <button className="linkbtn wslink__name" onClick={() => nav.go({ name: 'workstream', id: w.id })}>
          {w.name}
        </button>
        {pr && pr.id !== me.projectId && (
          <span className="small dim">
            {pr.icon} {pr.name}
          </span>
        )}
        <span className="grow" />
        <button className="icon-btn" aria-label={`Remove link to ${w.name}`} title="Remove link" onClick={() => unlinkWorkstreams(wsId, w.id)}>
          ✕
        </button>
      </li>
    )
  }
  const group = (title: string, list: Workstream[], tag: string, hint: string) => (
    <div className="wslinks__group">
      <div className="wslinks__title">
        {title} <span className="dim small">{list.length ? '' : hint}</span>
      </div>
      {list.length > 0 && <ul className="wslinks__list">{list.map((w) => row(w, tag))}</ul>}
    </div>
  )
  const waiting = blockingPrereqs(wsId)

  return (
    <div className="wslinks">
      {waiting.length > 0 && (
        <div className="wslinks__warn">
          ⛓ Waiting on {waiting.map((w) => w.name).join(', ')}: {plural(waiting.reduce((s, w) => s + openTaskCount(w.id), 0), 'open task')} there first.
        </div>
      )}
      {group('⬅ Needs first', rel.prereqs, 'a', 'none')}
      {group('➡ Comes after', rel.posts, 'b', 'none')}
      {group('⇄ Depends on each other', rel.related, 'c', 'none')}
      <div className="wslinks__add">
        <select value={kind} onChange={(e) => setKind(e.target.value as WsLinkKind)} aria-label="Link type">
          {(Object.keys(KIND_LABEL) as WsLinkKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="Workstream to link">
          <option value="">Choose a workstream…</option>
          {options.map(({ pr, streams }) => (
            <optgroup key={pr.id} label={`${pr.icon} ${pr.name}`}>
              {streams.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          className="btn btn--sm"
          disabled={!other}
          onClick={() => {
            if (linkWorkstreams(wsId, other, kind)) setOther('')
            else nav.toast('That link would make a loop: one of them already has to come before the other.')
          }}
        >
          + Link
        </button>
      </div>
    </div>
  )
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
