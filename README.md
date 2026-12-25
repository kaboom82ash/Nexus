# Nexus Dashboard

Nexus opens on the **Daily Digest** — a chief-of-staff console —
with tab-based dashboards of live-feed **widgets** beside it.

## Homepage: the Daily Digest

The pinned first tab is the [Daily Digest](weekly-briefing/README.md): one
self-contained page fusing a Gmail sweep and a Google Calendar sweep into a
punch list, an inbox, a 14-day calendar, draft replies, and a reference vault.
Checking any item queues it to the punch list, which persists in your browser
across weekly rebuilds; ✓ closes an item as done and ✕ closes it as not needed,
and both stay reopenable from the punch list.

The app shell hoists two controls out of the iframe and stacks them under the
header: a **category filter** (All, Critical, Personal, Kids, Health, Finances,
Home, Lifestyle — multi-select, remembered) and the digest's own **tab row**.
Both read the briefing's `window.__nexusDigest` API rather than duplicating its
state, so a rebuilt page that renames or adds a tab needs no change in the
shell. The filter reaches the punch list (including the page's own grouped rows
below the board), the calendar, the mail and the dated home tab.

A third-party stylesheet must not be able to stop any of that loading. The
briefing pulls its fonts from `fonts.googleapis.com` in `<head>` and its script
is `defer`red after it — and a render-blocking stylesheet blocks deferred
scripts too, so on a network where that request hangs rather than fails the
document sits in `readyState: "loading"` for ever: no data, no tabs, no error,
and the deferred script that would have reported it never runs either.
`WeeklyBriefing` watches for that and takes cross-origin stylesheets out of the
critical path, restoring them if they do arrive.

The first tab is **today's date**, and it is where you land: the whole day on
one page. What arrived since your last login leads it, split by category with
the urgent ones counted out separately — "twelve new" is a number you cannot
plan around, "four Kids, two Finance, one of them urgent" is. Then today's
routines, then Deadlines, Suggested planning and Load balancing compiled in
from the Calendar tab rather than left there, then the inbox counts and the
mail. **🖨️ Print / save as PDF** composes a light copy of it and opens the
print dialog, where every browser offers "Save as PDF".

The dashboard strip above it is compact and every tile is a button: a figure
you cannot follow is one you have to hold in your head, so each one goes to
what it counts, and the glance cells are the same tiles rather than loose text
beside them.

Two more tabs: **🔁 Routines**, and **💰 Financial**, which gathers everything
with money and a date on it from the calendar, the punch list and the mail into
one list. Money deadlines are the ones that cost you for being late and they
arrive scattered; each is visible somewhere already and nowhere together. Mail
contributes only when its text actually names a date — a date written as a
count ("renews in 6 days") included — since "your statement is ready" is not a
deadline and treating every finance email as one would bury the real ones.

Routines show **today** by default, with a box big enough to hit; earlier days
are kept and folded away, because what already happened is a record rather
than a task.

Mail has no tab of its own. It is rendered into **Inbox & tasks by category**,
one message per line under a heading per category: two tabs listing the same
messages meant two sets of checkboxes writing to one punch-list entry, and the
question each answered was the same question. Each line leads with when it
arrived, then the sender, the subject, and Gmail's own preview of the text —
enough to decide without opening it. Severity is the line's left edge rather
than a fill; a page of saturated blocks is unreadable at a glance, which is the
point of a list.

✍️ beside a message picks it, and **Draft replies** writes for everything
picked, one after another. Replying happens in runs — you go through the
morning's mail and answer five — so picking those five and asking once beats
pressing ✍️ five times and waiting each time. The punch list offers a **printable version** —
printing the app itself gives you a dark screenshot with a sticky masthead
across the middle, so it composes a plain light document instead: open items,
hardest first, with a box to tick.

"Last login" is a *session*, not a page load. It used to be stamped forward on
every boot, so reloading the page redefined your last visit as a moment ago and
emptied the section that answers "what did I miss". The mark now only moves
after a real absence.

It is served verbatim from `public/weekly-briefing.html` and mounted in an
iframe by `src/components/WeeklyBriefing.tsx`, so its own styles and script stay
isolated from the app shell — and refreshing the week's content is a file swap,
not a code change. The homepage cannot be renamed or removed.

Two files in `public/briefing/` adapt the page to the app without touching its
content, so a weekly rebuild does not disturb either:

- **`theme.css`** restates the briefing's palette tokens as Nexus's, so it
  wears the app's dark theme. The page tokenizes every color, so this is
  variables only — no rule here targets its markup.
- **`bridge.js`** gives it **live Gmail and Calendar data**, and most of the
  behaviour above. A *Live data* strip under the masthead reports sync state and
  pulls on demand; Google is connected from the app's header, which is the only
  place that control exists. Live items are rendered in the page's own markup
  vocabulary, so they get the same checkbox as swept items and **queue to the
  punch list identically**.

  **Routines** — the recurring blocks you keep for yourself — get their own
  calendar section with a tick box and a note per occurrence. They are the one
  thing on a calendar you can fail quietly: a meeting that did not happen
  leaves a trace, because someone was waiting; the gym at seven simply passes.
  The record has to outlive the data, since events are fetched from now
  forward and this morning's occurrence is gone from the API by tomorrow — so
  each one is written down the first time it is seen and the section renders
  from that store. Routines are kept out of Key dates and Deadlines, which are
  for holidays, birthdays, invitations and things with a clock on them.

  An **all-day event counts as zero hours**, not twenty-four. It is a date
  marker — a holiday, a birthday, a trip — and counting it as a full day made
  every per-category total meaningless: one holiday outweighed a fortnight of
  real meetings. They are shown in Key dates, where they belong.

  It also derives what the calendar implies but does not contain. **Suggested
  planning** proposes a travel block on each side of every event that carries a
  real address, using a drive time measured in the sweep's logistics rows where
  one exists and a flat estimate where none does; each block opens Google's own
  event composer prefilled, so nothing is ever written to your calendar. The
  **Inbox** section counts arrivals and unread over 24 hours and 7 days — those
  totals come from Gmail's own count for the window, not from the ranked sample
  the page holds, which would report the size of the sample — and breaks the
  sample down by category beside them. 📖 on a message clears its UNREAD label
  in the real mailbox; that is the one write in the whole app, so it asks for
  `gmail.modify` on the click that needs it rather than at connect time.

### When sign-in fails

