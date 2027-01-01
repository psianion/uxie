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
import type { NoteBody } from "../schemas.ts";

// Discord allows 4000 characters of text per message; the rest is the header and footer.
const PAGE_CHARS = 3000;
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

// Button id for reading a page of a note, or listing notes similar to it. Ids are short, so the
// parts every vault note shares (projects/….md) are left out; any other path is kept whole behind
// a "/". Null when the path still does not fit; the note is then shown without that button.
export function noteButtonId(action: "read" | "similar", path: string, page = 0): string | null {
  const short = /^projects\/(.+)\.md$/.exec(path)?.[1] ?? `/${path}`;
  const id = `note:${action}:${page}:${short}`;
  return id.length <= CUSTOM_ID_MAX ? id : null;
}

export function parseNoteButtonId(id: string): { action: string; page: number; path: string } {
  const [, action = "", page = "0", ...rest] = id.split(":");
  const short = rest.join(":");
  const path = short.startsWith("/") ? short.slice(1) : `projects/${short}.md`;
  return { action, page: Number(page), path };
}

// Splits a note into pages of whole lines. A line too long for that is broken up, and a code block
// that crosses a page is closed and opened again, so no text is lost and each page reads alone.
export function paginate(body: string): string[] {
  const lines = body
    .replace(/^\s*\n|\s+$/g, "")
    .split("\n")
    .flatMap((l) => (l.length <= PAGE_CHARS / 2 ? [l] : l.match(/.{1,1500}(?:\s|$)|.{1,1500}/gsu)!));
  const pages: string[] = [];
  let page: string[] = [];
  let size = 0;
  let fence = ""; // the opening line of the code block we are inside, if any
  for (const line of lines) {
    if (page.length > 0 && size + line.length > PAGE_CHARS) {
      pages.push(page.join("\n") + (fence ? "\n```" : ""));
      page = fence ? [fence] : [];
      size = fence.length;
    }
    page.push(line);
    size += line.length + 1;
    if (/^\s*```[^`]*$/.test(line)) fence = fence ? "" : line.trim();
  }
  pages.push(page.join("\n") + (fence ? "\n```" : ""));
  return pages;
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

export function notePageContainer(note: NoteBody, wanted: number): ContainerBuilder {
  const pages = paginate(note.body);
  // The note may have become shorter since the button was made.
  const at = Math.min(wanted, pages.length - 1);
  const cutOff = note.truncated ? " · only the first 200,000 characters" : "";
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT.ok)
    .addTextDisplayComponents(text(`### ${(note.frontmatter.title ?? note.path).slice(0, 200)}`))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(pages[at] || "(empty)"))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(`-# page ${at + 1} of ${pages.length}${cutOff} · ${note.path}`));

  const buttons: ButtonBuilder[] = [];
  const add = (id: string | null, label: string) => {
    if (id) buttons.push(new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary));
  };
  if (at + 1 < pages.length) add(noteButtonId("read", note.path, at + 1), "Read on");
  add(noteButtonId("similar", note.path), "Similar notes");
  if (buttons.length > 0) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));
  }
  return container;
}
