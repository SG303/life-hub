# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.38.0] - 2027-01-02

### Added

- Optional central sign-in with OpenID Connect, for example Pocket ID with passkeys, as a second way next to the password. It is off until `APP_URL`, `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` are all set; with only some of them Life Hub does not start. Connect it with your password under **Mehr → Konto**, and disconnect it there; resetting the password on the server disconnects it, too. The password keeps working, also while the service is down. See “Central sign-in” in the README.

### Changed

- The database gets a new table (migration 16), and a copy is made before, as always. 0.37.0 can still open it afterwards.

## [0.37.0] - 2026-12-31

### Added

- Life Hub speaks English. Choose the language per device under **Mehr → Darstellung** («Sprache / Language»), when signing in or during the setup. Texts change at once and nothing you are typing is lost. Existing installations stay German until you choose; new ones follow the browser.
- API: errors carry `detail` with a code and values next to the German `message`, so programs can show them in other languages. Feed sources have `lastErrorDetail`, the Scio summary has `detail`.

### Changed

- The database gets two new columns (migration 15), and a copy is made before, as always. 0.36.2 can still open it afterwards.

## [0.36.2] - 2026-12-30

### Changed

- Life Hub copies the database before the first start of every other version, not only before schema migrations. The newest 3 of these copies (`pre-update-…` in `/data/backups`) are kept, separately from the daily and pre-migration backups. If such a copy fails, Life Hub starts all the same, logs an error and tries again on the next start; before a migration it still does not start without a copy.
- A backup that fails halfway no longer leaves an incomplete file in `/data/backups`.
- The agent's MCP access reads its token without a regular expression over the whole header. Nothing changes for the agent.

## [0.36.1] - 2026-12-29

### Fixed

- Text typed in a chat while the previous message was still being sent is no longer lost after a reload or when leaving the chat.

## [0.36.0] - 2026-12-29

### Added

- **Heute** can show a quiet line from Batzen (0.6.0 or newer): from the 1st to the 7th what is due this month, for example «Im Januar fällig: Haftpflicht, Velokasse», and **Check-in fällig** until it is made. Tapping opens Batzen. There are no amounts, and with nothing due **Heute** looks as before.
- **Mehr → Verbundene Apps → Batzen**: address, API key and **Verbindung prüfen**. Only you see this when signed in: API keys, the Android widget and the agent do not.

## [0.35.0] - 2026-12-29

**You have to sign in once on every device after this update**, with the account from **Mehr → Konto**. Without an account, Life Hub first asks to create it with the code from the server (see "Account" in the README). The Android app from version 0.7.0 that is already signed in goes on without signing in again, including its widget. Older versions of the app show the sign-in page, but their widget and notifications stop working: update the app.

### Changed

- **Signing in is required.** Without it nothing is readable, neither in the browser nor through the API; programs need an API key. The agent's MCP access and its tokens stay as they are.
- A new installation shows nothing but the setup until its account exists.
- After signing in you get back to the page you wanted.

### Added

- When the sign-in expires while a page is open, a sheet asks for it over the page. Nothing typed is lost, and what you were saving is saved exactly once. **Später** keeps the page and the text.
- Signing out leaves the app completely and deletes unsent chat drafts on that device, after asking.

### Fixed

- Tapping twice on a button that saves no longer saves twice.
- An unsent chat message is kept on the device until Life Hub has received it, even when Android closes the app at that moment.

## [0.34.0] - 2026-12-29

### Added

- A description of the API for other programs in the OpenAPI format: `docs/openapi.json`, also returned by `GET /api/v1/openapi.json` for any valid API key. It lists what a key can read or change and which right it needs. Nothing changes in the app itself.

## [0.33.0] - 2026-12-29

### Added

- **Mehr → Verbundene Apps → Scio**: an optional field for an API key from Scio. Without a key everything works as before. The key is only used for the address it was entered for, is never shown again and can be replaced or removed. **Verbindung prüfen** uses it too.
- **Heute** says when Scio no longer accepts the key and links to the setting.

### Fixed

- **Mehr**: an address for Scio typed right after opening the page is no longer overwritten by the stored one when that loads slowly.

## [0.32.0] - 2026-12-29

### Added

