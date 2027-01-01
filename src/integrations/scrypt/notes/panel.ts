// Components V2 panels for vault notes: a list of notes (search hits, similar notes) where each
// has a Read button, and one readable page of a note. Pure: no I/O, no live client.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";
import { ACCENT, type Health } from "../../../lib/ui/status-container.ts";
import type { NotePage } from "../schemas.ts";

// Discord allows 4000 characters of text per message; the rest is the header and footer.
export const PAGE_CHARS = 3000;
const CUSTOM_ID_MAX = 100;
const EXCERPT_MAX = 240;

export interface NoteItem {
  path: string;
  title: string;
  meta: string;
  text: string;
}

export interface NoteList {
  title: string;
  badge: string;
  health: Health;
  items: NoteItem[];
  footer: string;
}

// Button id for reading a note from a line, or listing notes similar to it. Null when the path
// is too long to fit in an id; the note is then shown without that button.
export function noteButtonId(action: "read" | "similar", path: string, line = 0): string | null {
  const id = `note:${action}:${line}:${path}`;
  return id.length <= CUSTOM_ID_MAX ? id : null;
}

// One line of a passage, starting near the first query word it contains.
export function excerpt(passage: string, query = ""): string {
  const text = passage
    .replace(/```/g, "")
    .replace(/(^|\n)\s*#{1,6}\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= EXCERPT_MAX) return text;
  const lower = text.toLowerCase();
  const hits = (query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .map((w) => lower.indexOf(w))
    .filter((at) => at >= 0);
  const first = hits.length > 0 ? Math.min(...hits) : 0;
  const start = Math.max(0, Math.min(first - 60, text.length - EXCERPT_MAX));
  const end = start + EXCERPT_MAX;
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);

export function noteListContainer(list: NoteList): ContainerBuilder {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT[list.health])
    .addTextDisplayComponents(text(`### ${list.title}  ·  ${list.badge}`))
    .addSeparatorComponents(divider());
  for (const item of list.items) {
    const body = text(`**${item.title}**\n-# ${item.meta} · \`${item.path}\`\n${item.text}`);
    const id = noteButtonId("read", item.path);
    if (!id) {
      container.addTextDisplayComponents(body);
      continue;
    }
    const read = new ButtonBuilder().setCustomId(id).setLabel("Read").setStyle(ButtonStyle.Secondary);
    container.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(body).setButtonAccessory(read),
    );
  }
  return container.addSeparatorComponents(divider()).addTextDisplayComponents(text(`-# ${list.footer}`));
}

export function notePageContainer(page: NotePage): ContainerBuilder {
  let body = page.body.trim() || "(empty)";
  // A page can end inside a code block; close it so the footer is not swallowed.
  if ((body.match(/```/g)?.length ?? 0) % 2 === 1) body += "\n```";

  const [first, last] = page.lines;
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT.ok)
    .addTextDisplayComponents(text(`### ${(page.frontmatter.title ?? page.path).slice(0, 200)}`))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(body))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(`-# lines ${first + 1}–${last + 1} of ${page.total_lines} · ${page.path}`),
    );

  const buttons: ButtonBuilder[] = [];
  const add = (id: string | null, label: string) => {
    if (id) buttons.push(new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary));
  };
  if (page.next_start_line !== undefined) {
    add(noteButtonId("read", page.path, page.next_start_line), "Read on");
  }
  add(noteButtonId("similar", page.path), "Similar notes");
  if (buttons.length > 0) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));
  }
  return container;
}
