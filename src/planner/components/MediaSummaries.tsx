import { useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { Segmented, errorText, useNav } from '../ui'
import { GoogleAuthNeeded } from '../google'
import { hasClaudeKey } from '../claude'
import {
  BASIS_LABEL,
  combineIntoNotes,
  fmtLen,
  isMediaLink,
  resolveLinks,
  searchSpotify,
  searchYouTube,
  spotifyShowEpisodes,
  summarizeOnTask,
  type Basis,
  type MediaItem,
  type MediaSource,
  type SpotifyShow,
} from '../media'
import type { LinkedItem } from '../types'

const ICON: Record<MediaSource, string> = { youtube: '▶', spotify: '🎧' }
const key = (i: MediaItem) => `${i.source}:${i.id}`

function Thumb({ src, source }: { src: string; source: MediaSource }) {
  return src ? <img className="media__thumb" src={src} alt="" loading="lazy" /> : <span className={`media__thumb media__thumb--${source}`}>{ICON[source]}</span>
}

function Saved({ l, onAgain, busy }: { l: LinkedItem; onAgain: () => void; busy: boolean }) {
  const nav = useNav()
  const m = l.meta as { media: MediaSource; channel: string; thumb: string; durationSec: number; summary: string; keyPoints: string[]; basis: Basis }
  const [open, setOpen] = useState(false)
  const task = l.taskId ? store.get('tasks', l.taskId) : undefined
  return (
    <div className={`media__saved ${open ? 'is-open' : ''}`}>
      <button className="media__savedhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Thumb src={m.thumb} source={m.media} />
        <span className="grow">
          <b>{l.title}</b>
          <span className="small dim">
            {[m.channel, fmtLen(m.durationSec)].filter(Boolean).join(' · ')}
          </span>
          {!open && <span className="small media__snip">{m.summary}</span>}
        </span>
        <span className="dim">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="media__body">
          <span className={`chip media__basis media__basis--${m.basis}`}>{BASIS_LABEL[m.basis]}</span>
          <p>{m.summary}</p>
          {m.keyPoints?.length > 0 && (
            <ul>
              {m.keyPoints.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          )}
          <div className="row wrap">
            <a className="btn btn--sm" href={l.url} target="_blank" rel="noreferrer">
              {ICON[m.media]} Open
            </a>
            {task && (
              <button
                className="btn btn--sm"
                onClick={() => {
                  const block = `${l.title} (${m.channel})\n${m.summary}\n${(m.keyPoints ?? []).map((k) => `- ${k}`).join('\n')}`
                  store.patch('tasks', task.id, { notes: task.notes ? `${task.notes}\n\n${block}` : block }, 'Added summary to notes')
                  nav.toast('Added to the task’s notes')
                }}
              >
                ＋ Add to notes
              </button>
            )}
            <button className="btn btn--sm" disabled={busy} onClick={onAgain}>
              ↻ Summarize again
            </button>
            <button className="btn btn--sm btn--ghost btn--danger" onClick={() => store.remove('links', l.id, 'Removed summary')}>
              Remove
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** "Videos & podcasts" in a task's Context tab. */
export function MediaSummaries({ taskId, embedded }: { taskId: string; /** Inside a tab: always open, no header. */ embedded?: boolean }) {
  const p = usePlanner()
  const nav = useNav()
  const saved = p
    .list('links')
    .filter((l) => l.taskId === taskId && isMediaLink(l))
    .sort((a, b) => String(b.meta.summarizedAt ?? '').localeCompare(String(a.meta.summarizedAt ?? '')))
  const [src, setSrc] = useState<MediaSource>(() => (localStorage.getItem('nexus.planner.mediaSrc') as MediaSource) || 'youtube')
  const [q, setQ] = useState('')
  const [results, setResults] = useState<MediaItem[] | null>(null)
  const [shows, setShows] = useState<SpotifyShow[]>([])
  const [inShow, setInShow] = useState<string | null>(null)
  const [picked, setPicked] = useState<Map<string, MediaItem>>(new Map())
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [needYt, setNeedYt] = useState(false)
  const [progress, setProgress] = useState<{ title: string; step: string; n: number; of: number } | null>(null)
  const [useAudio, setUseAudio] = useState(() => localStorage.getItem('nexus.planner.mediaAudio') !== '0')
  const [combine, setCombine] = useState(false)
  const stop = useRef<AbortController | null>(null)
  const [openState, setOpen] = useState(saved.length > 0)
  const open = embedded || openState

  const guard = async (fn: (interactive: boolean) => Promise<void>, interactive = false) => {
    setBusy(true)
    setErr(null)
    try {
      await fn(interactive)
      setNeedYt(false)
    } catch (e) {
      if (e instanceof GoogleAuthNeeded) setNeedYt(true)
      else setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const search = (interactive = false) =>
    guard(async (i) => {
      setInShow(null)
      if (src === 'youtube') {
        setShows([])
        setResults(await searchYouTube(q.trim(), i))
      } else {
        const r = await searchSpotify(q.trim())
        setResults(r.episodes)
        setShows(r.shows)
      }
    }, interactive)

  const addPasted = (interactive = false) =>
    guard(async (i) => {
      const r = await resolveLinks(paste, i)
      const next = new Map(picked)
      r.items.forEach((it) => next.set(key(it), it))
      setPicked(next)
      setResults((cur) => [...r.items, ...(cur ?? []).filter((x) => !r.items.some((y) => key(y) === key(x)))])
      setPaste('')
      if (r.skipped.length) setErr(`Skipped ${r.skipped.length} line${r.skipped.length > 1 ? 's' : ''} that ${r.skipped.length > 1 ? 'are not' : 'is not a'} YouTube or Spotify link${r.skipped.length > 1 ? 's' : ''}.`)
    }, interactive)

  const toggle = (it: MediaItem) => {
    const next = new Map(picked)
    if (next.has(key(it))) next.delete(key(it))
    else next.set(key(it), it)
    setPicked(next)
  }

  const run = async (items: MediaItem[]) => {
    if (!items.length) return
    const ac = new AbortController()
    stop.current = ac
    setBusy(true)
    setErr(null)
    const done: LinkedItem[] = []
    const failed: string[] = []
    for (let n = 0; n < items.length; n++) {
      if (ac.signal.aborted) break
      const it = items[n]
      setProgress({ title: it.title, step: 'Starting…', n: n + 1, of: items.length })
      try {
        done.push(await summarizeOnTask(taskId, it, { useAudio, signal: ac.signal, onStep: (step) => setProgress({ title: it.title, step, n: n + 1, of: items.length }) }))
        setPicked((cur) => {
          const m = new Map(cur)
          m.delete(key(it))
          return m
        })
      } catch (e) {
        if (ac.signal.aborted) break
        failed.push(`${it.title}: ${errorText(e)}`)
      }
    }
    if (combine && done.length > 1 && !ac.signal.aborted) {
      setProgress({ title: `${done.length} items`, step: 'Writing one combined summary…', n: done.length, of: done.length })
      try {
        await combineIntoNotes(taskId, done, ac.signal)
        nav.toast('Combined summary added to the task’s notes')
      } catch (e) {
        failed.push(`Combined summary: ${errorText(e)}`)
      }
    }
    setProgress(null)
    setBusy(false)
    stop.current = null
    setOpen(true)
    if (failed.length) setErr(failed.join('\n'))
    else if (done.length) nav.toast(`Summarized ${done.length} item${done.length > 1 ? 's' : ''}`)
  }

  const list = results ?? []
  const pickedList = [...picked.values()]

  return (
    <div className="media">
      {!embedded && <button className="panel-sub media__toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? '▾' : '▸'} 🎬 Videos & podcasts{saved.length ? ` (${saved.length})` : ''}
      </button>}
      {open && (
        <>
          {saved.map((l) => (
            <Saved
              key={l.id}
              l={l}
              busy={busy}
              onAgain={() => {
                const m = l.meta as Record<string, unknown>
                const [source, id] = l.externalId.split(':') as [MediaSource, string]
                void run([{ source, id, title: l.title, channel: String(m.channel ?? ''), url: l.url, thumb: String(m.thumb ?? ''), published: String(m.published ?? ''), durationSec: Number(m.durationSec ?? 0), description: '' }])
              }}
            />
          ))}

          <div className="media__find">
            <div className="row wrap">
              <Segmented
                value={src}
                onChange={(v) => {
                  setSrc(v)
                  localStorage.setItem('nexus.planner.mediaSrc', v)
                  setResults(null)
                  setShows([])
                }}
                options={[
                  { value: 'youtube', label: '▶ YouTube' },
                  { value: 'spotify', label: '🎧 Spotify' },
                ]}
              />
              <input
                className="grow"
                placeholder={src === 'youtube' ? 'Search YouTube videos' : 'Search podcast episodes or shows'}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && q.trim() && void search()}
                aria-label="Search"
              />
              <button className="btn" disabled={busy || !q.trim()} onClick={() => void search()}>
                Search
              </button>
            </div>
            {needYt && (
              <div className="row wrap">
                <span className="small">YouTube search needs your permission once.</span>
                <button className="btn btn--sm btn--primary" onClick={() => void (paste.trim() ? addPasted(true) : search(true))}>
                  Allow YouTube
                </button>
              </div>
            )}
            <details className="media__paste">
              <summary>Paste a list of links</summary>
              <textarea
                rows={4}
                placeholder={'One per line: YouTube videos or a playlist, Spotify episodes or a show'}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
              />
              <button className="btn btn--sm" disabled={busy || !paste.trim()} onClick={() => void addPasted()}>
                Add to the list
              </button>
            </details>

            {shows.length > 0 && !inShow && (
              <div className="media__shows">
                <span className="small dim">Shows:</span>
                {shows.slice(0, 5).map((s) => (
                  <button
                    key={s.id}
                    className="chip"
                    onClick={() =>
                      void guard(async () => {
                        setResults(await spotifyShowEpisodes(s.id))
                        setInShow(s.title)
                      })
                    }
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            )}
            {inShow && <div className="small dim">Latest episodes of {inShow}</div>}

            {list.length > 0 && (
              <div className="media__results">
                <div className="row small">
                  <button className="linkbtn" onClick={() => setPicked(new Map(list.map((i) => [key(i), i])))}>
                    Select all
                  </button>
                  {picked.size > 0 && (
                    <button className="linkbtn" onClick={() => setPicked(new Map())}>
                      Clear
                    </button>
                  )}
                </div>
                {list.map((it) => {
                  const has = saved.some((l) => l.externalId === key(it))
                  return (
                    <label key={key(it)} className={`media__item ${picked.has(key(it)) ? 'is-on' : ''}`}>
                      <input type="checkbox" checked={picked.has(key(it))} onChange={() => toggle(it)} />
                      <Thumb src={it.thumb} source={it.source} />
                      <span className="grow">
                        <b>{it.title}</b>
                        <span className="small dim">
                          {[it.channel, fmtLen(it.durationSec), it.published].filter(Boolean).join(' · ')}
                          {has ? ' · ✓ summarized' : ''}
                        </span>
                      </span>
                      <a className="small" href={it.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                        open
                      </a>
                    </label>
                  )
                })}
              </div>
            )}
            {results && !list.length && <p className="small dim">Nothing found.</p>}

            {(pickedList.length > 0 || progress) && (
              <div className="media__go">
                {progress ? (
                  <>
                    <span className="small">
                      {progress.of > 1 ? `${progress.n} of ${progress.of}: ` : ''}
                      <b>{progress.title}</b> · {progress.step}
                    </span>
                    <button className="btn btn--sm btn--ghost" onClick={() => stop.current?.abort()}>
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    <button className="btn btn--primary" disabled={busy || !hasClaudeKey()} onClick={() => void run(pickedList)}>
                      ✨ Summarize {pickedList.length} selected
                    </button>
                    {pickedList.length > 1 && (
                      <label className="small row">
                        <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} /> Also one combined summary in the notes
                      </label>
                    )}
                    {pickedList.some((i) => i.source === 'spotify') && (
                      <label className="small row" title="Uses your AssemblyAI credit (Settings → Meeting notetaker)">
                        <input
                          type="checkbox"
                          checked={useAudio}
                          onChange={(e) => {
                            setUseAudio(e.target.checked)
                            localStorage.setItem('nexus.planner.mediaAudio', e.target.checked ? '1' : '0')
                          }}
                        />{' '}
                        Transcribe episode audio when it’s in a public feed
                      </label>
                    )}
                    {!hasClaudeKey() && <span className="small dim">Needs the Claude key in Settings.</span>}
                  </>
                )}
              </div>
            )}
            {err && <div className="danger-text media__err">{err}</div>}
          </div>
        </>
      )}
    </div>
  )
}
