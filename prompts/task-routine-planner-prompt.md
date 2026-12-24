PROMPT: TASK PLANNER AND ROUTINE PLANNER

Build me a task planner and routine planner. The layout and organization must follow my Evernote "Master Task List" template (attached as Master_Task_List_2.html). Read that file first and keep its feel: a dense, scannable one-page master list, not a sparse project-management tool.


1. WHAT THE TEMPLATE ALREADY DOES (keep all of this)

- A left-hand list of areas (Income/Job Search, Certifications, GD, 3D Printing, Crypto, Consulting, EMBA, Parenting, Health, Finances, Home, Taxes, Travel, Hobbies, Call Back and so on). Each area becomes a PROJECT.
- Inside each area, table columns of checklists (for example GD has Sales, Products, App, Events, Email Templates, Orders, Analytics). Each column becomes a WORKSTREAM inside that project.
- Each checklist line is a TASK, with a checkbox, and sometimes a date prefix like "8-20-26: Mailchimp" meaning a follow-up date.
- A "THIS WEEK" column per area that pulls the tasks I'm focused on now.
- A "CALL BACK" list of people to follow up with.
- A routine grid with columns MONTHLY / WEEKLY / DAILY and rows PLANNING / CORE (for example Calendar Plotting, Goal Setting per Project, Punch List Update, Weekly Email Routine, Daily Email Routine/Drafts, News, Family Time, Me Time). This becomes the ROUTINE PLANNER.

Write an importer that reads the Evernote HTML export (en-todolist, en-todo checkboxes with data-checked, table columns, task elements with data-due and data-flag) and turns it into Projects > Workstreams > Tasks, keeping completed state, due dates and flags. A leading "M-D-YY:" in a task becomes its due or follow-up date and is removed from the title.


2. DATA MODEL

Project: name, colour, icon, goal, status (active / paused / done), weekly hour budget, routine sessions (see section 5), key info (free-form notes, links, account numbers I choose to keep, key dates), and file sources: a local desktop folder, a OneDrive folder and/or a Google Drive folder (see section 4b).
Workstream: belongs to one project; name, order, optional default contacts.
Task: title, project, workstream, estimated hours (default 0.5), priority (high / med / low), status (todo / in progress / waiting / done), due date, follow-up date, "this week" flag, starred flag, notes, subtasks (checklist), recurrence (none / daily / weekly / monthly / custom), and linked items (contacts, email threads, files, calendar events, URLs).
Contact: name, emails, phone, company, role, notes, linked projects and tasks, last-contacted date (from Gmail).
Linked item: type (email thread / file / event / URL), external id, title, snippet, link to open it in Gmail / Drive / Calendar.
Routine session: project, weekday(s), start time, length, cadence (daily / weekly / monthly), label (e.g. "GD Sales block").
Scheduled block: task, start, end, source (auto / manual / pinned).

Move a task between workstreams and projects by drag and drop. Workstreams can be added to any project at any time, and a workstream can be moved to a different project with all its tasks.


3. QUICK ADD (most important; must be faster than typing in Evernote)

- A global quick-add bar opened with a keyboard shortcut (Ctrl/Cmd+K, or "n") from any view.
- One-line syntax, parsed live with a preview chip for each token:
  Call Miron dealer @GD /Sales ~1.5h !high ^fri +John Smith *week
  @ = project, / = workstream (created on the fly if new), ~ = estimate (15m, 1h, 1.5h), ! = priority, ^ = due date (today, tomorrow, fri, 8/20, next week), + = contact, *week = put in This Week, #recur = weekly / daily / monthly.
- Autocomplete for projects, workstreams and contacts while typing.
- An inline "+ add task" row at the bottom of every workstream column, where Enter adds and keeps focus for the next one.
- Bulk paste: paste several lines and each becomes a task in the current workstream (the M-D-YY: prefix rule applies).
- "Add from email": search Gmail, pick a thread, and create a task with the thread already linked, the sender added as a contact, and the subject as the title.


4. RELATED CONTEXT PER TASK (contacts, files, email, calendar)

Each task opens a side panel with tabs:
- Emails: linked Gmail threads with subject, last message date and snippet, plus "suggested" threads found by searching the task title, project name and linked contacts' addresses. One click links or unlinks. Opening a thread goes to Gmail.
- Contacts: linked people, their recent email exchanges and next meeting with them. Quick action to draft a follow-up email (opens a Gmail draft; never sends automatically).
- Files: Google Drive files linked through a search box or picker, plus attachments from the linked email threads. Show file name, type and last modified.
- Calendar: past and upcoming Google Calendar events that match the task's contacts or keywords, and the task's own scheduled work blocks.
- Notes and activity: free notes and an automatic log (created, rescheduled, linked email, completed).
A project page rolls all of this up: every contact, file, thread and event across its tasks.

