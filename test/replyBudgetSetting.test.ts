/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { CLIENTS } from "../src/mcp/clientList";
import { NO_PANEL_BUDGET, PanelBudget, PanelInput, budgetView, clientMessage, listMessage, panelChanges, panelState, parsePageMessage } from "../src/mcp/connectPanelLogic";
import { budgetConfirmation, budgetValueProblem, nextBudgetStep, withBudget } from "../src/mcp/mcpControllerLogic";
import { contextOfRequest } from "../src/mcp/mcpServerCore";
import {
  MAX_REPLY_BYTES,
  MIN_REPLY_BYTES,
  PROFILE_REPLY_BYTES,
  REPLY_BUDGET_SETTING,
  contextOf,
  contextOfPath,
  newBudgetProblems,
  parseBudgetSetting,
  profileOfClient,
  sameOverrides,
} from "../src/mcp/replyBudget";
import { TestEndpoint, dataOf } from "./mcpEndpoint";
import { TEST_TOKEN } from "./mcpWindow";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { budgetInputProblem } = require("../media/mcpConnect.js") as { budgetInputProblem: (text: string, min: number, max: number) => string };

const NOW = { url: "http://127.0.0.1:18741/mcp", token: "Zk3-test_token-not-a-real-secret-0123456789", serverName: "mindstream" };

function panelBudget(raw: unknown, userKeys: string[] = []): PanelBudget {
  return { setting: parseBudgetSetting(raw), userKeys };
}

describe("reply budget setting: the check (file 02 B5)", () => {
  it("takes a whole number from 6000 to 100000 for each client id, other being the plain address", () => {
    const setting = parseBudgetSetting({ zoo: 7000, other: MAX_REPLY_BYTES, cline: MIN_REPLY_BYTES });
    assert.deepStrictEqual(setting.overrides, { zoo: 7000, safe: MAX_REPLY_BYTES, cline: MIN_REPLY_BYTES });
    assert.deepStrictEqual(setting.problems, []);
    for (const client of CLIENTS) {
      assert.deepStrictEqual(parseBudgetSetting({ [client.id]: 9000 }).overrides, { [profileOfClient(client.id)]: 9000 }, client.id);
    }
  });

  it("ignores a missing setting and an empty object without a problem", () => {
    for (const raw of [undefined, null, {}]) {
      assert.deepStrictEqual(parseBudgetSetting(raw), { overrides: {}, problems: [] });
    }
  });

  it("ignores each bad value with one problem that names the key and what applies, never the value", () => {
    const secret = "do-not-echo-this-value";
    const setting = parseBudgetSetting({ zoo: 5999, cursor: 100_001, codex: 12_000.5, kilo: secret, vibe: null, copilot: "20000", "claude-code": 30_000 });
    assert.deepStrictEqual(setting.overrides, { "claude-code": 30_000 });
    assert.deepStrictEqual(
      setting.problems.map((p) => p.key),
      ["zoo", "cursor", "codex", "kilo", "vibe", "copilot"]
    );
    for (const problem of setting.problems) {
      assert.ok(problem.message.startsWith(`${REPLY_BUDGET_SETTING}: the value of "${problem.key}" is ignored`), problem.message);
      assert.ok(problem.message.includes("whole number from 6000 to 100000"), problem.message);
      assert.ok(!problem.message.includes(secret), problem.message);
    }
    assert.ok(setting.problems[0].message.endsWith("Zoo Code uses its own budget of 64000 bytes."), setting.problems[0].message);
  });

  it("ignores an unknown key, cut, and a setting that is not an object", () => {
    const long = `x${"y".repeat(500)}`;
    const setting = parseBudgetSetting({ Zoo: 7000, [long]: 7000, safe: 7000 });
    assert.deepStrictEqual(setting.overrides, {});
    assert.strictEqual(setting.problems.length, 3);
    assert.ok(setting.problems[0].message.includes('the key "Zoo" is ignored: it is not a client id'));
    assert.ok(setting.problems[1].message.length < 400, String(setting.problems[1].message.length));
    assert.ok(setting.problems[2].message.includes('"safe"'), "the profile name safe is not a key: other is");
    for (const raw of [7000, "zoo", [7000], true]) {
      const whole = parseBudgetSetting(raw);
      assert.deepStrictEqual(whole.overrides, {});
      assert.strictEqual(whole.problems.length, 1);
      assert.strictEqual(whole.problems[0].key, undefined);
      assert.ok(whole.problems[0].message.startsWith(`${REPLY_BUDGET_SETTING} is ignored`));
    }
  });

  it("gives the user's value to the profile's requests and the profile's own value to every other one", () => {
    const overrides = parseBudgetSetting({ zoo: 7000, other: 9000 }).overrides;
    assert.deepStrictEqual(contextOfPath("/mcp/zoo", overrides), { profile: "zoo", replyBytes: 7000 });
    assert.deepStrictEqual(contextOfPath("/mcp", overrides), { profile: "safe", replyBytes: 9000 });
    assert.deepStrictEqual(contextOfPath("/mcp/cursor", overrides), contextOf("cursor"));
    assert.strictEqual(contextOfPath("/mcp/other", overrides), undefined);
    assert.deepStrictEqual(contextOfRequest(new Request("http://127.0.0.1:1/mcp/zoo", { method: "POST" }), overrides), { profile: "zoo", replyBytes: 7000 });
  });

  it("compares two settings by the budget of every profile", () => {
    assert.ok(sameOverrides({}, {}));
    assert.ok(sameOverrides({ zoo: 7000 }, { zoo: 7000 }));
    assert.ok(!sameOverrides({ zoo: 7000 }, {}));
    assert.ok(!sameOverrides({ zoo: 7000 }, { zoo: 7001 }));
  });

  it("tells a problem once: again only when its key's value changed", () => {
    const first = parseBudgetSetting({ zoo: 1, cursor: "x" }).problems;
    assert.strictEqual(newBudgetProblems([], first).length, 2);
    assert.strictEqual(newBudgetProblems(first, parseBudgetSetting({ zoo: 1, cursor: "x" }).problems).length, 0);
    assert.deepStrictEqual(
      newBudgetProblems(first, parseBudgetSetting({ zoo: 2, cursor: "x" }).problems).map((p) => p.key),
      ["zoo"]
    );
  });
});

