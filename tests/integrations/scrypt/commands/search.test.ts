import { describe, expect, test, mock } from "bun:test";
import { buildSearchCommand } from "../../../../src/integrations/scrypt/commands/search.ts";
import { ScryptError } from "../../../../src/lib/errors.ts";
import { fakeInteraction } from "../../../helpers.ts";

const ctx = { clientTag: "uxie-iid-1", log: { info() {}, warn() {}, error() {} } as any };
const V2 = 1 << 15; // MessageFlags.IsComponentsV2

const HIT = {
  path: "projects/scrypt/spec/vault-sync.md",
  title: "Vault Sync Design",
  passage: "how the vault syncs between machines",
  project: "scrypt",
  doc_type: "spec",
};

function run(found: unknown) {
  const search = mock(async () => found);
  const i = fakeInteraction({ deferred: true, options: { getString: mock(() => "vault sync") } });
  return { search, i, done: buildSearchCommand({ search } as any).execute(i, ctx) };
}

describe("/search", () => {
  test("command data name is 'search' with default builder shape (decision 7)", () => {
    const cmd = buildSearchCommand({} as any);
    expect(cmd.data.name).toBe("search");
    expect((cmd.data as any).toJSON().default_member_permissions).toBe("0");
    expect(cmd.defer).toBeUndefined(); // router auto-defers
  });

  test("lists hits with the matching passage and a Read button", async () => {
    const { search, i, done } = run({ results: [HIT] });
    await done;
    expect(search).toHaveBeenCalledWith("vault sync", 5, "uxie-iid-1");
    const payload = i.editReply.mock.calls[0][0];
    expect(payload.flags & V2).toBe(V2);
    const json = JSON.stringify(payload.components[0].toJSON());
    expect(json).toContain("1 hit");
    expect(json).toContain("Vault Sync Design");
    expect(json).toContain("how the vault syncs between machines");
    expect(json).toContain("note:read:0:projects/scrypt/spec/vault-sync.md");
  });

  test("weak matches are shown, marked as weak", async () => {
    const { i, done } = run({ results: [HIT], note: "Nothing matches closely." });
    await done;
    const json = JSON.stringify(i.editReply.mock.calls[0][0].components[0].toJSON());
    expect(json).toContain("weak matches only");
    expect(json).toContain("Vault Sync Design");
  });

  test("no results says so in plain text", async () => {
    const { i, done } = run({ results: [], note: "Nothing matches." });
    await done;
    expect(i.editReply.mock.calls[0][0]).toBe("nothing in the vault matches that");
  });

  test("a ScryptError bubbles to the router", async () => {
    const search = mock(async () => {
      throw new ScryptError("scrypt_timeout", "scrypt timed out (5000ms)");
    });
    const cmd = buildSearchCommand({ search } as any);
    await expect(cmd.execute(fakeInteraction({ deferred: true }), ctx)).rejects.toBeInstanceOf(ScryptError);
  });
});
