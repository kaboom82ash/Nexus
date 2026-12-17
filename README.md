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

## Planner (tasks, routines and project dashboards)

Switch the header from **▦ Dashboards** to **✓ Planner**. Everything works on
this device straight away; the setup steps below are optional.

- **Projects → workstreams → tasks.** Each project has a dashboard: a board of
  workstreams, focus list, work sessions, files, emails, contacts, calendar,
  key info and activity tiles (rearrange or hide them with *Arrange tiles*).
- **Quick add** (`n` or Ctrl/Cmd+K, or the big + on phones). One line can carry
  everything: `Send deck @Acme /Sales ~1.5h !high ^fri +Jordan *week #weekly`
  (project, workstream, estimate, priority, due, contact, this week, repeat).
  Paste several lines to add several tasks. *From email* turns a Gmail thread
  into a task with the thread and sender attached.
- **Per task:** linked emails, people, files (project folder, Google Drive,
  OneDrive or a web link), related calendar events, checklist, notes and
  history. *Draft email* opens Gmail compose; nothing is ever sent for you.
- **Calendar.** Day / week / month. *Plan my week* fills each project's routine
  work sessions with its tasks by estimated hours (then general work hours for
  this-week and due tasks), skipping your Google Calendar events, and lists what
  will not fit. Drag tasks onto the calendar, drag blocks to move them, drag the
  bottom edge to resize. Export the week as `.ics`.
- **Routines.** Daily / weekly / monthly planning and core checklists with
  streaks, plus recurring work sessions per project with a weekly budget.
  *Add sessions to Google Calendar* (asks first) creates them as recurring
  events.
- **Today, This week, Master list, Contacts** views; keyboard: `j`/`k` move,
  `x` done, `e` open, `s` schedule, `w` this week, `/` search. Undo after any
  change.
- **Dashboard widgets:** Today's Tasks, This Week Hours, Next Work Session and
  Call Back can be added to any dashboard tile.

### Import your Evernote list

In Evernote: *File → Export Note → HTML*. Then Planner → Settings → *Import
Evernote HTML…*. Each heading row becomes a project, each list a workstream and
each checkbox a task (ticked ones come in as done, `M-D-YY:` prefixes become due
dates). You see a preview first and can untick projects; nothing is deleted.
Imported tasks start with a 30-minute estimate so they can be scheduled.

### Save to Supabase (sync between devices)

1. Create a free project at supabase.com and run
   `supabase/migrations/0001_planner.sql` in its SQL Editor. Every table has
   row-level security, so each signed-in user sees only their own rows.
2. Put the **Project URL** and the **anon / publishable key** in Planner →
   Settings (or `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`). Never use the
   service-role key in this app; it is refused.
3. In Supabase → Authentication → URL Configuration add the site's address as a
   redirect URL. Sign in with an email link, or enable the Google provider.

Changes are saved on the device first and synced when online, so the planner
keeps working offline. Google and Microsoft sign-ins stay in the browser and
are never stored in Supabase; for files, only names and links are stored, never
their contents.

### Project files folder

On a project dashboard, *Files → Connect* a folder:

- **Folder on this computer.** In the desktop app (`desktop/`) the folder opens
  in Explorer / Finder and files open in their own apps. In Chrome or Edge the
  browser asks for read access and can show and preview files.
- **OneDrive.** Set the Microsoft app (client) ID (Planner → Settings or
  `VITE_MICROSOFT_CLIENT_ID`) and sign in; read-only (`Files.Read`).
- **Google Drive.** Uses the Google Client ID from ⚙ Global settings with
  `drive.readonly`.

Drag a file onto a task to link it.

### Google scopes used

`gmail.readonly` (email search and threads), `calendar.readonly` (events), and
only when you choose to add sessions to your calendar, `calendar.events`;
`drive.readonly` for Drive files. Each is requested the first time it is
needed. Enable the Gmail, Calendar and Drive APIs in the same Google Cloud
project as the Client ID.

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