Google integration: use OAuth in the browser. Start with read-only scopes (gmail.readonly, calendar.readonly, drive.readonly, contacts.readonly). Ask for write scopes (calendar.events to create work blocks, gmail.compose for drafts) only when I first use a feature that needs them, and confirm before writing anything to my calendar or mailbox. Cache what was fetched so the app is usable offline, and work in sample-data mode when no Google client ID is set.


4b. PROJECT FILES (desktop folder, OneDrive, Google Drive)

Every project already has its own files folder on my desktop with the information I need. The planner must give me one-click access to it.
- Project settings has a "Files" section where I connect up to three sources: a local folder, a OneDrive folder and a Google Drive folder.
- Local folder: in the browser, use the File System Access API (Chrome / Edge "choose folder") and remember the folder handle in IndexedDB so I only grant it once per folder. In the desktop (Electron) version, store the folder path, list it with Node, and add "Open folder" (opens it in Explorer / Finder) and "Open file" (opens in its default app).
- OneDrive: sign in with Microsoft (MSAL, Microsoft Graph, Files.Read scope, read-only), pick a folder, list its contents and open files in OneDrive on the web.
- Google Drive: reuse the Google sign-in (drive.readonly), pick a folder, list and open files.
- The project dashboard shows one merged file list from all connected sources with a source badge, name, type icon, size and last modified, plus search, sort by recent, and a "Pinned" row for the files I use most.
- Any file can be linked to a task with one click (drag a file onto a task, or "link to task").
- Show a small preview where possible (images, PDFs, text) and open everything else in its normal app.
- File contents are never copied into the database. Only the file reference is saved (source, path or id, name, last modified).


5. ROUTINE PLANNER

- Rebuild the template's grid: columns Daily / Weekly / Monthly, rows Planning / Core, each cell a list of routine items I can tick off for the current period. Ticks reset each day / week / month and keep a streak count.
- Per-project routine work sessions: for each project I set recurring blocks, e.g. GD: Mon, Wed, Fri 9:00 to 11:00; Job Search: Tue, Thu 13:00 to 15:00; EMBA: Sat 10:00 to 12:00. These are the time that project's tasks get scheduled into.
- Fixed personal routines (Family Time, Me Time, Workout, Daily Email Routine) are blocks the scheduler never fills with project work.
- Show each project's weekly hour budget against hours of sessions set and hours of open estimated work, so I can see when a project is over- or under-allocated.
- Optionally publish the routine sessions to Google Calendar as recurring events on a separate "Planner" calendar (only after I confirm).


6. TASK CALENDAR VIEW (scheduling by estimated hours)

- Day, week and month views. Week is the default.
- Layers shown together: my real Google Calendar events (greyed, busy), routine sessions (tinted with the project colour) and scheduled task blocks (solid project colour).
- Auto-schedule ("Plan my week" button):
  1. Take open tasks, ordered by due date, then priority, then "this week" flag, then age.
  2. Place each task into the next free time in its own project's routine sessions, skipping anything busy on Google Calendar.
  3. Split tasks longer than the free gap across several sessions (minimum chunk 30 minutes, configurable).
  4. If a task cannot fit before its due date, flag it red and list it in an "Overbooked" tray with the shortfall in hours.
  5. Tasks with no project session left can fall into general free time inside working hours (setting), shown with a dashed border.
  Pinned or manually placed blocks are never moved by auto-schedule.
- Drag a task from the list onto the calendar to schedule it by hand; drag the edge of a block to change its length (which updates the estimate if I choose); drag between days to reschedule.
- A capacity bar per day and per week: scheduled hours against available hours.
- Completing a task frees its remaining blocks. Unfinished blocks in the past roll forward on the next "Plan my week".


7. VIEWS

- Master List: the template-style page with all projects, workstream columns and checklists, and a collapsible sidebar of projects. Filters: this week, overdue, waiting, by contact, by priority.
- Project Dashboard (one per project, the main working screen): see section 7b.
- Today: today's calendar blocks, due and overdue tasks, today's routine checklist and Call Back list.
- This Week: everything flagged for the week grouped by project, with total estimated hours against available session hours.
- Calendar: section 6.
- Routines: section 5.
- Contacts: everyone linked to any task, with open tasks per person and the last time we emailed.