Google refuses in several very different ways — an origin missing from the
OAuth client, an app awaiting verification, a blocked popup, a declined
checkbox, an API switched off in Cloud — and they need opposite responses. The
UI used to catch them all into one silent "Connect" state, which made every one
of them look the same: a button that shows you Google and changes nothing.
That is indistinguishable from a loop, and it hides the one fact that would end
it. Google's own words are now kept per scope (`lastAuthError`), translated
into what to do about them (`explainAuthError`), and shown beside the chips.

**Actions ▸ 🩺 Sign-in diagnostics** dumps the origin, the client id, whether
Google's script loaded, which scopes are held and for how long, how many
consent screens have opened in the last minute, and the last error for each —
enough to diagnose from outside the browser, with no tokens or message content
in it.

A circuit breaker caps interactive prompts at three per scope per minute, so
nothing can reopen the consent screen without end.

**Silent refreshes are the other half**, and were the loop that outlasted three
fixes aimed at the interactive path. A silent refresh renews a token with no
UI; it fails when the grant behind it is gone, and repeating it cannot change
that. Nothing recorded those failures or slowed them down, so a grant that had
lapsed was retried by the keep-alive every 45 seconds, on every window focus
and on every visibility change, for as long as the tab stayed open — Google
appearing over and over, while the diagnostics stayed empty because only the
interactive path was logged. Now a refused scope is recorded
(`silentRefreshFailures`), left alone for ten minutes, no longer counts as
connected, and the keep-alive skips a token too far past expiry to renew
(`RENEWABLE_MS`). Reproduced from a real report — four scopes expired between
four and eight days — where sixteen focus events produced sixteen more Google
calls; after the fix, none.

**Staying signed in.** Google's browser sign-in hands out tokens that last an
hour and no refresh token, so the app renews them itself. Every scope you have
granted (Gmail, Calendar, Drive) is renewed together in one silent background
request about ten minutes before the first one runs out, checked every 45
seconds and whenever the tab regains focus or the network returns. A view that
finds a lapsed token joins that same request rather than starting its own, so
opening the calendar after a break no longer sets off a separate Google window
per scope.

**Stay signed in through the server (optional).** Planner → Settings → Google &
Microsoft → “🔐 Keep me signed in” signs in to Google once with the
authorization-code flow. The one-time code goes to the `google-token` Supabase
Edge Function (`supabase/functions/google-token`), which swaps it for a
refresh token and keeps it encrypted (AES-GCM) in `google_grants`, a table the
browser cannot read (row level security on, no policies, no grants). From then
on Gmail, Calendar and Drive tokens come from that function, so no Google
window appears, on any device signed in to planner sync. “Stop” revokes the
key at Google and deletes it. Setup, once:

1. Supabase → Edge Functions → Secrets: add `GOOGLE_CLIENT_SECRET`, the client
   secret of the same OAuth client whose Client ID is in Nexus settings. Paste
   it there directly, never into chat or the app.
2. Google Cloud → OAuth consent screen: set the app to “In production”. Apps in
   “Testing” get refresh tokens that Google expires after 7 days.
3. Sign in to planner sync, then press “Keep me signed in”.

Google reports the access it actually GRANTED, which is not always the scope
string that was asked for: where a broader grant already covers the request,
the response names the broader scope — `gmail.modify` answers a
`gmail.readonly` request, a full `calendar` grant answers `calendar.readonly`.
`SCOPE_COVERS` in `src/lib/gmail.ts` encodes that, because comparing the two as
strings makes a successful sign-in read as a refusal and loops the consent
screen with nothing on screen to explain it. A service chip is also never
disabled and never shows a tick while its API is failing: a grant can lapse or
be revoked while the cache still holds it, and a disabled tick beside a service
returning nothing leaves no way to put it right.

Live data uses the dashboard's existing Google client: one consent covers
`gmail.readonly` and `calendar.readonly` together (`gmail.modify` is asked for
separately, and only when you first mark something read), and the session is shared
with every widget — connect in the briefing and the Gmail tiles are connected
too. Without a Client ID configured everything runs on sample data, and opened
as a standalone file the page says so and behaves exactly as it always did.

The deployed build gets its Client ID from **`.env.production`**, committed to
the repo. A browser OAuth client id is not a secret — Google publishes it in
page source by design, and the control that matters is the client's *Authorized
JavaScript origins* allowlist. Note that `.github/workflows/deploy.yml`
deliberately does **not** pass `VITE_GOOGLE_CLIENT_ID` from a CI secret: an
unset secret renders as an empty string, an existing env var outranks the
`.env` file in Vite, and the deployed site would silently fall back to sample
data.

## Signing in (Google)

Nexus opens on **Sign in to Nexus** (`src/components/AuthGate.tsx`). *Continue
with Google* signs in through Supabase Auth; an emailed sign-in link works too.
The session renews itself, so you stay signed in, and the same sign-in syncs
everything to your account:

- **Planner data** (projects, workstreams, tasks, routines…) row by row, as
  before.
- **This device's setup** (`src/lib/prefsSync.ts`, table `user_prefs`):
  dashboards and their tiles, planner settings, calendar choices and tile
  layouts. A setting changed here uploads; one changed on another device comes
  down when Nexus opens (or a bar offers to reload). A browser that has never
  synced takes your account's copy, so a new device never overwrites your setup
  with empty defaults. API keys, Google tokens, passcodes and the Supabase
  connection are never sent.

**Offline.** The public build ships `sw.js` (generated in `vite.config.ts`),
which keeps the whole app on the device after the first visit, including in the
installed app and the Electron shell. Pages come from the network first, so it
never pins an old version; the stored copy is used only when there is no
connection. A device that has signed in before opens offline from what it holds
and syncs when it is back online.

*Actions → Sign out* signs out on this device (its data stays). *Use on this
device only, without an account* on the sign-in screen keeps the old passcode
lock below, with nothing synced; *Actions → Sign in to sync across devices*
leaves that mode.

Setup, once, for Google sign-in (Supabase project NEXUS):

1. Supabase → Authentication → Sign In / Providers → **Google**: turn it on and
   enter the same Client ID as Nexus and its client secret.
2. Supabase → Authentication → URL Configuration: Site URL
   `https://kaboom82ash.github.io/Nexus/`, and add it under Redirect URLs.
3. Google Cloud → the same OAuth client → Authorized redirect URIs: add
   `https://oocqydpdefosizykvjxb.supabase.co/auth/v1/callback`.

Signing in with Google using the same email as an existing email-link account
lands on that same account, so nothing is lost.

## Passcode gate (this device only)

