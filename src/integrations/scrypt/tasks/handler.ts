// task:done:<id> — finish the task and redraw the list in place. Owner and guild gating happened
// in the router, which is also the catch site (decision 10).
import { MessageFlags } from "discord.js";
import type { ComponentHandler } from "../../../bot/interaction-router.ts";
import { utcToday, type ScryptRestClient } from "../rest-client.ts";
import { taskListContainer } from "./panel.ts";

export function buildTaskComponentHandler(rest: ScryptRestClient): ComponentHandler {
  return {
    namespace: "task",
    async handle(i) {
      await i.deferUpdate();
      await rest.closeTask(Number(i.customId.split(":")[2]));
      await i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [taskListContainer(await rest.openTasks(), utcToday())],
      });
    },
  };
}
