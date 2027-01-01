// Open-task list as a Components V2 panel, one Done button per task, plus the due-date rules
// shared by /task and /brief. Day keys are UTC, like scrypt's journal days. Pure: no I/O.
import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";
import { ACCENT } from "../../../lib/ui/status-container.ts";
import { addDays } from "../journal/panel.ts";
import type { Task } from "../schemas.ts";

// Discord caps a message at 40 components; each listed task takes three.
const MAX_TASKS = 10;

/** "today", "tomorrow" or a real YYYY-MM-DD date → day key; anything else → null. */
export function parseDue(input: string, today: string): string | null {
  const s = input.trim().toLowerCase();
  if (s === "today") return today;
  if (s === "tomorrow") return addDays(today, 1);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s ? s : null;
}

export function dueLabel(due: string | null, today: string): string {
  if (due === null) return "no due date";
  if (due < today) return `⚠️ overdue since ${due}`;
  return due === today ? "due today" : `due ${due}`;
}

/** Earliest due date first, tasks without one last. */
export function byDue(a: Task, b: Task): number {
  return (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
}

export function taskListContainer(tasks: Task[], today: string): ContainerBuilder {
  const sorted = [...tasks].sort(byDue);
  const text = (content: string) => new TextDisplayBuilder().setContent(content);
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT.ok)
    .addTextDisplayComponents(text(`### Tasks  ·  ${tasks.length} open`))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  for (const t of sorted.slice(0, MAX_TASKS)) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text(`**${t.title.slice(0, 200)}**\n-# ${dueLabel(t.due_date, today)}`))
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`task:done:${t.id}`)
            .setLabel("Done")
            .setStyle(ButtonStyle.Success),
        ),
    );
  }
  if (sorted.length === 0) container.addTextDisplayComponents(text("nothing open 🎉"));
  if (sorted.length > MAX_TASKS) {
    container.addTextDisplayComponents(text(`-# +${sorted.length - MAX_TASKS} more`));
  }
  return container;
}