- **Mehr → API-Schlüssel**: create a key for each program that uses Life Hub, while signed in. A key only reads by default and can also be allowed to change tasks and feeds. It never sees chat messages, settings or the account. It is shown once, the list tells when it was last used, and you can revoke it at any time.
- An app that signed in on a device can fetch its own key, which ends when that device is signed out. This prepares the Android app; nothing changes there yet.

### Changed

- Life Hub still works without signing in and without a key, but a request with a wrong or revoked key is refused.
- Signing out other devices and changing the password now say that a signed-in phone app is signed out too, including its widget.

## [0.31.0] - 2026-12-29

### Added

- **Mehr → Konto**: create an account and sign in with a user name and password. Creating it needs a one-time code from the server (`docker compose exec life-hub cat /data/setup-code`), so nobody else can do it first. A device stays signed in until it has not been used for 90 days. You can change the password, sign out and sign out all other devices; a command on the server sets a new password if you forget it.
- Signing in is optional for now: Life Hub stays open to every device that reaches its address, and **Konto** says so. A later version will require it.

## [0.30.1] - 2026-12-29

Maintenance release with updated components; nothing changes in how Life Hub is used.

### Security

- Updated the Markdown renderer for chat replies (markdown-it 15.1.1, linkify-it 6.1.2), which fixes cases where crafted text could stall it.

### Changed

- Updated the Node.js base image to 26.15.1, Svelte to 5.63.0 and the MCP SDK to 1.32.3.

## [0.30.0] - 2026-12-26

### Added

- Unread feed entries are deleted 90 days after they were fetched; bookmarked entries stay. The first cleanup runs when this version starts, right after the backup made before the database update.

### Changed

- Feed lists and **Heute** stay fast with many entries: they are read straight from a database index instead of sorting every stored entry each time.
- The app and its data are sent compressed, so Life Hub opens faster, especially away from home.
- **Heute**, **Aufgaben** and **Chat** show their last state right away when you switch back to them and then update, instead of starting empty.
- Long lists are lighter: menus and swipe buttons are created only when needed, and feed entries off screen are not drawn. **Feeds** still returns to the same entry.

## [0.29.0] - 2026-12-26

### Added

- **Chat**: copy a whole reply or a single code block with one tap.
- **Chat**: edit a message you sent with the pencil next to it. The agent answers the new text; everything after the message is deleted, and the composer says so before you send. Attachments stay with the message.
- **Chat**: search all your chats from the chat list, by title, text and file name. A hit opens the chat at the message found.

### Fixed

- The agent's `search_chats` finds words with umlauts regardless of upper and lower case («überfällig» also finds «Überfällig»).
- **Chat**: PDFs reach agents that refuse PDF files, such as Hermes Agent. Life Hub now reads the text of a PDF itself and sends that; chats that got stuck because of a PDF work again. Scanned PDFs without text cannot be read, and the agent is told so.

## [0.28.0] - 2026-12-25

### Added

- The feeds are fetched automatically when Life Hub is opened or returns to the foreground (sources fetched within the last 5 minutes are skipped). **Heute** updates by itself; **Feeds** shows new entries right away at the top of the list and otherwise offers them with a button, so the list never jumps while you read.
- **Heute**: swipe a task left to move it to **Morgen** or **Nächste Woche**, or right to tick it off; swipe a feed entry right to mark it read or left for **Merken** and **Aufgabe**. All with Undo where something disappears.
- **Aufgaben**: **Auf morgen verschieben** and **Auf nächste Woche verschieben** in the **⋯** menu, and one-tap due dates (**Heute**, **Morgen**, **Montag**) when creating or editing a task.
- **Chat**: an unsent message is kept per chat on this device, also after switching views or closing the app (text only, no attachments).
- **Mehr → Darstellung**: **Schriftgrösse** (Klein, Normal, Gross), per device.

### Changed

