/**
 * Meeting notetaker.
 *
 * Records a Google Meet, Zoom or Teams call from this browser (the meeting
 * tab's sound mixed with your microphone), or takes an audio/video file or a
 * public link to one. The audio goes through the `meetings` Edge Function to
 * AssemblyAI for a transcript with speaker labels; Claude then writes the
 * summary and the to-do list. The audio itself is never stored, only the
 * transcript and notes, in the planner's `meetings` table.
 */
import { useSyncExternalStore } from 'react'
import { newId, store } from './store'
import { currentAccessToken, getSupabaseConfig } from './sync'
import { hasClaudeKey } from './claude'
import { summarizeMeeting } from './claudeHelpers'
import type { Meeting } from './types'

// ---- server calls -----------------------------------------------------------

export class MeetingServerError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

function explain(code: string, detail: string): string {
  switch (code) {
    case 'no-key':
      return 'Add your AssemblyAI key in Settings → Meeting notetaker first.'
    case 'signed-out':
      return 'Sign in to the planner’s sync (Settings → Save to Supabase) first.'
    case 'no-supabase':
      return 'Set up Supabase sync first (Settings → Save to Supabase).'
    case 'offline':
      return 'Could not reach the server.'
    default:
      return detail || `Server error (${code}).`
  }
}

function endpoint() {
  const { url, key } = getSupabaseConfig()
  const jwt = currentAccessToken()
  if (!url || !key) throw new MeetingServerError('no-supabase', explain('no-supabase', ''))
  if (!jwt) throw new MeetingServerError('signed-out', explain('signed-out', ''))
  return { href: `${url.replace(/\/$/, '')}/functions/v1/meetings`, headers: { Authorization: `Bearer ${jwt}`, apikey: key } }
}

async function send(init: RequestInit & { headers: Record<string, string> }): Promise<Record<string, unknown>> {
  const { href, headers } = endpoint()
  let res: Response
  try {
    res = await fetch(href, { ...init, method: 'POST', headers: { ...headers, ...init.headers } })
  } catch {
    throw new MeetingServerError('offline', explain('offline', ''))
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const code = String(data.error ?? res.status)
    throw new MeetingServerError(code, explain(code, String(data.message ?? '')))
  }
  return data
}

