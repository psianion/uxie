// Journal rituals: a background scheduler that posts three time-of-day nudges to the operator's
// #journal channel — a morning briefing (streak + tasks + related notes), an evening nudge (only
// when the day is still empty), and a weekly para-raid week-in-review digest. Injectable timer
// (deps.setTimer/clearTimer), copied from sup/watchdog.ts, so this is unit-testable without real
// timers — but the timers here are CLOCK-ALIGNED (fire at HH:MM UTC), not fixed-interval, so the
// setTimeout-chain recomputes ms-until-next after every fire. Every ritual body is wrapped so a
// fetch/send fault logs a warn and never escapes the timer or stops the chain.
import { log } from "../../lib/log.ts";
import { utcToday } from "../scrypt/rest-client.ts";
import type { ScryptRestClient } from "../scrypt/rest-client.ts";
import type { ParaRaidClient } from "../para-raid/client.ts";
import { memoryRitualState, type RitualKind, type RitualState } from "./ritual-state.ts";

export interface RitualChannel {
  send(content: string): Promise<unknown>;
  createThread(opts: { name: string }): Promise<{ id: string }>;
}
export interface RitualDeps {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => Date; // injectable clock for tests
  state?: RitualState; // when each ritual last ran; in memory unless given
}
export interface RitualSlot {
  kind: RitualKind;
  at: Date;
}
export interface JournalRituals {
  stop(): void;
  /** Rituals whose latest due time passed without a run. Only the latest one counts. */
  missed(): RitualSlot[];
  next(): RitualSlot[];
  /** Run a missed ritual now; no-op when it isn't missed (any more). Throws when it fails. */
  run(kind: RitualKind): Promise<void>;
  skip(kind: RitualKind): void;
}
export interface RitualConfig {
  morningUtc: string; // "HH:MM"
  eveningUtc: string; // "HH:MM"
  weeklyDigestUtcDay: number; // 0=Sunday; digest fires at morningUtc on this day
  bundle?: string; // MCP bundle name for the digest session
}

const DAY_MS = 24 * 60 * 60 * 1000;

// ms from `now` until the next HH:MM UTC instant, always strictly in the future (0 < r <= 24h):
// an exact hit rolls to tomorrow rather than firing a zero-delay timer.
export function msUntilNextUtc(hhmm: string, now: Date): number {
  const [h, m] = hhmm.split(":").map(Number);
  const target = new Date(now);
  target.setUTCHours(h!, m!, 0, 0);
  let ms = target.getTime() - now.getTime();
  if (ms <= 0) ms += DAY_MS;
  return ms;
}

/** The latest due time of a ritual at or before `now`. */
export function lastSlot(kind: RitualKind, cfg: RitualConfig, now: Date): Date {
  const hhmm = kind === "evening" ? cfg.eveningUtc : cfg.morningUtc;
  const slot = new Date(now.getTime() + msUntilNextUtc(hhmm, now) - DAY_MS);
  while (kind === "weekly" && slot.getUTCDay() !== cfg.weeklyDigestUtcDay) slot.setUTCDate(slot.getUTCDate() - 1);
  return slot;
}

