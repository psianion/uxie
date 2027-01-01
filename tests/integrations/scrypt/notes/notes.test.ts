import { describe, expect, test, mock } from "bun:test";
import { buildNoteComponentHandler } from "../../../../src/integrations/scrypt/notes/handler.ts";
import {
  excerpt,
  noteButtonId,
  noteListContainer,
  notePageContainer,
  PAGE_CHARS,
} from "../../../../src/integrations/scrypt/notes/panel.ts";
import { fakeButton } from "../../../helpers.ts";

const log = { info() {}, warn() {}, error() {} } as any;
const PATH = "projects/scrypt/spec/vault-sync.md";
const page = (over: Record<string, unknown> = {}) => ({
  path: PATH,
  frontmatter: { title: "Vault Sync" },
  body: "first page",
  lines: [0, 9] as [number, number],
  total_lines: 30,
  next_start_line: 10,
  ...over,
});
const shown = (i: any) => JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON());

describe("note buttons", () => {
  test("read fetches from the line in the id and offers the next page", async () => {
    const getNote = mock(async () => page());
    const i = fakeButton({ customId: `note:read:5:${PATH}` });
    await buildNoteComponentHandler({ getNote } as any).handle(i, { log });
    expect(i.deferReply).toHaveBeenCalled();
    expect(getNote).toHaveBeenCalledWith(PATH, 5, PAGE_CHARS, "uxie-bid-1");
    expect(shown(i)).toContain("Vault Sync");
    expect(shown(i)).toContain(`note:read:10:${PATH}`);
    expect(shown(i)).toContain(`note:similar:0:${PATH}`);
  });

  test("similar lists other notes and leaves out generated indexes", async () => {
    const findSimilar = mock(async () => ({
      results: [
        { path: "projects/scrypt/_index.md", score: 0.9, snippet: "index" },
        { path: "projects/uxie/spec/contract.md", score: 0.62, snippet: "the contract" },
      ],
    }));
    const i = fakeButton({ customId: `note:similar:0:${PATH}` });
    await buildNoteComponentHandler({ findSimilar } as any).handle(i, { log });
    expect(shown(i)).toContain("62% alike");
    expect(shown(i)).toContain("note:read:0:projects/uxie/spec/contract.md");
    expect(shown(i)).not.toContain("_index.md");
  });
});

describe("note panels", () => {
  test("the last page has no 'Read on' button", () => {
    const json = JSON.stringify(notePageContainer(page({ next_start_line: undefined })).toJSON());
    expect(json).not.toContain("Read on");
  });

  test("a page cut inside a code block is closed", () => {
    const json = JSON.stringify(notePageContainer(page({ body: "```ts\nconst a = 1;" })).toJSON());
    expect(json.match(/```/g)).toHaveLength(2);
  });

  test("a path too long for a button id is listed without one", () => {
    const long = `projects/${"x".repeat(100)}.md`;
    expect(noteButtonId("read", long)).toBeNull();
    const list = { title: "t", badge: "1", health: "ok" as const, footer: "f" };
    const json = JSON.stringify(
      noteListContainer({ ...list, items: [{ path: long, title: "T", meta: "m", text: "x" }] }).toJSON(),
    );
    expect(json).toContain(long);
    expect(json).not.toContain("custom_id");
  });

  test("excerpt starts near the query word and drops headings", () => {
    const passage = `## Heading\n${"filler ".repeat(80)}the needle is here ${"tail ".repeat(80)}`;
    const e = excerpt(passage, "needle");
    expect(e).toContain("needle");
    expect(e.length).toBeLessThanOrEqual(242);
    expect(excerpt("## Heading\nbody")).toBe("Heading body");
  });
});
