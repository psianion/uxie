import { describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastSlot, startJournalRituals } from "../../../src/integrations/journal/rituals.ts";
import { fileRitualState, memoryRitualState, type RitualState } from "../../../src/integrations/journal/ritual-state.ts";

const cfg = { morningUtc: "07:00", eveningUtc: "21:00", weeklyDigestUtcDay: 0 };

function start(at: string, state: RitualState, over: { restFails?: boolean; openStatus?: number } = {}) {
  const clock = { now: new Date(at) };
  const sends: string[] = [];
  const rest = {
    journalDay: async () => {
      if (over.restFails) throw new Error("scrypt down");
      return { date: "x", entries: [], tasks_due: [], related: [] };
    },
    journalCalendar: async () => [],
  } as any;
  const openSession = mock(async (_: any) => ({ status: over.openStatus ?? 200, body: {} }));
  let fire = () => {};
  const rituals = startJournalRituals(
    rest,
    { openSession } as any,
    { send: async (c: string) => void sends.push(c), createThread: async () => ({ id: "t1" }) },
    cfg,
    { now: () => clock.now, state, setTimer: (fn) => void (fire = fn), clearTimer: () => {} },
  );
  return { rituals, clock, sends, openSession, fire: () => fire() };
}
const kinds = (r: { rituals: { missed(): { kind: string }[] } }) => r.rituals.missed().map((m) => m.kind);
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

test("lastSlot finds the latest due time at or before now", () => {
  const now = new Date("2026-07-15T12:00:00Z"); // Wednesday
  expect(lastSlot("morning", cfg, now).toISOString()).toBe("2026-07-15T07:00:00.000Z");
  expect(lastSlot("evening", cfg, now).toISOString()).toBe("2026-07-14T21:00:00.000Z");
  expect(lastSlot("weekly", cfg, now).toISOString()).toBe("2026-07-12T07:00:00.000Z");
  const exact = new Date("2026-07-15T07:00:00Z");
  expect(lastSlot("morning", cfg, exact).toISOString()).toBe("2026-07-15T07:00:00.000Z");
});

describe("missed rituals", () => {
  const last = "2026-07-10T22:00:00.000Z"; // Friday night
  const away = () => memoryRitualState({ morning: last, evening: last, weekly: last });

  test("nothing is missed on the very first start", () => {
    expect(kinds(start("2026-07-15T12:00:00Z", memoryRitualState()))).toEqual([]);
  });

  test("days away list each ritual once; skip clears it", () => {
    const r = start("2026-07-15T12:00:00Z", away());
    expect(kinds(r)).toEqual(["morning", "evening", "weekly"]);
    r.rituals.skip("evening");
    expect(kinds(r)).toEqual(["morning", "weekly"]);
    expect(r.sends).toEqual([]); // nothing runs by itself
  });

  test("run posts it once, however often it is pressed", async () => {
    const r = start("2026-07-15T12:00:00Z", away());
    await Promise.all([r.rituals.run("morning"), r.rituals.run("morning")]);
    await r.rituals.run("morning");
    expect(r.sends).toHaveLength(1);
    expect(kinds(r)).not.toContain("morning");
  });

  test("a missed digest covers the week it was due for", async () => {
    const r = start("2026-07-15T12:00:00Z", away());
    await r.rituals.run("weekly");
    const { prompt } = r.openSession.mock.calls[0]![0] as any;
    expect(prompt).toContain("journal/2026-07-11.md");
    expect(prompt).not.toContain("journal/2026-07-12.md");
  });

  test("a run that fails stays missed", async () => {
    const r = start("2026-07-15T12:00:00Z", away(), { restFails: true, openStatus: 503 });
    await expect(r.rituals.run("morning")).rejects.toThrow("scrypt down");
    await expect(r.rituals.run("weekly")).rejects.toThrow("503");
    expect(kinds(r)).toEqual(["morning", "evening", "weekly"]);
  });

  test("a run on time is not missed, a failed one is", async () => {
    for (const restFails of [false, true]) {
      const r = start("2026-07-15T06:00:00Z", memoryRitualState(), { restFails });
      r.clock.now = new Date("2026-07-15T07:00:00Z");
      r.fire();
      await flush();
      expect(kinds(r)).toEqual(restFails ? ["morning"] : []);
    }
  });
});

describe("fileRitualState", () => {
  test("survives a restart, and a broken file reads as empty", () => {
    const dir = mkdtempSync(join(tmpdir(), "uxie-rituals-"));
    try {
      const path = join(dir, "state", "rituals.json");
      fileRitualState(path).set("morning", "2026-07-15T07:00:00.000Z");
      expect(fileRitualState(path).get("morning")).toBe("2026-07-15T07:00:00.000Z");
      writeFileSync(path, "{ nope");
      expect(fileRitualState(path).get("morning")).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