Used only after choosing *Use on this device only* on the sign-in screen, or
when no Supabase project is configured. The passcode lock lives in
`src/components/PasscodeGate.tsx`. Set
`VITE_APP_PASSCODE_HASH` to gate every visitor with one passcode; leave it unset
and each browser sets its own on first use, which locks the app on that device.

**This is a deterrent, not access control.** Nexus is a static site: every file
it serves — `weekly-briefing.html` and its contents included — can be fetched
directly by URL, and the gate is client-side code the visitor's own browser
runs. It stops someone opening the app on your unlocked laptop, and a casual
visitor who lands on the URL. It does not stop anyone willing to open devtools
or request the HTML directly, and it cannot: there is no server here to withhold
anything. Real protection means a private repository, or a host that
authenticates before serving bytes.

## Tile dashboards

Every other tab is a page holding a **5 × 5 grid of 25 tiles**; add more tabs
whenever you need more room. Drop a widget into any empty tile, remove it with
the ✕, and everything persists to your browser's `localStorage`.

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
3. Enable the **Gmail API** and the **Google Calendar API** for the project,
   and add the `gmail.readonly` and `calendar.readonly` scopes on the OAuth
   consent screen. (Calendar powers the homepage's live calendar; leave it off
   and the rest still works.)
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

- **Side panes you can size and fold.** Drag the edge of the left menu, the
  workstream panel or the task pane to make it wider or narrower (arrow keys
  nudge a focused edge; double-click puts the default back). « folds a pane to
  a slim rail: the menu keeps its icons and project dots, the workstream panel
  keeps a coloured dot per workstream, and the task pane keeps the task's
  name; » opens it again. Sizes and folds are remembered on this device.
- **Workstream panel.** Opening a project or one of its workstreams shows that
  project's workstreams in their own panel beside the menu: progress bar,
  routine ring, new-mail icon and done count for each, ▸ to list its open
  tasks (click one to open it, ＋ to add one), and a box to add a workstream.
- **Projects → workstreams → tasks.** Each project has a dashboard: a board of
  workstreams, focus list, work sessions, files, emails, contacts, calendar,
  key info and activity tiles (rearrange or hide them with *Arrange tiles*).
  Tiles sit on a 4-column grid: hover a tile's header to set its width (1–4
  columns), click its name to collapse it to a small chart (workstream
  progress bars, booked hours, rings, counts, avatars, 14-day activity).
  *Collapse all* folds the whole page into a summary. The layout is kept on
  this device.
- **Home project cards** show one ring per project routine: how many of its
  recent periods are done, a ✓ when this one is done, and an orange +N when
  earlier ones are still open. Click a ring to open that routine. Task hours
  and routine hours are shown separately.
- **Last worked and freshness lights.** Each Home card shows the task you
  last worked on in that project and how long ago, with a light for the
  project and one per workstream on a 30-day scale: green within 2 weeks,
  yellow at 15–30 days, red after 30 days or never (grey when a workstream has
  no open tasks). Every workstream should get some work once a month.
  "Worked on" means you changed a task's status, checklist or notes, or linked
  an email or file to it; imports, moves and re-planning don't count, so
  everything starts red until you work on it.
- **Left panel.** Each project expands (▸) to show its workstreams as a
  checklist with done/total counts. A workstream opens its own page: a
  checklist tab, a timeline tab, progress, and its time slots.
- **Add tasks step by step** (`n` or Ctrl/Cmd+K, or the big + on phones): pick a
  project, pick a workstream, then type tasks and tap chips for how long, when
  it's due and priority. Enter adds each one; finish to plan the week.
- **Type a line** in the same dialog. One line can carry
  everything: `Send deck @Acme /Sales ~1.5h !high ^fri +Jordan *week #weekly`
  (project, workstream, estimate, priority, due, contact, this week, repeat).
  Paste several lines to add several tasks. *From email* turns a Gmail thread
  into a task with the thread and sender attached.
- **Per task:** linked emails, people, files (project folder, Google Drive,
  OneDrive or a web link), related calendar events, checklist, notes and
  history. *Draft email* opens Gmail compose; nothing is ever sent for you.
- **Calendar time slots.** Drag down on empty time (say Friday 9–11) to chart a
  slot, choose the workstream (or a whole project), and tick the days it
  repeats. Click a slot's name to change or delete it. The highlight menu dims
  everything except one project or workstream.
- **Calendar.** Day / week / month. *Plan my week* fills each workstream's slots
  with that workstream's tasks first (due this week first, then by urgency),
  then project sessions, then general work hours for this-week and due tasks,
  keeping each workstream's work together. It skips your Google Calendar events
  and lists what will not fit. Drag tasks onto the calendar, drag blocks to move them, drag the
  bottom edge to resize. Export the week as `.ics`.
- **Calendars panel.** Every calendar in your Google account (your own,
  shared and subscribed) is listed with a tick box and its colour. Ticked
  calendars are shown, and *Plan my week* works around their events. The
  planner's own **work blocks** and **time slots** are layers you can turn on
  or off to overlay them. Choices are kept on this device.
- **Copy to Google.** Copies the work blocks in view to a Google calendar you
  can write to, after you review the list and confirm. Each block becomes one
  event; copied blocks are pinned (✅) so *Plan my week* keeps them, and a
  block moved later shows 🔄 and is updated in place on the next copy.
  Deleting a block does not delete its Google event.
- **Timeline.** A Gantt chart of every project and workstream over 2, 4 or 8
  weeks or a quarter: bars from first planned work to last deadline, progress,
  daily booked hours, slot shading and due markers. Each project dashboard and
  workstream page has its own. **Click a day** on a row to plot work from
  what's still open: fill the day with a workstream's unplanned tasks, carry
  on over the next work days, or tick single tasks (already planned ones are
  moved). Blocks go into that workstream's slots first, then the project's
  sessions, then free work hours, around your calendar events.
  A **📌 Plot / ✋ Move** switch above the chart picks what a click does. In
  Move mode, drag a day's hours to another day (those blocks keep their time
  of day and are pinned), drag a ◆ to change that task's due date, drag a bar
  to slide all its future work and open due dates, or drag a task's name onto
  another workstream row to move it there. Every move can be undone.
