/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { CLIENTS } from "../src/mcp/clientList";
import { MASKED_TOKEN, copyIdsOf } from "../src/mcp/clientGuides";
import {
  Current,
  HostMessage,
  NO_PANEL_BUDGET,
  PanelInput,
  clientMessage,
  copyFor,
  listMessage,
  panelChanges,
  panelState,
  parseClientId,
  parsePageMessage,
  revealFor,
  statusStrip,
} from "../src/mcp/connectPanelLogic";

const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";
const URL_TEXT = "http://127.0.0.1:18741/mcp";
const NOW: Current = { url: URL_TEXT, token: TOKEN, serverName: "mindstream" };
const NO_TOKEN: Current = { ...NOW, token: "" };

describe("connect panel: the client id from outside", () => {
  it("accepts every client of the list", () => {
    for (const c of CLIENTS) {
      assert.strictEqual(parseClientId(c.id), c.id);
    }
  });

  it("refuses an unknown id and anything that is not text", () => {
    for (const bad of ["zed", "gemini", "generic", "", "constructor", "__proto__", "../x", 5, null, undefined, {}, ["cursor"]]) {
      assert.strictEqual(parseClientId(bad), undefined, String(bad));
    }
  });
});

describe("connect panel: the message whitelist", () => {
  it("accepts the messages the page may send, and keeps only their fields", () => {
    assert.deepStrictEqual(parsePageMessage({ type: "ready", extra: 1 }), { type: "ready" });
    assert.deepStrictEqual(parsePageMessage({ type: "back" }), { type: "back" });
    assert.deepStrictEqual(parsePageMessage({ type: "copyRules" }), { type: "copyRules" });
    assert.deepStrictEqual(parsePageMessage({ type: "regenerate" }), { type: "regenerate" });
    assert.deepStrictEqual(parsePageMessage({ type: "open", client: "cursor" }), { type: "open", client: "cursor" });
    assert.deepStrictEqual(parsePageMessage({ type: "copy", client: "cursor", id: "entry", text: "x" }), { type: "copy", client: "cursor", id: "entry" });
    assert.deepStrictEqual(parsePageMessage({ type: "reveal", client: "other" }), { type: "reveal", client: "other" });
  });

  it("refuses an unknown type, a missing or wrong client, and a value that is not an object", () => {
    for (const bad of [
      undefined,
      null,
      "ready",
      5,
      [],
      {},
      { type: "paste" },
      { type: "open" },
      { type: "open", client: "zed" },
      { type: "copy", client: "cursor" },
      { type: "copy", client: "cursor", id: 5 },
      { type: "copy", client: "nope", id: "entry" },
      { type: "reveal", client: 7 },
    ]) {
      assert.strictEqual(parsePageMessage(bad), undefined, JSON.stringify(bad));
    }
  });
});

describe("connect panel: the status strip", () => {
  it("is running, with the address only, when the token exists and the port is held or followed", () => {
    for (const role of ["router", "follower"] as const) {
      assert.deepStrictEqual(statusStrip(role, TOKEN, URL_TEXT, 18741), { state: "running", message: `Running on ${URL_TEXT}` });
    }
  });

  it("is starting when there is no token yet and the port is held or followed", () => {
    for (const role of ["router", "follower"] as const) {
      assert.strictEqual(statusStrip(role, "", URL_TEXT, 18741).state, "starting", role);
    }
  });

  it("is checking, with the port, before the first attempt on the port has ended", () => {
    for (const token of ["", TOKEN]) {
      assert.deepStrictEqual(statusStrip(undefined, token, URL_TEXT, 18741), { state: "checking", message: "Checking port 18741..." });
    }
  });

  it("is checking, never blocked, while a blocked role is not certain yet", () => {
    for (const token of ["", TOKEN]) {
      const strip = statusStrip("blocked", token, URL_TEXT, 18741, true, false);
      assert.strictEqual(strip.state, "checking");
      assert.ok(!strip.message.includes("another program"));
    }
  });

  it("is disabled before checking: a server that is off is not checked", () => {
    assert.strictEqual(statusStrip(undefined, "", URL_TEXT, 18741, false).state, "disabled");
    assert.strictEqual(statusStrip("blocked", "", URL_TEXT, 18741, false, false).state, "disabled");
  });

  it("is blocked with the port and the setting to change, even when a token exists", () => {
    for (const token of ["", TOKEN]) {
      const strip = statusStrip("blocked", token, URL_TEXT, 18741);
      assert.strictEqual(strip.state, "blocked");
      assert.ok(strip.message.includes("Port 18741 is used by another program"));
      assert.ok(strip.message.includes("mindstream.mcp.port"));
    }
  });

  it("never carries the token", () => {
    for (const role of ["router", "follower", "blocked", undefined] as const) {
      assert.ok(!statusStrip(role, TOKEN, URL_TEXT, 18741).message.includes(TOKEN));
      assert.ok(!statusStrip(role, TOKEN, URL_TEXT, 18741, false).message.includes(TOKEN));
    }
  });

  it("is disabled, with the setting to turn on, whatever the role and the token are", () => {
    for (const role of ["router", "follower", "blocked", undefined] as const) {
      for (const token of ["", TOKEN]) {
        assert.deepStrictEqual(statusStrip(role, token, URL_TEXT, 18741, false), {
          state: "disabled",
          message: "The MCP server is turned off (mindstream.mcp.enabled).",
        });
      }
    }
  });

  it("is the same as before while the setting is on, and when it is not given", () => {
    for (const role of ["router", "follower", "blocked", undefined] as const) {
      assert.deepStrictEqual(statusStrip(role, TOKEN, URL_TEXT, 18741, true), statusStrip(role, TOKEN, URL_TEXT, 18741));
    }
  });
});

