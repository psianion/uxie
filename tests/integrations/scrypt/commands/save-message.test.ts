import { describe, expect, test, mock } from "bun:test";
import { buildSaveMessageCommand } from "../../../../src/integrations/scrypt/commands/save-message.ts";
import { fakeMessageCommandInteraction } from "../../../helpers.ts";

const ctx = { clientTag: "uxie-mid-1", log: { info() {}, warn() {}, error() {} } as any };

async function save(message: Record<string, unknown>) {
  const createNote = mock(async (_: any) => ({ path: "projects/_inbox/other/x.md" }));
  const i = fakeMessageCommandInteraction({
    deferred: true,
    targetMessage: {
      content: "",
      attachments: new Map(),
      embeds: [],
      author: { username: "sam" },
      createdAt: new Date("2027-01-01T10:00:00Z"),
      url: "https://discord.com/channels/1/2/3",
      ...message,
    },
  });
  await buildSaveMessageCommand({ createNote } as any).execute(i, ctx);
  return { i, note: createNote.mock.calls[0]![0] };
}

describe("Save to Scrypt", () => {
  test("saves the text with its source and confirms the path", async () => {
    const { i, note } = await save({ content: "good read\nhttps://example.com/a", embeds: [{ url: "https://example.com/a" }] });
    expect(note.title).toBe("good read");
    expect(note.clientTag).toBe("uxie-mid-1");
    expect(note.content).toContain("From sam on Discord, 2027-01-01T10:00:00.000Z: https://discord.com/channels/1/2/3");
    expect(note.content.match(/example\.com\/a/g)).toHaveLength(1); // not repeated as an extra link
    expect(i.editReply.mock.calls[0][0]).toBe("saved → `projects/_inbox/other/x.md`");
  });

  test("an attachment-only message is titled after the file", async () => {
    const file = { url: "https://cdn.example.com/plan.pdf", name: "plan.pdf", contentType: "application/pdf" };
    const { note } = await save({ attachments: new Map([["1", file]]) });
    expect(note.title).toBe("plan.pdf");
    expect(note.content).toContain("[plan.pdf](https://cdn.example.com/plan.pdf)");
  });

  test("an empty message is refused", async () => {
    await expect(save({})).rejects.toThrow("no text, links or attachments");
  });
});
