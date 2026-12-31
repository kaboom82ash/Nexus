/**
 * Planner data model. Every record has an `id` (uuid) and `updatedAt` (ISO).
 * Field names are camelCase here and snake_case in Supabase; the sync layer
 * converts between the two automatically.
 */

export type Priority = 'high' | 'med' | 'low'
export type TaskStatus = 'todo' | 'doing' | 'waiting' | 'done'
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type Cadence = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export const CADENCE_ORDER: Record<Cadence, number> = { daily: 0, weekly: 1, monthly: 2, quarterly: 3, yearly: 4 }
export const CADENCE_LABEL: Record<Cadence, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' }
export const CADENCE_LETTER: Record<Cadence, string> = { daily: 'D', weekly: 'W', monthly: 'M', quarterly: 'Q', yearly: 'Y' }
export const CADENCES: Cadence[] = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']

/** The file a task's outcome goes into. Only a reference is kept, never the contents. */
export interface TaskOutput {
  /** What done looks like, e.g. "Signed Q4 report (PDF)". */
  expected?: string | null
  /** File name, e.g. "Q4 report.pdf". */
  name?: string | null
  /** Web link (Drive, OneDrive, any URL). */
  url?: string | null
  /** A file in one of the project's folders: the folder source and the file's path or id there. */
  sourceId?: string | null
  ref?: string | null
  /** Where the file lives: 'local' (a project folder, or this computer when ref starts with "f:"), 'gdrive', 'onedrive' or 'web'. */
  source?: LinkSource | null
  mime?: string | null
  attachedAt?: string | null
}

/** When a routine is worked on, used to book its sessions ahead. */
export interface CadenceSchedule {
  /** HH:MM */
  time: string
  /** 0 = Sunday … 6 = Saturday; null = first work day of the period. */
  weekday?: number | null
  /** Monthly and quarterly: which one in the period (1–4), or -1 for the last. */
  ordinal?: number | null
  /** How many occurrences to keep booked ahead. */
  count: number
  /**
   * Where each occurrence goes: 'fixed' at `time` on the chosen day (default),
   * 'session' inside one of the project's work sessions (`sessionId`, or any of
   * the project's / workstream's sessions when null), or 'next' at the first
   * open time slot in each period.
   */
  mode?: 'fixed' | 'session' | 'next' | null
  sessionId?: string | null
}

interface Base {
  id: string
  updatedAt: string
}

export interface Project extends Base {
  name: string
  color: string
  icon: string
  goal: string
  status: 'active' | 'paused' | 'done'
  weeklyHours: number
  keyInfo: string
  /** Saved Gmail search that defines "this project's email". */
  gmailQuery: string
  sortOrder: number
  /** The project this one sits under (nested by drag and drop); null = top level. */
  parentId?: string | null
  /** Parent project: its dashboard rolls up all its sub-projects. */
  isParent?: boolean | null
  /** Header picture as a small JPEG data URL (downscaled in the browser). */
  headerImage?: string | null
  /** What to scan the inbox for (the Email tile's saved search). */
  mailCriteria?: MailCriteria | null
  /** The project's named email scans. */
  mailScans?: MailScan[] | null
  /** Which Gmail inboxes this project's email comes from ('primary' = the main sign-in). Empty = primary only. */
  mailAccounts?: string[] | null
  /** The area (Work, Family…) this project belongs to. */
  areaId?: string | null
}

/** A top-level group of projects that only rolls them up. */
export interface Area extends Base {
  name: string
  icon: string
  color: string
  sortOrder: number
  /** Hours a week you intend to give this area; null = no target. */
  targetHours?: number | null
}

/** A saved setup to stamp out again: a whole project, or one routine. */
export interface Template extends Base {
  kind: 'project' | 'routine'
  name: string
  icon: string
  description: string
  data: Record<string, unknown>
}

/** A project's saved inbox scan. Turned into a Gmail search; only the criteria are kept. */
/** A named email scan (a workstream can keep several). */
export interface MailScan {
  id: string
  name: string
  criteria: MailCriteria
}

export interface MailCriteria {
  /** Senders (addresses or domains) to match; any of them. */
  from: string[]
  /** Words or phrases to look for, as typed. */
  words: string
  /** Gmail label names (tags); any of them. */
  labels: string[]
  hasAttachment: boolean
  /** Only mail from the last N days; null = any time. */
  newerThanDays: number | null
  inboxOnly: boolean
  /** Any other Gmail search terms. */
  extra: string
  /** Workstream new tasks from email go into. */
  defaultWorkstreamId?: string | null
}

