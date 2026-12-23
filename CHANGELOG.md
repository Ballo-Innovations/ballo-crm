# Changelog

All notable changes to BalloCRM are documented here. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Every merged PR should add an entry
under `[Unreleased]` in the relevant section (Added / Changed / Fixed / Removed) - see
`CONTRIBUTING.md`.

## [Unreleased]

### Changed

- Products, Sheets (page review): how much of each sheet is written shows as a small bar with a
  short label ("3 of 8 written") instead of a black pill on every row, and the people who write
  sheets get a "Write the rest" button on each unfinished one that opens it straight in the
  editor. One line under the tabs says what the sheets are for next to Catalogue and prices, and
  the count reads "11 products: 8 fully written, 3 to finish", all in the organisation's words.
- Payments and Invoices (page review): a figure with nothing to show no longer reads K0 or
  "from 0". The figures that have data stay, and one note in the rest of the row says the others
  in words ("Nothing else due this month, nothing overdue and nothing waiting for approval on a
  phone.") with the next date something is due and a button to open it, or the next useful
  step. On first use the figures make way for the empty state.
- Automations (page review): each rule reads with its own number of days ("A subscription renews
  within 90 days", not "N days") and in the organisation's words ("A journey has had no activity
  for 21 days"). Every row has an on/off switch, saved at once and audited like the one in the
  drawer. Below the list, ready-made rules for the organisation's pack (its own first, then
  general ones in its words; contract and renewal ones only while Contracts is on) are each added
  in one click, switched off, with Switch on in the toast, or all at once.
- Platform console (page review): the organisations list filters by status (as the console
  shows it, so "Trial ended" and "Payment overdue" are their own) and by plan, has a "Trial ends
  this week" view (running trials that end within seven days, soonest first, with the days
  left), and hides organisations that look like tests unless "Show test organisations" is on. A
  test is an organisation with "test" as a word of its own in its name or slug ("Walk Test 390
  Agro", "kabwe-valley-university-test-2"; never "Testimony Church" or BalloCRM's own). Each row
  has its own menu (open, extend the trial, change the plan, suspend or reactivate), offering
  only what applies and running the same audited commands as the drawer.
- Record type lists such as Sites (page review), for every record type: a field with a fixed set
  of answers (a site's Status) reads as a pill, Linked to shows the linked record's avatar next
  to its name, and a column no row on the page has filled in (Address today, or Linked to when
  nothing is linked) is left out, with the next field taking its place.

### Fixed

- Brutus limits: when Brutus refuses a call (429 rate limit, 403 at the daily spend ceiling, or
  402), BalloCRM now stops calling it for a while instead of asking again on every page view and
  every warm-up row: for the time Brutus asks in Retry-After after a 429 (30 seconds when it
  gives none, five minutes at most) and for ten minutes after the other two. Calls in that time
  get the same refusal back without a request, so every screen shows the same template or
  rule-based answer as before. The pause is per API key, in memory, ends early on a success, and
  one log line says when and why it started (`src/lib/brutus-transport.ts`).
- Insights and the Sales dashboard keep the page's other choices when one form or filter is
  used: showing the win rates for other dates kept the calibration dates and the severity
  filter, and the other way round, the severity pills kept both cards' dates, and the funnel's
  filters and figures kept the team picked. Before, each dropped everything but its own. A date
  field also shows the date the page is showing after a link changes it, instead of the one
  picked before.
- Sales dashboard funnel: the sector filter filters by the organisation's own sectors. Only the
  standard keys were accepted, so picking a sector an organisation added (or any of a school's,
  church's or NGO's) showed every record and the filter jumped back to "Any sector". It now
  offers the organisation's whole list in its order, archived ones marked as on the other list
  filters, under the organisation's word ("Section" for a school, "Any section").
- Accounts: lime is no longer a status. The engagement bar in the list and the engagement ring on
  the cards stay ink whatever the score (they turned lime from 75), and an onboarding account's
  lifecycle dot is an ink ring (live accounts keep the solid dot) instead of a lime dot, on the
  list cards and the account page, in light and dark.
- Contracts and Accounts: one lime element per card. The highlighted total's icon (Live annual
  value, Total ARR) is ink, so the lime New button below it is the card's one strong element;
  before, both were lime side by side.
- Reports, Insights and the Sales dashboard speak the organisation's words. Report sources,
  columns, the summary under a question, the examples and the CSV headers use its own nouns
  ("Admissions", "Family"), and asking in those words ("enquiries by status", "admissions by
  family") reads the right source and field. The Insights description, briefing and feed name
  its records ("by the family it concerns", "in open admissions") and leave contracts out while
  they are switched off, and the Sales key figures read "Enquiry to won, 11 of 120 admissions"
  instead of "deals".
- Lint runs clean again: the dashboards queries no longer import `accountReadFilter`, which
  they stopped using.
- Leads toolbar in two deliberate rows. The filters take the first row whole (search, Filters
  and Everyone, Mine, Unassigned together, the count at its end) and the sort, List | Board,
  Export, Call list, Import CSV and Add lead follow on the second, at the right. Before, at
  1440 with the sidebar open the buttons sat beside the filters and squeezed them onto three
  rows, and on the board "21 of 21" floated mid-toolbar. On a phone the board's jump pills (New,
  Contacted, Qualified, Nurture) wrap instead of scrolling out of sight under Closed, which now
  has its own line.
- Invoices: the figures say what they count, "Owed on 1 sent invoice" and "Overdue on 3
  invoices", instead of "Owed on 1 sent" and "Overdue on 3".
- Platform console: an organisation on a trial reads "Trialling", in UK spelling like the rest
  of the app, in its status pill, the status filter and the line above the table.
- Pipeline (page review walk, 17 Dec 2026): the board keeps its height under the new Kit
  library tab. Main | Renewals starts the board's search row, with Export CSV (as an icon) and
  Board | List at its end, as on Accounts; the empty board and the error state still show the
  switch. A battlecard named on no open deal reads "Not named on an open opportunity" (in the
  organisation's word) instead of "In 0 opportunities now".

- Campaigns (page review): six equal stat pills, an unexplained "Held back 2", tall cards, Stop
  with no question or undo, Disqualify as the only follow-up, and B2B words on every
  organisation. Follow-up calls and Disqualify leave out people who opted out.

- A second reply to a campaign no longer counts as a reply to an older campaign the person got
  before it, and a STOP no longer counts as a reply.

- Products: the Sheets, Catalogue and prices and Unanswered questions tabs show again. On a long
  page the tab bar was squeezed to a thin line, so the other two views could not be reached.
- Switches that are off are visible again on grey rows (Automations): the off track now uses
  the kit's colour for unchecked controls instead of the row's own grey.
- Automations on a phone: a rule's name, its trigger and what it does wrap instead of being cut
  off ("Create a ta...").
- Leads on a phone: Call list and Import CSV are round icon buttons, named on hover and to
  screen readers, so the buttons above the list take two rows instead of three.
- Leads: the managers' morning email links "waiting for review" to `/leads?view=suggested`, the
  Suggested tab, instead of `?view=review`, which opened the plain list.
- The default error message no longer has a long dash ("Your data is safe. Try again in a
  moment."), and neither does the sample contract on `/kit`.
- The leads table no longer runs 52px past its card (the Age column was cut off), shows each
  lead's grade and reply-by time, and fits several leads on a phone screen instead of one and a
  half. Changing a filter or closing a lead kept the team picked and the layout instead of
  dropping them.
- Sales dashboard (page review): a second pipeline's stages no longer sit at K0 for people with
  no deal in it, and its stages no longer run on from Negotiate in the conversion funnel. Pipeline
  by stage and the conversion funnel show the pipelines with deals in view, each under its own
  name when there is more than one, each funnel ending in won under that pipeline's name; lead to
  won adds them up. The funnel by date range follows one pipeline, the main one unless another is
  picked (a new Pipeline choice when there are several), and its dates read "15 Dec 2025".
- Today's list (page review): "Lewis Chanda" no longer shows twice under People to contact. The
  demo had two contacts with one name; every demo contact now has a name of their own and none
  shares a user's name (a fresh seed shows it). A person entered twice, with the same name and
  the same phone or the same name on the same account, is now one row.
- A call or meeting summary that had already been written for the same words is shown again
  instead of falling back to the transcript alone.
- SMS and WhatsApp go to numbers in international form (260...). A number typed the local way,
  like 0974549983, was accepted by BalloAds but never delivered.

### Added

- The sales kit put together for one deal and for the people who keep it (page review, 16 Dec
  2026; `src/modules/saleskit`). `getDealKit` gathers, for a deal the user can see, the
  battlecard of each competitor named on it with our record against them (none while
  competitors are switched off), its discovery questions at its stage, the objection answers
  that fit its products and sector, the materials that fit it (closest first, with why) and its
  contacts, buying committee first. `getKitLibrary` gathers the whole kit, the open deals the
  coverage grid counts and the questions nobody could answer. Two joined writes:
  `createBattlecardOnDeal` (a new battlecard named on the deal at once) and `answerGap` (an
  answer written for a question someone asked, which closes the question).

- The Campaigns page as a list or a calendar (page review, 16 Dec 2026), behind the shared view
  switch (`?layout=calendar`, the list is the default). The list groups campaigns by where they
  stand (waiting for approval, drafts, going out, sent, stopped), each row with its funnel (sent,
  delivered, replied, new leads in the organisation's words) and reply rate, its progress or when
  it goes. The calendar shows the month (`?month=2026-12`): what went with its reply rate, what is
  sending and carries on, what waits for approval and what is booked; the selected campaign docks
  on the right from 1100px, and on a phone the month is a day-by-day list. A campaign opens in the
  detail modal (`?open=`) with its full funnel, why people were held back or failed, the A/B
  result, everyone by status and its message as a person sees it.

- Campaign actions (page review): Stop is asked first and can be undone for 15 minutes (the
  campaign goes back to the status it had, read from the audit log); Send me a test sends the
  first person's message, marked [Test], to your email or the phone you type (`testSentAt`); the
  people who did not reply can get a follow-up campaign (once the frequency cap allows), join a
  sequence, or get follow-up calls. New campaign opens the composer on the page instead of going
  to Messages, and admins reach the messaging rules from the page's gear.

- Demo campaigns for Luangwa Networks (`prisma/seed-campaigns.ts`): one waiting for approval,
  one going out, one booked, an A/B test sent with replies, opt-outs and two replies that became
  leads, a text to new leads with silent leads to follow up, and one a manager stopped. Times
  follow the messaging rules (weekdays, outside quiet hours, the three-day cap), relative to the
  day the seed runs. Keyed by name, so a rerun adds only the missing ones; demo contacts and
  leads are read, never changed.

- Campaigns now record who opted out and which leads came from them (page review): a STOP after
  a campaign message sets `CampaignSend.optedOutAt` on the message that reached the person last
  (from the BalloAds webhook or the lead intake, through the do-not-contact list), and a reply
  that creates a new lead sets `CampaignSend.createdLeadId`. Replies by the inbound email webhook
  now count on the campaign too. Everything is credited within 14 days of the message, once
  (`src/modules/campaigns/attribution.ts`).

- Campaign results that add up (page review): every person a campaign picked is replied, opted
  out, no reply, failed, held back or queued, with the reasons in plain words ("Number not in
  service", "Has an open support case") instead of the provider's codes. A stated A/B rule: a
  winner is only called with 30 or more people per version and a gap outside the 95% margin.
  Pure helpers in `src/modules/campaigns/service.ts` with unit tests, for the list, the calendar
  and when a sending campaign's next messages go (daily limit and quiet hours).

- The public enquiry page (`/enquiry?org=<slug>`) is page review option C, "WhatsApp or a call
  back". WhatsApp comes first when the organisation has a connected number (a wa.me link with a
  message ready to send), then "Call me back" (a phone number, a name and when suits: as soon as
  we can, this afternoon or the next morning, in the organisation's opening hours) or "Email us".
  A call request makes a lead with a phone and no email, its reply due by the call
  (`Lead.slaDueAt`), and a CALL task for the lead's owner (else the longest-standing manager)
  through the tasks module. From the confirmation the visitor can add a note for the caller,
  change the number (the same lead and task are updated) or cancel the call with Undo, with a
  signed seven-day token and no sign-in. The header shows the organisation, its mark and
  "Replies within" its response time; the tab says "Get in touch with <organisation>"; a school
  is asked for the grade (filed under its section) and nobody for a "work email". A suspended or
  read-only organisation, or one that switched its website form off in Lead sources, shows a
  closed page. Plain `/enquiry` is BalloCRM's own form in the same layout. The company field is
  now optional. No schema change.

- Templates as one tidy list (option A): grouped by channel, it fits the card at every width.
  Each row reads the message in words, with its personal fields as chips in the organisation's
  words ("First name", never `{{first_name}}`), where it is offered, its reply rate, the on/off
  switch and, for WhatsApp, Meta's verdict. Search names and words; filter by channel, stage,
  campaign and status; "Show them" lists what waits on you (approvals, Meta). Opening a template
  shows it filled in for a real record ("Preview as"), its details and the sequences and
  campaigns that use it; Edit opens the editor with a live preview beside it. The email block
  designer, SMS and WhatsApp editors and Meta checks from Content studio are the editors now.
  Undo after switching, deleting or adding. Template names are unique per channel, so the
  channel is no longer typed into them (migration; seeded and starter names lose their
  "SMS:", "WhatsApp:" and "Email:" prefix, existing rows keep theirs).

- Content studio keeps the content plan and the brand kit, now saved on the server for the whole
  team ("Saved in this browser only" is gone; its email, SMS and WhatsApp and Meta approval
  sections moved into Templates, and old links to them open Templates). Plans are shared, write
  their drafts with merge fields, can be planned again or deleted (with Undo) by their maker or
  a manager, download as calendar reminders (.ics), and a message saves as a template of its
  channel in one click. The brand kit (voice, colours, products, examples) is changed by admins,
  managers and marketing, and Brutus drafts follow it. A one-time "Bring over what this browser
  kept" saves what the old studio left in a browser. Migration: `Organisation.brandKit`,
  `ContentPlan` and `ContentPlanItem` with row-level security.

- The Tasks page as an agenda: one list grouped Overdue, Today, Tomorrow, This week, Later and
  Done in the organisation's time zone, with today's progress, kind tabs, search and (for
  managers and admins) a person filter. Each row names the record and the person, says when a
  rule or a sequence added it, and calls, emails, messages on WhatsApp or joins the meeting in
  one tap. Ticking a task off has Undo and asks for the record's next step; a row snoozes to
  later today, tomorrow or next week, and Reschedule all moves every overdue task at once.
  Delete has Undo too. A task opens in a detail with its record, the person and its history.
- A week planner on the Tasks page (List | Week, `?layout=week`): Monday to Sunday with the
  overdue tray above, drag a card to another day (it keeps its time) or move it from its menu,
  "+ Add" on a day, last and next week, and one day at a time on a phone.
- Add task on the Tasks page, with a record picker: search your leads, deals and accounts by
  name or person, since every task belongs to exactly one record. Quick When choices (today
  17:00, tomorrow, three days on, next Monday) in every task form.
- Demo tasks for Luangwa Networks in the seed, so the Tasks page shows a real day.

- Leads, respond first (page review of 16 Dec 2026, option A): the leads list is sorted so the
  lead owed a first reply comes first (past its reply-by time, then by reply-by time, then the
  rest newest first, closed ones last). A lead's reply-by time is its own (E13-18) or 24 hours
  after it came in, the rule of the managers' digest. Rows carry the fit grade and score, the
  first-reply clock and when the first reply went. Status tabs with counts (All, New,
  Contacted, Qualified, Nurture, Closed), an owner filter (`?owner=me|none`) and sorts (reply
  first, best fit, newest) are in the URL. Quick changes from a row, a card or the bulk bar
  (move, assign, mark contacted, assign to me) are audited and can be undone for 10 minutes
  unless the lead changed since (`moveLeadAction`, `assignLeadAction`, `bulkLeadsAction`,
  `undoLeadChangesAction`).

- Leads list, "Respond first" (option A): a dark strip above the list counts the new leads
  waiting for a first reply and the late ones, gives the month's median first reply and opens
  the one to answer first. Each row shows the lead and contact, the fit grade ("Gold · 58" or
  Not scored), the status, the first-reply clock (due in, overdue in red, or how fast it was
  answered), how it came in, the owner (click to hand it on, or to take an unassigned one) and
  its age. Hover a row to call, message or mark it as contacted; on a touch screen the row's
  menu does the same. Tick rows to assign them to yourself, mark them contacted or add them to
  a sequence, each with Undo. The columns follow the card's width, so the open drawer or a
  phone turns each lead into a compact two-line card; menus open as bottom sheets on a phone.

- Leads board, "Status board" (option B, `?layout=board`): New, Contacted, Qualified and
  Nurture as columns, with the overdue count on New and the leads with no next step on
  Contacted. Drag a card to change its status (with Undo); Nurture asks for a revisit date and
  Disqualify for a reason, Convert opens the lead on its convert form. Converted and
  disqualified leads, and rejected suggestions for reviewers, sit behind Closed. On a phone the
  columns swipe one at a time and each card's menu moves it.

- Demo data: the demo organisation's leads have fit scores and grades (one in six left
  unscored), so the leads list's Fit column shows something before the lead engine scores
  leads itself (E13-30). A rerun only fills in leads that have no score yet.

- Renewals page redesign (page review, 16 Dec 2026), with List and Board views behind the view
  switch (`?layout=board`). List ("Due by when"): tiles for Lapsed, within 30 days, 31 to 60
  and 61 to 90 days with the value at stake, which filter the list; rows grouped by when they
  end, open cases with their severity, and Start renewal on every row with nothing started
  (Undo deletes the draft; with a renewal deal it opens the deal instead). Board: Not started,
  Draft, Out for signature and Signed, each with its count and value, Ends within 30, 60 or 90
  days, and Send and Remind on the cards. A row or card opens the contract, its open cases and
  the renewal draft in a modal (`?open=<id>`), with a link to the contract page; Send opens the
  draft's send form (`/contracts/<id>?send=1`). Contracts that ended without a signed renewal
  stay on the page as lapsed until they are renewed. Export CSV, the renewal campaign and the
  reminder email wording sit in the page's menu. Replaces the unexplained 30/60 day "Mark"
  column and the Renewal column that read Not started on every row.
- A voided renewal no longer blocks starting a new one, and a renewal draft keeps the renewal
  deal made with it.
- Kit menus open as bottom sheets on phones (`KitMenu` in `src/components/shared/kit-menu.tsx`).
- The demo seed adds a renewals demo when it is missing (`prisma/seed-renewals.ts`): a lapsed
  contract, renewals in draft, out for signature and signed, and open cases on renewing accounts.
- Key accounts redesign (page review, 16 Dec 2026, "Coverage list"): the Tier 1 and Tier 2
  accounts in one list grouped by tier, with two new columns: Buying committee (the four roles
  the score weighs on the biggest open deal, each segment as wide as its weight) and Account
  plan (tasks done, the next due date, overdue tasks in red). Clicking either opens the account
  in a modal on that tab; the row menu adds a person to the committee or opens the plan.
  Ticking a plan task offers Undo. KPIs for key accounts, open pipeline, average coverage and
  plans; tier tabs; Everyone or Mine; a Needs attention filter (no economic buyer, no plan or
  overdue tasks) and a sort menu (`?who=me&needs=1&sort=coverage`). The committee campaign
  chips moved into a "Message a role" menu in the header. Where buying committees are switched
  off, the committee column, tab, sort and menu are hidden and a missing economic buyer is not
  flagged.
- The demo seed adds account plans to the first four key accounts when they have none
  (`prisma/seed-key-accounts.ts`), two of them with overdue tasks.

- One List | Board | Calendar | Week switch for every page that shows the same records more than
  one way (`ViewSwitch` and `useViewParam` in `src/components/shared/view-switch.tsx`, shown on
  /kit). The choice is kept in the URL as `?layout=`.

- Row-level security as a second wall between organisations (E21-18, supersedes E12-09). Every
  business table has a Postgres policy that shows and accepts only the rows of the organisation
  named in `app.organisation_id`. `tenantDb` runs each call in a transaction that steps down to
  the `ballocrm_tenant` role (which owns nothing and cannot bypass the policies) and names its
  organisation; a query as that role with no organisation named returns nothing. Plain `db`
  (sign-in, public tokens, jobs that walk every organisation) keeps the app's own role, which
  the policies do not hold. No row is changed by the migration. A later migration that adds a
  business table must end with `SELECT ballocrm_enable_tenant_policy('"<Table>"');`
  (`src/lib/row-level-security.int.test.ts` fails without it).

- Installable offline app for field staff (E21-19). BalloCRM installs to a phone's home screen
  (web app manifest, icons, a small service worker in `public/sw.js`). While signed in, the app
  keeps a copy on the device: today's and overdue tasks, the briefing, the last twelve records
  the person opened (accounts, leads, deals) and the lists of events today and tomorrow. With no
  signal the app opens on `/offline`, where that copy is readable and a person can log an
  engagement, add a note or check someone in; each waits on the device and is sent when the
  signal is back (`POST /api/v1/offline/sync`), written once however often it is sent
  (`OfflineSync`). A record that went away, or a lead whose notes someone else changed, comes
  back as a conflict with the choice to keep both or discard. Signing out forgets the device's
  copy; a queue is only ever sent as the person who made it.

- Calling from the app (Call on a contact or a lead): the call is logged when it ends with its
  start time, length and outcome (Answered, No answer, Busy, Voicemail), nothing to type. The
  rep is then asked for a note and a next task. A call list (Leads, and Tasks) goes through the
  leads of the current filter or the rep's call tasks that are due, one after another. A saved
  voicemail message can be left with one click where the phone provider supports it. Someone
  on the do-not-contact list cannot be called. Calls go to the test phone service until a
  provider's address and key are set.
- Export for QuickBooks and Sage (Invoices and Payments, Export): beside the spreadsheet CSV,
  the lists now export as a file laid out for QuickBooks or for Sage. Invoices go line by line
  with their tax; payments go with the invoice they paid. Drafts, void invoices and payments
  that were not received are left out.
- Team chat alerts (Settings, Integrations): an admin names a channel, pastes its incoming
  webhook address and picks which moments post there: deal won, Gold lead arrived, approval
  requested, renewal within 30 days. Each message links back to the record. A test button
  sends a sample, and a chat that is down never blocks the person's action.
- Accounting connector (Settings, Integrations): when a contract is signed or a quote is
  accepted, the customer and an invoice draft go to accounting once, and the invoice's
  reference shows on the contract and the quote. A deal with both gets one draft. Runs against
  the test service until an accounting provider is agreed.
- Send from your own mailbox: with a connected mailbox, a person can turn on "Send my email from
  this mailbox" and their email from threads, templates and sequences goes out as them; replies
  land on the same thread. Without it, email goes through the shared sender as before. Sends
  are limited per person per hour and per day, and a sequence waits at the limit. A hard bounce
  marks the address on the record and stops further sends to it. Settings, Messaging rules
  shows SPF, DKIM and DMARC for each sending domain and what to fix.
- Mailbox and calendar sync (Engagement, Mailbox sync): each person can connect their own
  Google or Microsoft mailbox and calendar. Email and meetings with a contact or an open lead
  are added to that record once, whoever's mailbox they came from, and count toward
  engagement. Mail between colleagues, newsletters, no-reply senders and private items are
  skipped; mail with nobody known is left alone. Only the subject, people, time and a snippet
  are kept unless an admin turns on full text. A person can mark an item private, and can
  disconnect with or without removing what was added.
- Website visitor tracking (Settings, Lead sources): an admin turns it on and pastes one line
  of script into the organisation's website. A visitor becomes known when they open a tracked
  link or send a form; their visits, by session and page, then show on the lead or account.
  The owner is told when a known person comes back to a page marked as high intent. Anonymous
  visitors are only counted. Do Not Track is honoured, a consent banner is optional, people on
  the do-not-contact list are not tracked, no IP address is stored and visits go after 180 days.
- Sequences can now be journeys: people enter by themselves when a lead arrives, a lead
  reaches a status or a deal reaches a stage; a step can branch on a reply, a lead status or a
  deal stage; a person leaves on a reply, a stage change or an opt-out. Brutus drafts one from
  a sentence for a manager to check and save. Existing sequences can now be edited.
- Shared inbox on Messages: every conversation has an owner and a status (open, waiting,
  closed). Mine, Unassigned and Team views; a rep claims an unassigned conversation and a
  manager gives one to anyone. Each conversation shows how long the customer has waited and
  turns overdue past the organisation's response time. If someone else is writing a reply,
  you see who, and Send asks first. Managers see median response times per person.
- Lead alerts: a lead's owner is told in the bell and by email when a lead is given to them or
  a customer writes on one of theirs. Gold leads and messages are emailed at once, the rest
  together every 15 minutes. Managers and admins get a digest at 08:00 with suggested leads
  waiting, leads with no first response in 24 hours and lead sources that failed. Each person
  turns their own emails on or off from the bell.
- Contracts open on their own page instead of a pop-up: a banner with the status, value and
  next action, the contract as a sheet of paper, and its signers, term and activity beside it.
  A draft is edited on the sheet itself: type into the highlighted values and it saves as you
  go. Legal and admins can also change a draft's wording; that contract is then flagged as no
  longer matching its template.
- New contract is a page too: pick the account and the contract type, then fill the contract
  itself. A bar shows how many values are left and jumps to the next blank.
- Template studio (Contracts, Templates): templates are cards, and each opens as a sheet you
  type on with fields as pills, a preview with sample values, and its earlier versions to read
  back or restore.

- Payments (new menu item): record what someone has agreed to give or pay and how often (a
  pledge, term fees, rent), see what is due and overdue, and ask for it by mobile money. The
  payer approves on their phone and the payment gets a receipt number. Cash and bank payments
  are recorded by hand. Each account has a statement, and the list exports to CSV.
- Invoices (under Payments): raise one from an accepted quote, a signed contract or by hand,
  with tax and a due date, download it as a PDF, and take payments against it until it is paid.
  Overdue invoices are listed, and the account's owner is reminded once a week.
- Customer portal: from an account, make a link for a person that shows them their invoices
  (with PDFs), payments, what they have agreed to pay and their contracts, with a button to
  sign where they are a signer, and lets them correct their own name, email and phone. Links
  need no password, expire after 7, 30 or 90 days, and can be withdrawn at any time.
- A "Collected this month" figure for the dashboard.
- Data protection requests (Settings > Data protection): log a person's request for a copy of
  their data or to be erased, see the day it must be answered by (30 days), and close it as
  done or refused. Closing an erase request about a record erases it and the log no longer
  says who asked. An account's data can also be exported as a PDF a person can read, and the
  export now includes pledges, payments and invoices.
- Scores fit the kind of organisation: a church, school, clinic or shop is no longer marked down
  for having no buying committee, competitor or confirmed budget. Each industry counts only the
  factors that apply to it, and Settings > Industry & wording says which. The B2B score is
  unchanged.
- Nine more industries (Settings > Industry & wording): banking and lending, insurance, retail
  and wholesale, mining, agriculture, construction, trade and logistics, media and advertising,
  hospitality and travel, each with its own words, stages and sectors.
- Every industry now comes with a ready setup you can add in one step: its record types (an
  insurer gets Policies and Claims, a freight company Shipments and Lanes), extra fields, a
  second pipeline where the work has one, automations, message templates and reports. Adding
  never changes what you already have, and automations arrive switched off.
- Several pipelines (Settings > Selling > Pipeline stages): an admin adds a second way of
  selling, such as renewals or tenders, with its own stages and its own names for won and lost.
  The Pipeline page shows a tab per pipeline, and each deal stays on the board of the pipeline
  it was added to. Plans include 2, 10 or unlimited pipelines.
- Record types (Settings > Selling > Record types): an admin defines the organisation's own kinds
  of record, such as policies, properties, plots or shipments, each with its own fields and the
  records it can be linked to. Every type gets a page in the menu with search, filters and a
  detail view, and its records show on the account and deal they are linked to, where one can be
  added already linked. Plans allow 3 types on Starter, 15 on Growth and any number on
  Enterprise (ADR-008).
- Forms: the SMS (and email) someone gets after submitting a form, for example after scanning its
  QR code, is now personal: it greets them by first name, and the thank-you text can use
  {first_name}, {name}, {company}, {form} and {business}. A form without thank-you text still
  sends a short personal message.
- Content studio (Communications, `/studio`), front end only for now, kept in the browser: an
  email designer with blocks, styles, undo, versions, desktop and phone preview, HTML and JSON;
  SMS and WhatsApp templates with merge tags, an SMS part counter and a phone preview; WhatsApp
  templates sent for a simulated Meta review; a content plan; and the brand kit.
- WhatsApp Business (Settings > Messaging > WhatsApp): an admin connects the organisation's own
  WhatsApp number through Meta's Embedded Signup, as in BalloAds. From then on WhatsApp
  messages, sequences and replies go from that number, and customers' replies and read receipts
  come back to Messages. More than 24 hours after a customer last wrote, WhatsApp allows only
  approved templates, so those messages still go from Ballo's shared number. The tab shows the
  number, warns before Meta's access expires, and can disconnect it. New variable:
  `META_WHATSAPP_CONFIG_ID`.
- WhatsApp auto-reply bot (same tab): a welcome once a day, keyword replies, an away message
  outside office hours, a fallback, and a talk-to-a-person word that leaves the chat to the team
  for 24 hours. It answers on the organisation's own number, its replies show in Messages, and
  a Try it box previews answers before saving.
- Teams and reporting lines (E18-02). Settings, Teams: create teams with a manager, nest them,
  put people in them (one team each) and define territories by region and sector. A manager of
  a team now sees and edits only the records of their team and the teams below it; a manager of
  no team, and every organisation without teams, works as before. Moving someone never changes
  who owns their records. Every change is in the audit log.
- Team filter on Pipeline, Accounts, Leads, the Sales dashboard and the Forecast (`?team=`).
- Team targets on the Forecast, beside each rep's, with attainment per team.
- Dashboard, Team: per-team and per-person scorecards for a month or quarter (won against
  target, win rate, average deal, days to win, open and stale pipeline, activity in the last 30
  days, overdue tasks).
- A new lead nobody owns goes to the least-loaded rep of the team working its territory.

### Changed

- Every deal has a Sales kit tab (page review, 16 Dec 2026, option C "Kit in the deal";
  `?tab=kit`). It is matched to the deal's sector, products and stage: "Up against" shows the
  battlecard of each competitor named on it with our record against them, where a competitor is
  named or removed (and a new battlecard written, named at once); "Ask at <stage>" lists the
  discovery questions with an answer box each (saved on the deal and its timeline); "Answers
  for this deal" lists the objection answers that fit, most specific first, searchable, each
  with Copy answer; "Send next" lists the materials that fit and why, each sent by email or SMS
  or as a tracked link. Battlecards, answers, questions and materials open in place with Back
  (Esc goes back), and those who keep the kit edit them there. With competitors switched off
  the tab leaves "Up against" out. The Materials, Competitors, Discovery and Objections blocks
  left the Overview tab, and the deal's Competitors panel no longer shows while competitors
  are switched off.

- The sales kit is kept in one place: a Kit library tab under Pipeline (`/pipeline/kit`, page
  review 16 Dec 2026), shown to admins, managers and marketing. Its Coverage section sets each
  product (or sector) against what the kit holds for it: objection answers, discovery questions
  at each open stage, materials and the open deals that will draw on them, every gap a dashed
  Add; beside it sit the battlecards and the questions nobody could answer, each with Write an
  answer. Battlecards, Playbook (answers and discovery questions) and Materials are its other
  sections, each searchable and filtered, opened and edited in a side panel with Back (Esc goes
  back). /competitors, /playbook and /materials now send people to the matching section, with
  `?open=` kept, so old links and the command menu still work. The playbook no longer switches
  off with key accounts, Materials has one Add material button instead of two, the playbook
  list no longer runs off the side of the page, and the kit is reachable from the menu.

- The Tasks page heading, browser tab, loading and error say "Everyone's tasks" when
  everyone's are shown, and "My tasks" otherwise.
- Task titles show as typed: a stray dash or bullet in front is dropped when a task is saved
  and when it is shown, and the task form reads dates on the organisation's own clock.

- Lime is no longer used for status or large areas (page review). The Closing and Stalled tags
  on the dashboard's people to contact are solid ink, the Gold count in the Sales dashboard's
  grade distribution is ink like the grade pills, and the highlighted figure on Accounts and
  Contracts is a plain tile with a lime icon (as KpiCard already does). Insights is covered
  above.

- Reports (page review): a chart's money axis is compact (K60M), the tooltip stays exact. Stages
  read as the organisation names them (not DISCOVER), in the chart, the tables and the filter
  chips, and activity types, tiers and lifecycles in its words. Dates in a report read
  "10 Jan 2031" and month groups "Jan 2031". Saved report names show in full, with "On your
  dashboard" and "Shared" on a quiet line under them. The Ask in words and Chat and refine
  buttons show their name on hover and keyboard focus (they already had accessible names).

- Insights (page review): the Open now figure and the head to head's We won are plain cards, not
  lime blocks. The date fields of the competitor win rates and of score calibration read
  "15 Dec 2025" and open a calendar (a new shared `DateField`), and the head to head's range is
  written the same way. The win-rate table fits its column instead of losing its last column.
  While competitors are switched off, the head to head, the win rates and calibration's
  competitor row are left out and the insights take the full width.

- Dashboard, Team (page review): a column that is empty for everyone in view is left out (Target
  and Attained while nobody has a target, Activity while nobody logged any, and so on). One line
  says who has no target for the period, with Set targets for managers and admins, instead of
  "No target" on every row. The page leads with who has the most stale deals, and the figures
  use the organisation's word for a deal.

- WhatsApp Business connects through BalloAds: the Connect button in Settings > Messaging >
  WhatsApp runs BalloAds' Meta Embedded Signup for the workspace, BalloAds keeps the number's
  token and sends the workspace's WhatsApp from it, and forwards replies and read receipts to the
  workspace's BalloAds webhook (so the auto-reply bot answers them). The CRM no longer talks to
  Meta for WhatsApp and needs no Meta settings for it. The bot's replies no longer fail for
  want of a title.
- The team on a user or an invitation is now a real team: typing a new name creates it. Existing
  team names were turned into teams by the migration. The demo seed adds Mwaba Lungu, manager of
  Copperbelt, inside a Sales Zambia team.
- Leads: triage (E13-28). Every message that comes in by email, SMS, WhatsApp, Messenger,
  Instagram, X, chat or phone is labelled sales enquiry, support, supplier offer, job seeker or
  spam, by Brutus or, without it, by a rules table in English, Bemba and Nyanja. Only sales
  enquiries carry on, with the company, town and service their message names; the rest are kept
  under Rejected with the label as the reason, and support from a known account is also logged
  on it. The lead drawer shows the label and the words that decided it, and managers can
  restore a rejected lead. Forms, imports and found signals are not triaged.
- Leads: every Add lead button and the New lead shortcut now open Lead capture, which has an
  Add one lead button for typing, pasting or photographing a single lead.
- Forms: the thank-you text now goes to the person as soon as they submit, by email and by
  SMS, to whichever they gave. Nobody on the do-not-contact list is messaged.
- Lead capture: a new tab under Leads. Forms and QR codes moved here from Settings: each form
  has a QR code, a printable A4 poster (PDF) and a PNG, a copyable link and a Live or Paused
  switch. Brutus suggests a follow-up for the people a form brought in (email or SMS, whichever
  reaches more of them), drafted for what the form was for, and sends it as a campaign. Imports
  of files and photos and the AI prospector live beside it; what they find waits in Suggested.
- Lead imports, the backend for Lead capture, Imports: drop a CSV, a PDF or a photo of business
  cards or a sign-in sheet (up to 10 MB). Brutus reads photos; CSV columns and a PDF's text are
  read by rules. Each person shows whether they are already on an account, an open lead, new or
  unclear; the ones picked go to Suggested with the file as evidence, and recent imports list
  what happened to each file.

- The setup chat is drafted by Brutus on every plan, the free trial included: describe the
  organisation in your own words and Brutus names the menu, stages, groups, offerings and custom
  fields from what you said (a university gets students and applicants, not the school
  template's families). Anything typed afterwards that is not a plain command goes to Brutus as
  a change to the whole setup, and the chat states exactly what changed, with undo. A website is
  read for real: the home page plus up to two of its own pages found by search, and Brutus
  corrects the setup from that text. Every reply is checked before it is used; when Brutus is
  away the chat falls back to its rules.
- Dashboard figures from the organisation's own setup: how many are at one of its stages, in one
  of its groups, or open for one of its offerings, labelled in its words. Brutus proposes them
  in the setup chat, organisations that are not sales teams get two from their own journey even
  without Brutus, and admins add, order and remove them in Settings, Dashboard.
- Brutus floats in the bottom-right corner again as the avatar alone; on hover or keyboard focus
  it grows into the "Ask Brutus ⌘J" pill. It leaves the top bar, and pages keep room at the
  bottom so it never covers the last row.
- Public forms and booking pages (E21-12): admins build them in Settings, Forms & booking, each
  at /f/<organisation>/<address>, with its own questions (short or long answer, email, phone,
  tick box), introduction, consent question and thank-you text. Answers become leads (or are
  logged on an existing contact) with consent recorded; people on the do-not-contact list get
  no lead, no recorded consent and no email. Booking pages offer the open times of the chosen
  people for the next two weeks on the chosen days and hours, shared out evenly; a booking
  makes a Booking, a meeting task for the host and an emailed confirmation. Sends are rate
  limited per visitor, and a hidden field catches bots.
- Capture from a voice note or transcript (E21-09): in an account or deal, paste notes, record or
  upload a voice note (up to 8 MB, transcribed by Brutus), and get a draft of what to record: the
  kind (call, meeting, demo, note), a summary, a follow-up task and a stage change. Everything is
  editable before saving; saving logs the engagement with the transcript kept, rescoring the
  account, adds the task and moves the stage. Without Brutus the draft is built by rules.
- Win and loss insights (E21-10): the Insights tab says why the organisation wins and loses, from
  at least 10 of its own closed deals: rate by group and by source, engaged against quiet deals,
  days to close, the stage where lost deals stall and the common loss reasons. Brutus words a
  short summary that may only use those findings.
- Promo codes and a simpler sign-up: the Company field is now an optional Workspace (company,
  institution, etc.), named after the person when left blank; Email instead of Work email; a
  Confirm password field; name and email, then the two passwords, side by side. "Have a promo
  code?" checks a code and, on sign-up, redeems it atomically: the workspace gets the code's plan
  (Enterprise by default), ACTIVE, with no trial and nothing to pay. Platform admins create, list
  and switch off codes in the platform console. The seed adds BALLO-FULL outside prod.
- Dashboard figures per organisation (E21-03): the executive dashboard shows up to six figures
  from a catalogue (new leads, conversion, won this month, open pipeline, engagement this week,
  attendance, overdue follow-ups, revenue, and the five it always had), picked and ordered in
  Settings, Dashboard. Brutus proposes a set at setup; businesses keep today's strip by default.
- Custom fields drafted at setup (E21-04): Brutus may propose up to eight custom fields from the
  description; Review shows them with keep or drop, and finishing creates the kept ones.
- Reports in words (E21-08): a question the records cannot answer now gets a clear reply, and a
  question about the future points to the Forecast, instead of a guessed report.
- People as customers (E21-01): an organisation says whether it serves organisations, people or
  both. A person is kept on their own, named after themselves, with a New person form, kind tabs
  on Accounts, and leads that need no organisation name when it serves people.
- Goals that are not money (E21-02): an organisation can count members, enrolments or players
  instead of money. Brutus proposes it at setup; deals, pipeline, forecast, dashboards, targets
  and reports then show the count in the organisation's own word.
- Events and attendance (E21-13): services, trainings, sessions and gatherings, in the
  organisation's own word, with tap-in check-in, a QR code people scan to check themselves in by
  phone, walk-ins that can be linked to a person later, and attendance numbers per event.
- Automations from plain words (E21-07): an admin says what should happen in a sentence and
  Brutus fills the rule form; anything it cannot do, or that names a stage, sector, owner or
  template the organisation does not have, is explained instead of saved.
- Daily briefing (E21-05): the dashboard card is a short summary of who to contact first and
  what changed since yesterday, worded by Brutus and checked against the facts. Today's list
  adds regulars who stopped coming to events, and each row can call, text, add a follow-up task
  or be snoozed for a day or a week. The wording is prepared in the nightly run.
- Next best action (E21-06): leads, accounts and deals show one suggestion with its reason
  (renewal due, no reply, visit with no follow-up, deal stuck in its stage, new lead not yet
  contacted). Messages come drafted in the organisation's words; accepting adds the task or
  opens the message, and a dismissal is remembered for 30 days.

### Changed

- Customer-facing copy names no single customer or industry (E20-10): "DC tour" is now "Site
  visit" and contracts carry the organisation's own name.

- New message: Brutus writes the message as soon as a campaign's message step opens, and writes
  people whose account needs it (open support case, at risk, wrote to us recently) a message of
  their own, each with the reason. Personal fields show as chips, and When, Attachment, A/B and
  Preview fold into rows. The shared message shows first and the own messages follow; leads who
  wrote back recently get their own too; Brutus has 15 seconds for a draft instead of 5.

- The menu has eight items instead of ten: Forecast and Intelligence (now Insights) are tabs of
  Dashboard. Every page keeps its URL; the command palette still goes straight to each.

### Removed

- The e2e suite is no longer part of the gate: `pnpm verify` runs lint, typecheck and the unit
  and integration tests (plus coverage and the build with `--full`), and the host runs skip
  Playwright. A change someone can see is tested by walking it as a real user in the browser.

### Added

- Any industry (E20-01 to E20-16, ADR-007): BalloCRM works for any organisation, not only B2B
  sales.
  - **Its own words:** every record type (account, contact, lead, deal, pipeline, product,
    contract, engagement, sector), its kind ("Football club") and the fixed lists (engagement
    types, tiers, lifecycle, committee roles) are named per organisation. Menu, headers, lists,
    forms, empty states, search, the glossary and Brutus all use them; stored values never
    change.
  - **Feature switches:** key accounts, buying committee, contracts, quotes, forecast,
    competitors and recommendations can be switched off; they leave the menu, their pages
    answer not found and their panels are hidden, and the data stays.
  - **Industry packs** as starting points: B2B (unchanged), church, school, NGO, clinic, real
    estate, professional services and a neutral "something else".
  - **Set up by Brutus:** from the organisation's description Brutus drafts its words, labels,
    features, stages (with their won and lost names), groups and products. Every word is held to
    the same rules as an admin's own; with Brutus down the closest pack is used.
  - **Onboarding redesigned:** Describe, Review (what Brutus understood as sentences with
    editable word chips, a live preview of the menu and stages, features in plain language, a
    note to Brutus to redraft) and optional Extras (products, recommendations, who you serve).
  - **Settings, Industry & wording:** change words and features, apply a pack's stages and
    sectors, or set up again with Brutus, reviewed before anything changes. Admin only, audited.
  - Migration `20261206152928_industry_vocabulary` adds `industryPack`, `vocabulary` and
    `disabledFeatures` to Organisation with defaults, so existing organisations are unchanged.

- Per-organisation currency and time zone (E12-16): an admin picks the organisation's currency (ISO 4217, default Zambian kwacha) and time zone (IANA, default Africa/Lusaka) in onboarding and in Settings, Organisation. Money stays integer minor units and is shown in that currency everywhere, PDFs, CSV exports and Brutus's facts included; amounts are never converted, so a change of currency with money recorded must be confirmed, and one to a currency with other decimals is refused. Dates are shown in the organisation's zone, and the nightly job runs after 02:00 in it. BalloCRM's own plan prices and payments stay in kwacha. One formatter, `formatFor(locale)`, replaces `formatZMW` for organisation data.

- Reports (E17-07): build a report from leads, deals, accounts, activities, contracts or quotes with columns, filters, a group and a count, sum or average; see it as a table, bar or line chart; save, share (managers), pin to the dashboard and export as CSV. Five starter reports.
- Custom fields (E18-03): admins add fields to leads, accounts, contacts and deals in Settings, Custom fields (text, number, date, single choice, yes or no; required or not; ordered; choices), up to 10 on Starter, 50 on Growth and no limit on Enterprise; the fields show in each record's form and drawer, are checked on the server against their definitions, can be added as list columns and filters on Leads and Accounts, are columns in CSV export, the lead import and its template, are searched when they hold text, and are read and written as `customFields` in the REST API (with `GET /api/v1/custom-fields` and the OpenAPI document); switching a field off hides it and keeps its values, deleting one says how many records have a value first; a required field added later is asked for only when a record is next saved from its form; every change audited.
- Settings, Lead sources (E13-09, admins only): every registered source with its status (not built, needs plan upgrade, not set up, off, failing, on), mode, last and next run and what the last run and the last 30 days brought in. Open a source to turn it on or off, set its interval and review threshold and edit its settings in a form built from its config schema (errors per field), run it now and see the result, read its run history with errors, and, for a webhook source, its callback address and setup steps (secrets are never shown). Channel accounts show their connection state with Connect, Reconnect and Disconnect (they say "coming soon" until E13-05's routes are deployed). The plan's daily allowance, today's use and this month's use are shown. `GET /api/v1/admin/lead-sources` and `PATCH /api/v1/admin/lead-sources/{key}`; `POST /api/v1/leads/{id}/accept|reject|merge` for the review queue. Every change is audited.
- Suggested leads review queue on /leads (E13-08): Suggested (with how many wait for you) and Rejected lists beside All leads. Each suggestion shows company, source, kind, confidence, fit grade and the first evidence quote; filters by source, kind, how it came in and confidence combine. The drawer shows every piece of evidence (link, quote, date), the conversation, each enriched field with where it came from, look-alike leads and the person's channel ids (link and unlink). Accept makes it a New lead with its owner, Reject asks for a reason from a short list, Merge adds it to an open lead; bulk accept and reject. Managers and admins review every suggestion, a rep the ones that are theirs or unassigned; every action is audited. Suggested and rejected leads appear only in the queue. The seed adds suggestions from nine sources with their evidence, and three rejected ones.
- Smart forms (E5-10 to E5-14) on the new-deal and new-lead forms:
  - **Defaults:** the expected close starts at today plus your typical won-deal cycle.
  - **Suggestions:** one tap fills the typical value of similar deals or adds a recommended
    product.
  - **Duplicate check:** a likely duplicate lead, account or open deal is flagged with a link
    to it.
  - **Fill with Brutus:** reads pasted notes, an email or a signature into the fields, with
    Undo. Brutus keeps only values quoted from the text; rules fill in without Brutus.
  - **Before you save:** notes on a past or far-off close date, an unusual amount, a missing
    product or no contacts. They never block saving.
  - **Edit in form:** Brutus's confirm card for a new deal or lead can open the normal form,
    filled with the proposed values.

  Nothing is saved until you tap Save.
- Lead profile (E13-45): one per organisation, what it sells, to whom and where. `getLeadProfile` is the one read for every lead source and the fit score; onboarding gains a "Who you sell to" step drafted by Brutus (template when Brutus is off) and saved only on finish; Settings has a Lead profile tab with field errors; every change audited; the demo organisation is seeded with its connectivity, towers, fibre and data-centre profile.
- Accounts: Quick add and the command palette have New account, which opens a form in the
  Accounts drawer (name, sector, tier, lifecycle, city, website, size; managers pick the owner)
  and opens the new account once saved. The empty Accounts list offers it too.
- Per-organisation recommendation rules (E12-20): the cross-sell rules are stored per organisation (new `RecommendationRule`) and name its own product codes, categories and sector keys. Settings, Recommendations lets an admin list, add, edit and switch off rules; every product, category and sector a rule names must exist in the organisation. Account 360, the whitespace matrix and the insights run only the organisation's enabled rules, and say so when there are none. Onboarding has a fifth step where the admin keeps the rules Brutus drafted for its own products (a rule naming anything else is dropped, a malformed reply falls back to the template, which has no rules). The migration copies the spec's six rules to every existing organisation that has the products they name, so the demo keeps its recommendations; new organisations start with none. A sector a rule names cannot be deleted (archive it instead); a rule whose product category no longer exists is flagged and recommends nothing until fixed.
- Lead engine webhooks (E13-05): `GET/POST /api/v1/webhooks/leads/{source}` verifies each call
  with the verifier its source declares (HMAC with the organisation's own secret, the Meta or
  TikTok app signature, the Google Ads form key, the `hub.verify_token` challenge), is rate
  limited, logs every call and hands the payload to the source's parse and the lead intake; a
  provider retry is a duplicate. The Meta app's one callback (`/leads/meta`) routes each entry to
  WhatsApp, Messenger, Instagram, comments or lead ads, and to the organisation that connected
  the account, so one payload for two organisations is split. Settings, Integrations lists the
  lead webhooks with "Make secret" and "Send test webhook", and connects or disconnects Meta,
  LinkedIn and TikTok accounts (OAuth, tokens sealed with `LEADGEN_ENCRYPTION_KEY`); a token about
  to expire or refused tells the admins once, and suspending an organisation revokes its tokens
  and stops its channel sources. A ConversationAdapter sends replies on WhatsApp, Messenger,
  Instagram, SMS and email (BalloAds in live mode), refusing do-not-contact people.
  mock-integrations serves each source's fixtures (`pnpm leads:feeds`) and a mock OAuth;
  `pnpm leads:replay` replays a recorded payload against a local app.

- Free-form pipeline stages (E12-17): each organisation owns its pipeline. In Settings > Pipeline stages (and at onboarding, where Brutus may propose its own stages) an admin adds open stages, renames and re-weights them, moves them up and down and removes the ones it does not use (two to ten open stages); won and lost always exist and can only be renamed. A stage keeps its key when renamed or moved, and one that holds deals cannot be removed (a foreign key backs this). The board, the drawer's stage switch, the sales dashboard's stage table and funnel, the focus list, the insights and Brutus all follow the organisation's list; the scoring and dashboards specs are written against stage position and probability, and the worked example (58 / GOLD) holds on the default stages. Migration `20261204100000_pipeline_stage_keys` keeps every deal's stage (the standard keys stay), drops the `Stage` enum and the "switched off" flag: a switched-off stage with no deals leaves the list.
- Messages: the New message picker lists matching leads with an "Open lead" link, and "Add a
  contact" saves someone new on an account (name and a phone or email) and opens the
  conversation with them.
- AI extraction and classification through Brutus (E13-06): `extractStructured` and `classifyText` in `src/lib/llm.ts` send a page, document or message to Brutus as quoted data (never instructions; lines that try to instruct the model are removed first), keep a value only when it is in the text, with its quote (`acceptExtraction`), cache each result per organisation in `AiArtifact` by kind and input hash, stop at the plan's daily AI allowance (Starter 0, Growth 500, Enterprise 3,000) and return null on any failure so callers run their rules. A fake Brutus with recorded replies (`src/lib/fake-brutus.ts`), labelled example sets for company profiles, tender documents and triage in English, Bemba and Nyanja, injection fixtures, a rules fallback and `scripts/ai-eval.ts` for live precision and recall. The Brutus `crm-extract` task is still to be added in the Brutus repo; until then every call falls back to the rules.
- Do-not-contact, consent and retention for lead data (E13-46): each organisation's do-not-contact list (email, phone, domain, channel id) is checked first by `ingestLead` (outcome SUPPRESSED, no lead, no reply); a STOP, UNSUBSCRIBE or Bemba/Nyanja opt-out on any message channel lists the sender with one confirmation; reps cannot message a listed person. Settings, Do not contact: add, import (paste or CSV) and remove entries, audited, and set retention periods within limits (new `Organisation.leadRetention`). The nightly run deletes rejected leads, their messages, raw intake payloads and fetched page logs after 90 days by default. Every new lead records where its name, email and phone came from. Export includes an account's leads with evidence and messages; erase reaches suggested and rejected leads, messages, quotes naming the person and decision-maker suggestions; a person who is only a lead can be exported or erased by email or phone. The data protection policy lists what the lead engine collects.
- Lead source registry, scheduler and run log (E13-04): every source of the lead engine spec has its own folder under `src/modules/leadgen/sources/<key>/` (a not-built stub with a fixtures folder, or a registered E9-09 webhook channel), and the registry is now where review-first is read from. `runSource` reads the organisation's LeadSource row, skips a disabled, not-built, webhook or out-of-plan source, passes every item through `ingestLead` and writes a LeadSourceRun with the counts, the searches, fetches and AI calls, and any error; it never throws and a second run makes no second lead. The in-process scheduler runs every due poll and internal source of every active organisation, with a global and a per-organisation cap. New organisations, and the seed for existing ones, get their LeadSource rows. `POST /api/v1/admin/lead-sources/{key}/run` (ADMIN, audited) runs one now.
- Lead engine intake v2 (E13-03): `ingestLead` takes kind, source key, campaign, confidence, evidence, account, contract, messages and channel ids. It links a lead to the matching account (website domain or name) and its owner, merges a second signal about the same company and kind within 30 days, saves review-first or low-confidence items as Suggested, stores evidence, messages and identities, runs the triage, enrich, score and assign steps (pass-throughs for now, a failing step is logged and skipped) and suggests a merge for look-alike leads. Accept, reject and merge a suggested lead, and link or unlink a channel id, are audited mutations. Suggested and rejected leads stay out of the leads list's default view. A renewal, expansion or win-back lead converts onto its own account without asking which.
- Agentic Brutus (E5-09, ADR-006): the island answers anything about your own records and makes changes for you through tools that run as you. Reads run at once and show what Brutus checked; every change shows a confirm card and runs only when you tap Confirm. Figures in a reply must come from that turn's tool results. Without Brutus, the rule-based answers still work.

- Per-organisation webhook secrets (E12-19): in Settings > Integrations an admin makes or rotates the organisation's own secret for the inbound email and BalloAds webhooks. It is shown once and stored encrypted (new variable `WEBHOOK_ENCRYPTION_KEY`); a call is verified only with its organisation's secrets; a rotation keeps the old secret for 24 hours unless ended at once. Organisations without their own keep using the environment-wide secret, so the deploy changes nothing until an admin acts (runbook).
- Duplicate detection and merge (E18-04): adding a lead or a contact that matches one you can see (same email, phone, company name or website domain) shows the matches first, with Open, Add details to it (fills only its blanks) and Create anyway; the lead import preview flags rows that match an existing lead; admins see likely duplicate leads, contacts and accounts in Settings, Duplicates, with a score and the reasons, and merge a pair: pick the record to keep and, where they differ, each value; every linked record moves to it in one transaction, the other is removed and a snapshot kept in the merge log; two accounts that both have signed contracts need an admin; audited.
- Tasks and next steps (E14-02): add, edit, finish, reopen and delete tasks on a lead, a deal or an account from its drawer; the next step shows on each board card and in the leads list, with a "No next step" chip when nothing is planned; a My tasks button in the top bar counts overdue tasks and opens `/tasks`; finishing a deal's task can log it on the timeline; the owner is notified when a task is assigned or due.
- Nurture (E14-08): park a lead that is not ready to buy until a date, with an optional reason, from its drawer; nurtured leads leave the default leads list and have their own view sorted by revisit date; a lead returns as Contacted on its date with a task and a notification for its owner, as soon as the person writes back, or when someone clicks "Bring back now".
- Message templates (E14-04): managers and admins write SMS, email and WhatsApp templates with merge fields (contact first name, company, owner, product, deal amount, meeting link) at `/templates` and in Settings, can switch them off or delete them, and start from nine starter templates; reps use Insert template in the SMS composer, which fills the fields from the record; a field with no value is named and holds the send; SMS shows its part count.
- Workflow automation (E14-05): managers and admins build "when this happens, do that" rules at `/automations` and in Settings from fixed lists of triggers (lead created, lead status changed, deal stage changed, deal idle for N days, task overdue, message received, contract signed, renewal within N days), conditions (grade, stage, sector, amount, owner, channel, lead status) and actions (create a task, notify the owner or their manager, assign the owner, change lead status, send an SMS template, never to a do-not-contact number); rules start switched off, show their last 20 runs, cannot set themselves off, run at most 10 actions per change and never block it; idle, overdue and renewal rules run from the scheduler; three starter rules; Automations, Message templates and My tasks are in the command palette.
- Product knowledge and quoting schema (E15-01): one additive migration for the whole E15 epic: product knowledge fields and FAQs, competitors on deals, objections and discovery guides, sales assets, files on records, price rules, quotes with lines and approvals, discount limits, booking pages and meetings, deal rooms, tracked links and learning progress; every new table carries `organisationId`.
- Forecast snapshots (E17-04): every Monday the scheduler stores the forecast and every open deal's stage, amount, close date and grade (once a week, however often it runs), and managers can take one now; the Forecast page gains What changed: pick two snapshots and see the open pipeline for the quarter move from the old total to the new as a waterfall (added, pulled in, amount up or down, pushed out, won, lost, removed), with the deals behind each bar and a table view; forecast accuracy for the last quarter (closed over the commit taken at its start) closes the Known gap in the goals page.
- Targets and attainment (E17-03): managers and admins set a target per rep for a month or a quarter on the Forecast page; per rep and in total it shows target, closed, attainment, commit, best case, gap to target, pipeline coverage and whether the rep is hit, on track, at risk or behind, by the rule now stated in the dashboards spec; a period with no target says No target set; a rep sees their own row; the sales leaderboard shows each rep's quarter attainment beside closed value; every change audited.
- Outgoing webhooks (E18-05): admins on Growth and up add https endpoints in Settings, Webhooks, pick the record events to send (lead created or converted, deal created, stage changed, won or lost, quote accepted, contract signed, message received) and copy a signing secret shown once; events are queued and sent in the background as signed JSON, retried after 1, 5, 30, 120 and 720 minutes, then the endpoint is marked failing and the admins notified; a delivery log with Resend and a Send test event button; private and loopback addresses are refused; the events are under `webhooks` in `/openapi.json`. Also fixes the private-address check for IPv4-mapped IPv6 written in hex (`[::ffff:7f00:1]`), which the lead engine's page fetcher shares, and lists `POST /cases` in `/openapi.json`.
- Platform scale schema (E18-01): one additive migration for the whole E18 epic: teams with members and parent teams, territories, custom field definitions with a `customFields` column on leads, accounts, contacts and deals, a merge log, webhook endpoints and deliveries (the signing secret stored encrypted, as signing needs it), and push subscriptions; every new table carries `organisationId`.
- Won-deal handover (E19-04): winning a deal starts its handover once, from the checklist for its products (Settings, Handover: one per product and a default, with a built-in one until saved), with a delivery owner and steps due a set number of days after the win; the account moves Prospect to Onboarding, and to Active when the last step is done; the account drawer shows each handover's progress, days since the win, the steps with owner and due date, the deal's discovery answers, files and contract, and can text the customer a welcome from a template; overdue steps show on My tasks and raise one insight for the account owner; the Sales dashboard shows median days from won to live; every change audited.
- Support cases (E19-05): a Cases tab on the account drawer to log a case (subject, severity, contact, owner) and move it Open, Pending, Resolved, with open cases by severity above the tabs; help desks send cases to POST /api/v1/cases with an API key, a retry with the same external id returning the same case; an open High or Critical case puts Hold: open case and why on the account's recommendation cards and raises an insight for its owner; renewals list the account's open cases; every change audited. The health score does not count cases yet: that waits for the health formula to change in its own PR.
- Marketing and customer success schema (E19-01): one additive migration for the whole E19 epic: marketing consent on each contact (copied once from its account), segments and their members, campaigns and their sends with variants and send-time statistics, won-deal handovers with their templates and steps, and support cases; every new table carries `organisationId`.
- Funnel analytics (E17-02): the Sales dashboard gains a funnel for a date range, filtered by owner, sector and lead source: stage to stage conversion (a deal that went back still counts where it had been), median days in each stage, lead to deal and deal to won rates, median time from a lead coming in to its first touch, and lost reasons ranked by count and value, each figure opening the records behind it, with a table view; a rep sees their own, a manager their team; every stage change now writes its StageChange row in the same transaction as the move, and the demo seed gives its deals a stage history.
- Capture and visibility schema (E17-01): one additive migration for the whole E17 epic: stage changes (backfilled from the audit trail), sales targets, weekly forecast snapshots with their deals, connected mailboxes and the items synced from them, website visitors and their visits, and saved reports; every new table carries `organisationId`.
- Score calibration report (E16-07): Intelligence gains a section for managers and admins showing, for closed deals in a date range, the win rate by grade and by 20-point score band beside the win chance the score implied, and the win rate with and without each factor on the deal's record (budget confirmed, competitor named, full buying committee); a row with fewer than 20 closed deals says it is too few to judge; the score used is the one stored in ScoreHistory before the deal closed, never recomputed; it changes no weight.
- Proof material library (E15-09): a Proof material page (`/materials`) where marketing, managers and admins add case studies, datasheets and presentations with a title, kind, sector and products, and retire or restore them; the deal drawer offers the items that fit the deal's sector and products and sends one by email or SMS, or as a link to copy; a contact's SMS composer can attach a link to an item; each send makes a new link at `/m/<code>` that opens without signing in, even after the item is retired, and is counted; recommendation cards link to the material for their product. Sending as an attachment waits on the email API.
- Files on leads, deals and accounts (E15-06): a Files section on the lead, deal and account drawers uploads by button or drag and drop, renames, downloads and deletes files; allowed types and the 10 MB limit come from one table and a refused file says why; files are stored under the organisation's prefix and downloaded only through `/files/{id}`, which checks the user can open the record; a lead's files move to the account on conversion; an account erase deletes its files and the export lists them; uploads, renames and deletes are audited. Attaching a file to a message waits on the email API accepting attachments.
- Objection answers and discovery guides (E15-08): a Playbook page (`/playbook`) where admins and managers keep objections with approved answers, each optionally tied to a product and a sector, and discovery guides, the questions to ask for a product at a stage; the deal drawer shows the guide for the deal's products and stage, a rep ticks questions off with the buyer's answer (saved on the deal and noted on its timeline), and searches the objections that fit the deal; the quote and SMS composers can insert an objection's answer; objections show in the command palette search; the seed adds fictional starter guides and objections.
- Competitors and battlecards (E15-07): a Competitors page where admins and managers keep each competitor's strengths, weaknesses, how we win and questions to ask, and retire or restore them; reps name competitors on a deal in its drawer and read the cards there (naming any sets "competitor present" for the score, replacing the old yes or no switch); a deal lost to a competitor records which one; Intelligence shows the win rate with and without each competitor over a date range; the seed adds three fictional competitors named on the demo deals that had a competitor present.
- Product knowledge base (E15-02): a Product sheets page (`/products`) shows each product's summary, audience, benefits, specs, service level, prerequisites, availability and common questions, with a completeness count, an honest Not written yet state and who last changed it; admins and managers write sheets, everyone reads and searches them; sheets open from Settings > Products, recommendation cards, a deal's products and the command palette; the seed gives every seeded product a full fictional sheet.
- Discount approval (E15-05): each role has a limit on the discount it may give by hand (defaults in code, set per organisation in Settings > Products); a quote over the sender's limit cannot be sent and goes to Pending approval with a reason, managers who could approve it are notified and approve or reject with a comment from the deal drawer, nobody approves their own quote or above their own limit, a changed quote needs approval again, and a contract made from an accepted quote cannot be lower than it.
- Quotes (E15-04): a Quotes section in the deal drawer builds a quote from the catalogue with live pricing, sends it by email, SMS or a copied link (logged on the timeline) and follows it Draft, Sent, Viewed, Accepted, Declined or Expired through a transition table; a sent quote is never edited, a change makes a new version; the buyer reads it, downloads the PDF and accepts or declines at `/quote/[token]` (token hashed at rest); accepting sets the deal's annual value and products and the contract form starts with the quote's lines.
- Pricing rules (E15-03): each product can have quantity tiers, a term discount, a volume discount, a bundle discount and a setup fee, edited by admins in Settings > Products with validation and a live worked example; `priceQuoteLine` and `priceQuote` return the price and every rule applied with what it took off; the pricing spec (`docs/01-product/06-pricing-spec.md`) has six worked examples, each a unit test.
- Follow-up: database tables for tasks, message templates, sequences, automation rules and the Nurture lead status (E14-01). No screen changes yet.
- Docs: 50 tickets in six new epics (E14 to E19) for turning leads into customers: follow-up, product knowledge and quoting, the AI sales assistant, capture and visibility, platform scale, marketing and customer success.

### Fixed

- Engagement: on phones the Log engagement button no longer covers the search box; it wraps below the filters.
- Demo data: the seed adds 12 fictional open leads, so the Leads page is not empty in a demo. Reruns never duplicate them.


### Fixed

- The nightly scheduler takes a Postgres advisory lock for each tick, so with more than one app
  instance only one runs the job and the others skip that tick.
- /engagement: the log counter reads "600 of 600 events, all time", so it is not mistaken for
  the chart's last-12-months count. `FilterBar` takes an optional `countLabel`; other lists are
  unchanged.
- Flaky tests: the ABM "a row opens the committee map" e2e waits for hydration and clicks once;
  `nightly.int.test.ts` holds the scheduler lock for its run and gives the job time to finish.

### Added

- E9-10: Messages page (`/messages`, sidebar under Engagement, with an unread count). Reps message
  customer contacts by SMS, email and WhatsApp through BalloAds, one thread per contact with the
  account, open deals and latest engagement beside it. Failed sends show Failed with Retry;
  delivery receipts mark messages Sent; replies arrive through the BalloAds webhook as unread.
  New `WHATSAPP` engagement type (migration `20261203090000_engagement_whatsapp`, scores 0 points),
  `BalloAdsWhatsAppAdapter` with its mock, and BalloAds `requestId`/`results[]` response parsing.
- Brutus on phones: an open record has its own Brutus button beside the close button, since
  the record covers the top bar. Brutus opens over the record and answers about it.
- E10-04: `e2e/smoke-flow.spec.ts` and `pnpm test:smoke`, a UI-only smoke test (sign in,
  Kanban drag, score drawer, e-signature) that also runs against a deployed app with
  `E2E_BASE_URL`.
### Added

- Self-service password reset: "Forgot password?" on `/login` opens `/forgot-password`, which
  emails a single-use, 30-minute link (`/reset-password/<token>`) through the email adapter
  (logged in `IntegrationLog`). Same answer whether or not the account exists; rate-limited per
  email and per caller; only the token's hash is stored (new `PasswordResetToken` table); the
  change is audited and closes every other open link. Expired, used and invalid links each say
  so and offer a new one. Admins can still set a user's password.

### Changed

- Deploy notes for multi-tenancy (runbook, "Multi-tenancy: what the deploy of ADR-005
  changes"): the migration moves existing data into an organisation named "Infratel" (slug
  `infratel`); everyone must sign in again, because old session tokens carry no organisation;
  webhook URLs need `?org=<slug>` (`/api/v1/webhooks/balloads`,
  `/api/v1/webhooks/email/inbound`); `User.role`, `teamId` and `active` moved to `Membership`;
  `Product.code` is unique per organisation, no longer across the database.
- Docs brought in line with the SaaS: AGENTS.md, README, vision, PRD (new section 6), goals (new
  G8), architecture, data model, API spec, adapters, security, definition of done, test
  strategy, test cases (TC-90 to TC-99), seed spec, runbook, and epic E12 in the tickets.

### Added

- E12-14: the platform admin console, `/platform`. Users with `platformAdmin` see every
  organisation (plan, status, trial end, active members, created date) and can suspend and
  reactivate one, change its plan, extend or end its trial and set it active.
  - Every command is audited in the affected organisation's log with the platform admin as
    actor. For anyone else the console is a 404, by URL and by API.
  - A suspended organisation is now closed everywhere: a session opened before the suspension is
    closed on its next request, and a BalloAds delivery receipt that names no slug is refused
    (both were gaps).
  - Migration `20261203120000_organisation_suspended_from`: `Organisation.suspendedFrom`.
  - The seed makes `admin@compass.zm` a platform admin on local, dev and stage, never on prod;
    `pnpm db:seed --platform-admin=<email>` names the first one there (runbook).
- E12-11: the end of the trial is enforced. A trialing organisation whose `trialEndsAt` has
  passed is read-only until it is ACTIVE: members sign in, read and export, and every change is
  refused with FORBIDDEN and a message that says how to continue.
  - One rule, `organisationAccess` (`src/lib/organisation-access.ts`), asked in two places so no
    mutating path can miss it: the tenant client refuses every write, and `withAudit` refuses an
    audited action before it starts.
  - API keys read but do not write; a signed webhook is answered 403 and stores nothing; the
    public enquiry form of the organisation shows a notice in place of the fields; the nightly
    job skips it.
  - A banner on every app page says the trial has ended. There is no payment screen yet, so an
    admin is sent to the BalloCRM team's form (`/enquiry`); other members are told to ask an
    admin.
  - Active organisations and organisations on Enterprise are never affected.
- E12-13: invitations by email. An Admin invites an email from Settings, Users & Roles with a
  role and a team; the person gets a link (`/invite/<token>`, public) that works once, for 7
  days. A new person sets a name and password; an email that already has an account signs in
  and accepts, keeping its name and password. Accepting creates the membership. Pending
  invitations are listed on the Users tab and can be sent again (a new link) or revoked. The
  seat limit is checked when inviting and again when accepting. Only a hash of the token is
  stored; every step is audited. No schema change: the `Invite` table was already there.
  `assertSeatFree` moved from the cims module to `src/modules/organisations/mutations.ts`.
- E12-18: Settings has a "Pipeline stages" tab (Admin only) to change the stage settings after
  onboarding: each stage's name, win probability and whether it is used. It saves through the
  same audited `saveStageSettings` as onboarding and uses the same editor
  (`src/components/shared/stage-editor.tsx`). Each rule's message now names its stage and field,
  so it shows next to that field, in Settings and in onboarding; a stage that holds open deals
  has its switch locked and says why; saving asks for confirmation because every open deal is
  rescored (`e2e/settings-stages.spec.ts`).
- CSV export and import. "Export CSV" on Leads, Accounts and Pipeline downloads the list as it is
  filtered (all pages), through `GET /api/v1/export/{leads|accounts|opportunities}.csv` with the
  list's own visibility rules; money in kwacha with two decimals, dates ISO 8601 UTC; each export
  is audited. "Import CSV" on Leads previews every row against the lead form's rules, imports
  the valid rows (up to 2,000) and lists the skipped ones by line; one audit entry per import.
  Template at `/api/v1/import/leads-template.csv`. Cells that a spreadsheet would run as a
  formula are written with a leading apostrophe.
- E5-08: Brutus chat answers from the records instead of a placeholder. It names the Focus List
  deals to work first, explains a deal's grade and how to raise it, sums up the pipeline or one
  stage, describes an account, and lists contracts ending within 90 days, each with links to
  the records. Questions about "this deal" or "this account" use the record open in the
  drawer. Answers come from the same RBAC-filtered queries as the screens, and every number is
  rule output (ADR-002); no model is called. On desktop Brutus stays usable beside an open
  record, which now centres in the space beside it; Escape closes the record before Brutus. On
  phones the sheet closes when a record link is followed.
- `pnpm verify`: the local gate that replaces CI (lint, typecheck, unit + coverage, integration,
  build, e2e on the production build), with `--fast` and `--no-e2e`; a pre-push hook runs the
  fast part. `docs/04-delivery/05-git-workflow.md` has the day-to-day routine without CI.
- E12-01 to E12-08: BalloCRM is a multi-tenant SaaS (ADR-005). It was a single-company install
  built for Infratel; now any B2B sales team can sign up and work in its own organisation.
  - Organisations and memberships: `Organisation` is the tenant, `Membership` holds a person's
    role, team and active flag in it (one email, several organisations), and every business
    table carries `organisationId`. `Invite` is a table only so far.
  - Isolation: every module reads and writes through `tenantDb(organisationId)`
    (`src/lib/tenant-db.ts`, rule in `src/lib/tenant-scope.ts`); a write that skips it fails.
    Each module has an `isolation.int.test.ts` proving one organisation cannot read or change
    another's data.
  - Session and switching: the session names one organisation (JWT claims `org`, `role`,
    `teamId`); sign-in opens the one used last; the organisation switcher moves between them and
    a signed-in person can set up another organisation.
  - Sign-up at `/signup`: creates the person, their organisation on a 14-day trial and an Admin
    membership, then goes to onboarding. Rate-limited.
  - Plans in `src/lib/plans.ts`: Starter K450 and Growth K950 per user per month, Enterprise on
    request. The seat limit (5, 25, unlimited) is enforced when adding or reactivating a member.
  - Pricing at `/pricing` and on the landing page (`e2e/pricing.spec.ts`).
  - Stage settings per organisation (`PipelineStage`): each stage's name, win probability and
    whether it is used; the six stages stay fixed.
  - Onboarding at `/onboarding`: the admin describes the business, Brutus drafts the stage
    settings and a starter product list, and nothing is saved until the admin confirms. A bad
    reply falls back to the standard template.
  - Public entry points name their organisation: API keys belong to one, webhooks take
    `?org=<slug>`, the lead form is `/enquiry?org=<slug>`, and the nightly job runs once per
    organisation. New variable `PLATFORM_ORG_SLUG` (default `ballo`).
  - Seed: the demo organisation is "Luangwa Networks" (`luangwa`); "Ballo" (`ballo`) is the
    platform's own.
  - Not built yet (E12-09 onward): row-level security, billing and payment, enforcing the trial
    end, emailed invitations, a platform admin console,
    per-organisation sectors, currency and time zone, free-form stages, per-organisation webhook
    secrets and recommendation rules.

### Fixed

- Brutus no longer reads an off-topic "how is the weather?" as a question about an account. Small
  talk ("how are you", "thanks", "who are you") gets a short reply, a question outside the
  records gets a plain "that's outside what I can see" with suggestions, and the help reply is
  shorter. "How is ..." counts as an account question only when it names one.
- The Account 360 drawer no longer logs a React duplicate-key error: the eSPF sync and the
  marketing consent toggle were both keyed by the account id.
- A deal reassigned to a rep on another team's account now shows on their board, opens from their "assigned to you" notification and counts in their focus list and dashboards. Deals were only visible through the account's owner.


### Fixed

- Engagement: the chart total now reads "events in the last 12 months", so it no longer looks at odds with the log's all-time count.
- ABM: the account plan and playbook sit above the committee maps in the account modal, and "Generate from deal gaps" leaves a new plan's objectives and strategy empty instead of saving "Not set yet." (older plans with it read as empty).
- Lists on phones: the whole row card opens the row, not only its title.
- Renewals: its own loading state with the Renewals title.
- Settings: the section tabs no longer collapse to nothing when a tab's content is tall, so every tab can be reached again.


### Added

- Notifications: when a contract becomes Signed, the account's owner and the person who sent it
  for signature are told (once each, or once if they are the same person); the notification
  opens the contract. Contracts now record who sent them (`Contract.sentById`).
- Pipeline: managers and admins can change a deal's owner from the deal form (an active user
  only, audited); the new owner gets a "deal assigned to you" notification that opens the deal.
  Reps keep their deals as before.
- CI: the e2e job runs MinIO and the mock-integrations service, so the contract generate, send
  and sign flow and the call, SMS and eSPF spec run in CI instead of their "down" or skipped
  paths. The e2e sign-in now waits as long as the test allows instead of a fixed 15 seconds.

- Lead engine web search and page fetch (E13-07). `webSearch()` asks Brave Search first and
  Google Programmable Search when Brave fails, or recorded fixtures with no keys or in mock mode;
  results are cached and capped per organisation per day. `fetchPage()` reads public HTML, text
  and PDF pages (PDF through the new `pdfjs-dist` dependency), obeys robots.txt, refuses LinkedIn,
  Facebook, Instagram, X and TikTok and any private address (checked on every redirect and pinned
  for the connection), throttles per host and caps time, size and redirects. Every search and
  fetch writes an IntegrationLog row (`SEARCH` or `WEB`); neither ever throws. New variables:
  `BRAVE_SEARCH_API_KEY`, `GOOGLE_SEARCH_API_KEY`, `GOOGLE_SEARCH_ENGINE_ID`.
- E7 Contracts, the whole epic. Three seeded templates (Master Services Agreement, Service Level
  Agreement, Order Form) with `{{mergeFields}}`, matched by name so reseeding never duplicates them
  (E7-01). `/contracts` lists contracts with search and loading, empty and error states; Legal,
  managers and admins create one from a template, with a merge form prefilled from the account and
  a preview with nothing left in `{{ }}`, saved as an audited DRAFT (E7-02). Generate renders the
  PDF with @react-pdf/renderer and stores it in MinIO; `/contracts/{id}/pdf` downloads it; if
  storage is down the user sees why and the contract stays a draft (E7-03). Send creates ordered
  signers with single-use tokens and emails each a link through the email adapter (logged in
  IntegrationLog), with a Draft, Sent, Partially signed, Signed progress bar (E7-04). The public
  `/sign/{token}` page has a canvas signature pad; signing stamps signature, name, time and IP on
  a Signatures page with pdf-lib and moves the contract to PARTIALLY_SIGNED or SIGNED; a used link
  says so (E7-05). `/contracts/renewals` lists contracts ending within 90 days with a 90/60/30
  chip, and the insights job adds a CONTRACT_RENEWAL insight at each mark, never duplicated
  (E7-06). Won deals get [Generate contract], prefilled with account, products and annual value
  (E7-07). New dependencies: `@react-pdf/renderer`, `pdf-lib`, `@aws-sdk/client-s3`.

### Fixed

- Demo warm-up: Brutus calls are paced at 40 a minute, under Brutus's limit of 60 per product.
  Before, the warm-up made about 135 calls at once after a seed and Brutus refused about half
  (429), leaving template text until the next night (seen on dev).
- Brutus: only the launcher for the current width is mounted (the hidden one ran its WebGL
  avatar on every page), and the desktop pill sits under modal backdrops instead of above them.
- Demo warm-up: the nightly job now asks Brutus again for narratives and one-liners whose
  cached text is the template, when Brutus can be used. Before, text cached while Brutus was
  not reachable stayed the template until the facts changed (seen on dev).
- First run on an empty workspace: Accounts' empty state and New opportunity (with no accounts)
  explain that an account comes from converting a lead and offer "Add a lead" instead of an
  empty picker. Managers and admins can give a lead an owner (or send it back to the pool) from
  the lead form and the API (`ownerId`); a rep's value is ignored and the owner must be an active
  user. The bell opens the insights feed and shows its dot only when there are undismissed
  insights (it was always on and did nothing). Phones get the black Quick add button in the top
  bar. A deal named after its company no longer shows the name twice on its card.
- Toasts sit at the top centre on phones, so an error toast no longer covers the Convert or
  Save button at the foot of a drawer. The Focus List e2e test dates "quiet" deals from the
  current time, so it no longer fails before 10:00 UTC.

### Added

- Notifications: a `Notification` table and `src/modules/notifications` (create, list, unread
  count, mark one or all read, audited). The bell in the top bar shows an unread count only when
  there is something new and opens a panel (title, body, time in Africa/Lusaka, unread styling,
  Mark all read, loading, empty and error states), refreshed every minute and on open. Producers:
  a deal you own moved or edited by someone else, a new deal on your account, your lead converted
  by someone else, a lead routed to you by intake, and a new warning or opportunity insight on
  your account. Nobody is notified about their own action. The seed adds a few per demo user.
- Quick add is a menu of the create actions the role may use (New lead, New opportunity, Log
  engagement), each opening the real form; on phones it is a round icon button.

- Account plan editor and playbook checklist in the ABM drawer (E3-04): write and edit the
  objectives, strategy and playbook tasks (with due dates); ticking a task saves at once, is
  rolled back with a message if the save fails, and persists. Admin, manager and marketing only;
  every change is audited.
- Engagement by month chart on /engagement (E3-06): events per month for the last 12 months,
  stacked by kind, with a "what this means" note, a table view by event type, an empty state,
  and totals that follow the log's filters.

- Edit account: the Account 360 Overview has an Edit account button that changes the name,
  sector, tier, lifecycle, city, website, employees and sites, and (managers and admins) the
  owner, who must be an active user. Owners and managers can edit; it is audited. Nothing could
  change these before, so a fresh workspace could never make a Tier 1 or 2 account for ABM.
- Settings, Products: admins add products to the catalogue (code, name, category and list price
  in kwacha a year) and change a product's name, category or price; the code never changes.
  Audited. The catalogue came only from the seed before, so a fresh workspace had nothing for
  deals, services, recommendations or demos to use.
- E5-07: narratives and Focus List one-liners now use Brutus's own `crm-narrative` task
  instead of `content-generation`. `src/lib/llm.ts` sends the rule output as a list of facts
  (`recommendationTask`, `focusTask`), with the numbers a reply may use and the other products'
  names it may not; Brutus refuses its own reply when it leaves the facts, and `acceptNarrative`
  still checks every reply here, and now also rejects one cut off before its full stop (a fault
  seen in real output). The cache key and the template fallback are unchanged.
- Brutus copilot shell: an "Ask Brutus" launcher (⌘J) opens a docked island beside the content
  panel (a bottom sheet on phones), lime glow in light mode and ink in dark, with the animated
  Brutus avatar. Chat answers are not wired yet.
- E10-02: demo data generation. The nightly job (which also runs a minute after a seed, when
  the scheduler finds deals the engine has not scored) now ends with `warmDemoCache`: it stores
  the top three recommendations of every account with a service in `Recommendation`, and caches
  their narratives and the one-liner of every row of every user's Focus List in `AiArtifact`.
  Brutus writes the words when it is reachable; otherwise the template is cached in its place
  (model `template`), so the demo's screens show text with the network off (TC-43, TC-83) and
  still mark only real AI text as AI. Insights were already rebuilt by the job (E5-06);
  `prisma/seed-insights.test.ts` proves the seeded data gives at least six insight types.
- E10-07: 390px pass. `e2e/mobile-390.spec.ts` walks every screen of the app (20 routes, with
  the tabs and switches behind them) and fails on any sideways page scroll, and checks on a
  phone-sized screen that the nav collapses behind the menu button, wide tables scroll inside
  their own box, detail views take the full width and the kanban scrolls column by column
  (TC-81).

- E3-05: playbook tasks from grade gaps. "Generate from deal gaps" on the ABM account plan adds
  a playbook task for each next best action of the account's open deals (taken from each deal's
  score explanation), due in a week, for example "Add a technical stakeholder (Kafue Bank -
  DRaaS)". Tasks already on the playbook stay as they are and nothing is added twice; the plan is
  created when the account has none. `playbookFromGaps` is pure; `generatePlaybook` needs
  "abm.manage" and is audited.

- E6-05: sales dashboard at `/dashboard/sales`, with Executive | Sales tabs on both dashboards.
  Pipeline by stage (count, value, weighted: computed by the kanban's own `buildBoard`, so the
  totals equal the board's columns), the conversion funnel, stale deals (no activity for more
  than 14 days), the grade distribution of open deals and the rep leaderboard. A rep sees their
  team's deals, a manager everyone's. Playwright spec in `e2e/sales-dashboard.spec.ts`.

- E6-04: the executive dashboard gains the top ten accounts by ARR, each with the grade badge of
  its biggest open deal and a link to Account 360, and a chart comparing the win rate of deals on
  accounts that toured the data centre with those that did not (title, unit, the counts on
  hover and a "what this means" line). `topAccountsByArr` and `tourWinRates` are pure; both are
  checked against SQL in the integration tests.

- E6-03: sector drilldown at `/forecast/vsi/[sector]`, opened from a row of the Vertical Sales
  Index (on Forecast and on the dashboard). It shows the sector's place on the index, its ARR
  trend over twelve months (line), product mix (donut), accounts by ARR (each opens in Account
  360), top five open deals with grade badges, and the whitespace matrix with owned and
  recommended products and their probability (TC-52). An unknown sector is a real 404 and a role
  without the executive dashboard a real 403, so the Forecast index moved into a route group to
  keep its loading state from covering this page. Playwright spec in
  `e2e/sector-drilldown.spec.ts`.

- E6-02: Vertical Sales Index. `buildVsi` (`src/modules/dashboards/service.ts`, pure) ranks the
  eight sectors by annual recurring revenue and gives each its growth against the start of the
  quarter and against a year ago, weighted pipeline, rank movement since last quarter and
  penetration. `/forecast` shows the table (with an ARR bar per sector and the movement in words
  and an arrow) above the monthly forecast; the dashboard carries the same table. Roles without
  the executive dashboard are told where their own figures are. The seed staggers subscription
  start dates so the index shows growth and movement. Playwright spec in `e2e/vsi.spec.ts`.

- E6-01: executive dashboard at `/dashboard`. KPI strip: total ARR, weighted pipeline, this
  quarter's forecast (commit / best case), win rate over 12 months and average deal cycle. Below
  it, the monthly forecast of closed, commit and best case as a bar chart (Recharts) with a
  legend, an explanation and a "View as table" switch. Definitions follow the dashboards spec
  and live in `src/modules/dashboards/service.ts` (`executiveKpis`, `forecastByMonth`); commit is
  a subset of best case, so it can never exceed it. Sales reps and legal, who do not have the
  executive dashboard, get links to the Focus List and Pipeline. Seeded deals now have a
  realistic created date. Playwright spec in `e2e/dashboard.spec.ts`.

- E5-06: automated insights feed at `/intelligence`. Nine rules
  (`src/modules/intelligence/insights/service.ts`, pure) read the pipeline, accounts, engagement
  and contracts: quiet Gold or Platinum deals, stale deals, deals closing without a budget,
  Negotiate deals with no economic buyer, the sector holding the most pipeline, renewals with a
  cross-sell recommendation, tour against no-tour conversion, at-risk accounts and sector
  whitespace. Each insight has a type, severity, link and dismiss. The nightly job rebuilds the
  feed (`refreshInsights`); an insight that is still true keeps its row, so a dismissal
  persists (TC-44). The page filters by severity (in the URL) and dismissing is audited and can
  be undone. Playwright spec in `e2e/insights.spec.ts`.

- E5-05: whitespace matrix. `buildWhitespaceMatrix` (pure) turns a sector's accounts and the
  catalogue into accounts x products, each cell owned, recommended (with the rule engine's
  probability) or neither, with the whitespace value (recommended products x list price) per
  account and in total. `getSectorWhitespace` loads it for the accounts a user may see, and the
  `WhitespaceMatrix` component (`src/components/intelligence/`) draws it. The sector drilldown
  (E6-03) is the screen that uses it.

- Landing header: see-through over the hero, then a floating frosted pill once the page scrolls
  (option B in `header-scroll-options.html`).
- Login page: "something." in the greeting gets the lime line shadow, and the logo settles on load.
- Logo "Lime north": the compass needle's north half is lime, in the header, sidebar and favicon.
- Logo motion: the needle settles on load and turns with scroll on the landing header, wobbles
  on hover, and spins in the loader pill; a pulse variant is ready for Brutus.
- Warm stone neutrals replace the flat greys (light and dark), and one key word per landing
  heading gets a lime striped line shadow (`LineShadowText`).
- Lime signal colour (`--signal`) as the one strong element: hero buttons and Quick add, the
  active nav item and tabs, the highlighted KPI and chart bar, the "New" tag and a nebula tint.
- E5-04: Focus List AI one-liners. Every row's one-line reason now comes from `src/lib/llm.ts`
  (`withFocusOneLiners`): the cached `FOCUS_ONELINER` text when the row's facts were described
  before, so a reload makes no call; a new Brutus reply when they were not; and the row's
  template reason when `BRUTUS_API_KEY` is unset, Brutus fails or the reply does not pass
  `acceptOneLiner` (the same checks as recommendation narratives, with a shorter limit). Rows
  are asked for together, so the page waits 5 seconds at most.

- E5-03: recommendation cards on Account 360. The Overview tab shows the account's top three
  cross-sell recommendations (product, adoption probability, list price, reasons and one or two
  sentences). The rules run on every read, so a demo logged a moment ago already counts; the
  words come from the `AiArtifact` cache or the template, and reading never calls Brutus.
  "Regenerate" (managers and admins, audited) asks Brutus again and stores the result in
  `Recommendation`. "Create opportunity" opens the new-deal form prefilled with the account, a
  name, the product and its list price (TC-42). Playwright spec in `e2e/recommendations.spec.ts`.

- E5-02: Brutus narrative service. `generateNarrative` in `src/lib/llm.ts` posts the prompt to
  `{BRUTUS_API_URL}/brutus/v1/tasks` with the Bearer key, caches every accepted reply in
  `AiArtifact` (a repeat makes no call; a changed prompt or "regenerate" calls again and replaces
  the row), and returns the template when the key is unset, Brutus errors, takes over 5 seconds,
  sends something unreadable or sends text the checker rejects. It never throws. The logic is in
  `src/lib/narrative-client.ts` with the transport, store and environment passed in, so no test
  calls Brutus. `buildRecommendationPrompt` and `acceptNarrative`
  (`src/modules/intelligence/narrative/`) are pure: the prompt holds only the rule engine's
  facts, and a reply with a number or product that is not in them is rejected.

- E5-01: cross-sell rule engine in `src/modules/intelligence/recommender/`. `recommend` applies
  the spec's six rules (a table in code), adds the six modifiers (another table), clamps the
  probability to 0.05 to 0.95 and returns each product with its probability, estimated value and
  reasons; `topRecommendations` keeps the top three. `peerAdoption` feeds rule 6 and
  `recommendationTemplate` is the spec's fallback sentence. A test keeps the code tables equal
  to `prisma/seed/recommendation-rules.json`.

- E4-06: Focus List at `/pipeline/focus`, one click from Pipeline. Open deals are ranked by
  priority = weighted value x urgency (1.5 when the close date is under 30 days away, 1.2 when
  the deal has been quiet for more than 14 days, else 1.0). A rep sees their own top 5, a manager
  the top 10 across owners. Each row has the rank, deal, account, grade badge, weighted value, an
  urgency chip, a one-line reason with the next step, and Open, which shows the deal's drawer.
  `rankFocus`, `urgencyFor` and `focusReason` are pure functions in
  `src/modules/intelligence/service.ts`. Playwright spec in `e2e/focus-list.spec.ts`.

- E4-05: nightly recompute job. `runNightlyJob` rolls up account health and recomputes every open
  opportunity, writing a `ScoreHistory` point where the score or grade changed. A deal with no
  activity for more than 30 days drops a grade through the scoring rules, its explanation says
  why, and a second run changes nothing. An in-process scheduler (`src/instrumentation.ts`,
  `src/modules/intelligence/scheduler.ts`) runs it after 02:00 Lusaka on dev, stage and prod, and
  also whenever there are open deals the engine has never scored (straight after a seed). Run it
  by hand with `POST /api/v1/admin/jobs/nightly` (ADMIN). New optional `JOBS_ENABLED` variable.

- E4-04: grade badges everywhere a deal shows. Pipeline has a Board | List switch (`?view=list`):
  the list shows each open deal with its stage, grade badge, value, weighted value, owner and
  close date, uses the same search and owner, grade and sector filters, and opens the same
  drawer. Account 360's Overview lists the account's open deals with their grade badges, one
  click from the deal. Kanban badges update without a reload after a recompute. Playwright spec
  in `e2e/grade-badges.spec.ts` (TC-13).

- E4-03: score explanation in the deal drawer. A new Score tab (the tab is in the URL,
  `?tab=score`) shows the summary card, where the points went (waterfall), all eight factors
  with their impact sign and multiplier, the grade scale with the points or rule to the next
  grade, up to three next best actions with the points each would add (clicking one opens the
  form that does it) and the score history as a sparkline. Everything is built on the server by
  `toScoreView` and `getScoreView` in `src/modules/intelligence/`; a deal that was never scored
  is scored on first view. Playwright spec in `e2e/score-explanation.spec.ts`.

- E2-06: account health roll-up. `accountHealth` (lifecycle x (1 - open escalations x 0.1), per
  the scoring spec) and the `rollUpAccountHealth` job in `src/modules/intelligence/`, which stores
  `Account.healthScore` and rescores the open deals of every account whose health changed. An
  open escalation is an engagement event with `meta.escalation = "OPEN"`. The opportunity score's
  health factor now uses this value and names the open escalations in its label.

- E4-02: `recomputeOpportunity` and `recomputeAccountOpportunities` in
  `src/modules/intelligence/mutations.ts` store the score, grade, weighted value and explanation
  and add a `ScoreHistory` point whenever the score or grade changes. A change to a deal (create,
  edit, stage move, lead convert), its buying committee, or an engagement event on its account
  (logged, inbound email, reply webhook, intake) recomputes inside the same request.

- E4-01: `computeScore` in `src/modules/intelligence/service.ts`, a pure function that returns the
  opportunity score, grade, weighted value, the eight factors with their impact sign and the
  next best actions, exactly per the scoring spec. Every band is a table in code. The spec's
  worked example (Negotiate, committee 0.7, engagement 60) gives 58 / GOLD in a unit test.

- E9-09: lead intake. Leads now come in on their own from four channels, all through one set of
  rules in `src/modules/pipeline/intake/` (`ingestLead`): the public website form at `/enquiry`
  (honeypot and rate limit), inbound email from an unknown sender (E9-03), BalloAds SMS and
  email replies from an unknown sender (E9-08), and `POST /api/v1/leads/intake` with an API key.
  Repeats are not new leads, contacts get an engagement event instead, a second message from the
  same person is added to their open lead, and company, name, phone and sector are filled from
  the email address and message. New `Lead.channel` (enum `LeadChannel`), `channelRef` and
  `intake` columns (additive migration); `/leads` shows and filters by "Came in via".
  `POST /api/v1/leads` (plain create) and `GET /api/v1/leads` are implemented too.

### Changed

- Detail views across the app (deals, accounts, leads, engagement, users) open in a centred
  modal instead of the docked side drawer.
- Seed: every seeded deal's score, grade and weighted value is now computed from its seeded
  facts with the scoring spec's formula (it used to be a hand-picked number), and the facts are
  shaped so the result is a sensible spread: 6 Platinum, 16 Gold, 18 Silver and 95 Bronze open
  deals, with the worked example "Zambezi Commercial Bank - DRaaS" really computing to 58 / GOLD
  (TC-20). `prisma/seed-engine.test.ts` runs the real engine over every seeded deal and fails if
  one number differs. Events were all landing on five accounts; they are now spread over every
  account. The seed spec's "stale Platinum" line is replaced by quiet Gold deals, because a
  stale Platinum deal cannot exist under the scoring spec.

- Landing page redesigned in the app's own monochrome look: white shell, grey rounded panels,
  white cards, the app's buttons and "b" mark. The hero preview is built from `KpiCard`,
  `GradeBadge` and `EntityAvatar`; a new Grading section shows the spec's worked example
  (Gold · 58) with its factors; the Modules section is generated from `primaryNav`. Gradients,
  glows and the blue accent are gone. Playwright spec in `e2e/landing.spec.ts`.

### Added

- Nebula backdrop behind the landing hero (replacing the waves there) and the login greeting:
  `NebulaBackdrop` on the MIT `components/ui/nebula-space-background.tsx`, tinted from the
  monochrome tokens, drifts for 10 seconds then rests.
- E10-06: Index on engagement events by deal (the deal drawer's activity list); an integration test
  proves the Kanban, deal drawer and Account 360 loaders run a fixed number of queries (no N+1).
- E8-04: `/openapi.json` (public, OpenAPI 3.1) generated from the zod schemas with `z.toJSONSchema`,
  covering every route in the API spec; Settings, API docs shows it in Swagger UI with Authorize
  for an API key.
- E8-06: ⌘K / Ctrl+K search: accounts, contacts, opportunities and contracts in the command
  palette, grouped, five a group, only records the user may see; Enter opens the record.
  `GET /api/v1/search?q=`.

- E10-01: Seed v1 (`prisma/seed-demo.ts`): 60 accounts, 180 contacts, 110 subscriptions, 150 deals
  with every grade (the Zambezi Commercial Bank - DRaaS worked example at 58/GOLD), 600 engagement
  events (DC-tour accounts win more often) and 25 contracts (6 ending within 90 days). Deterministic,
  dates relative to today. `pnpm db:seed --minimal` keeps the 5 starter accounts; CI uses it.

- E8-05: Data protection (admins only): Settings, Data protection tab with per-account marketing
  consent, JSON export (account, contacts, deals, contracts) and erase (contacts anonymised, deals
  and contracts kept; confirm by typing the account name), plus the policy text. Consent also shows
  on the account Overview, switchable by admins. EXPORT and ERASE are audited with counts only.
  `POST /api/v1/admin/data/export/{id}` and `/erase/{id}`.

- E8-03: Settings, API keys (admins only): make a named key that acts as a chosen user; the full
  key (`bcrm_...`) is shown once and only its SHA-256 is stored; last used is recorded; revoke it
  (audited). `Authorization: Bearer <key>` works on `/api/v1` with the owner's role and row
  filters; an unknown or revoked key, or a deactivated owner's, gets 401. New
  `GET /api/v1/accounts` and `/api/v1/admin/api-keys`; the admin user and audit routes take keys too.

- E8-02: Settings, Audit log (admins only): newest first, 25 a page; filters by record type, by who
  and by a Lusaka date range, combined, plus a search on the record id, all in the URL; a row
  expands to its before/after values. `GET /api/v1/admin/audit` answers 403 to non-admins.
- E9-03: Inbound email webhook `POST /api/v1/webhooks/email/inbound`. Signed with
  `x-signature: sha256=<HMAC-SHA256 of the raw body>` keyed by `EMAIL_WEBHOOK_SECRET` (checked in
  constant time); a bad or missing signature is 401 and writes nothing. An email from a known
  contact becomes an EMAIL_IN event on that contact's account timeline and recomputes the
  account engagement score (+3); an unknown sender is logged in IntegrationLog with no event; a
  repeated `messageId` is logged once. Rate-limited to 60 calls a minute per IP (in memory).

- E3-01: Engagement log at `/engagement`: log a DC tour, demo, event or meeting against an account
  (optional contact, open deal and product, date up to today, notes) from the drawer, then search
  and filter the event log by type. Logging recomputes and stores the account engagement score
  in the same transaction (scoring spec: DC tour 25, Demo 20, Event 10, Meeting 8, Email replied
  3, last 90 days, capped at 100); `recomputeAccountEngagementScore` in
  `src/modules/engagement/mutations.ts` is the hook for other modules. Reps, marketing, managers
  and admins can log, on accounts they can see. Playwright spec in `e2e/engagement.spec.ts`.
- E3-02: Buying committee per opportunity: add, edit (role, engaged) and remove members from the
  deal drawer and the ABM account drawer, through audited server actions (deal owner, MANAGER or
  ADMIN). The CommitteeMap shows roles as columns, contacts as chips by stance, a Blocker column
  when someone blocks, coverage and the missing scoring roles. `committeeCoverage()` in
  `src/modules/abm/service.ts` computes the scoring spec's `c_bc` (0.4 / 0.3 / 0.2 / 0.1) for the
  scoring engine (E4-02). Unit, int and Playwright (`e2e/committee.spec.ts`) tests.
- E3-03: ABM tab in Accounts (`/accounts?tab=abm`, with `/abm` as a shortcut): strategic Tier 1
  and Tier 2 accounts with sector, tier, owner, ARR, engagement and open pipeline, searchable,
  tier filter and sortable columns, all in the URL. A row opens the drawer with each open deal's
  buying committee map and a read-only account plan. Only ADMIN, MANAGER and MARKETING see the
  tab; anyone else gets 403. Aggregation in `src/modules/abm/service.ts` (unit tests), query int
  tests, Playwright spec in `e2e/abm.spec.ts`.
- E0-02: `docker compose up` boots the whole local stack with no profile: db, MinIO,
  mock-integrations, a one-off `migrate` job (migrations, then the seed) and the app on :3000.
  MinIO, mock-integrations and the app now have healthchecks (db already had one), and the app
  waits for all of them plus a successful `migrate`. `.env.example` explains which values compose
  overrides and its `AUTH_SECRET` placeholder now meets the 32-character minimum.

- E9-02: `mock-integrations` Express service on port 4100 with a `/health` healthcheck and its
  own Dockerfile: SMS (QUEUED, then a delivery receipt to the app webhook 2s later), telephony
  (callId, 1 to 6 minute duration), ERP (`ERP-xxxx`, line items echoed), eSPF (`ESPF-xxxx`,
  status alternating ACTIVE/SUSPENDED) and email (messageId). SMS and email accept the BalloAds
  paths, bodies and error shape, so switching `INTEGRATION_MODE` changes no calling code.
- E9-08: BalloAds live adapters for SMS and email (`INTEGRATION_MODE=live`), with the API key
  sent as `x-api-key`; outside prod only a `ba_test_` key is used. New public webhook
  `POST /api/v1/webhooks/balloads` checks an HMAC-SHA256 signature (401 and no writes when bad or
  missing), records delivery status on the sent message and turns replies into SMS or EMAIL_IN
  events on the matching contact's account. Every call and webhook writes an `IntegrationLog`
  row; errors and timeouts are logged as failed and never thrown. The assumed BalloAds formats are
  written up in the integrations spec.

- E9-01: Integration adapters in `src/modules/integrations/`: SMS, telephony, ERP, eSPF and email
  interfaces per the integrations spec, mock adapters for the mock-integrations service, and
  `getAdapter(name)`, which picks the mock or BalloAds (SMS and email, live mode) by
  `INTEGRATION_MODE`. Every call, including failures, writes an `IntegrationLog` row and resolves
  to a typed `AdapterResult` instead of throwing.
- E8-01: Settings, Users & Roles (admins only): list users with role, team and status; add a user
  with a first password (stored hashed, never audited); change a role; deactivate or reactivate.
  Deactivated users cannot sign in (new `User.active`, migration `user_active`). The last active
  admin can be neither demoted nor deactivated. `/api/v1/admin/users` (GET, POST) and
  `/api/v1/admin/users/{id}` (PATCH, DELETE = deactivate) answer 403 to non-admins. All audited.

- E1-02: Convert a lead from its drawer: to a new account named after the lead (with a sector) or
  an existing one, plus the deal (name, value, close date, products). One transaction adds the
  contact (unless the account has that email already) and a Qualify deal, marks the lead
  CONVERTED with links to both, and opens the deal on the board. A converted lead links to its deal.

- E1-06: Log activity in the deal drawer: a note, call or meeting with a summary, optional notes,
  contact and date (not in the future). It is saved as an EngagementEvent on the deal and its
  account, so it also shows on the account Timeline; it moves the deal's last activity forward
  and is audited.

- E1-05: Opportunity drawer on the pipeline board: a card opens it in place (`?open=<id>`) with
  the value, stage switch, Edit, Mark as won and Mark as lost, the facts (weighted value, close
  date countdown, owner, products, budget, competitor), the buying committee with missing roles,
  and the deal's activity. Add opportunity at the foot of each column creates a deal in that stage.

- E1-04: Pipeline board at `/pipeline`: the open stages as columns with count, total, weighted
  total and share of the pipeline; drag a deal (or focus it and press the arrow keys) to move it,
  with Undo; drop on Won or Lost to close it (Lost asks for a reason); search and owner, grade and
  sector filters in the URL.

- E1-03: Opportunity create, edit and stage change (server side). A stage change updates
  `lastActivityAt` and a provisional weighted value (amount x stage probability); Closed won stamps
  `wonAt`; Closed lost needs a reason (Price, Chose a competitor, No budget, Timing, No decision,
  Other) and takes a note. Owners, managers and admins change deals; every change is audited.

- E1-01: Leads at `/leads`: list with search (company, contact, email), status and sector filters,
  age and pages; Add lead and edit in the drawer with inline validation and status (New, Contacted,
  Qualified, Disqualified). Reps see their team's leads and the unassigned pool and change their own
  and the pool; every create and change is audited.

- E2-05: Timeline tab in Account 360 (`&section=timeline`): every engagement event newest first,
  grouped This week / Last week / by month in Lusaka time, with engagement points (+25 tour, +20
  demo...), type filter chips (`&types=`) and Show older (`&events=`).

- E2-04: Services tab in Account 360 (`&section=services`): active services biggest first with
  annual value, start date and a usage bar (near capacity / low use / no data), ended services,
  and the whitespace - catalogue products not bought, at list price, with their total.

- E2-03: Contacts tab in Account 360 (`&section=contacts`): add, edit and delete contacts with
  title, email, phone (stored E.164, shown +260 97 123 4567), influence 1-5 and stance (badge with
  a coloured dot). Inline field errors; delete asks first (new shared `ConfirmDialog`). Owners and
  managers can change contacts; teammates see them read-only; every change is audited.

- E2-02: Account 360 in the docked drawer (`/accounts?open=<id>`): header with name, sector,
  tier, lifecycle and owner, and an Overview tab with ARR, open pipeline (value and weighted),
  engagement and health scores. Unknown or other-team accounts show "Account not available".

- E2-01: accounts list at `/accounts` with search (name, city, contact), Sector / Tier /
  Lifecycle filters, sortable columns (ARR highest first by default) and pages, all in the URL.
  Reps see their team's accounts only (TC-03). New shared `FilterBar`, `Pagination` and
  `KitCheckbox`; `DataTable` gains optional sortable headers.

- E0-06: audit trail. `withAudit` runs a mutating action and then writes one `AuditLog` row
  with the actor, entity, id, action and a before/after diff (only changed fields on an update;
  passwords, key hashes and tokens redacted). The id and after snapshot can come from the
  action's result, and a failed action writes nothing. The diff is a pure function in
  `src/lib/audit-diff.ts`. Integration tests can now import `server-only` modules.
- Date helpers in `src/lib/dates.ts` (`formatDate`, `formatWeekday`, `formatTime`,
  `formatDateTime`, `formatRelative`, `formatDateRange`, `toISODate`) that show UTC dates in
  Lusaka time per the design system, and zod error mapping in `src/lib/validation.ts`
  (`parseInput`, `fieldErrors`, `errorResponse`) for server actions and the API (E0-12).
- E0-05: role-based access. The security doc's permission matrix is one table in
  `src/lib/rbac.ts` (`can`, `scopeFor`); `requireCan(capability)` and `requireRole` guard server
  actions; `accountReadFilter` limits reps to their team's accounts and `canEditRecord` to their
  own. The nav and command palette show only permitted modules; Settings is admin-only with a
  real 403 page. The session now carries `teamId`; the seed puts the reps in two teams.
- Testing standards for AI-assisted work (`docs/05-qa/01-test-strategy.md`): tests are written
  first from each ticket's acceptance criteria, every criterion maps to a named test in the PR,
  bug fixes start with a failing test. Playwright is set up (`e2e/`, `pnpm test:e2e`) and runs
  on every pull request instead of nightly; each UI ticket adds its own spec. CI gained a
  Postgres service for integration tests (`pnpm test:int`) and a coverage floor on
  `src/modules/**/service.ts` (`pnpm test:coverage`).
- E0-10: seed v0 - the 8 demo users from the seed spec (password `Compass!2026`, demo only), the
  product catalogue and 5 fictional accounts with subscriptions. `pnpm db:seed` and
  `pnpm db:seed --reset` give the same result however often they run.
- E0-04: sign in with email and password (Auth.js credentials, bcrypt, JWT session in an
  httpOnly cookie), the role in the session, sign out from the sidebar, and every route behind
  login except the landing page, `/login`, health, `/sign/*`, `/openapi.json` and webhooks
  (pages redirect to `/login`, the API answers 401). New shared `PillField` form field.
- E0-03: initial Prisma migration (`prisma/migrations/20261125000000_init`) for schema v1, 20 tables
  and 12 enums, plus a test that every model and enum has its migration.
- `docs/01-product/00-goals-and-success-metrics.md`: the Challenge 2 problem statement, seven
  goals with metrics, a project scorecard and a capability-to-ticket coverage table. Tickets gained
  a `Goal` column; forecast definitions added to the dashboards spec.

### Fixed

- Pipeline: each column's weighted total now adds up the deals' scored weighted values (the
  scoring spec's `weighted_value`), so it matches the deal and the dashboard. It used to
  recompute amount x stage probability, which disagreed once a deal was scored.
- Command palette: "New lead" and "New opportunity" open the real forms instead of placeholder
  toasts, and appear only for roles that can create them; "Log engagement" joins them.
- `regenerateRecommendations` validates the account id with zod (`parseInput`) like every other
  action.

- List cards (Accounts, ABM, Leads, Pipeline, Engagement, Users) now grow with their rows. The
  split around them could shrink to the window, so the white card ended there while the rows
  ran on below it.
- Detail modal forms: Save is pinned to the bottom of the modal (new `DrawerActions`), with
  Cancel on the left and the named action on the right at one size, per the design system's
  drawer footer. A line appears under the title once the body scrolls, so cut-off content no
  longer looks like it runs into the subtitle.
- Pipeline list view names its columns; the deal's Edit, Mark as won and Mark as lost buttons
  are one size; the command palette says "Searching…" once; Data protection says "1 contact";
  a module that is not built yet says "Coming soon" without the epic and spec path.
- Moving a deal to the stage it is already in no longer writes an update or an audit row.

### Changed

- MinIO image switched to `cgr.dev/chainguard/minio` in both compose files; the official
  `minio/minio` image is no longer published.

- Git workflow: promotion flow `dev` → `stage` → `main` replaces trunk-based. Ticket E0-11
  rewritten for the new hosting; E0-13 (prod host) added.

- Re-scaffolded the repo to match the Compass project kit: code moved under `src/`, one folder
  per module in `src/modules/` (`actions` / `queries` / `service` / `types`), navigation renamed
  to the kit's nine modules with placeholder routes, npm replaced by pnpm.
- Docs replaced by the kit (`docs/00-executive` to `docs/07-dev-setup`); the earlier docs and
  task files moved to `docs/_archive/ballocrm-firebase/`.

### Added

- Environments: dev / stage / prod from the `dev` / `stage` / `main` branches. `Dockerfile`,
  `deploy/` (compose file behind Traefik, deploy and backup scripts), a Deploy workflow (GHCR
  image, SSH deploy, health check) and `GET /api/v1/health`. Nothing is deployed yet.
- Runbook `docs/07-dev-setup/environments-and-deployment.md`, ADR-004 (hosting and backend),
  `docs/04-delivery/06-working-with-claude.md`, shared `.claude/` settings and skills, `.mcp.json`.
- Restricted SSH access for the team: `deploy/host/` (the `ballocrm` host command, forced SSH
  command, sudo rule, admin script). Installed on the dev/staging VM with dev and stage
  databases running.
- `APP_ENV` variable; `db:seed --reset` refuses to run when it is `prod`.

- Prisma schema v1 from the kit (`prisma/schema.prisma`), seed inputs and a seed entry point,
  `docker-compose.yml` (Postgres 16 + MinIO), kit `.env.example`.
- `src/lib` stubs: `db`, `auth` (`requireRole`), `audit` (`withAudit`), `errors`, `llm`, `money`
  (`formatZMW`).
- Vitest and a GitHub Actions CI workflow (lint, typecheck, test, build).

### Removed

- Firebase (Auth, Firestore, rules, indexes), Redux Toolkit, TanStack Query, the session-cookie
  middleware, and the README-only layer folders.

## Earlier foundation (superseded by the re-scaffold above)

### Added

- Project foundation: Next.js 15 (App Router, TypeScript strict) scaffolded with Tailwind CSS v4
  and shadcn/ui (`radix-nova` style), Firebase (client + Admin SDK), Redux Toolkit, TanStack
  Query, React Hook Form + Zod, Recharts, and Lucide icons.
- Feature-based directory structure (`app/`, `components/`, `features/`, `lib/`, `services/`,
  `repositories/`, `store/`, `providers/`, `hooks/`, `types/`, `schemas/`, `actions/`, `config/`,
  `utils/`, `constants/`, `styles/`) with per-folder README conventions.
- Firebase project config: `firestore.rules`, `firestore.indexes.json`, `firebase.json`
  (multi-tenant org-scoped security model).
- Tooling: ESLint + Prettier (with `prettier-plugin-tailwindcss`), Husky pre-commit hook running
  `lint-staged`.
- Full documentation set under `/docs` (vision, architecture, tech stack, database schema,
  Firestore rules/indexes reference, API, integrations, UI design system, routes, folder
  structure, coding standards, naming conventions, deployment, environment, decisions, glossary,
  risks, roadmap) and project management docs under `/docs/tasks` (backlog, Sprint 1–3,
  per-developer assignments, task template).
- Root project files: `.env.example`, `.gitignore`, `CONTRIBUTING.md`, `LICENSE`, GitHub issue
  and PR templates, VS Code workspace settings.
- Deployment: pushed to `github.com/Ballo-Innovations/hackerthon-crm` and connected the Vercel
  project (`ballo-innovations/hackerthon-crm`) via Vercel's native Git integration - pushes to
  `main` now deploy to Production automatically and PRs get automatic Preview deployments. Live
  at https://hackerthon-crm.vercel.app. See `docs/deployment.md`.

### Notes

- No business features (Accounts, Opportunities, Contracts, etc.) are implemented yet by design
  - see `docs/roadmap.md` and `docs/tasks/sprint-1.md` for what ships next.

## [0.1.0] - 2026-07-04

- Repository initialized for the 2026 iHub Innovation Hackathon, Challenge 2.
