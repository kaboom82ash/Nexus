import { defaultStepModel, modelChoices, modelName } from '../aiModels'

/**
 * Pick a Claude or ChatGPT model. With `allowDefault`, an empty value means
 * "use the default from Settings" (shown with the current default's name).
 */
export function ModelSelect({ value, onChange, allowDefault, label = 'Model', defaultId, defaultLabel = 'Default' }: { value: string | null | undefined; onChange: (id: string | null) => void; allowDefault?: boolean; label?: string; defaultId?: string | null; defaultLabel?: string }) {
  const groups = modelChoices()
  const known = groups.some((g) => g.items.some((i) => i.id === value))
  return (
    <select className="model-select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
      {allowDefault && <option value="">{defaultLabel} ({modelName(defaultId || defaultStepModel())})</option>}
      {value && !known && <option value={value}>{modelName(value)}</option>}
      {groups.map((g) => (
        <optgroup key={g.group} label={g.group}>
          {g.items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}
