// "Save to Scrypt" message context-menu command: right-click any message → Apps → Save to Scrypt
// files it into the vault inbox through the same write path as /capture, with its links and a
// link back to the message. Attachments are saved as links only, and Discord's attachment links
// expire, so the message link is the lasting way back to a file.
// Owner gate + defer are router-located; the body stays try/catch-free.
import {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ContextMenuCommandBuilder,
  InteractionContextType,
} from "discord.js";
import type { MessageCommand } from "../../../bot/command-loader.ts";
import { ConfigError } from "../../../lib/errors.ts";
import { extractItems } from "../../triage/extract.ts";
import type { ScryptRestClient } from "../rest-client.ts";
import { titleFrom } from "./capture.ts";

export function buildSaveMessageCommand(rest: ScryptRestClient): MessageCommand {
  return {
    // Same default shape as withOwnerGate (decision 7), which only takes slash-command builders.
    data: new ContextMenuCommandBuilder()
      .setName("Save to Scrypt")
      .setType(ApplicationCommandType.Message)
      .setContexts(InteractionContextType.Guild)
      .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
      .setDefaultMemberPermissions(0n),
    async execute(i, ctx) {
      const msg = i.targetMessage;
      // Links already in the text need no second mention.
      const extras = extractItems({
        content: "",
        attachments: msg.attachments.values(),
        embeds: msg.embeds,
      }).filter((item) => !msg.content.includes(item.url));
      if (!msg.content.trim() && extras.length === 0) {
        throw new ConfigError("save_nothing", "that message has no text, links or attachments");
      }

      const { path } = await rest.createNote({
        title: titleFrom(msg.content.trim() || extras[0]!.label),
        content: [
          msg.content,
          extras.map((item) => `- [${item.label}](${item.url})`).join("\n"),
          `From ${msg.author.username} on Discord, ${msg.createdAt.toISOString()}: ${msg.url}`,
        ]
          .filter((part) => part.trim())
          .join("\n\n"),
        clientTag: ctx.clientTag,
      });
      await i.editReply(`saved → \`${path}\``);
    },
  };
}