- New look, designed for phones first: one monospace typeface (JetBrains Mono), graphite surfaces, near-white or near-black buttons and olive only for small signals. Lists are separated by hairlines instead of sitting in cards.
- **Heute** reads like a magazine: a large lead story with its picture, further stories with thumbnails, due flashcards as big numbers. Upcoming tasks moved to the end.
- **Chat**: no speech bubbles; your message is the headline and the reply the article below it. What **Agent fragen** sent along is folded away.
- The dock is attached to the bottom edge, and **Chat** is a normal entry with a speech bubble (a long press still starts a new chat). **Neue Aufgabe** and **Neuer Chat** float in thumb reach above it.
- **Feeds**: unread, bookmarked, Karten/Liste and **Neue Quelle** moved behind the filter button; an active filter stays visible above the list. The view keeps its filter and place when you come back.
- **Mehr**: editing and removing a source moved into its **⋯** menu.
- App icon and home-screen shortcuts in the new colours.

## [0.27.0] - 2026-12-07

### Added

- **Chat**: with `AGENT_APPROVALS=true`, Hermes Agent's requests to run a dangerous command appear as a card above the composer, with **Ablehnen**, **Einmal erlauben** and **Für diese Sitzung erlauben**. Every decision stays in the tool trace; expired requests close by themselves, and a command too long to show in full can only be denied.

### Fixed

- **Chat**: stopping a reply also asks Hermes Agent to stop the run, instead of only closing the connection while Hermes kept working.
- **Chat**: a reply that is still running reconnects after a lost connection or when the app returns to the foreground.

## [0.26.1] - 2026-12-04

### Fixed

- **Chat**: long-pressing the dock's chat button no longer starts an Android link drag preview instead of opening a new chat.

## [0.26.0] - 2026-12-04

### Added

- **Chat**: the agent can answer with charts (line, bars, doughnut, key figures) that Life Hub draws in its own colours, light or dark, with exact values on tap, a legend to hide series, **Werte anzeigen** and the source below. Unfinished charts show a placeholder while the reply streams; broken ones fall back to text. A short, fixed instruction teaches the agent the format.
- **Chat**: Markdown tables in replies are styled and scroll sideways on phones.

### Fixed

- **Chat**: aligned table columns in replies no longer trip the content security policy.

## [0.25.0] - 2026-12-03

### Added

- **Chat**: while the agent answers, the send button turns into a stop button that cancels the reply right away (the agent stops too).
- **Chat** shows the tool steps Hermes Agent reports (`hermes.tool.progress`) live, e.g. «terminal: ls -la», and keeps them with the reply.
- New setting `AGENT_MAX_TURN_MS` (default 30 minutes) caps how long one agent reply may take.

### Changed

- **Chat** no longer gives up on agents that work longer than 2 minutes: `AGENT_TIMEOUT_MS` now only counts time without any sign of life from the agent (text, tool events or keepalives). The error says how long the agent stayed silent or that the maximum duration was reached, and a slow agent is no longer shown as unreachable.
- **Chat** keeps the text the agent had written when a reply is cancelled, times out or breaks off, marked «(unvollständig)»; it is not sent back to the agent.

## [0.24.0] - 2026-12-01

### Added

- **Feeds** now shows a full-width **Alle … als gelesen markieren** button at the bottom of the unread list (below **Weitere laden** when more than 50 items are unread) with the active filter and exact unread count, scrolling back to the top after clearing so you no longer have to scroll up to use the header button.

## [0.23.0] - 2026-12-01

### Changed

- New app icon «Horizont»: a light and an olive half-disc split by a horizon line on a dark grey tile, replacing the concentric rings (home screen, install icon and browser tab).

## [0.22.0] - 2026-11-30

### Added

- **Chat** can send photos, PDFs and text files to the agent: attach them with the paperclip (camera, gallery or files on Android; paste or drop on a computer), see them as tiles before sending and with your message afterwards. Pictures are scaled down and lose their metadata (including GPS) before upload. Up to 4 files and 20 MB per message.
- `node dist/server/tools/check-attachments.js` checks once whether the configured agent understands pictures and PDFs.

## [0.21.0] - 2026-11-30

### Changed

- **Heute** shows only what is open: the tasks card appears only with overdue or due-today tasks, the feeds area only with unread entries, and «Lernen» (Scio) only when cards are due or the connection fails. When nothing is open, the page just says «Alles erledigt». On a wide screen the remaining column uses the full width.
- Ticking off a task on **Heute** shows «Aufgabe erledigt» with «Rückgängig».

## [0.20.1] - 2026-11-30

### Fixed

