import './neon-icons.css'
import './index.css'
import './planner/planner.css'
import './glass.css'
import { watchCloseButtons } from './lib/closeButtons'
import { watchIconButtons } from './lib/iconButtons'
import { followThemeInStatusBar, isNative, routeGoogleFetch, shareDownloads } from './lib/native'

async function start() {
  if (isNative) {
    document.documentElement.classList.add('is-native')
    // The rest of the app reads saved state while it loads, so storage first.
    await (await import('./lib/nativeStorage')).setUpNativeStorage()
    routeGoogleFetch()
    shareDownloads()
    followThemeInStatusBar()
  }
  await import('./boot')
  watchCloseButtons()
  watchIconButtons()
}

start().catch((e) => {
  // Don't carry on with empty storage: it could overwrite what is saved.
  console.error(e)
  const box = document.createElement('div')
  box.className = 'boot-error'
  const text = document.createElement('p')
  text.textContent = 'Nexus couldn’t load. Your saved data has not been changed.'
  const again = document.createElement('button')
  again.className = 'btn'
  again.textContent = 'Try again'
  again.onclick = () => location.reload()
  box.append(text, again)
  document.getElementById('root')?.replaceChildren(box)
})
