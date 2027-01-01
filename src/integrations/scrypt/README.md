# scrypt

Integration with **Scrypt** (a notes/knowledge backend). Built by `buildScryptModule(env)`
(`index.ts`). Always on — `SCRYPT_SERVER_URL` + `SCRYPT_AUTH` are required env.

Contract source of truth: `docs/research/scrypt-contract.md` (verified against scrypt main).
**Plane rule (hard): uxie NEVER writes vault markdown directly — REST/MCP only.**

## Commands
- **`/ping`** — Components-V2 health panel (`commands/ping.ts` + `ping/model.ts`): gateway latency,
  uptime, and Scrypt reachability. Buttons (`ping/handler.ts`, `ping:*`): Refresh / Retry /
  Auto-retry / Details.
- **`/capture <text>`** — files the text into the vault's unintegrated inbox
  (`projects/_inbox/other/<utc-stamp>-<slug>-<tag-hash>.md`) via the MCP `create_note` tool — the only write
  path that targets the `projects/` layout (`POST /api/ingest` routes to legacy folders and has no
  idempotency). Retry-safe: `client_tag` = deterministic interaction tag, deduped server-side.
- **Save to Scrypt** (right-click a message → Apps) — files the message, its links and a link back to
  it into the same inbox. Attachments are saved as links, which Discord expires.
- **`/journal <text>`** — appends an entry to today's (UTC) journal day file via
  `POST /api/journal/<date>/entries` (kind:journal was removed from `/api/ingest`).
- **`/search <query>`** — MCP `search` (keyword + meaning), one matching passage per note. When
  Scrypt reports that nothing matches closely the hits are still listed, marked as weak. Each hit
  has a **Read** button; a note page has **Read on** and **Similar notes** (`notes/handler.ts`,
  `note:*`, using MCP `get_note` and `find_similar`).
- **`/task add|list`** — scrypt tasks (`/api/tasks`). `list` shows open tasks by due date with a
  **Done** button each (`tasks/handler.ts`, `task:done:<id>`).
- **`/brief`** — journal presence and recent notes (`GET /api/daily-context`), tasks due or overdue,
  and captures still in `projects/_inbox`. Plain markdown, deliberately simple.

## Client (`rest-client.ts`)
- `health()` — 500 ms `GET /api/health` probe that degrades-don't-crash (returns
  `{ ok, reason }`, never throws) so `/ping` always renders, with one-`warn`-per-flip
  connectivity logging (`scrypt connectivity lost` / `restored`).
- `createNote({ title, content, clientTag })` — MCP `create_note` over `POST ${base}/mcp`
  (JSON-RPC 2.0, stateless, bearer auth, double-parsed `result.content[0].text`).
- `search` / `getNote` / `findSimilar` — the MCP read tools, same envelope handling as `createNote`.
- `journalEntry(body, clientTag)` / `dailyContext(clientTag)`
  — REST, zod-parsed (`schemas.ts`), never cast.
- Timeouts: 500 ms health probe, 5 s everything else (para-raid client convention).
- Errors: typed `ScryptError` subclasses (`src/lib/errors.ts`) — timeout retryable, auth /
  bad-request not — funneled to the interaction-router's `scrypt error` branch.
- Message-sourced captures (future #inbox receiver) should pass `makeMessageClientTag(msg)`
  as the `clientTag`.

## Files
- `index.ts` — module factory (`buildScryptModule`)
- `commands/` — one file per command
- `notes/`, `tasks/`, `journal/` — panels and button handlers (`note:*`, `task:*`, `journal:*`)
- `ping/model.ts` — pure probe → `StatusModel` mapping; `ping/handler.ts` — `ping:*` buttons
- `rest-client.ts` — `ScryptRestClient` (every Scrypt call)
- `schemas.ts` — zod schemas for the v2 contract responses
