/**
 * AI spend. Every Claude or ChatGPT API call the planner makes is saved as an
 * AiCall record (synced to Supabase when signed in): what used it, the model,
 * the token counts by kind and an estimated cost at list prices. No prompt or
 * reply text is kept. Anthropic's and OpenAI's APIs don't tell an app how much
 * credit is left, so this is what Nexus itself spent.
 */
import { useMemo } from 'react'
import { newId, store, usePlanner } from './store'
import type { AiCall } from './types'

export type Provider = AiCall['provider']

/** What a call was for: set by the code that makes it. */
export interface AiTag {
  feature?: string
  label?: string | null
  routineId?: string | null
  stepId?: string | null
  taskId?: string | null
  projectId?: string | null
  runId?: string | null
}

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
/** Web searches are billed at $10 per 1,000 by both providers. */
const SEARCH_USD = 0.01

function save(c: Omit<AiCall, 'id' | 'updatedAt' | 'at'>, tag?: AiTag): AiCall {
  return store.log('aiCalls', {
    id: newId(),
    updatedAt: '',
    at: new Date().toISOString(),
    ...c,
    feature: tag?.feature || c.feature || 'Other',
    label: tag?.label ?? null,
    routineId: tag?.routineId ?? null,
    stepId: tag?.stepId ?? null,
    taskId: tag?.taskId ?? null,
    projectId: tag?.projectId ?? null,
    runId: tag?.runId ?? null,
  })
}

/** One Claude reply's usage (the `usage` of a Messages API response). */
export function recordClaude(
  model: string,
  u:
    | {
        input_tokens?: number | null
        output_tokens?: number | null
        cache_creation_input_tokens?: number | null
        cache_read_input_tokens?: number | null
        server_tool_use?: { web_search_requests?: number | null; web_fetch_requests?: number | null } | null
      }
    | null
    | undefined,
  tag?: AiTag,
) {
  if (!u) return
  const p = priceOf(CLAUDE_PRICES, model)
  const [inP, outP] = p ? [p[1], p[2]] : [4, 20]
  const inputTokens = u.input_tokens ?? 0
  const cacheWriteTokens = u.cache_creation_input_tokens ?? 0
  const cacheReadTokens = u.cache_read_input_tokens ?? 0
  const outputTokens = u.output_tokens ?? 0
  const webSearches = u.server_tool_use?.web_search_requests ?? 0
  const usd = (inputTokens * inP + cacheWriteTokens * inP * 1.25 + cacheReadTokens * inP * 0.1 + outputTokens * outP) / 1e6 + webSearches * SEARCH_USD
  return save({ provider: 'claude', model, feature: '', inputTokens, cacheWriteTokens, cacheReadTokens, outputTokens, webSearches, usd, priced: !!p }, tag)
}

/** One OpenAI Responses API reply's usage. */
export function recordOpenAI(
  model: string,
  u: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } | null | undefined,
  searches = 0,
  tag?: AiTag,
) {
  if (!u) return
  const p = priceOf(OPENAI_PRICES, model)
  const cached = u.input_tokens_details?.cached_tokens ?? 0
  const inputTokens = (u.input_tokens ?? 0) - cached
  const outputTokens = u.output_tokens ?? 0
  const usd = p ? (inputTokens * p[1] + cached * p[1] * 0.1 + outputTokens * p[2]) / 1e6 + searches * SEARCH_USD : 0
  return save({ provider: 'openai', model, feature: '', inputTokens, cacheWriteTokens: 0, cacheReadTokens: cached, outputTokens, webSearches: searches, usd, priced: !!p }, tag)
}

/** A call's estimated cost split by token kind (US dollars). */
export function costParts(c: AiCall): { input: number; cacheWrite: number; cacheRead: number; output: number; search: number } {
  const p = priceOf(c.provider === 'claude' ? CLAUDE_PRICES : OPENAI_PRICES, c.model)
  if (!p && c.provider === 'openai') return { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, search: 0 }
  const [inP, outP] = p ? [p[1], p[2]] : [4, 20]
  return {
    input: (c.inputTokens * inP) / 1e6,
    cacheWrite: (c.cacheWriteTokens * inP * 1.25) / 1e6,
    cacheRead: (c.cacheReadTokens * inP * 0.1) / 1e6,
    output: (c.outputTokens * outP) / 1e6,
    search: c.webSearches * SEARCH_USD,
  }
}

/** True when this model's cost is estimated (false: only tokens are known). */
export const openAIPriced = (model: string) => !!priceOf(OPENAI_PRICES, model)

// ---- summaries ---------------------------------------------------------------

export interface Totals {
  calls: number
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  webSearches: number
  usd: number
  /** Calls whose model has no known price (counted at $0). */
  unpriced: number
}
export const emptyTotals = (): Totals => ({ calls: 0, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, webSearches: 0, usd: 0, unpriced: 0 })
export function addTo(t: Totals, c: AiCall): Totals {
  t.calls++
  t.inputTokens += c.inputTokens
  t.cacheWriteTokens += c.cacheWriteTokens
  t.cacheReadTokens += c.cacheReadTokens
  t.outputTokens += c.outputTokens
  t.webSearches += c.webSearches
  t.usd += Number(c.usd) || 0
  if (!c.priced) t.unpriced++
  return t
}
export const sum = (calls: AiCall[]) => calls.reduce(addTo, emptyTotals())
/** All input tokens: uncached, cache writes and cache reads. */
export const allInput = (t: Pick<Totals, 'inputTokens' | 'cacheWriteTokens' | 'cacheReadTokens'>) => t.inputTokens + t.cacheWriteTokens + t.cacheReadTokens

export const monthKey = (d: Date | string = new Date()) => {
  const x = typeof d === 'string' ? new Date(d) : d
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`
}
export const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

/** Every AI call, newest first. */
export function aiCalls(): AiCall[] {
  return store.list('aiCalls').sort((a, b) => (a.at < b.at ? 1 : -1))
}

/** The calls of one run (e.g. one automated step run). */
export const callsForRun = (runId: string) => store.list('aiCalls').filter((c) => c.runId === runId)

export interface UsageSummary {
  month: Partial<Record<Provider, Totals>>
  total: Partial<Record<Provider, Totals>>
  monthLabel: string
}

/** This month's and all-time totals per provider (re-renders on new calls). */
export function useAiUsage(): UsageSummary {
  const p = usePlanner()
  const list = p.list('aiCalls')
  const n = list.length
  const last = n ? list[n - 1].id : ''
  return useMemo(() => {
    const now = monthKey()
    const month: Partial<Record<Provider, Totals>> = {}
    const total: Partial<Record<Provider, Totals>> = {}
    for (const c of list) {
      addTo((total[c.provider] ??= emptyTotals()), c)
      if (monthKey(c.at) === now) addTo((month[c.provider] ??= emptyTotals()), c)
    }
    return { month, total, monthLabel: new Date().toLocaleDateString(undefined, { month: 'long' }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, last])
}

/** Remove every AI call record (from this device and, when signed in, Supabase). */
export function resetAiUsage() {
  store.transact('Cleared AI spend records', () => {
    for (const c of store.list('aiCalls')) store.remove('aiCalls', c.id)
  })
}

export const money = (usd: number) => (usd < 0.01 && usd > 0 ? '<$0.01' : `$${usd.toFixed(2)}`)
export const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))

// The first version kept monthly counts in localStorage; records replace them.
try {
  localStorage.removeItem('nexus.planner.aiUsage.v1')
} catch {
  /* ignore */
}
