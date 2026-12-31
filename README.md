# Nexus

Nexus is a planner: projects, workstreams, tasks and routines, with Google
Calendar and Gmail alongside. It opens straight on the planner's Dashboard.

**Retired:** the old *Dashboards* tab (the Daily Digest / Weekly Briefing
homepage, the tile dashboards and their widgets: Gmail Inbox, Top Priority
Emails, AI Prompt, News, Agents, Skills, Planner tiles) and the header switch
between Dashboards and Planner were removed. That version is kept on the
`old-email-triager` branch. Saved tile layouts stay in the browser untouched,
but nothing reads them any more.

The deployed build gets its Client ID from **`.env.production`**, committed to
the repo. A browser OAuth client id is not a secret — Google publishes it in
page source by design, and the control that matters is the client's *Authorized
JavaScript origins* allowlist. Note that `.github/workflows/deploy.yml`
deliberately does **not** pass `VITE_GOOGLE_CLIENT_ID` from a CI secret: an
unset secret renders as an empty string, an existing env var outranks the
`.env` file in Vite, and the deployed site would silently fall back to sample
data.

Google setup, once: in Google Cloud create an OAuth 2.0 Client ID of type Web
application, add this site's origin under Authorized JavaScript origins, enable
the Gmail API and the Google Calendar API, and add the `gmail.readonly` and
`calendar.readonly` scopes on the consent screen. For local runs put the id in
`.env` as `VITE_GOOGLE_CLIENT_ID`, or paste it in Actions → Settings.

## Signing in (Google)

Nexus opens on **Sign in to Nexus** (`src/components/AuthGate.tsx`). *Continue
with Google* signs in through Supabase Auth; an emailed sign-in link works too.
The session renews itself, so you stay signed in, and the same sign-in syncs
everything to your account:

- **Planner data** (projects, workstreams, tasks, routines…) row by row, as
  before.
- **This device's setup** (`src/lib/prefsSync.ts`, table `user_prefs`):
  planner settings, calendar choices and tile layouts. A setting changed here uploads; one changed on another device comes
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
it serves can be fetched
directly by URL, and the gate is client-side code the visitor's own browser
runs. It stops someone opening the app on your unlocked laptop, and a casual
visitor who lands on the URL. It does not stop anyone willing to open devtools
or request the HTML directly, and it cannot: there is no server here to withhold
anything. Real protection means a private repository, or a host that
authenticates before serving bytes.

## Planner (tasks, routines and project dashboards)

Everything works on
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
- **Timeline & planning.** Four planning tools sit at the top of the Timeline
  page, each with its count: 💤 Quiet workstreams, ⏰ Overdue & waiting, 🔁
  Missed routines and 🗓 Book next week. Click one to open it above the chart.
  The weekly review's first step now opens them there; its other steps are
  Triage (the inbox tabs, then digest, notifications and follow-ups) and
  Status notes.
- **Timeline.** A Gantt chart of every project and workstream over 2, 4 or 8
  weeks or a quarter: bars from first planned work to last deadline, progress,
  daily booked hours, slot shading and due markers. Under the day header,
  **Hours / day** totals booked work plus a projection of open task hours not
  booked yet (spread over the workdays up to each due date) against an 8-hour
  day: green up to 6 h, yellow up to 8 h, red over 8 h. **Deadlines** puts a
  red dot on each day something is due (a number when several are); hover it
  for each task's project, workstream, estimate, steps and related
  workstreams, and click to open the task. A **Projection** line above sums
  open work (booked, not booked with due dates, with no due date), the next two
  weeks' load against capacity, and when the open work would be done at 8 h a
  workday. Each project dashboard and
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
  my week, Timeline), Inbox triage and the project cards.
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
- **Pop-out windows.** Hover any menu item (Dashboard included) in the
  sidebar and click ⧉ to open it in its own window beside the main one.
  A pop-out has no Nexus bar or menu, just a thin border, and its window
  title names the screen. **↗ Open in app** (top right) shows the same screen
  in the main window, or opens a main window if none is open. Changes in
  either window show up in the other.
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
- **Sidebar menu.** Line icons in the same cyan-to-pink gradient as the phone's
  bottom bar, with no tile or shadow behind them. The first item is
  **Dashboard** (the old Home page),
  with a 📥 count of what is waiting in Triage. Drag the items under it
  (Calendar, Timeline, Routines, Notifications, Email, Bookmarks,
  Files, Contacts, Settings) up or down to change their order; the order is
  remembered and syncs. Click ▾ beside Dashboard to fold them away.
- **Folding parents in the sidebar.** Clicking a parent project whose page is
  already open folds its sub-projects into it (a +N badge shows how many);
  click it again to show them. Remembered on this device.
- **Breadcrumb bar.** A trail under the Nexus header shows where you are
  (Dashboard › area › parent projects › project › workstream › open task);
  click any part to go there.
- **Pop out a project.** The ⧉ on a Dashboard project card opens that
  project's dashboard in its own window.
- **Project card halos.** Each Dashboard project card glows green, yellow or
  red by how recently it was worked on (within 2 weeks, 15 to 30 days, over
  30 days).
- **Recently worked on.** A Dashboard section lists the tasks, workstreams and
  routines you worked on last (filter by kind), with the time spent on each
  (all time and today) and totals for today and this week. Time counts logged
  work, a running timer and routine work logs. ▶ opens a routine on the Now
  page.
