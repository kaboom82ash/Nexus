import { useEffect, useState } from 'react'
import { loginHelper } from '../files'
import { errorText, useNav } from '../ui'
import { store, newId, usePlanner } from '../store'
import type { Bookmark, RoutineItem } from '../types'

/** Save or forget a site's login in the desktop login helper. The password never reaches this page. */
function LoginButton({ b }: { b: Bookmark }) {
  const nav = useNav()
  const helper = loginHelper()
  const [st, setSt] = useState<{ saved: boolean; canSave: boolean } | null>(null)
  const refresh = () => helper?.siteLoginStatus(b.url).then(setSt, () => setSt(null))
  useEffect(() => {
    refresh()
  }, [b.url]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!helper) return <span className="small dim" title="The login helper is part of the Nexus desktop app">sign-in: desktop app</span>
  if (!st) return null
  return st.saved ? (
    <span className="row small rsites__login">
      🔑 login saved
      <button
        className="btn btn--sm btn--ghost"
        onClick={() => {
          if (!confirm(`Forget the saved login for ${b.title} and sign the helper out of it?`)) return
          helper.siteLoginForget(b.url).then(refresh, (e) => nav.toast(errorText(e)))
        }}
      >
        Forget
      </button>
    </span>
  ) : (
    <button
      className="btn btn--sm"
      disabled={!st.canSave}
      title={st.canSave ? 'Type the login in the desktop app’s own window; it is kept encrypted on this computer' : 'This computer’s keychain isn’t available'}
      onClick={() => helper.siteLoginSave(b.url).then((ok) => (ok && nav.toast('Login saved on this computer'), refresh()), (e) => nav.toast(errorText(e)))}
    >
      🔑 Save login
    </button>
  )
}

/** Websites saved on a routine: used to fill its record. */
export function RoutineSites({ item }: { item: RoutineItem }) {
  const p = usePlanner()
  const sites = p.list('bookmarks').filter((b) => b.routineId === item.id)
  const [url, setUrl] = useState('')
  const [login, setLogin] = useState(false)
  if (!item.projectId) return <div className="occ__field occ__field--wide"><span>Websites</span><span className="small dim">Put the routine in a project to save websites on it.</span></div>
  const add = () => {
    let u = url.trim()
    if (!u) return
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`
    let title = u
    try {
      title = new URL(u).hostname.replace(/^www\./, '')
    } catch {
      return
    }
    store.put('bookmarks', { id: newId(), updatedAt: new Date().toISOString(), projectId: item.projectId!, workstreamId: item.workstreamId ?? null, routineId: item.id, title, url: u, notes: '', needsLogin: login, sortOrder: sites.length }, 'Saved a website on the routine')
    setUrl('')
    setLogin(false)
  }
  return (
    <div className="occ__field occ__field--wide rsites">
      <span>Websites</span>
      {sites.map((b) => (
        <div key={b.id} className="row rsites__row">
          <a href={b.url} target="_blank" rel="noreferrer" className="grow rsites__link" title={b.url}>
            🌐 {b.title}
          </a>
          <input className="rsites__notes" placeholder="What to get here (optional)" defaultValue={b.notes} key={b.updatedAt} onBlur={(e) => e.target.value !== b.notes && store.patch('bookmarks', b.id, { notes: e.target.value }, 'Noted what to get')} />
          <label className="small row" title="Claude can't read pages behind a login; you or a browser agent open it instead">
            <input type="checkbox" checked={!!b.needsLogin} onChange={(e) => store.patch('bookmarks', b.id, { needsLogin: e.target.checked }, 'Changed login setting')} /> 🔒 login
          </label>
          {b.needsLogin && <LoginButton b={b} />}
          <button className="icon-btn" title="Remove" onClick={() => store.remove('bookmarks', b.id, 'Removed the website')}>
            ✕
          </button>
        </div>
      ))}
      <div className="row rsites__row">
        <input className="grow" placeholder="https://… (bank, supplier portal, report page)" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Website address" />
        <label className="small row">
          <input type="checkbox" checked={login} onChange={(e) => setLogin(e.target.checked)} /> 🔒 needs login
        </label>
        <button className="btn btn--sm" onClick={add} disabled={!url.trim()}>
          + Add
        </button>
      </div>
      <label className="occ__field occ__field--wide">
        <span className="small">What Claude should put in the record</span>
        <textarea
          rows={2}
          placeholder="e.g. Checking and savings balances on the last day of the month, card statement total and due date"
          defaultValue={item.fillPrompt ?? ''}
          key={`fp${item.id}`}
          onBlur={(e) => e.target.value.trim() !== (item.fillPrompt ?? '') && store.patch('routineItems', item.id, { fillPrompt: e.target.value.trim() || null }, 'Saved fill instructions')}
        />
      </label>
    </div>
  )
}
