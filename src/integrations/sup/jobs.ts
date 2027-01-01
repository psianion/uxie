// The jobs screen: para-raid sessions that are open now, journal rituals that came due while uxie
// was off, and when each ritual runs next. Shown by /sup jobs and posted at boot when something was
// missed. Every jobs:* button redraws it in place, except jobs:stop, which sits on a session's
// "running on …" notice. Owner and guild gating happened in the router, which is also the catch
// site (decision 10).
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { ComponentHandler } from "../../bot/interaction-router.ts";
import { ACCENT } from "../../lib/ui/status-container.ts";
import type { RitualKind } from "../journal/ritual-state.ts";
import type { JournalRituals } from "../journal/rituals.ts";
import type { ParaRaidClient, Session } from "../para-raid/client.ts";

export interface JobsDeps {
  paraRaid: ParaRaidClient | undefined;
  rituals: () => JournalRituals | null; // null until the gateway is ready, or when rituals are off
}

// Discord caps a message at 40 components; a session takes three and a missed ritual four.
const MAX_SESSIONS = 5;
const OPEN = new Set<Session["status"]>(["live", "launching", "recovering"]);
const RITUAL_NAMES: Record<RitualKind, string> = {
  morning: "Morning briefing",
  evening: "Evening nudge",
  weekly: "Week in review",
};

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);
const button = (id: string, label: string, style: ButtonStyle) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const ago = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

export function killNoticeRow(sessionId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    button(`jobs:stop:${sessionId}`, "Kill", ButtonStyle.Danger),
  );
}

function sessionLine(s: Session): string {
  const where = /^\d+$/.test(s.adapter_ref) ? `<#${s.adapter_ref}>` : s.adapter_ref;
  const state =
    s.status !== "live"
      ? s.status
      : s.running_since
        ? `⏳ working, started ${ago(s.running_since)}`
        : `idle since ${ago(s.last_turn_at ?? s.created_at)}`;
  return `**${where}**\n-# ${state}${s.queued_turns ? ` · ${s.queued_turns} waiting` : ""}`;
}

/** `closing` is a session just told to stop: the daemon still lists it until its worker exits. */
export async function jobsContainer(deps: JobsDeps, closing?: string): Promise<ContainerBuilder> {
  const res = await deps.paraRaid?.listSessions().catch(() => null);
  const ok = res?.status === 200;
  const sessions = ok ? res.body.sessions.filter((s) => OPEN.has(s.status) && s.id !== closing) : [];
  const rituals = deps.rituals();
  const missed = rituals?.missed() ?? [];

  const label = ok && res.body.worker?.label ? `  ·  ${res.body.worker.label}` : "";
  const container = new ContainerBuilder()
    .setAccentColor(missed.length > 0 || (deps.paraRaid && !ok) ? ACCENT.degraded : ACCENT.ok)
    .addTextDisplayComponents(text(`### Jobs  ·  ${sessions.length} open${label}`));

  for (const s of sessions.slice(0, MAX_SESSIONS)) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text(sessionLine(s)))
        .setButtonAccessory(button(`jobs:kill:${s.id}`, "Kill", ButtonStyle.Danger)),
    );
  }
  if (!deps.paraRaid) container.addTextDisplayComponents(text("para-raid module is off"));
  else if (!ok) container.addTextDisplayComponents(text("🛑 para-raid is unreachable"));
  else if (sessions.length === 0) container.addTextDisplayComponents(text("no open sessions"));
  else if (sessions.length > MAX_SESSIONS) {
    container.addTextDisplayComponents(text(`-# +${sessions.length - MAX_SESSIONS} more`));
  }

  if (missed.length > 0) {
    container.addSeparatorComponents(divider());
    for (const m of missed) {
      container
        .addTextDisplayComponents(text(`⏰ **Missed: ${RITUAL_NAMES[m.kind]}**\n-# was due ${ago(m.at.getTime())}`))
        .addActionRowComponents(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            button(`jobs:run:${m.kind}`, "Run now", ButtonStyle.Success),
            button(`jobs:skip:${m.kind}`, "Skip", ButtonStyle.Secondary),
          ),
        );
    }
  }

  const next = rituals?.next().map((n) => `${RITUAL_NAMES[n.kind]} ${ago(n.at.getTime())}`) ?? [];
  return container
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(`-# ${next.length > 0 ? `Next: ${next.join(" · ")}` : "nothing scheduled"}`))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(button("jobs:refresh", "Refresh", ButtonStyle.Secondary)),
    );
}

export function buildJobsHandler(deps: JobsDeps): ComponentHandler {
  return {
    namespace: "jobs",
    async handle(i) {
      const [, action, arg = ""] = i.customId.split(":");
      await i.deferUpdate();

      if (action === "kill" || action === "stop") {
        const res = await deps.paraRaid!.closeSession({ session_id: arg });
        // 404 = already closed, which is what was asked for.
        if (res.status !== 200 && res.status !== 404) throw new Error(`close_session failed (${res.status})`);
        if (action === "stop") {
          await i.editReply({ content: `${i.message.content} — killed`, components: [] });
          return;
        }
      }
      if (action === "run") await deps.rituals()?.run(arg as RitualKind);
      if (action === "skip") deps.rituals()?.skip(arg as RitualKind);

      await i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [await jobsContainer(deps, action === "kill" ? arg : undefined)],
      });
    },
  };
}