- **Task timer in the top bar.** While a task's timer runs, the header shows
  its title (click to open it), the elapsed time, ⏸ to pause and ✓ to finish.
  With no timer running it offers ▶ to resume the last task in progress.
- **Automated routines** show a small ⚙ chip with the Claude model that last
  ran one of their steps (or would run it), on Today, Routines, the Now page,
  the routine window and as a ⚙ mark on routine rings.
- **Foldable Dashboard sections.** Every section on the Dashboard (Today,
  Notifications & Assistant, Inbox triage, Shortcuts, Get set up, Projects,
  Weekly review) folds from the line above it to a one-line summary.
  Where time went keeps its own fold. Shortcut tiles unfold the section they
  jump to.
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
- **Context links: tabs and one attachments list.** The first part of Context
  links has tabs for Files, pages & notes; Meetings; and Videos & podcasts.
  Under the tabs, **📎 All attachments** lists every file the task has: its
  output, linked files, its routine's records and attachments on linked
  emails, each with 👁 Preview (email attachments open the email).
- **🗓 Plan & reminders in one place.** One section with three tabs: When
  (Schedule next free slot and the four-week planner), Routine (cadence,
  occurrences, records, websites, booking sessions, or making it a routine)
  and Reminders. A routine task opens on its Routine tab; the next booked
  session shows in the section's title.
- **Task panel: Do and History.** Do has everything to get it done (status,
  priority, estimate, context links, notifications, output, routine,
  checklist, notes). **🧭 Context links** is a section on the task page, not a
  tab: Files, pages & notes; Emails; People; Dependencies; Calendar. Each part
  shows its count and first items even when folded; files and pages have
  👁 Preview, and a linked email shows its sender, date and first lines, with
  👁 Preview to read the message in place. History shows hours logged
  against the estimate, days worked and everything that happened.
- **Task page top: one column, click-first.** Each field sits on its own row
  with its label beside it: workstream as chips (a list past six), status,
  priority and repeat as buttons, estimate as a slider, and due and follow-up
  as Today, Tomorrow, Friday, Next week or 📅 Pick (✕ clears). A routine task
  shows its ring at the top, beside the title; tick it there for this period.
  A routine that produces a document each time (a template, a document
  output or a worksheet) shows a 📄🔁 icon in the header and on its task rows.
- **A repeating task's routine looks like the task page.** Its section uses the
  same fields (How often, Type, Last done, Next) and the same occurrence cards
  as the routine window (Start, Done, Skip, hours, notes, record, Fill with
  Claude), then folds away When, records and websites, and Book its sessions.
  Its cadence is set there only, not twice.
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
  colour), and the icon badges in the quick links and the Dashboard
  tiles get a neon rim that brightens on hover (the sidebar menu has none). Turn it off with **✨ Neon
  icons** in Settings. Older browsers without the CSS Highlight API show the
  rims only.
- **Calendar hover cards.** Point at a project work session on the calendar
  to see the project (with a link to its dashboard), the workstreams in it,
  how much of it is booked, and the tasks booked in it (click one to open
  it). A work block's card shows its task, status, estimate and due date,
  its project and workstream, and what else is in the same session; a
  routine's session shows the routine, its project and steps.
- **Icon-only buttons.** Buttons that start with an icon show just the icon;
  hover over one (or reach it with Tab) and its words slide out, pushing the
  buttons after it sideways to make room. Touch screens keep the words, since they can't hover.
  Turn it off with **Icon-only buttons (words on hover)** in Settings.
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

### The Taskpad: one layout for working on a task

Opening a task, the Now page and a routine's editor all show the same layout,
the **Taskpad** (work mode):

- **🎯 Objective** first: type what done looks like, or press **SMART** to fill in
  Specific, Measurable, Achievable, Relevant and Time-bound and have the
  objective written for you.
- **✨ Suggest steps & prompts** asks the model you pick (Claude or ChatGPT) for
  a sharper objective, steps, ready-made prompts and tips. Tick what you agree
  with and **Build out**: the steps are added, each prompt with the model you
  chose. A step with a prompt has **▶ Run**; its result stays in this browser
  and **↧ To notes** copies it into the task notes.
- The model picked beside ✨ is the task's default: suggestions and every step
  use it unless a step picks its own. Next to it, **🪙** shows the AI calls,
  tokens and estimated cost for this task (and its routine).
- Under the objective, the sections are **tabs**, each an icon with its count
  when there is one: ☑ Steps (done of total), ⚙ Details, ✎ Notes, 🗓 Plan
  (sessions booked plus open reminders), 📤 Output, 🔁 Routine (times to do,
  for a repeating task), 🧭 Context and 🔔 Recent notifications (in the narrow
  pane; the wide page keeps them alongside) and 🕘 History (hours logged). The
  last tab you used stays picked.
- **⚙ Automation** on the Steps tab: off, steps are a plain checklist; on,
  each step can carry an AI prompt with ▶ Run, its model and its result. It
  starts on for a task whose steps already have prompts, and building out
  suggested steps with prompts turns it on.
- **Plan** suggests one time first: a slot in the workstream's or project's
  own time block (landing by the due date, if there is one); if none, the
  next open time before the due date; otherwise the next available session.
  **🗓 Book the suggested time** books it, and **🗓 Schedule** on a new task
  does the same.
