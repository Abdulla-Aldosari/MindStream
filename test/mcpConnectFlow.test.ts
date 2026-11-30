/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { ClientId } from "../src/mcp/clientList";
import { ConnectIo, SERVER_NAME, runConnect } from "../src/mcp/mcpConnectFlow";

const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";

interface Fake {
  io: ConnectIo;
  /** What each openPanel call was given, in order. */
  opened: (ClientId | undefined)[];
  waits: number;
}

/** A fake window: `token` is what it holds now, `laterToken` what a wait finds. */
function fake(options: { token?: string; laterToken?: string }): Fake {
  const state = { token: options.token ?? TOKEN };
  const out: Fake = { io: undefined as unknown as ConnectIo, opened: [], waits: 0 };
  out.io = {
    token: () => state.token,
    waitForToken: async () => {
      out.waits += 1;
      state.token = options.laterToken ?? "";
      return state.token;
    },
    openPanel: (client) => void out.opened.push(client),
  };
  return out;
}

describe("the connection command", () => {
  it("uses the entry name mindstream", () => {
    assert.strictEqual(SERVER_NAME, "mindstream");
  });

  it("opens the list when no client is given", async () => {
    const f = fake({});
    await runConnect(f.io);
    assert.deepStrictEqual(f.opened, [undefined]);
  });

  it("opens the page of a client given by id, for every client", async () => {
    for (const id of ["copilot", "claude-code", "cursor", "cline", "codex", "vibe", "kilo", "zoo", "antigravity", "other"] as ClientId[]) {
      const f = fake({});
      await runConnect(f.io, id);
      assert.deepStrictEqual(f.opened, [id], id);
    }
  });

  it("opens the list for an id it does not know, and for a value that is not an id", async () => {
    for (const bad of ["zed", "gemini", "generic", "", "__proto__", "../etc", 5, null, {}, ["cursor"]]) {
      const f = fake({});
      await runConnect(f.io, bad);
      assert.deepStrictEqual(f.opened, [undefined], String(bad));
    }
  });

  it("does not wait when the token exists", async () => {
    const f = fake({});
    await runConnect(f.io);
    assert.strictEqual(f.waits, 0);
  });

  it("waits for the token once, and opens the panel with it when it appears", async () => {
    const f = fake({ token: "", laterToken: TOKEN });
    await runConnect(f.io, "cursor");
    assert.strictEqual(f.waits, 1);
    assert.deepStrictEqual(f.opened, ["cursor"]);
  });

  it("opens the panel even when the token never appears (the server is starting, or the port is blocked)", async () => {
    const f = fake({ token: "", laterToken: "" });
    await runConnect(f.io);
    assert.deepStrictEqual(f.opened, [undefined]);
  });
});
