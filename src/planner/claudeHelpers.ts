/**
 * Claude as a chief of staff. Each helper builds a short, plain-text picture
 * from the planner (titles, dates, hours: never file contents or email bodies
 * beyond what you paste) and asks Claude for one thing:
 *  - what to do in the next stretch of time,
 *  - action items from meeting notes, each placed in a workstream,
 *  - a status report from a project's timeline,
 *  - a briefing before meeting someone,
 *  - which workstream an email belongs to.
 * The key stays in this browser; requests go straight to Anthropic.
 */
import { CLAUDE_MODEL, ClaudeKeyMissing, getClaudeKey } from './claude'
import { recordClaude, type AiTag } from './aiUsage'
import { store } from './store'
import { isOverdue, sortedProjects, workstreamsOf } from './actions'
import { openOccurrences } from './routines'
import { cachedWeekEvents } from './scheduleOps'
import { startOfWeek, todayStr } from './dates'
import type { Priority, Project, Task } from './types'

type Effort = 'low' | 'medium' | 'high'

interface AskInput {
  /** What the call is for, saved with its AI spend record. */
  usage?: AiTag
  system: string
  prompt: string
  effort?: Effort
  maxTokens?: number
  onText?: (snapshot: string) => void
  signal?: AbortSignal
  /** Ask for JSON that matches this schema. */
  schema?: Record<string, unknown>
}

/** The API's own error text, without the SDK's status prefix. */
function apiDetail(e: { message: string; error?: unknown }): string {
  const err = (e.error as { error?: { message?: string } } | undefined)?.error?.message
  return (err || e.message.replace(/^\d{3}\s*/, '')).slice(0, 240)
}

function friendly(e: unknown, A: typeof import('@anthropic-ai/sdk').default): never {
  if (e instanceof A.APIUserAbortError) throw new Error('Stopped.')
  if (e instanceof A.AuthenticationError) throw new Error(`Claude rejected the API key (401: ${apiDetail(e)}). Check it in Planner → Settings → Claude → Test key.`)
  if (e instanceof A.PermissionDeniedError) throw new Error(`This API key is not allowed to use ${CLAUDE_MODEL} (403: ${apiDetail(e)}).`)
  if (e instanceof A.NotFoundError) throw new Error(`Claude could not find ${CLAUDE_MODEL} for this key (404: ${apiDetail(e)}).`)
  if (e instanceof A.RateLimitError) throw new Error('Rate limited by Claude. Wait a minute and try again.')
  if (e instanceof A.BadRequestError) throw new Error(`Claude couldn't take this request: ${e.message}`)
  if (e instanceof A.APIConnectionError) throw new Error('Could not reach Claude. Check your connection.')
  if (e instanceof A.APIError) throw new Error(`Claude error ${e.status ?? ''}: ${e.message}`)
  throw e
}

/** One streamed request; returns the full text. */
export async function askClaude(input: AskInput): Promise<string> {
  const apiKey = getClaudeKey()
  if (!apiKey) throw new ClaudeKeyMissing()
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  try {
    const stream = client.beta.messages.stream(
      {
        model: CLAUDE_MODEL,
        max_tokens: input.maxTokens ?? 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          effort: input.effort ?? 'medium',
          ...(input.schema ? { format: { type: 'json_schema' as const, schema: input.schema } } : {}),
        },
        system: input.system,
        messages: [{ role: 'user', content: input.prompt }],
      },
      { signal: input.signal },
    )
    if (input.onText) stream.on('text', (_d, snap) => input.onText!(snap))
    const msg = await stream.finalMessage()
    recordClaude(msg.model, msg.usage, { feature: 'Assistant', ...input.usage })
    if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request.')
    const text = msg.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('')
    if (msg.stop_reason === 'max_tokens' && input.schema) throw new Error('The answer was cut off. Try with shorter notes.')
    return text
  } catch (e) {
    friendly(e, Anthropic)
  }
}