- A step's result shows as an attachment: a file card (name, size, model, time)
  that opens into a formatted view, with download as Markdown or Word, copy,
  copy into the notes, and remove. Automated routine steps show their last
  result the same way. The text stays in this browser.
- Task steps and routine steps look and work the same.
- Alongside (below, in the narrow task pane): **Recent notifications** for the
  task, its routine and its project, then Meetings, Bookmarks, Files, Contacts,
  Media & feeds, Emails, Dependencies and Calendar.
- Make it repeat (Details → Repeats) and a **🔁 Routine** section appears with
  everything about the routine: its history, hours, when, records, sites,
  output, prompt and notifications.
- **⤢** in the task pane opens the task on the Now page in work mode.
- A routine's page has a **routine header** on top: how often it comes up and
  its notifications, with the rest of its settings (hours, records, sites,
  output, prompt) folded under **⚙ More routine settings**. The Taskpad sits
  below it: a routine kept as a repeating task shows that task's Taskpad; a
  routine on its own shows its objective (with SMART and ✨ suggestions, which
  add routine steps), its steps and notes for this time, each time's history,
  and the project's sections alongside. Notifications can belong to a routine.

**Adding a task** stays quick: title, an optional one-line objective, time,
due date and priority, then **▶ Work now** (adds it, starts its timer and opens
it in work mode), **🗓 Schedule** (adds it and books the slot you picked, or the
next free one) or **💾 Save** (adds it; Enter does the same).

### The same five sections everywhere

Every task, workstream, project and parent project has the same five
sections, in the same order, with the same icons and colours: **🎙 Meetings**,
**🔖 Bookmarks**, **📁 Files**, **👤 Contacts** and **🎬 Media & feeds**. On a
project or workstream page they are tiles (drag, resize or hide them like any
tile); on a task they sit in the panel's Context links, each folding open with
its count. A parent project rolls up its sub-projects in each section.

- **Meetings:** meetings recorded or added for that task, workstream or project,
  with a button to record or add one there.
- **Bookmarks:** web pages, plus OneNote, Evernote and Otter links (Ask Claude
  and digests work as before). A task also shows its workstream's and project's
  pinned pages.
- **Files:** files and folders, project folders, and documents tasks produced.
- **Contacts:** people on the tasks there, with how many open tasks each has. On
  a task you add or remove people directly.
- **Media & feeds:** followed channels, shows and feeds assigned there (with
  subscriber counts and new episodes), the latest episodes, video and podcast
  notes, a picker to assign another followed source, and a link to Media & feeds
  filtered to this place.

The old combined References tile is still under ＋ Add a tile on a project.
Existing layouts move to the new sections once, right after Email (workstream)
or Inbox (project).

### Email page: Triage, Drafts, Scheduled and Tracked by project

**📧 Email** has four tabs.

**📥 Triage** has a tab for each inbox (Main and every extra Gmail inbox) and
a **📬 All inboxes** tab, each showing how many unread emails came in during
the picked time window: **24h, 48h, 72h, 7d or 14d**. All inboxes mixes every
inbox into one list, with a coloured chip on each email saying which inbox it
is in. Filter by kind: **✉ Direct** (mail from people, Gmail's Primary), **🔔
Notifications** (Updates), **📰 Newsletters** (Forums and Social) or **🏷
Special offers** (Promotions). **All** shows every kind with direct mail first.
The **🏷 label** dropdown shows only email with one of the inbox's Gmail
labels. The **search box** takes words or Gmail search terms (`from:name`,
`has:attachment`, `subject:invoice`) and searches within the window. Click an
email for a quick preview. Each email has:

1. **✓ Read**, **🗄 Archive** and **🗑 Delete** (moves the thread to Gmail's
   Trash after you confirm). These change Gmail; an extra inbox asks Google
   once to allow changes.
2. **🏷 Tag** with that inbox's own Gmail labels (tap again to take one off).
3. **👤 Contact** to save the sender to Contacts.
4. **🔗 Workstream** to link the email to a project's workstream (✨ Suggest
   asks Claude). It then shows on that workstream's Email tile. Only a link
   record is kept.
5. **✍ Draft with AI**: Claude reads the thread and drafts a reply you can
   edit, rewrite and save as a Gmail draft, or **⏰ Schedule send** (below).
6. **🔍 Find more**: the latest emails from the same sender in a quick list.
7. **🖨 Print / PDF**: opens the whole thread in a print window; choose "Save
   as PDF" there for a file.
8. **📅 Add to calendar** when the email has a calendar invite: shows the
   event and adds it to your Google Calendar after you confirm.

Tick the box at the left of emails to pick several (the box above the list
picks them all). A bar then offers **✓ Mark read**, **🗄 Archive**, **🗑
Delete** and **🖨 Print / PDF** for all of them at once (printing puts each
thread on its own page).

There is no snooze here. Below the inbox, **📌 Digest updates, notifications
and follow-ups** folds open to the rest of the triage queue.

**📝 Drafts** lists your Gmail drafts from every inbox until they are sent,
each with **✏ Open in Gmail**, **⏰ Schedule send** and **📤 Send now** (after
you confirm). A scheduled draft shows when it will go.

**⏰ Scheduled** lists every scheduled email with its inbox, recipients and
time. Each has:

