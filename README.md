# Nexus Dashboard

A tab-based dashboard of live-feed **widgets**. Each tab is a page holding a
**5 × 5 grid of 25 tiles**; add more tabs whenever you need more room. Drop a
widget into any empty tile, remove it with the ✕, and everything persists to
your browser's `localStorage`.

## First widget: Gmail Inbox

Shows **how many new emails** landed in your inbox over a time window (default
**last 24 hours**) and **how many of those are unread**.

- **Out of the box** it runs in **sample-data mode** so you can see the whole
  dashboard working with zero setup (look for the `sample data` badge).
- **To show live numbers**, add a Google OAuth **Client ID** — either set
  `VITE_GOOGLE_CLIENT_ID` (see `.env.example`) or paste it into the widget's
  ⚙ settings. Access is read-only (`gmail.readonly`) and runs entirely in the
  browser — no backend.

### Enabling live Gmail

1. In [Google Cloud Console](https://console.cloud.google.com/), create an
   **OAuth 2.0 Client ID** of type **Web application**.
2. Under **Authorized JavaScript origins**, add the origin you serve this app
   from (e.g. `http://localhost:5173` for local dev).
3. Enable the **Gmail API** for the project, and add the `gmail.readonly`
   scope on the OAuth consent screen.
4. Put the Client ID in `.env` as `VITE_GOOGLE_CLIENT_ID`, or paste it into the
   widget's ⚙ settings at runtime.

## Widgets

- **Gmail Inbox** — new emails in a time window + unread count.
- **Top Priority Emails** — ranked top-N of your inbox by a transparent priority score.
- **AI Prompt** — type a prompt in the tile's settings; the model's answer streams
  live onto the tile. Runs in demo mode until you add an Anthropic API key
  (stored only in your browser; sent directly to Anthropic).
- **Skills** — a catalog tile listing every widget available to add.

The **Top Priority Emails** tile also supports: a **search-criteria** field
(any Gmail query, ANDed with the time window), **clickable rows** that open the
message in Gmail, and a per-email **⤳ Evernote shortcut** that files it (via
Evernote email-in) into a notebook — default **Planning** — as a task
(checkbox + reminder). With **one-click send** on (default), Nexus sends it
**directly through your Gmail** (needs the `gmail.send` scope, approved once);
turn it off to open your mail app instead.

## Tile interactions

- **Move**: drag any filled tile onto another tile to move/swap it.
- **Customize** (⚙ on the tile's bottom bar): set a custom **title**, an **accent**
  color, and the widget's own settings — all in one dialog.
- **Export / import a single tile**: the Customize dialog can copy a tile
  (widget type + settings) as JSON; the "Add a widget" picker has
  *Import a tile from JSON…* to paste it back — anywhere.
- **Export / import the whole dashboard**: the header **Export** / **Import**
  buttons save and restore all tabs and tiles as a JSON file.

## Run it on your iPhone

`ios/` is a native iPhone app with the full dashboard in a phone layout. See
[`ios/README.md`](ios/README.md) for installing it with Xcode and connecting
Gmail. Without a Mac, open the hosted site in Safari and use Share → *Add to
Home Screen*.

On a phone, tiles are a single scrolling column and tabs sit at the bottom. Use
the ↑ ↓ ✕ buttons under a tile to move or remove it, tap the current tab to
rename or remove it, and find Export / Import under ⚙.

## Run it as a desktop app

**Install from the browser (PWA).** Open the site in Chrome/Edge and click the
**Install** icon in the address bar (or ⋮ menu → *Install Nexus*). It then opens
in its **own window** — no browser chrome — with its **own icon** in the
taskbar/dock/launcher, and works offline for the app shell.

**Native app with a system-tray icon (Electron).** For a true tray icon
(show/hide, minimize-to-tray, quit), use the Electron shell in `desktop/`:

```bash
cd desktop
npm install
npm start          # opens the app + a tray icon
npm run dist       # optional: build an installer in desktop/dist/
```

See `desktop/README.md` for details.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
```

## Architecture

Widgets are self-contained and registered in one place, so adding a new one is
a small, isolated change:

```
src/
  lib/          # types, storage, id, Gmail client
  widgets/
    types.ts        # WidgetDefinition / props contract
    registry.ts     # <-- add new widgets here
    GmailInboxWidget.tsx
  components/    # TabBar, DashboardGrid, Tile, WidgetPicker, Modal
  App.tsx        # tab + tile state, persistence
```

### Adding a widget

1. Create `src/widgets/MyWidget.tsx` exporting a `WidgetDefinition` (use the
   `defineWidget` helper). Give it a `type`, `name`, `description`, `icon`,
   `defaultConfig`, a `component`, and optionally a `settings` form.
2. Add it to the array in `src/widgets/registry.ts`.

That's it — it appears in the "Add a widget" picker automatically.
