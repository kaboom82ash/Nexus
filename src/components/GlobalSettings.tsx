import { useState } from 'react'
import { Modal } from './Modal'
import {
  getClientId,
  setClientId,
  isConnected,
  connect,
  disconnect,
} from '../lib/gmail'
import { getApiKey, setApiKey } from '../lib/llm'
import { isNative } from '../lib/native'

/** App-wide settings shared by all widgets: Gmail sign-in + AI key. */
export function GlobalSettings({
  onClose,
  backup,
}: {
  onClose: () => void
  /** Phone layout: export / import live here instead of in the header. */
  backup?: { onExport: () => void; onImport: () => void }
}) {
  const [clientId, setClientIdInput] = useState(getClientId())
  const [apiKey, setApiKeyInput] = useState(getApiKey())
  const [connected, setConnected] = useState(isConnected())
  const [error, setError] = useState<string | null>(null)

  const onConnect = async () => {
    setError(null)
    try {
      await connect()
      setConnected(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connect failed')
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="settings">
        <div className="settings__titlebar">
          <h3 className="settings__title">⚙ Global settings</h3>
        </div>

        <h4 className="settings__section">Gmail</h4>
        <label className="field">
          <span>Google OAuth Client ID{isNative && ' (type: iOS)'}</span>
          <input
            type="text"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="xxxx.apps.googleusercontent.com (blank = sample data)"
            value={clientId}
            onChange={(e) => {
              setClientIdInput(e.target.value)
              setClientId(e.target.value)
              setConnected(isConnected())
            }}
          />
        </label>
        <p className="settings__hint">
          Shared by every Gmail widget — set it once here, then sign in once.{' '}
          {connected ? (
            <>
              <span className="ok-text">Connected ✓</span>{' '}
              <button
                className="btn btn--sm"
                onClick={() => {
                  disconnect()
                  setConnected(false)
                }}
              >
                Disconnect
              </button>
            </>
          ) : clientId.trim() ? (
            <button className="btn btn--sm btn--primary" onClick={onConnect}>
              Connect Gmail
            </button>
          ) : (
            <>Leave blank to run with sample data.</>
          )}
          {error && <span className="widget__error"> {error}</span>}
        </p>
        <p className="settings__hint">
          {isNative ? (
            <>
              Create an OAuth Client ID of type <strong>iOS</strong> in Google Cloud
              with bundle ID <code>io.github.kaboom82ash.nexus</code> (or the one you
              signed the app with). The website’s client ID won’t work here.
            </>
          ) : (
            <>
              Create a Web OAuth Client ID in Google Cloud with the{' '}
              <code>gmail.readonly</code> scope and this site's origin in “Authorized
              JavaScript origins”.
            </>
          )}
        </p>

        <div className="settings__divider" />

        <h4 className="settings__section">AI Prompt</h4>
        <label className="field">
          <span>Anthropic API key</span>
          <input
            type="password"
            placeholder="sk-ant-… (blank = demo mode)"
            value={apiKey}
            onChange={(e) => {
              setApiKeyInput(e.target.value)
              setApiKey(e.target.value)
            }}
          />
        </label>
        <p className="settings__hint">
          Shared by every AI Prompt widget. Stored only in{' '}
          {isNative ? 'this iPhone’s Keychain' : 'this browser'} and sent directly to
          Anthropic.
        </p>

        {backup && (
          <>
            <div className="settings__divider" />
            <h4 className="settings__section">Dashboard file</h4>
            <p className="settings__hint">
              Move your tabs and widgets between devices. Importing replaces
              everything here.
            </p>
            <div className="settings__row">
              <button className="btn" onClick={backup.onExport}>
                Export
              </button>
              <button className="btn" onClick={backup.onImport}>
                Import
              </button>
            </div>
          </>
        )}

        <div className="settings__actions">
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}
