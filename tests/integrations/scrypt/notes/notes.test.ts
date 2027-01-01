import { describe, expect, test, mock } from "bun:test";
import { buildNoteComponentHandler } from "../../../../src/integrations/scrypt/notes/handler.ts";
import {
  excerpt,
  noteButtonId,
  noteListContainer,
  notePageContainer,
  paginate,
  parseNoteButtonId,
} from "../../../../src/integrations/scrypt/notes/panel.ts";
import { fakeButton } from "../../../helpers.ts";

const log = { info() {}, warn() {}, error() {} } as any;
const PATH = "projects/scrypt/spec/vault-sync.md";
const note = (body: string) => ({ path: PATH, frontmatter: { title: "Vault Sync" }, body, truncated: false });
const LONG = Array.from({ length: 200 }, (_, k) => `line ${k} ${"x".repeat(30)}`).join("\n");
const shown = (i: any) => JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON());

describe("note buttons", () => {
  test("read shows the page in the id and offers the next one", async () => {
    const getNote = mock(async () => note(LONG));
    const i = fakeButton({ customId: noteButtonId("read", PATH, 1)! });
    await buildNoteComponentHandler({ getNote } as any).handle(i, { log });
    expect(i.deferReply).toHaveBeenCalled();
    expect(getNote).toHaveBeenCalledWith(PATH, "uxie-bid-1");
    expect(shown(i)).toContain("Vault Sync");
    expect(shown(i)).toContain("page 2 of 3");
    expect(shown(i)).toContain(noteButtonId("read", PATH, 2)!);
    expect(shown(i)).toContain(noteButtonId("similar", PATH)!);
  });

  test("similar lists other notes and leaves out generated indexes", async () => {
    const findSimilar = mock(async () => ({
      results: [
        { path: "projects/scrypt/_index.md", score: 0.9, snippet: "index" },
        { path: "projects/uxie/spec/contract.md", score: 0.62, snippet: "the contract" },
      ],
    }));
    const i = fakeButton({ customId: noteButtonId("similar", PATH)! });
    await buildNoteComponentHandler({ findSimilar } as any).handle(i, { log });
    expect(shown(i)).toContain("62% alike");
    expect(shown(i)).toContain("note:read:0:uxie/spec/contract");
    expect(shown(i)).not.toContain("_index.md");
  });
});

describe("note panels", () => {
  test("the last page has no 'Read on' button, and a page past the end shows the last", () => {
    for (const at of [2, 9]) {
      const json = JSON.stringify(notePageContainer(note(LONG), at).toJSON());
      expect(json).toContain("page 3 of 3");
      expect(json).not.toContain("Read on");
    }
  });

  test("pages keep every line once and in order", () => {
    expect(paginate(LONG).join("\n")).toBe(LONG);
  });

  test("a very long line is broken up, not cut off", () => {
    const words = Array.from({ length: 1500 }, (_, k) => `w${k}`);
    const pages = paginate(words.join(" "));
    expect(pages.every((p) => p.length <= 3100)).toBe(true);
    expect(pages.join("\n").split(/\s+/).filter(Boolean)).toEqual(words);
  });

  test("a code block across pages is closed and opened again", () => {
    const pages = paginate(`\`\`\`ts\n${LONG}\n\`\`\`\nafter`);
    for (const p of pages) expect(p.match(/```/g)!.length % 2).toBe(0);
    expect(pages[1]!.startsWith("```ts\n")).toBe(true);
    expect(pages.at(-1)!.endsWith("```\nafter")).toBe(true);
  });

  test("button ids round-trip, and the longest vault path fits", () => {
    const longest = `projects/${"a".repeat(24)}/architecture/${"b".repeat(40)}.md`;
    for (const path of [PATH, longest, "journal/2027-01-01.md"]) {
      expect(parseNoteButtonId(noteButtonId("similar", path, 7)!)).toEqual({ action: "similar", page: 7, path });
    }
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
