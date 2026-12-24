import { useState } from 'react'
import { store, usePlanner } from '../store'
import { LinkRow } from './TaskPanel'
import type { LinkedItem, Task } from '../types'
import type { PickedFile } from './LinkFile'

/**
 * Notes and recordings on a task: a OneNote page, an Evernote note or an
 * Otter recording. Only the link and a name are kept, never the note itself.
 */

export type NoteApp = 'onenote' | 'evernote' | 'otter'
export const NOTE_APPS: { value: NoteApp; icon: string; label: string; hint: string; example: string }[] = [
  { value: 'onenote', icon: '🟪', label: 'OneNote page', hint: 'In OneNote, right-click the page › Copy link to page, then paste it here.', example: 'https://onedrive.live.com/…  or  onenote:…' },
  { value: 'evernote', icon: '🐘', label: 'Evernote note', hint: 'In Evernote, open the note › Share › Copy link (or Copy internal link), then paste it here.', example: 'https://www.evernote.com/shard/…  or  evernote:///view/…' },
  { value: 'otter', icon: '🦦', label: 'Otter recording', hint: 'In Otter, open the conversation › Share › Copy link, then paste it here.', example: 'https://otter.ai/u/…' },
]
export const NOTE_ICON: Record<NoteApp, string> = { onenote: '🟪', evernote: '🐘', otter: '🦦' }
export const NOTE_LABEL: Record<NoteApp, string> = { onenote: 'OneNote', evernote: 'Evernote', otter: 'Otter recording' }

/** Which app a pasted link belongs to, if it can tell. */
export function detectNoteApp(url: string): NoteApp | null {
  const u = url.trim().toLowerCase()
  if (u.startsWith('onenote:') || /onenote\.(com|officeapps)|\/onenote\/|\.one(\b|$|\?)|wd=target/.test(u)) return 'onenote'
  if (u.startsWith('evernote:') || /(^|\.)evernote\.com\//.test(u.replace(/^https?:\/\//, ''))) return 'evernote'
  if (/(^|\/\/|\.)otter\.ai\//.test(u)) return 'otter'
  return null
}

/** Web links, plus the desktop apps' own onenote: and evernote: links. Nothing else is opened. */
export function safeNoteUrl(url: string): boolean {
  return /^(https:\/\/|http:\/\/|onenote:|evernote:)/i.test(url.trim())
}

export const isNoteLink = (l: LinkedItem) => l.kind === 'url' && typeof l.meta?.app === 'string' && l.meta.app in NOTE_ICON

export function NotesTab({ task, onLink }: { task: Task; onLink: (l: PickedFile) => void }) {
  const p = usePlanner()
  const links = p.list('links').filter((l) => l.taskId === task.id && isNoteLink(l))
  const [app, setApp] = useState<NoteApp>('onenote')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const info = NOTE_APPS.find((a) => a.value === app)!
  const ok = safeNoteUrl(url)
  const add = () => {
    if (!ok) return
    const u = url.trim()
    onLink({ kind: 'url', source: 'web', externalId: u, title: title.trim() || `${NOTE_LABEL[app]} ${task.title}`.trim(), url: u, meta: { app } })
    setUrl('')
    setTitle('')
  }
  return (
    <div>
      {links.length === 0 && <p className="settings__hint">No notes or recordings linked yet. Link a OneNote page, an Evernote note or an Otter recording for this task.</p>}
      {links.map((l) => (
        <LinkRow key={l.id} link={l} onRemove={() => store.remove('links', l.id, 'Removed note link')} />
      ))}
      <div className="panel-sub">Link a note or recording</div>
      <div className="linkfile__modes" role="tablist">
        {NOTE_APPS.map((a) => (
          <button key={a.value} role="tab" aria-selected={app === a.value} className={`linkfile__mode ${app === a.value ? 'is-on' : ''}`} onClick={() => setApp(a.value)}>
            <span className="linkfile__icon">{a.icon}</span>
            {a.label}
          </button>
        ))}
      </div>
      <p className="small dim">{info.hint}</p>
      <div className="row wrap">
        <input
          className="grow"
          placeholder={info.example}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            const found = detectNoteApp(e.target.value)
            if (found) setApp(found)
          }}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          aria-label="Link"
        />
        <input placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn btn--sm btn--primary" disabled={!ok} onClick={add}>
          Link
        </button>
      </div>
    </div>
  )
}
