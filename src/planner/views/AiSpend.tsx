import { useMemo, useState } from 'react'
import { usePlanner } from '../store'
import { Card, useNav } from '../ui'
import { modelName } from '../aiModels'
import { addTo, allInput, costParts, emptyTotals, money, monthKey, monthLabel, sum, tokens, type Totals } from '../aiUsage'
import type { AiCall } from '../types'

type GroupBy = 'model' | 'feature' | 'project' | 'routine' | 'kind' | 'provider'
type Metric = 'cost' | 'tokens'
type ProviderFilter = 'all' | 'claude' | 'openai'

const GROUP_LABEL: Record<GroupBy, string> = {
  model: 'Model',
  feature: 'What used it',
  project: 'Project',
  routine: 'Routine',
  kind: 'Token type',
  provider: 'Provider',
}
const KIND_LABEL = { input: 'Input (uncached)', cacheWrite: 'Cache writes', cacheRead: 'Cache reads', output: 'Output', search: 'Web searches' } as const
type Kind = keyof typeof KIND_LABEL
const KINDS = Object.keys(KIND_LABEL) as Kind[]

/** Series slots in fixed order (validated categorical palette); the 8th is "Other". */
const SLOTS = 7

const shiftMonth = (key: string, by: number) => {
  const [y, m] = key.split('-').map(Number)
  return monthKey(new Date(y, m - 1 + by, 1))
}
const daysIn = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}
const num = (n: number) => n.toLocaleString()

/** How much of one call goes to each group, in the chosen metric. */
function shares(c: AiCall, by: GroupBy, metric: Metric, names: { project: (id?: string | null) => string; routine: (c: AiCall) => string }): [string, number][] {
  if (by === 'kind') {
    if (metric === 'cost') {
      const p = costParts(c)
      return KINDS.map((k) => [KIND_LABEL[k], p[k]] as [string, number]).filter(([, v]) => v > 0)
    }
    const t: [string, number][] = [
      [KIND_LABEL.input, c.inputTokens],
      [KIND_LABEL.cacheWrite, c.cacheWriteTokens],
      [KIND_LABEL.cacheRead, c.cacheReadTokens],
      [KIND_LABEL.output, c.outputTokens],
    ]
    return t.filter(([, v]) => v > 0)
  }
  const v = metric === 'cost' ? Number(c.usd) || 0 : allInput(c) + c.outputTokens
  const key =
    by === 'model'
      ? modelName(c.model)
      : by === 'feature'
        ? c.feature || 'Other'
        : by === 'project'
          ? names.project(c.projectId)
          : by === 'routine'
            ? names.routine(c)
            : c.provider === 'claude'
              ? 'Claude (Anthropic)'
              : 'ChatGPT (OpenAI)'
  return [[key, v]]
}

