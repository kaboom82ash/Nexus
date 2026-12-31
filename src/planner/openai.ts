/**
 * ChatGPT (OpenAI API) for automated routine steps, straight from the browser
 * with a key the user pastes in Settings. The key is kept in this browser's
 * localStorage only: never synced to Supabase or written anywhere else.
 * Uses the Responses API with store: false, so OpenAI doesn't keep the
 * conversation for later requests.
 */
import { recordOpenAI } from './aiUsage'
import type { StepAgentInput, WebSource } from './claude'

const KEY = 'nexus.planner.openaiKey'
const MODELS_KEY = 'nexus.planner.openaiModels'
const API = 'https://api.openai.com/v1'

export function getOpenAIKey(): string {
  return (localStorage.getItem(KEY) ?? '').trim()
}
export function setOpenAIKey(k: string) {
  const v = k.trim()
  if (v) localStorage.setItem(KEY, v)
  else {
    localStorage.removeItem(KEY)
    localStorage.removeItem(MODELS_KEY)
  }
}
export const hasOpenAIKey = () => getOpenAIKey().length > 0

export class OpenAIKeyMissing extends Error {
  constructor() {
    super('Add your ChatGPT (OpenAI) API key in Planner → Settings to run with ChatGPT.')
  }
}

/** Shown before the key's own model list has been fetched. */
export const OPENAI_FALLBACK_MODELS = ['gpt-5', 'gpt-5-mini']

/** Chat models this key can use (cached after Settings fetches them). */
export function openAIModels(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(MODELS_KEY) ?? 'null')
    if (Array.isArray(v) && v.length) return v
  } catch {
    /* fall through */
  }
  return OPENAI_FALLBACK_MODELS
}

async function failure(res: Response): Promise<Error> {
  let msg = ''
  let code = ''
  try {
    const j = await res.json()
    msg = j?.error?.message ?? ''
    code = j?.error?.code ?? ''
  } catch {
    /* no body */
  }
  if (res.status === 401) return new Error('OpenAI rejected the API key. Check it in Planner → Settings.')
  if (code === 'insufficient_quota') return new Error('The OpenAI account is out of credit. Add credit at platform.openai.com, then try again.')
  if (res.status === 429) return new Error('Rate limited by OpenAI. Wait a minute and try again.')
  if (res.status === 404) return new Error(`OpenAI doesn’t offer that model to this key${msg ? `: ${msg}` : '.'}`)
  return new Error(`OpenAI error ${res.status}${msg ? `: ${msg}` : ''}`)
}

/** Fetch and cache the chat models this key can use. */
export async function refreshOpenAIModels(): Promise<string[]> {
  const key = getOpenAIKey()
  if (!key) throw new OpenAIKeyMissing()
  const res = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } })
  if (!res.ok) throw await failure(res)
  const j = (await res.json()) as { data?: { id: string; created?: number }[] }
  const ids = (j.data ?? [])
    .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/(audio|realtime|transcribe|tts|image|search-preview|instruct|embedding|moderation)/.test(m.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => m.id)
  if (ids.length) localStorage.setItem(MODELS_KEY, JSON.stringify(ids))
  return ids.length ? ids : OPENAI_FALLBACK_MODELS
}

type Item = Record<string, unknown> & { type: string }

