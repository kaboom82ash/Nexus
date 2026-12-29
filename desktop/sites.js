// Login helper: signs in to websites saved on a routine and reads pages there,
// so the planner can fill the routine's record.
//
// Safety rules:
// - Passwords are typed into this app's own small window (login-form.html), never
//   into the planner page, and are kept encrypted with the operating system's
//   keychain (Electron safeStorage). The planner page can ask whether a login is
//   saved, ask to save or forget one, and ask to read a page. It never receives
//   a password.
// - Site windows use their own cookie store ("persist:nexus-sites"), so you stay
//   signed in between runs, separate from the planner's window.
// - The helper only opens pages (GET) on the site you saved, fills in the login
//   form, and reads text. It blocks downloads and pop-ups to other sites, and it
//   has no way to click buttons, pay, transfer or submit any other form.
// - When a site asks for a code (2FA) or a puzzle, the window is shown and you
//   finish signing in yourself; the helper waits.
const { BrowserWindow, ipcMain, safeStorage, session, app } = require('electron')
const path = require('path')
const fs = require('fs')

const PARTITION = 'persist:nexus-sites'
const credFile = () => path.join(app.getPath('userData'), 'site-logins.json')
/** A real keychain: on Linux, refuse the 'basic_text' fallback (a fixed built-in key). */
function secureStorage() {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
    const b = safeStorage.getSelectedStorageBackend()
    if (b === 'basic_text' || b === 'unknown') return false
  }
  return true
}
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu'])

/** "secure.mybank.co.uk" → "mybank.co.uk" (close enough to group a site's hosts). */
function baseDomain(host) {
  const parts = String(host).toLowerCase().split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const n = SECOND_LEVEL.has(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2
  return parts.slice(-n).join('.')
}
function hostOf(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return null
    return u.hostname
  } catch {
    return null
  }
}
const sameSite = (url, site) => {
  const h = hostOf(url)
  return !!h && baseDomain(h) === site
}

function loadCreds() {
  try {
    return JSON.parse(fs.readFileSync(credFile(), 'utf8'))
  } catch {
    return {}
  }
}
function saveCreds(all) {
  fs.mkdirSync(path.dirname(credFile()), { recursive: true })
  fs.writeFileSync(credFile(), JSON.stringify(all, null, 2), { mode: 0o600 })
}
function getCred(site) {
  const c = loadCreds()[site]
  if (!c) return null
  try {
    return { username: safeStorage.decryptString(Buffer.from(c.u, 'base64')), password: safeStorage.decryptString(Buffer.from(c.p, 'base64')) }
  } catch {
    return null
  }
}

// ---- The login form (this app's own window) -------------------------------------
function askForLogin(parent, site) {
  return new Promise((resolve) => {
    const w = new BrowserWindow({
      width: 420,
      height: 380,
      parent: parent || undefined,
      modal: !!parent,
      resizable: false,
      minimizable: false,
      title: `Save login for ${site}`,
      backgroundColor: '#0b0d12',
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'login-preload.js') },
    })
    let done = false
    const finish = (v) => {
      if (done) return
      done = true
      ipcMain.removeListener('nexus:login-form', onForm)
      if (!w.isDestroyed()) w.close()
      resolve(v)
    }
    const onForm = (e, payload) => {
      if (e.sender !== w.webContents) return
      finish(payload && typeof payload.username === 'string' && typeof payload.password === 'string' && payload.password ? payload : null)
    }
    ipcMain.on('nexus:login-form', onForm)
    w.on('closed', () => finish(null))
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.loadFile(path.join(__dirname, 'login-form.html'), { query: { site } })
  })
}

// ---- Reading pages in a signed-in window ----------------------------------------
let siteWin = null
let busy = Promise.resolve()