export type WsLinkKind = 'prereq' | 'post' | 'related'
/** prereq: the other workstream must be finished first · post: the other comes after this one · related: depends on each other. */
export interface WsLink {
  id: string
  kind: WsLinkKind
}

export interface Workstream extends Base {
  projectId: string
  name: string
  sortOrder: number
  /** Links to other workstreams (any project). The other side is worked out, not stored twice. */
  links?: WsLink[] | null
  /** Tile colour; null = the project's colour. */
  color?: string | null
  /** Starred workstreams sort first. */
  starred?: boolean | null
  /** An emoji shown beside the name. */
  icon?: string | null
  /** Older single email scan; read as the first of mailScans. */
  mailCriteria?: MailCriteria | null
  /** The workstream's named email scans. */
  mailScans?: MailScan[] | null
}

export interface Subtask {
  id: string
  title: string
  done: boolean
  /** An AI prompt for this step: run it from the Taskpad. */
  prompt?: string | null
  /** The model that runs the prompt (a Claude or ChatGPT model id). Unset: the default from Settings. */
  model?: string | null
}

/** The five parts of a SMART objective. */
export interface SmartParts {
  specific: string
  measurable: string
  achievable: string
  relevant: string
  timeBound: string
}

export interface Task extends Base {
  projectId: string
  workstreamId: string
  title: string
  notes: string
  estimateHours: number
  priority: Priority
  status: TaskStatus
  /** YYYY-MM-DD */
  dueDate: string | null
  followUpDate: string | null
  thisWeek: boolean
  starred: boolean
  recurrence: Recurrence
  subtasks: Subtask[]
  contactIds: string[]
  sortOrder: number
  createdAt: string
  completedAt: string | null
  /** Last time real work happened: status, checklist or notes changed, or something was linked. */
  lastWorkedAt?: string | null
  /** A repeating task is tracked as this routine; each copy of the task points to it. */
  routineId?: string | null
  /** The output file for this task's outcome. */
  output?: TaskOutput | null
  /** Tasks this one waits on (prerequisites). */
  dependsOn?: string[] | null
  /** When ▶ Start began the running timer; null when no timer runs. */
  timerStartedAt?: string | null
  /** What done looks like, in a sentence or two. */
  objective?: string | null
  /** The SMART parts the objective was built from. */
  smart?: SmartParts | null
  /** The AI model this task's suggestions and steps use unless a step picks its own. */
  aiModel?: string | null
  /** Steps can carry AI prompts and run. Unset: on when a step already has a prompt. */
  automate?: boolean | null
}

export interface Contact extends Base {
  name: string
  emails: string[]
  phone: string
  company: string
  role: string
  notes: string
}

export type LinkKind = 'email' | 'file' | 'event' | 'url'
export type LinkSource = 'gmail' | 'gdrive' | 'onedrive' | 'local' | 'calendar' | 'web'

/** A reference to something outside the planner (never its contents). */
export interface LinkedItem extends Base {
  taskId: string | null
  projectId: string | null
  kind: LinkKind
  source: LinkSource
  externalId: string
  title: string
  url: string
  /** Extra display info: snippet, date, mime type, size, folder id… */
  meta: Record<string, unknown>
  pinned: boolean
}

export type FileSourceKind = 'local' | 'onedrive' | 'gdrive'

export interface FileSource extends Base {
  projectId: string
  kind: FileSourceKind
  label: string
  /** Folder path (desktop app), handle key (browser), or cloud folder id. */
  ref: string
}

export interface RoutineSession extends Base {
  /** null = a protected personal block (Family Time, Workout…). */
  projectId: string | null
  /** Optional: the slot belongs to one workstream of the project ("AI 9–11"). */
  workstreamId?: string | null
  label: string
  /** 0 = Sunday … 6 = Saturday */
  weekdays: number[]
  /** "HH:MM" */
  startTime: string
  minutes: number
}