// YYYY-MM-DD (UTC) shifted by `delta` days — pure date math on the day key.
function addDaysUtc(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// Consecutive calendar days (count>0) ending at YESTERDAY. today's own entry neither breaks nor
// extends the streak (the day isn't over), so we walk backward from yesterday only.
export function streakEndingYesterday(cal: Array<{ date: string; count: number }>, today: string): number {
  const have = new Set(cal.filter((c) => c.count > 0).map((c) => c.date));
  let n = 0;
  let d = addDaysUtc(today, -1);
  while (have.has(d)) {
    n++;
    d = addDaysUtc(d, -1);
  }
  return n;
}

export function startJournalRituals(
  rest: ScryptRestClient,
  paraRaid: ParaRaidClient | undefined,
  channel: RitualChannel,
  cfg: RitualConfig,
  deps: RitualDeps = {},
): JournalRituals {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = deps.now ?? (() => new Date());
  const state = deps.state ?? memoryRitualState();
  const kinds: RitualKind[] = paraRaid ? ["morning", "evening", "weekly"] : ["morning", "evening"];
  const running = new Set<RitualKind>();
  const done = (kind: RitualKind) => state.set(kind, now().toISOString());
  // First start: nothing was missed before uxie knew about the ritual.
  for (const kind of kinds) if (!state.get(kind)) done(kind);

  let timer: unknown = null;
  let stopped = false;

  // A ritual that fails is not marked done, so it shows up as missed.
  async function runNow(kind: RitualKind, fn: () => Promise<void>): Promise<void> {
    running.add(kind);
    try {
      await fn();
      done(kind);
    } finally {
      running.delete(kind);
    }
  }

  // Wrap a ritual so a fetch/send fault warns and dies here — never escapes the timer, never
  // stops the chain.
  async function safe(kind: RitualKind, fn: () => Promise<void>): Promise<boolean> {
    try {
      await runNow(kind, fn);
      return true;
    } catch (err) {
      log.warn("journal ritual failed", { ritual: kind, err });
      return false;
    }
  }

  async function runMorning(): Promise<void> {
    const today = utcToday(now());
    const [bundle, cal] = await Promise.all([
      rest.journalDay(today),
      rest.journalCalendar({ from: addDaysUtc(today, -30) }),
    ]);
    const lines = [`☀️ **Journal — ${today}**`, `📝 ${bundle.entries.length} entries so far`];
    for (const t of bundle.tasks_due) lines.push(`- [${t.status === "closed" ? "x" : " "}] ${t.title}`);
    for (const r of bundle.related.slice(0, 3)) lines.push(`• ${r.title}`);
    lines.push(`🔥 streak: ${streakEndingYesterday(cal, today)} days`);
    await channel.send(lines.join("\n"));
  }

  // Weekly digest rides the morning ritual, but in its own wrapper so a para-raid fault can't
  // take down the briefing that already posted.
  async function onMorning(): Promise<void> {
    if (!(await safe("morning", runMorning))) return;
    const today = utcToday(now());
    if (paraRaid && new Date(`${today}T00:00:00Z`).getUTCDay() === cfg.weeklyDigestUtcDay) {
      await safe("weekly", () => runWeeklyDigest(today));
    }
  }

  async function runEvening(): Promise<void> {
    const bundle = await rest.journalDay(utcToday(now()));
    // Silence is the feature: only nudge when the day is still empty.
    if (bundle.entries.length === 0) {
      await channel.send("🌙 no journal entries today yet — how was it? (just type here)");
    }
  }

  async function runWeeklyDigest(today: string): Promise<void> {
    const thread = await channel.createThread({ name: `week in review — ${today}` });
    const dates: string[] = [];
    for (let i = 1; i <= 7; i++) dates.push(addDaysUtc(today, -i));
    const prompt = [
      "Weekly journal review. Read the last 7 days of journal files via your scrypt MCP tools:",
      ...dates.map((d) => `journal/${d}.md`),
      'Write a compact week-in-review vault note (create_note, doc_type "research" — or the journal',
      "itself is fine; the operator can redirect).",
      "Then reply in ≤15 lines: highlights, recurring themes, loose threads.",
    ].join("\n");
    const res = await paraRaid!.openSession({ adapter_ref: thread.id, bundle_name: cfg.bundle, prompt });
    if (res.status >= 300) throw new Error(`open_session failed (${res.status})`);
  }

  function missed(): RitualSlot[] {
    return kinds
      .map((kind) => ({ kind, at: lastSlot(kind, cfg, now()) }))
      .filter(({ kind, at }) => !running.has(kind) && state.get(kind)! < at.toISOString());
  }

  // Next ritual = whichever of morning/evening is sooner (ties → morning). Both are strictly in
  // the future, so the chain always advances.
  function nextRitual(): { kind: "morning" | "evening"; ms: number } {
    const m = msUntilNextUtc(cfg.morningUtc, now());
    const e = msUntilNextUtc(cfg.eveningUtc, now());
    return e < m ? { kind: "evening", ms: e } : { kind: "morning", ms: m };
  }

  function schedule(): void {
    if (stopped) return;
    const { kind, ms } = nextRitual();
    timer = setTimer(() => {
      timer = null;
      // setTimeout-chain: recompute ms-until-next and reschedule after each ritual completes.
      void (kind === "morning" ? onMorning() : safe("evening", runEvening)).finally(schedule);
    }, ms);
  }

  schedule();

  return {
    stop() {
      stopped = true;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
    missed,
    next: () =>
      kinds.map((kind) => {
        const at = lastSlot(kind, cfg, now());
        at.setUTCDate(at.getUTCDate() + (kind === "weekly" ? 7 : 1));
        return { kind, at };
      }),
    async run(kind) {
      const slot = missed().find((m) => m.kind === kind);
      if (!slot) return;
      // The digest covers the week it was due for; the other two are about the current day.
      if (kind === "weekly") await runNow(kind, () => runWeeklyDigest(utcToday(slot.at)));
      else await runNow(kind, kind === "morning" ? runMorning : runEvening);
    },
    skip(kind) {
      if (missed().some((m) => m.kind === kind)) done(kind);
    },
  };
}
