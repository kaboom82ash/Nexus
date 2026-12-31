import { useEffect, useMemo, useRef, useState } from 'react'
import { store, usePlanner } from '../store'
import { Segmented, errorText, useNav } from '../ui'
import { createTask, createWorkstream, projectTree, workstreamsOf } from '../actions'
import { GoogleAuthNeeded } from '../google'
import { hasClaudeKey } from '../claude'
import { Following, NewEpisodes } from './MediaFeeds'
import {
  BASIS_LABEL,
  combineSummaries,
  fmtAge,
  fmtCount,
  fmtLen,
  proposeFollowUps,
  resolveLinks,
  saveMedia,
  searchSpotify,
  searchYouTube,
  spotifyShowEpisodes,
  summarizeItem,
  type FollowUp,
  type MediaItem,
  type MediaNotes,
  type MediaSource,
  type SpotifyShow,
} from '../media'

/* Video & podcast research: search → filter → summarize → follow-ups → save. */

const STATE_KEY = 'nexus.planner.mediaFlow.v1'
const key = (i: MediaItem) => `${i.source}:${i.id}`
const ageDays = (ymd: string) => (ymd ? (Date.now() - new Date(ymd + 'T12:00:00').getTime()) / 86400_000 : Infinity)

type Order = 'relevance' | 'viewCount' | 'date' | 'rating'
type SortBy = 'search' | 'views' | 'likes' | 'newest' | 'ratio'
interface Summary {
  item: MediaItem
  notes: MediaNotes
}
interface Draft extends FollowUp {
  on: boolean
}
interface Saved {
  src: MediaSource
  q: string
  results: MediaItem[]
  picked: string[]
  summaries: Summary[]
  goal: string
  brief: string
  drafts: Draft[]
  projectId: string
  workstreamId: string
  taskId: string
}
const EMPTY: Saved = { src: 'youtube', q: '', results: [], picked: [], summaries: [], goal: '', brief: '', drafts: [], projectId: '', workstreamId: '', taskId: '' }
function load(): Saved {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') }
  } catch {
    return EMPTY
  }
}

function Step({ n, title, done, children, aside }: { n: number; title: string; done?: boolean; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className={`card util__step ${done ? 'is-done' : ''}`}>
      <div className="util__stephead">
        <span className="util__num">{done ? '✓' : n}</span>
        <h3>{title}</h3>
        <span className="grow" />
        {aside}
      </div>
      {children}
    </section>
  )
}

function Thumb({ it }: { it: MediaItem }) {
  return it.thumb ? <img className="util__thumb" src={it.thumb} alt="" loading="lazy" /> : <span className={`util__thumb util__thumb--${it.source}`}>{it.source === 'youtube' ? '▶' : '🎧'}</span>
}