export interface RoutineItem extends Base {
  /** What done looks like each time. */
  objective?: string | null
  smart?: SmartParts | null
  /** The AI model its suggestions and new automated steps use. */
  aiModel?: string | null
  /** null/undefined = a personal routine; otherwise the project it belongs to. */
  projectId?: string | null
  cadence: Cadence
  section: 'planning' | 'core'
  /** Optional Claude prompt run over the project's folder when the routine comes up. */
  prompt?: string | null
  /** Save the response as a Markdown file in the folder. */
  saveToFolder?: boolean | null
  lastRunAt?: string | null
  /** Hours one occurrence takes. Counted apart from task hours. */
  estimateHours?: number | null
  /** What each occurrence should produce. */
  outputKind?: RoutineOutputKind | null
  /** Describes the expected output, e.g. "Status report for the client". */
  outputNote?: string | null
  /** The form filled in each period, when outputKind is 'worksheet'. */
  worksheet?: Worksheet | null
  /** YYYY-MM-DD the routine started; missed periods before it are not counted. */
  startDate?: string | null
  /** The workstream this routine belongs to (its ring shows on the workstream). */
  workstreamId?: string | null
  /** The open task of a repeating task this routine tracks. */
  taskId?: string | null
  /** When it is worked on, for booking sessions ahead at its cadence. */
  schedule?: CadenceSchedule | null
  /** Which days it falls on within each period (shown on calendars). */
  days?: RoutineWhen | null
  /** No longer used: every routine is a task routine (older rows may hold 'session'). */
  kind?: 'task' | 'session' | null
  /** The routine's steps, in order: the checklist each occurrence works through. */
  steps?: RoutineStep[] | null
  /** An Excel file copied to make each instance's record. */
  templateFile?: TaskOutput | null
  /** Where instance records are kept: a project folder and a path inside it. */
  recordFolder?: { sourceId: string; path: string } | null
  /** What Claude should put in the record, and where to find it. */
  fillPrompt?: string | null
  title: string
  sortOrder: number
}

/**
 * The days a routine falls on. Weekly: `weekdays`. Monthly: `monthDays`
 * (-1 = last day) or the nth `weekday`. Quarterly: start, end, or a day in
 * one of the quarter's months. Yearly: `month` and `day`.
 */
export interface RoutineWhen {
  weekdays?: number[] | null
  monthMode?: 'days' | 'nth' | null
  monthDays?: number[] | null
  /** 1–4, or -1 for the last, with `weekday` (monthly 'nth'). */
  ordinal?: number | null
  weekday?: number | null
  quarterPos?: 'start' | 'end' | 'day' | null
  /** 1–3: month within the quarter, with `day` (quarterly 'day'). */
  quarterMonth?: number | null
  /** 1–12 (yearly). */
  month?: number | null
  /** Day of month; -1 = last day. */
  day?: number | null
  /** HH:MM, or none for any time that day. */
  time?: string | null
}

export type RoutineOutputKind = 'none' | 'document' | 'task' | 'worksheet'

/** text, number and money columns hold values; check is a tick box. */
export type WorksheetColType = 'text' | 'number' | 'money' | 'check' | 'date'
export interface WorksheetColumn {
  id: string
  name: string
  type: WorksheetColType
  /** template: the same every period (budget, provider). entry: filled in each time (actual, paid). */
  role: 'template' | 'entry'
}
export type WorksheetValue = string | number | boolean | null
export interface WorksheetRow {
  id: string
  kind: 'section' | 'item'
  label: string
  /** Template column values, by column id. */
  values: Record<string, WorksheetValue>
}
/** A form a routine fills in each period: rows in sections, some columns fixed, some filled in. */
export interface Worksheet {
  columns: WorksheetColumn[]
  rows: WorksheetRow[]
  /** File it was imported from (name only). */
  source?: string | null
}
/** One period's entries: row id → column id → value. */
export type WorksheetEntries = Record<string, Record<string, WorksheetValue>>
export type RoutineStatus = 'doing' | 'done' | 'skipped'

export interface RoutineCheck extends Base {
  itemId: string
  /** "2026-12-17" | "2026-W51" | "2026-12" */
  period: string
  /** Missing = done (older records were plain ticks). */
  status?: RoutineStatus | null
  /** Hours actually spent. */
  hours?: number | null
  completedAt?: string | null
  notes?: string | null
  /** The output document: a link or a file name in the project folder. */
  outputUrl?: string | null
  outputName?: string | null
  /** A follow-up task created from this occurrence. */
  outputTaskId?: string | null
  /** This period's worksheet entries. */
  entries?: WorksheetEntries | null
  /** This instance's own record file (copied from the template). */
  recordFile?: TaskOutput | null
  /** When work on this occurrence first started. Finished = `completedAt`. */
  startedAt?: string | null
  /** Each stretch of work: Start opens one, Pause or Done closes it. */
  workLog?: WorkStretch[] | null
  /** Per step (by step id): ticked when, notes and deliverable for this occurrence. */
  stepState?: Record<string, StepState> | null
}