async function askJson<T>(input: AskInput & { schema: Record<string, unknown> }): Promise<T> {
  const text = await askClaude(input)
  try {
    return JSON.parse(text) as T
  } catch {
    const m = text.match(/\{[\s\S]*\}/)
    if (m) return JSON.parse(m[0]) as T
    throw new Error('Claude sent back something that was not a list. Try again.')
  }
}

// ---- Context ------------------------------------------------------------------

const hhmm = (iso: string) => new Date(iso).toTimeString().slice(0, 5)
const projName = (id: string | null | undefined) => (id ? store.get('projects', id)?.name ?? '?' : 'Personal')
const wsName = (id: string | null | undefined) => (id ? store.get('workstreams', id)?.name ?? '?' : '')

function taskLine(t: Task, withId = true): string {
  const bits = [
    withId ? `[${t.id.slice(0, 8)}]` : '',
    t.title,
    `(${projName(t.projectId)} / ${wsName(t.workstreamId)})`,
    t.priority !== 'med' ? `priority ${t.priority}` : '',
    t.status === 'doing' ? 'in progress' : '',
    t.dueDate ? `due ${t.dueDate}${isOverdue(t) ? ' OVERDUE' : ''}` : '',
    t.estimateHours ? `~${t.estimateHours}h` : '',
    t.starred ? '★' : '',
    t.thisWeek ? 'this week' : '',
  ]
  return bits.filter(Boolean).join(' ')
}

