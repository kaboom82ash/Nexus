# Nexus Desktop (Electron)

Runs the Nexus dashboard as a real desktop app with a **system-tray icon**
(show/hide, reload, quit) and minimize-to-tray.

## Run it

```bash
cd desktop
npm install      # downloads Electron (~100 MB) the first time
npm start
```

A native window opens loading the hosted dashboard, and a Nexus icon appears in
your **system tray / menu bar**. Closing the window hides it to the tray; use
the tray menu (or click the tray icon) to bring it back, or to Quit.

- Point it at a local dev build instead of the hosted site:
  ```bash
  NEXUS_URL=http://localhost:5173/Nexus/ npm start
  ```

## Build an installer

```bash
npm run dist
```

`electron-builder` produces a platform installer/app in `desktop/dist/`
(`.AppImage` on Linux, `.dmg` on macOS, `.exe` on Windows). For polished
Windows/macOS icons you can supply a `.ico` / `.icns` in `build.win.icon` /
`build.mac.icon`; the included `icon.png` works out of the box.

Notes:
- The window loads the live site, so Gmail/OAuth uses the same authorized
  origin (`https://kaboom82ash.github.io`) — the Google sign-in popup is
  allowed to open inside the app; other links open in your default browser.

## Login helper (routine websites)

Routines can keep websites, including ones behind a login (a bank, a supplier
portal). In this desktop app, **Fill with Claude** on a routine can sign in to
those sites and read pages for Claude, to fill that routine's Excel record.

- **Save a login:** in the routine's window, click **Save login** next to a
  website marked "needs login". A small window from this app (not the planner
  page) asks for the username and password. They're kept on this computer
  only, encrypted with the system keychain (macOS Keychain, Windows DPAPI,
  GNOME Keyring or KWallet). On Linux without a keychain, logins aren't saved.
  The planner page and its sync never see the password.
- **Sign-in:** the helper opens the site in its own hidden window, fills in
  the login form (including username-then-password pages), and stays signed
  in between runs. If the site asks for a code or a check, the window appears
  so you can finish; the helper waits up to 5 minutes.
- **Read-only:** it only opens pages on the site you saved and reads their
  text. It refuses other sites, blocks downloads and pop-ups, and has no way to
  click buttons, pay, transfer or submit other forms. Claude chooses which
  pages to open (for example Statements, then Card), up to 15 per run.
- **Forget:** **Forget** next to the site deletes the saved login and signs
  the helper out of that site.

After pulling a new version, restart the app (`npm start`) or rebuild the
installer (`npm run dist`) to get the helper.
