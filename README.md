<p align="center"><img src="web/public/icons/icon.svg" alt="life-hub logo" width="160"></p>
<h1 align="center">life-hub</h1>
<p align="center"><b>A self-hosted daily cockpit for tasks, feeds and a swappable AI agent</b></p>

![life-hub on a phone: start page, feeds and a chat (demo data)](assets/screenshot.png)

<p align="center"><sub>The user interface is in English and German.</sub></p>

> [!NOTE]
> Personal project, built with AI coding agents under my supervision. Review the code carefully before you use it.

## Table of Contents

- [Overview](#overview)
- [Setup](#setup)
- [Development](#development)
- [Status](#status)
- [License](#license)

## Overview

Personal, self-hosted daily cockpit (PWA) bringing together tasks, RSS/Atom feeds (News, YouTube, Podcasts), and a swappable external AI agent over OpenAI-compatible chat and MCP.

`life-hub` is a single-user TypeScript (Node.js LTS) web application backed by embedded SQLite and designed for private LAN and Tailscale self-hosting. The UI speaks English and German and is installable as a PWA over HTTPS.

| View | What it does |
| --- | --- |
| **Today** | Agent status dot, overdue and due-today tasks (evaluated in `TZ`), a **Learning** row with the decks that have due flashcards when [Scio](https://github.com/SG303/scio) is connected, a line under **Money** when [Batzen](#connected-apps-batzen) has something due, the newest unread News, Videos and Podcasts (a lead story with a large picture, then headlines with thumbnails; bounded per type; types without new entries are left out), a compact **Review bookmarks** review block when bookmarks have expired, and the next open tasks at the end. Only sections with something open appear: tasks need an overdue or due-today task, Money something due in Batzen (or a refused key), Learning due cards (or a connection error), the feeds area unread entries; otherwise the page shows “All done”. On touch devices, swipe a task right to tick it off or left for **Tomorrow** and **Next week**, and a story right to mark it read or left for **Bookmark** and **Task**, with Undo. |
| **Tasks** | Create (via the **New task** sheet, with one-tap due dates), edit, check off, delete and filter tasks (title, note, `YYYY-MM-DD` due date, list). Each task's **⋯** menu holds moving it to tomorrow or next week, **Ask the agent**, **Edit** and **Delete**. On touch devices, swipe right to complete/reopen (with Undo) or swipe left for **Edit** and **Delete**. Tasks the agent created are marked **From the agent** (also on Today). Below your tasks, the **Agent** section shows what the agent keeps track of for you (see [Agent list](#agent-list-and-tasks-from-the-agent)): strike an entry (with Undo) or turn it into your own task. |
| **Feeds** | Unified reader: feeds are fetched on a schedule and whenever Life Hub is opened or returns to the foreground; new entries appear right away at the top of the list and are otherwise offered with a button. Filter by type on top, and by unread or bookmarked (automatically showing read bookmarks too) in the **Filter and view** sheet; entries pointing to the same normalized article URL across multiple feeds are deduplicated automatically; bookmark or ask the agent directly and mark read/unread or create a task from the **⋯** menu, mark everything read with the check button in the header or the button at the bottom of the unread list, review expired bookmarks (**Extend**, **Keep**, **Let go** with Undo), turn any entry into a task via the prefilled **New task** sheet, or swipe right on touch devices to mark read/unread (with Undo) and swipe left for **Bookmark** and **Task**. Items open the original `http(s)` link (no embedded player), on Android optionally in the app chosen under **More → Open links**. Excerpts are plain text. **Cards** shows each entry's picture from the feed above the text (YouTube thumbnails, podcast episode or cover images; small pictures as a thumbnail beside the title); **List** is the text-only list. The choice is made in **Filter and view** and stored per filter on this device. Pictures are fetched and cached by Life Hub, never loaded by the browser from the original site. **New source** (same sheet) subscribes to a feed or YouTube channel. |
| **Chat** | Chat with any OpenAI-compatible agent configured via environment variables. Replies stream live over SSE (with automatic fallback for non-streaming agents) while showing a live trace of the agent's Life Hub MCP reads, stored collapsed on the finished reply. New words fade in, the status dot in the conversation header shows thinking, reads and writing, and a long reply stays at its start (**Latest text** jumps to the end). Replies and code blocks can be copied, a sent message can be edited (what follows it is deleted and the agent answers again), and the field above the list searches all chats. Threads are stored in Life Hub and listed as Pinned, Active, Snoozed and Done: snooze a chat until a chosen time, settle it by hand, or let it settle automatically after 7 days without activity (per chat: never). On touch devices, swipe right to settle/reactivate (with Undo) or swipe left for **Snooze**/**Wake up** and **Pin**/**Unpin**. On phones a chat opens full screen with the composer at the bottom; an unsent message is kept per chat on this device. Your message is shown as a headline with the reply as an article below it. The paperclip attaches photos, PDFs and text files (see [Attachments](#attachments-photos-pdfs-text-files)). **Ask the agent** on any task or feed item opens the composer with a visible, bounded snapshot. Replies can contain charts and tables (see [Charts and tables in replies](#charts-and-tables-in-replies)). An external agent (for example a scheduled morning briefing) can also start a chat on its own; such chats are marked **From the agent** and **New** until opened, and **Chat** in the dock shows how many are waiting (a long press on it starts a new chat). |
| **More** | Manage sources: add/edit/remove RSS/Atom feeds and YouTube channels (`/channel/UC…`, `@handle`, `/c/…`, `/user/…` are resolved to the channel's RSS feed of regular uploads; Shorts are always left out) and import OPML; configure the default bookmark expiry (7, 14, 30 days or Off); choose per type which Android app opens feed links on this device (**Open links**, e.g. Brave, NewPipe, AntennaPod or a Spotify search; Android only, falls back to the browser); pick **Appearance** (System, Light or Dark), **Text size** and [language](#language) (per device); connect other self-hosted apps under **Connected apps** (Scio and Batzen: on/off, address, API key, **Test connection**); change the password and sign out under **Account** (see [Account](#account)) and manage keys for other programs under **API keys** (see [API keys](#api-keys)); shows the version and agent status. The old `/quellen` address redirects here. |

The agent reads Life Hub through a separate, token-protected **MCP endpoint** (stateless Streamable HTTP, read-only tools `list_tasks`, `get_task`, `list_feed_items`, `get_feed_item`, `search`, and `list_chats`, `get_chat`, `search_chats` so it can pick up earlier conversations). It also reads its own follow-up list (`list_agent_items`). The writing tools `post_to_chat`, `add_agent_item`, `update_agent_item`, `close_agent_item` and `create_task` are available only with their own token (see [Agent posts](#agent-posts-post_to_chat) and [Agent list](#agent-list-and-tasks-from-the-agent)).

## Setup

Requirements: Docker with Compose, a host in your private network (LAN/Tailscale).

```sh
cp .env.example .env
# edit .env: LIFE_HUB_VERSION (latest release), ALLOWED_HOSTS, AGENT_*, and a token: openssl rand -hex 32 -> MCP_AUTH_TOKEN
docker compose pull
docker compose up -d
```

Every release publishes its image to `ghcr.io/sg303/life-hub` (tags `X.Y.Z` and `X.Y`). To build from source instead, run `docker compose up -d --build`.

- Web app and `/api/v1`: `http://<host>:3000`. The first visit creates the account (see [Account](#account)). Signing in does not make the app fit for the open internet: keep it on the private network.
- MCP endpoint for the agent: `http://<host>:3001/mcp` with `Authorization: Bearer <MCP_AUTH_TOKEN>`.
- Data, including daily backups in `/data/backups`, chat attachments in `/data/chat-files` and the feed picture cache in `/data/feed-images`, lives in the `life-hub-data` volume.

### Account

Life Hub has one account, and every device signs in with it once. Without signing in or an [API key](#api-keys) nothing is readable: only the sign-in page with its static files, the setup of a new installation and `/api/v1/health` answer.

1. Life Hub writes a one-time setup code to a file that only its own user can read, so nobody else can create the account first. Read it on the server:

   ```sh
   docker compose exec life-hub cat /data/setup-code
   ```

2. Open Life Hub, which shows **Set up your account** until the account exists, and enter the code, a user name and a password (at least 10 characters). The file is deleted afterwards. Until then, every start writes a new code.

- A device stays signed in until it has not used Life Hub for 90 days. **More → Account** changes the password and signs out this device or all others; changing the password signs out all others, too.
- When the sign-in expires while a page is open, a sheet asks to sign in again over it. What was typed stays, and what was being saved is saved then. With **Later** the page stays open and a bar offers to sign in.
- After five wrong attempts, signing in pauses for a minute. Behind a reverse proxy this counts for all devices together; devices that are signed in are not affected.
- Forgotten password: this sets a new random one, prints it, signs out every device and disconnects the [central sign-in](#central-sign-in-optional):

   ```sh
   docker compose exec life-hub node dist/server/tools/reset-password.js
   ```

### Central sign-in (optional)

Besides the password, Life Hub can use a central sign-in service that speaks OpenID Connect, for example [Pocket ID](https://pocket-id.org) with passkeys. It is off by default, and the password always keeps working, also while the service is down.

1. In Pocket ID, create an OIDC client: callback URL `https://life-hub.example.com/api/v1/auth/oidc/callback` (your `APP_URL` followed by that path), **Public Client** off, **PKCE** on. Allow it for your user, either through a group or for all users.
2. Set all four variables in `.env` and run `docker compose up -d`. With only some of them, Life Hub does not start and names the missing ones; an empty one counts as not set.

   ```sh
   APP_URL=https://life-hub.example.com
   OIDC_ISSUER=https://id.example.com
   OIDC_CLIENT_ID=…
   OIDC_CLIENT_SECRET=…
   ```

3. Open Life Hub at `APP_URL`, sign in with your password and choose **More → Account → Connect central sign-in**, which asks for the password once more. From then on the sign-in page also offers **Continue with central sign-in**.

- The host of `APP_URL` has to be in `ALLOWED_HOSTS`, and the container has to reach the address of the service. The central sign-in is offered only at `APP_URL`; at other addresses, such as the LAN IP, there is only the password.
- Only the identity you connected gets in. Life Hub never looks at names or e-mail addresses, creates no accounts and stores nothing but the address of the service and your id there (`iss` and `sub`).
- Afterwards it is a normal session of Life Hub: signing out of the central service does not end it. Changing the password and signing out other devices do not disconnect; do that under **More → Account**. Devices that are signed in stay signed in. Resetting the password on the server does disconnect, so that nobody who had access keeps a way in; connect again afterwards.
- A connection is never replaced by another: disconnect first. After changing `OIDC_ISSUER` to another service, the account page shows **another service** there, and you can disconnect it.
- `OIDC_ISSUER` has to be spelled exactly as the service names itself, usually without a slash at the end. If it is not, the central sign-in does not work and the log says `ISSUER_SPELLING`.
- When the sign-in expires while a page is open, the sheet over it asks for the password only, because going to another site would lose what you typed. Signing in centrally in another tab works, too: the sheet then closes by itself.
- The [Android app](https://github.com/SG303/life-hub-android) signs in with the password: its web view opens other sites in the browser, where the sign-in cannot return to the app. It therefore does not show the central sign-in.

### Language

The app is in German or English. Choose it under **More → Appearance**, or on the pages for signing in and for the setup. The choice is stored in a cookie on that device and changes the texts at once; what you are typing stays.

- Without a choice, a new installation follows the browser (German when it asks for neither). Installations from before 0.37 stay German until you choose.
- What you, your feeds and the agent write is never translated. Also in German for now: the snapshot sent along with **Ask the agent**, the notes about attachments for the agent, the addresses of the pages (such as `/aufgaben`) and the command line tools.
- The API answers in German and adds `detail` with a code and values to every error, for programs in other languages.
- Steps and errors stored before 0.37 have no code and stay German.

### API keys

Other programs use `/api/v1` with a key of their own instead of your password. While signed in, create one under **More → API keys**, copy it (it is shown only once) and send it as a header:

```sh
curl -H "Authorization: Bearer lifehub_…" https://life-hub.example.ts.net/api/v1/tasks
```

- **Read only** (default) reads tasks, the agent's list, feeds, the **Today** summary and Scio's due cards. **Read and write** also changes tasks, feed sources and entries, and strikes entries of the agent's list or turns them into tasks.
- Of chats a key sees only the titles and which ones are new, never messages. It cannot write in chats, answer approvals, change settings or manage the account and keys.
- Each key can be revoked on its own, which takes effect at once. The list shows when it was last used. Keys keep working after a password change or reset.
- A request with a key is judged by the key alone: a wrong or revoked one gets `401 invalid_key`, a missing right `403 key_read_only` or `403 session_required`. Without a key the answer is `401 not_signed_in`.
- What programs can call is described in [`docs/openapi.json`](docs/openapi.json) (OpenAPI 3.1), which many tools can import. A running Life Hub returns the same description at `GET /api/v1/openapi.json` for any valid key. It covers only the routes a key can use, each with the right it needs (`x-access`). Within `v1` fields are only added, so ignore those you do not know.
- Keys do not work on the MCP endpoint, and the `MCP_*` tokens do not work on `/api/v1`.
- An app that signed in can ask for a key of its own with `POST /api/v1/auth/keys` and `{"name": "…", "access": "write", "device": true}` (the [Android app](https://github.com/SG303/life-hub-android) does this). It ends together with that session: when you sign out there or sign out other devices, change the password elsewhere or reset it. Revoking it signs that device out.

### HTTPS and PWA installation (Android)

Android only installs PWAs over HTTPS. The default path is Tailscale Serve on the Docker host:

```sh
tailscale serve --bg 3000
```

Then add the Serve host name (for example `life-hub.example.ts.net`) to `ALLOWED_HOSTS` and keep the Docker bridge in `TRUSTED_PROXIES` (default in `.env.example`) so `X-Forwarded-Proto`/`X-Forwarded-Host` are honoured. Any other reverse proxy works the same way. Plain HTTP on the LAN works as a normal browser tab.

Instead of the PWA there is also a native [Android app](https://github.com/SG303/life-hub-android) with a home screen widget and notifications. It needs HTTPS, too.

With Docker port publishing every client, not only the proxy, reaches the container from the Docker bridge. Life Hub therefore checks the `Host` header itself against `ALLOWED_HOSTS` as well as `X-Forwarded-Host`, so a forged forwarded header cannot get past the DNS-rebinding protection. A reverse proxy must either pass the original `Host` through or send a loopback name (`127.0.0.1`, `localhost`) or another name listed in `ALLOWED_HOSTS`.

### Agent (for example Hermes Agent)

| Direction | Setting |
| --- | --- |
| Life Hub → agent chat | `AGENT_BASE_URL` (OpenAI-compatible base URL including `/v1`), `AGENT_API_KEY`, `AGENT_MODEL`, `AGENT_TIMEOUT_MS` (default 120000), `AGENT_MAX_TURN_MS` (default 1800000) |
| Agent → Life Hub data | MCP server URL `http://<life-hub-host>:3001/mcp`, header `Authorization: Bearer <MCP_AUTH_TOKEN>` |

Allow the agent VM to reach only port `3001`, never `3000` (Tailscale ACLs, Proxmox firewall or `DOCKER-USER`; published Docker ports bypass `ufw`). The MCP tools are read-only (except the writing tools behind their own token), and the UI API on `3000` needs a sign-in or an API key.

Privacy: tasks and feed items the agent reads may be sent to the LLM provider the agent uses. Set `MCP_EXPOSE_TASK_NOTES=false` to hide task notes from the agent.

#### Approvals for dangerous commands (Hermes Agent)

Hermes Agent asks before it runs a dangerous command (for example `rm -r`, `sudo …`). With `AGENT_APPROVALS=true` that question shows up in the Life Hub chat as a card above the composer: what Hermes wants to run and why, with **Deny**, **Allow once** and **Allow for this session**. Life Hub forwards the answer server-side to `POST /v1/runs/{run_id}/approval`; the agent key and Hermes' ids never reach the browser.

- Off by default. Only a signed-in browser can answer, never an API key or the agent itself. Whoever is signed in can approve commands, so keep `3000` unreachable from the agent's host all the same.
- **Allow for this session** approves this kind of command (Hermes' pattern, for example “delete in root path”), not just this one command, for as long as Hermes keeps the session. Hermes derives the session from the first messages it receives, so it can end earlier than the Life Hub chat. Hermes' **always** is not offered; add permanent rules in Hermes' own config.
- A command too long to show in full (over 4000 characters) can only be denied. Invisible and control characters are shown as `⟨U+…⟩`.
- Hermes denies on its own after `approvals.timeout` (Hermes config, default 300 s). Life Hub checks every 15 s which approvals are still open and closes the others. The chat's tool trace records every decision with Hermes' description, never the command.
- You can answer only while Life Hub is open; there is no notification (also not in the Android app). **Stop** ends the whole turn and asks Hermes to stop the run; **Deny** lets the agent continue without the command.
- Requires Hermes Agent with the session authority (v0.23 or newer); requests without request id are ignored. With `AGENT_APPROVALS` off, the trace notes “Approval needed, turned off in Life Hub” and Hermes denies after its timeout.

#### Earlier chats (`list_chats`, `get_chat`, `search_chats`)

The agent can read chats stored in Life Hub to pick up earlier conversations. It sees chats in all states (Pinned, Active, Snoozed, Done) with your messages and its replies, never error messages or the stored tool trace. A chat whose reply is still running (usually the current one) is left out. Reads are bounded: up to 50 chats or messages per page, messages cut at 4000 characters, search results with at most 3 short snippets per chat. Reading never clears **New**. With `MCP_EXPOSE_TASK_NOTES=false`, task notes in “Ask the agent” snapshots are left out too and cannot be found by search. Each read shows up in the tool trace (for example “Read chats (12)”).

Chat content already went to the agent's LLM provider when you chatted; if you switch to another provider, these tools can send earlier chats there as well. Set `MCP_EXPOSE_CHATS=false` to turn them off.

#### Attachments (photos, PDFs, text files)

The paperclip in the chat composer attaches files to a message. On Android it offers the camera, the gallery and files; on a computer you can also paste a screenshot (Ctrl+V) or drop files on the composer. Attached files show as tiles you can remove before sending; after sending they appear with your message and open in a new tab.

- Types and limits: pictures (JPEG, PNG, WebP; other pictures the browser can read are converted), PDF and text files (`txt`, `md`, `csv`, `json`). At most 4 files and 20 MB together per message; pictures up to 5 MB, PDFs up to 20 MB, text files up to 200 KB. Word, Excel, ZIP and other types are refused.
- Pictures are scaled down in the browser to at most 2048 px and saved again as JPEG before upload. This drops all metadata, including the GPS position.
- The agent receives them in the OpenAI Chat Completions format: pictures as `image_url` (base64), PDFs and text files as text. Life Hub reads the text of a PDF itself, because many agents (Hermes Agent among them) refuse PDF files: up to 60'000 characters per PDF and 250'000 per request, page by page. Graphics in a PDF are lost, and a scanned PDF without a text layer cannot be read; the agent is told so. If the agent refuses pictures, the chat says so instead of answering without the files.
- Follow-up questions work: attachments go along again as long as their message is within the history sent to the agent, at most 20 MB per request, newest first. Older ones are replaced by a short note (`[Anhang «rechnung.pdf» nicht mehr mitgeschickt]`, always in German). Every resend counts as input for the LLM provider again.
- The files are stored in `/data/chat-files` and deleted with their chat; files that were attached but never sent are removed after a day. They are not part of the database backups.
- The MCP chat tools (`get_chat`, `list_chats`, `search_chats`) see only the file name and type (`[Anhang: rechnung.pdf (PDF)]`), never the content; search finds attachments by name only.

To check once whether your agent understands pictures and PDFs, run the check inside the container. It sends a test picture and a test PDF and reports whether the reply names their content:

```sh
docker compose exec life-hub node dist/server/tools/check-attachments.js
```

#### Charts and tables in replies

The agent can answer with charts: a line (trend over time, optionally as area), bars (comparison, optionally horizontal or stacked), a doughnut (shares) and key-figure tiles. Life Hub draws them in the chat in its own colours, light or dark. Tap or hover for exact values, tap a legend entry to hide a series, and **Show values** shows the numbers as a table. Every chart names its source; a chart without one shows **No source given**. Markdown tables are styled too and scroll sideways on phones.

- Life Hub teaches the format with a short, fixed system message on every chat turn (and in the `post_to_chat` tool description). The agent writes a fenced code block with the info string `chart` and one JSON object, for example:

  ````
  ```chart
  {"type":"line","title":"Price per year","unit":"CHF","x":[2024,2025,2026],
   "series":[{"name":"Median","values":[32.1,29.0,27.7]}],
   "source":{"label":"Example source","url":"https://example.com/prices"}}
  ```
  ````

- Only this small format is accepted; nothing is passed through to the chart library. Limits: 4 series per chart, 60 values per series, 8 doughnut segments, 4 key figures, 5 charts per reply. A block that is broken or over a limit appears as plain text with **The chart could not be shown**.
- While a reply streams, an unfinished chart shows **Drawing the chart …** instead of raw text. The chart library ([Chart.js](https://www.chartjs.org/)) loads only when a chart appears.
- Charts are part of the stored message: they come back after a reload, and `get_chat` shows the agent the block as text.

#### Agent posts (`post_to_chat`)

A scheduled agent job can write to you in Life Hub, for example a morning briefing or a reminder about overdue tasks. You reply in the chat as usual; the reply goes through `AGENT_*` like any other turn.

- Off by default. Set `MCP_POST_TOKEN` (≥ 32 characters, different from `MCP_AUTH_TOKEN`) and give it only to the job that should write. Requests with `MCP_AUTH_TOKEN` stay read-only and do not see the tool. Unset the token to switch the feature off again.
- Without `threadId` the tool opens a new chat (title and Markdown text); with `threadId` it appends to a chat the agent started itself. It cannot write into chats you started.
- A settled chat comes back to Active; a snoozed chat stays snoozed and shows **Back again** when it wakes; a pinned chat stays pinned.
- Fixed limits: at most 10 agent messages per calendar day (`TZ`), at most 3 unread agent chats at a time, titles up to 120 and texts up to 8000 characters. The agent gets a clear error when it hits one.

#### Agent list and tasks from the agent

The agent keeps its own, visible follow-up list in Life Hub (for example “Ask whether the bike shop sent the quote”), shown as **Agent** below your tasks. Life Hub never reminds anyone by itself: the agent checks the list on its own runs and writes to you with `post_to_chat` when something is due.

- Writing needs `MCP_POST_TOKEN`, like `post_to_chat`: `add_agent_item`, `update_agent_item` (title, note, follow-up date) and `close_agent_item` (done or dropped, with a short reason you see). With `MCP_AUTH_TOKEN` the agent can only read the list (`list_agent_items`).
- `create_task` creates a task for you when you ask the agent to (“Create a task for …”). It is marked **From the agent** and shows on Today when due. The agent can only create tasks: it cannot change, complete or delete any task, including the ones it created.
- An entry created while exactly one chat reply is running links to that chat (**From chat “…”**); entries from scheduled runs have no link.
- You can strike an entry (with Undo; the agent then no longer sees it) or turn an open entry into your own task via the prefilled **New task** sheet; the agent then sees it as taken over, with the new task's id. You cannot edit agent entries; tell the agent instead.
- Entries are plain text. Closed entries stay collapsed under **Closed** and are deleted 30 days after closing.
- Fixed limits: at most 30 open entries, 20 new entries and 10 new tasks per calendar day (`TZ`), titles up to 200 and notes up to 2000 characters. The agent gets a clear error when it hits one.

### Configuration

All settings are environment variables (see [`.env.example`](.env.example)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `MCP_PORT` | `3000` / `3001` | UI/API listener and MCP listener (both bind `0.0.0.0`). |
| `LIFE_HUB_BIND` / `MCP_BIND` | `0.0.0.0` | Docker Compose only: host address the UI/API and MCP ports are published on (for example a Tailscale IP). |
| `ALLOWED_HOSTS` | – | Host names the browser may use (DNS-rebinding protection). Loopback is always allowed. |
| `TRUSTED_PROXIES` | – | IPs/CIDRs whose `X-Forwarded-*` headers are trusted. |
| `APP_URL`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | – | [Central sign-in](#central-sign-in-optional): all four or none. `APP_URL` is the address of Life Hub in the browser, without a path; `OIDC_ISSUER` has to be `https`. |
| `TZ` | `Europe/Zurich` | Time zone for due dates. |
| `MCP_AUTH_TOKEN` | – | Bearer token (≥ 32 characters). Unset or shorter: `/mcp` answers `503`. |
| `MCP_POST_TOKEN` | – | Separate bearer token (≥ 32 characters, not equal to `MCP_AUTH_TOKEN`) that also allows the writing tools (`post_to_chat`, the agent list, `create_task`). Unset: the agent cannot write. |
| `MCP_ALLOWED_ORIGINS` | – | Browser origins allowed on `/mcp` (agents usually send none). |
| `MCP_EXPOSE_TASK_NOTES` | `true` | Include task notes in MCP results. |
| `MCP_EXPOSE_CHATS` | `true` | Offer the read-only chat tools `list_chats`, `get_chat` and `search_chats`. |
| `AGENT_BASE_URL`, `AGENT_API_KEY`, `AGENT_MODEL` | – | OpenAI-compatible chat endpoint. Never stored in the database or sent to the browser. |
| `AGENT_TIMEOUT_MS` | `120000` | Idle timeout per chat turn: the turn fails only when the agent sends nothing at all (no text, tool event or SSE keepalive) for this long. |
| `AGENT_MAX_TURN_MS` | `1800000` | Maximum duration of one chat turn, even while the agent keeps sending (30 minutes). |
| `AGENT_APPROVALS` | `false` | Show Hermes Agent's approval requests in the chat and let the user answer them (see "Approvals for dangerous commands"). Everyone who is signed in can then approve commands. |
| `AGENT_MAX_HISTORY_MESSAGES` / `AGENT_MAX_HISTORY_CHARS` | `20` / `24000` | History sent per request. |
| `FEED_REFRESH_INTERVAL_MS` | `1800000` | Automatic feed refresh (overdue feeds are caught up at startup). |
| `ALLOW_PRIVATE_FEED_URLS` | `false` | Allow feeds on loopback/LAN/Tailscale addresses (blocked by default against SSRF). |
| `FEED_RETENTION_DAYS` | `30` | Read, non-bookmarked items older than this (since fetch) are pruned daily. Unread ones are pruned after 90 days (or after this period, if longer). |
| `BACKUP_KEEP` | `7` | Number of daily and pre-migration backups to keep (each). The copies before an update without migrations are counted separately: always the newest 3. |
| `DATA_DIR` | `data` (`/data` in Docker) | SQLite database, backups, chat attachments (`chat-files`) and the feed picture cache (`feed-images`). |

### Connected apps (Scio)

Under **More → Connected apps** you can connect a [Scio](https://github.com/SG303/scio) instance by its address, the one you open in the browser (for example `http://192.0.2.10:8001`). Life Hub then shows a **Learning** shelf in **Today**: up to eight decks with due flashcards (most due first, split into reviews and new cards), the daily goal and a link to each deck's study page in Scio. When nothing is due, the shelf is left out.

- Life Hub only reads (`GET /api/flashcards/streak`, `/api/flashcards/decks`, `/api/subjects`) and never changes anything in Scio.
- **API key (optional):** once Scio asks for one, create a read-only key there and enter it under **API key from Scio**. Life Hub sends it as `Authorization: Bearer …`; without a key nothing changes. The browser never gets it back, only whether one is stored. It belongs to the address it was entered for: with another address it is removed, and it does not follow redirects to another host or out of the configured path. Over plain `http` it travels unencrypted, so prefer HTTPS or Tailscale.
- Because Life Hub has to send the key, it is **stored in readable form** in the database and therefore also in its backups. Whoever gets a backup can read your cards with it; if that happens, revoke the key in Scio.
- When Scio no longer accepts the key, **Today** says so and links to the setting instead of showing the old state.
- The request goes from the Life Hub server, not the browser, so the address must be reachable from the container (LAN or Tailscale address of the host, not `localhost`). The links in the shelf open the same address on your device.
- The result is cached for 5 minutes; when Scio is unreachable, the shelf keeps the last state with its time (retried after a minute).
- The address is stored in the database and may be a private address: this one configured target is exempt from the private-network block that applies to feeds.

### Connected apps (Batzen)

Under **More → Connected apps** you can also connect a [Batzen](https://github.com/SG303/batzen) instance (0.6.0 or newer) with its address and an API key, created there under **Settings → API keys**. **Today** then shows a short **Money** section, but only when there is something to say:

- From the 1st to the 7th of a month (`TZ`): what is due this month, for example “Due in January: Liability insurance, Bike fund”. Bills that are not monthly, to see when larger amounts come up.
- **Check-in due** until it is made in Batzen.

Both open Batzen. There are no amounts and nothing to tick off.

- Batzen sends amounts along with the bills. Life Hub drops them on arrival; they are never shown, stored or logged. The names are kept in memory only, for a minute, or up to a day while Batzen is unreachable.
- Only the signed-in browser gets this. API keys of Life Hub, the Android widget and the agent (MCP) do not.
- The key works like the one for Scio: bound to its address, never returned to the browser, but **stored in readable form** in the database and its backups. Whoever gets it can read what Batzen offers to keys: bills with amounts and what is left per month, but no income or assets. Revoke it in Batzen if a backup gets lost. Use HTTPS or Tailscale for the address.

### Backup and restore

Life Hub writes a daily online backup (`VACUUM INTO`) and a backup before the first start of every other version to `/data/backups`: `pre-migration-…` when the version changes the schema, otherwise `pre-update-…`. The feed picture cache in `/data/feed-images` is not backed up: pictures are fetched again when needed. Chat attachments in `/data/chat-files` are not in these backups either; copy that folder yourself if you want to keep them. To restore:

1. `docker compose stop life-hub`
2. In the data volume, delete `life-hub.db`, `life-hub.db-wal` and `life-hub.db-shm`.
3. Copy the backup file to `life-hub.db` (use the matching older image when rolling back a migration).
4. `docker compose start life-hub`

A backup also contains the account: after restoring an older one, the password from that time applies again and API keys revoked since then work again. Check the list under **More → API keys**. The same goes for the connection to a central sign-in.

Also keep a copy of `.env` outside Git.

### Updating

Every version is a git tag `vX.Y.Z` with a GitHub release whose notes list the changes (see `CHANGELOG.md`) and an image `ghcr.io/sg303/life-hub:X.Y.Z`. To update, set `LIFE_HUB_VERSION=X.Y.Z` in `.env` and pull:

```sh
docker compose pull
docker compose up -d
```

With `LIFE_HUB_VERSION=X.Y`, the same two commands pick up new patch releases of that line. When building from source, check out the tag (`git fetch --tags && git checkout vX.Y.Z`), set the same version and run `docker compose up -d --build`.

The first start of another version, newer or older, copies the database (see above); schema migrations run after that. If the copy before a migration fails, Life Hub does not start. Without a migration it starts all the same, logs an error and tries again on the next start. Versions up to 0.36.1 do not note that they ran: going back to one of them and forward again to the same version makes no second copy, the first one stays. `/api/v1/health` shows the running version. To roll back, set the older version the same way; after a schema migration, also restore the matching backup (see above).

## Development

Node.js 26 (see `.nvmrc`), npm.

```sh
npm ci
npm run build        # server (tsc -> dist/server) and web app (Vite -> dist/web)
npm run dev          # build and start on 0.0.0.0:3000 / :3001
npm run lint         # ESLint, including module-boundary rules
npm run typecheck    # tsc + svelte-check
npm test             # Vitest unit and integration tests
npm run test:e2e     # Playwright, desktop and 390px mobile, behind a local HTTPS proxy
E2E_APP=docker npm run test:e2e   # same against the life-hub:test image
./scripts/docker-smoke.sh         # builds the image and checks user, health, ports, persistence
npm run harness      # fixture feeds, fake YouTube, mock agent, Life Hub and HTTPS proxy until Ctrl+C
npm run openapi      # write docs/openapi.json again after changing the API for other programs
npm run release -- <major|minor|patch>   # prepare a release in the PR (see Release in AGENTS.md)
```

The test harness (`test/harness`) runs without internet access or a real agent: it serves deterministic feeds (including XSS and prompt-injection payloads), a fake YouTube host, a fake Scio under `/scio`, a fake Batzen under `/batzen`, a mock OpenID Connect provider (not in Docker mode), and a mock OpenAI-compatible agent that calls Life Hub's `/mcp` during each chat turn.

### Structure

```text
src/
  server.ts, app.ts, config.ts   entry point, composition, configuration
  core/                          SQLite, migrations, backups, HTTP router, security headers
  modules/{auth,tasks,feeds,chat,cockpit,integrations}/  domains; others import only their index.ts
  openapi/                       description of the API for other programs (OpenAPI)
  mcp/                           MCP endpoint, read-only tools and the token-gated writing tools
  tools/                         commands run in the container (attachment check, password reset)
web/                             Svelte 5 PWA (talks only to /api/v1)
test/                            Vitest tests, fixtures and the local harness
e2e/                             Playwright tests
scripts/                         Docker smoke test and release helper
```

## Status

Personal project, built with AI coding agents under my supervision. There is
no support and no stability guarantee; review the code carefully before you
rely on it. See [LICENSE](LICENSE) for the warranty terms.

## License

[MIT](LICENSE)
