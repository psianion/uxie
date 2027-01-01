// /task — scrypt tasks:
//   add title:<required> [due]  — create a task (due: today, tomorrow or YYYY-MM-DD).
//   list                        — open tasks, earliest due first, each with a Done button.
// Owner gate + defer are router-located; errors funnel to the router catch.
import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { LoadedCommand } from "../../../bot/command-loader.ts";
import { withOwnerGate } from "../../../lib/command-builder.ts";
import { ConfigError } from "../../../lib/errors.ts";
import { utcToday, type ScryptRestClient } from "../rest-client.ts";
import { dueLabel, parseDue, taskListContainer } from "../tasks/panel.ts";

export function buildTaskCommand(rest: ScryptRestClient): LoadedCommand {
  return {
    data: withOwnerGate(
      new SlashCommandBuilder()
        .setName("task")
        .setDescription("Tasks in scrypt")
        .addSubcommand((sc) =>
          sc
            .setName("add")
            .setDescription("Add a task")
            .addStringOption((o) =>
              o.setName("title").setDescription("What needs doing").setRequired(true).setMaxLength(200),
            )
            .addStringOption((o) => o.setName("due").setDescription("today, tomorrow or YYYY-MM-DD")),
        )
        .addSubcommand((sc) => sc.setName("list").setDescription("Open tasks, with a Done button on each")),
    ),
    async execute(i, ctx) {
      const today = utcToday();
      if (i.options.getSubcommand() === "add") {
        const input = i.options.getString("due");
        const due = input === null ? null : parseDue(input, today);
        if (input !== null && due === null) {
          throw new ConfigError("task_bad_due", `not today, tomorrow or a YYYY-MM-DD date: ${input}`);
        }
        const task = await rest.createTask(i.options.getString("title", true), due, ctx.clientTag);
        await i.editReply(`task added — **${task.title}** · ${dueLabel(task.due_date, today)}`);
        return;
      }
      await i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [taskListContainer(await rest.openTasks(), today)],
      });
    },
  };
}