- Home-screen app shortcuts (**Neuer Chat**, **Neue Aufgabe**, **Feeds**) now include matching dark/olive 192×192 PNG icons (`any` and `maskable`) so Android shows icons instead of empty circles in the long-press menu.

## [0.20.0] - 2026-11-30

### Added

- **Feeds** filters duplicate entries across subscribed feeds automatically by normalized article URL (ignoring tracking parameters, fragments, trailing slashes, `http`/`https` and `www.`). Existing cross-feed duplicates are cleaned up once on upgrade while keeping all bookmarked items.

## [0.19.0] - 2026-11-30

### Added

- **Feeds** shows pictures: each entry's image from the feed sits above the text (YouTube thumbnails, podcast episode or cover images; SRF pictures in high resolution), small pictures appear as a thumbnail beside the title, and read entries show them dimmed. Entries already stored get their picture on the next refresh.
- **Karten / Liste** switch in Feeds, stored per filter on this device; **Liste** is the text-only list as before.
- Pictures are fetched and cached by Life Hub (max. 5 MB each, 500 MB in total, removed with their entries and not part of the backups), so the browser never contacts the news sites.

## [0.18.0] - 2026-11-30

### Added

- **Aufgaben → Agent**: the agent keeps its own visible follow-up list in Life Hub (for example «Nachfragen, ob das Angebot vom Velomech kam»), with **Nachfassen** date and a link to the chat it came from. Strike an entry (with Undo) or turn it into your own task; closed entries stay under **Abgeschlossen** for 30 days.
- The agent can create tasks for you when you ask it to. They are marked **Vom Agenten**, show on Heute when due, and the agent cannot change or delete them afterwards.
- MCP tools `list_agent_items`, `add_agent_item`, `update_agent_item`, `close_agent_item` and `create_task`; the writing tools need `MCP_POST_TOKEN` and have fixed limits (30 open entries, 20 new entries and 10 new tasks per day).

## [0.17.0] - 2026-11-29

### Changed

- **Dark mode** is darker and calmer: deeper grey surfaces and a darker olive accent instead of the pale one.
- **Aufgaben** are more compact: **Agent fragen**, **Bearbeiten** and **Löschen** moved into a **⋯** menu per task, so about twice as many tasks fit on a phone screen.
- **Feeds** entries show only **Merken** and **Agent fragen**; marking read/unread and **Als Aufgabe erfassen** moved into the **⋯** menu. Opening an entry still marks it read. **Alle gelesen** is now a check button next to refresh, so the filters no longer reach the screen edge.
- **Heute** has a large title like the other views, the feeds heading no longer outranks **Aufgaben**, feed cards show the excerpt, and types without new entries are left out.

### Added

- **Mehr → Darstellung** lets you pin the light or dark theme on this device instead of following the system.

## [0.16.0] - 2026-11-29

### Added

- **Chat** remembers across conversations: the agent can now list, read and search your earlier chats in Life Hub through the new read-only MCP tools `list_chats`, `get_chat` and `search_chats`, so it can pick up what you discussed before. It sees your messages and its replies in all chat states, but no error messages, no tool trace and not the chat it is answering right now; reading never clears **Neu**. Each read appears in the tool trace, for example «Chats gelesen (12)» or «Suche in Chats nach «Velo» (2 Treffer)». Hidden task notes (`MCP_EXPOSE_TASK_NOTES=false`) stay hidden in chats too, and `MCP_EXPOSE_CHATS=false` turns the tools off.

## [0.15.0] - 2026-11-29

### Changed

- **Chat** shows that the agent is working: a soft olive light runs through **Agent antwortet …**, both in the conversation and in the chat list. With reduced motion, the text stays still.

## [0.14.0] - 2026-11-29

### Added

- **Chat** can now start from the agent's side: a scheduled agent job (for example a morning briefing or a reminder about long-overdue tasks) writes to you through the new MCP tool `post_to_chat`, and you reply in the chat as usual. Such chats are marked **Vom Agenten** and **Neu** until you open them, and the Chat button in the dock shows how many are waiting. The agent can only open new chats or add to chats it started itself, at most 10 messages per day and 3 unread chats at a time. The feature is off until you set the separate `MCP_POST_TOKEN`; the existing `MCP_AUTH_TOKEN` stays read-only.

## [0.13.0] - 2026-11-26