/** One step of a routine. Instructions and the deliverable's description are fixed; notes and the file come per occurrence. */
export interface RoutineStep {
  id: string
  title: string
  /** How-to text shown every time. */
  instructions?: string | null
  /** What this step produces, e.g. "Bank statement PDF". */
  deliverable?: string | null
  /** People for this step. */
  contactIds?: string[] | null
  /** Show a notes box for this step. */
  notes?: boolean | null
  /** Run by Claude: inputs in, an action, an output out. */
  auto?: StepAuto | null
}

/** Where an automated step's material comes from. */
export interface StepInput {
  id: string
  /**
   * 'step': an earlier step's result; 'site': a web page (login: read through the
   * desktop login helper); 'search': a web search; 'file': a file from a project
   * folder; 'askFile': files added each run; 'text': fixed notes; 'contacts':
   * the step's people; 'taskNotes': the routine task's notes.
   */
  kind: 'step' | 'site' | 'search' | 'file' | 'askFile' | 'text' | 'contacts' | 'taskNotes'
  stepId?: string | null
  url?: string | null
  login?: boolean | null
  query?: string | null
  file?: TaskOutput | null
  text?: string | null
}

export type StepAction = 'find' | 'extract' | 'summarise' | 'fill' | 'check'
/** 'text' is passed on only; the others are saved as files in the routine's record folder. */
export type StepOutputKind = 'text' | 'md' | 'html' | 'xlsx' | 'docx' | 'pdf'

export interface StepAuto {
  inputs: StepInput[]
  action: StepAction
  /** Plain-words notes for Claude: what to look for, how to lay it out. */
  prompt?: string | null
  output: StepOutputKind
  /** Excel, Word or PDF form template to fill (a copy is saved each run). */
  template?: TaskOutput | null
  /** Excel output written into this occurrence's record instead of a new file. */
  intoRecord?: boolean | null
  /** File name before the period, e.g. "Bank summary". Defaults to the step's title. */
  fileName?: string | null
  /** AI model that runs this step (a Claude or ChatGPT model id). Unset: the default from Settings. */
  model?: string | null
}

/** One run of an automated step: when, what it read (names only), what it saved. */
export interface StepRun {
  startedAt: string
  endedAt?: string | null
  ok: boolean
  error?: string | null
  read?: string[] | null
  outputName?: string | null
  /** The AI model (Claude or ChatGPT) that ran it. */
  model?: string | null
  /** Links the run to its AI calls (aiCalls.runId). */
  runId?: string | null
  /** What the run's AI calls used, summed when it ended. */
  calls?: number | null
  inputTokens?: number | null
  outputTokens?: number | null
  usd?: number | null
}

export interface StepState {
  doneAt?: string | null
  notes?: string | null
  /** The deliverable for this occurrence: a link, or a file name. */
  deliverableUrl?: string | null
  deliverableName?: string | null
  /** The file an automated step saved for this occurrence. */
  output?: TaskOutput | null
  /** Recent runs (newest last). */
  runs?: StepRun[] | null
}

export interface WorkStretch {
  start: string
  end?: string | null
}

export interface ScheduledBlock extends Base {
  taskId: string
  /** ISO datetimes */
  start: string
  end: string
  pinned: boolean
  /** Set once the block is copied to Google Calendar. */
  gcalEventId?: string | null
  gcalCalendarId?: string | null
  /** Start/end as last copied, to tell when the block moved since. */
  gcalStart?: string | null
  gcalEnd?: string | null
}

export interface Activity extends Base {
  projectId: string | null
  taskId: string | null
  text: string
  at: string
  /** Set on work logged against a workstream. */
  workstreamId?: string | null
  /** Hours spent, for logged work. */
  hours?: number | null
  /** 'work' = a work effort logged by hand; empty = an automatic note. */
  kind?: 'work' | null
}

/** A saved web page for a project or one of its workstreams, with an optional Claude prompt to run over it. */
export interface Bookmark extends Base {
  projectId: string
  /** null = the whole project. */
  workstreamId?: string | null
  title: string
  url: string
  notes: string
  /** What Claude should get or check on this page when you click Run. */
  prompt?: string | null
  /** Let Claude also search the web, not only read this page. */
  allowSearch?: boolean | null
  lastRunAt?: string | null
  /** Digest: fetch this site's latest updates into the project feed. */
  digest?: boolean | null
  digestAt?: string | null
  /** Pinned to the top of References. */
  pinned?: boolean | null
  /** Saved on a routine (shown in its window, used to fill its records). */
  routineId?: string | null
  /** The site needs a login, so Claude can't read it: you open it, or a browser agent does in your own browser. */
  needsLogin?: boolean | null
  sortOrder: number
}

