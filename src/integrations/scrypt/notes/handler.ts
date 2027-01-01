// note:* buttons: read a page of a note, or list the notes most similar to it. Each answers with
// a new private message, so the search results (or the previous page) stay on screen. Owner and
// guild gating happened in the router, which is also the catch site (decision 10).
import { MessageFlags } from "discord.js";
import type { ComponentHandler } from "../../../bot/interaction-router.ts";
import { makeClientTag } from "../../../lib/client-tag.ts";
import type { ScryptRestClient } from "../rest-client.ts";
import { excerpt, noteListContainer, notePageContainer, parseNoteButtonId } from "./panel.ts";

const SIMILAR_LIMIT = 5;

// projects/<project>/<doc_type>/<slug>.md → "<slug>"
const slugOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/, "");

export function buildNoteComponentHandler(rest: ScryptRestClient): ComponentHandler {
  return {
    namespace: "note",
    async handle(i) {
      const { action, page, path } = parseNoteButtonId(i.customId);
      await i.deferReply({ flags: MessageFlags.Ephemeral });

      if (action === "read") {
        const note = await rest.getNote(path, makeClientTag(i));
        await i.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: [notePageContainer(note, page)],
        });
        return;
      }

      // Ask for a few extra: generated project indexes are similar to everything in the project.
      const found = await rest.findSimilar(path, SIMILAR_LIMIT + 5, makeClientTag(i));
      const similar = found.results
        .filter((r) => !r.path.endsWith("/_index.md"))
        .slice(0, SIMILAR_LIMIT);
      await i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          noteListContainer({
            title: "Similar notes",
            badge: `${similar.length}`,
            health: "ok",
            items: similar.map((r) => ({
              path: r.path,
              title: slugOf(r.path),
              meta: `${Math.round(r.score * 100)}% alike`,
              text: excerpt(r.snippet),
            })),
            footer: `to ${path}`,
          }),
        ],
      });
    },
  };
}
