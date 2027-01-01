import { describe, expect, test } from "bun:test";
import { buildCommandRegistry, buildMessageCommandRegistry } from "../../src/bot/command-registry.ts";
import { buildScryptModule } from "../../src/integrations/scrypt/index.ts";
import { buildParaRaidModule } from "../../src/integrations/para-raid/index.ts";
import type { Env } from "../../src/lib/env.ts";

// Minimal hand-built Env. buildScryptModule constructs a ScryptRestClient + a ping component
// handler from the URL — provide a valid-URL string so nothing throws at construction.
const env = {
  DISCORD_BOT_TOKEN: "tok",
  DISCORD_APP_ID: "app",
  DISCORD_DEV_GUILD_ID: "guild-1",
  DISCORD_OWNER_ID: "123",
  SCRYPT_SERVER_URL: "http://localhost:3777",
  SCRYPT_AUTH: "auth",
} as Env;

describe("buildCommandRegistry", () => {
  test("merges scrypt + server commands into one Collection", () => {
    const reg = buildCommandRegistry(env);
    expect(reg.has("ping")).toBe(true);
    expect(reg.has("create-category")).toBe(true);
    expect(reg.has("create-channel")).toBe(true);
    expect(reg.has("create-role")).toBe(true);
  });

  test("contains exactly the expected command names (no duplicates / no extras)", () => {
    const reg = buildCommandRegistry(env);
    const names = [...reg.keys()].sort();
    expect(names).toEqual([
      "archive-thread",
      "brief",
      "capture",
      "create-category",
      "create-channel",
      "create-role",
      "delete-channel",
      "delete-role",
      "edit-channel",
      "edit-role",
      "journal",
      "list-structure",
      "ping",
      "purge",
      "search",
      "sup",
      "task",
    ]);
  });

  test("does not throw on the real module set (no cross-module name collision)", () => {
    expect(() => buildCommandRegistry(env)).not.toThrow();
  });

  // Regression: the boot path passes its already-built scrypt module so the /ping command and
  // its component handlers share ONE ScryptRestClient. If the registry rebuilt scrypt instead,
  // the command's rest client would differ from the components', fragmenting connectivity state.
  test("uses the passed-in scrypt module's command instance (shared, not rebuilt)", () => {
    const scrypt = buildScryptModule(env);
    const reg = buildCommandRegistry(env, scrypt);
    expect(reg.get("ping")).toBe(scrypt.commands.get("ping")!);
  });
});

describe("buildMessageCommandRegistry", () => {
  const paraRaidEnv = {
    ...env,
    PARARAID_SOCKET: "/tmp/pr.sock",
    PARARAID_ADAPTER_TOKEN: "tok",
    PARARAID_SIGNING_SECRET: "sec",
  } as Env;
  const triageCfg = { triageChannelId: "111111111111111111", triageBundle: "scrypt" };

  const scrypt = buildScryptModule(env);

  test("only Save to Scrypt when para-raid is off (triage rides the para-raid module)", () => {
    const reg = buildMessageCommandRegistry(env, scrypt, undefined, triageCfg);
    expect([...reg.keys()]).toEqual(["Save to Scrypt"]);
  });

  test("only Save to Scrypt when no triage channel is configured", () => {
    const paraRaid = buildParaRaidModule(paraRaidEnv);
    const reg = buildMessageCommandRegistry(paraRaidEnv, scrypt, paraRaid, { triageChannelId: "", triageBundle: "" });
    expect([...reg.keys()]).toEqual(["Save to Scrypt"]);
  });

  test("adds Triage when para-raid + triage channel are set", () => {
    const paraRaid = buildParaRaidModule(paraRaidEnv);
    const reg = buildMessageCommandRegistry(paraRaidEnv, scrypt, paraRaid, triageCfg);
    expect([...reg.keys()]).toEqual(["Save to Scrypt", "Triage"]);
  });
});
