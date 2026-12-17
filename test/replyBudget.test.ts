/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { DomainError } from "../src/domainError";
import { CLIENTS, clientUrl } from "../src/mcp/clientList";
import { ToolFailure, ToolResult } from "../src/mcp/mcpTypes";
import { contextOfRequest } from "../src/mcp/mcpServerCore";
import { PROTOCOL_VERSION } from "../src/mcp/routerRegistry";
import {
  BudgetedTool,
  MAX_REPLY_BYTES,
  MIN_REPLY_BYTES,
  PROFILE_REPLY_BYTES,
  RELOAD_WINDOWS_FIX,
  REPLY_TOO_LARGE_FIX,
  ReplyContext,
  checkReply,
  contextOf,
  contextOfPath,
  parseReplyContext,
  renderResult,
  replyBytesOf,
  replyTooLarge,
} from "../src/mcp/replyBudget";
import { MCP_TOOLS } from "../src/mcp/tools";
import { listPageMax } from "../src/mcp/listSnapshots";
import { TestEndpoint, dataOf, raw } from "./mcpEndpoint";
import { TEST_TOKEN, TestWindow, makeRegistryDir, postCall } from "./mcpWindow";

const SAFE = contextOf("safe");

/** A success whose reply takes exactly `bytes` bytes (ASCII filler). */
function successOf(bytes: number): ToolResult {
  const empty = replyBytesOf({ ok: true, data: { text: "" } });
  return { ok: true, data: { text: "x".repeat(bytes - empty) } };
}

function refusalOf(bytes: number): ToolFailure {
  const base: ToolFailure = { ok: false, code: "INVALID_INPUT", message: "", fix: "Fix it." };
  return { ...base, message: "m".repeat(bytes - replyBytesOf(base)) };
}

const read = (replyBudget: "met" | "pending"): BudgetedTool => ({ name: "a_read", kind: "read", replyBudget });
const write = (replyBudget: "met" | "pending"): BudgetedTool => ({ name: "a_write", kind: "write", replyBudget });

describe("reply budget: profiles", () => {
  it("gives every known client a profile and the plain address safe, with the production values", () => {
    const ids = CLIENTS.map((c) => c.id).filter((id) => id !== "other");
    assert.deepStrictEqual(Object.keys(PROFILE_REPLY_BYTES).sort(), [...ids, "safe"].sort());
    assert.deepStrictEqual(PROFILE_REPLY_BYTES, {
      safe: 6000,
      cline: 6000,
      antigravity: 8000,
      vibe: 12000,
      copilot: 18000,
      cursor: 28000,
      codex: 28000,
      kilo: 40000,
      zoo: 64000,
      "claude-code": 40000,
    });
    for (const value of Object.values(PROFILE_REPLY_BYTES)) {
      assert.ok(value >= MIN_REPLY_BYTES && value <= MAX_REPLY_BYTES, String(value));
    }
  });
});

describe("reply budget: the path gate", () => {
  it("maps /mcp to safe and /mcp/<id> to the client's profile", () => {
    assert.deepStrictEqual(contextOfPath("/mcp"), { profile: "safe", replyBytes: 6000 });
    for (const client of CLIENTS.filter((c) => c.id !== "other")) {
      assert.deepStrictEqual(contextOfPath(`/mcp/${client.id}`), { profile: client.id, replyBytes: PROFILE_REPLY_BYTES[client.id as keyof typeof PROFILE_REPLY_BYTES] });
    }
  });

  it("refuses every other path: exact, case-sensitive, no trailing slash, never mapped to safe", () => {
    const others = [
      "",
      "/",
      "/mcp/",
      "/mcp/other",
      "/mcp/safe",
      "/mcp/Claude-Code",
      "/MCP",
      "/mcp/claude-code/",
      "/mcp//claude-code",
      "/mcp/claude-code/x",
      "/mcpx",
      "/mcp/claud-code",
      "/x/mcp",
      "/mcp/constructor",
      "/mcp/__proto__",
    ];
    for (const path of others) {
      assert.strictEqual(contextOfPath(path), undefined, path);
    }
  });

  it("reads the path from the request the SDK passes, and treats a missing or unknown one as a bug", () => {
    assert.deepStrictEqual(contextOfRequest(new Request("http://127.0.0.1:1/mcp/zoo?x=1", { method: "POST" })), contextOf("zoo"));
    assert.throws(() => contextOfRequest(undefined));
    assert.throws(() => contextOfRequest(new Request("http://127.0.0.1:1/mcp/nobody", { method: "POST" })));
  });

  it("gives each client's entry its own address, and any other agent the plain one", () => {
    assert.strictEqual(clientUrl("http://127.0.0.1:18741/mcp", "claude-code"), "http://127.0.0.1:18741/mcp/claude-code");
    assert.strictEqual(clientUrl("http://127.0.0.1:18741/mcp", "other"), "http://127.0.0.1:18741/mcp");
    for (const client of CLIENTS) {
      const path = new URL(clientUrl("http://127.0.0.1:1/mcp", client.id)).pathname;
      assert.ok(contextOfPath(path), `${client.id}: ${path}`);
    }
  });
});