- **Routines.** Daily / weekly / monthly planning and core checklists with
  streaks, plus recurring work sessions per project with a weekly budget.
  Each project can also have its own daily / weekly / monthly routines (on the
  Routines page and as a tile on the project dashboard).
  Routines are tracked like tasks. Click one to open it:
  - **Hours each time**, counted as routine time and never mixed into task
    hours (shown per project, on Home cards, Today and the Routines page).
  - **What it produces:** nothing, a document (paste its link or file name),
    or a task (one click makes a follow-up task linked to that occurrence).
  - **Each occurrence** (each day, week or month) has a status (to do, in
    progress, done, skipped), hours spent, notes and its output, plus a
    history.
  - **Nothing resets silently.** A missed day, week or month stays open,
    marked +N, until you do it or skip it. Today lists daily routines plus any
    weekly or monthly ones still open.
  - **Prompts.** Add a Claude prompt to any routine and run it over a folder
    (the project's folder, or one you choose on this computer). Pick which
    text files to include; the response streams in, can be saved to the folder
    as a Markdown file, and the file is recorded as that occurrence's output.
    Running doesn't tick it: mark it done when you're happy. The Anthropic API
    key is entered in Settings → Claude, stays in this browser, is never
    synced, and file contents go to Anthropic only when you click Run.
  *Add sessions to Google Calendar* (asks first) creates them as recurring
  events.
- **Home.** Shortcut buttons (Add tasks, Today, This week, Master list, Plan
  my week, Timeline), the project cards, then **Open routines** (everything not
  done this period or missed earlier, with a one-click tick), this week's
  calendar and the timeline.
- **Sub-projects.** Drag a project onto another, in the sidebar or on Home, to
  put it inside. On Home a sub-project shows as a chip in its parent's card;
  drag a chip to the bar that appears at the bottom to make it top level
  again. A project page shows the path to its parents, an *Inside* picker and
  its sub-projects. Deleting a project moves its sub-projects up one level.
- **Worksheet routines.** In a routine's settings, set *Each time it
  produces* to **🧾 A worksheet**. Import an Excel (.xlsx) or CSV file, or type
  a checklist (one item per line, a line ending in ":" starts a section). On
  import the planner finds the heading row, the item column and the section
  rows (bold labels, or subtotal lines), and guesses which columns stay the
  same each time (budget, provider) and which you fill in (actual, paid on);
  change any of it in the preview. Each period you fill in the form, with
  section subtotals and a total; copy last period's entries, export the
  period to Excel, edit rows, and mark the period done. Entries are saved
  with that period's check, so past months stay as they were. The rows and
  kept columns are stored with the routine (and in Supabase when sync is on).
- **Home.** Projects without sub-projects come first; each project with
  sub-projects gets its own section with a full tile for it and every
  sub-project. Each tile lists its open routines (tick them right there) and
  its routine circles show D, W, M or Y in the middle with a badge: ✓ done
  this period, ! still to do. Routines without a project show in a small
  section underneath. Routines can now repeat yearly too.
- **Pop-out windows.** Hover Calendar, Timeline, Routines or Contacts in the
  sidebar and click ⧉ to open it in its own window beside the main one.
  Changes in either window show up in the other.
- **New email on workstreams.** A blue ✉ with a count appears on a
  workstream (sidebar, Home tile, board column, workstream page) when the
  people on its tasks have emailed in the last 14 days since you last looked.
  Click it to read the list, open a thread in Gmail, make a task from it, or
  mark it as seen. Nothing from the email is stored.
- **Workstream pages.** A workstream shows three tiles: its **Tasks**
  (checklist or timeline), a **Work log** and its **Email**. Click **⚙ Tiles**
  to bring back time slots, linked workstreams or bookmarks; the choice applies
  to every workstream page. In the **Work log**, type what you did, the hours
  and the day (and the task, if any) and click **+ Log work**. The tile totals
  this week, the last 30 days and all time, and lists entries by day; tick
  *Also show task changes and past planned blocks* to mix in the automatic
  history. Logged work is saved in the activity log (and Supabase).
- **Project emails.** The project dashboard's **Emails** tile shows mail
  tagged to the project (📌 on a Gmail search result tags it), then a section
  per workstream with the recent mail from the people on its tasks. Make a
  task from any thread with **+ Task**, or ✕ to untag. A tag stores only a link
  to the thread, never the email itself. On a parent project this covers the
  whole family.
- **Repeating tasks are routines too.** Set a task to repeat (daily, weekly,
  monthly or yearly) in the add wizard, the task panel or with `#weekly` when
  typing. It gets a routine on its workstream: ticking the task ticks that
  period's ring and makes the next copy, and ticking the ring completes the open
  copy. Turning repeat off removes the routine, or keeps it as a plain routine
  if it already has history.
- **Quarterly cadence.** Tasks and routines can repeat quarterly as well as
  daily, weekly, monthly and yearly (`#quarterly` when typing). A quarterly
  ring is marked Q.
- **Task output file.** The task panel's **📤 Output** section holds what done
  looks like, the output file's name, and the file itself: paste a link (Google
  Docs, Drive, any URL) or pick a file from the project's folders. The file
  shows a preview: Google Docs, Sheets, Slides and Drive files in their viewer,
  images and PDFs inline, and text files from a local folder as text. Only the
  reference is stored, never the file. Tasks with a file show 📤 on their row.
- **Turn a task into a routine.** The task panel's **🔁 Routine** section turns
  any task into a routine at any cadence. A finished task's completion becomes
  the first entry, and its next occurrence opens. The section shows when it was
  last done, the next one, and the history of each period with its output file.
  Each new copy keeps the expected outcome and file name, ready for the next
  file.
- **Routine setup.** The same section is a five-step form:
  1. **How often**: Daily, Weekly, Monthly, Quarterly or Yearly.
  2. **When it gets done**: **🟦 In a project work session** (any of the
     workstream's or project's sessions, or one you pick; **＋ Add a work
     session** right there), **🟩 Next open time slot** (the first free time
     each period, around your calendar), or **⏰ A set day and time** (a weekday
     each week; the first to fourth or last weekday or work day of each month or
     quarter; once a year).
  3. **Effort**: how long each time takes, how many to keep booked ahead, and
     the start date.
  4. **What it produces**: nothing, a document, a follow-up task or a worksheet
     (⚙ More opens the worksheet and prompt settings).
  5. **Preview** of the next sessions before anything is booked, marked 🟦 in a
     session, 🟩 next open slot (also when the session that period is full) or
     ⚠️ nothing open that period.
  A one-line summary sits above **📅 Save & book** (or **Save only**). Sessions
  are pinned work blocks (neon yellow until copied to Google). When an
  occurrence is done, its later sessions move to the next copy, and the routine
  books ahead again the same way to keep the chosen number.
  **🗓 Schedule next free slot** and **When it fits** still chart one-off time.