describe("reply budget setting: a change (file 02 B5, file 05 N8)", () => {
  it("on activation: every problem told once, nothing dropped", () => {
    const step = nextBudgetStep(undefined, { zoo: 7000, cursor: 1 });
    assert.strictEqual(step.notices.length, 1);
    assert.strictEqual(step.dropPages, false);
    assert.deepStrictEqual(step.setting.overrides, { zoo: 7000 });
  });

  it("drops the page objects only when a profile's budget changed, and tells only the new problems", () => {
    const start = nextBudgetStep(undefined, { zoo: 7000, cursor: 1 }).setting;
    const same = nextBudgetStep(start, { zoo: 7000, cursor: 1 });
    assert.deepStrictEqual([same.notices, same.dropPages], [[], false]);
    const badAgain = nextBudgetStep(start, { zoo: 7000, cursor: 2 });
    assert.deepStrictEqual([badAgain.notices.length, badAgain.dropPages], [1, false]);
    const changed = nextBudgetStep(start, { zoo: 8000, cursor: 1 });
    assert.deepStrictEqual([changed.notices, changed.dropPages], [[], true]);
    const removed = nextBudgetStep(start, undefined);
    assert.deepStrictEqual([removed.notices, removed.dropPages], [[], true]);
    const invalidNow = nextBudgetStep(start, { zoo: "7000", cursor: 1 });
    assert.deepStrictEqual([invalidNow.notices.length, invalidNow.dropPages], [1, true]);
  });

  it("checks a value typed in the panel with the setting's range", () => {
    for (const ok of [MIN_REPLY_BYTES, 40_000, MAX_REPLY_BYTES]) {
      assert.strictEqual(budgetValueProblem(ok), undefined, String(ok));
    }
    for (const bad of [MIN_REPLY_BYTES - 1, MAX_REPLY_BYTES + 1, 7000.5, "7000", NaN, Infinity, null, undefined]) {
      assert.strictEqual(budgetValueProblem(bad), "Enter a whole number from 6000 to 100000.", String(bad));
    }
  });

  it("asks before a value above the client's own, naming both numbers and the risk", () => {
    assert.strictEqual(
      budgetConfirmation("Cline", 20_000, 6_000),
      "Set the reply budget of Cline to 20000 bytes? That is above the 6000 bytes it was measured to take whole: its replies may be cut or saved to a file."
    );
  });

  it("writes one key and leaves every other key of the edited scope alone", () => {
    assert.deepStrictEqual(withBudget({ zoo: 7000, cursor: 9000 }, "zoo", 8000), { zoo: 8000, cursor: 9000 });
    assert.deepStrictEqual(withBudget({ zoo: 7000, cursor: "bad" }, "zoo", undefined), { cursor: "bad" });
    assert.strictEqual(withBudget({ zoo: 7000 }, "zoo", undefined), undefined);
    assert.deepStrictEqual(withBudget(undefined, "other", 6000), { other: 6000 });
    assert.deepStrictEqual(withBudget("not an object", "cline", 6000), { cline: 6000 });
    const before = { zoo: 7000 };
    withBudget(before, "zoo", undefined);
    assert.deepStrictEqual(before, { zoo: 7000 }, "the read value is not changed in place");
  });
});

