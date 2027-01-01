// /search <query> — keyword + meaning search over the vault (MCP `search`), each hit showing the
// passage that matched and a Read button. Scrypt itself says when nothing matches closely; those
// hits are still listed, marked as weak, because the right note is often among them.
import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { LoadedCommand } from "../../../bot/command-loader.ts";
import { withOwnerGate } from "../../../lib/command-builder.ts";
import { excerpt, noteListContainer, type NoteList } from "../notes/panel.ts";
import type { ScryptRestClient } from "../rest-client.ts";
import type { SearchResult } from "../schemas.ts";

const LIMIT = 5;

export function buildSearchModel(query: string, found: SearchResult): NoteList {
  const n = found.results.length;
  const weak = found.note !== undefined;
  return {
    title: "Uxie · Search",
    badge: weak ? "weak matches only" : `${n} hit${n === 1 ? "" : "s"}`,
    health: weak ? "degraded" : "ok",
    items: found.results.map((h) => ({
      path: h.path,
      title: h.title.slice(0, 100),
      meta: `${h.project ?? "—"}/${h.doc_type ?? "—"}`,
      text: excerpt(h.passage, query),
    })),
    footer: `query: ${query.slice(0, 80)}`,
  };
}

export function buildSearchCommand(rest: ScryptRestClient): LoadedCommand {
  return {
    data: withOwnerGate(
      new SlashCommandBuilder()
        .setName("search")
        .setDescription("Search the scrypt vault by keyword and meaning")
        .addStringOption((o) =>
          o.setName("query").setDescription("What to look for").setRequired(true),
        ),
    ),
    async execute(i, ctx) {
      const query = i.options.getString("query", true);
      const found = await rest.search(query, LIMIT, ctx.clientTag);
      if (found.results.length === 0) {
        await i.editReply("nothing in the vault matches that");
        return;
      }
      await i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [noteListContainer(buildSearchModel(query, found))],
      });
    },
  };
}