1. **Send automatically** on or off. On: Nexus sends the draft at that time.
   Off: nothing is sent; at that time you get a notification "✉ Time to send"
   with a link that opens the draft in Gmail, and you send it yourself.
2. **🕑 Change time**, **📤 Send now**, **✏ Open draft** and **✕ Cancel send**
   (the draft stays in Gmail).

An email that could not be sent says why, and you get a notification with a
link to the draft. Emails sent in the last 30 days fold away at the bottom.

How it sends: when you are signed in to sync, the server checks once a minute
and sends due drafts from their own inbox with the Google key it already keeps
for "Stay signed in" (so it works with Nexus closed). Without sync, the open
Nexus window sends them. Only drafts you scheduled with Send automatically on
are ever sent, and only within a day of their time (an older one is not sent
without asking). The schedule keeps only the draft's ids, subject, recipients
and time (table `scheduled_mail`); the email's text stays in Gmail.

**🧵 Tracked by project** holds the email chains tagged to projects or linked to
tasks, and the saved scans.

Speed: an email already read this session is kept in memory (never saved)
and fetched again only when Gmail says it changed, at most 8 at a time. Labels
are kept for 10 minutes. Coming back to the page or to a filter shows the last
list at once ("updating…") while the fresh one loads. With all inboxes shown,
fewer emails per inbox load first; **Load more** brings the rest.

The sidebar's **Email** item shows how many unread emails your inboxes got in
the same time window (checked quietly every 5 minutes, counted up to 500 per
inbox; only the number is kept, in memory). The Dashboard's Email triage shortcut opens the page.

### Triage page

The **Triage** page is one list of everything new that needs a decision:

- **Email** from the last 14 days, from **every connected inbox** whether or
  not a project uses it, that isn't tagged to a project or linked to a task
  yet. It's what matches a project's saved inbox scan (🔎) or comes from the
  people on a workstream's tasks (👥), plus anything else Gmail marks
  important or starred, or that's from one of your contacts (⭐). Promotions,
  social, updates and forums mail is left out. The most relevant come first:
  scan and people matches, then starred, important, contacts, unread, newer.
  Each inbox has a chip with its count, even when it's 0. The searches run
  quietly in the background, without a sign-in pop-up; press Refresh to look
  again.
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

✨ **Assistant** sits on the Dashboard inside the notifications card (click
it to unfold; the "Next 90 minutes" tile opens it too). It uses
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

### Meeting notetaker

🎙 **Meetings** (in the menu; turn it on or off in Settings → Meeting
notetaker) records a call and writes the notes.

- **Set up once:** sign in to Supabase sync, then paste an AssemblyAI API key
  (assemblyai.com, free credit to start) in Settings → Meeting notetaker. The
  key is checked with AssemblyAI and kept encrypted on the server in
  `meeting_keys`; the browser cannot read it. Summaries and to-dos also use
  the Claude key; without it you still get the transcript.