describe("reply budget: the forwarded context", () => {
  it("accepts a known profile with an integer budget from 6,000 to 100,000", () => {
    assert.deepStrictEqual(parseReplyContext({ profile: "zoo", replyBytes: 64000 }), { profile: "zoo", replyBytes: 64000 });
    assert.deepStrictEqual(parseReplyContext({ profile: "safe", replyBytes: MIN_REPLY_BYTES }), { profile: "safe", replyBytes: 6000 });
    assert.deepStrictEqual(parseReplyContext({ profile: "cline", replyBytes: MAX_REPLY_BYTES }), { profile: "cline", replyBytes: 100000 });
  });

  it("refuses a missing or malformed context as INVALID_INPUT with the reload step, and repeats no value", () => {
    const bad: unknown[] = [
      undefined,
      null,
      "safe",
      6000,
      [],
      {},
      { profile: "safe" },
      { replyBytes: 6000 },
      { profile: "other", replyBytes: 6000 },
      { profile: "Zoo", replyBytes: 6000 },
      { profile: "toString", replyBytes: 6000 },
      { profile: "safe", replyBytes: 5999 },
      { profile: "safe", replyBytes: 100001 },
      { profile: "safe", replyBytes: 6000.5 },
      { profile: "safe", replyBytes: "6000" },
      { profile: "safe", replyBytes: Number.NaN },
      { profile: "safe", replyBytes: 6000, extra: "secret-value" },
    ];
    for (const value of bad) {
      assert.throws(
        () => parseReplyContext(value),
        (err: unknown) => err instanceof DomainError && err.code === "INVALID_INPUT" && err.fix === RELOAD_WINDOWS_FIX && !err.reason.includes("secret-value"),
        JSON.stringify(value)
      );
    }
  });
});

describe("reply budget: the measure and the final check", () => {
  it("measures the UTF-8 bytes of the final MCP result, isError included", () => {
    const success: ToolResult = { ok: true, data: { title: "مرحبا" } };
    assert.strictEqual(replyBytesOf(success), Buffer.byteLength(JSON.stringify(renderResult(success)), "utf8"));
    // Each Arabic letter is 2 bytes; the text block escapes the JSON once more.
    assert.strictEqual(replyBytesOf({ ok: true, data: { title: "مرحبا" } }) - replyBytesOf({ ok: true, data: { title: "" } }), 10);
    const refusal = refusalOf(500);
    assert.strictEqual(replyBytesOf(refusal), 500);
    assert.ok(JSON.stringify(renderResult(refusal)).includes('"isError":true'));
  });

  it("passes a reply within the budget unchanged, up to the last byte", () => {
    for (const tool of [read("met"), read("pending"), write("met"), write("pending")]) {
      const exact = successOf(SAFE.replyBytes);
      assert.strictEqual(replyBytesOf(exact), 6000);
      assert.strictEqual(checkReply(exact, tool, SAFE), exact);
      const refusal = refusalOf(6000);
      assert.strictEqual(checkReply(refusal, tool, SAFE), refusal);
    }
  });

  it("turns an oversized read of a tool that meets its budget into REPLY_TOO_LARGE, never cut", () => {
    const result = checkReply(successOf(6001), read("met"), SAFE);
    assert.deepStrictEqual(result, replyTooLarge(6000));
    assert.deepStrictEqual(
      renderResult(result).content[0].text,
      JSON.stringify({ ok: false, code: "REPLY_TOO_LARGE", message: "The reply is larger than the reply budget of 6000 bytes.", fix: REPLY_TOO_LARGE_FIX, replyBytes: 6000 })
    );
    const zoo = contextOf("zoo");
    assert.deepStrictEqual(checkReply(successOf(64001), read("met"), zoo), replyTooLarge(64000));
    assert.strictEqual(checkReply(successOf(64000), read("met"), zoo).ok, true);
  });

  it("treats an oversized write receipt of a tool that meets its budget as a bug, never as a refusal", () => {
    assert.throws(() => checkReply(successOf(6001), write("met"), SAFE), /receipt of a_write takes 6001 bytes/);
  });

  it("treats an oversized refusal as a bug for every tool: a size code never replaces another refusal", () => {
    for (const tool of [read("met"), read("pending"), write("met"), write("pending")]) {
      assert.throws(() => checkReply(refusalOf(6001), tool, SAFE), /INVALID_INPUT refusal/);
    }
  });

  it("passes an oversized success of a tool whose budget is still pending unchanged", () => {
    const big = successOf(20000);
    assert.strictEqual(checkReply(big, read("pending"), SAFE), big);
    assert.strictEqual(checkReply(big, write("pending"), SAFE), big);
  });

  it("keeps REPLY_TOO_LARGE small: ids and numbers only, at most a few hundred bytes", () => {
    const withId = replyTooLarge(MAX_REPLY_BYTES, "00000012");
    assert.deepStrictEqual(withId.fields, { replyBytes: 100000, id: "00000012" });
    assert.strictEqual(withId.message, 'The reply for the ID "00000012" is larger than the reply budget of 100000 bytes.');
    assert.ok(replyBytesOf(withId) < 400, String(replyBytesOf(withId)));
  });
});

