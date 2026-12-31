import { store } from '../store'
import { modelLabel } from '../claude'
import { defaultStepModel, providerOf } from '../aiModels'
import type { RoutineItem } from '../types'

/** What a routine has automated: steps Claude runs, a folder prompt, and the model that last ran (or would run) it. */
export function routineAutomation(item: RoutineItem): { steps: number; prompt: boolean; model: string } | null {
  const steps = (item.steps ?? []).filter((s) => s.auto).length
  const prompt = !!item.prompt?.trim()
  if (!steps && !prompt) return null
  let last: { at: string; model: string } | null = null
  for (const c of store.list('routineChecks')) {
    if (c.itemId !== item.id) continue
    for (const st of Object.values(c.stepState ?? {}))
      for (const r of st.runs ?? []) if (r.model && (!last || r.startedAt > last.at)) last = { at: r.startedAt, model: r.model }
  }
  return { steps, prompt, model: last?.model ?? defaultStepModel() }
}

/** A small "⚙ model" chip on automated routines. */
export function AutoBadge({ item }: { item: RoutineItem }) {
  const a = routineAutomation(item)
  if (!a) return null
  const what = [a.steps ? `${a.steps} step${a.steps === 1 ? '' : 's'} run by Claude` : '', a.prompt ? 'a folder prompt' : ''].filter(Boolean).join(' and ')
  return (
    <span className="autobadge" title={`Automated: ${what}. Model: ${providerOf(a.model) === 'openai' ? `ChatGPT ${a.model}` : modelLabel(a.model)}`}>
      ⚙ {providerOf(a.model) === 'openai' ? a.model : modelLabel(a.model)}
    </span>
  )
}
