import { describe, expect, test, mock } from "bun:test";
import { buildBriefCommand, renderBrief } from "../../../../src/integrations/scrypt/commands/brief.ts";
import { ScryptError } from "../../../../src/lib/errors.ts";
import { fakeInteraction } from "../../../helpers.ts";

const ctx = { clientTag: "uxie-iid-1", log: { info() {}, warn() {}, error() {} } as any };

const TASKS = [
  { id: 1, title: "due now", status: "open", due_date: "2026-07-16" },
  { id: 2, title: "was due", status: "in_progress", due_date: "2026-07-10" },
  { id: 3, title: "not yet", status: "open", due_date: "2026-07-20" },
  { id: 4, title: "someday", status: "open", due_date: null },
];
const INBOX = [{ path: "projects/_inbox/other/2026-07-16-0930-x.md", title: "buy milk" }];

const DC = {
  generated_at: "2026-07-16T09:30:00.000Z",
  today: {
    date: "2026-07-16",
    journal: { path: "journal/2026-07-16.md", content: "# hi", exists: true },
  },
  recent_notes: [
    {
      path: "projects/scrypt/plan/x.md",
      title: "Plan X",
      modified: "2026-07-16T08:00:00.000Z",
      tags: [],
      snippet: "s",
    },
  ],
  open_threads: [],
  active_memories: [],
  tag_cloud: [],
};

describe("/brief", () => {
  test("command data name is 'brief' with default builder shape (decision 7)", () => {
    const cmd = buildBriefCommand({} as any);
    expect(cmd.data.name).toBe("brief");
    expect((cmd.data as any).toJSON().default_member_permissions).toBe("0");
    expect(cmd.defer).toBeUndefined(); // router auto-defers
  });

  test("renders journal, tasks due, unsorted captures and recent notes", async () => {
    const dailyContext = mock(async () => DC);
    const cmd = buildBriefCommand({ dailyContext, openTasks: async () => TASKS, inbox: async () => INBOX } as any);
    const i = fakeInteraction({ deferred: true });
    await cmd.execute(i, ctx);
    expect(dailyContext).toHaveBeenCalledWith("uxie-iid-1");
    const msg = i.editReply.mock.calls[0][0] as string;
    expect(msg).toContain("Daily brief — 2026-07-16");
    expect(msg).toContain("journal started today");
    expect(msg).toContain("**Tasks due** (2)");
    expect(msg.indexOf("was due")).toBeLessThan(msg.indexOf("due now"));
    expect(msg).not.toContain("not yet");
    expect(msg).not.toContain("someday");
    expect(msg).toContain("buy milk — `projects/_inbox/other/2026-07-16-0930-x.md`");
    expect(msg).toContain("Plan X — `projects/scrypt/plan/x.md`");
  });

  test("recent notes leave out captures and generated indexes", () => {
    const n = DC.recent_notes[0]!;
    const recent = [n, { ...n, path: "projects/scrypt/_index.md" }, { ...n, path: INBOX[0]!.path }];
    expect(renderBrief({ ...DC, recent_notes: recent }, [], [])).toContain("**Recent notes** (1)");
  });

  test("empty day renders gracefully (nothing anywhere)", () => {
    const msg = renderBrief({
      ...DC,
      today: { date: "2026-07-16", journal: { path: "journal/2026-07-16.md", content: "", exists: false } },
      recent_notes: [],
    }, [], []);
    expect(msg).toContain("no journal entry yet today");
    expect(msg).toContain("nothing modified in the last 24h");
    expect(msg).toContain("nothing due");
    expect(msg).toContain("inbox is empty");
  });

  test("stays under Discord's 2000-char reply cap", () => {
    const many = Array.from({ length: 40 }, (_, k) => ({
      path: `projects/p/other/${"n".repeat(80)}-${k}.md`,
      title: "t".repeat(100),
      modified: "2026-07-16T08:00:00.000Z",
      tags: [],
      snippet: "s",
    }));
    const msg = renderBrief({ ...DC, recent_notes: many }, TASKS, many);
    expect(msg.length).toBeLessThanOrEqual(2000);
  });

  test("a ScryptError bubbles to the router (scrypt down)", async () => {
    const dailyContext = mock(async () => {
      throw new ScryptError("scrypt_unreachable", "scrypt unreachable");
    });
    const cmd = buildBriefCommand({ dailyContext, openTasks: async () => [], inbox: async () => [] } as any);
    await expect(cmd.execute(fakeInteraction({ deferred: true }), ctx)).rejects.toBeInstanceOf(
      ScryptError,
    );
  });
});