- **Join and record:** paste a Google Meet, Zoom or Teams link (or pick a call
  from today's Google Calendar) and press **Join**; the call opens in a new
  tab. Back in Nexus press **Record the meeting tab**, choose the call's tab
  and tick "Share tab audio". Your microphone is mixed in. This needs Chrome
  or Edge on a computer; on a phone or iPad, **Record with microphone** works
  for in-person meetings or a call on speaker. A red bar stays at the top of
  every page while recording; press Stop there or on the Meetings page.
- **Already have a recording?** Upload an audio or video file, or paste a
  link to one (it must open the file itself, such as a Zoom cloud recording
  download or Dropbox link, not a YouTube page).
- **What you get:** a transcript with speaker labels, a summary, key points
  and a to-do list. Tick the to-dos that are yours, pick a workstream and
  **Add tasks**; each task notes the meeting it came from.
- **Where it lives:** choose a project, workstream and task before or after
  recording. A workstream page has a Meetings tile, a task shows its meetings
  in its Context links section, and both have a button that starts new notes already
  filed there.
- **Privacy:** the audio passes through the `meetings` Edge Function to
  AssemblyAI and is not kept; only the transcript and notes are saved, in
  your planner's `meetings` table. Tell people before you record.
- There is no bot that joins calls on its own; Nexus records from your
  browser while you are in the call.

### Several inboxes (Gmail and Outlook.com)

Settings → **Email inboxes** → **Add a Gmail inbox** opens Google's account
chooser: pick another account and allow read-only Gmail. The `google-token`
Edge Function keeps that inbox signed in (its key encrypted in
`google_accounts`, never readable from the browser), so it works on every
device signed in to your planner account. It needs Supabase sign-in and the
`GOOGLE_CLIENT_SECRET` secret already used by "Keep me signed in".

**Add an Outlook.com inbox** signs in to an Outlook.com, Hotmail, Live or
Microsoft 365 mailbox with the Microsoft app ID already used for OneDrive
(Settings, or `VITE_MICROSOFT_CLIENT_ID`). The app registration must allow
personal Microsoft accounts, list this site as a single-page app redirect URI,
and have the delegated Microsoft Graph permissions `Mail.Read` (reading) plus
`Mail.ReadWrite` and `Mail.Send` (mark read, archive, delete, reply drafts,
send now), which Microsoft asks for the first time you use them. The sign-in
stays in this browser's MSAL storage (nothing goes to Supabase), so add an
Outlook inbox once on each device. Without a Microsoft app ID and in sample
mode it adds a sample inbox.

- Outlook inboxes work everywhere Gmail inboxes do: triage tabs and counts,
  project and workstream email tiles, search, preview, print, reply drafts,
  drafts, mark read, archive (to Archive) and delete (to Deleted Items). A
  conversation stands in for a Gmail thread. Searches are translated:
  `in:inbox`, `is:unread`, `is:starred` (flagged), `has:attachment`,
  `newer_than`, `after`/`before`, `category:primary` (Focused), `from:`,
  `to:`, `subject:` and words work; Gmail labels have no Outlook match and are
  skipped. Email text is read for display only and never stored.
- Nexus's server sends scheduled drafts through Gmail only, so a scheduled
  Outlook draft is always a reminder with a link: you press Send in Outlook
  (or **Send now** in Nexus).
- Every inbox name, in filters, tabs, badges and Settings, has a small mark
  for its service (Gmail or Outlook).

- Give each inbox a nickname and tick the projects that should read it, or
  use the **Inboxes** chips in a project's Style & setup. The main inbox is
  like any other: tick the projects that should read it. A project with no
  inbox assigned shows no email.
- A project's Email tile, header summary, task email search, workstream mail
  icons and triage search all the inboxes that project reads. Quick add and the
  Email page's saved filters search every inbox (with an Inbox picker).
- Once there is more than one inbox, each email shows a coloured badge for its
  inbox, and links open it in the right Gmail account.
- Wherever a list mixes inboxes (Triage on the Dashboard and its own page, a
  project's Email tile, a workstream's Email tile and new-mail pop-up, the Email
  page's chains and saved filters), it is split
  into one section per inbox, main first. Triage also gets Inbox chips to show
  one inbox at a time.
- **Filter by tag** is a dropdown with a column of tags for each inbox the
  list reads (Unread, Starred and that inbox's own Gmail labels). Tick any
  number; ticks in a column filter only that inbox, and an inbox with nothing
  ticked shows all its mail. Each email shows the tags from its own inbox.
- **Several scans per project or workstream.** On an Email tile, ＋ New scan
  adds a named scan; chips switch between them, and All scans shows
  everything any of them finds. Triage looks at every project scan, and each
  scan is its own chip on the Email page's Saved filters tab. Project
  templates carry their scans.
- **Workstreams** have the same inbox scan as projects on their Email tile:
  set up a scan (senders, words, labels, filters), filter by tag per inbox,
  ten a page, + Task and 📌. With no scan saved, it searches mail from the
  people on the workstream's tasks. A workstream can keep several named scans
  (＋ New scan): pick one from the chips above the list, or All scans to see
  everything any of them finds. Edit scan renames or changes the one shown;
  Delete scan removes it. Each scan also shows on the Email page's Saved
  filters tab.
- **✓ Read** on an unread email marks the thread read in Gmail. The first time,
  Google asks you to allow Nexus to change mail (for the main sign-in, and
  once for each extra inbox). Nexus sends email only when you schedule a draft
  with Send automatically on, or press Send now (see the Email page).
- **☀️ Today** is in the left menu on the web too (first item), like the
  phone's Today tab. Both open with today's calendar on top (your meetings,
  work blocks and slots; ← → to move a day, Week or Month to widen), then
  overdue, due today, follow-ups, routines and call-backs.
- **Today's plan** suggests work sessions to fill the day: 2-hour windows in
  your free time around meetings and anything already booked, each filled
  with your most urgent tasks (grouped by project where it can), until 8
  hours are planned. If meetings leave less than that inside work hours, it
  goes on to 7pm. Book a session, skip it, or book them all at once.
- The calendar's time line and entries are bigger and easier to read.
- On the calendar, entries at the same time sit **side by side**, time slots
  too. Time kept for a project or workstream has a **neon outline**, and work
  blocks booked inside it glow.
- **Drag any entry to move it**, to another time or day (on a phone, press and
  hold first). Moving a Google Calendar event asks before it changes Google;
  read-only calendars can't be moved.
- A routine's window has a **When** section: how often, an optional time,
  and which days. Weekly: pick weekdays. Monthly: days of the month (1st,
  15th, last…) or the nth weekday. Quarterly: start, end, or a date in one of
  the quarter's months. Yearly: a date.
- A routine is done each period: it shows in the calendar's Routines row,
  keeps a history, and each instance gets its own record file. (The old
  "work session plan" type is gone; such routines are now ordinary routines.
  Project work sessions are unchanged.)
- A routine has **steps**: a checklist you work through each time. Add, rename,
  reorder (drag or arrows) and delete them with "Edit steps". A step can hold
  fixed **instructions** shown every time, a **deliverable** (what it produces;
  attach a link or file name each time), **people** from Contacts with email
  and call links, and a **notes** box filled in each time. Each new period
  starts unticked; past ticks, notes and deliverables stay in the history.
- A step can **run with AI, Claude or ChatGPT** (Edit steps → "Inputs → Output" → "+ Set inputs and output"):
  1. **Inputs**: an earlier step's result, a website (one that needs a login
     is read through the desktop login helper, read-only), a web search, a
     project file, files you add each run, notes, the step's people, or the
     task's notes.
  2. **What to do**: find information, get data, summarise or compare, fill a
     template, or check against last time, plus notes in your own words.
  3. **Output**: text for the next step, Markdown, an HTML page, an Excel
     workbook (new, this period's record, or a filled template), or a Word
     document (new, or a template with {placeholders} filled in), or a PDF
     (new, laid out from the model's Markdown, or a PDF form with its boxes
     filled in; the fields stay editable).
  4. **Model**: Default (set in Settings → AI model and usage), or one for
     this step: Claude Opus 5.5 (balanced), Sonnet 5.5 (faster, cheaper),
     Haiku 5.5 (fastest, cheapest), Fable 5.2 (most capable, priciest), or a
     ChatGPT model (the list comes from your OpenAI key). ChatGPT can search
     the web but can't open a web address directly, so it looks pages up
     instead; signed-in sites and PDFs work with both.
  The steps header switches between **List** and **Diagram**. The diagram
  shows the steps as boxes, left to right, with arrows where one step's
  result feeds another: drag a box to reorder (links that would run
  backwards are removed), drag from a box's right dot to a later box to pass
  its result on, click a link to remove it, and Run from a box.
  "▶ Run" opens the run window, where you can change the model for this run
  before pressing ▶ Run; "▶ Run all" does the same for the first step, then
  runs the following automated steps in order and stops at the next manual
  one. The step shows which model last ran it. Every result is shown for checking and editing
  before anything is written. Files are saved in the routine's record folder,
  named with the period, and listed under the task's All attachments. The
  planner keeps only each file's location and a short run log (when, which
  sources by name, which file); the result text stays in this browser.
- **ChatGPT key and AI spend.** Settings → **ChatGPT (OpenAI API)** takes an
  OpenAI API key (kept in this browser only, like the Claude key; requests
  ask OpenAI not to store them). Every Claude or ChatGPT call Nexus makes is
  saved as a record (table `ai_calls`, synced when signed in): when, the
  model, what used it (automated step, routine prompt, worksheet fill, email
  reply, status report…), the routine, step, task and project it was for,
  the tokens by kind (uncached input, cache writes, cache reads, output),
  web searches, and a cost estimated at list prices. No prompt or reply text
  is kept. **Actions** at the top shows this month's spend; its **AI spend**
  link opens the full page:
  1. Month picker, Claude / ChatGPT filter, and Export CSV of every call.
  2. Totals: cost (against the month before), daily average and month-end
     pace, calls and web searches, input tokens split by cache use with the
     cache hit rate, output tokens.
  3. Cost or tokens per day as stacked bars, grouped by model, what used it,
     project, routine, token type or provider (hover a day for its split).
  4. A table for the same grouping, and the list of calls.
  Each automated step run also logs its calls, tokens and cost in the step's
  history. Neither Anthropic nor OpenAI lets an app read the credit left:
  the balance is at console.anthropic.com and platform.openai.com.
- **Now page** (first in the menu): one place to work on what is current.
  It leads with what you started most recently, then what is scheduled now,
  in progress, or due today, with a picker to switch. The top bar has the
  routine ring, the clock (Start, Pause, Done) and steps done. The main column
  has the steps (with Run and Run all) or the task's checklist, and the notes.
  Folding side panels show the workstream (open and done counts, next due,
  other routines), contacts with email and call buttons, related tasks
  (workstream, or the whole project), files and references, and linked
  emails. Start on any task or routine makes it lead; the routine card has a
  "Now ↗" button, and the dashboard's Now tile links here. Phone: one column.
- A routine task shows this period's steps at the top of its page, and the
  routine ring's tooltip shows steps done.
- **Start** stamps when work began and starts the clock; **Pause** and
  **Resume** add stretches of work; **Done** stamps the end and fills in the
  hours from the log (you can still change them). The history shows steps done
  and when each one started.
- A routine can have an Excel **template**. Starting an instance copies
  it into the project's folder, under "Routines/<routine name>" by default,
  as "<routine> <period>.xlsx", and links it to that instance. With no
  template, the worksheet (or a simple log sheet) is used. Only the file's
  location is stored in the planner.
- A routine can keep its **websites** (mark the ones that need a login) and
  instructions for what goes in its record. **Fill with Claude** on an
  instance has Claude read the open websites plus statements, exports or
  pasted text you add, and propose values for the record's cells. You check
  and edit them, then they are written into that instance's Excel record,
  keeping the template's layout (formula cells are left alone). The planner
  never signs in to sites or stores passwords: for sites behind a login,
  download the statement, or copy the ready-made task to a browser agent
  (such as Claude in Chrome) that works in your own signed-in browser, and
  paste its reply back.
- In the **Nexus desktop app**, a login helper can sign in to a routine's
  websites for Fill with Claude. Logins are typed into the app's own window
  and kept encrypted in the computer's keychain, never in the planner or
  Supabase. The helper only opens and reads pages on that site; if the site
  asks for a code, its window appears for you to finish. See desktop/README.md.
- Calendars show routines in a **Routines row** of their own under the day
  headers (and as chips in Month view). Done ones are ticked; click one to
  open it.
- **Click empty time to add an entry** (drag down to set its length): a work
  block (a new task booked there), an event on one of your Google calendars,
  or a repeating time slot.

- **Dashboard sections start collapsed**, each showing a picture summary:
  review steps, today's progress ring and booked hours, notifications by
  day, shortcut counts, projects by open tasks and freshness, routines due
  and missed, and triage by type. Click a summary (or its title) to open the
  full section; each remembers whether you left it open.
- The **Dashboard** has a row of links to every section at the top (it
  stays in view as you scroll); a link opens a folded section and jumps to
  it. **Weekly review** now sits first.
- Project and workstream email rows show the subject, sender, date and a
  two-line snippet first, with the buttons on their own line below.
  **👁 Preview** reads the message right there (each message in the thread,
  without quoted text); it isn't stored and doesn't mark the email read.
  HTML emails render as designed, safely: the HTML is cleaned (no scripts,
  forms, frames or event handlers), shown in a sandboxed frame that can't run
  scripts or navigate the planner, with a strict Content-Security-Policy.
  Remote images (and remote CSS) are held back to stop open-tracking until you
  click **Show images**; **Plain text** switches to the text version.
  The Email page's Saved filters list uses the same layout.
- A tab left open checks every 10 minutes (and when you come back to it)
  for a newer version of Nexus, and offers a **Reload** button.
- **Email inboxes** a project uses are set in its header's **Style & setup**,
  or from a workstream's header with **✉ Inboxes** (shared with its whole
  project). The project's email tiles show which inboxes they search.
- **Workstreams board zoom**: − / + (or the slider) above a project's
  Workstreams tile zooms the columns in and out; the scrollbar sits above the
  columns. Zoom out to 65% or tap **▤ Overview** and each workstream becomes a
  summary card: progress bar, done count, hours left, what's in progress and
  what's next. **▦ Full view** goes back. The zoom is remembered per device.
- **👁 Preview** on a workstream's documents (References and Files tiles):
  images, PDFs, text files and Google Docs open inline. Documents attached
  as a task's output are listed there too, under "Documents made for its
  tasks".
- In the left menu, collapsing a parent project (▾) also folds its
  sub-projects under it; expanding brings them back.
- **✍ Reply** on an email reads the whole thread and has Claude draft a reply
  under it. Edit it, ask for a change (shorter, say no politely, suggest a
  day) with Rewrite, then Save as Gmail draft: it lands in that thread for you
  to send. In a task, **✍ Draft reply** does the same for the task's linked
  email, using the task and its notes as background (with no linked email,
  Draft email still opens a new Gmail message).
- **📅 7d, 30d, 60d, 90d, All** above each email list limits it to recent
  mail. The choice is remembered on this device.
- **🔍 From** on an email shows every email from that sender in the same list;
  ✕ Back to the list returns to the scan or filter.
- **🗄 Archive** takes a thread out of the inbox in Gmail (it stays in All
  Mail).
- **☑ Pick emails** puts a checkbox on each row. Archive the picked emails in
  one go, or **✍ Draft replies**: add an optional note on what the replies
  should say, and Claude (your key from Settings) writes a reply to each. Each
  reply is saved as a draft in its own Gmail thread for you to check and send.
  Nexus reads the thread only to write the reply, keeps nothing, and never
  sends.
- **Remove** disconnects the inbox at Google and takes it off its projects.
  Nicknames and colours are kept per device.

### Media & feeds

**Media & feeds** in the menu (it was Utilities) has three tabs. The menu shows
how many new episodes are waiting.

- **New episodes:** what came out on the channels, shows and feeds you follow,
  grouped by day. Filter by YouTube, Spotify, podcasts or RSS, show New, All or
  Saved, ☆ to keep one, mark one or all seen, and **Check now**. Sources are
  checked 15 seconds after the planner opens and then every hour (each source
  at most every 3 hours). The first check of a new source marks only up to
  three episodes from the last week as new. The 40 newest per source are kept.
- **Following:** search YouTube channels, Spotify shows or podcasts and follow
  them, or paste any RSS or Atom address. **Sync subscriptions** follows the
  channels your Google account subscribes to on YouTube (it uses the Google
  sign-in). **Connect Spotify** follows the shows saved in your Spotify library:
  add the planner's address (for the web app,
  `https://kaboom82ash.github.io/Nexus/`) as a Redirect URI in your Spotify
  developer app first; the tab shows the exact address. The Spotify sign-in is
  kept only in this browser. Each source can be checked, muted or unfollowed;
  unfollowing keeps the episodes you saved.
