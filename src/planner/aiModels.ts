/**
 * Which AI model runs an automated step: a Claude model or a ChatGPT
 * (OpenAI) one. The default lives in this browser; a step can name its own.
 */
import { CLAUDE_MODEL, hasClaudeKey, modelLabel } from './claude'
import { hasOpenAIKey, openAIModels } from './openai'

export const CLAUDE_MODELS: { id: string; note: string }[] = [
  { id: 'claude-opus-5-5', note: 'balanced' },
  { id: 'claude-sonnet-5-5', note: 'faster, cheaper' },
  { id: 'claude-haiku-5-5', note: 'fastest, cheapest' },
  { id: 'claude-fable-5-2', note: 'most capable, priciest' },
]

export const providerOf = (id: string) => (id.startsWith('claude-') ? 'claude' : 'openai') as 'claude' | 'openai'

/** "Claude Opus 5.5" or "ChatGPT gpt-5". */
export const modelName = (id: string) => (providerOf(id) === 'claude' ? `Claude ${modelLabel(id)}` : `ChatGPT ${id}`)

const DEFAULT_KEY = 'nexus.planner.stepModel'
export function defaultStepModel(): string {
  return localStorage.getItem(DEFAULT_KEY) || CLAUDE_MODEL
}
export function setDefaultStepModel(id: string) {
  if (id && id !== CLAUDE_MODEL) localStorage.setItem(DEFAULT_KEY, id)
  else localStorage.removeItem(DEFAULT_KEY)
}

export const hasKeyFor = (id: string) => (providerOf(id) === 'claude' ? hasClaudeKey() : hasOpenAIKey())
export const keyHint = (id: string) => (providerOf(id) === 'claude' ? 'Add your Claude API key in Planner → Settings first.' : 'Add your ChatGPT (OpenAI) API key in Planner → Settings first.')

/** Every model offered: Claude's, then the OpenAI ones this key can use. */
export function modelChoices(): { group: string; items: { id: string; label: string }[] }[] {
  const openai = openAIModels()
  return [
    { group: 'Claude', items: CLAUDE_MODELS.map((m) => ({ id: m.id, label: `${modelLabel(m.id)} · ${m.note}` })) },
    { group: hasOpenAIKey() ? 'ChatGPT' : 'ChatGPT (add a key in Settings)', items: openai.map((id) => ({ id, label: id })) },
  ]
}