/** One automated step with ChatGPT: same inputs and result as runStepAgent. */
export async function runOpenAIStepAgent(model: string, input: StepAgentInput): Promise<{ text: string; sources: WebSource[] }> {
  const key = getOpenAIKey()
  if (!key) throw new OpenAIKeyMissing()
  const content: Item[] = [{ type: 'input_text', text: input.text + (input.pages.length ? '\n\n(Look these pages up with web search; you can’t open addresses directly.)' : '') }]
  for (const m of input.materials) {
    if (m.pdf) content.push({ type: 'input_file', filename: m.name.endsWith('.pdf') ? m.name : `${m.name}.pdf`, file_data: `data:application/pdf;base64,${m.pdf}` })
    else if (m.text) content.push({ type: 'input_text', text: `Material "${m.name}":\n${m.text.slice(0, 120000)}` })
  }
  const tools: Item[] = []
  if (input.search || input.pages.length) tools.push({ type: 'web_search' })
  const signedIn = input.loginSites?.length && input.readSignedIn ? input.loginSites : []
  if (signedIn.length)
    tools.push({
      type: 'function',
      name: 'read_signed_in_page',
      description: 'Open a page on one of the signed-in sites in the person’s own login helper and return its text and the links on it. Only addresses on those sites work. Read-only: it cannot click, submit, pay or change anything.',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'Full https address on one of the signed-in sites' } }, required: ['url'], additionalProperties: false },
      strict: true,
    })
  const base = (x: string) => x.split('.').slice(-2).join('.')
  const siteFor = (url: string) => {
    try {
      const h = new URL(url).hostname
      return signedIn.find((s) => {
        const sh = new URL(s.url).hostname
        return h === sh || base(h) === base(sh)
      })
    } catch {
      return undefined
    }
  }

  const history: Item[] = [{ type: 'message', role: 'user', content }]
  const sources = new Map<string, WebSource>()
  let pagesRead = 0
  for (let round = 0; round < 16; round++) {
    input.onStep?.(round ? 'Still working…' : 'Asking ChatGPT…')
    let res: Response
    try {
      res = await fetch(`${API}/responses`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          instructions: input.system,
          input: history,
          ...(tools.length ? { tools } : {}),
          max_output_tokens: 32000,
          store: false,
          // Reasoning models need their reasoning passed back between tool rounds.
          include: ['reasoning.encrypted_content'],
        }),
        signal: input.signal,
      })
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw new Error('Stopped.')
      throw new Error('Could not reach OpenAI. Check your connection.')
    }
    if (!res.ok) throw await failure(res)
    const r = (await res.json()) as {
      model?: string
      status?: string
      incomplete_details?: { reason?: string } | null
      output?: Item[]
      usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } }
    }
    const output = r.output ?? []
    recordOpenAI(r.model ?? model, r.usage, output.filter((o) => o.type === 'web_search_call').length, { feature: 'Automated step', ...input.usage })
    let text = ''
    const calls: { id: string; url: string }[] = []
    for (const o of output) {
      if (o.type === 'message') {
        for (const part of (o.content as Item[]) ?? []) {
          if (part.type === 'output_text') {
            text += String(part.text ?? '')
            for (const a of (part.annotations as Item[]) ?? []) if (a.type === 'url_citation' && typeof a.url === 'string') sources.set(a.url, { url: a.url, title: (a.title as string) ?? null, ok: true })
          } else if (part.type === 'refusal') throw new Error('ChatGPT declined this request.')
        }
      } else if (o.type === 'web_search_call') input.onStep?.('Searching the web…')
      else if (o.type === 'function_call' && o.name === 'read_signed_in_page') {
        let url = ''
        try {
          url = String(JSON.parse(String(o.arguments ?? '{}')).url ?? '')
        } catch {
          /* bad arguments: answered as an error below */
        }
        calls.push({ id: String(o.call_id), url })
      }
    }
    if (r.status === 'incomplete' && r.incomplete_details?.reason === 'max_output_tokens') throw new Error('ChatGPT’s answer was cut off. Try narrower notes for this step.')
    if (!calls.length) return { text: text.trim(), sources: [...sources.values()] }
    history.push(...output)
    for (const c of calls) {
      const site = c.url ? siteFor(c.url) : undefined
      let out: string
      if (!site || !input.readSignedIn) out = 'Error: not one of the signed-in sites. Give a full https address on one of them.'
      else if (++pagesRead > 15) out = 'Error: page limit reached for this run. Answer with what you have.'
      else {
        input.onStep?.(`Signed-in helper: reading ${site.title || new URL(c.url).hostname}…`)
        try {
          const pg = await input.readSignedIn(c.url, site.url)
          sources.set(pg.url, { url: pg.url, title: pg.title || null, ok: true })
          const links = pg.links.slice(0, 80).map((l) => `- ${l.text}: ${l.href}`).join('\n')
          out = `Title: ${pg.title}\nAddress: ${pg.url}\n\n${pg.text.slice(0, 40000)}\n\nLinks on this page:\n${links}`
        } catch (e) {
          const why = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)
          sources.set(`error:${c.id}`, { url: c.url, title: null, ok: false, error: why })
          out = `Error: couldn't read it: ${why}`
        }
      }
      history.push({ type: 'function_call_output', call_id: c.id, output: out })
    }
  }
  throw new Error('ChatGPT took too many steps. Try narrower notes for this step.')
}
