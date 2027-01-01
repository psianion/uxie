// /brief — what needs attention today: journal presence, tasks due, captures still waiting in the
// inbox, and notes changed in the last day. Plain markdown editReply. Owner gate + defer are
// router-located; ScryptError funnels to the router catch.
import { SlashCommandBuilder } from "discord.js";
import type { LoadedCommand } from "../../../bot/command-loader.ts";
import { withOwnerGate } from "../../../lib/command-builder.ts";
import type { DailyContextResponse, NoteMeta, Task } from "../schemas.ts";
import { INBOX, type ScryptRestClient } from "../rest-client.ts";
import { byDue, dueLabel } from "../tasks/panel.ts";

const MAX_ITEMS = 5;
const REPLY_MAX = 2000;

function section(title: string, items: string[], empty: string): string[] {
  const more = items.length - MAX_ITEMS;
  return [
    "",
    `**${title}** (${items.length})`,
    ...(items.length === 0 ? [`-# ${empty}`] : items.slice(0, MAX_ITEMS).map((t) => `• ${t}`)),
    ...(more > 0 ? [`-# +${more} more`] : []),
  ];
}

// Pure render (unit-testable without a live client).
export function renderBrief(dc: DailyContextResponse, tasks: Task[], inbox: NoteMeta[]): string {
  const { date, journal } = dc.today;
  const due = tasks.filter((t) => t.due_date !== null && t.due_date <= date).sort(byDue);
  // Captures have their own section, and the project indexes are generated.
  const recent = dc.recent_notes.filter(
    (n) => !n.path.startsWith(`${INBOX}/`) && !n.path.endsWith("/_index.md"),
  );
  const note = (n: { title: string; path: string }) => `${n.title.slice(0, 80)} — \`${n.path}\``;

  return [
    `**Daily brief — ${date}**`,
    journal.exists
      ? `📓 journal started today (\`${journal.path}\`)`
      : "📓 no journal entry yet today",
    ...section("Tasks due", due.map((t) => `${t.title.slice(0, 80)} — ${dueLabel(t.due_date, date)}`), "nothing due"),
    ...section("Unsorted captures", inbox.map(note), "inbox is empty"),
    ...section("Recent notes", recent.map(note), "nothing modified in the last 24h"),
  ]
    .join("\n")
    .slice(0, REPLY_MAX);
}

export function buildBriefCommand(rest: ScryptRestClient): LoadedCommand {
  return {
    data: withOwnerGate(
      new SlashCommandBuilder()
        .setName("brief")
        .setDescription("Today in scrypt: journal, tasks due, unsorted captures, recent notes"),
    ),
    async execute(i, ctx) {
      const [dc, tasks, inbox] = await Promise.all([
        rest.dailyContext(ctx.clientTag),
        rest.openTasks(),
        rest.inbox(),
      ]);
      await i.editReply(renderBrief(dc, tasks, inbox));
    },
  };
}
