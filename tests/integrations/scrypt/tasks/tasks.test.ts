import { describe, expect, test, mock } from "bun:test";
import { buildTaskCommand } from "../../../../src/integrations/scrypt/commands/task.ts";
import { buildTaskComponentHandler } from "../../../../src/integrations/scrypt/tasks/handler.ts";
import { dueLabel, parseDue, taskListContainer } from "../../../../src/integrations/scrypt/tasks/panel.ts";
import { utcToday } from "../../../../src/integrations/scrypt/rest-client.ts";
import { fakeButton, fakeInteraction } from "../../../helpers.ts";

const log = { info() {}, warn() {}, error() {} } as any;
const ctx = { clientTag: "uxie-iid-1", log };
const TODAY = "2027-01-01";
const task = (id: number, title: string, due_date: string | null) => ({ id, title, status: "open", due_date });

function taskInteraction(sub: string, opts: Record<string, string | null> = {}) {
  return fakeInteraction({
    deferred: true,
    options: { getSubcommand: () => sub, getString: mock((name: string) => opts[name] ?? null) },
  });
}

describe("due dates", () => {
  test("parseDue takes today, tomorrow and real dates only", () => {
    expect(parseDue("Today", TODAY)).toBe(TODAY);
    expect(parseDue("tomorrow", "2026-12-31")).toBe(TODAY);
    expect(parseDue("2027-02-28", TODAY)).toBe("2027-02-28");
    expect(parseDue("2027-02-30", TODAY)).toBeNull();
    expect(parseDue("friday", TODAY)).toBeNull();
  });

  test("dueLabel marks overdue and today", () => {
    expect(dueLabel("2026-12-30", TODAY)).toContain("overdue");
    expect(dueLabel(TODAY, TODAY)).toBe("due today");
    expect(dueLabel(null, TODAY)).toBe("no due date");
  });
});

describe("task list panel", () => {
  test("earliest due first, undated last, one Done button each", () => {
    const json = JSON.stringify(
      taskListContainer([task(1, "undated", null), task(2, "later", "2027-01-05"), task(3, "late", "2026-12-30")], TODAY).toJSON(),
    );
    expect(json.indexOf("late**")).toBeLessThan(json.indexOf("later**"));
    expect(json.indexOf("later**")).toBeLessThan(json.indexOf("undated**"));
    expect(json.match(/task:done:/g)).toHaveLength(3);
  });

  test("caps the list and counts the rest", () => {
    const many = Array.from({ length: 14 }, (_, k) => task(k, `t${k}`, null));
    const json = JSON.stringify(taskListContainer(many, TODAY).toJSON());
    expect(json.match(/task:done:/g)).toHaveLength(10);
    expect(json).toContain("+4 more");
  });
});

describe("/task", () => {
  test("add creates the task and confirms", async () => {
    const createTask = mock(async (title: string, due: string | null) => task(1, title, due));
    const i = taskInteraction("add", { title: "call mum", due: "today" });
    await buildTaskCommand({ createTask } as any).execute(i, ctx);
    expect(createTask).toHaveBeenCalledWith("call mum", utcToday(), "uxie-iid-1");
    expect(i.editReply.mock.calls[0][0]).toBe("task added — **call mum** · due today");
  });

  test("add with a bad date creates nothing", async () => {
    const createTask = mock(async () => task(1, "x", null));
    const i = taskInteraction("add", { title: "x", due: "friday" });
    await expect(buildTaskCommand({ createTask } as any).execute(i, ctx)).rejects.toThrow("friday");
    expect(createTask).not.toHaveBeenCalled();
  });

  test("Done closes the task and redraws the list", async () => {
    const closeTask = mock(async () => {});
    const openTasks = mock(async () => [task(8, "still open", null)]);
    const i = fakeButton({ customId: "task:done:7" });
    await buildTaskComponentHandler({ closeTask, openTasks } as any).handle(i, { log });
    expect(closeTask).toHaveBeenCalledWith(7);
    const json = JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON());
    expect(json).toContain("still open");
  });
});