/** One update from a digested site, shown in the project's feed. */
export interface FeedItem extends Base {
  projectId: string
  /** Where it came from: a linked web page (links) or a bookmark. */
  sourceKind: 'link' | 'bookmark'
  sourceId: string
  sourceTitle: string
  title: string
  url: string
  summary: string
  /** As the site gives it (a date, or empty). */
  published: string
  fetchedAt: string
  readAt?: string | null
}

export type ReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'quarterly' | 'yearly'
/** A notification you set: it shows on the home page once its time comes. */
export interface Reminder extends Base {
  title: string
  note: string
  /** ISO datetime of the next time it comes up. */
  at: string
  repeat: ReminderRepeat
  projectId?: string | null
  taskId?: string | null
  /** A routine's own reminder (a routine with no task). */
  routineId?: string | null
  /** Set when a one-off reminder is dismissed. Repeating ones move on to their next time instead. */
  doneAt?: string | null
  snoozedUntil?: string | null
}

/** One action item Claude found in a meeting. `taskId` is set once it became a task. */
export interface MeetingItem {
  title: string
  owner: string
  dueDate: string | null
  why: string
  taskId?: string | null
}
export type MeetingStatus = 'recording' | 'uploading' | 'transcribing' | 'summarizing' | 'done' | 'error'
/** A meeting the notetaker recorded, or a file / video link it transcribed. The audio itself is not kept. */
export interface Meeting extends Base {
  title: string
  startedAt: string
  durationSec: number
  source: 'recording' | 'file' | 'url'
  /** File name or video link it came from. */
  sourceName: string
  projectId?: string | null
  workstreamId?: string | null
  taskId?: string | null
  status: MeetingStatus
  error?: string | null
  /** AssemblyAI's transcript id, while it is being transcribed. */
  transcriptId?: string | null
  /** "Speaker A: …" lines. */
  transcript: string
  summary: string
  keyPoints: string[]
  actionItems: MeetingItem[]
}

export type ScheduledMailStatus = 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled'
/**
 * A Gmail draft set to go at a time. With `autoSend`, the server sends it then;
 * without, a reminder with a link to the draft comes up instead. Only the
 * draft's ids, its subject and recipients are kept; the text stays in Gmail.
 */
export interface ScheduledMail extends Base {
  /** 'primary' for the main sign-in, or an extra inbox's address. */
  account: string
  draftId: string
  messageId?: string | null
  threadId?: string | null
  subject: string
  recipients: string
  sendAt: string
  autoSend: boolean
  status: ScheduledMailStatus
  sentAt?: string | null
  error?: string | null
  /** The reminder that comes up at sendAt when autoSend is off. */
  reminderId?: string | null
}

/**
 * One AI API call (Claude or ChatGPT): what used it, the model, the tokens and
 * an estimated cost at list prices. No prompt or reply text is kept.
 */
export interface AiCall extends Base {
  at: string
  provider: 'claude' | 'openai'
  model: string
  /** What made the call, e.g. "Automated step", "Email reply". */
  feature: string
  /** A short name for what it was for, e.g. the routine and step title. */
  label?: string | null
  routineId?: string | null
  stepId?: string | null
  taskId?: string | null
  projectId?: string | null
  /** Groups the calls of one run (a step run makes several calls). */
  runId?: string | null
  /** Input tokens not read from or written to the prompt cache. */
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  webSearches: number
  usd: number
  /** False when no list price is known for the model (tokens only). */
  priced: boolean
}

export type MediaKind = 'youtube' | 'spotify' | 'podcast' | 'rss'

/** A channel, show or feed the user follows on the Media & feeds page. */
export interface MediaSub extends Base {
  kind: MediaKind
  /** YouTube channel id, Spotify show id, or the feed's URL (podcast / rss). */
  sourceId: string
  title: string
  thumb: string
  url: string
  /** 'youtube' / 'spotify' when it came from syncing that account. */
  syncedFrom?: string | null
  checkedAt?: string | null
  latestAt?: string | null
  muted: boolean
  /** YouTube subscriber count when known (Spotify, podcasts and feeds don't share one). */
  subscribers?: number | null
  /** The project (and optionally workstream or task) this source is for. */
  projectId?: string | null
  workstreamId?: string | null
  taskId?: string | null
  createdAt: string
}