function getSiteWindow() {
  if (siteWin && !siteWin.isDestroyed()) return siteWin
  siteWin = new BrowserWindow({
    width: 1100,
    height: 800,
    show: false,
    title: 'Nexus login helper',
    autoHideMenuBar: true,
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  // Pop-ups on the same site open in this window; anything else is refused.
  siteWin.webContents.setWindowOpenHandler(({ url }) => {
    const site = siteWin.__site
    if (site && sameSite(url, site)) siteWin.loadURL(url)
    return { action: 'deny' }
  })
  siteWin.on('close', (e) => {
    // Closing it while waiting for a sign-in cancels that sign-in.
    if (siteWin.__waiting) siteWin.__cancel = true
    e.preventDefault()
    siteWin.hide()
  })
  return siteWin
}

// Downloads are never allowed in site windows.
function guardSession() {
  const ses = session.fromPartition(PARTITION)
  if (ses.__guarded) return
  ses.__guarded = true
  ses.on('will-download', (e) => e.preventDefault())
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function load(w, url) {
  try {
    await w.loadURL(url)
  } catch (e) {
    // Redirects abort the first load; the page still arrives.
    if (!String(e && e.message).includes('ERR_ABORTED')) throw e
  }
  await wait(1500)
}

/** 'password' (a password box is showing), 'username' (a sign-in page asking for the username first) or 'none'. */
const loginState = (w) =>
  w.webContents
    .executeJavaScript(
      `(() => {
        const vis = (el) => el.offsetParent !== null && !el.disabled
        if (Array.from(document.querySelectorAll('input[type=password]')).some(vis)) return 'password'
        const looksLogin = /sign ?in|log ?in|log ?on|welcome back/i.test(document.title + ' ' + location.href + ' ' + Array.from(document.querySelectorAll('h1,h2,button,input[type=submit]')).map((b) => b.innerText || b.value || '').join(' '))
        const user = Array.from(document.querySelectorAll('input')).some((i) => vis(i) && (i.autocomplete === 'username' || i.type === 'email' || /user|email|login/i.test(i.name + ' ' + i.id)))
        return looksLogin && user ? 'username' : 'none'
      })()`,
      true,
    )
    .catch(() => 'none')
const hasPasswordField = async (w) => (await loginState(w)) !== 'none'

// Fill a visible login form: a username/email field (if on the page) and the password.
async function fillLogin(w, cred) {
  const js = `(() => {
    const vis = (el) => el && el.offsetParent !== null && !el.disabled
    const set = (el, v) => {
      const proto = Object.getPrototypeOf(el)
      const desc = Object.getOwnPropertyDescriptor(proto, 'value')
      desc && desc.set ? desc.set.call(el, v) : (el.value = v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const pass = Array.from(document.querySelectorAll('input[type=password]')).find(vis)
    const users = Array.from(document.querySelectorAll('input[type=email], input[type=text], input[type=tel], input:not([type])')).filter(vis)
    const form = (pass && pass.form) || (users[0] && users[0].form)
    const user = users.find((u) => !form || u.form === form)
    if (user) set(user, ${JSON.stringify(cred.username)})
    if (pass) set(pass, ${JSON.stringify(cred.password)})
    if (!pass && !user) return 'none'
    const btn = form && (form.querySelector('button[type=submit], input[type=submit]') || form.querySelector('button'))
    if (btn) btn.click()
    else if (form) form.requestSubmit ? form.requestSubmit() : form.submit()
    return pass ? 'password' : 'username'
  })()`
  return w.webContents.executeJavaScript(js, true).catch(() => 'none')
}

/** Make sure we're signed in on the current page; show the window if the user has to help. */
async function ensureSignedIn(w, site, notify) {
  const cred = getCred(site)
  for (let step = 0; step < 3 && cred && (await hasPasswordField(w)); step++) {
    if (!sameSite(w.webContents.getURL(), site)) break // never type a password on another site
    await fillLogin(w, cred)
    await wait(4000)
  }
  if (!(await hasPasswordField(w))) return
  // Still a login form: a code, a puzzle, or no saved login. Let the user finish.
  notify && notify('Finish signing in in the helper window')
  w.__waiting = true
  w.__cancel = false
  w.show()
  w.focus()
  const until = Date.now() + 5 * 60 * 1000
  while (Date.now() < until && !w.__cancel) {
    await wait(1500)
    if (!(await hasPasswordField(w))) break
  }
  w.__waiting = false
  if (w.__cancel) throw new Error('Sign-in was cancelled.')
  if (await hasPasswordField(w)) throw new Error(`Couldn't sign in to ${site} in time.`)
  w.hide()
}

async function readPage(url, siteUrl) {
  const startHost = hostOf(siteUrl)
  if (!startHost) throw new Error('Only https websites can be used.')
  const site = baseDomain(startHost)
  if (!sameSite(url, site)) throw new Error(`Only pages on ${site} can be read for this website.`)
  guardSession()
  const w = getSiteWindow()
  w.__site = site
  await load(w, url)
  await ensureSignedIn(w, site)
  // After signing in, some sites land on a dashboard: go back to the page asked for.
  if (w.webContents.getURL().split('#')[0] !== url.split('#')[0] && sameSite(url, site)) {
    await load(w, url)
    await ensureSignedIn(w, site)
  }
  if (!sameSite(w.webContents.getURL(), site)) throw new Error(`The page moved off ${site}; not reading it.`)
  const data = await w.webContents.executeJavaScript(
    `(() => {
      const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 60000)
      const links = Array.from(document.querySelectorAll('a[href]'))
        .map((a) => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 80), href: a.href }))
        .filter((l) => l.text && /^https?:/.test(l.href))
        .slice(0, 200)
      return { title: document.title, url: location.href, text, links }
    })()`,
    true,
  )
  data.links = data.links.filter((l) => sameSite(l.href, site)).slice(0, 120)
  return data
}

function register(getMainWindow) {
  const fromMain = (e) => {
    const m = getMainWindow()
    if (!m || e.sender !== m.webContents) throw new Error('Not allowed.')
  }
  ipcMain.handle('nexus:site-login-status', (e, siteUrl) => {
    fromMain(e)
    const h = hostOf(siteUrl)
    if (!h) return { saved: false, canSave: false }
    return { saved: !!loadCreds()[baseDomain(h)], canSave: secureStorage(), site: baseDomain(h) }
  })
  ipcMain.handle('nexus:site-login-save', async (e, siteUrl) => {
    fromMain(e)
    const h = hostOf(siteUrl)
    if (!h) throw new Error('Only https websites can be used.')
    if (!secureStorage()) throw new Error("This computer's keychain isn't available, so the login can't be saved securely.")
    const site = baseDomain(h)
    const got = await askForLogin(getMainWindow(), site)
    if (!got) return false
    const all = loadCreds()
    all[site] = {
      u: safeStorage.encryptString(got.username).toString('base64'),
      p: safeStorage.encryptString(got.password).toString('base64'),
      savedAt: new Date().toISOString(),
    }
    saveCreds(all)
    return true
  })
  ipcMain.handle('nexus:site-login-forget', async (e, siteUrl) => {
    fromMain(e)
    const h = hostOf(siteUrl)
    if (!h) return false
    const site = baseDomain(h)
    const all = loadCreds()
    delete all[site]
    saveCreds(all)
    // Also sign out: clear that site's cookies in the helper.
    const ses = session.fromPartition(PARTITION)
    const cookies = await ses.cookies.get({})
    for (const c of cookies) {
      const d = String(c.domain || '').replace(/^\./, '')
      if (baseDomain(d) === site) await ses.cookies.remove(`https://${d}${c.path || '/'}`, c.name).catch(() => {})
    }
    return true
  })
  ipcMain.handle('nexus:site-read', (e, url, siteUrl) => {
    fromMain(e)
    // One page at a time, in one helper window.
    const run = busy.then(() => readPage(String(url), String(siteUrl)))
    busy = run.catch(() => {})
    return run
  })
}

module.exports = { register, baseDomain }