const call = (body: Record<string, unknown>) =>
  send({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const meetingKeyStatus = async () => !!(await call({ action: 'key-status' })).hasKey
export const saveMeetingKey = (key: string) => call({ action: 'save-key', key })
export const deleteMeetingKey = () => call({ action: 'delete-key' })

// ---- records ----------------------------------------------------------------

export interface MeetingLinks {
  projectId?: string | null
  workstreamId?: string | null
  taskId?: string | null
}

function newMeeting(source: Meeting['source'], sourceName: string, links: MeetingLinks, title: string): Meeting {
  const now = new Date().toISOString()
  return store.put(
    'meetings',
    {
      id: newId(),
      updatedAt: now,
      title,
      startedAt: now,
      durationSec: 0,
      source,
      sourceName,
      projectId: links.projectId ?? null,
      workstreamId: links.workstreamId ?? null,
      taskId: links.taskId ?? null,
      status: 'uploading',
      error: null,
      transcriptId: null,
      transcript: '',
      summary: '',
      keyPoints: [],
      actionItems: [],
    },
    'Meeting added',
  )
}

const fail = (id: string, e: unknown) =>
  store.patch('meetings', id, { status: 'error', error: e instanceof Error ? e.message : String(e) }, 'Meeting failed')

// ---- transcribe → summarize ---------------------------------------------------

interface Utterance {
  speaker: string
  start: number
  text: string
}

const stamp = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const polling = new Set<string>()

/** Polls AssemblyAI until the transcript is ready, then asks Claude for the notes. */
async function follow(id: string) {
  if (polling.has(id)) return
  polling.add(id)
  try {
    for (let i = 0; i < 720; i++) {
      const m = store.get('meetings', id)
      if (!m || !m.transcriptId) return
      const r = await call({ action: 'status', id: m.transcriptId })
      if (r.status === 'error') throw new Error(String(r.error ?? 'Transcription failed'))
      if (r.status === 'completed') {
        const utts = (r.utterances as Utterance[]) ?? []
        const transcript = utts.length
          ? utts.map((u) => `[${stamp(u.start)}] Speaker ${u.speaker}: ${u.text}`).join('\n')
          : String(r.text ?? '')
        store.patch('meetings', id, {
          transcript,
          durationSec: Number(r.durationSec) || m.durationSec,
          status: 'summarizing',
        })
        await summarize(id)
        return
      }
      await new Promise((ok) => setTimeout(ok, i < 12 ? 5000 : 10000))
    }
    throw new Error('Transcription is taking too long. Open the meeting later to check again.')
  } catch (e) {
    fail(id, e)
  } finally {
    polling.delete(id)
  }
}

/** Claude writes the title, summary, key points and to-dos. Safe to run again. */
export async function summarize(id: string) {
  const m = store.get('meetings', id)
  if (!m) return
  if (!m.transcript.trim()) {
    store.patch('meetings', id, { status: 'done', summary: 'No speech was found in the recording.' })
    return
  }
  if (!hasClaudeKey()) {
    store.patch('meetings', id, {
      status: 'done',
      error: 'Transcript ready. Add a Claude key in Settings to get the summary and to-do list, then press “Summarize”.',
    })
    return
  }
  store.patch('meetings', id, { status: 'summarizing', error: null })
  try {
    const project = m.projectId ? store.get('projects', m.projectId) : undefined
    const ws = m.workstreamId ? store.get('workstreams', m.workstreamId) : undefined
    const context = [project ? `Project: ${project.name}` : '', ws ? `Workstream: ${ws.name}` : '', m.title ? `Meeting: ${m.title}` : '']
      .filter(Boolean)
      .join('\n')
    const notes = await summarizeMeeting(m.transcript, context)
    const keepTitle = m.title && !/^(Recording|Meeting) /.test(m.title)
    store.patch(
      'meetings',
      id,
      {
        title: keepTitle ? m.title : notes.title || m.title,
        summary: notes.summary,
        keyPoints: notes.keyPoints,
        actionItems: notes.actionItems.map((a) => ({ ...a, taskId: null })),
        status: 'done',
        error: null,
      },
      'Meeting summarized',
    )
  } catch (e) {
    fail(id, e)
  }
}

/** Picks up meetings that were still transcribing when the app was closed. */
export function resumePending() {
  for (const m of store.list('meetings')) {
    if (m.status === 'transcribing' && m.transcriptId) void follow(m.id)
    else if (m.status === 'uploading' || m.status === 'recording') {
      // The audio was only in memory, so an interrupted upload cannot be finished.
      if (Date.now() - new Date(m.updatedAt).getTime() > 10 * 60_000)
        store.patch('meetings', m.id, { status: 'error', error: 'The app closed before the recording was uploaded.' })
    }
  }
}

async function uploadAndFollow(id: string, blob: Blob) {
  try {
    const r = await send({ headers: { 'Content-Type': 'application/octet-stream', 'x-action': 'upload' }, body: blob })
    store.patch('meetings', id, { status: 'transcribing', transcriptId: String(r.id) })
    void follow(id)
  } catch (e) {
    fail(id, e)
  }
}

/** Transcribes an audio or video file. */
export function transcribeFile(file: File, links: MeetingLinks): string {
  const m = newMeeting('file', file.name, links, file.name.replace(/\.[^.]+$/, ''))
  void uploadAndFollow(m.id, file)
  return m.id
}

/** Transcribes a public link to an audio or video file. */
export function transcribeUrl(url: string, links: MeetingLinks, title = ''): string {
  let name = url
  try {
    name = decodeURIComponent(new URL(url).pathname.split('/').pop() || url)
  } catch {
    /* keep url */
  }
  const m = newMeeting('url', url, links, title || name.replace(/\.[^.]+$/, '') || 'Meeting from link')
  void (async () => {
    try {
      const r = await call({ action: 'url', url })
      store.patch('meetings', m.id, { status: 'transcribing', transcriptId: String(r.id) })
      void follow(m.id)
    } catch (e) {
      fail(m.id, e)
    }
  })()
  return m.id
}

// ---- recording in the browser ---------------------------------------------------

export type CaptureMode = 'meeting' | 'mic'

interface RecState {
  meetingId: string | null
  startedAt: number
  mode: CaptureMode
  /** Whether the meeting tab's sound is being captured (false: mic only). */
  tabAudio: boolean
  error: string | null
}

let rec: RecState = { meetingId: null, startedAt: 0, mode: 'meeting', tabAudio: false, error: null }
let recorder: MediaRecorder | null = null
let streams: MediaStream[] = []
let audioCtx: AudioContext | null = null
const listeners = new Set<() => void>()
const setRec = (ch: Partial<RecState>) => {
  rec = { ...rec, ...ch }
  listeners.forEach((f) => f())
}

export function useRecorder(): RecState {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => rec,
  )
}

/** Recording a meeting tab needs a desktop browser that can share a tab's sound. */
export const canCaptureTab = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/iPhone|iPad|Android/i.test(navigator.userAgent)
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

function stopStreams() {
  streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
  streams = []
  void audioCtx?.close()
  audioCtx = null
}

/**
 * Starts recording. In "meeting" mode the browser asks which tab to share:
 * pick the Meet / Zoom / Teams tab and tick "Share tab audio". Your
 * microphone is mixed in so your own voice is heard too.
 */
export async function startRecording(mode: CaptureMode, links: MeetingLinks, title: string): Promise<void> {
  if (recorder) return
  setRec({ error: null })
  try {
    const parts: MediaStream[] = []
    let tabAudio = false
    if (mode === 'meeting') {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false } as MediaTrackConstraints,
        // Chrome: offer tabs first and keep this page's own sound out.
        ...({ preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include' } as object),
      } as DisplayMediaStreamOptions)
      parts.push(display)
      tabAudio = display.getAudioTracks().length > 0
      if (!tabAudio) {
        display.getTracks().forEach((t) => t.stop())
        throw new Error('No sound was shared. Choose the meeting’s browser tab and tick “Share tab audio” (Chrome or Edge on a computer).')
      }
      // Sharing stopped from the browser's own bar ends the recording too.
      display.getVideoTracks()[0]?.addEventListener('ended', () => void stopRecording())
    }
    try {
      parts.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }))
    } catch (e) {
      if (mode === 'mic') throw e
      // No microphone: the tab's sound alone still captures the other people.
    }
    streams = parts
    audioCtx = new AudioContext()
    const dest = audioCtx.createMediaStreamDestination()
    for (const s of parts) if (s.getAudioTracks().length) audioCtx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(dest)

    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
    const chunks: Blob[] = []
    const r = new MediaRecorder(dest.stream, type ? { mimeType: type, audioBitsPerSecond: 64_000 } : undefined)
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const m = newMeeting('recording', mode === 'meeting' ? 'Meeting tab + microphone' : 'Microphone', links, title || `Meeting ${new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`)
    store.patch('meetings', m.id, { status: 'recording' })
    r.onstop = () => {
      stopStreams()
      const started = rec.startedAt
      recorder = null
      setRec({ meetingId: null, startedAt: 0 })
      const blob = new Blob(chunks, { type: type || 'audio/webm' })
      store.patch('meetings', m.id, { status: 'uploading', durationSec: Math.round((Date.now() - started) / 1000) })
      if (blob.size < 2000) {
        fail(m.id, new Error('Nothing was recorded.'))
        return
      }
      void uploadAndFollow(m.id, blob)
    }
    r.start(10_000)
    recorder = r
    setRec({ meetingId: m.id, startedAt: Date.now(), mode, tabAudio })
  } catch (e) {
    stopStreams()
    const msg =
      e instanceof DOMException && e.name === 'NotAllowedError'
        ? 'Recording was not allowed. Allow the microphone (and screen sharing for a meeting tab) and try again.'
        : e instanceof Error
          ? e.message
          : String(e)
    setRec({ error: msg })
    throw new Error(msg)
  }
}