export function AiSpendView() {
  const p = usePlanner()
  const nav = useNav()
  const [month, setMonth] = useState(monthKey())
  const [by, setBy] = useState<GroupBy>('model')
  const [metric, setMetric] = useState<Metric>('cost')
  const [provider, setProvider] = useState<ProviderFilter>('all')
  const [hover, setHover] = useState<number | null>(null)
  const [showAll, setShowAll] = useState(false)

  const all = p.list('aiCalls')
  const version = `${all.length}|${all.length ? all[all.length - 1].id : ''}`
  const names = useMemo(
    () => ({
      project: (id?: string | null) => (id ? p.get('projects', id)?.name ?? 'Deleted project' : 'No project'),
      routine: (c: AiCall) => (c.routineId ? p.get('routineItems', c.routineId)?.title ?? 'Deleted routine' : 'Not a routine'),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version],
  )

  const view = useMemo(() => {
    const keep = (c: AiCall) => provider === 'all' || c.provider === provider
    const calls = all.filter((c) => keep(c) && monthKey(c.at) === month).sort((a, b) => (a.at < b.at ? 1 : -1))
    const prevKey = shiftMonth(month, -1)
    const prev = sum(all.filter((c) => keep(c) && monthKey(c.at) === prevKey))
    const totals = sum(calls)

    // Groups: totals per group, biggest first; past SLOTS they fold into "Other".
    const groupVal = new Map<string, number>()
    const groupTotals = new Map<string, Totals>()
    for (const c of calls)
      for (const [k, v] of shares(c, by, metric, names)) {
        groupVal.set(k, (groupVal.get(k) ?? 0) + v)
        if (by !== 'kind') addTo(groupTotals.get(k) ?? groupTotals.set(k, emptyTotals()).get(k)!, c)
      }
    const ranked = [...groupVal.entries()].sort((a, b) => b[1] - a[1])
    // Colors follow the group name (sorted), not its rank, so filters don't repaint.
    const named = ranked.slice(0, ranked.length > SLOTS + 1 ? SLOTS : SLOTS + 1).map(([k]) => k)
    const slotOf = new Map([...named].sort().map((k, i) => [k, i + 1]))
    const series = (k: string) => (slotOf.has(k) ? k : 'Other')
    const order = [...named, ...(ranked.length > named.length ? ['Other'] : [])]

    const days = daysIn(month)
    const daily: Map<string, number>[] = Array.from({ length: days }, () => new Map())
    for (const c of calls) {
      const d = new Date(c.at).getDate() - 1
      for (const [k, v] of shares(c, by, metric, names)) daily[d].set(series(k), (daily[d].get(series(k)) ?? 0) + v)
    }
    const dayTotals = daily.map((m) => [...m.values()].reduce((a, b) => a + b, 0))
    const max = Math.max(...dayTotals, 0)
    return { calls, prev, totals, ranked, order, slotOf, daily, dayTotals, max, days }
  }, [all, month, by, metric, provider, names])

  const fmt = (v: number) => (metric === 'cost' ? money(v) : tokens(v))
  const color = (k: string) => (k === 'Other' ? 'var(--spend-other)' : `var(--spend-${view.slotOf.get(k) ?? 8})`)
  const thisMonth = month === monthKey()
  const today = new Date().getDate()
  const daysSoFar = thisMonth ? today : view.days
  const delta = view.totals.usd - view.prev.usd
  const step = niceStep(view.max)
  const top = step ? Math.ceil(view.max / step) * step : 0

  const exportCsv = () => {
    const head = ['time', 'provider', 'model', 'what used it', 'for', 'project', 'routine', 'input tokens (uncached)', 'cache write tokens', 'cache read tokens', 'output tokens', 'web searches', 'estimated usd', 'priced']
    const rows = view.calls.map((c) => [
      c.at,
      c.provider,
      c.model,
      c.feature,
      c.label ?? '',
      c.projectId ? names.project(c.projectId) : '',
      c.routineId ? names.routine(c) : '',
      c.inputTokens,
      c.cacheWriteTokens,
      c.cacheReadTokens,
      c.outputTokens,
      c.webSearches,
      (Number(c.usd) || 0).toFixed(6),
      c.priced ? 'yes' : 'no',
    ])
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `ai-spend-${month}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <div className="view aispend">

      <div className="aispend__filters">
        <span className="pl-seg" role="group" aria-label="Month">
          <button className="pl-seg__btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
            ‹
          </button>
          <span className="pl-seg__btn is-on aispend__month">{monthLabel(month)}</span>
          <button className="pl-seg__btn" disabled={thisMonth} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">
            ›
          </button>
        </span>
        <span className="pl-seg" role="tablist" aria-label="Provider">
          {(['all', 'claude', 'openai'] as ProviderFilter[]).map((k) => (
            <button key={k} role="tab" aria-selected={provider === k} className={`pl-seg__btn ${provider === k ? 'is-on' : ''}`} onClick={() => setProvider(k)}>
              {k === 'all' ? 'All' : k === 'claude' ? 'Claude' : 'ChatGPT'}
            </button>
          ))}
        </span>
        <label className="small row">
          Group by
          <select value={by} onChange={(e) => setBy(e.target.value as GroupBy)}>
            {(Object.keys(GROUP_LABEL) as GroupBy[]).map((k) => (
              <option key={k} value={k}>
                {GROUP_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <span className="pl-seg" role="tablist" aria-label="Measure">
          {(['cost', 'tokens'] as Metric[]).map((k) => (
            <button key={k} role="tab" aria-selected={metric === k} className={`pl-seg__btn ${metric === k ? 'is-on' : ''}`} onClick={() => setMetric(k)}>
              {k === 'cost' ? 'Cost' : 'Tokens'}
            </button>
          ))}
        </span>
        <span className="grow" />
        <button className="btn btn--sm" disabled={!view.calls.length} onClick={exportCsv}>
          ⬇ Export CSV
        </button>
      </div>

      <div className="aispend__tiles">
        <div className="aispend__tile aispend__tile--hero">
          <span className="aispend__k">Total cost</span>
          <b>{money(view.totals.usd)}</b>
          <span className="small dim">
            {view.prev.calls ? `${delta >= 0 ? '+' : '−'}${money(Math.abs(delta))} vs ${monthLabel(shiftMonth(month, -1)).split(' ')[0]}` : 'No spend the month before'}
          </span>
        </div>
        <div className="aispend__tile">
          <span className="aispend__k">Daily average</span>
          <b>{money(view.totals.usd / Math.max(1, daysSoFar))}</b>
          <span className="small dim">{thisMonth ? `month end at this pace: ${money((view.totals.usd / Math.max(1, today)) * view.days)}` : `${view.days} days`}</span>
        </div>
        <div className="aispend__tile">
          <span className="aispend__k">API calls</span>
          <b>{num(view.totals.calls)}</b>
          <span className="small dim">{view.totals.webSearches ? `${num(view.totals.webSearches)} web searches` : 'no web searches'}</span>
        </div>
        <div className="aispend__tile">
          <span className="aispend__k">Input tokens</span>
          <b>{tokens(allInput(view.totals))}</b>
          <span className="small dim">
            {tokens(view.totals.inputTokens)} uncached · {tokens(view.totals.cacheWriteTokens)} cache write · {tokens(view.totals.cacheReadTokens)} cache read
          </span>
        </div>
        <div className="aispend__tile">
          <span className="aispend__k">Output tokens</span>
          <b>{tokens(view.totals.outputTokens)}</b>
          <span className="small dim">
            {allInput(view.totals) ? `cache hit rate ${Math.round((view.totals.cacheReadTokens / allInput(view.totals)) * 100)}%` : '—'}
          </span>
        </div>
      </div>

      <Card title={`${metric === 'cost' ? 'Cost' : 'Tokens'} per day, by ${GROUP_LABEL[by].toLowerCase()}`}>
        {view.calls.length === 0 ? (
          <p className="small dim">No AI calls in {monthLabel(month)}{provider !== 'all' ? ' for this provider' : ''}.</p>
        ) : (
          <>
            <div className="aispend__legend">
              {view.order.map((k) => (
                <span key={k} className="aispend__lg">
                  <i style={{ background: color(k) }} />
                  {k}
                </span>
              ))}
            </div>
            <div className="aispend__chart" onMouseLeave={() => setHover(null)}>
              <div className="aispend__axis">
                {[top, top / 2, 0].map((v, i) => (
                  <span key={i}>{fmt(v)}</span>
                ))}
              </div>
              <div className="aispend__plot">
                <div className="aispend__grid" aria-hidden>
                  <i />
                  <i />
                  <i />
                </div>
                {view.daily.map((m, d) => (
                  <div
                    key={d}
                    className={`aispend__col ${hover === d ? 'is-hover' : ''}`}
                    onMouseEnter={() => setHover(d)}
                    onFocus={() => setHover(d)}
                    tabIndex={view.dayTotals[d] ? 0 : -1}
                    aria-label={`${d + 1} ${monthLabel(month)}: ${fmt(view.dayTotals[d])}`}
                  >
                    <div className="aispend__stack" style={{ height: top ? `${(view.dayTotals[d] / top) * 100}%` : 0 }}>
                      {view.order
                        .filter((k) => (m.get(k) ?? 0) > 0)
                        .map((k) => (
                          <span key={k} style={{ flexGrow: (m.get(k) ?? 0) / (view.dayTotals[d] || 1), background: color(k) }} />
                        ))}
                    </div>
                    {(d === 0 || (d + 1) % 5 === 0) && <span className="aispend__x">{d + 1}</span>}
                    {hover === d && view.dayTotals[d] > 0 && (
                      <div className={`aispend__tip ${d > view.days * 0.6 ? 'is-left' : ''}`} role="tooltip">
                        <b>
                          {new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, d + 1).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · {fmt(view.dayTotals[d])}
                        </b>
                        {view.order
                          .filter((k) => (m.get(k) ?? 0) > 0)
                          .map((k) => (
                            <span key={k}>
                              <i style={{ background: color(k) }} />
                              {k}
                              <em>{fmt(m.get(k) ?? 0)}</em>
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </Card>

      {view.calls.length > 0 && (
        <Card title={`By ${GROUP_LABEL[by].toLowerCase()}`}>
          <div className="aispend__tablewrap">
            <table className="aispend__table">
              <thead>
                <tr>
                  <th>{GROUP_LABEL[by]}</th>
                  {by !== 'kind' && <th>Calls</th>}
                  {by !== 'kind' && <th>Input</th>}
                  {by !== 'kind' && <th>Cache write</th>}
                  {by !== 'kind' && <th>Cache read</th>}
                  {by !== 'kind' && <th>Output</th>}
                  {by !== 'kind' && <th>Searches</th>}
                  <th>{metric === 'cost' ? 'Cost' : 'Tokens'}</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {view.ranked.map(([k, v]) => {
                  const t = by === 'kind' ? null : sumFor(view.calls, (c) => shares(c, by, metric, names).some(([g]) => g === k))
                  const total = metric === 'cost' ? view.totals.usd : allInput(view.totals) + view.totals.outputTokens
                  const k2 = view.slotOf.has(k) ? k : 'Other'
                  return (
                    <tr key={k}>
                      <td>
                        <i className="aispend__dot" style={{ background: color(k2) }} />
                        {k}
                      </td>
                      {t && <td>{num(t.calls)}</td>}
                      {t && <td>{tokens(t.inputTokens)}</td>}
                      {t && <td>{tokens(t.cacheWriteTokens)}</td>}
                      {t && <td>{tokens(t.cacheReadTokens)}</td>}
                      {t && <td>{tokens(t.outputTokens)}</td>}
                      {t && <td>{num(t.webSearches)}</td>}
                      <td>
                        <b>{fmt(v)}</b>
                      </td>
                      <td>{total ? `${Math.round((v / total) * 100)}%` : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {view.calls.length > 0 && (
        <Card title={`Calls in ${monthLabel(month)} (${num(view.calls.length)})`}>
          <div className="aispend__tablewrap">
            <table className="aispend__table aispend__calls">
              <thead>
                <tr>
                  <th>When</th>
                  <th>What used it</th>
                  <th>For</th>
                  <th>Model</th>
                  <th>Input</th>
                  <th>Output</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {(showAll ? view.calls : view.calls.slice(0, 50)).map((c) => (
                  <tr key={c.id}>
                    <td>{new Date(c.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td>{c.feature}</td>
                    <td>
                      {c.projectId && p.get('projects', c.projectId) ? (
                        <button className="linklike" onClick={() => nav.go({ name: 'project', id: c.projectId! })}>
                          {c.label || names.project(c.projectId)}
                        </button>
                      ) : (
                        c.label || '—'
                      )}
                    </td>
                    <td>{modelName(c.model)}</td>
                    <td title={`${num(c.inputTokens)} uncached · ${num(c.cacheWriteTokens)} cache write · ${num(c.cacheReadTokens)} cache read`}>{tokens(allInput(c))}</td>
                    <td>{tokens(c.outputTokens)}</td>
                    <td>{c.priced ? money(Number(c.usd) || 0) : 'no price'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {view.calls.length > 50 && (
            <button className="btn btn--sm btn--ghost" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show the latest 50' : `Show all ${num(view.calls.length)}`}
            </button>
          )}
        </Card>
      )}

      <p className="small dim aispend__note">
        Costs are estimates from each reply’s token counts at list prices, for calls made by Nexus (on any device, when signed in). They can differ a little
        from your bill, and don’t include use outside Nexus. Anthropic and OpenAI don’t let an app read your credit balance: see it at console.anthropic.com
        (Billing) and platform.openai.com (Usage).
        {view.totals.unpriced ? ` ${view.totals.unpriced} call(s) used a model with no known price and count as $0.` : ''}
      </p>
    </div>
  )
}

function sumFor(calls: AiCall[], match: (c: AiCall) => boolean) {
  return sum(calls.filter(match))
}

/** A round step for three gridlines (0, half, top). */
function niceStep(max: number) {
  if (max <= 0) return 0
  const half = max / 2
  const mag = 10 ** Math.floor(Math.log10(half))
  const n = half / mag
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag
}
