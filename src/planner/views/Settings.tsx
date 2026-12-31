import { iconButtonsOn, setIconButtons } from '../../lib/iconButtons'
import { PRIMARY, accountColor, addAccount, inboxesFor, linkProject, refreshAccounts, removeAccount, renameAccount, useMailAccounts } from '../mailAccounts'
import { TemplatesCard } from '../components/Templates'
import { deleteMeetingKey, meetingKeyStatus, saveMeetingKey } from '../meetings'
import { useEffect, useRef, useState } from 'react'
import { store, newId, usePlanner } from '../store'
import {
  createProject,
  createTask,
  ensureWorkstream,
  findProjectByName,
  workstreamsOf,
  projectTree,
} from '../actions'
import { parseEvernoteHtml, type ImportResult } from '../importer'
import {
  getSupabaseConfig,
  setSupabaseConfig,
  signInWithEmail,
  signInWithGoogle,
  signOut,
  syncNow,
  useSyncStatus,
} from '../sync'
import { getMicrosoftClientId, oneDriveAccount, oneDriveSignOut, setMicrosoftClientId } from '../files'
import { DOW_SHORT } from '../dates'
import { CLAUDE_MODEL, hasClaudeKey, setClaudeKey } from '../claude'
import { testClaudeKey } from '../claudeHelpers'
import { hasOpenAIKey, refreshOpenAIModels, setOpenAIKey } from '../openai'
import { defaultStepModel, modelName, setDefaultStepModel } from '../aiModels'
import { allInput, money, resetAiUsage, tokens, useAiUsage } from '../aiUsage'
import { ModelSelect } from '../components/ModelSelect'
import { Card, errorText, useAsync, useNav } from '../ui'
import { isMockMode } from '../../lib/gmail'
import { isNative } from '../../lib/native'
import { keepSignedIn, refreshServerStatus, stopServerSignIn, useServerSignIn } from '../googleServer'
import { COLLECTIONS, type PlannerData } from '../types'
import { ProviderLogo } from '../components/ProviderLogo'
import { addOutlookAccount } from '../outlook'

function applyImport(result: ImportResult, picked: Set<string>, includeRoutine: boolean) {
  let tasks = 0
  store.transact('Imported from Evernote', () => {
    for (const ip of result.projects) {
      if (!picked.has(ip.name)) continue
      const existing = findProjectByName(ip.name)
      const project = existing ?? createProject(ip.name)
      for (const iw of ip.workstreams) {
        const ws = ensureWorkstream(project.id, iw.name)
        for (const it of iw.tasks) {
          createTask({
            title: it.title,
            projectId: project.id,
            workstreamId: ws.id,
            dueDate: it.dueDate,
            starred: it.starred,
            status: it.done ? 'done' : 'todo',
            completedAt: it.done ? new Date().toISOString() : null,
          })
          tasks++
        }
      }
      // A new project starts with an empty "General" list; drop it if unused.
      if (!existing) {
        const lists = workstreamsOf(project.id)
        const general = lists.find((w) => w.name === 'General')
        if (general && lists.length > 1 && !store.list('tasks').some((t) => t.workstreamId === general.id)) {
          store.remove('workstreams', general.id)
        }
      }
    }
    if (includeRoutine) {
      const existing = new Set(store.list('routineItems').map((i) => `${i.cadence}|${i.title.toLowerCase()}`))
      result.routine.forEach((r, i) => {
        if (existing.has(`${r.cadence}|${r.title.toLowerCase()}`)) return
        store.put('routineItems', {
          id: newId(),
          updatedAt: new Date().toISOString(),
          cadence: r.cadence,
          section: r.section,
          title: r.title,
          sortOrder: i,
        })
      })
    }
  })
  return tasks
}