describe("connect panel: a refresh sends only what changed", () => {
  const input = (extra: Partial<PanelInput> = {}): PanelInput => ({
    ...NOW,
    role: "router",
    port: 18741,
    enabled: true,
    blockedConfirmed: false,
    budget: NO_PANEL_BUDGET,
    ...extra,
  });

  it("sends both the status and the page to a page that was sent nothing", () => {
    assert.deepStrictEqual(panelChanges(undefined, panelState(input())), { status: true, content: true });
  });

  it("sends nothing when nothing the page shows changed, however often it is asked", () => {
    const state = panelState(input());
    for (let i = 0; i < 5; i++) {
      assert.deepStrictEqual(panelChanges(state, panelState(input())), { status: false, content: false });
    }
  });

  it("sends only the status when the token appears: the page is not drawn again, so a selection stays", () => {
    const before = panelState(input({ token: "" }));
    const after = panelState(input());
    assert.deepStrictEqual(panelChanges(before, after), { status: true, content: false });
  });

  it("sends only the status when the role changes or a blocked role becomes certain", () => {
    const checking = panelState(input({ role: "blocked", token: "" }));
    const blocked = panelState(input({ role: "blocked", token: "", blockedConfirmed: true }));
    assert.strictEqual(checking.strip.state, "checking");
    assert.strictEqual(blocked.strip.state, "blocked");
    assert.deepStrictEqual(panelChanges(checking, blocked), { status: true, content: false });
    assert.deepStrictEqual(panelChanges(panelState(input({ role: undefined })), panelState(input())), { status: true, content: false });
  });

  it("draws the page again when its address changes (the port setting changed)", () => {
    const before = panelState(input());
    const after = panelState(input({ url: "http://127.0.0.1:18800/mcp", port: 18800 }));
    assert.deepStrictEqual(panelChanges(before, after), { status: true, content: true });
  });

  it("sends the status, not the page, when a token is regenerated: the page never holds the token", () => {
    const before = panelState(input());
    const after = panelState(input({ token: "A-new-token_0123456789-abcdefghijklmnopqrstuvw" }));
    assert.deepStrictEqual(panelChanges(before, after), { status: false, content: false });
  });

  it("is ready only with a token, and never carries the token", () => {
    assert.strictEqual(panelState(input()).ready, true);
    assert.strictEqual(panelState(input({ token: "" })).ready, false);
    assert.ok(!JSON.stringify(panelState(input())).includes(TOKEN));
  });
});

describe("connect panel: the open setting message", () => {
  it("is accepted from the page, and nothing else about it is trusted", () => {
    assert.deepStrictEqual(parsePageMessage({ type: "openSettings" }), { type: "openSettings" });
    assert.deepStrictEqual(parsePageMessage({ type: "openSettings", setting: "workbench.colorTheme" }), { type: "openSettings" });
  });
});

describe("connect panel: what the page is sent", () => {
  it("lists every client with its label and description, in the order of the list", () => {
    const message = listMessage();
    assert.strictEqual(message.type, "list");
    assert.deepStrictEqual(
      (message as { clients: { id: string }[] }).clients.map((c) => c.id),
      CLIENTS.map((c) => c.id)
    );
  });

  it("sends a client page that never holds the real token", () => {
    for (const c of CLIENTS) {
      assert.ok(!JSON.stringify(clientMessage(c.id, NOW)).includes(TOKEN), c.id);
    }
  });

  it("still draws a page with no token, with the mask and never a token", () => {
    const text = JSON.stringify(clientMessage("other", NO_TOKEN));
    assert.ok(text.includes(MASKED_TOKEN));
    assert.ok(!text.includes("Bearer undefined"));
  });
});

describe("connect panel: each client's own address", () => {
  /** Every MindStream address in a text. */
  const addressesIn = (text: string) => text.match(/http:\/\/127\.0\.0\.1:18741\/mcp(\/[a-z-]+)?/g) ?? [];

  it("builds each client's page and copies with /mcp/<client-id>, and Any other agent's with the plain /mcp", () => {
    for (const c of CLIENTS) {
      const own = c.id === "other" ? URL_TEXT : `${URL_TEXT}/${c.id}`;
      const message = clientMessage(c.id, NOW);
      const copies = copyIdsOf((message as Extract<HostMessage, { type: "client" }>).guide).map((id) => copyFor(c.id, id, NOW) ?? "");
      const found = [JSON.stringify(message), ...copies].flatMap(addressesIn);
      assert.ok(found.length > 0, c.id);
      assert.deepStrictEqual([...new Set(found)], [own], c.id);
    }
  });
});

describe("connect panel: copy and show answer from the values of that moment", () => {
  it("copies the current token, so a regenerated token is never copied stale", () => {
    assert.ok(copyFor("other", "header", NOW)!.includes(TOKEN));
    const regenerated = { ...NOW, token: "A-new-token_0123456789-abcdefghijklmnopqrstuvw" };
    assert.ok(copyFor("other", "header", regenerated)!.includes(regenerated.token));
    assert.ok(!copyFor("other", "header", regenerated)!.includes(TOKEN));
  });

  it("copies nothing without a token, and nothing for an id the page does not list", () => {
    assert.strictEqual(copyFor("other", "header", NO_TOKEN), undefined);
    assert.strictEqual(copyFor("other", "file", NOW), undefined);
    assert.strictEqual(copyFor("other", 5, NOW), undefined);
  });

  it("shows the header with the current token, and nothing without one", () => {
    assert.strictEqual(revealFor("other", NOW), `Authorization: Bearer ${TOKEN}`);
    assert.strictEqual(revealFor("other", NO_TOKEN), undefined);
  });
});