### Changed

- **YouTube** channels no longer show Shorts. New and existing channels use YouTube's feed of regular uploads (without Shorts and livestreams), and Shorts already in the list are removed. If YouTube stops offering that feed for a channel, Life Hub falls back to the full channel feed and still leaves out Shorts.

## [0.12.0] - 2026-11-26

### Changed

- **Chat** feels more alive and is easier to read while the agent writes. The dot next to the model name in the conversation header now shows the turn: it breathes while the agent thinks, sends a thin ring outwards for each Life Hub read, turns into a ring while the reply is written and fills again when it is done (an ochre ring after an error). New words of the reply fade in softly behind a thin olive writing line. The view no longer chases the end of a long reply: it follows only until the start of the reply reaches the top, so you can read from the beginning; **Neuster Text** jumps to the end and keeps following. With reduced motion, the dot and the words stay still.

## [0.11.0] - 2026-11-26

### Added

- **Verbundene Apps** in **Mehr**: connect a Scio instance (on/off, address, **Verbindung prüfen**). **Heute** then shows a **Lernen** shelf with up to eight decks that have due flashcards, most due first, each split into reviews and new cards and linking to its study page in Scio, plus today's progress towards the daily goal. When nothing is due, it says so in one line. Life Hub only reads from Scio, caches the result for 5 minutes and keeps the last state with its time when Scio is unreachable.

## [0.10.0] - 2026-11-26

### Added

