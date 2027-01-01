// Scrypt client: /ping health probe + connectivity tracking, plus the v2 capture/query
// surface (contract: docs/research/scrypt-contract.md, verified against scrypt main):
//   - createNote()    — MCP create_note (POST /mcp, JSON-RPC): the ONLY path that can file a
//                       capture into projects/_inbox (POST /api/ingest routes to the legacy
//                       notes/... folders and carries no client_tag). Idempotent server-side
//                       by client_tag (24h dedup cache), so a Discord retry is a no-op.
//   - journalEntry()  — POST /api/journal/<utc-today>/entries (kind:journal is GONE from ingest)
//   - search() / getNote() / findSimilar() — the MCP read tools of the same names
//   - dailyContext()  — GET /api/daily-context (canonical hyphen path)
// uxie NEVER writes vault markdown directly — REST/MCP only (plane rule). Auth is Bearer
// ${SCRYPT_AUTH}; the bearer must stay off untrusted wire, enforced at boot by env.ts
// (UX-SEC-002). X-Correlation-Id carries the deterministic clientTag on every request.
import { log } from "../../lib/log.ts";
import {
  ScryptError,
  ScryptAuthError,
  ScryptBadRequestError,
  ScryptTimeoutError,
} from "../../lib/errors.ts";
import { z } from "zod";
import {
  CreateNoteResult,
  DailyContextResponse,
  JournalCalendar,
  JournalDayBundle,
  McpEnvelope,
  NoteMeta,
  NotePage,
  SearchResult,
  SimilarResult,
  Task,
  TaskList,
} from "./schemas.ts";

export type HealthReason = "unreachable" | "auth" | "server" | "timeout";

export interface HealthResult {
  ok: boolean;
  reason?: HealthReason;
}

// Writes + /brief run after the router's deferReply, so they get the same 5s budget as the
// para-raid client (loopback-or-LAN scrypt: slower than 5s means wedged, not slow network).
const WRITE_TIMEOUT_MS = 5000;

// Reserved project for captures nobody has filed yet.
export const INBOX = "projects/_inbox";

