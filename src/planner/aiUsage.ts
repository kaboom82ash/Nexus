/**
 * What the AI calls made from this browser have used: tokens per provider and
 * an estimated cost, by month. Kept in this browser's localStorage only (it
 * isn't synced). Anthropic's and OpenAI's APIs don't tell an app how much
 * credit is left, so this counts what Nexus itself spent, from each reply's
 * token counts and list prices.
 */
import { useSyncExternalStore } from 'react'

export type Provider = 'claude' | 'openai'

export interface ProviderUsage {
  usd: number
  inputTokens: number
  outputTokens: number
  calls: number
}
type Months = Record<string, Partial<Record<Provider, ProviderUsage>>>

const KEY = 'nexus.planner.aiUsage.v1'
const EVENT = 'nexus:ai-usage'

/** US dollars per million tokens: [input, output]. Estimates from list prices. */
const CLAUDE_PRICES: [RegExp, number, number][] = [
  [/^claude-(fable|mythos)-5-2/, 8, 40],
  [/^claude-(fable|mythos)-5/, 10, 50],
  [/^claude-opus-5-5/, 4, 20],
  [/^claude-opus-/, 5, 25],
  [/^claude-sonnet-5/, 2, 10],
  [/^claude-sonnet-/, 3, 15],
  [/^claude-haiku-5-5/, 0.1, 0.5],
  [/^claude-haiku-/, 1, 5],
]
const OPENAI_PRICES: [RegExp, number, number][] = [
  [/^gpt-5(\.\d+)?-nano/, 0.05, 0.4],
  [/^gpt-5(\.\d+)?-mini/, 0.25, 2],
  [/^gpt-5/, 1.25, 10],
  [/^gpt-4\.1-mini/, 0.4, 1.6],
  [/^gpt-4\.1/, 2, 8],
  [/^gpt-4o-mini/, 0.15, 0.6],
  [/^gpt-4o/, 2.5, 10],
]
const priceOf = (table: [RegExp, number, number][], model: string) => table.find(([re]) => re.test(model)) ?? null

const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

function load(): Months {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

let cache: Months = load()
let version = 0

function add(provider: Provider, inputTokens: number, outputTokens: number, usd: number) {
  const m = monthKey()
  const month = (cache[m] ??= {})
  const cur = month[provider] ?? { usd: 0, inputTokens: 0, outputTokens: 0, calls: 0 }
  month[provider] = { usd: cur.usd + usd, inputTokens: cur.inputTokens + inputTokens, outputTokens: cur.outputTokens + outputTokens, calls: cur.calls + 1 }
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    /* storage full: the count still shows for this session */
  }
  version++
  window.dispatchEvent(new Event(EVENT))
}

/** One Claude reply's usage (the `usage` of a Messages API response). */
export function recordClaude(
  model: string,
  u: {
    input_tokens?: number | null
    output_tokens?: number | null
    cache_creation_input_tokens?: number | null
    cache_read_input_tokens?: number | null
    server_tool_use?: { web_search_requests?: number | null; web_fetch_requests?: number | null } | null
  } | null | undefined,
) {
  if (!u) return
  const p = priceOf(CLAUDE_PRICES, model) ?? [null, 4, 20]
  const inp = u.input_tokens ?? 0
  const write = u.cache_creation_input_tokens ?? 0
  const read = u.cache_read_input_tokens ?? 0
  const out = u.output_tokens ?? 0
  const searches = u.server_tool_use?.web_search_requests ?? 0
  const usd = (inp * p[1] + write * p[1] * 1.25 + read * p[1] * 0.1 + out * p[2]) / 1e6 + searches * 0.01
  add('claude', inp + write + read, out, usd)
}

/** One OpenAI Responses API reply's usage. */
export function recordOpenAI(model: string, u: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } | null | undefined, searches = 0) {
  if (!u) return
  const p = priceOf(OPENAI_PRICES, model)
  const inp = u.input_tokens ?? 0
  const cached = u.input_tokens_details?.cached_tokens ?? 0
  const out = u.output_tokens ?? 0
  const usd = p ? ((inp - cached) * p[1] + cached * p[1] * 0.1 + out * p[2]) / 1e6 + searches * 0.01 : 0
  add('openai', inp, out, usd)
}

/** True when this model's cost is estimated (false: only tokens are known). */
export const openAIPriced = (model: string) => !!priceOf(OPENAI_PRICES, model)

export interface UsageSummary {
  month: Partial<Record<Provider, ProviderUsage>>
  total: Partial<Record<Provider, ProviderUsage>>
  monthLabel: string
}

function summarise(): UsageSummary {
  const total: Partial<Record<Provider, ProviderUsage>> = {}
  for (const month of Object.values(cache))
    for (const [k, v] of Object.entries(month) as [Provider, ProviderUsage][]) {
      const t = total[k] ?? { usd: 0, inputTokens: 0, outputTokens: 0, calls: 0 }
      total[k] = { usd: t.usd + v.usd, inputTokens: t.inputTokens + v.inputTokens, outputTokens: t.outputTokens + v.outputTokens, calls: t.calls + v.calls }
    }
  return { month: cache[monthKey()] ?? {}, total, monthLabel: new Date().toLocaleDateString(undefined, { month: 'long' }) }
}

let snap = { v: -1, s: summarise() }
const subscribe = (fn: () => void) => {
  const storage = (e: StorageEvent) => {
    if (e.key !== KEY) return
    cache = load()
    version++
    fn()
  }
  window.addEventListener(EVENT, fn)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener(EVENT, fn)
    window.removeEventListener('storage', storage)
  }
}
const get = () => {
  if (snap.v !== version) snap = { v: version, s: summarise() }
  return snap.s
}
export const useAiUsage = () => useSyncExternalStore(subscribe, get)

export function resetAiUsage() {
  cache = {}
  localStorage.removeItem(KEY)
  version++
  window.dispatchEvent(new Event(EVENT))
}

export const money = (usd: number) => (usd < 0.01 && usd > 0 ? '<$0.01' : `$${usd.toFixed(2)}`)
export const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