describe("reply budget setting: the Connect panel page", () => {
  it("shows a client's own budget, or the user's value with the default and, above it, the warning", () => {
    const own = budgetView("cursor", NO_PANEL_BUDGET);
    assert.deepStrictEqual([own.bytes, own.own, own.min, own.max, own.set], [28_000, 28_000, MIN_REPLY_BYTES, MAX_REPLY_BYTES, false]);
    assert.strictEqual(own.text, "One reply of a MindStream tool may take up to 28000 bytes for this client: its own budget.");
    const lower = budgetView("cursor", panelBudget({ cursor: 10_000 }, ["cursor"]));
    assert.deepStrictEqual([lower.bytes, lower.set], [10_000, true]);
    assert.ok(lower.text.includes(`your value in ${REPLY_BUDGET_SETTING} (its own budget is 28000).`));
    assert.ok(!lower.text.includes("cut"));
    const higher = budgetView("cursor", panelBudget({ cursor: 30_000 }, ["cursor"]));
    assert.ok(higher.text.endsWith("This is above what the client was measured to take whole: its replies may be cut or saved to a file."));
    const other = budgetView("other", panelBudget({ other: 7000 }));
    assert.deepStrictEqual([other.bytes, other.own, other.set], [7000, PROFILE_REPLY_BYTES.safe, false]);
  });

  it("offers a reset for a key the edited scope holds, even an ignored one", () => {
    const view = budgetView("zoo", panelBudget({ zoo: "bad" }, ["zoo"]));
    assert.deepStrictEqual([view.bytes, view.set], [64_000, true]);
  });

  it("shows every ignored value on the list and on each client's page", () => {
    const budget = panelBudget({ zoo: 1, nobody: 7000 });
    const list = listMessage(budget);
    const page = clientMessage("cline", NOW, budget);
    assert.ok(list.type === "list" && list.notices.length === 2);
    assert.ok(page.type === "client" && page.notices.length === 2);
    const empty = listMessage();
    assert.ok(empty.type === "list" && empty.notices.length === 0);
  });

  it("draws the page again when a budget or an ignored value changes, not otherwise", () => {
    const input = (budget: PanelBudget): PanelInput => ({ ...NOW, role: "router", port: 18741, enabled: true, blockedConfirmed: false, budget });
    const before = panelState(input(panelBudget({ zoo: 7000 }, ["zoo"])));
    assert.deepStrictEqual(panelChanges(before, panelState(input(panelBudget({ zoo: 7000 }, ["zoo"])))), { status: false, content: false });
    assert.deepStrictEqual(panelChanges(before, panelState(input(panelBudget({ zoo: 8000 }, ["zoo"])))), { status: false, content: true });
    assert.deepStrictEqual(panelChanges(before, panelState(input(panelBudget({ zoo: 7000, cursor: 1 }, ["zoo"])))), { status: false, content: true });
    assert.deepStrictEqual(panelChanges(before, panelState(input(panelBudget({ zoo: 7000 }, [])))), { status: false, content: true });
  });

  it("accepts a budget message only for a known client and a whole number in the range", () => {
    assert.deepStrictEqual(parsePageMessage({ type: "setBudget", client: "zoo", value: 7000 }), { type: "setBudget", client: "zoo", value: 7000 });
    assert.deepStrictEqual(parsePageMessage({ type: "resetBudget", client: "other" }), { type: "resetBudget", client: "other" });
    for (const bad of [
      { type: "setBudget", client: "zoo", value: "7000" },
      { type: "setBudget", client: "zoo", value: 5999 },
      { type: "setBudget", client: "zoo", value: 7000.5 },
      { type: "setBudget", client: "safe", value: 7000 },
      { type: "setBudget", client: "zoo" },
      { type: "resetBudget", client: "nobody" },
    ]) {
      assert.strictEqual(parsePageMessage(bad), undefined, JSON.stringify(bad));
    }
  });

  it("the page checks a typed value the way the host does", () => {
    assert.strictEqual(budgetInputProblem("7000", MIN_REPLY_BYTES, MAX_REPLY_BYTES), "");
    assert.strictEqual(budgetInputProblem(" 100000 ", MIN_REPLY_BYTES, MAX_REPLY_BYTES), "");
    for (const bad of ["", "abc", "5999", "100001", "7000.5", "1e5x"]) {
      assert.strictEqual(budgetInputProblem(bad, MIN_REPLY_BYTES, MAX_REPLY_BYTES), "Enter a whole number from 6000 to 100000.", bad);
    }
  });

  it("names every client id of the setting in package.json, with the range and no other key", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    const setting = manifest.contributes.configuration.properties[REPLY_BUDGET_SETTING];
    assert.deepStrictEqual([setting.type, setting.scope, setting.additionalProperties, setting.default], ["object", "machine", false, {}]);
    const properties = setting.properties as Record<string, Record<string, unknown>>;
    assert.deepStrictEqual(
      Object.keys(properties),
      CLIENTS.map((c) => c.id)
    );
    for (const schema of Object.values(properties)) {
      assert.deepStrictEqual(schema, { type: "integer", minimum: MIN_REPLY_BYTES, maximum: MAX_REPLY_BYTES });
    }
  });
});

describe("reply budget setting: a request reads the value in force when it arrives", () => {
  let endpoint: TestEndpoint;

  beforeEach(async () => {
    endpoint = await new TestEndpoint(process.pid).start();
  });

  afterEach(async () => {
    await endpoint.stop();
  });

  it("gives the client its user value from the next request, and its own value after the value goes", async () => {
    const zoo = await endpoint.connect(TEST_TOKEN, "/mcp/zoo");
    const limits = async () => dataOf<{ limits: { replyBytes: number } }>(await endpoint.call(zoo, "project_summary")).limits.replyBytes;
    assert.strictEqual(await limits(), 64_000);
    endpoint.budgets = { zoo: 7000 };
    assert.strictEqual(await limits(), 7000);
    endpoint.budgets = {};
    assert.strictEqual(await limits(), 64_000);
  });
});