function MediaResearch() {
  const p = usePlanner()
  const nav = useNav()
  const init = useMemo(load, [])
  const [src, setSrc] = useState<MediaSource>(init.src)
  const [q, setQ] = useState(init.q)
  const [order, setOrder] = useState<Order>('relevance')
  const [within, setWithin] = useState('any')
  const [length, setLength] = useState<'any' | 'short' | 'medium' | 'long'>('any')
  const [results, setResults] = useState<MediaItem[]>(init.results)
  const [shows, setShows] = useState<SpotifyShow[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set(init.picked))
  const [paste, setPaste] = useState('')
  // Filters on the results.
  const [minViews, setMinViews] = useState('')
  const [minLikes, setMinLikes] = useState('')
  const [maxAge, setMaxAge] = useState('')
  const [sortBy, setSortBy] = useState<SortBy>('search')
  // Summaries and what comes after.
  const [summaries, setSummaries] = useState<Summary[]>(init.summaries)
  const [goal, setGoal] = useState(init.goal)
  const [brief, setBrief] = useState(init.brief)
  const [drafts, setDrafts] = useState<Draft[]>(init.drafts)
  const [projectId, setProjectId] = useState(init.projectId)
  const [workstreamId, setWorkstreamId] = useState(init.workstreamId)
  const [taskId, setTaskId] = useState(init.taskId)
  const [useAudio, setUseAudio] = useState(() => localStorage.getItem('nexus.planner.mediaAudio') !== '0')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [needYt, setNeedYt] = useState<null | (() => void)>(null)
  const stop = useRef<AbortController | null>(null)

  useEffect(() => {
    const s: Saved = { src, q, results, picked: [...picked], summaries, goal, brief, drafts, projectId, workstreamId, taskId }
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(s))
    } catch {
      /* full storage: keep going without saving */
    }
  }, [src, q, results, picked, summaries, goal, brief, drafts, projectId, workstreamId, taskId])

  const guard = async (label: string, fn: (interactive: boolean) => Promise<void>, interactive = false) => {
    setBusy(label)
    setErr(null)
    try {
      await fn(interactive)
      setNeedYt(null)
    } catch (e) {
      if (e instanceof GoogleAuthNeeded) setNeedYt(() => () => void guard(label, fn, true))
      else setErr(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const search = () =>
    guard('Searching…', async (i) => {
      if (src === 'youtube') {
        const after = within === 'any' ? undefined : new Date(Date.now() - Number(within) * 86400_000)
        setShows([])
        setResults(await searchYouTube(q.trim(), i, { order, after, duration: length, max: 25 }))
      } else {
        const r = await searchSpotify(q.trim())
        setResults(r.episodes)
        setShows(r.shows)
      }
    })

  const addPasted = () =>
    guard('Reading the links…', async (i) => {
      const r = await resolveLinks(paste, i)
      setResults((cur) => [...r.items, ...cur.filter((x) => !r.items.some((y) => key(y) === key(x)))])
      setPicked((cur) => new Set([...cur, ...r.items.map(key)]))
      setPaste('')
      if (r.skipped.length) setErr(`Skipped ${r.skipped.length} line${r.skipped.length > 1 ? 's' : ''} that ${r.skipped.length > 1 ? 'are not YouTube or Spotify links' : 'is not a YouTube or Spotify link'}.`)
    })

  const hasStats = results.some((r) => r.views != null)
  const shown = useMemo(() => {
    const mv = Number(minViews.replace(/[^\d.]/g, '')) * (/k/i.test(minViews) ? 1e3 : /m/i.test(minViews) ? 1e6 : 1) || 0
    const ml = Number(minLikes.replace(/[^\d.]/g, '')) * (/k/i.test(minLikes) ? 1e3 : /m/i.test(minLikes) ? 1e6 : 1) || 0
    const ma = Number(maxAge) || 0
    const list = results.filter(
      (r) => (!mv || (r.views ?? 0) >= mv) && (!ml || (r.likes ?? 0) >= ml) && (!ma || ageDays(r.published) <= ma),
    )
    const ratio = (r: MediaItem) => (r.views ? (r.likes ?? 0) / r.views : 0)
    const by: Record<SortBy, ((a: MediaItem, b: MediaItem) => number) | null> = {
      search: null,
      views: (a, b) => (b.views ?? -1) - (a.views ?? -1),
      likes: (a, b) => (b.likes ?? -1) - (a.likes ?? -1),
      newest: (a, b) => b.published.localeCompare(a.published),
      ratio: (a, b) => ratio(b) - ratio(a),
    }
    return by[sortBy] ? [...list].sort(by[sortBy]!) : list
  }, [results, minViews, minLikes, maxAge, sortBy])

  const toggle = (k: string) =>
    setPicked((cur) => {
      const n = new Set(cur)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  const pickedItems = results.filter((r) => picked.has(key(r)))

  const ctx = () => {
    const pr = projectId ? store.get('projects', projectId) : undefined
    const t = taskId ? store.get('tasks', taskId) : undefined
    return [goal && `The user wants: ${goal}`, pr && `For the project “${pr.name}”`, t && `and the task “${t.title}”`].filter(Boolean).join(' ')
  }

  const summarize = async () => {
    const items = pickedItems.filter((i) => !summaries.some((s) => key(s.item) === key(i)))
    if (!items.length) return
    const ac = new AbortController()
    stop.current = ac
    setErr(null)
    const failed: string[] = []
    for (let n = 0; n < items.length && !ac.signal.aborted; n++) {
      const it = items[n]
      const head = `${items.length > 1 ? `${n + 1} of ${items.length}: ` : ''}${it.title}`
      setBusy(`${head} · Starting…`)
      try {
        const notes = await summarizeItem(it, ctx(), { useAudio, signal: ac.signal, onStep: (s) => setBusy(`${head} · ${s}`) })
        setSummaries((cur) => [...cur.filter((s) => key(s.item) !== key(it)), { item: it, notes }])
      } catch (e) {
        if (ac.signal.aborted) break
        failed.push(`${it.title}: ${errorText(e)}`)
      }
    }
    stop.current = null
    setBusy(null)
    if (failed.length) setErr(failed.join('\n'))
  }

  const combine = () =>
    guard('Writing one combined brief…', async () => {
      setBrief((await combineSummaries(summaries, goal)).trim())
    })

  const suggest = () =>
    guard('Suggesting follow-ups…', async () => {
      if (!projectId) throw new Error('Choose the project the follow-ups are for first.')
      const items = await proposeFollowUps(summaries, projectId, goal)
      const wsNames = new Set(workstreamsOf(projectId).map((w) => w.name.toLowerCase()))
      const forced = workstreamId ? store.get('workstreams', workstreamId)?.name : undefined
      setDrafts(
        items.map((f) => ({
          ...f,
          workstream: forced ?? f.workstream,
          newWorkstream: forced ? false : !wsNames.has(f.workstream.toLowerCase()),
          on: true,
        })),
      )
    })

  const addTasks = () => {
    if (!projectId) return
    const chosen = drafts.filter((d) => d.on && d.title.trim())
    if (!chosen.length) return
    store.transact(`Added ${chosen.length} follow-up${chosen.length > 1 ? 's' : ''}`, () => {
      const byName = new Map(workstreamsOf(projectId).map((w) => [w.name.toLowerCase(), w.id]))
      for (const d of chosen) {
        let ws = byName.get(d.workstream.trim().toLowerCase())
        if (!ws && d.workstream.trim()) {
          ws = createWorkstream(projectId, d.workstream.trim()).id
          byName.set(d.workstream.trim().toLowerCase(), ws)
        }
        const src = d.source > 0 ? summaries[d.source - 1]?.item : undefined
        createTask({
          title: d.title.trim(),
          projectId,
          workstreamId: ws,
          priority: d.priority,
          estimateHours: d.estimateHours,
          dueDate: d.dueDate,
          notes: [d.why, src ? `From: ${src.title} (${src.channel}) ${src.url}` : `From ${summaries.length} videos and episodes`].filter(Boolean).join('\n'),
        })
      }
    })
    setDrafts((cur) => cur.filter((d) => !d.on))
    nav.toast(`Added ${chosen.length} task${chosen.length > 1 ? 's' : ''}`)
  }

  const saveAll = () => {
    if (!projectId) return
    const to = taskId ? { taskId } : { projectId, workstreamId: workstreamId || null }
    for (const s of summaries) saveMedia(to, s.item, s.notes)
    if (brief && taskId) {
      const t = store.get('tasks', taskId)
      if (t) store.patch('tasks', taskId, { notes: t.notes ? `${t.notes}\n\n${brief}` : brief }, 'Added combined brief')
    }
    const where = taskId ? `“${store.get('tasks', taskId)?.title}”` : workstreamId ? `the ${store.get('workstreams', workstreamId)?.name} workstream` : 'the project'
    nav.toast(`Saved ${summaries.length} summar${summaries.length > 1 ? 'ies' : 'y'} to ${where}`)
  }

  const streams = projectId ? workstreamsOf(projectId) : []
  const tasks = projectId ? p.list('tasks').filter((t) => t.projectId === projectId && t.status !== 'done' && (!workstreamId || t.workstreamId === workstreamId)) : []
  const wsNames = streams.map((w) => w.name)

  return (
    <div className="util">
      <Step n={1} title="Search" done={results.length > 0}>
        <div className="row wrap">
          <Segmented
            value={src}
            onChange={(v) => {
              setSrc(v)
              setResults([])
              setShows([])
            }}
            options={[
              { value: 'youtube', label: '▶ YouTube' },
              { value: 'spotify', label: '🎧 Spotify' },
            ]}
          />
          <input
            className="grow util__q"
            placeholder={src === 'youtube' ? 'What do you want to learn about?' : 'Podcast topic, episode or show'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && q.trim() && void search()}
            aria-label="Search"
          />
          <button className="btn btn--primary" disabled={!!busy || !q.trim()} onClick={() => void search()}>
            Search
          </button>
        </div>
        {src === 'youtube' && (
          <div className="row wrap small util__opts">
            <label>
              Sort by{' '}
              <select value={order} onChange={(e) => setOrder(e.target.value as Order)}>
                <option value="relevance">Best match</option>
                <option value="viewCount">Most viewed</option>
                <option value="rating">Top rated</option>
                <option value="date">Newest</option>
              </select>
            </label>
            <label>
              Released{' '}
              <select value={within} onChange={(e) => setWithin(e.target.value)}>
                <option value="any">Any time</option>
                <option value="7">Past week</option>
                <option value="30">Past month</option>
                <option value="90">Past 3 months</option>
                <option value="365">Past year</option>
              </select>
            </label>
            <label>
              Length{' '}
              <select value={length} onChange={(e) => setLength(e.target.value as typeof length)}>
                <option value="any">Any</option>
                <option value="short">Under 4 min</option>
                <option value="medium">4–20 min</option>
                <option value="long">Over 20 min</option>
              </select>
            </label>
          </div>
        )}
        <details className="util__paste">
          <summary>Or paste a list of links</summary>
          <textarea rows={3} placeholder="One per line: YouTube videos or a playlist, Spotify episodes or a show" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn btn--sm" disabled={!!busy || !paste.trim()} onClick={() => void addPasted()}>
            Add to the results
          </button>
        </details>
        {shows.length > 0 && (
          <div className="row wrap small">
            <span className="dim">Shows:</span>
            {shows.slice(0, 6).map((s) => (
              <button key={s.id} className="chip" onClick={() => void guard('Loading episodes…', async () => setResults(await spotifyShowEpisodes(s.id)))}>
                {s.title}
              </button>
            ))}
          </div>
        )}
        {needYt && (
          <div className="row wrap">
            <span className="small">YouTube search needs your permission once.</span>
            <button className="btn btn--sm btn--primary" onClick={needYt}>
              Allow YouTube
            </button>
          </div>
        )}
      </Step>

      {results.length > 0 && (
        <Step
          n={2}
          title="Filter and pick"
          done={picked.size > 0}
          aside={
            <span className="small dim">
              {shown.length} of {results.length} shown · {picked.size} picked
            </span>
          }
        >
          <div className="row wrap small util__filters">
            {hasStats && (
              <>
                <label>
                  Views at least <input inputMode="numeric" placeholder="e.g. 10k" value={minViews} onChange={(e) => setMinViews(e.target.value)} />
                </label>
                <label>
                  Likes at least <input inputMode="numeric" placeholder="e.g. 500" value={minLikes} onChange={(e) => setMinLikes(e.target.value)} />
                </label>
              </>
            )}
            <label>
              Released within{' '}
              <select value={maxAge} onChange={(e) => setMaxAge(e.target.value)}>
                <option value="">any time</option>
                <option value="7">a week</option>
                <option value="30">a month</option>
                <option value="90">3 months</option>
                <option value="365">a year</option>
                <option value="1095">3 years</option>
              </select>
            </label>
            <label>
              Order{' '}
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)}>
                <option value="search">As found</option>
                {hasStats && <option value="views">Most views</option>}
                {hasStats && <option value="likes">Most likes</option>}
                {hasStats && <option value="ratio">Best like ratio</option>}
                <option value="newest">Newest</option>
              </select>
            </label>
            <button className="linkbtn" onClick={() => setPicked(new Set([...picked, ...shown.map(key)]))}>
              Pick all shown
            </button>
            {picked.size > 0 && (
              <button className="linkbtn" onClick={() => setPicked(new Set())}>
                Clear
              </button>
            )}
          </div>
          {!hasStats && src === 'spotify' && <p className="small dim">Spotify doesn’t share plays or likes, so podcast episodes filter by release date only.</p>}
          <div className="util__results">
            {shown.map((it) => {
              const k = key(it)
              const done = summaries.some((s) => key(s.item) === k)
              return (
                <label key={k} className={`util__res ${picked.has(k) ? 'is-on' : ''}`}>
                  <input type="checkbox" checked={picked.has(k)} onChange={() => toggle(k)} />
                  <Thumb it={it} />
                  <span className="util__resmain">
                    <b>{it.title}</b>
                    <span className="small dim">{[it.channel, fmtLen(it.durationSec), done && '✓ summarized'].filter(Boolean).join(' · ')}</span>
                    {it.description && <span className="small util__desc">{it.description.replace(/\s+/g, ' ').slice(0, 180)}</span>}
                  </span>
                  <span className="util__stats small">
                    {it.views != null && (
                      <span title={`${it.views.toLocaleString()} views`}>
                        <b>{fmtCount(it.views)}</b> views
                      </span>
                    )}
                    {it.likes != null && (
                      <span title={`${it.likes.toLocaleString()} likes`}>
                        <b>{fmtCount(it.likes)}</b> likes
                      </span>
                    )}
                    <span title={it.published}>{fmtAge(it.published)}</span>
                    <a href={it.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                      open ↗
                    </a>
                  </span>
                </label>
              )
            })}
            {!shown.length && <p className="small dim">Nothing matches these filters.</p>}
          </div>
        </Step>
      )}

      {(picked.size > 0 || summaries.length > 0) && (
        <Step n={3} title="Summarize with AI" done={summaries.length > 0 && pickedItems.every((i) => summaries.some((s) => key(s.item) === key(i)))}>
          <input className="util__goal" placeholder="Optional: what you want from these (e.g. ideas for our launch plan)" value={goal} onChange={(e) => setGoal(e.target.value)} />
          <div className="row wrap">
            <button className="btn btn--primary" disabled={!!busy || !hasClaudeKey() || !pickedItems.some((i) => !summaries.some((s) => key(s.item) === key(i)))} onClick={() => void summarize()}>
              ✨ Summarize {pickedItems.filter((i) => !summaries.some((s) => key(s.item) === key(i))).length || ''} picked
            </button>
            {pickedItems.some((i) => i.source === 'spotify') && (
              <label className="small row">
                <input
                  type="checkbox"
                  checked={useAudio}
                  onChange={(e) => {
                    setUseAudio(e.target.checked)
                    localStorage.setItem('nexus.planner.mediaAudio', e.target.checked ? '1' : '0')
                  }}
                />{' '}
                Transcribe episode audio (uses AssemblyAI credit)
              </label>
            )}
            {summaries.length > 1 && (
              <button className="btn" disabled={!!busy} onClick={() => void combine()}>
                Combine into one brief
              </button>
            )}
            {!hasClaudeKey() && <span className="small dim">Needs the Claude key in Settings.</span>}
          </div>
          {brief && (
            <div className="util__brief">
              <div className="row">
                <b>Combined brief</b>
                <span className="grow" />
                <button className="linkbtn" onClick={() => void navigator.clipboard.writeText(brief).then(() => nav.toast('Copied'))}>
                  Copy
                </button>
                <button className="linkbtn" onClick={() => setBrief('')}>
                  Remove
                </button>
              </div>
              <p>{brief}</p>
            </div>
          )}
          {summaries.map((s) => (
            <details key={key(s.item)} className="util__sum" open={summaries.length <= 3}>
              <summary>
                <Thumb it={s.item} />
                <span className="grow">
                  <b>{s.item.title}</b>
                  <span className="small dim">
                    {s.item.channel} · <span className={`util__basis util__basis--${s.notes.basis}`}>{BASIS_LABEL[s.notes.basis]}</span>
                  </span>
                </span>
                <button
                  className="linkbtn"
                  onClick={(e) => {
                    e.preventDefault()
                    setSummaries((cur) => cur.filter((x) => x !== s))
                  }}
                >
                  ✕
                </button>
              </summary>
              <p>{s.notes.summary}</p>
              {s.notes.keyPoints.length > 0 && (
                <ul>
                  {s.notes.keyPoints.map((k, i) => (
                    <li key={i}>{k}</li>
                  ))}
                </ul>
              )}
            </details>
          ))}
        </Step>
      )}

      {summaries.length > 0 && (
        <Step n={4} title="Follow-ups and save">
          <div className="row wrap util__dest">
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value)
                setWorkstreamId('')
                setTaskId('')
                setDrafts([])
              }}
              aria-label="Project"
            >
              <option value="">Choose a project…</option>
              {projectTree((x) => x.status === 'active').map(({ project, depth }) => (
                <option key={project.id} value={project.id}>
                  {'  '.repeat(depth)}
                  {project.icon} {project.name}
                </option>
              ))}
            </select>
            {projectId && (
              <select
                value={workstreamId}
                onChange={(e) => {
                  setWorkstreamId(e.target.value)
                  setTaskId('')
                }}
                aria-label="Workstream"
              >
                <option value="">Any workstream (AI places each)</option>
                {streams.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.icon ? `${w.icon} ` : ''}
                    {w.name}
                  </option>
                ))}
              </select>
            )}
            {projectId && (
              <select value={taskId} onChange={(e) => setTaskId(e.target.value)} aria-label="Task">
                <option value="">Save on the {workstreamId ? 'workstream' : 'project'}</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    ↳ {t.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          {projectId && (
            <div className="row wrap">
              <button className="btn btn--primary" disabled={!!busy || !hasClaudeKey()} onClick={() => void suggest()}>
                ✨ Suggest follow-up tasks
              </button>
              <button className="btn" onClick={saveAll}>
                💾 Save {summaries.length} summar{summaries.length > 1 ? 'ies' : 'y'} to the {taskId ? 'task' : workstreamId ? 'workstream' : 'project'}
                {brief && taskId ? ' + brief to its notes' : ''}
              </button>
            </div>
          )}
          {drafts.length > 0 && (
            <div className="util__drafts">
              {drafts.map((d, i) => {
                const set = (patch: Partial<Draft>) => setDrafts((cur) => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                return (
                  <div key={i} className={`util__draft ${d.on ? '' : 'is-off'}`}>
                    <input type="checkbox" checked={d.on} onChange={(e) => set({ on: e.target.checked })} aria-label="Include" />
                    <div className="grow">
                      <input className="util__dtitle" value={d.title} onChange={(e) => set({ title: e.target.value })} aria-label="Task title" />
                      <div className="small dim">
                        {d.why}
                        {d.source > 0 && summaries[d.source - 1] ? ` · from ${summaries[d.source - 1].item.title}` : ''}
                      </div>
                    </div>
                    <input
                      className="util__dws"
                      list="util-ws"
                      value={d.workstream}
                      onChange={(e) => set({ workstream: e.target.value, newWorkstream: !wsNames.some((n) => n.toLowerCase() === e.target.value.trim().toLowerCase()) })}
                      aria-label="Workstream"
                      title={d.newWorkstream ? 'A new workstream will be made' : ''}
                    />
                    {d.newWorkstream && <span className="chip small">new</span>}
                    <select value={d.priority} onChange={(e) => set({ priority: e.target.value as Draft['priority'] })} aria-label="Priority">
                      <option value="high">High</option>
                      <option value="med">Med</option>
                      <option value="low">Low</option>
                    </select>
                    <span className="small dim">{d.estimateHours}h</span>
                  </div>
                )
              })}
              <datalist id="util-ws">
                {wsNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              <button className="btn btn--primary" disabled={!drafts.some((d) => d.on)} onClick={addTasks}>
                ＋ Add {drafts.filter((d) => d.on).length} task{drafts.filter((d) => d.on).length === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </Step>
      )}

      {(busy || err) && (
        <div className="util__status">
          {busy && (
            <span className="small">
              ⏳ {busy}
              {stop.current && (
                <button className="btn btn--sm btn--ghost" onClick={() => stop.current?.abort()}>
                  Stop
                </button>
              )}
            </span>
          )}
          {err && <div className="danger-text util__err">{err}</div>}
        </div>
      )}

      {(results.length > 0 || summaries.length > 0) && (
        <button
          className="linkbtn small util__reset"
          onClick={() => {
            if (summaries.length && !confirm('Start over? Summaries you haven’t saved will be cleared.')) return
            setResults([])
            setPicked(new Set())
            setSummaries([])
            setDrafts([])
            setBrief('')
            setErr(null)
          }}
        >
          Start over
        </button>
      )}
    </div>
  )
}

type Tab = 'new' | 'following' | 'research'
const TABS: { id: Tab; label: string }[] = [
  { id: 'new', label: 'New episodes' },
  { id: 'following', label: 'Following' },
  { id: 'research', label: 'Research' },
]

/** Media & feeds: new videos and episodes from what you follow, the list of sources, and the research tool. */
export function UtilitiesView() {
  const p = usePlanner()
  const [tab, setTab] = useState<Tab>(() => {
    const v = localStorage.getItem('nexus.planner.mediaTab')
    return v === 'following' || v === 'research' ? v : 'new'
  })
  const fresh = p.list('mediaEpisodes').filter((e) => !e.readAt && !p.get('mediaSubs', e.subId)?.muted).length
  const pick = (t: Tab) => {
    setTab(t)
    localStorage.setItem('nexus.planner.mediaTab', t)
  }
  return (
    <div className="view mfview">
      <div className="view__head">
        <h2>Media &amp; feeds</h2>
      </div>
      <div className="mf__tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`mf__tab ${tab === t.id ? 'is-on' : ''}`} onClick={() => pick(t.id)}>
            {t.label}
            {t.id === 'new' && fresh > 0 && <span className="mf__count">{fresh}</span>}
          </button>
        ))}
      </div>
      {tab === 'new' && <NewEpisodes />}
      {tab === 'following' && <Following />}
      {tab === 'research' && <MediaResearch />}
    </div>
  )
}