- **Likes and saved episodes:** **Sync subscriptions & likes** also brings in up
  to 200 videos you liked on YouTube, and **Sync shows & saved** up to 200
  episodes saved to Your Episodes on Spotify. They arrive under ★ Saved
  (already marked seen), held by a "Liked on YouTube" or "Saved on Spotify"
  entry in Following, which can be assigned to a project like any source.
  YouTube doesn't share Watch Later through its API. A Spotify connection made
  before this change needs Disconnect and Connect again for saved episodes.
- **Subscriber counts:** YouTube channel tiles, search results and episodes
  show the channel's subscriber count (YouTube rounds it; hidden counts show
  nothing). Counts refresh on every YouTube sync (migration 0040). Spotify,
  podcasts and RSS don't publish a follower count.
- **Research:** the video & podcast research workflow below.

**Projects:** each followed source has an **＋ Assign to project** chip. Pick a
project, then optionally a workstream and a task (picking a task fills in its
workstream). Both tabs filter by project, then workstream and task, or show
only unassigned sources. Following sorts by source and name, latest episode,
most new, recently followed or project. New episodes sorts newest or oldest
first (grouped by day), by channel or show, or by project (grouped by
project, workstream and task), and each episode shows its project. Filters
and sort orders are kept in this browser. Deleting a project, workstream or
task leaves its sources followed, just unassigned (migration 0039).

