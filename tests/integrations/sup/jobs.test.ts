import { describe, expect, mock, test } from "bun:test";
import { buildJobsHandler, jobsContainer, type JobsDeps } from "../../../src/integrations/sup/jobs.ts";
import { fakeButton } from "../../helpers.ts";

const ctx = { log: { info() {}, warn() {}, error() {} } as any };
const session = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  adapter_ref: "1234567890",
  status: "live",
  created_at: 1_000_000,
  last_turn_at: null,
  running_since: null,
  queued_turns: 0,
  ...over,
});

function rig(sessions: unknown[] = [], missed: string[] = []) {
  const closeSession = mock(async (_: unknown) => ({ status: 200, body: {} }));
  const listSessions = mock(async () => ({
    status: 200,
    body: { sessions, next_cursor: null, worker: { label: "Small model", notify: true } },
  }));
  const rituals = {
    stop() {},
    missed: () => missed.map((kind) => ({ kind, at: new Date(0) })),
    next: () => [{ kind: "morning", at: new Date(0) }],
    run: mock(async (k: string) => void missed.splice(missed.indexOf(k), 1)),
    skip: mock((k: string) => void missed.splice(missed.indexOf(k), 1)),
  };
  const deps = { paraRaid: { listSessions, closeSession }, rituals: () => rituals } as unknown as JobsDeps;
  return { deps, closeSession, rituals };
}
const render = async (deps: JobsDeps) => JSON.stringify((await jobsContainer(deps)).toJSON());

// Every component counts towards Discord's limit of 40, nested ones included.
function countComponents(c: any): number {
  return 1 + (c.components ?? []).reduce((n: number, x: any) => n + countComponents(x), 0) + (c.accessory ? 1 : 0);
}

describe("jobs screen", () => {
  test("lists open sessions with a Kill button, and leaves closed ones out", async () => {
    const { deps } = rig([
      session({ running_since: 5_000_000, queued_turns: 2 }),
      session({ id: "s2", status: "closed" }),
    ]);
    const json = await render(deps);
    expect(json).toContain("1 open  ·  Small model");
    expect(json).toContain("<#1234567890>");
    expect(json).toContain("working, started <t:5000:R> · 2 waiting");
    expect(json).toContain("jobs:kill:s1");
    expect(json).not.toContain("s2");
    expect(json).toContain("Next: Morning briefing");
  });

  test("offers Run and Skip for missed rituals", async () => {
    const json = await render(rig([], ["weekly"]).deps);
    expect(json).toContain("Missed: Week in review");
    expect(json).toContain("jobs:run:weekly");
    expect(json).toContain("jobs:skip:weekly");
  });

  test("the fullest screen fits in one message", async () => {
    const many = Array.from({ length: 9 }, (_, n) => session({ id: `00000000-0000-0000-0000-00000000000${n}` }));
    const container = await jobsContainer(rig(many, ["morning", "evening", "weekly"]).deps);
    expect(countComponents(container.toJSON())).toBeLessThanOrEqual(40);
    expect(JSON.stringify(container.toJSON())).toContain("+4 more");
  });

  test("says so when para-raid is off or unreachable", async () => {
    const off = { paraRaid: undefined, rituals: () => null };
    expect(await render(off)).toContain("module is off");
    const down = { listSessions: async () => Promise.reject(new Error("refused")) } as any;
    expect(await render({ paraRaid: down, rituals: () => null })).toContain("unreachable");
  });
});

describe("jobs buttons", () => {
  test("kill closes the session and redraws without it", async () => {
    const { deps, closeSession } = rig([session()]);
    const i = fakeButton({ customId: "jobs:kill:s1" });
    await buildJobsHandler(deps).handle(i, ctx);
    expect(closeSession).toHaveBeenCalledWith({ session_id: "s1" });
    expect(JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON())).toContain("no open sessions");
  });

  test("stop on a notice closes the session and removes the button", async () => {
    const { deps, closeSession } = rig([session()]);
    const i = fakeButton({ customId: "jobs:stop:s1", message: { content: "session live" } });
    await buildJobsHandler(deps).handle(i, ctx);
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(i.editReply).toHaveBeenCalledWith({ content: "session live — killed", components: [] });
  });

  test("a failed kill is reported, not shown as done", async () => {
    const { deps, closeSession } = rig([session()]);
    closeSession.mockImplementation(async () => ({ status: 500, body: {} }));
    const i = fakeButton({ customId: "jobs:kill:s1" });
    await expect(buildJobsHandler(deps).handle(i, ctx)).rejects.toThrow("500");
    expect(i.editReply).not.toHaveBeenCalled();
  });

  test("run and skip act on the ritual and redraw", async () => {
    const { deps, rituals } = rig([], ["morning", "evening"]);
    const handler = buildJobsHandler(deps);
    await handler.handle(fakeButton({ customId: "jobs:run:morning" }), ctx);
    const i = fakeButton({ customId: "jobs:skip:evening" });
    await handler.handle(i, ctx);
    expect(rituals.run).toHaveBeenCalledWith("morning");
    expect(rituals.skip).toHaveBeenCalledWith("evening");
    expect(JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON())).not.toContain("Missed");
  });
});