/** A video, episode or post found in a followed source (public metadata only). */
export interface MediaEpisode extends Base {
  subId: string
  kind: MediaKind
  /** The source's own id for it (video id, episode id, feed guid). */
  itemId: string
  title: string
  channel: string
  url: string
  thumb: string
  published: string | null
  durationSec: number
  /** First lines of its description. */
  blurb: string
  foundAt: string
  readAt?: string | null
  saved: boolean
}

/** One headline in a daily digest. */
export interface DigestStory {
  id: string
  section: 'work' | 'docs' | 'newsletters' | 'media' | 'world'
  title: string
  summary: string
  /** Where it links in the planner or outside. */
  ref?: { task?: string; project?: string; routine?: string; url?: string } | null
  image?: string | null
  kicker?: string | null
}

/** A digest the user chose to keep. */
export interface Digest extends Base {
  /** YYYY-MM-DD */
  day: string
  savedAt: string
  edition: { stories: DigestStory[]; stats?: Record<string, number | string>; weather?: string | null; sky?: string[] | null }
  readIds: string[]
}

export interface Collections {
  projects: Project
  workstreams: Workstream
  tasks: Task
  contacts: Contact
  links: LinkedItem
  fileSources: FileSource
  routineSessions: RoutineSession
  routineItems: RoutineItem
  routineChecks: RoutineCheck
  blocks: ScheduledBlock
  activity: Activity
  bookmarks: Bookmark
  feed: FeedItem
  reminders: Reminder
  areas: Area
  templates: Template
  meetings: Meeting
  scheduledMail: ScheduledMail
  aiCalls: AiCall
  mediaSubs: MediaSub
  mediaEpisodes: MediaEpisode
  digests: Digest
}

export type CollectionName = keyof Collections

export const COLLECTIONS: CollectionName[] = [
  'areas',
  'projects',
  'workstreams',
  'tasks',
  'contacts',
  'links',
  'fileSources',
  'routineSessions',
  'routineItems',
  'routineChecks',
  'blocks',
  'activity',
  'bookmarks',
  'feed',
  'reminders',
  'templates',
  'meetings',
  'scheduledMail',
  'aiCalls',
  'mediaSubs',
  'mediaEpisodes',
  'digests',
]

/** Supabase table for each collection. */
export const TABLES: Record<CollectionName, string> = {
  projects: 'projects',
  workstreams: 'workstreams',
  tasks: 'tasks',
  contacts: 'contacts',
  links: 'linked_items',
  fileSources: 'project_file_sources',
  routineSessions: 'routine_sessions',
  routineItems: 'routine_items',
  routineChecks: 'routine_checks',
  blocks: 'scheduled_blocks',
  activity: 'activity_log',
  bookmarks: 'bookmarks',
  feed: 'feed_items',
  reminders: 'reminders',
  areas: 'areas',
  templates: 'templates',
  meetings: 'meetings',
  scheduledMail: 'scheduled_mail',
  aiCalls: 'ai_calls',
  mediaSubs: 'media_subs',
  mediaEpisodes: 'media_episodes',
  digests: 'digests',
}

export type PlannerData = { [K in CollectionName]: Record<string, Collections[K]> }

export interface PlannerSettings {
  /** Working hours used when a task has no project session left. */
  workStart: string
  workEnd: string
  workDays: number[]
  minChunkMinutes: number
  /** Allow overflow into general working hours. */
  useGeneralTime: boolean
  theme: 'dark' | 'light'
  /** Glowing neon icons (on unless turned off). */
  neonIcons?: boolean
  /** The meeting notetaker (Settings → Meetings). */
  meetingsOn?: boolean
  /** Remind to tell everyone before recording (on unless false). */
  meetingConsentNote?: boolean
  onboardingDismissed: boolean
}

export const DEFAULT_SETTINGS: PlannerSettings = {
  workStart: '09:00',
  workEnd: '17:00',
  workDays: [1, 2, 3, 4, 5],
  minChunkMinutes: 30,
  useGeneralTime: true,
  theme: 'dark',
  onboardingDismissed: false,
}

export const PROJECT_COLORS = [
  '#6366f1',
  '#22c55e',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#a855f7',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#14b8a6',
]