Followed sources and episodes sync between devices (tables `media_subs` and
`media_episodes`, migration 0038). Only public titles, links, dates and short
descriptions are stored. Feeds are read through the `media` Edge Function,
which accepts only public web addresses.

### Daily digest

**Digest** in the menu lays out a day as a newspaper page: the hours worked,
tasks done, routines, documents and AI spend; a lead story on the project you
spent the most time on (with its header image); and an **In brief** column
that starts with the day's newsletters, then your other work, routines and
meetings. Below come documents produced (task and routine outputs) and new
episodes from your feeds, and at the bottom the weather, the sky (moon phase,
the Sun's and planets' signs, close line-ups, retrogrades, evening and dawn
planets, all worked out on the device), and Wikipedia's picture of the day,
news and on this day.

**Newsletters:** under ⚙, pick the Gmail labels to use in each inbox. Emails
from that day with a picked label show at the top of In brief with their
sender, subject and a picture, and no summary. The picture is the first real
image in the email (tracking pixels, logos and icons are skipped), or else the
share picture of the first article the email links to (looked up through the
`media` Edge Function). The email is read for this and not stored. Until you
pick labels, the label `newsletters` is used in every inbox.

Each story has **Mark read**, and **Mark all read** covers the page. Step back
through earlier days with ‹ ›. **Save digest** keeps the day's edition (table
`digests`, migration 0038); reopen it from the saved digests list. A saved
digest keeps only the sender, subject and link of a newsletter, never its text
or picture. With a Claude key, **✨ Write it up** writes the headlines and a
front-page paragraph from your planner facts only (no email text). Set your
town for the weather under ⚙. Label picks and your town stay in this browser.
🖨 prints the page.