/** Today's calendar, open tasks and due routines, as plain lines. */
export function dayContext(now = new Date()): string {
  const today = todayStr()
  const events = cachedWeekEvents(startOfWeek(now))
    .filter((e) => e.start.slice(0, 10) === today || (!e.allDay && new Date(e.start).toDateString() === now.toDateString()))
    .sort((a, b) => a.start.localeCompare(b.start))
  const blocks = store
    .list('blocks')
    .filter((b) => new Date(b.start).toDateString() === now.toDateString())
    .sort((a, b) => a.start.localeCompare(b.start))
  const open = store
    .list('tasks')
    .filter((t) => t.status !== 'done')
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
  const urgent = open.filter((t) => isOverdue(t) || t.dueDate === today || t.priority === 'high' || t.status === 'doing' || t.starred || t.thisWeek)
  const rest = open.filter((t) => !urgent.includes(t)).slice(0, Math.max(0, 60 - urgent.length))
  const routines = store
    .list('routineItems')
    .filter((r) => openOccurrences(r, now).length > 0)
    .map((r) => `- ${r.title} (${projName(r.projectId)}, ${r.cadence}${r.estimateHours ? `, ~${r.estimateHours}h` : ''})`)
  return [
    `Now: ${now.toDateString()} ${now.toTimeString().slice(0, 5)}`,
    `Calendar today:\n${events.length ? events.map((e) => `- ${e.allDay ? 'all day' : `${hhmm(e.start)}–${hhmm(e.end)}`} ${e.title}`).join('\n') : '- nothing on the calendar (or calendar not loaded)'}`,
    blocks.length
      ? `Planned work blocks today:\n${blocks.map((b) => `- ${hhmm(b.start)}–${hhmm(b.end)} ${store.get('tasks', b.taskId)?.title ?? ''}`).join('\n')}`
      : '',
    `Urgent or flagged tasks (${urgent.length}):\n${urgent.slice(0, 50).map((t) => `- ${taskLine(t)}`).join('\n') || '- none'}`,
    `Other open tasks (${rest.length} shown of ${open.length - urgent.length}):\n${rest.map((t) => `- ${taskLine(t)}`).join('\n') || '- none'}`,
    `Routines due now:\n${routines.join('\n') || '- none'}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

// ---- Next 90 minutes ------------------------------------------------------------

const PLAN_SYSTEM = `You are the user's chief of staff inside their planner. Given their calendar, tasks and routines, recommend what to do with the time they name.
Be decisive: give a short sequenced plan that fits the time (leave buffer), name each task exactly as listed, say why in a few words, and flag anything that should be dropped or delegated.
Respect meetings on the calendar. Prefer overdue and due-today work, then high priority and in-progress tasks, then due routines.
Write plain text with short lines. No markdown headings or # symbols. Use "•" bullets and times like 14:30.`

export function planNext(minutes: number, focus: string, onText: (s: string) => void, signal?: AbortSignal) {
  return askClaude({
    usage: { feature: 'Plan next' },
    system: PLAN_SYSTEM,
    prompt: `${dayContext()}\n\nI have the next ${minutes} minutes.${focus.trim() ? ` Focus: ${focus.trim()}` : ''} What should I do?`,
    effort: 'low',
    maxTokens: 6000,
    onText,
    signal,
  })
}

// ---- Meeting notes → tasks -------------------------------------------------------

export interface ProposedItem {
  title: string
  workstream: string
  newWorkstream: boolean
  priority: Priority
  estimateHours: number
  dueDate: string | null
  owner: string
  why: string
}

const ITEMS_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          workstream: { type: 'string' },
          newWorkstream: { type: 'boolean' },
          priority: { type: 'string', enum: ['high', 'med', 'low'] },
          estimateHours: { type: 'number' },
          dueDate: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          owner: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['title', 'workstream', 'newWorkstream', 'priority', 'estimateHours', 'dueDate', 'owner', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['summary', 'items'],
  additionalProperties: false,
}

const ITEMS_SYSTEM = `You turn meeting notes or transcripts into action items for the user's planner.
Only list concrete actions. Write each title as a short imperative ("Send revised budget to Dana").
Put each item in one of the project's existing workstreams, using its exact name; only when none fits, suggest a short new workstream name and set newWorkstream true.
owner is who said they would do it ("me" when it is the user or unclear). dueDate is YYYY-MM-DD when a date was said or clearly implied, else null.
estimateHours is your best guess (0.25 to 8). priority high only for urgent or blocking items. why quotes or paraphrases the line it came from, in under 15 words.
summary is two sentences on what the meeting decided.`

export function extractActionItems(project: Project, notes: string, signal?: AbortSignal) {
  const ws = workstreamsOf(project.id).map((w) => w.name)
  return askJson<{ summary: string; items: ProposedItem[] }>({
    usage: { feature: 'Meeting to tasks', projectId: project.id, label: project.name },
    system: ITEMS_SYSTEM,
    prompt: [
      `Today: ${todayStr()}`,
      `Project: ${project.name}`,
      `Workstreams: ${ws.join(' | ') || 'General'}`,
      `Open tasks already in the project (avoid duplicates):\n${store
        .list('tasks')
        .filter((t) => t.projectId === project.id && t.status !== 'done')
        .slice(0, 60)
        .map((t) => `- ${t.title}`)
        .join('\n') || '- none'}`,
      `Notes:\n<notes>\n${notes.slice(0, 120_000)}\n</notes>`,
    ].join('\n\n'),
    schema: ITEMS_SCHEMA,
    effort: 'medium',
    signal,
  })
}

// ---- Status report ---------------------------------------------------------------

const STATUS_SYSTEM = `You write short project status reports from a planner's timeline.
Structure: one line overall status (On track / At risk / Off track, with the reason), then "Done", "In progress", "Next", "Risks and asks" as plain labels followed by "•" bullets.
Use only facts given. Keep it under 200 words unless asked otherwise. No markdown headings or # symbols.`

export function projectTimeline(projectId: string, days: number): string {
  const since = Date.now() - days * 86400_000
  const tasks = store.list('tasks').filter((t) => t.projectId === projectId)
  const done = tasks.filter((t) => t.status === 'done' && t.completedAt && Date.parse(t.completedAt) >= since)
  const open = tasks.filter((t) => t.status !== 'done')
  const acts = store
    .list('activity')
    .filter((a) => a.projectId === projectId && Date.parse(a.at) >= since)
    .sort((a, b) => a.at.localeCompare(b.at))
  const hours = acts.reduce((s, a) => s + (a.hours ?? 0), 0)
  return [
    `Completed (${done.length}):\n${done.map((t) => `- ${t.title} (${wsName(t.workstreamId)}, ${t.completedAt!.slice(0, 10)})`).join('\n') || '- none'}`,
    `Open (${open.length}):\n${open.slice(0, 50).map((t) => `- ${taskLine(t, false)}`).join('\n') || '- none'}`,
    `Timeline (${acts.length} entries, ${hours.toFixed(1)}h logged):\n${acts
      .slice(-120)
      .map((a) => `- ${a.at.slice(0, 10)} ${a.workstreamId ? `[${wsName(a.workstreamId)}] ` : ''}${a.text}${a.hours ? ` (${a.hours}h)` : ''}`)
      .join('\n') || '- none'}`,
  ].join('\n\n')
}

export function statusReport(project: Project, days: number, audience: string, onText: (s: string) => void, signal?: AbortSignal) {
  return askClaude({
    usage: { feature: 'Status report', projectId: project.id, label: project.name },
    system: STATUS_SYSTEM,
    prompt: `Project: ${project.name}${project.goal ? `\nGoal: ${project.goal}` : ''}\nPeriod: last ${days} days, to ${todayStr()}\nAudience: ${audience || 'myself'}\n\n${projectTimeline(project.id, days)}`,
    effort: 'low',
    maxTokens: 6000,
    onText,
    signal,
  })
}

// ---- Meeting prep ----------------------------------------------------------------

const PREP_SYSTEM = `You prepare the user for a meeting with one person. From their shared tasks, emails (subjects and snippets only) and files, write:
a one-line "Where things stand", then "Open with them" (tasks waiting on either side), "Recent threads", "Files to have open", and "Ask / decide" — plain labels with "•" bullets.
Be brief and factual; say when something is not known. No markdown headings or # symbols.`

export function meetingPrep(contactId: string, emails: { subject: string; snippet: string; date: string }[], onText: (s: string) => void, signal?: AbortSignal) {
  const c = store.get('contacts', contactId)
  if (!c) throw new Error('That contact is gone.')
  const tasks = store.list('tasks').filter((t) => t.contactIds.includes(c.id))
  const taskIds = new Set(tasks.map((t) => t.id))
  const links = store.list('links').filter((l) => l.taskId && taskIds.has(l.taskId))
  return askClaude({
    usage: { feature: 'Meeting prep' },
    system: PREP_SYSTEM,
    prompt: [
      `Person: ${c.name}${c.role ? `, ${c.role}` : ''}${c.company ? ` at ${c.company}` : ''}`,
      c.notes ? `My notes on them: ${c.notes.slice(0, 2000)}` : '',
      `Tasks with them:\n${tasks.map((t) => `- ${taskLine(t, false)}${t.status === 'done' ? ' (done)' : ''}`).join('\n') || '- none'}`,
      `Recent emails:\n${emails.map((e) => `- ${e.date.slice(0, 10)} ${e.subject}: ${e.snippet}`).join('\n') || '- none found'}`,
      `Linked files and pages:\n${links.filter((l) => l.kind !== 'email').map((l) => `- ${l.title} (${l.source})`).join('\n') || '- none'}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    effort: 'low',
    maxTokens: 6000,
    onText,
    signal,
  })
}

// ---- Which workstream is this email for? --------------------------------------

const WHERE_SCHEMA = {
  type: 'object',
  properties: {
    workstreamId: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    reason: { type: 'string' },
  },
  required: ['workstreamId', 'reason'],
  additionalProperties: false,
}

export async function suggestWorkstream(email: { subject: string; from: string; snippet: string }, signal?: AbortSignal): Promise<{ projectId: string; workstreamId: string; reason: string } | null> {
  const options: string[] = []
  for (const p of sortedProjects().filter((x) => x.status === 'active')) {
    for (const w of workstreamsOf(p.id)) options.push(`${w.id} = ${p.name} / ${w.name}`)
  }
  if (!options.length) return null
  const r = await askJson<{ workstreamId: string | null; reason: string }>({
    usage: { feature: 'Email filing' },
    system: 'Pick the one workstream this email most likely belongs to, by id from the list, or null if none fits. reason is under 15 words.',
    prompt: `Email from ${email.from}\nSubject: ${email.subject}\nSnippet: ${email.snippet}\n\nWorkstreams:\n${options.slice(0, 300).join('\n')}`,
    schema: WHERE_SCHEMA,
    effort: 'low',
    maxTokens: 2000,
    signal,
  })
  const ws = r.workstreamId ? store.get('workstreams', r.workstreamId) : undefined
  return ws ? { projectId: ws.projectId, workstreamId: ws.id, reason: r.reason } : null
}

// ---- Meeting notetaker: transcript → summary and to-dos ------------------------------

export interface MeetingNotes {
  title: string
  summary: string
  keyPoints: string[]
  actionItems: { title: string; owner: string; dueDate: string | null; why: string }[]
}

const NOTES_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    keyPoints: { type: 'array', items: { type: 'string' } },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          owner: { type: 'string' },
          dueDate: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          why: { type: 'string' },
        },
        required: ['title', 'owner', 'dueDate', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'summary', 'keyPoints', 'actionItems'],
  additionalProperties: false,
}

const NOTES_SYSTEM = `You are a meeting notetaker. From a transcript with speaker labels (Speaker A, Speaker B…), write:
title: a short name for the meeting (under 8 words).
summary: 3 to 5 sentences on what was discussed and decided.
keyPoints: up to 8 short bullet-style points (decisions, numbers, dates, open questions). No leading symbols.
actionItems: each concrete follow-up as a short imperative title ("Send revised budget to Dana"). owner is the person who took it on, by name if said, else the speaker label, or "me" when it is the person recording or unclear. dueDate is YYYY-MM-DD when a date was said or clearly implied, else null. why quotes or paraphrases the line it came from in under 15 words.
Use only what is in the transcript. Plain text, no markdown or # symbols.`

export function summarizeMeeting(transcript: string, context: string, signal?: AbortSignal) {
  return askJson<MeetingNotes>({
    usage: { feature: 'Meeting summary' },
    system: NOTES_SYSTEM,
    prompt: [`Today: ${todayStr()}`, context, `Transcript:\n<transcript>\n${transcript.slice(0, 400_000)}\n</transcript>`].filter(Boolean).join('\n\n'),
    schema: NOTES_SCHEMA,
    effort: 'medium',
    signal,
  })
}

/**
 * Test the saved key in two steps: does Anthropic accept it at all (listing
 * models costs nothing), and can it make the same kind of request the planner
 * sends (a tiny one, billed at a fraction of a cent).
 */
export async function testClaudeKey(): Promise<string> {
  const apiKey = getClaudeKey()
  if (!apiKey) throw new ClaudeKeyMissing()
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  let models: string[] = []
  try {
    const page = await client.models.list({ limit: 100 })
    models = page.data.map((m) => m.id)
  } catch (e) {
    friendly(e, Anthropic)
  }
  const hasModel = models.includes(CLAUDE_MODEL)
  const text = await askClaude({ system: 'Reply with the single word OK.', prompt: 'Test', maxTokens: 400, effort: 'low', usage: { feature: 'Key test' } })
  return `Key works. Anthropic accepted it, ${models.length} models are available${hasModel ? '' : ` (${CLAUDE_MODEL} is not listed, but the test request still worked)`}, and a test request to ${CLAUDE_MODEL} answered “${text.trim().slice(0, 20)}”.`
}