- **Open slots on a day.** In **When it fits**, click a day to list every open
  time that day that is exactly as long as the task (rounded up to 15 minutes),
  from the workstream's slots, the project's slots and free work time. Click one
  to book it; **back to suggestions** returns to the next free slots.
- **Routines in one table.** The Routines page lists your own routines (Planning
  and Core) and then one row per active project, all under the same Daily to
  Yearly columns. Chips at the top filter the page to **All**, **My routines** or
  one project; each chip shows how many are still due this period. The filter
  also narrows the work sessions table below and is remembered.
- **Work time at the top.** The project dashboard now opens with **⏱ Work
  sessions & time slots**: a summary of the whole-project sessions and each
  workstream's own slots (days, times, hours a week), the week's booked time,
  and the editor folded underneath. The workstream page opens with its **Work
  time** tile (its own slots first, then the project sessions its tasks fall
  back to). A task's Details tab starts with **⏱ Worked in**, naming the slots
  or sessions its work goes into, with a link to change them.
- **Task section tabs.** A tab bar at the top of the task panel jumps to one
  section at a time: 📋 Details, 🗓 When, 📤 Output, 🔁 Routine, ☑️ Checklist,
  📝 Notes and 🔗 Related, each with a badge (bookings, checklist progress,
  related count). **☰ All** shows everything on one page. The last tab is
  remembered; on a phone only the icons show.