describe("reply budget: coverage of the tools", () => {
  /** The tools whose every reply fits the request's budget. Stages 6 to 8 add theirs; Stage 11 requires every tool. */
  const MET: string[] = [
    "project_summary",
    "list_notes",
    "get_note",
    "get_note_description",
    "get_note_tasks",
    "get_note_metadata",
    "get_note_link",
    "list_types_and_categories",
    "get_work_pause_note",
    "add_note",
    "update_note",
    "new_note_description",
    "replace_note_description",
    "append_note_description",
    "edit_note_description",
    "set_note_status",
    "set_note_tasks",
    "set_task_completed",
    "set_note_archived",
    "add_category",
    "add_type",
    "focus_category",
  ];

  it("lists every tool as met or pending, and exactly the expected ones as met", () => {
    for (const tool of MCP_TOOLS) {
      assert.ok(tool.replyBudget === "met" || tool.replyBudget === "pending", tool.name);
    }
    assert.deepStrictEqual(
      MCP_TOOLS.filter((t) => t.replyBudget === "met").map((t) => t.name),
      MET
    );
  });

  it("guards every tool's refusals by the final check", () => {
    for (const tool of MCP_TOOLS) {
      assert.throws(() => checkReply(refusalOf(6001), tool, SAFE), tool.name);
    }
  });
});