### Video & podcast research

The **Research** tab of Media & feeds is a four-step workflow:

1. **Search** YouTube (sort by best match, most viewed, top rated or newest;
   limit by release date and length) or Spotify, or paste a list of links.
2. **Filter and pick:** each result shows views, likes, how long ago it came
   out, its length and a short description. Filter by minimum views or likes
   and how recent, order by views, likes, like ratio or newest, then tick what
   you want. Spotify shares no plays or likes, so episodes filter by date only.
3. **Summarize with AI:** optionally say what you want from them; each pick
   is summarized from its captions or audio when possible (labelled), and
   several can be combined into one brief.
4. **Follow-ups and save:** choose a project (and optionally a workstream or
   task). **Suggest follow-up tasks** proposes next actions, each placed in a
   workstream (or a new one, marked "new"), with priority and an estimate; edit
   and **Add N tasks**. **Save summaries** keeps them on the task, or in the
   workstream's or project's references.

The workflow stays where you left it if you switch pages. Setup is the same as
for Videos & podcasts on a task below.

### Videos & podcasts on a task

Open a task, scroll to Context links and unfold **🎬 Videos & podcasts**.

- **Find:** switch between YouTube and Spotify and search. On Spotify, a show
  in the results lists its latest episodes. Or unfold **Paste a list of
  links**: YouTube videos or a playlist, Spotify episodes or a show, one per
  line.
- **Summarize:** tick one or many and press **Summarize N selected**. They
  run one after another with progress and a Stop button. With two or more,
  **Also one combined summary** adds a joint brief to the task's notes.
- **What each summary is based on** (shown on it):
  1. a YouTube video's captions, when it has any;
  2. a podcast episode's audio, found in the show's public RSS feed and
     transcribed with your AssemblyAI key (tick "Transcribe episode audio";
     this uses AssemblyAI credit and takes a few minutes per episode);
  3. otherwise the description or show notes plus a web search, marked in
     amber so you know it did not hear the content itself.
- Each summary stays on the task (summary, key points with timestamps, link)
  with **Add to notes**, **Summarize again** and **Remove**. The transcript
  is not kept.
- **Set up:** needs the Claude key and Supabase sign-in. YouTube search uses
  your Google sign-in: the first search asks once for YouTube permission, and
  the YouTube Data API v3 must be turned on in the same Google Cloud project
  as the app's sign-in. Spotify search needs a free Spotify developer app:
  put its client ID and secret in Supabase → Edge Functions → Secrets as
  `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`. The `media` Edge Function
  does the caption, Spotify and feed lookups.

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

```
src/
  App.tsx        # header (Google chips, Actions menu) + the planner
  components/    # sign-in gate, passcode gate, Google bar, Actions menu, settings, diagnostics, Modal
  lib/           # Supabase, Gmail + Calendar OAuth clients, push, native (iPhone) helpers, prefs sync
  planner/       # the planner: store, sync, views and components
```

`lib/calendar.ts` is built on `lib/gmail.ts`'s OAuth layer rather than its own:
`requestScopeToken` shares the client id, the GIS loader and the token cache,
and `requestScopes` gets one token for several scopes and files it under each,
so adding a Google API is a REST client, not a second sign-in.

## iPhone app

`ios/` is a native iPhone app with the whole site inside it, planner included.
See [`ios/README.md`](ios/README.md) for installing and signing in.