export async function stopRecording() {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
}

// ---- helpers for the views -----------------------------------------------------

export function meetingsFor(f: { projectId?: string; workstreamId?: string; taskId?: string }): Meeting[] {
  return store
    .list('meetings')
    .filter(
      (m) =>
        (f.taskId && m.taskId === f.taskId) ||
        (f.workstreamId && m.workstreamId === f.workstreamId) ||
        (f.projectId && m.projectId === f.projectId),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

export function fmtDuration(sec: number): string {
  if (!sec) return ''
  const h = Math.floor(sec / 3600)
  const m = Math.round((sec % 3600) / 60)
  return h ? `${h}h ${m}m` : `${Math.max(1, m)} min`
}

export const STATUS_LABEL: Record<Meeting['status'], string> = {
  recording: '● Recording',
  uploading: 'Uploading…',
  transcribing: 'Transcribing…',
  summarizing: 'Writing notes…',
  done: 'Ready',
  error: 'Problem',
}

/** Transcribes a public audio link through AssemblyAI and waits for the text (no meeting record). */
export async function transcribeAudioUrl(url: string, onStep?: (s: string) => void, signal?: AbortSignal): Promise<string> {
  const r = await call({ action: 'url', url })
  const id = String(r.id)
  for (let i = 0; i < 360; i++) {
    if (signal?.aborted) throw new Error('Stopped.')
    await new Promise((ok) => setTimeout(ok, i < 6 ? 5000 : 10000))
    const s = await call({ action: 'status', id })
    if (s.status === 'error') throw new Error(String(s.error ?? 'Transcription failed'))
    if (s.status === 'completed') {
      const utts = (s.utterances as Utterance[]) ?? []
      return utts.length ? utts.map((u) => `[${stamp(u.start)}] Speaker ${u.speaker}: ${u.text}`).join('\n') : String(s.text ?? '')
    }
    onStep?.(`Transcribing the audio… ${Math.round(((i + 1) * 8) / 60)} min`)
  }
  throw new Error('Transcription is taking too long.')
}