function ImportCard() {
  const nav = useNav()
  const fileRef = useRef<HTMLInputElement>(null)
  const jsonRef = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [routine, setRoutine] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)

  const onFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const r = parseEvernoteHtml(String(reader.result))
        setResult(r)
        setPicked(new Set(r.projects.map((p) => p.name)))
        setMsg(r.projects.length ? null : 'No tasks found in that file.')
      } catch (e) {
        setMsg(errorText(e))
      }
    }
    reader.readAsText(file)
  }

  const exportJson = () => {
    const payload = { nexusPlanner: 1, exportedAt: new Date().toISOString(), data: store.data, settings: store.settings }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `nexus-planner-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  const importJson = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result))
        const data = (parsed.data ?? parsed) as Partial<PlannerData>
        if (!COLLECTIONS.some((c) => data[c])) throw new Error('Not a Nexus Planner export')
        if (!confirm('Replace ALL planner data on this device (and in Supabase) with this file?')) return
        store.replaceAll(data)
        if (parsed.settings) store.setSettings(parsed.settings)
        setMsg('Planner restored from file.')
      } catch (e) {
        setMsg(errorText(e))
      }
    }
    reader.readAsText(file)
  }

  return (
    <Card title="Import & export">
      <p className="settings__hint">
        Import an Evernote note exported as HTML (in Evernote: File → Export Note → HTML). Each heading row becomes a project,
        each list a workstream and each checkbox a task. Nothing is deleted; matching projects are added to.
      </p>
      <div className="row wrap">
        <button className="btn btn--primary" onClick={() => fileRef.current?.click()}>
          Import Evernote HTML…
        </button>
        <button className="btn" onClick={exportJson}>
          Export planner (JSON)
        </button>
        <button className="btn" onClick={() => jsonRef.current?.click()}>
          Restore from JSON…
        </button>
      </div>
      <input ref={fileRef} type="file" accept=".html,.htm,text/html" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      <input ref={jsonRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
      {msg && <p className="settings__hint">{msg}</p>}
      {result && result.projects.length > 0 && (
        <div className="importprev">
          <div className="panel-sub">Found {result.projects.length} projects — untick any you don’t want</div>
          <div className="importprev__list">
            {result.projects.map((ip) => {
              const n = ip.workstreams.reduce((s, w) => s + w.tasks.length, 0)
              return (
                <label key={ip.name} className="importprev__item">
                  <input
                    type="checkbox"
                    checked={picked.has(ip.name)}
                    onChange={() => {
                      const next = new Set(picked)
                      if (next.has(ip.name)) next.delete(ip.name)
                      else next.add(ip.name)
                      setPicked(next)
                    }}
                  />
                  <b>{ip.name}</b>
                  <span className="small dim">
                    {ip.workstreams.length} lists · {n} tasks
                    {findProjectByName(ip.name) ? ' · adds to existing project' : ''}
                  </span>
                  <span className="small dim importprev__ws">{ip.workstreams.map((w) => w.name).join(', ')}</span>
                </label>
              )
            })}
          </div>
          {result.routine.length > 0 && (
            <label className="row small">
              <input type="checkbox" checked={routine} onChange={(e) => setRoutine(e.target.checked)} /> Also add {result.routine.length} routine
              items (Daily / Weekly / Monthly)
            </label>
          )}
          <div className="row">
            <button
              className="btn btn--primary"
              onClick={() => {
                const n = applyImport(result, picked, routine)
                setResult(null)
                setMsg(`Imported ${n} tasks. You can undo this from the message at the bottom.`)
                nav.toast(`Imported ${n} tasks`)
              }}
            >
              Import {picked.size} projects
            </button>
            <button className="btn" onClick={() => setResult(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Card>
  )
}

function SupabaseCard() {
  const status = useSyncStatus()
  const cfg = getSupabaseConfig()
  const [url, setUrl] = useState(cfg.url)
  const [key, setKey] = useState(cfg.key)
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const configured = !!cfg.url && !!cfg.key
  const label: Record<string, string> = {
    off: 'Not set up — data is only on this device',
    'signed-out': 'Not signed in — data is only on this device',
    syncing: 'Syncing…',
    synced: 'Synced ✓',
    offline: 'Offline — changes saved on this device',
    error: 'Sync problem',
  }
  return (
    <Card title="Save to Supabase">
      <p className="settings__hint">
        Status: <b>{label[status.state]}</b>
        {status.email && ` · ${status.email}`}
        {status.pending > 0 && ` · ${status.pending} changes waiting`}
        {status.lastSynced && ` · last sync ${new Date(status.lastSynced).toLocaleTimeString()}`}
      </p>
      {status.message && <p className="widget__error">{status.message}</p>}
      <ol className="small setup-steps">
        <li>
          Create a free project at supabase.com. In its SQL Editor, run the file <code>supabase/migrations/0001_planner.sql</code> from
          this repository (it creates the tables with per-user security).
        </li>
        <li>
          In Project Settings → API, copy the <b>Project URL</b> and the <b>anon / publishable</b> key (never the secret service-role key).
        </li>
        <li>
          In Authentication → URL Configuration, add this page’s address (<code>{window.location.origin + window.location.pathname}</code>) as a
          redirect URL. To sign in with Google, enable the Google provider there too; email links work without it.
        </li>
      </ol>
      <div className="fields">
        <label>
          Project URL
          <input placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label>
          Anon / publishable key
          <input type="password" placeholder="eyJ… or sb_publishable_…" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
      </div>
      <div className="row wrap">
        <button
          className="btn"
          onClick={() => {
            setMsg(null)
            try {
              setSupabaseConfig(url, key)
              setMsg('Saved. Now sign in below.')
            } catch (e) {
              setMsg(errorText(e))
            }
          }}
        >
          Save connection
        </button>
        {configured && status.state === 'signed-out' && (
          <>
            <button className="btn btn--primary" onClick={() => signInWithGoogle().catch((e) => setMsg(errorText(e)))}>
              Sign in with Google
            </button>
            {!isNative && (
              <>
                <input placeholder="or your email" value={email} onChange={(e) => setEmail(e.target.value)} />
                <button
                  className="btn"
                  disabled={!email.includes('@')}
                  onClick={() =>
                    signInWithEmail(email).then(
                      () => setMsg('Check your email for the sign-in link.'),
                      (e) => setMsg(errorText(e)),
                    )
                  }
                >
                  Email me a link
                </button>
              </>
            )}
          </>
        )}
        {status.email && (
          <>
            <button className="btn" onClick={syncNow}>
              Sync now
            </button>
            <button className="btn" onClick={() => signOut()}>
              Sign out
            </button>
          </>
        )}
      </div>
      {msg && <p className="settings__hint">{msg}</p>}
    </Card>
  )
}

function StayGoogleSignedIn() {
  const mark = useServerSignIn()
  const sync = useSyncStatus()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const signedIn = !!sync.email
  const run = (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setMsg('')
    fn()
      .then(() => setMsg(done))
      .catch((e) => setMsg(errorText(e)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="gstay">
      <div className="gstay__head">
        <span className="gstay__icon" aria-hidden>
          {mark ? '🟢' : '⚪'}
        </span>
        <div>
          <b>Stay signed in to Google</b>
          <div className="settings__hint">
            {mark
              ? `On — Gmail, Calendar and Drive renew through your planner server, with no Google window. Since ${new Date(mark.at).toLocaleDateString()}.`
              : 'Off — the browser goes back to Google about once an hour. Turn this on to sign in once and stay signed in on every device.'}
          </div>
        </div>
      </div>
      <div className="gstay__actions">
        {mark ? (
          <>
            <button className="btn" disabled={busy} onClick={() => run(() => refreshServerStatus(), 'Checked.')}>
              Check
            </button>
            <button className="btn" disabled={busy} onClick={() => run(() => stopServerSignIn(), 'Stopped. Google was told to forget the key.')}>
              Stop
            </button>
          </>
        ) : (
          <button
            className="btn btn--primary"
            disabled={busy || !signedIn}
            title={signedIn ? '' : 'Sign in to sync first'}
            onClick={() => run(() => keepSignedIn(), 'Done — you will stay signed in.')}
          >
            🔐 Keep me signed in
          </button>
        )}
      </div>
      {!signedIn && !mark && <p className="settings__hint">Sign in to the planner’s sync above first — the key is kept with your account.</p>}
      {msg && <p className="settings__hint" role="status">{msg}</p>}
    </div>
  )
}

function ConnectionsCard() {
  const [ms, setMs] = useState(getMicrosoftClientId())
  const account = useAsync(() => oneDriveAccount(), [ms])
  return (
    <Card title="Google & Microsoft">
      <p className="settings__hint">
        <b>Google</b> (Gmail, Calendar, Drive): {isMockMode() ? 'sample data — ' : 'Client ID set. '}
        set the Client ID in Nexus ⚙ Global settings. In Google Cloud, enable the Gmail, Calendar and Drive APIs and add the scopes{' '}
        <code>gmail.readonly</code>, <code>calendar.readonly</code>, <code>drive.readonly</code> (and <code>calendar.events</code> if you want to
        add sessions to your calendar). Each one is asked for the first time you use it.
      </p>
      {!isMockMode() && <StayGoogleSignedIn />}
      <label className="field">
        <span>
          <b>OneDrive</b> — Microsoft app (client) ID
        </span>
        <input
          placeholder="00000000-0000-0000-0000-000000000000 (blank = sample files)"
          value={ms}
          onChange={(e) => {
            setMs(e.target.value)
            setMicrosoftClientId(e.target.value)
          }}
        />
      </label>
      <p className="settings__hint">
        Register a “Single-page application” in Azure → App registrations, with redirect URI{' '}
        <code>{window.location.origin + window.location.pathname}</code> and the delegated <code>Files.Read</code> permission.
        {account.data && (
          <>
            {' '}
            Signed in as <b>{account.data.username}</b>.{' '}
            <button className="btn btn--sm" onClick={() => oneDriveSignOut().then(account.reload)}>
              Sign out of OneDrive
            </button>
          </>
        )}
      </p>
    </Card>
  )
}

function InboxesCard() {
  usePlanner()
  const nav = useNav()
  const list = useMailAccounts()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const projects = projectTree((x) => x.status === 'active').map((x) => x.project)
  const add = async (kind: 'gmail' | 'outlook' = 'gmail') => {
    setBusy(true)
    setErr(null)
    try {
      const email = kind === 'outlook' ? await addOutlookAccount() : await addAccount()
      nav.toast(`Added ${email}`)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Email inboxes">
      <p className="settings__hint">
        Add other Gmail or Outlook.com accounts (work, side business…) and choose which projects read each one. An Outlook.com (or
        Microsoft 365) inbox signs in with the Microsoft app ID set above for OneDrive; that sign-in stays in this browser, so add it once on
        each device. Nexus never sends Outlook mail on a timer: a scheduled Outlook draft gives you a reminder to send it yourself. Each inbox is allowed read-only once in a
        Google window; the planner’s server keeps it signed in (encrypted, like the main sign-in), so it works on all your devices. A project’s
        email tile, header, task email search and triage then search every inbox it’s linked to; emails show which inbox they came from.
        Every inbox, the main one included, is assigned to the projects that should read it; a project with none assigned shows no email.
      </p>
      <div className="inboxacct">
        <span className="inboxacct__dot" style={{ background: accountColor(PRIMARY) }} />
        <ProviderLogo account={PRIMARY} />
        <b>Main</b>
        <span className="small dim grow">The Google account you signed in with above</span>
        <div className="inboxacct__projects">
          <span className="small dim">Projects:</span>
          {projects.map((pr) => {
            const on = inboxesFor(pr.id).includes(PRIMARY)
            return (
              <button key={pr.id} className={`mtag ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => linkProject(pr.id, PRIMARY, !on)}>
                {pr.icon} {pr.name}
              </button>
            )
          })}
        </div>
      </div>
      {list.map((a) => {
        const linked = projects.filter((pr) => inboxesFor(pr.id).includes(a.email))
        return (
          <div key={a.email} className="inboxacct">
            <span className="inboxacct__dot" style={{ background: a.color }} />
            <ProviderLogo account={a.email} />
            <input className="inboxacct__name" value={a.label} onChange={(e) => renameAccount(a.email, e.target.value)} aria-label="Nickname" />
            <span className="small grow">
              {a.email}
              {a.sample && <span className="dim"> · sample (no Microsoft app ID)</span>}
            </span>
            <button
              className="btn btn--sm btn--ghost btn--danger"
              onClick={async () => {
                if (!confirm(`Disconnect ${a.email}? Projects linked to it go back to their other inboxes.`)) return
                try {
                  await removeAccount(a.email)
                } catch (e) {
                  setErr(errorText(e))
                }
              }}
            >
              Remove
            </button>
            <div className="inboxacct__projects">
              <span className="small dim">Projects:</span>
              {projects.map((pr) => {
                const on = linked.includes(pr)
                return (
                  <button key={pr.id} className={`mtag ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => linkProject(pr.id, a.email, !on)}>
                    {pr.icon} {pr.name}
                  </button>
                )
              })}
              {!projects.length && <span className="small dim">No projects yet.</span>}
            </div>
          </div>
        )
      })}
      <div className="row wrap">
        <button className="btn btn--primary" disabled={busy} onClick={() => void add('gmail')}>
          <ProviderLogo account={PRIMARY} /> ＋ Add a Gmail inbox
        </button>
        <button className="btn btn--primary" disabled={busy} onClick={() => void add('outlook')} title="Outlook.com, Hotmail, Live or Microsoft 365 mail">
          <ProviderLogo provider="outlook" /> ＋ Add an Outlook.com inbox
        </button>
        {list.length > 0 && (
          <button className="btn btn--sm" disabled={busy} onClick={() => void refreshAccounts().catch((e) => setErr(errorText(e)))}>
            ↻ Check connections
          </button>
        )}
      </div>
      {err && <p className="danger-text">{err}</p>}
    </Card>
  )
}

function ClaudeCard() {
  const [has, setHas] = useState(hasClaudeKey())
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const test = async () => {
    setBusy(true)
    setMsg(null)
    try {
      setMsg({ ok: true, text: await testClaudeKey() })
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Claude (routine prompts)">
      <p className="settings__hint">
        Routines can carry a prompt that Claude runs over a project folder (✨ next to a routine). Paste an Anthropic API key from
        console.anthropic.com → API keys. The key stays in this browser only: it is not synced to Supabase or your other devices, and it is
        sent only to Anthropic. Anyone who can use this browser profile can use it, so remove it on shared computers. Runs use {CLAUDE_MODEL} and
        are billed to that key.
      </p>
      {has ? (
        <div className="row">
          <span className="chip">Key saved on this device</span>
          <button className="btn btn--sm" disabled={busy} onClick={() => void test()}>
            {busy ? 'Testing…' : '↻ Test key'}
          </button>
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              setClaudeKey('')
              setHas(false)
              setMsg(null)
            }}
          >
            Remove key
          </button>
        </div>
      ) : (
        <div className="row">
          <input type="password" placeholder="sk-ant-…" value={draft} autoComplete="off" onChange={(e) => setDraft(e.target.value)} />
          <button
            className="btn btn--primary"
            disabled={!draft.trim().startsWith('sk-ant-')}
            onClick={() => {
              setClaudeKey(draft)
              setDraft('')
              setHas(true)
              void test()
            }}
          >
            Save key
          </button>
        </div>
      )}
      {msg && <p className={msg.ok ? 'small' : 'danger-text'}>{msg.text}</p>}
    </Card>
  )
}

function OpenAICard() {
  const [has, setHas] = useState(hasOpenAIKey())
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const ids = await refreshOpenAIModels()
      setMsg(`Key works. ${ids.length} chat models available.`)
    } catch (e) {
      setMsg(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="ChatGPT (OpenAI API)">
      <p className="settings__hint">
        Automated routine and task steps can run with ChatGPT instead of Claude. Paste an OpenAI API key from platform.openai.com → API keys.
        Like the Claude key, it stays in this browser only (not synced) and is sent only to OpenAI, which bills runs to that key. Requests ask
        OpenAI not to store them. ChatGPT can search the web but can’t open a web address directly.
      </p>
      {has ? (
        <div className="row">
          <span className="chip">Key saved on this device</span>
          <button className="btn btn--sm" disabled={busy} onClick={() => void check()}>
            ↻ Check key and load models
          </button>
          <button
            className="btn btn--sm btn--danger"
            onClick={() => {
              setOpenAIKey('')
              setHas(false)
              setMsg(null)
            }}
          >
            Remove key
          </button>
        </div>
      ) : (
        <div className="row">
          <input type="password" placeholder="sk-…" value={draft} autoComplete="off" onChange={(e) => setDraft(e.target.value)} aria-label="OpenAI API key" />
          <button
            className="btn btn--primary"
            disabled={!draft.trim().startsWith('sk-')}
            onClick={() => {
              setOpenAIKey(draft)
              setDraft('')
              setHas(true)
              void check()
            }}
          >
            Save key
          </button>
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </Card>
  )
}

function AiModelCard() {
  const nav = useNav()
  const [model, setModel] = useState(defaultStepModel())
  const u = useAiUsage()
  const row = (k: 'claude' | 'openai', name: string) => {
    const m = u.month[k]
    const t = u.total[k]
    if (!t) return null
    return (
      <li>
        <b>{name}</b>: {money(m?.usd ?? 0)} in {u.monthLabel} ({m?.calls ?? 0} call{m?.calls === 1 ? '' : 's'}, {tokens(m ? allInput(m) : 0)} in / {tokens(m?.outputTokens ?? 0)} out) · {money(t.usd)} in all
      </li>
    )
  }
  return (
    <Card title="AI model and usage">
      <p className="settings__hint">The model automated steps use unless a step picks its own (in the step’s setup, or in the run window before ▶ Run).</p>
      <div className="row">
        <span className="small">Default model</span>
        <ModelSelect
          value={model}
          onChange={(id) => {
            setDefaultStepModel(id ?? CLAUDE_MODEL)
            setModel(defaultStepModel())
          }}
        />
        <span className="small dim">Now: {modelName(model)}</span>
      </div>
      <p className="settings__hint">
        Every AI call is saved with its model, what used it and its tokens, and costed at list prices (synced when signed in). The full breakdown
        is on the AI spend page (Actions at the top). Neither Anthropic nor OpenAI lets an app read the credit left; see your balance at
        console.anthropic.com or platform.openai.com.
      </p>
      {u.total.claude || u.total.openai ? (
        <>
          <ul className="small">
            {row('claude', 'Claude')}
            {row('openai', 'ChatGPT')}
          </ul>
          <button className="btn btn--sm" onClick={() => nav.go({ name: 'aispend' })}>
            📊 Open AI spend
          </button>
          <button className="btn btn--sm btn--ghost" onClick={() => confirm('Delete every AI spend record? This can be undone with Undo.') && resetAiUsage()}>
            Delete records
          </button>
        </>
      ) : (
        <p className="small dim">No AI calls yet.</p>
      )}
    </Card>
  )
}

function MeetingsCard() {
  const p = usePlanner()
  const nav = useNav()
  const s = p.settings
  const sync = useSyncStatus()
  const [has, setHas] = useState<boolean | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const signedIn = sync.state !== 'off' && sync.state !== 'signed-out'
  useEffect(() => {
    if (!signedIn) return
    meetingKeyStatus().then(setHas, (e) => setErr(errorText(e)))
  }, [signedIn])
  return (
    <Card title="🎙 Meeting notetaker">
      <p className="settings__hint">
        Records a Google Meet, Zoom or Teams call from this browser (the meeting tab’s sound plus your microphone), or transcribes an audio or video
        file or link. AssemblyAI turns the audio into a transcript with who said what; Claude then writes a summary and a to-do list you can turn
        into tasks in a workstream. The audio is not kept: only the transcript and notes are saved, in your Supabase planner data.
      </p>
      <label className="row">
        <input type="checkbox" checked={s.meetingsOn !== false} onChange={(e) => store.setSettings({ meetingsOn: e.target.checked })} /> Show Meetings in the menu,
        and on workstream and task pages
      </label>
      <label className="row small">
        <input type="checkbox" checked={s.meetingConsentNote !== false} onChange={(e) => store.setSettings({ meetingConsentNote: e.target.checked })} />
        Remind me to tell people before I record
      </label>
      <div className="panel-sub">AssemblyAI key (speech to text)</div>
      <p className="settings__hint">
        Create a free account at assemblyai.com, copy the API key from its dashboard and paste it here. It is checked with AssemblyAI and kept
        encrypted on your Supabase server, never in this browser, and used only for your recordings. AssemblyAI bills by the hour of audio after
        its free credit.
      </p>
      {!signedIn ? (
        <p className="small dim">Sign in under “Save to Supabase” above first.</p>
      ) : has ? (
        <div className="row">
          <span className="chip chip--accent">Key saved on the server</span>
          <button
            className="btn btn--sm btn--danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await deleteMeetingKey()
                setHas(false)
              } catch (e) {
                setErr(errorText(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            Remove key
          </button>
          <button className="btn btn--sm" onClick={() => nav.go({ name: 'meetings' })}>
            Open Meetings
          </button>
        </div>
      ) : (
        <div className="row">
          <input type="password" placeholder="AssemblyAI API key" value={draft} autoComplete="off" onChange={(e) => setDraft(e.target.value)} />
          <button
            className="btn btn--primary"
            disabled={busy || draft.trim().length < 20}
            onClick={async () => {
              setBusy(true)
              setErr(null)
              try {
                await saveMeetingKey(draft.trim())
                setDraft('')
                setHas(true)
              } catch (e) {
                setErr(errorText(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? 'Checking…' : 'Save key'}
          </button>
        </div>
      )}
      {!hasClaudeKey() && <p className="small dim">Summaries and to-dos also need the Claude key (Claude card above). Without it you still get the transcript.</p>}
      {err && <div className="danger-text">{err}</div>}
    </Card>
  )
}

function SchedulingCard() {
  const [icoBtns, setIcoBtns] = useState(iconButtonsOn)
  const p = usePlanner()
  const s = p.settings
  return (
    <Card title="Scheduling & appearance">
      <div className="fields">
        <label>
          Work day starts
          <input type="time" value={s.workStart} onChange={(e) => store.setSettings({ workStart: e.target.value || '09:00' })} />
        </label>
        <label>
          Work day ends
          <input type="time" value={s.workEnd} onChange={(e) => store.setSettings({ workEnd: e.target.value || '17:00' })} />
        </label>
        <label>
          Shortest block
          <select value={s.minChunkMinutes} onChange={(e) => store.setSettings({ minChunkMinutes: Number(e.target.value) })}>
            {[15, 30, 45, 60, 90].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <label>
          Theme
          <select value={s.theme} onChange={(e) => store.setSettings({ theme: e.target.value as 'dark' | 'light' })}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={s.neonIcons !== false} onChange={(e) => store.setSettings({ neonIcons: e.target.checked })} /> ✨ Neon icons
        </label>
        <label title="Buttons that start with an icon show just the icon; their words appear when you point at them">
          <input type="checkbox" checked={icoBtns} onChange={(e) => { setIconButtons(e.target.checked); setIcoBtns(e.target.checked) }} /> Icon-only buttons (words on hover)
        </label>
      </div>
      <div className="row">
        Work days:
        <div className="dows">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <button
              key={d}
              className={`dow ${s.workDays.includes(d) ? 'is-on' : ''}`}
              onClick={() => store.setSettings({ workDays: s.workDays.includes(d) ? s.workDays.filter((x) => x !== d) : [...s.workDays, d] })}
            >
              {DOW_SHORT[d].slice(0, 2)}
            </button>
          ))}
        </div>
      </div>
      <label className="row small">
        <input type="checkbox" checked={s.useGeneralTime} onChange={(e) => store.setSettings({ useGeneralTime: e.target.checked })} />
        When a project’s sessions are full, use general working hours for this-week and due tasks
      </label>
      <label className="row small">
        <input type="checkbox" checked={!s.onboardingDismissed} onChange={(e) => store.setSettings({ onboardingDismissed: !e.target.checked })} />
        Show the setup checklist on Home
      </label>
    </Card>
  )
}

export function Settings() {
  return (
    <div className="view">
      <div className="view__head">
        <h2>Planner settings</h2>
      </div>
      <ImportCard />
      <SupabaseCard />
      <ConnectionsCard />
      <InboxesCard />
      <ClaudeCard />
      <OpenAICard />
      <AiModelCard />
      <MeetingsCard />
      <SchedulingCard />
      <TemplatesCard />
    </div>
  )
}
