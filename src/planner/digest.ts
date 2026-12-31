/**
 * The daily digest: a newspaper-style page about one day, built from what the
 * planner logged (work time, finished tasks, routines, meetings, documents
 * produced, AI spend) plus new episodes from Media & feeds and newsletters
 * from Gmail. Headlines are written from the facts by the app; "Write it up"
 * asks Claude for livelier copy from the same facts (no email text is sent).
 *
 * A digest can be saved for the day. A saved newsletter entry keeps only the
 * sender, subject and link, never the email text.
 */
import { newId, store } from './store'
import { formatHours } from './dates'
import { labelSearchTerm, newsletterArt, searchThreads, threadUrl, type GmailLabel } from './google'
import { isMockMode } from '../lib/gmail'
import { server } from './media'
import { allInboxes } from './mailAccounts'
import { periodKeyLabel } from './routines'
import { askClaude } from './claudeHelpers'
import type { Digest, DigestStory } from './types'

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const sameDay = (iso: string | null | undefined, day: string) => !!iso && dayKey(new Date(iso)) === day
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

export interface DayStats {
  hours: number
  tasksDone: number
  routinesDone: number
  docs: number
  meetings: number
  aiUsd: number
  topProject?: string
}

export interface Edition {
  day: string
  stories: DigestStory[]
  stats: DayStats
}