// Capture slug: UTC date-time stamp + slugified title + a short hash of the client tag. The
// hash keeps every capture on its own path: create_note is create-or-replace, so two captures
// that share a minute and a title start would otherwise overwrite each other. Retry idempotency
// comes from client_tag, not the path. Fits scrypt's SLUG_RE (lowercase a-z0-9, single hyphens)
// and its 40-char slug cap: 15 (stamp) + 1 + 17 (title part) + 1 + 6 (hash) = 40.
export function captureSlug(title: string, clientTag: string, now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getUTCFullYear()}-${p(now.getUTCMonth() + 1)}-${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}`;
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 17)
    .replace(/-+$/, "");
  const unique = Bun.hash(clientTag).toString(36).padStart(6, "0").slice(-6);
  return base ? `${stamp}-${base}-${unique}` : `${stamp}-${unique}`;
}

// UTC day key, matching scrypt's todayKey().
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export class ScryptRestClient {
  constructor(
    private baseUrl: string,
    private bearer: string,
  ) {}

  // Last observed connectivity (null = not yet probed). Scrypt's reachability is only ever
  // observed through this probe, so up↔down transitions are logged here — once each — rather
  // than on every probe; repeat-down probes (e.g. the /ping auto-retry loop) stay silent.
  private lastHealthy: boolean | null = null;

  // REST health probe used by /ping + the SUP watchdog. Hits GET /api/health (constant-time
  // liveness, scrypt PR #17) — previously this probed /api/daily-context, whose O(vault) disk
  // walk blew the 500ms budget on large vaults and reported a healthy scrypt as down.
  // Degrade-don't-crash: returns {ok,reason} and never throws, so /ping always replies even
  // when scrypt is down. NOTE: requires scrypt >= PR #17; older servers 404 → reason "server".
  async health(): Promise<HealthResult> {
    const result = await this.probeHealth();
    this.noteTransition(result);
    return result;
  }

  // === v2 capture/query surface ===

  /**
   * File a capture into the vault's unintegrated inbox: projects/_inbox/other/<slug>.md via
   * the MCP create_note tool (the projects/ layout writer; /api/ingest cannot target it).
   * Idempotent by clientTag — the server replays the cached response for a duplicate tag,
   * so Discord retries can't double-file. Frontmatter project/doc_type/slug must match the
   * path segments (create_note validates); doc_type "other" = unclassified capture.
   */
  async createNote(input: { title: string; content: string; clientTag: string }): Promise<{ path: string }> {
    const slug = captureSlug(input.title, input.clientTag);
    const path = `${INBOX}/other/${slug}.md`;
    const content = [
      "---",
      `title: ${JSON.stringify(input.title)}`,
      "project: _inbox",
      "doc_type: other",
      `slug: ${JSON.stringify(slug)}`,
      "---",
      "",
      input.content,
      "",
    ].join("\n");

    const result = this.parse(
      CreateNoteResult,
      await this.mcp("create_note", { path, content, client_tag: input.clientTag }, input.clientTag),
    );
    return { path: result.note_path };
  }

  /** Notes matching `query` by keyword and meaning, one passage each. */
  async search(query: string, limit: number, clientTag: string): Promise<SearchResult> {
    return this.parse(SearchResult, await this.mcp("search", { query, limit }, clientTag));
  }

  /** One page of a note's body, whole lines from `startLine` up to `maxChars`. */
  async getNote(path: string, startLine: number, maxChars: number, clientTag: string): Promise<NotePage> {
    const args = { path, start_line: startLine, max_chars: maxChars };
    return this.parse(NotePage, await this.mcp("get_note", args, clientTag));
  }

  async findSimilar(path: string, limit: number, clientTag: string): Promise<SimilarResult> {
    return this.parse(SimilarResult, await this.mcp("find_similar", { path, limit }, clientTag));
  }

  /** Append a journal entry to today's (UTC) day file. Returns the day bundle. */
  async journalEntry(body: string, clientTag: string): Promise<JournalDayBundle> {
    const data = await this.json(`/api/journal/${utcToday()}/entries`, {
      method: "POST",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
      body: JSON.stringify({ body }),
    });
    return this.parse(JournalDayBundle, data);
  }

  /** Day bundle (entries + tasks due + related notes) for a YYYY-MM-DD UTC day key. */
  async journalDay(date: string, clientTag?: string): Promise<JournalDayBundle> {
    const data = await this.json(`/api/journal/${date}`, {
      method: "GET",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
    });
    return this.parse(JournalDayBundle, data);
  }

  /** Which days have journal files (and how many entries) — drives streaks + prev/next. */
  async journalCalendar(
    opts: { from?: string; to?: string; clientTag?: string } = {},
  ): Promise<JournalCalendar> {
    const params = new URLSearchParams();
    if (opts.from) params.set("from", opts.from);
    if (opts.to) params.set("to", opts.to);
    const qs = params.size > 0 ? `?${params}` : "";
    const data = await this.json(`/api/journal/calendar${qs}`, {
      method: "GET",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag: opts.clientTag,
    });
    return this.parse(JournalCalendar, data);
  }

  /** Rewrite one entry's body. Entry ids are ISO timestamps — URI-encoded into the path. */
  async journalEditEntry(
    date: string,
    entryId: string,
    body: string,
    clientTag?: string,
  ): Promise<JournalDayBundle> {
    const data = await this.json(`/api/journal/${date}/entries/${encodeURIComponent(entryId)}`, {
      method: "PATCH",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
      body: JSON.stringify({ body }),
    });
    return this.parse(JournalDayBundle, data);
  }

  /** Remove one entry from a day file. */
  async journalDeleteEntry(date: string, entryId: string, clientTag?: string): Promise<JournalDayBundle> {
    const data = await this.json(`/api/journal/${date}/entries/${encodeURIComponent(entryId)}`, {
      method: "DELETE",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
    });
    return this.parse(JournalDayBundle, data);
  }

  /** Tasks that are not finished yet (open or in progress). */
  async openTasks(): Promise<Task[]> {
    const lists = await Promise.all(
      ["open", "in_progress"].map((status) =>
        this.json(`/api/tasks/list?status=${status}`, { method: "GET", timeoutMs: WRITE_TIMEOUT_MS }),
      ),
    );
    return lists.flatMap((l) => this.parse(TaskList, l).tasks);
  }

  async createTask(title: string, due: string | null, clientTag: string): Promise<Task> {
    const data = await this.json("/api/tasks", {
      method: "POST",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
      // type is required by scrypt; the specific ones describe agent work (PLAN, BUILD, ...).
      body: JSON.stringify({
        title,
        type: "CUSTOM",
        client_tag: clientTag,
        ...(due ? { due_date: due } : {}),
      }),
    });
    return this.parse(Task, data);
  }

  async closeTask(id: number): Promise<void> {
    await this.json(`/api/tasks/${id}`, {
      method: "PATCH",
      timeoutMs: WRITE_TIMEOUT_MS,
      body: JSON.stringify({ status: "closed" }),
    });
  }

  /** Captures still waiting to be filed, newest first (their names start with a UTC stamp). */
  async inbox(): Promise<NoteMeta[]> {
    const data = await this.json(`/api/notes?folder=${INBOX}`, { method: "GET", timeoutMs: WRITE_TIMEOUT_MS });
    return this.parse(z.array(NoteMeta), data)
      .filter((n) => !n.path.endsWith("/_index.md"))
      .sort((a, b) => b.path.localeCompare(a.path));
  }

  /** Today's journal presence + notes changed in the last 24 h. */
  async dailyContext(clientTag?: string): Promise<DailyContextResponse> {
    const data = await this.json("/api/daily-context", {
      method: "GET",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
    });
    return this.parse(DailyContextResponse, data);
  }

  // === plumbing ===

  // One MCP tool call (JSON-RPC, stateless). Returns the tool's own payload, still unvalidated.
  private async mcp(tool: string, args: Record<string, unknown>, clientTag: string): Promise<unknown> {
    const data = await this.json("/mcp", {
      method: "POST",
      timeoutMs: WRITE_TIMEOUT_MS,
      clientTag,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: clientTag,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    });

    const envelope = this.parse(McpEnvelope, data);
    if (envelope.error) {
      throw new ScryptError("scrypt_mcp", envelope.error.message);
    }
    const text = envelope.result?.content[0]?.text;
    if (!envelope.result || text === undefined) {
      throw new ScryptError("scrypt_bad_response", "mcp response carried no content");
    }
    if (envelope.result.isError) {
      // content[0].text is JSON { code, message, ... } — surface just the message.
      let msg = text;
      try {
        const parsed = JSON.parse(text) as { message?: unknown };
        if (typeof parsed.message === "string") msg = parsed.message;
      } catch {
        // keep the raw text
      }
      throw new ScryptError("scrypt_mcp_tool", msg);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ScryptError("scrypt_bad_response", "mcp tool payload was not json");
    }
  }

  private headers(clientTag?: string): Record<string, string> {
    const h: Record<string, string> = {
      Authorization: `Bearer ${this.bearer}`,
      "Content-Type": "application/json",
    };
    if (clientTag) h["X-Correlation-Id"] = clientTag;
    return h;
  }

  // fetch + status triage + JSON body. All faults surface as typed ScryptError subclasses
  // (timeout retryable, auth/bad-request not) which the interaction-router's `scrypt error`
  // branch renders to the owner. Command bodies stay try/catch-free.
  private async json(
    path: string,
    init: { method: "GET" | "POST" | "PATCH" | "DELETE"; timeoutMs: number; clientTag?: string; body?: string },
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: init.method,
        headers: this.headers(init.clientTag),
        body: init.body,
        signal: AbortSignal.timeout(init.timeoutMs),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError") {
        throw new ScryptTimeoutError("scrypt_timeout", `scrypt timed out (${init.timeoutMs}ms)`, e);
      }
      throw new ScryptError("scrypt_unreachable", "scrypt unreachable", e);
    }
    if (res.status === 401 || res.status === 403) {
      // 401 bodies are empty by design (even when the server has no token configured).
      throw new ScryptAuthError("scrypt_auth", "auth rejected (401/403) — check SCRYPT_AUTH");
    }
    if (res.status === 400 || res.status === 409) {
      const serverMsg = await res
        .json()
        .then((b) => (b as { error?: unknown })?.error)
        .catch(() => undefined);
      throw new ScryptBadRequestError(
        "scrypt_bad_request",
        typeof serverMsg === "string" ? serverMsg : `rejected (${res.status})`,
      );
    }
    if (!res.ok) {
      throw new ScryptError("scrypt_server", `server error (${res.status})`);
    }
    try {
      return await res.json();
    } catch (e) {
      throw new ScryptError("scrypt_bad_response", "invalid json from scrypt", e);
    }
  }

  private parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
    const r = schema.safeParse(data);
    if (!r.success) {
      throw new ScryptError("scrypt_bad_response", "unexpected response shape from scrypt", r.error);
    }
    return r.data;
  }

  private async probeHealth(): Promise<HealthResult> {
    try {
      const res = await fetch(`${this.baseUrl}/api/health`, {
        method: "GET",
        headers: this.headers(),
        signal: AbortSignal.timeout(500),
      });
      if (res.status === 200) return { ok: true };
      if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth" };
      if (res.status >= 500) return { ok: false, reason: "server" };
      return { ok: false, reason: "server" };
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError") {
        return { ok: false, reason: "timeout" };
      }
      return { ok: false, reason: "unreachable" };
    }
  }

  // Log only when reachability flips, so the operator's log channel (warn+error) shows Scrypt
  // going down and coming back without a line per probe. A first-ever healthy probe is no news.
  private noteTransition(result: HealthResult): void {
    if (result.ok === this.lastHealthy) return;
    const first = this.lastHealthy === null;
    this.lastHealthy = result.ok;
    if (!result.ok) {
      log.warn("scrypt connectivity lost", { reason: result.reason });
    } else if (!first) {
      log.warn("scrypt connectivity restored");
    }
  }
}
