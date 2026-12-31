import { useEffect, useRef, useState } from 'react'
import { allInput, money, tokens, useAiUsage } from '../planner/aiUsage'

/** Every app-level action in one menu at the top: sync, planner export and import, settings, sign-in. */

export interface ActionsMenuProps {
  onSettings: () => void
  onDiagnostics: () => void
  /** Opens the planner's Excel / PDF export and import. */
  onPlannerExchange?: () => void
  /** Signed-in account (email), or null when using this device only. */
  account?: string | null
  onSignOut?: () => void
  onSignIn?: () => void
}

/** Push any unsaved planner changes, then reload so this device has the latest. */
async function syncNow() {
  try {
    const m = await import('../planner/sync')
    await m.flush()
  } finally {
    location.reload()
  }
}

export function ActionsMenu({
  onSettings,
  onDiagnostics,
  onPlannerExchange,
  account,
  onSignOut,
  onSignIn,
}: ActionsMenuProps) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const usage = useAiUsage()
  const claude = usage.month.claude
  const openai = usage.month.openai

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const run = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <div className="menu" ref={wrap}>
      <button
        className="btn btn--sm menu__trigger"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Actions"
      >
        Actions ▾
      </button>
      {open && (
        <div className="menu__panel" role="menu">
          <div className="menu__note menu__usage" title="Estimated from each reply’s token counts at list prices. The credit left shows at console.anthropic.com and platform.openai.com.">
            <b>AI used in {usage.monthLabel}</b>
            <span>
              Claude: {money(claude?.usd ?? 0)}
              {claude ? ` · ${claude.calls} call${claude.calls === 1 ? '' : 's'} · ${tokens(allInput(claude) + claude.outputTokens)} tokens` : ''}
            </span>
            {openai && (
              <span>
                ChatGPT: {money(openai.usd)} · {openai.calls} call{openai.calls === 1 ? '' : 's'} · {tokens(allInput(openai) + openai.outputTokens)} tokens
              </span>
            )}
            {(usage.total.claude?.usd ?? 0) > (claude?.usd ?? 0) && <span className="dim">Claude in all: {money(usage.total.claude!.usd)}</span>}
          </div>
          <button
            className="menu__item"
            role="menuitem"
            onClick={run(() => window.dispatchEvent(new CustomEvent('nexus:planner-go', { detail: { name: 'aispend' } })))}
          >
            📊 AI spend by day, model and routine
          </button>
          <div className="menu__sep" />
          <button className="menu__item" role="menuitem" onClick={run(() => void syncNow())}>
            ↻ Sync now
          </button>
          <div className="menu__sep" />
          {onPlannerExchange && (
            <button className="menu__item" role="menuitem" onClick={run(onPlannerExchange)}>
              ⇅ Planner export &amp; import (Excel / PDF)
            </button>
          )}
          <div className="menu__sep" />
          <button className="menu__item" role="menuitem" onClick={run(onDiagnostics)}>
            🩺 Sign-in diagnostics
          </button>
          <button className="menu__item" role="menuitem" onClick={run(onSettings)}>
            ⚙ Settings
          </button>
          <div className="menu__sep" />
          {account && <div className="menu__note" title={account}>Signed in as {account}</div>}
          {account && onSignOut && (
            <button className="menu__item" role="menuitem" onClick={run(onSignOut)}>
              ⎋ Sign out
            </button>
          )}
          {!account && onSignIn && (
            <button className="menu__item" role="menuitem" onClick={run(onSignIn)}>
              🔑 Sign in to sync across devices
            </button>
          )}
        </div>
      )}
    </div>
  )
}