- **Link folders.** Where files are linked (a task's Files & folders tab, the
  workstream's Files tile) a whole folder can be linked too: a project folder,
  a folder on this computer (**📁 Choose a folder…**, Chrome or Edge), a Google
  Drive folder (**Folders** in the Drive search) or a OneDrive folder (**Link**
  next to it, or **📁 Link this folder**). Click a linked folder to see what is
  inside and open its files.
- **Digest and the project feed.** Any web link on a task and any bookmark has a
  **📰 Digest** switch. Switched on, Claude reads that site (with web fetch, using
  the Claude API key from Settings) and its newest updates go to the project's
  **📰 Feed** tile: title, link, date and a one or two sentence summary, newest
  first with unread dots. **🔄 Refresh** checks every digested site; **Daily**
  refreshes sites not checked in the last day when the dashboard opens. Only
  each update's title, link, date and summary are stored (table `feed_items`),
  never the page. Parent projects show their sub-projects' feeds too.
- **Task tabs.** The task panel shows related items in tabs, each with a count:
  🔗 Links (web links, plus the workstream's and project's bookmarks), ✉️
  Emails, 📎 Files, ⛓ Dependencies, 👤 People, 📆 Calendar and 🕘 Activity. The
  last tab used is remembered.
- **Task dependencies.** In the Dependencies tab, pick the tasks this one waits
  on. A task with open prerequisites shows **⛔ waits on N** on its row. The tab
  also lists tasks waiting on this one and the workstream's own links. Loops are
  refused.
- **Link a file from anywhere.** Wherever a file is linked (a task's Files tab,
  its Output, the workstream's Files tile) choose a project folder, **This
  computer** (Chrome or Edge; the file opens again on that computer only),
  Google Drive, OneDrive or a web link. Only the reference is stored.
- **Workstream files.** The workstream page has a **📂 Files & folders** tile:
  files linked to the workstream, files on its tasks, **📎 Link a file**, and
  **📂 Project folders** to connect or browse the project's local, Drive or
  OneDrive folders. Tile icons on the workstream page are larger and coloured.
- **Routine rings per workstream.** Each workstream shows one ring for its
  routines (sidebar, Home tiles, board columns, the add wizard); the number in
  the middle is how many are still due this period. A workstream with no
  routines shows an empty dashed ring. The workstream page lists each routine's
  ring and has **+ Routine**; any routine can be moved to a workstream in its
  dialog.
- **Workstream colour.** Pick a tile colour from the column's ⋯ menu or
  **🎨 Colour** on the workstream page. (Workstreams are no longer starred;
  they keep the order you drag them into.)
- **Workstream columns.** Under each workstream's name on the project board sit
  its routine rings (click one to open it, **+ Routine** to add one) and a
  **⏰ time slot** button: it shows the workstream's own slots (say Weekdays
  9–11) and opens an editor to add or change them.
- **Done rings glow green.** A routine ring that is done for its current
  period (today, this week, month, quarter or year) glows green until the next
  period starts; a workstream ring glows when all its routines are done.
- **Notifications.** **🔔 Notifications** (under Dashboard in the sidebar) sets a
  reminder for a date and time, once or repeating (daily, weekdays, weekly,
  monthly, quarterly, yearly), optionally for a project. When its time comes it
  pops up over whatever page is open, with a chime, and stays until you click
  outside it (or choose **10 min**, **1 hour** or **✓ Done**). It also stays at
  the top of the Dashboard until it is done; a repeating one then moves to its
  next time. The sidebar shows a count of those up now. Turn the chime off or
  test it with **🔊 Sound** / **Test sound** on the Notifications page (browsers
  only play sound after you have clicked somewhere on the page once). A task's
  **When** tab has **🔔 Remind me**. Turn on **Browser pop-ups** to also get a
  system notification while the planner is open. Under **📱 Notify this
  iPhone / device**, press **Turn on** to get reminders in Notification Center
  and on the Lock Screen even when Nexus is closed (see *Notifications when
  Nexus is closed*).
- **Sidebar menu.** The first item is **🏠 Dashboard** (the old Home page),
  with a 📥 count of what is waiting in Triage. Drag the items under it
  (Calendar, Timeline, Routines, Assistant, Notifications, Email, Bookmarks,
  Files, Contacts, Settings) up or down to change their order; the order is
  remembered and syncs. Click ▾ beside Dashboard to fold them away.
- **Email page.** **📧 Email** has two tabs.
  **🧵 Chains by project** shows every email thread tagged to a project or
  linked to a task as one card per chain, grouped by project and workstream,
  with how long it has been quiet (green, then amber after 5 days, red after
  14), its tasks, and **✓ Close** when you are done with it (Show closed
  brings them back). **⟳ Refresh from Gmail** reads the latest message of each
  open chain. **🔎 Saved filters** lists each project's inbox scan plus your
  own Gmail searches (**＋ New filter**), ten results a page, with **📌 Tag…**
  to a project (it then shows up as a chain), **+ Task…** and **👤+** to save
  the sender as a contact. The header has **👤 + Contact** for adding anyone
  quickly and **🖨 Print / PDF**, which prints just the page (choose "Save as
  PDF" as the printer).
- **Bookmarks page.** **🔖 Bookmarks** opens on a **🕸 Network** of every
  website tagged anywhere: bookmarks on projects and workstreams and web links
  on tasks. Projects are the big hubs; each site is a circle joined to the
  projects that use it, and it grows with your visits (counted whenever you
  open a web link from inside Nexus; the number is the count). Click a site to
  see its pages and where each is tagged; **Most visited** ranks sites by
  visits. **📋 By project** is the list of bookmarks by project and
  workstream, with Run, Digest and add.
- **Files page.** **📂 Files** shows pinned files with a preview beside them,
  then recent linked files by project; pick a project to also browse its
  connected folders. Each page filters by project (chips with counts) and has
  a search box; Files also filters by where the file is.
- **References.** Files and folders, web pages (links and bookmarks) and
  notes or recordings (OneNote, Evernote, Otter) are one **📚 References**
  list on a project, a workstream and a task. Filter by type or 📌 Pinned,
  search, and pin any item; web pages also have 📰 Digest and ✨ Ask/Run.
  Add a file or folder, a web page (kept as a bookmark on a project or
  workstream, as a link on a task) or a note; 📂 Project folders connects and
  browses folders. A task also shows its workstream's and project's bookmarks
  and pinned references ("From its project"). Emails stay in their own list.
- **Task panel: Do, Context, History.** Do has everything to get it done
  (status, priority, estimate, when, notifications, output, routine,
  checklist, notes). Context has its References, then Emails, Dependencies,
  People and Calendar. History shows hours logged against the estimate, days
  worked and everything that happened.
- **A slimmer project dashboard.** By default it shows Work sessions, **▶ Now**
  (in progress with timers, then up next, today's picks first), Workstreams,
  Routines, **📥 Inbox** (email and the feed in one tile) and **📚
  References** (sub-projects too, when there are any). Every other tile is under
  **＋ Add a tile…**, and ✕ on a tile hides it again. Existing layouts are
  slimmed the same way once. A workstream page swaps Files and Bookmarks for
  one References tile.
- **Start, with a timer.** ▶ Start on a task starts a timer; the button and
  a bar at the top of every page show the time running. ⏸ Pause, ✓ Done or the
  bar's buttons stop it and log the time as work on the task's workstream (it
  shows in the work log, the history and where time went on Home). One timer
  runs at a time: starting another task stops the first (it stays in
  progress, and its ▶ resumes it). A timer that ran over 4 hours asks how long
  you really worked before it logs anything. The running timer is saved on the
  task (`timer_started_at`), so it carries across devices.
- **Done once, or a routine.** Anything that comes back is a routine. In a
  task, **🔁 Routine** picks Daily, Weekly, Monthly, Quarterly or Yearly (or
  "No: done once"); the task then gets a ring, a history and its next
  occurrence each period. When a routine's task is finished with a timer
  running, the timed hours are what that occurrence took.
- **Start of day and end of day.** The **📅 Today** card on Home has two
  buttons. ☀️ Start of day suggests about three tasks (in progress, overdue,
  due today, high priority this week first) sized to the work time left,
  lists the routines due (tick them there), takes an optional main goal, and
  books the picks into today's free time. Today's picks then show on the card
  with ▶ and a progress bar. 🌙 End of day stops running timers, lists what you
  worked on with the hours logged and a box to add untimed hours, moves
  unfinished picks to the next work day, and takes one line about the day.
  Both are daily personal routines ("Start of day", "End of day"), so they get
  rings and a history.
- **Workstream timeline.** A workstream page has a **🕘 Timeline** tile (after
  Work time): the last week in numbers (done, started, hours logged,
  deliverables), a timeline of what happened, grouped by day and filterable
  (work, tasks, routines, deliverables; 7 days to a year), and **Deliverables
  made**: done tasks' output files and the workstream's routine output
  documents as cards. Click a card to preview it beside the list.
- **Start tasks from the board.** Each workstream column on the project
  dashboard groups its open tasks by priority (High, Medium, Low). Each group
  has **▶ Start next**, and each task has ▶ (start) or ⏸ (pause); started tasks
  show as in progress and count as worked on. Drag a task into another group to
  change its priority. Pick 🔴 🟡 🔵 beside the add box to choose the priority
  of new tasks. Below the tasks, **🕘 History · last 30 days** shows a
  day-by-day activity strip (green on days something was finished), totals,
  and the events newest first (work logged, started, paused, done, routines,
  deliverables with a 👁 preview). Fold it with its header; the choice is
  remembered per workstream.
- **Project email: scan, tags, pages, tasks.** The project's Email tile keeps
  a saved **inbox scan** per project (**✎ Set up scan**): senders or domains,
  words, Gmail labels (tags), inbox only, has attachment, how recent, and any
  other Gmail search terms; it shows the Gmail search it runs. Only the
  criteria are stored (in the project's `mail_criteria`), never mail. Chips
  under it filter the results by tag (your labels, Unread, Starred). Results
  come ten a page with **‹ Prev** / **Next ›**. **+ Task** on an email asks
  which workstream it goes into (any of the project's, or a new one) and its
  priority, links the email and remembers that workstream for next time.
- **Notes and recordings on a task.** The task's Related section has a
  **📓 Notes & recordings** tab to link a OneNote page, an Evernote note or an
  Otter recording: paste its share link (or OneNote's and Evernote's own app
  links) and the app is recognised. Only the link and a name are kept.
- **Pinned files with a preview.** A project's Files tile, and the Files page,
  show pinned files as a list; the selected one is previewed beside it (Drive
  files, images, PDFs and text files from project folders or this computer).
- **When it fits.** Setting up a task (the add wizard and the task panel) shows
  the next four weeks: how full each day is, the workstream's slot days, the
  due date and the task's own bookings. Suggested slots come from the
  workstream's time slots (or the project's sessions), then the next free time
  in work hours. Click a day to suggest from that day. Picking a slot books a
  pinned block; in the task panel it moves the task's other future time there.
- **Calendar colours.** On the Calendar page, click a calendar's swatch to
  recolour it (on this device). Under **🎨 Colours**, planned work blocks are
  neon yellow and turn neon green once copied to Google Calendar and still at
  the same time; time slots and sessions have their own colours. Change any of
  them, or colour blocks by project instead.
- **Calendars per project.** Click 🔗 beside a calendar to show it on chosen
  project dashboards, or tick calendars in a dashboard's Calendar tile. A
  project with linked calendars shows only those; **↺ Same as Calendar page**
  goes back. These links stay on this device.
- **Where time went (Home).** A stacked bar per weekday shows hours by
  project, from work you logged and routine hours ticked off (optionally past
  calendar blocks too). Hover a bar for the detail, step back a week with ‹, or
  switch to a table.
- **Move tiles.** Drag a tile by its ⠿ grip to put it somewhere else on the
  project dashboard or a workstream page. The order is remembered.
- **Counts on the quick buttons.** The icon bar under the header shows how
  many items each section holds (open tasks, routines to do, new emails and so
  on). Orange counts need attention. The counts stay when the header is folded.
- **Parent projects.** In a project's *Style & setup* panel, tick *Parent
  project* to roll its sub-projects into its dashboard: routines, board,
  timeline, calendar, bookmarks, focus list, activity and the header totals
  then cover the whole family, grouped by project. A *Sub-projects* tile shows
  a card for each child.
- **Linked workstreams.** On a workstream page, link another workstream as
  *Needs first* (prerequisite), *Comes after* (follow-on) or *Depends on each
  other*. Loops are refused. A workstream whose prerequisites still have open
  tasks shows ⛓ on its board column, its page and the timeline.
- **Project header.** Add a header picture (downscaled in the browser and
  stored with the project), pick the colour and set parent status in the
  collapsible *Style & setup* panel. **▴ Summary** folds the header into a
  summary: routines done, time spent, total work, last work sessions, last
  work product and what may need a reply (follow-up tasks plus recent unread
  Gmail threads matching the project), plus a **📆 Schedule** line: work
  sessions, hours a week, hours booked this week, routine sessions ahead, the
  next session and a M–S strip of the days with sessions (click it to open the
  details). With details shown, **📆 Project schedule** lays out this week day
  by day: the work sessions (click one to edit) and the booked work (🔁 for
  routines), then what's coming up, with **＋ Work session**. The icon bar under
  it jumps to any tile. Routines are the first tile.
- **Calendars on dashboards.** The calendars on Home and the project
  dashboard have a chip per Google calendar and per planner layer to show or
  hide each one.
- **Neon icons.** Every emoji icon glows in its own neon colour (cyan,
  magenta, yellow, green, orange or blue; the same emoji always gets the same
  colour), and the icon badges in the menu, the quick links and the Dashboard
  tiles get a neon rim that brightens on hover. Turn it off with **✨ Neon
  icons** in Settings. Older browsers without the CSS Highlight API show the
  rims only.
- **Phones.** Every view fits a phone screen: tiles stack, the quick links
  show icons only, the header starts folded and dialogs fill the screen.
- **Bookmarks & web.** Save links on a project (a dashboard tile) or a
  workstream (on its page): name, notes, and which workstream they belong to.
  Each one opens in a new tab. **✨ Ask / Run** sends a prompt to Claude, which
  reads the bookmarked pages with its web fetch tool (and, if ticked, searches
  the web), then answers with the links it used. Save the prompt on a
  bookmark and ✨ Run repeats it. Keep the answer by copying it, saving it to
  the project's folder as Markdown, or making a task with it in the notes.
  Claude reads public pages only: it can't sign in, click or fill in forms,
  and says so with the steps to take yourself. Uses the same Claude API key
  as routine prompts (Settings → Claude, kept in this browser). Supabase
  stores only the link, notes and prompt, never page text or answers.
- **Export & import** (in the **Actions** menu at the top). Export one day or the full planner (all projects or the
  ones you pick) as Excel (.xlsx) or as a printable page you save as PDF. Edit
  the Tasks sheet in Excel (status, priority, estimate, dates, notes, move to
  another project or workstream, or add rows), then *Import updates*: every
  change is listed with before → after, rows also edited in the planner since
  the export are flagged and left unticked, and nothing merges until you
  confirm. The merge is one undoable step and never deletes anything.
- **Today, This week, Master list** (from the Home buttons) and **Contacts** views; keyboard: `j`/`k` move,
  `x` done, `e` open, `s` schedule, `w` this week, `/` search. Undo after any
  change.
- **Dashboard widgets:** Today's Tasks, This Week Hours, Next Work Session and
  Call Back can be added to any dashboard tile.

### Triage

📥 **Triage** sits near the bottom of the Dashboard (the Triage tile jumps to
it) and is one list of everything new that needs a decision:

- **Email** from the last 7 days that matches a project's saved inbox scan,
  or comes from the people on a workstream's tasks, and isn't tagged to a
  project or linked to a task yet. The searches run quietly in the
  background, without a sign-in pop-up; press Refresh to look again.
- **Digest** updates from sites you digest that you haven't read.
- **Notifications** whose time has come.
- **Follow-ups**: open tasks whose follow-up date has arrived.

Each item has the same choices: **＋ Task** (pick the project and workstream;
an email is linked to the new task, a digest item's page too), **🏷 Tag** to
a project (a digest item is kept as a bookmark), **💤 Snooze** (3 hours,
tomorrow or next week) or **✕ Dismiss**. A follow-up opens its task, offers
**✍️ Draft nudge** (Gmail opens a draft to the task's contacts; nothing is
sent until you press Send), and **Done** clears the follow-up date. Only
which emails you dismissed or snoozed is kept (by Gmail id), and it syncs
with your setup when you're signed in.

### Weekly review

🧭 **Weekly review** is the last section of the Dashboard (the Weekly review
tile jumps to it). It walks through six steps, one card at a time, and keeps
your place if you stop:

1. **Quiet workstreams**: not worked on in 30 days. Add a next step for this
   week, or mark it fine as it is (it won't come up again for a week).
2. **Overdue & waiting**: finish, move (tomorrow, next week, a date) or
   undate overdue tasks; set follow-up dates or draft a nudge for things
   you're waiting on.
3. **Missed routines**: mark missed periods done late, or skip them.
4. **Triage**: the triage list above.
5. **Book next week**: each project's booked hours against its work
   sessions, and **✨ Plan next week**, which fills next week's sessions and
   slots around your calendar (blocks stay neon yellow until you copy them to
   Google).
6. **Status notes**: a short note per project drafted from its last 7 days
   (done, routines, hours, next, waiting). Edit, then save: each note goes on
   the project's timeline. Copy all puts them on the clipboard.

The Home tile shows when the last review was and says "due" after a week.

### Areas

Areas (Work, Family, Finances…) sit above projects and only group and roll
them up. Make one with **+ Area** next to + Project on Home, or from a
project's **Style & setup** panel (Area → New area…). A parent project with
sub-projects can be turned into an area there too ("Turn into an area").
Parent projects and nesting keep working as before.

- Home groups the project tiles by area, with hours this week against the
  area's weekly target. Drop a tile on an area's heading to move it there.
- The menu groups projects under area headings; drop a project on a heading
  to move it, or click the heading to open the area page.
- The area page shows hours this week vs target, open and overdue tasks,
  routines due, and each project's freshness light, open tasks, hours and
  routine rings. Add a project into the area or move one in from there.

### Templates

- **Project templates:** in a project's **Style & setup** panel, choose
  **📐 Save as template**. It keeps the workstreams (names, colours, icons),
  routines (prompts and worksheets included), work sessions, email scan
  (with its default workstream), Google Drive and OneDrive folder links,
  and optionally the open tasks as a starter checklist. Folders on this
  computer, history, logged time and linked emails are not copied.
- **New from a template:** type a name and pick **📐 From template…** next
  to + Project on Home or on an area page. Routines start tracking today.
- **Routine templates:** open a routine and choose **📐 Save as template**;
  add it to any project with **📐 Routine from template…** under its routine
  grid.
- Rename or delete templates in Settings → Templates.

### Assistant (Claude)

✨ **Assistant** in the menu (and the "Next 90 minutes" tile on Home) uses
your Claude API key from Settings. Requests go from the browser straight to
Anthropic; each helper says what it sends, and file contents or email bodies
are only sent if you paste them.

- **Next 90 minutes:** pick 30 minutes to 4 hours and an optional focus;
  Claude reads today's calendar, planned blocks, open tasks and due routines
  and lays out the time.
- **Meeting → tasks:** pick a project, paste the notes or an Otter / OneNote
  transcript (linked note pages are listed to open and copy from, since they
  need your sign-in). Claude proposes action items, each in a workstream (or
  a suggested new one), with priority, due date, hours and owner. Untick,
  edit, then **Add tasks**.
- **Status report:** a short On track / At risk report for a week, two weeks
  or a month, written from the project's timeline. Save it to the timeline or
  copy it.
- **Meeting prep:** pick a contact; Claude briefs you from your tasks with
  them, recent email subjects and snippets, and linked files.
- **Which workstream?** In Triage, "＋ Task" on an email has **✨ Suggest**,
  which picks the project and workstream it belongs to.

### Emoji

- **In any text box:** click into a task title, note, quick add or any other
  text field and a small 😊 appears at its right edge. It opens a picker
  (Work, Money & home, Life & health, Status, Faces, and your recent picks)
  and drops the emoji where your cursor is, without closing what you are
  editing. Your device's own emoji keys work too: Windows key + . on
  Windows, Ctrl + Cmd + Space on a Mac, the 🌐 or 😊 key on an iPad or phone
  (on phones the 😊 button is hidden in favour of the keyboard's key).
- **Workstream icons:** each workstream can carry an emoji. Click the faint
  ☺︎ before its name on a project's board, or the big icon at the top of the
  workstream page, then pick or search (for example "money", "rocket").
  "Remove icon" clears it. The icon shows in the menu, the workstream panel,
  Home tiles, task rows and the task pane's workstream list.

### Import your Evernote list

In Evernote: *File → Export Note → HTML*. Then Planner → Settings → *Import
Evernote HTML…*. Each heading row becomes a project, each list a workstream and
each checkbox a task (ticked ones come in as done, `M-D-YY:` prefixes become due
dates). You see a preview first and can untick projects; nothing is deleted.
Imported tasks start with a 30-minute estimate so they can be scheduled.

### Save to Supabase (sync between devices)

1. Create a free project at supabase.com and run the files in
   `supabase/migrations/` in order (0001 to 0026) in its SQL Editor. Every table has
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

### Notifications when Nexus is closed

The database checks once a minute for reminders that have come up, and the
`push` Edge Function sends them to each device that asked. A notification holds
the reminder's title and note, encrypted so that only the device can read them.

1. Run `supabase/migrations/0026_push.sql`.
2. Deploy the function: `supabase functions deploy push --no-verify-jwt`. It does
   its own checks, and needs no secrets: it makes its sending keys on first use.
3. On each device, press **Turn on** on the Notifications page. On an iPhone
   (iOS 16.4 or later) first add Nexus to the Home Screen and open it from there;
   Apple doesn't allow this in a Safari tab.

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

Routine prompts read text files from a local folder and can write their
response back into it. In Chrome or Edge the browser asks for read and write
access the first time you click *Run now*. In the desktop app this goes through
two narrow calls (`nexus:read-text`, `nexus:write-text`) that only reach folders
you connected, only read text files up to 200 KB, and never overwrite a file;
rebuild the desktop app to get them.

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
taskbar/dock/launcher. The whole app is kept on the device, so it opens
without a connection and syncs when it is back online.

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
public/
  weekly-briefing.html  # the homepage, served as-is (swap it to refresh the week)
  briefing/
    theme.css           # restates the page's palette tokens as the app's
    bridge.js           # live Gmail + Calendar inside the page
weekly-briefing/        # the briefing's spec, sample data, and architecture notes
src/
  lib/          # types, storage, id, Gmail + Calendar clients, briefing bridge
  widgets/
    types.ts        # WidgetDefinition / props contract
    registry.ts     # <-- add new widgets here
    GmailInboxWidget.tsx
  components/    # TabBar, DashboardGrid, Tile, WidgetPicker, Modal, WeeklyBriefing
  App.tsx        # active view (homepage or a tab) + tile state, persistence
```

The active view is one field — `activeTabId` in the saved state — which is
either a tab id or the reserved `HOME_TAB_ID`, so the homepage costs the tile
code nothing.

`lib/calendar.ts` is built on `lib/gmail.ts`'s OAuth layer rather than its own:
`requestScopeToken` shares the client id, the GIS loader and the token cache,
and `requestScopes` gets one token for several scopes and files it under each,
so adding a Google API is a REST client, not a second sign-in.
`lib/briefingBridge.ts` publishes those two clients on `window.__nexusBriefing`
for the briefing page to call — see the comment there for the contract.

### Adding a widget

1. Create `src/widgets/MyWidget.tsx` exporting a `WidgetDefinition` (use the
   `defineWidget` helper). Give it a `type`, `name`, `description`, `icon`,
   `defaultConfig`, a `component`, and optionally a `settings` form.
2. Add it to the array in `src/widgets/registry.ts`.

That's it — it appears in the "Add a widget" picker automatically.

## iPhone app

`ios/` is a native iPhone app with the whole site inside it, planner included.
See [`ios/README.md`](ios/README.md) for installing and signing in.
