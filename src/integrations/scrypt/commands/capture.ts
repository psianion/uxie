// /capture <text> — file the text into the vault's unintegrated inbox (projects/_inbox) via
// the MCP create_note write path. Owner gate + defer are router-located (decisions 9/10); the
// body stays try/catch-free — a thrown ScryptError funnels to the router's `scrypt error`
// branch. Retry-safe: ctx.clientTag is deterministic per interaction (decision 3), and
// create_note dedups by client_tag server-side, so a Discord retry replays the cached write.
import { SlashCommandBuilder } from "discord.js";
import type { LoadedCommand } from "../../../bot/command-loader.ts";
import { withOwnerGate } from "../../../lib/command-builder.ts";
import type { ScryptRestClient } from "../rest-client.ts";

const TITLE_MAX = 80;

// Title = first line with words in it (not a rule or a code fence), whitespace-collapsed, capped.
// The full text is the body.
export function titleFrom(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const line = lines.find((l) => /[\p{L}\p{N}]/u.test(l) && !l.startsWith("```")) ?? lines[0] ?? "capture";
  // Counted in whole characters: scrypt cannot index a title that ends in half an emoji.
  const chars = [...line.replace(/\s+/g, " ")];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("")}…` : chars.join("");
}

export function buildCaptureCommand(rest: ScryptRestClient): LoadedCommand {
  return {
    data: withOwnerGate(
      new SlashCommandBuilder()
        .setName("capture")
        .setDescription("File a quick note into scrypt's inbox (projects/_inbox)")
        .addStringOption((o) =>
          o.setName("text").setDescription("What to capture").setRequired(true),
        ),
    ),
    async execute(i, ctx) {
      const text = i.options.getString("text", true);
      const { path } = await rest.createNote({
        title: titleFrom(text),
        content: text,
        clientTag: ctx.clientTag,
      });
      await i.editReply(`captured → \`${path}\``);
    },
  };
}