describe("reply budget: over HTTP", () => {
  let endpoint: TestEndpoint;
  let other: TestWindow;

  beforeEach(async () => {
    endpoint = await new TestEndpoint(601).start();
    other = await new TestWindow("/work/other", 602, endpoint.registry.dir, endpoint.alive).open();
  });

  afterEach(async () => {
    await other.close();
    await endpoint.stop();
  });

  const initialize = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "probe", version: "1" } },
  });

  it("answers 401 before 404: a caller without the token cannot probe client ids", async () => {
    const noToken = { "content-type": "application/json", accept: "application/json, text/event-stream", host: `127.0.0.1:${endpoint.port}` };
    for (const path of ["/mcp/claude-code", "/mcp/nobody", "/elsewhere"]) {
      assert.strictEqual((await raw(endpoint.port, noToken, initialize, "POST", path)).status, 401, path);
    }
    assert.strictEqual(endpoint.requests, 0);
  });

  it("answers 404 with one log line for an unknown path, and reaches the MCP handler for a known one", async () => {
    for (const path of ["/mcp/nobody", "/mcp/", "/mcp/other", "/mcp/Claude-Code", "/mcp/claude-code/"]) {
      endpoint.logs.length = 0;
      assert.strictEqual((await raw(endpoint.port, endpoint.headers(), initialize, "POST", path)).status, 404, path);
      assert.strictEqual(endpoint.logs.length, 1, path);
      assert.ok(endpoint.logs[0].startsWith("request refused (404): unknown path ["), endpoint.logs[0]);
      assert.ok(!endpoint.logs[0].includes(TEST_TOKEN));
    }
    assert.strictEqual(endpoint.requests, 0);
    for (const path of ["/mcp", "/mcp/claude-code", "/mcp/cline"]) {
      assert.strictEqual((await raw(endpoint.port, endpoint.headers(), initialize, "POST", path)).status, 200, path);
    }
    assert.strictEqual(endpoint.requests, 3);
  });

  it("chooses the budget once per request, local and forwarded, with interleaved profiles", async () => {
    const paths: [string, number][] = [
      ["/mcp", 6000],
      ["/mcp/zoo", 64000],
      ["/mcp/claude-code", 40000],
      ["/mcp/antigravity", 8000],
    ];
    const clients = await Promise.all(paths.map(([path]) => endpoint.connect(TEST_TOKEN, path)));
    const calls: Promise<number>[] = [];
    const expected: number[] = [];
    for (let round = 0; round < 3; round++) {
      paths.forEach(([, bytes], i) => {
        for (const workspace of ["/work/a", "/work/other"]) {
          calls.push(endpoint.call(clients[i], "project_summary", { workspace }).then((answer) => dataOf<{ limits: { replyBytes: number } }>(answer).limits.replyBytes));
          expected.push(bytes);
        }
      });
    }
    assert.deepStrictEqual(await Promise.all(calls), expected);
  });

  it("cuts a list larger than the budget into pages that each fit it, and reads them with the token", async () => {
    for (let i = 0; i < 40; i++) {
      endpoint.win.items.create({ typeId: endpoint.win.typeId, title: "d".repeat(300) });
    }
    const client = await endpoint.connect();
    const ids = new Set<string>();
    let page = dataOf<{ notes: { id: string }[]; token: string | null; nextOffset: number | null }>(await endpoint.call(client, "list_notes", {}));
    const token = page.token;
    assert.ok(token);
    for (;;) {
      page.notes.forEach((n) => ids.add(n.id));
      if (page.nextOffset === null) {
        break;
      }
      const answer = await endpoint.call(client, "list_notes", { token, offset: page.nextOffset });
      assert.strictEqual(answer.isError, undefined);
      assert.ok(Buffer.byteLength(JSON.stringify(answer), "utf8") <= 6000);
      page = dataOf(answer);
    }
    assert.strictEqual(ids.size, 40);
  });
});

describe("reply budget: the forwarded call", () => {
  let win: TestWindow;
  let registry: { dir: string; remove(): void };

  beforeEach(async () => {
    registry = makeRegistryDir();
    win = await new TestWindow("/work/a", 611, registry.dir, new Set()).open();
  });

  afterEach(async () => {
    await win.close();
    registry.remove();
  });

  const auth = () => ({ authorization: `Bearer ${TEST_TOKEN}`, host: `127.0.0.1:${win.port}` });
  const answerOf = async (body: object): Promise<ToolResult> => JSON.parse((await postCall(win.port, JSON.stringify(body), auth())).text) as ToolResult;

  it("refuses a call without a valid context before the tool is looked up, and runs nothing", async () => {
    const contexts: unknown[] = [undefined, null, { profile: "safe" }, { profile: "nobody", replyBytes: 6000 }, { profile: "safe", replyBytes: 1 }];
    for (const context of contexts) {
      for (const name of ["add_note", "not_a_tool"]) {
        const result = await answerOf({ protocol: PROTOCOL_VERSION, name, args: { title: "Lost" }, context });
        assert.strictEqual(result.ok, false);
        const failure = result as ToolFailure;
        assert.strictEqual(failure.code, "INVALID_INPUT", JSON.stringify(context));
        assert.ok(failure.message.includes("reply context"), failure.message);
        assert.strictEqual(failure.fix, RELOAD_WINDOWS_FIX);
      }
    }
    assert.strictEqual(win.storage.getData().items.length, 0);
  });

  it("checks the version before the context", async () => {
    const result = await answerOf({ protocol: PROTOCOL_VERSION + 1, name: "add_note", args: { title: "Skew" } });
    assert.strictEqual((result as ToolFailure).code, "WORKSPACE_VERSION_MISMATCH");
  });

  it("runs the tool with the context it carries", async () => {
    const context: ReplyContext = { profile: "kilo", replyBytes: 40000 };
    const result = await answerOf({ protocol: PROTOCOL_VERSION, name: "project_summary", args: {}, context });
    assert.ok(result.ok);
    assert.deepStrictEqual((result.data as { limits: unknown }).limits, {
      replyBytes: 40000,
      listPageMax: listPageMax(40000),
      descriptionChars: 50000,
      uploadPartChars: 50000,
      uploadPartsMax: 20,
    });
  });
});