/** Everything the planner knows about a day, as stories. */
export function buildEdition(day: string): Edition {
  const stories: DigestStory[] = []
  const tasks = store.list('tasks')
  const projName = (id?: string | null) => (id ? store.get('projects', id)?.name : undefined) ?? 'Personal'

  // Work time by task, and tasks finished.
  const byTask = new Map<string, number>()
  let hours = 0
  for (const a of store.list('activity')) {
    if (a.kind !== 'work' || !a.hours || !sameDay(a.at, day)) continue
    hours += a.hours
    if (a.taskId) byTask.set(a.taskId, (byTask.get(a.taskId) ?? 0) + a.hours)
  }
  const done = tasks.filter((t) => t.status === 'done' && sameDay(t.completedAt, day))
  const touched = new Set([...byTask.keys(), ...done.map((t) => t.id)])
  const byProject = new Map<string, { hours: number; worked: { title: string; h: number; id: string }[]; finished: { title: string; id: string }[] }>()
  for (const id of touched) {
    const t = store.get('tasks', id)
    if (!t) continue
    const g = byProject.get(t.projectId) ?? { hours: 0, worked: [], finished: [] }
    const h = byTask.get(id) ?? 0
    g.hours += h
    if (h) g.worked.push({ title: t.title, h, id })
    if (t.status === 'done' && sameDay(t.completedAt, day)) g.finished.push({ title: t.title, id })
    byProject.set(t.projectId, g)
  }
  const projects = [...byProject.entries()].sort((a, b) => b[1].hours - a[1].hours || b[1].finished.length - a[1].finished.length)
  projects.forEach(([pid, g], i) => {
    const pr = store.get('projects', pid)
    const name = pr ? `${pr.icon ? pr.icon + ' ' : ''}${pr.name}` : 'Personal'
    const worked = g.worked.sort((a, b) => b.h - a.h)
    const head =
      i === 0 && g.hours
        ? `${pr?.name ?? 'Personal'} leads the day with ${formatHours(g.hours)} of work`
        : g.finished.length && !g.hours
          ? `${plural(g.finished.length, 'task')} wrapped up on ${pr?.name ?? 'personal work'}`
          : `${formatHours(g.hours)} on ${pr?.name ?? 'personal work'}`
    const parts: string[] = []
    if (worked.length) parts.push(`Time went into ${list(worked.slice(0, 4).map((w) => `“${w.title}” (${formatHours(w.h)})`))}${worked.length > 4 ? ` and ${plural(worked.length - 4, 'more task')}` : ''}.`)
    if (g.finished.length) parts.push(`Finished: ${list(g.finished.slice(0, 5).map((f) => `“${f.title}”`))}.`)
    if (pr?.goal) parts.push(`The goal: ${pr.goal}.`)
    stories.push({
      id: `work:${pid}`,
      section: 'work',
      kicker: name,
      title: head,
      summary: parts.join(' '),
      ref: { project: pid, task: worked[0]?.id ?? g.finished[0]?.id },
      image: pr?.headerImage ?? null,
    })
  })

  // Routines done or worked on.
  let routinesDone = 0
  for (const c of store.list('routineChecks')) {
    const r = store.get('routineItems', c.itemId)
    if (!r) continue
    const finished = c.status !== 'skipped' && sameDay(c.completedAt, day)
    const workedH = (c.workLog ?? []).filter((w) => sameDay(w.start, day)).reduce((s, w) => s + Math.max(0, (Date.parse(w.end ?? new Date().toISOString()) - Date.parse(w.start)) / 3600_000), 0)
    if (!finished && workedH < 1 / 60) continue
    if (finished) routinesDone++
    const steps = (r.steps ?? []).length
    const ticked = Object.values(c.stepState ?? {}).filter((s) => s?.doneAt).length
    stories.push({
      id: `routine:${c.id}`,
      section: 'work',
      kicker: `🔁 ${projName(r.projectId)}`,
      title: finished ? `${r.title}: done for ${periodKeyLabel(c.period)}` : `${r.title} under way`,
      summary: [
        workedH >= 1 / 60 ? `${formatHours(workedH)} logged.` : c.hours ? `${formatHours(c.hours)} logged.` : '',
        steps ? `${ticked} of ${plural(steps, 'step')} ticked.` : '',
        c.outputName ? `Produced “${c.outputName}”.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      ref: { routine: r.id, project: r.projectId ?? undefined },
    })
  }

  // Meetings held.
  const meetings = store.list('meetings').filter((m) => sameDay(m.startedAt, day))
  for (const m of meetings)
    stories.push({
      id: `meeting:${m.id}`,
      section: 'work',
      kicker: `🎙 ${projName(m.projectId)}`,
      title: `Meeting: ${m.title}`,
      summary: (m.summary || `${Math.round(m.durationSec / 60)} minutes recorded.`).slice(0, 320) + (m.actionItems?.length ? ` ${plural(m.actionItems.length, 'action item')}.` : ''),
      ref: { project: m.projectId ?? undefined },
    })

  // Documents produced.
  let docs = 0
  for (const t of done) {
    const o = t.output
    if (!o?.name && !o?.url) continue
    docs++
    stories.push({ id: `doc:t:${t.id}`, section: 'docs', kicker: projName(t.projectId), title: o.name || o.url || 'Output', summary: `From “${t.title}”.${o.expected ? ` Expected: ${o.expected}.` : ''}`, ref: { task: t.id, url: o.url ?? undefined } })
  }
  for (const c of store.list('routineChecks')) {
    if (!(c.outputName || c.outputUrl) || !sameDay(c.completedAt, day)) continue
    const r = store.get('routineItems', c.itemId)
    docs++
    stories.push({ id: `doc:r:${c.id}`, section: 'docs', kicker: projName(r?.projectId), title: c.outputName || c.outputUrl || 'Output', summary: `From the routine “${r?.title ?? ''}”, ${periodKeyLabel(c.period)}.`, ref: { routine: c.itemId, url: c.outputUrl ?? undefined } })
  }

  // New on your feeds: published that day (or found that day when undated).
  const eps = store
    .list('mediaEpisodes')
    .filter((e) => (e.published ? sameDay(e.published, day) : sameDay(e.foundAt, day)) && !store.get('mediaSubs', e.subId)?.muted)
    .sort((a, b) => (b.published ?? '').localeCompare(a.published ?? ''))
  for (const e of eps.slice(0, 8))
    stories.push({ id: `media:${e.id}`, section: 'media', kicker: e.channel, title: e.title, summary: e.blurb.slice(0, 200), ref: { url: e.url }, image: e.thumb || null })

  const aiUsd = store.list('aiCalls').filter((c) => sameDay(c.at, day)).reduce((s, c) => s + c.usd, 0)
  const top = projects[0]
  return {
    day,
    stories,
    stats: {
      hours,
      tasksDone: done.length,
      routinesDone,
      docs,
      meetings: meetings.length,
      aiUsd,
      topProject: top && top[1].hours ? store.get('projects', top[0])?.name : undefined,
    },
  }
}

// ---- newsletters ----------------------------------------------------------------------

const LABEL_KEY = 'nexus.planner.digestLabel'
const LABELS_KEY = 'nexus.planner.digestLabels.v1'
/** The old single label name (before labels were picked per inbox). */
export const newsletterLabel = () => localStorage.getItem(LABEL_KEY) || 'newsletters'

/** Labels picked per inbox for the newsletters, kept in this browser. */
export function digestLabels(): Record<string, GmailLabel[]> {
  try {
    const v = JSON.parse(localStorage.getItem(LABELS_KEY) || 'null')
    if (v && typeof v === 'object') return v as Record<string, GmailLabel[]>
  } catch {
    /* default below */
  }
  // Before any pick: the old single label in every inbox.
  const name = newsletterLabel()
  return Object.fromEntries(allInboxes().map((a) => [a, [{ id: name, name, type: 'user' as const }]]))
}
export function setDigestLabels(v: Record<string, GmailLabel[]>) {
  localStorage.setItem(LABELS_KEY, JSON.stringify(v))
}
export const pickedLabelCount = () => Object.values(digestLabels()).reduce((n, ls) => n + ls.length, 0)

/** A linked page's share picture, through the server (pages can't be read from the browser). */
const pageImageMemo = new Map<string, Promise<string>>()
function pageImage(url: string): Promise<string> {
  if (isMockMode()) return Promise.resolve(url.includes('example.com') ? 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320"><rect width="600" height="320" fill="#a07a5a"/><rect x="60" y="60" width="480" height="200" fill="#e9dcc4"/></svg>') : '')
  let p = pageImageMemo.get(url)
  if (!p) {
    p = server({ action: 'og-image', url })
      .then((r) => String(r.image ?? ''))
      .catch(() => '')
    pageImageMemo.set(url, p)
  }
  return p
}

/**
 * Emails from that day with the labels picked for each inbox, each with its
 * lead picture: one from the email itself, or else the share picture of the
 * first article it links to. The email text is read for this and never stored.
 */
export async function newsletters(day: string, interactive = false): Promise<DigestStory[]> {
  const d = new Date(day + 'T00:00:00')
  const next = new Date(d.getTime() + 86400_000)
  const g = (x: Date) => `${x.getFullYear()}/${x.getMonth() + 1}/${x.getDate()}`
  const picks = digestLabels()
  const inboxes = allInboxes().filter((a) => picks[a]?.length)
  if (!inboxes.length) return []
  const parts = await Promise.allSettled(
    inboxes.map((a) => {
      const terms = picks[a].map(labelSearchTerm)
      const q = `${terms.length > 1 ? `{${terms.join(' ')}}` : terms[0]} after:${g(d)} before:${g(next)}`
      return searchThreads(q, 15, interactive, [a])
    }),
  )
  const threads = parts.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  if (!threads.length) {
    const bad = parts.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (bad) throw bad.reason
  }
  const seen = new Set<string>()
  const list = threads.filter((t) => !seen.has(t.id) && seen.add(t.id)).sort((a, b) => b.date.localeCompare(a.date))
  const out: DigestStory[] = []
  // A few at a time, so a long list doesn't flood Gmail.
  for (let i = 0; i < list.length; i += 4) {
    const batch = await Promise.all(
      list.slice(i, i + 4).map(async (t) => {
        let image = ''
        try {
          const art = await newsletterArt(t.id, t.account, interactive)
          image = art.image
          if (!image && art.links[0]) image = await pageImage(art.links[0])
        } catch {
          /* no picture */
        }
        return { id: `nl:${t.id}`, section: 'newsletters' as const, kicker: t.from, title: t.subject || '(no subject)', summary: '', image: image || null, ref: { url: t.url || threadUrl(t.id, t.account) } }
      }),
    )
    out.push(...batch)
  }
  return out
}

// ---- read state, saving -------------------------------------------------------------

const READ_KEY = (day: string) => `nexus.planner.digestRead.${day}`
export function readIds(day: string): Set<string> {
  const saved = savedDigest(day)
  try {
    return new Set([...(JSON.parse(localStorage.getItem(READ_KEY(day)) ?? '[]') as string[]), ...(saved?.readIds ?? [])])
  } catch {
    return new Set(saved?.readIds ?? [])
  }
}
export function setRead(day: string, ids: Set<string>) {
  localStorage.setItem(READ_KEY(day), JSON.stringify([...ids]))
  const saved = savedDigest(day)
  if (saved) store.log('digests', { ...saved, readIds: [...ids], updatedAt: new Date().toISOString() })
}

export const savedDigest = (day: string): Digest | undefined => store.list('digests').find((d) => d.day === day)
export const savedDays = () =>
  store
    .list('digests')
    .map((d) => d.day)
    .sort()
    .reverse()

/** Keep this day's digest. Newsletter entries keep sender, subject and link only. */
export function saveDigest(day: string, stories: DigestStory[], extra: { stats?: Record<string, number | string>; weather?: string | null; sky?: string[] | null }, read: Set<string>): Digest {
  const clean = stories.map((s) => (s.section === 'newsletters' ? { ...s, summary: '', image: null } : s))
  const have = savedDigest(day)
  const d: Digest = {
    id: have?.id ?? newId(),
    updatedAt: new Date().toISOString(),
    day,
    savedAt: new Date().toISOString(),
    edition: { stories: clean, stats: extra.stats, weather: extra.weather ?? null, sky: extra.sky ?? null },
    readIds: [...read],
  }
  store.put('digests', d)
  return d
}

export function deleteDigest(day: string) {
  const d = savedDigest(day)
  if (d) store.remove('digests', d.id)
}

// ---- AI copy ------------------------------------------------------------------------

/** Ask Claude for newspaper headlines and decks for the work stories (facts only; no email text). */
export async function writeUp(ed: Edition, signal?: AbortSignal): Promise<{ lead: string; stories: Record<string, { title: string; summary: string }> }> {
  const facts = ed.stories
    .filter((s) => s.section === 'work' || s.section === 'docs')
    .map((s) => ({ id: s.id, kicker: s.kicker, title: s.title, facts: s.summary }))
  const text = await askClaude({
    system:
      'You are the editor of a one-person morning paper about the reader’s own work day. Write lively but accurate newspaper headlines (under 11 words) and one- or two-sentence decks, using only the facts given. Never invent numbers, names or outcomes. Reply with JSON only: {"lead": "a 2–3 sentence front-page paragraph about the day", "stories": {"<id>": {"title": "...", "summary": "..."}}}.',
    prompt: JSON.stringify({ day: ed.day, stats: ed.stats, stories: facts }),
    maxTokens: 4000,
    signal,
    usage: { feature: 'Daily digest' },
  })
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  return JSON.parse(json)
}