- **Links öffnen** in **Mehr**: choose per type which Android app opens feed links on this device (stored in the browser). News, Videos and Podcasts can use Brave, Firefox or Chrome; Videos also NewPipe or YouTube; Podcasts also AntennaPod (opens the podcast's feed with its episode list) or a Spotify search for the episode title; any other app via its package name. **Standard** keeps today's behaviour. If the chosen app is missing, the link opens in the browser; desktop and iOS are unaffected.
- Feed items in the API now include `sourceUrl`, the feed address of their source.

## [0.9.0] - 2026-11-26

### Changed

- **Heute** merges «Heute fällig» and «Als Nächstes» into one compact **Aufgaben** card grouped into **Überfällig**, **Heute** and **Demnächst** (up to three upcoming tasks). Each task is a single line with the due date, or else its list, on the right; tasks without a due date or list show nothing there. «Agent fragen» is no longer offered on these rows (still available in **Aufgaben**).

## [0.8.0] - 2026-11-26

### Added

- Expiring feed bookmarks («Gemerkt mit Ablaufdatum»): configurable default expiry in **Mehr** (7, 14, 30 days or Off; defaults to 14 days, applies to new and extended bookmarks, existing bookmarks receive a one-time 14-day period on upgrade). Active bookmarks stay calm without countdown labels; expired bookmarks remain protected from retention pruning and surface a friendly review prompt on **Heute** (compact **Lesezeichen prüfen** block, capped at 5 items with a link to **Gemerkt**) and at the top of **Feeds → Gemerkt**, with direct **Verlängern**, **Dauerhaft**, **Loslassen** (with Undo) and **Aufgabe** actions.
- Read-only MCP feed tools (`list_feed_items`, `get_feed_item`, `search`) now expose `bookmarkExpiresAt` and `bookmarkExpired`, and `list_feed_items` accepts an optional `expiredBookmarks` filter.

### Changed

- Enabling the **Gemerkt** filter in **Feeds** automatically turns off **Ungelesen** so read bookmarks remain visible (and restores the previous unread filter state when turning **Gemerkt** off unless changed manually).

## [0.7.0] - 2026-11-25

### Added

- Mobile swipe triage across **Feeds**, **Aufgaben** and **Chat**: swipe right for the primary triage action (mark feed item read/unread, complete/reopen task, settle/reactivate chat) with a floating 5-second «Rückgängig» bar above the dock; swipe left to reveal two tap actions (**Merken** / **Aufgabe** on Feeds, **Bearbeiten** / **Löschen** with confirmation on Tasks, **Schlummern** or **Aufwecken** / **Anheften** or **Lösen** on Chat).
- Convert feed entries into tasks: the new **Aufgabe** action (in the left-swipe tray and as a regular button on each feed entry) opens the prefilled **Neue Aufgabe** sheet with the entry title and source/link note and marks the entry read on save.

## [0.6.0] - 2026-11-25

### Added

- Home-screen shortcuts for the installed app: a long press on the Life Hub icon (Android) offers «Neuer Chat», «Neue Aufgabe» and «Feeds». `/aufgaben?neu` opens the new-task form directly.

## [0.5.0] - 2026-11-25

### Added

- Real-time SSE chat streaming: replies from the external agent now stream incrementally into the chat view (with automatic fallback for non-streaming agents), keep running on the server across reloads or chat switches with seamless reconnect, and pause auto-scroll when scrolling up manually.
- Live and persisted MCP tool trace: while the agent works, Life Hub shows concise German summaries of its MCP reads (plus optional OpenAI SSE tool-call events) and saves the trace collapsed on the completed reply.
- `GET /api/v1/chat/threads/:id/stream` (SSE) and optional `async: true` mode on `POST /api/v1/chat/threads/:id/messages` and `/retry`.

## [0.4.0] - 2026-11-25

### Added

- Chat list modelled on T3 Code: chats are grouped into Angeheftet, Aktiv, Schlummernd and Erledigt. The ⋯ menu pins, snoozes (in 1 or 3 hours, today 18:00, tomorrow 09:00, Monday 09:00 or a custom time), settles, reactivates, renames and deletes a chat. Chats without activity for 7 days settle automatically unless pinned or set to «nie»; a new message brings a chat back to Aktiv, and a chat that woke from its snooze is marked «Wieder da».
- `PATCH /api/v1/chat/threads/:id` for title, pin, snooze, settle and auto-settle.
- A long press on the agent button in the dock opens a new chat right away (with a short vibration on Android); a short tap still opens the chat list.

### Changed

- On phones a chat opens full screen without the dock, with a back arrow, the model and its status dot in the header, and the composer at the very bottom. The intro text and the «Strg+Enter sendet» hint are gone (Ctrl+Enter still sends). Wide screens show the list and the chat side by side.
- «Neue Aufgabe», «Neue Quelle» and «Neuer Chat» share one compact olive button style; the Feeds refresh button and «OPML importieren» match their height.

## [0.3.0] - 2026-11-25

### Changed

- Heute drops the date and weekday so the tasks move up; the agent badge shows only «Agent» with a coloured dot for its state.
- Aufgaben and Feeds create tasks and sources through a small sheet opened by **Neue Aufgabe** / **Neue Quelle** in the page header; Feeds refreshes with a round icon button next to the title, and the Ungelesen and Gemerkt filters share one row with «Alle gelesen».
- The **Quellen** tab became **Mehr**: source management (edit, delete, OPML import) plus version and agent info. `/quellen` redirects to `/mehr`.

## [0.2.0] - 2026-11-25

### Added

- Every release publishes its container image to GHCR as `ghcr.io/sg303/life-hub:X.Y.Z` and `:X.Y`, so updating no longer needs the source code or a local build.

### Changed

- `compose.yaml` runs the image for `LIFE_HUB_VERSION` from `.env` (now required) and pulls it from GHCR; `docker compose up -d --build` still builds it from source.

## [0.1.0] - 2026-11-25

### Added

- Life Hub v1: German PWA with the views Heute, Aufgaben, Feeds, Chat and Quellen, served from a single Node.js container with embedded SQLite.
- Tasks with note, civil due date (evaluated in `TZ`), list and status filters.
- RSS/Atom feed reader for News, YouTube and Podcasts: YouTube channel URL resolution, OPML import, automatic refresh every 30 minutes plus manual refresh, first-subscribe unread cap, 30-day retention without resurrecting pruned items, SSRF protection.
- Chat with any OpenAI-compatible agent configured via environment variables, persistent threads, **Agent fragen** snapshots and a German error state with retry.
- Read-only MCP endpoint on its own port with bearer-token authentication for the agent.
- Daily and pre-migration SQLite backups, Docker image with health check and `compose.yaml`.
- CI (lint, typecheck, tests, build, Playwright end-to-end, Docker smoke test), workflow lint and Dependabot.
- Initial repository bootstrap on SG303 baseline v2.
- Versioned releases: every version gets a git tag `vX.Y.Z` and a GitHub release with its changelog section; `/api/v1/health` reports the running version.

### Changed

- New look: dark grey with an olive accent (light and dark follow the system), Bricolage Grotesque as the typeface and a new app icon.
- Navigation is a floating dock on every screen size, with the agent (Chat) in the middle.
- Heute: today's and overdue tasks share one «Heute fällig» panel (overdue ones carry an ochre badge), and new feed entries appear as cards you can swipe through on the phone and bookmark directly.

### Fixed

- A malformed request target (such as `//`) no longer crashes the whole process; the UI and MCP ports answer `400`.
- With `MCP_EXPOSE_TASK_NOTES=false`, the MCP `search` tool no longer matches text that only appears in task notes.
- Pruned feed items no longer come back as unread after 180 days: seen-item tombstones are now kept until the source is deleted.
- Feed fetches now have a total deadline across all redirects, so one slow feed can no longer stall every refresh.
- Chat: switching to another chat while the agent is still answering no longer shows the reply in the wrong chat or sends the next message to the wrong thread.
- The `Host` header is now checked against `ALLOWED_HOSTS` as well as `X-Forwarded-Host`. Behind Docker port publishing every client arrives from the bridge, so a forged forwarded header could bypass the DNS-rebinding protection for reads.
- Malformed `TRUSTED_PROXIES` entries (such as `10.0.0.1/`, which used to mean "trust everyone") now stop the startup with an error.
- Heute: feed entries now offer **Agent fragen** like everywhere else.
- Feeds: "Weitere laden" no longer skips entries after marking items read or unbookmarking them under a filter, and a slow response can no longer overwrite the result of a newer filter.
- Aufgaben: deleting a task now asks for confirmation, like deleting a source.
- `compose.yaml` publishes the ports configured in `PORT`/`MCP_PORT`; `LIFE_HUB_BIND` and `MCP_BIND` are documented.
- YouTube channel resolution only accepts pages from YouTube hosts and no longer follows redirects elsewhere.
- Feed fetching drops cookies and cache validators when a redirect leaves the original origin, and rejects invalid redirect targets cleanly.
- SSRF protection checks the IPv4 address inside NAT64 addresses (`64:ff9b::/96`) and blocks the local-use NAT64 range.
- OPML import skips feed URLs that contain a user name or password.

[Unreleased]: https://github.com/SG303/life-hub/compare/v0.38.0...HEAD
[0.38.0]: https://github.com/SG303/life-hub/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/SG303/life-hub/compare/v0.36.2...v0.37.0
[0.36.2]: https://github.com/SG303/life-hub/compare/v0.36.1...v0.36.2
[0.36.1]: https://github.com/SG303/life-hub/compare/v0.36.0...v0.36.1
[0.36.0]: https://github.com/SG303/life-hub/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/SG303/life-hub/compare/v0.34.0...v0.35.0
[0.34.0]: https://github.com/SG303/life-hub/compare/v0.33.0...v0.34.0
[0.33.0]: https://github.com/SG303/life-hub/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/SG303/life-hub/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/SG303/life-hub/compare/v0.30.1...v0.31.0
[0.30.1]: https://github.com/SG303/life-hub/compare/v0.30.0...v0.30.1
[0.30.0]: https://github.com/SG303/life-hub/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/SG303/life-hub/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/SG303/life-hub/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/SG303/life-hub/compare/v0.26.1...v0.27.0
[0.26.1]: https://github.com/SG303/life-hub/compare/v0.26.0...v0.26.1
[0.26.0]: https://github.com/SG303/life-hub/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/SG303/life-hub/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/SG303/life-hub/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/SG303/life-hub/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/SG303/life-hub/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/SG303/life-hub/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/SG303/life-hub/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/SG303/life-hub/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/SG303/life-hub/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/SG303/life-hub/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/SG303/life-hub/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/SG303/life-hub/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/SG303/life-hub/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/SG303/life-hub/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/SG303/life-hub/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/SG303/life-hub/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/SG303/life-hub/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/SG303/life-hub/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/SG303/life-hub/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/SG303/life-hub/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/SG303/life-hub/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/SG303/life-hub/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/SG303/life-hub/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/SG303/life-hub/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/SG303/life-hub/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/SG303/life-hub/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/SG303/life-hub/releases/tag/v0.1.0
