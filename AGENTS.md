# life-hub

Personal, single-user self-hosted daily cockpit (mobile-friendly PWA web app) combining tasks, RSS/Atom feeds (News, YouTube, Podcasts), and a swappable external AI agent over OpenAI-compatible chat and MCP. Runs as a single Docker container on a headless home server over private LAN and Tailscale. Public repository on GitHub (`SG303/life-hub`).

Follows the SG303 baseline v2 (`sgstack/global/AGENTS.md`,
`sgstack/baseline/tools.md`). If you cannot read those: work on a branch,
open a PR, merge only with green checks (squash); never commit secrets or
personal data; English for everything in the repo; talk to me in German.

## Commands

Node.js 26 (`.nvmrc`; keep in sync with the `Dockerfile` base image and CI).

- Setup: `npm ci`
- Build: `npm run build` (server via `tsc` to `dist/server`, web via Vite to `dist/web`)
- Lint and typecheck: `npm run lint` (ESLint flat config incl. module-boundary rules) / `npm run typecheck` (`tsc` + `svelte-check`)
- Unit/integration tests: `npm test` (Vitest)
- End-to-end: `npm run build && npm run test:e2e` (Playwright, desktop + 390px mobile behind a local HTTPS proxy; `E2E_APP=docker` runs against the `life-hub:test` image)
- Docker smoke test: `./scripts/docker-smoke.sh`
- API description: `npm run openapi` writes `docs/openapi.json` again
- Prepare a release: `npm run release -- <major|minor|patch>` (see Release)
- Local harness (fixture feeds, fake YouTube, mock agent, app with a test account, HTTPS proxy): `npm run harness`
- Run locally: `npm run dev` binds UI/API to `0.0.0.0:3000` and MCP to `0.0.0.0:3001` (set `ALLOWED_HOSTS` to the LAN/Tailscale address you use)

## Release

Semantic Versioning (`vX.Y.Z`) with `CHANGELOG.md` (Keep a Changelog). `package.json` holds the version; `/api/v1/health` and the MCP server report it. While the version is 0.x, a MINOR bump means new features or a breaking change, a PATCH bump fixes only.

1. Every pull request with user-visible changes (entries under `## [Unreleased]`) also releases them: run `npm run release -- <major|minor|patch>` in that branch. It moves `[Unreleased]` into a dated section, updates the compare links and bumps `package.json` and `package-lock.json`. Commit the three files with the change.
2. After the merge, the `release` job in `.github/workflows/ci.yml` waits for all CI jobs on `main`, then pushes the image `ghcr.io/sg303/life-hub:<version>` (plus `:<major.minor>`), creates the tag `v<version>` on the merge commit and a GitHub release with the changelog section as notes (`npm run release -- notes` prints them). Verify that this job succeeded.
3. Never create, move or reuse tags, releases or image versions by hand. A version is released once; if the job finds the tag already, it does nothing.

`test/release.test.ts` fails when `package.json`, `package-lock.json` and `CHANGELOG.md` disagree about the current version. Deployment stays with the owner (see "Updating" in README.md).

## Conventions

