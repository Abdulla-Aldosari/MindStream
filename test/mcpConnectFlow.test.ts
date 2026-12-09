/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { ClientId } from "../src/mcp/clientList";
import { ConnectIo, SERVER_NAME, runConnect } from "../src/mcp/mcpConnectFlow";

interface Fake {
  io: ConnectIo;
  /** What each openPanel call was given, in order. */
  opened: (ClientId | undefined)[];
}

function fake(): Fake {
  const out: Fake = { io: undefined as unknown as ConnectIo, opened: [] };
  out.io = { openPanel: (client) => void out.opened.push(client) };
  return out;
}

describe("the connection command", () => {
  it("uses the entry name mindstream", () => {
    assert.strictEqual(SERVER_NAME, "mindstream");
  });

  it("opens the list when no client is given", () => {
    const f = fake();
    runConnect(f.io);
    assert.deepStrictEqual(f.opened, [undefined]);
  });

  it("opens the page of a client given by id, for every client", () => {
    for (const id of ["copilot", "claude-code", "cursor", "cline", "codex", "vibe", "kilo", "zoo", "antigravity", "other"] as ClientId[]) {
      const f = fake();
      runConnect(f.io, id);
      assert.deepStrictEqual(f.opened, [id], id);
    }
  });

  it("opens the list for an id it does not know, and for a value that is not an id", () => {
    for (const bad of ["zed", "gemini", "generic", "", "__proto__", "../etc", 5, null, {}, ["cursor"]]) {
      const f = fake();
      runConnect(f.io, bad);
      assert.deepStrictEqual(f.opened, [undefined], String(bad));
    }
  });

  it("opens the panel at once, before it returns: it never waits for a token or for the port", () => {
    // runConnect is synchronous: the panel is open when the call returns, whatever the server is doing.
    const f = fake();
    const result: unknown = runConnect(f.io, "cursor");
    assert.strictEqual(result, undefined);
    assert.deepStrictEqual(f.opened, ["cursor"]);
  });
});