7b. PROJECT DASHBOARD

Opening a project shows a single dashboard page with tiles I can rearrange and hide:
- Header: project name, colour, status, goal, and a progress bar (tasks done / total, hours done / estimated).
- Quick add box already scoped to this project.
- Workstreams board: one column per workstream with its tasks; drag to reorder or move.
- This Week and Overdue for this project.
- Next work sessions: the upcoming routine sessions and the tasks scheduled into them, with hours booked against hours available.
- Files: the merged desktop / OneDrive / Google Drive list from section 4b, with pinned files on top and an "Open folder" button.
- Recent emails: latest Gmail threads matching the project's contacts, labels or keywords (a saved Gmail search per project), with one-click "make task".
- Contacts: people linked to the project, with last contact date and open tasks each.
- Upcoming events from Google Calendar that relate to the project.
- Key info: a notes panel for reference details (account numbers I choose to keep, addresses, links, decisions).
- Activity: recent changes across the project.
A Home dashboard lists all projects as cards (progress, hours this week, next session, overdue count) so I can jump into any project in one click.


7c. EASE OF USE (top priority)

- Everything important is reachable in one or two clicks; no setup is required before I can start adding tasks.
- Big, clear buttons and plain labels; no jargon. Empty states tell me what to do next ("Add your first workstream").
- Inline editing everywhere: click a title, estimate or date to change it in place. No separate edit forms unless needed.
- Drag and drop for tasks, workstreams, files and calendar blocks.
- Undo for every change (toast with "Undo" for 10 seconds).
- A first-run wizard: import my Evernote list, connect Google, pick each project's desktop folder, set routine sessions. Every step can be skipped.
- Works well on desktop and phone; on the phone it shows Today, quick add and checklists first.


8. TECHNICAL REQUIREMENTS

- Persist everything in Supabase (Postgres):
  - Tables: projects, workstreams, tasks, subtasks, contacts, task_contacts, linked_items (email / file / event / URL references), project_file_sources, routine_sessions, routine_items, routine_checks, scheduled_blocks, activity_log. Every row has id (uuid), user_id, created_at, updated_at.
  - Supabase Auth with Google sign-in; Row Level Security on every table so each user only sees rows where user_id = auth.uid().
  - Supply the SQL migration file (tables, indexes, foreign keys, RLS policies) and a seed from the Evernote import.
  - The front end uses only the Supabase URL and anon (publishable) key from settings or environment variables. Never put the service-role key in the app.
  - Realtime subscriptions so changes on my phone show on my desktop without refresh.
  - Offline first: keep a local cache in IndexedDB, queue changes while offline, and sync when back online (last write wins per field, with updated_at).
  - Google, Microsoft and local folder access tokens stay in the browser and are never stored in Supabase.
- Export and import of the whole planner as JSON, and export of a week to .ics.
- If built inside my Nexus dashboard repo: React plus TypeScript plus Vite, reuse the existing Gmail OAuth client and global settings, add the planner as its own tab, and add small widgets for the dashboard grid (Today's Tasks, This Week hours, Next Work Session, Call Back list) registered in src/widgets/registry.ts.
- Fast with 1,000+ tasks; keyboard-first (j/k to move, x to complete, e to edit, s to schedule, / to search).
- Light and dark mode; readable on a phone for checking off tasks.
- No data leaves the browser except to my own Supabase project and to the Google and Microsoft APIs I authorised.


9. DONE MEANS

- Importing my Master Task List HTML gives me every area as a project, every column as a workstream and every checkbox as a task with its done state and dates.
- I can add a task with project, workstream, estimate, due date and contact in one typed line in under 5 seconds.
- A task shows its linked emails, contacts, files and events, and suggests related ones from Gmail, Drive and Calendar.
- "Plan my week" fills each project's routine sessions with tasks by estimated hours, avoids my real meetings, and lists what doesn't fit.
- The Daily / Weekly / Monthly routine grid works and resets each period.
- Everything is saved in Supabase, syncs between devices, survives going offline, and can be exported and imported.
- Each project has a dashboard showing its tasks, sessions, emails, contacts, events and a merged file list from its desktop folder, OneDrive and Google Drive, with one-click open.

Start by showing me the Supabase schema and the quick-add syntax, then build the Master List and importer, then quick add, then the project dashboards and file sources, then the calendar and scheduler, then the Gmail / Calendar / Drive / OneDrive links.
