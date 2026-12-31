import { useEffect, useMemo, useRef, useState } from 'react'
import { usePlanner } from '../store'
import { errorText, useNav } from '../ui'
import { formatHours } from '../dates'
import { GoogleAuthNeeded, listLabelsByInbox, type GmailLabel } from '../google'
import { accountLabel, allInboxes } from '../mailAccounts'
import { hasClaudeKey } from '../claude'
import { money } from '../aiUsage'
import { setNowPick } from '../nowPick'
import {
  buildEdition,
  dayKey,
  deleteDigest,
  digestLabels,
  newsletters,
  pickedLabelCount,
  readIds,
  saveDigest,
  savedDays,
  savedDigest,
  setDigestLabels,
  setRead,
  writeUp,
} from '../digest'
import { skyNotes } from '../sky'
import { findPlaces, getPlace, getUnits, hereNow, setPlace, setUnits, weatherFor, weatherLine, worldFor, type Place, type Weather, type WorldDay } from '../world'
import type { DigestStory } from '../types'
import { ProviderLogo } from '../components/ProviderLogo'

const SECTION_TITLE: Record<DigestStory['section'], string> = {
  work: 'The day’s work',
  docs: 'Documents produced',
  newsletters: 'From the newsletters',
  media: 'New on your feeds',
  world: 'Around the world',
}

const parseDay = (k: string) => new Date(k + 'T12:00:00')
const shift = (k: string, n: number) => dayKey(new Date(parseDay(k).getTime() + n * 86400_000))
const dayOfYear = (d: Date) => Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400_000)

/** A typographic stand-in when a story has no picture. */
function Plate({ text, hue }: { text: string; hue: number }) {
  return (
    <div className="np__plate" style={{ ['--h' as string]: hue }} aria-hidden>
      <span>{(text.match(/\p{L}|\p{N}/u)?.[0] ?? '•').toUpperCase()}</span>
    </div>
  )
}
const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

function Story({
  s,
  big,
  read,
  onRead,
  onOpen,
  withPicture,
}: {
  s: DigestStory
  big?: boolean
  read: boolean
  onRead: () => void
  onOpen?: () => void
  withPicture?: boolean
}) {
  const pic = s.image ? <img className="np__img" src={s.image} alt="" loading="lazy" /> : withPicture ? <Plate text={s.kicker || s.title} hue={hueOf(s.kicker || s.title)} /> : null
  return (
    <article className={`np__story ${big ? 'np__story--lead' : ''} ${read ? 'is-read' : ''}`} data-id={s.id}>
      {s.kicker && <div className="np__kicker">{s.kicker}</div>}
      <h3 className="np__head">
        {onOpen ? (
          <button className="np__headlink" onClick={onOpen}>
            {s.title}
          </button>
        ) : (
          s.title
        )}
      </h3>
      {pic && <figure className="np__fig">{pic}</figure>}
      {s.summary && <p className={`np__deck ${big ? 'np__dropcap' : ''}`}>{s.summary}</p>}
      <div className="np__foot">
        <button className="np__mark" onClick={onRead} aria-pressed={read} title={read ? 'Read: click to mark unread' : 'Mark as read'}>
          {read ? '✓ Read' : 'Mark read'}
        </button>
      </div>
    </article>
  )
}