- **Single-user, private network only:** One account at most (`users.id` is always 1), no user management. Everything needs a session or an API key (`src/modules/auth`, enforced in `src/app.ts` before the body is read); open are only health, signing in, the first setup, the state of the session and static files. A request with a key is judged by the key alone. Intended for private LAN and Tailscale access only (HTTPS via Tailscale Serve or reverse proxy with `TRUSTED_PROXIES` for Android PWA installation).
- **UI language vs. repo language:** All user-facing UI strings are German using Swiss spelling (`ss`, never `ß`). Code, comments, identifiers, commits, PRs, issues, and documentation are English.
- **Look:** phone first (about 412px, one-handed; wide screens only have to work). One typeface (JetBrains Mono), colours only through the tokens in `web/src/app.css`: `--fill` for primary actions, olive (`--accent`) only for small signals, ochre (`--warn`) only for overdue, errors and delete. Lists use hairlines, not cards; sizes are in `rem` so **Schriftgrösse** scales everything.
- **API-first modularity:** The web UI talks exclusively to `/api/v1/*` JSON endpoints so a future native Android app can reuse the same backend contract. Keep domains (`auth`, `tasks`, `feeds`, `chat`, `cockpit`, `integrations`) isolated behind public module interfaces. Routes that API keys may use are described for other programs in `src/openapi` (zod schemas, served at `/api/v1/openapi.json`, file `docs/openapi.json`): add or change the description with the route. `test/openapi.test.ts` checks completeness, access levels and real answers strictly. Within v1 only add fields, never remove or rename them.
- **Agent isolation & swappability:** External AI agent configuration is strictly via environment variables (`AGENT_BASE_URL`, `AGENT_API_KEY`, `AGENT_MODEL`, `AGENT_TIMEOUT_MS`), never stored in SQLite or exposed to browsers. The stateless Streamable HTTP `/mcp` endpoint listens on its own `MCP_PORT`, fails closed when `MCP_AUTH_TOKEN` is unset or shorter than 32 characters, and exposes only read-only bounded tools in v1. The deliberate exceptions are offered only to requests with the separate `MCP_POST_TOKEN` (unset = off), each bounded by fixed limits: `post_to_chat` opens or appends to agent-started chats only (`AGENT_POST_LIMITS`); `add_agent_item`, `update_agent_item` and `close_agent_item` manage the agent's own follow-up list (`agent_items`, never user tasks); `create_task` only creates user tasks marked as agent-created and can never change, complete or delete a task (`AGENT_ITEM_LIMITS`). Any further writing tool needs its own explicit decision. Hermes approval requests (`approval.request` on the chat stream) are answered only by the user through `POST /api/v1/chat/threads/:id/approvals/:approvalId`, only with `AGENT_APPROVALS=true` (default off), never with Hermes' `always`, and only for the exact `request_id`/`execution_generation` of the open request.
- **Account and sessions:** Password as scrypt hash, session token only as SHA-256; the cookie is `life_hub_session` (cookies are shared between the ports of a host, so the name is per app). The setup code exists only in memory and in `DATA_DIR/setup-code` (mode 600, deleted after setup). API keys (`api_keys`, only the SHA-256 is stored) are for other programs. Every route declares its level (`'read'`, `'write'`, `'public'`, `'sign-in'`) where it is registered; without one only a signed-in browser may use it, and the table in `test/api-keys.test.ts` has to be extended on purpose. Keys never reach account, keys, settings, chat contents or approvals. A key with `session_id` belongs to a signed-in device and lives and ends with that session; revoking it ends the session. Code, passwords, keys and tokens never appear in logs or API responses (a new key exactly once). An expired sign-in is handled over the open page (`web/src/lib/sessionGate.ts`): requests go through `web/src/lib/api.ts` as `write`, `read` or `background`; what runs by itself must be `background`, so it neither opens the sheet nor repeats.
- **Persistence:** Embedded SQLite inside a persistent `/data` directory (WAL mode, foreign keys enabled, busy timeout, forward-only startup migrations, automatic daily online backups and a copy before the first start of every other version; the last version that started is `last_version` in `app_settings`, because `PRAGMA user_version` counts the migrations). Chat attachments live as files in `DATA_DIR/chat-files` (rows in `chat_attachments`), are deleted with their chat and are not backed up; upload routes are the only API routes that take a raw (non-JSON) body (`Router.upload`). Never commit `.env` files or database files.
- **Layout:** `src/core` (database, HTTP, security), `src/modules/<domain>` (each exposes only `index.ts`; enforced by ESLint `no-restricted-imports`), `src/mcp` (MCP endpoint), `src/openapi` (API description), `web/` (Svelte 5 PWA), `test/` (Vitest, fixtures, harness), `e2e/` (Playwright).
- **Connected apps:** `src/modules/integrations` holds read-only clients for other self-hosted apps (Scio and Batzen), configured in the UI and stored in `app_settings`. They fetch server-side through `safeFetch` with private addresses allowed only for the configured target, validate the untrusted JSON and return only the fields the UI needs. A key for such an app is stored readable (it has to be sent) together with its address, goes only there, and never to browsers or logs. `AppConnection` (`connection.ts`) keeps address, key, fetching and the last answer in one place; add another app as its own service on top of it, no generic plugin system. Batzen is finance data: its route has no access level (signed-in browser only), it is not part of `/api/v1/cockpit` or MCP, amounts are dropped when reading the answer and names stay in memory.
- **Schema changes:** add a new numbered entry to `src/core/migrations.ts`; never edit a released migration.
- **Untrusted content:** feed text is stored as plain text and rendered escaped; feed pictures are fetched lazily by the server (`safeFetch`, raster formats only, max. 5 MB each, cache in `DATA_DIR/feed-images` capped at 500 MB, pruned with retention, not backed up) and served same-origin from `/api/v1/feeds/items/:id/image`, never hotlinked; assistant replies go only through `web/src/lib/markdown.ts` (no raw HTML, no images, `http(s)` links only); ```` ```chart ```` blocks are drawn only after `web/src/lib/charts/spec.ts` validated them against the fixed format (Chart.js is loaded lazily, never given agent-supplied options). The only system message sent to the agent is the fixed `CHART_INSTRUCTIONS` (`src/modules/chat/charts.ts`); context snapshots always travel in user messages. Keep the CSP strict (no inline scripts/styles, no data: fonts).
- **Tests without internet:** all tests use local fixtures and the mock agent; never depend on live feeds, YouTube or a real agent.

## Deviations from baseline

none
