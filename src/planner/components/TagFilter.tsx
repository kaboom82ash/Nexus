import { useEffect, useRef, useState } from 'react'
import type { GmailLabel } from '../google'
import { accountColor, accountLabel, PRIMARY, useMailAccounts } from '../mailAccounts'
import { ProviderLogo } from './ProviderLogo'

/** Tag picks per inbox: inbox → tag names. */
export type TagPicks = Record<string, string[]>

/** The tags worth filtering by: Unread, Starred and the inbox's own labels. */
export function filterableTags(labels: GmailLabel[]): GmailLabel[] {
  return labels.filter((l) => l.type === 'user' || l.id === 'UNREAD' || l.id === 'STARRED')
}

/**
 * "Filter by tag" as a dropdown: one column of tags for each inbox, any number
 * ticked. Ticks in a column filter that inbox only; an inbox with nothing
 * ticked shows all of its mail.
 */
export function TagFilter({ inboxes, labelsByInbox, value, onChange }: { inboxes: string[]; labelsByInbox: Record<string, GmailLabel[]>; value: TagPicks; onChange: (v: TagPicks) => void }) {
  useMailAccounts()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const count = inboxes.reduce((n, a) => n + (value[a]?.length ?? 0), 0)
  const toggle = (a: string, name: string) => {
    const cur = value[a] ?? []
    onChange({ ...value, [a]: cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name] })
  }
  const summary = inboxes
    .filter((a) => value[a]?.length)
    .map((a) => (inboxes.length > 1 ? `${accountLabel(a)}: ` : '') + value[a].join(', '))
    .join(' · ')
  return (
    <div className="tagf" ref={box}>
      <button className={`btn btn--sm tagf__btn ${count ? 'btn--primary' : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        🏷 Filter by tag{count ? ` (${count})` : ''} ▾
      </button>
      {count > 0 && (
        <span className="small dim tagf__sum" title={summary}>
          {summary}
        </span>
      )}
      {count > 0 && (
        <button className="linkbtn small" onClick={() => onChange({})}>
          Clear
        </button>
      )}
      {open && (
        <div className="tagf__pop" role="dialog" aria-label="Filter by tag">
          <div className="tagf__cols" style={{ ['--cols' as string]: Math.min(inboxes.length, 4) }}>
            {inboxes.map((a) => {
              const tags = filterableTags(labelsByInbox[a] ?? [])
              const picked = value[a] ?? []
              const color = accountColor(a)
              return (
                <div key={a} className="tagf__col" style={{ ['--ic' as string]: color }}>
                  <div className="tagf__head">
                    <span className="inboxacct__dot" style={{ background: color }} />
                    <ProviderLogo account={a} />
                    <b>{accountLabel(a)}</b>
                    {a !== PRIMARY && <span className="small dim tagf__addr">{a}</span>}
                  </div>
                  <div className="small dim tagf__hint">{picked.length ? `${picked.length} picked` : 'All mail'}</div>
                  <div className="tagf__list">
                    {tags.length === 0 && <span className="small dim">No tags</span>}
                    {tags.map((l) => (
                      <label key={l.id} className="tagf__opt">
                        <input type="checkbox" checked={picked.includes(l.name)} onChange={() => toggle(a, l.name)} />
                        <span>
                          {l.type === 'system' ? (l.id === 'UNREAD' ? '● ' : '★ ') : ''}
                          {l.name}
                        </span>
                      </label>
                    ))}
                  </div>
                  {picked.length > 0 && (
                    <button className="linkbtn small" onClick={() => onChange({ ...value, [a]: [] })}>
                      Clear {inboxes.length > 1 ? accountLabel(a) : ''}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <div className="tagf__foot">
            <span className="small dim">{inboxes.length > 1 ? 'Ticks filter their own inbox; an inbox with none ticked shows all its mail.' : 'Shows mail with any of the ticked tags.'}</span>
            <button className="btn btn--sm btn--primary" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