export function DigestView() {
  const p = usePlanner()
  const nav = useNav()
  const [day, setDay] = useState(() => dayKey(new Date()))
  const [read, setReadState] = useState<Set<string>>(() => readIds(dayKey(new Date())))
  const [nl, setNl] = useState<DigestStory[] | null>(null)
  const [nlNeed, setNlNeed] = useState(false)
  const [nlErr, setNlErr] = useState<string | null>(null)
  const [weather, setWeather] = useState<Weather | null>(null)
  const [world, setWorld] = useState<WorldDay | null>(null)
  const [worldErr, setWorldErr] = useState<string | null>(null)
  const [ai, setAi] = useState<{ day: string; lead: string; stories: Record<string, { title: string; summary: string }> } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [setup, setSetup] = useState(false)
  const [place, setPlaceState] = useState<Place | null>(getPlace)
  const stop = useRef<AbortController | null>(null)
  const today = dayKey(new Date())
  const saved = savedDigest(day)

  useEffect(() => {
    setReadState(readIds(day))
    setNl(null)
    setNlErr(null)
    setWeather(null)
    setWorld(null)
    setWorldErr(null)
    const d = parseDay(day)
    let live = true
    void worldFor(d).then((w) => live && setWorld(w)).catch((e) => live && setWorldErr(errorText(e)))
    if (place) void weatherFor(place, d).then((w) => live && setWeather(w)).catch(() => {})
    if (!saved) loadNewsletters(false)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, place])

  const loadNewsletters = (interactive: boolean) => {
    setNlNeed(false)
    void newsletters(day, interactive)
      .then(setNl)
      .catch((e) => {
        if (e instanceof GoogleAuthNeeded) setNlNeed(true)
        else setNlErr(errorText(e))
        setNl([])
      })
  }

  const live = useMemo(() => buildEdition(day), [p, day])
  const sky = useMemo(() => skyNotes(parseDay(day)), [day])
  // A saved edition shows as it was kept; otherwise the live one.
  const base: DigestStory[] = saved ? saved.edition.stories : [...live.stories, ...(nl ?? [])]
  const stories = base.map((s) => (ai?.day === day && ai.stories[s.id] ? { ...s, ...ai.stories[s.id] } : s))
  const lead = ai?.day === day ? ai.lead : saved ? String(saved.edition.stats?.lead ?? '') : ''
  const by = (sec: DigestStory['section']) => stories.filter((s) => s.section === sec)
  const work = by('work')
  const [top, ...rest] = work
  const stats = live.stats
  const toggle = (id: string) => {
    const n = new Set(read)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setReadState(n)
    setRead(day, n)
  }
  const allRead = () => {
    const n = new Set([...read, ...stories.map((s) => s.id)])
    setReadState(n)
    setRead(day, n)
  }
  const open = (s: DigestStory) => {
    const r = s.ref
    if (!r) return undefined
    if (r.task) return () => nav.openTask(r.task!)
    if (r.routine)
      return () => {
        setNowPick(`r:${r.routine}`)
        nav.go({ name: 'routines' })
      }
    if (r.project) return () => nav.go({ name: 'project', id: r.project! })
    if (r.url) return () => window.open(r.url, '_blank', 'noopener')
    return undefined
  }
  const unreadN = stories.filter((s) => !read.has(s.id)).length
  const d = parseDay(day)

  const save = () => {
    saveDigest(
      day,
      stories,
      {
        stats: { hours: stats.hours, tasksDone: stats.tasksDone, routinesDone: stats.routinesDone, docs: stats.docs, ...(lead ? { lead } : {}) },
        weather: weather ? weatherLine(weather) : null,
        sky,
      },
      read,
    )
  }
  const write = async () => {
    setBusy('Writing the front page…')
    setErr(null)
    stop.current = new AbortController()
    try {
      const r = await writeUp({ ...live, stories: work.filter((s) => !s.id.startsWith('nl:')) }, stop.current.signal)
      setAi({ day, ...r })
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(null)
      stop.current = null
    }
  }

  const days = savedDays()
  const weatherText = weather ? weatherLine(weather) : saved?.edition.weather ?? null

  return (
    <div className="view digestview">
      <div className="np__tools">
        <div className="np__daynav">
          <button className="btn btn--sm" onClick={() => setDay(shift(day, -1))} aria-label="Day before">
            ‹
          </button>
          <button className={`btn btn--sm ${day === today ? 'btn--primary' : ''}`} onClick={() => setDay(today)}>
            Today
          </button>
          <button className="btn btn--sm" onClick={() => setDay(shift(day, 1))} disabled={day >= today} aria-label="Day after">
            ›
          </button>
          {days.length > 0 && (
            <select className="input input--sm" value={days.includes(day) ? day : ''} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Saved digests">
              <option value="">Saved digests ({days.length})</option>
              {days.map((k) => (
                <option key={k} value={k}>
                  {parseDay(k).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                </option>
              ))}
            </select>
          )}
        </div>
        <span className="grow" />
        <span className="small dim">{unreadN ? `${unreadN} unread` : 'All read'}</span>
        {unreadN > 0 && (
          <button className="btn btn--sm" onClick={allRead}>
            ✓ Mark all read
          </button>
        )}
        {hasClaudeKey() && !saved && (
          <button className="btn btn--sm" onClick={() => void write()} disabled={!!busy || !work.length} title="Claude writes the headlines and a front-page paragraph from the day’s facts">
            ✨ Write it up
          </button>
        )}
        {saved ? (
          <>
            <button className="btn btn--sm" onClick={save} title="Save again with today’s read marks">
              ✓ Saved
            </button>
            <button className="btn btn--sm btn--ghost" onClick={() => confirm('Delete this saved digest? The live page stays.') && deleteDigest(day)}>
              Delete saved
            </button>
          </>
        ) : (
          <button className="btn btn--sm btn--primary" onClick={save}>
            💾 Save digest
          </button>
        )}
        <button className="btn btn--sm" onClick={() => window.print()} aria-label="Print">
          🖨
        </button>
        <button className={`btn btn--sm ${setup ? 'is-on' : ''}`} onClick={() => setSetup(!setup)} aria-expanded={setup} title="Weather place, units and newsletter label">
          ⚙
        </button>
      </div>
      {setup && <DigestSetup place={place} onPlace={(pl) => { setPlace(pl); setPlaceState(pl) }} onLabel={() => !saved && loadNewsletters(false)} />}
      {(busy || err) && (
        <div className="np__status small">
          {busy && (
            <span>
              ⏳ {busy}{' '}
              <button className="linkbtn" onClick={() => stop.current?.abort()}>
                Stop
              </button>
            </span>
          )}
          {err && <span className="danger-text">{err}</span>}
        </div>
      )}

      <div className="np">
        <header className="np__mast">
          <div className="np__ear">
            {weatherText ? (
              <>
                <b>Weather</b>
                <span>{weatherText}</span>
              </>
            ) : (
              <button className="linkbtn" onClick={() => setSetup(true)}>
                Add your town for the weather
              </button>
            )}
          </div>
          <div className="np__title">
            <h1>The Nexus Daily</h1>
            <div className="np__motto">All the work that’s fit to print</div>
          </div>
          <div className="np__ear np__ear--r">
            <b>
              Vol. {d.getFullYear()} · No. {dayOfYear(d)}
            </b>
            <span>{saved ? `Saved edition, ${new Date(saved.savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : day === today ? 'Live edition' : 'Late edition'}</span>
          </div>
        </header>
        <div className="np__dateline">
          <span>{d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span>
          <span className="np__stats">
            <span>
              <b>{formatHours(stats.hours)}</b> worked
            </span>
            <span>
              <b>{stats.tasksDone}</b> tasks done
            </span>
            <span>
              <b>{stats.routinesDone}</b> routines
            </span>
            <span>
              <b>{stats.docs}</b> documents
            </span>
            {stats.aiUsd > 0 && (
              <span>
                <b>{money(stats.aiUsd)}</b> AI
              </span>
            )}
          </span>
        </div>

        {lead && <p className="np__leadpara np__dropcap">{lead}</p>}

        <div className="np__front">
          <div className="np__leadcol">
            {top ? (
              <Story s={top} big read={read.has(top.id)} onRead={() => toggle(top.id)} onOpen={open(top)} withPicture />
            ) : (
              <article className="np__story np__story--lead np__quiet">
                <div className="np__kicker">Quiet day</div>
                <h3 className="np__head">No work logged {day === today ? 'yet today' : 'this day'}</h3>
                <p className="np__deck">Start a task’s timer, finish a task or tick off a routine and it makes the paper. Time logged by hand counts too.</p>
              </article>
            )}
          </div>
          <aside className="np__side">
            <h4 className="np__sec">In brief</h4>
            <div className="np__nl">
              <div className="np__nlhead">{SECTION_TITLE.newsletters}</div>
              {nlNeed && (
                <p className="np__none">
                  Gmail needs your sign-in.{' '}
                  <button className="linkbtn" onClick={() => loadNewsletters(true)}>
                    Sign in
                  </button>
                </p>
              )}
              {nlErr && <p className="np__none">{nlErr}</p>}
              {!saved && nl === null && !nlNeed && <p className="np__none">Checking your inboxes…</p>}
              {by('newsletters').map((s) => (
                <Story key={s.id} s={s} read={read.has(s.id)} onRead={() => toggle(s.id)} onOpen={open(s)} />
              ))}
              {(saved || nl !== null) && by('newsletters').length === 0 && !nlNeed && !nlErr && (
                <p className="np__none">
                  {pickedLabelCount() ? `No newsletters ${day === today ? 'today' : 'that day'}.` : 'No labels picked.'}{' '}
                  <button className="linkbtn" onClick={() => setSetup(true)}>
                    Pick labels
                  </button>
                </p>
              )}
            </div>
            {rest.slice(0, 4).map((s) => (
              <Story key={s.id} s={s} read={read.has(s.id)} onRead={() => toggle(s.id)} onOpen={open(s)} />
            ))}
            {rest.length === 0 && <p className="np__none">Nothing else on the books.</p>}
          </aside>
        </div>

        {rest.length > 4 && (
          <section className="np__band">
            <h4 className="np__sec">More from the day</h4>
            <div className="np__cols">
              {rest.slice(4).map((s) => (
                <Story key={s.id} s={s} read={read.has(s.id)} onRead={() => toggle(s.id)} onOpen={open(s)} />
              ))}
            </div>
          </section>
        )}

        <div className="np__grid">
          <section className="np__band">
            <h4 className="np__sec">{SECTION_TITLE.docs}</h4>
            {by('docs').length ? (
              by('docs').map((s) => <Story key={s.id} s={s} read={read.has(s.id)} onRead={() => toggle(s.id)} onOpen={open(s)} />)
            ) : (
              <p className="np__none">No new documents. Set an output file on a task or routine and it shows here when done.</p>
            )}
          </section>
          <section className="np__band">
            <h4 className="np__sec">{SECTION_TITLE.media}</h4>
            {by('media').length ? (
              <div className="np__media">
                {by('media').map((s) => (
                  <Story key={s.id} s={s} read={read.has(s.id)} onRead={() => toggle(s.id)} onOpen={open(s)} />
                ))}
              </div>
            ) : (
              <p className="np__none">
                No new episodes.{' '}
                <button className="linkbtn" onClick={() => nav.go({ name: 'utilities' })}>
                  Follow channels and feeds
                </button>
              </p>
            )}
          </section>
        </div>

        <footer className="np__world">
          <section>
            <h4 className="np__sec">Weather &amp; sky</h4>
            {weatherText && <p className="np__wx">{weatherText}</p>}
            <ul className="np__sky">
              {(saved?.edition.sky ?? sky).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </section>
          <section>
            <h4 className="np__sec">On this day</h4>
            {world?.onThisDay.length ? (
              <ul className="np__otd">
                {world.onThisDay.map((o) => (
                  <li key={o.title + o.text}>
                    <b>{o.title}</b> {o.url ? <a href={o.url} target="_blank" rel="noreferrer">{o.text}</a> : o.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="np__none">{worldErr ? `Could not reach Wikipedia: ${worldErr}` : world ? 'Nothing listed.' : 'Loading…'}</p>
            )}
          </section>
          <section>
            <h4 className="np__sec">In the news</h4>
            {world?.picture?.image && (
              <figure className="np__fig np__potd">
                <img className="np__img" src={world.picture.image} alt={world.picture.text} loading="lazy" />
                <figcaption>{world.picture.text}</figcaption>
              </figure>
            )}
            {world?.news.length ? (
              <ul className="np__otd">
                {world.news.map((n) => (
                  <li key={n.text}>{n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.text}</a> : n.text}</li>
                ))}
              </ul>
            ) : (
              <p className="np__none">{world ? 'No headlines for this day.' : worldErr ? '' : 'Loading…'}</p>
            )}
            {world && !world.picture?.image && world.picture?.text && <p className="np__none">{world.picture.text}</p>}
          </section>
        </footer>
        <div className="np__colophon">Printed from your planner. Weather: Open-Meteo. World: Wikipedia. Sky: worked out on this device.</div>
      </div>
    </div>
  )
}

function DigestSetup({ place, onPlace, onLabel }: { place: Place | null; onPlace: (p: Place | null) => void; onLabel: () => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Place[]>([])
  const [units, setU] = useState(getUnits())
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="card np__setup">
      <div className="np__setrow">
        <b>Weather for</b>
        <span className="dim small">{place ? place.name : 'no place set'}</span>
        <input className="input input--sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Town or city" aria-label="Town or city" onKeyDown={(e) => e.key === 'Enter' && void findPlaces(q).then(setFound).catch((x) => setErr(errorText(x)))} />
        <button className="btn btn--sm" onClick={() => void findPlaces(q).then(setFound).catch((x) => setErr(errorText(x)))} disabled={!q.trim()}>
          Find
        </button>
        <button className="btn btn--sm" onClick={() => void hereNow().then(onPlace).catch((x) => setErr(errorText(x)))}>
          📍 Use my location
        </button>
        {place && (
          <button className="btn btn--sm btn--ghost" onClick={() => onPlace(null)}>
            Clear
          </button>
        )}
        <span className="pl-seg pl-seg--sm" role="group" aria-label="Units">
          {(['F', 'C'] as const).map((u) => (
            <button key={u} className={`pl-seg__btn ${units === u ? 'is-on' : ''}`} onClick={() => { setUnits(u); setU(u); if (place) onPlace({ ...place }) }}>
              °{u}
            </button>
          ))}
        </span>
      </div>
      {found.length > 0 && (
        <div className="np__setrow">
          {found.map((f) => (
            <button key={f.name + f.lat} className="btn btn--sm" onClick={() => { onPlace(f); setFound([]); setQ('') }}>
              {f.name}
            </button>
          ))}
        </div>
      )}
      <LabelPicker onChange={onLabel} />
      {err && <p className="small danger-text">{err}</p>}
    </div>
  )
}

/** Pick, for each inbox, the Gmail labels whose emails go in the newsletters. */
function LabelPicker({ onChange }: { onChange: () => void }) {
  const [byInbox, setByInbox] = useState<Record<string, GmailLabel[]> | null>(null)
  const [picks, setPicks] = useState(digestLabels)
  const [need, setNeed] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = (interactive: boolean) => {
    setNeed(false)
    setErr(null)
    listLabelsByInbox(interactive, allInboxes())
      .then(setByInbox)
      .catch((e) => (e instanceof GoogleAuthNeeded ? setNeed(true) : setErr(errorText(e))))
  }
  useEffect(() => load(false), [])
  const toggle = (inbox: string, l: GmailLabel) => {
    const cur = picks[inbox] ?? []
    const on = cur.some((x) => x.name.toLowerCase() === l.name.toLowerCase())
    const next = { ...picks, [inbox]: on ? cur.filter((x) => x.name.toLowerCase() !== l.name.toLowerCase()) : [...cur, l] }
    setPicks(next)
    setDigestLabels(next)
    onChange()
  }
  return (
    <div className="np__labels">
      <b>Newsletters: pick labels in each inbox</b>
      {need && (
        <p className="small">
          Gmail needs your sign-in to list labels.{' '}
          <button className="linkbtn" onClick={() => load(true)}>
            Sign in
          </button>
        </p>
      )}
      {err && <p className="small danger-text">{err}</p>}
      {!byInbox && !need && !err && <p className="small dim">Loading your labels…</p>}
      {byInbox &&
        allInboxes().map((inbox) => {
          const cur = picks[inbox] ?? []
          const listed = (byInbox[inbox] ?? []).filter((l) => l.type === 'user' || l.id === 'STARRED' || l.id === 'IMPORTANT')
          // A picked label the inbox doesn't list (such as the old default) still shows, so it can be unticked.
          const labels = [...listed, ...cur.filter((c) => !listed.some((l) => l.name.toLowerCase() === c.name.toLowerCase()))]
          return (
            <div key={inbox} className="np__labelrow">
              <span className="np__inbox"><ProviderLogo account={inbox} /> {accountLabel(inbox)}</span>
              {labels.length === 0 && <span className="small dim">No labels (or this inbox could not be read).</span>}
              {labels.map((l) => {
                const on = cur.some((x) => x.name.toLowerCase() === l.name.toLowerCase())
                return (
                  <button key={l.id} className={`mtag ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggle(inbox, l)}>
                    {l.name}
                  </button>
                )
              })}
            </div>
          )
        })}
      <span className="small dim">Emails with a picked label show at the top of In brief, with their picture. Picks and your town stay in this browser.</span>
    </div>
  )
}
