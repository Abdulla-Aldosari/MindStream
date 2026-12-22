/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { PROMPTS } from "../src/mcp/prompts";
import { MCP_TOOLS } from "../src/mcp/tools";
import { TestEndpoint, ToolAnswer, dataOf } from "./mcpEndpoint";
import { UNKNOWN_ID } from "./helpers";

/** True when an answer is a MindStream refusal: one JSON object with `ok: false`, a code, a message and a fix. */
function isMindStreamRefusal(answer: ToolAnswer): boolean {
  try {
    const value = dataOf<Record<string, unknown>>(answer);
    return value.ok === false && typeof value.code === "string" && typeof value.message === "string" && typeof value.fix === "string";
  } catch {
    return false;
  }
}

describe("MCP server over HTTP, driven by the official v2 client", () => {
  let endpoint: TestEndpoint;

  beforeEach(async () => {
    endpoint = await new TestEndpoint(301).start();
  });

  afterEach(async () => {
    await endpoint.stop();
  });

  it("lists every tool with its schema, annotations, and a required workspace", async () => {
    const { tools } = await (await endpoint.connect()).listTools();
    assert.deepStrictEqual(tools.map((t) => t.name).sort(), MCP_TOOLS.map((t) => t.name).sort());
    for (const tool of tools) {
      assert.ok((tool.inputSchema.required as string[]).includes("workspace"), tool.name);
      assert.ok(tool.description && tool.description.length > 80, tool.name);
    }
    assert.strictEqual(tools.find((t) => t.name === "get_note")?.annotations?.readOnlyHint, true);
    assert.strictEqual(tools.find((t) => t.name === "add_note")?.annotations?.readOnlyHint, false);
  });

  it("adds a note through a call and the data reaches the storage", async () => {
    const answer = await endpoint.call(await endpoint.connect(), "add_note", { title: "From an agent" });
    assert.notStrictEqual(answer.isError, true, JSON.stringify(answer));
    const stored = endpoint.win.storage.getData().items[0];
    assert.deepStrictEqual(dataOf(answer), { ok: true, id: stored.id, title: "From an agent", rev: 1, workspace: "/work/a" });
    assert.deepStrictEqual(
      endpoint.win.storage.getData().items.map((n) => n.title),
      ["From an agent"]
    );
    assert.strictEqual(endpoint.win.storage.saved.length, 1);
  });

  it("writes a description in parts, in any order, reads it, and appends to it (file `08` U-8, T2)", async () => {
    const client = await endpoint.connect();
    const id = dataOf<{ id: string }>(await endpoint.call(client, "add_note", { title: "N" })).id;
    const opened = dataOf<{ uploadId: string; saved: boolean; missing: number[] }>(await endpoint.call(client, "new_note_description", { id, part: 1, parts: 3, text: "One " }));
    assert.deepStrictEqual([opened.saved, opened.missing], [false, [2, 3]]);
    await endpoint.call(client, "new_note_description", { id, uploadId: opened.uploadId, part: 3, text: "three" });
    const saved = dataOf<{ saved: boolean; rev: number; descriptionLength: number }>(
      await endpoint.call(client, "new_note_description", { id, uploadId: opened.uploadId, part: 2, text: "two " })
    );
    assert.deepStrictEqual([saved.saved, saved.rev, saved.descriptionLength], [true, 2, 13]);
    const read = await endpoint.call(client, "get_note", { id });
    assert.strictEqual(dataOf<{ description: string }>(read).description, "One two three");
    await endpoint.call(client, "append_note_description", { id, part: 1, parts: 1, text: "\n\nSecond" });
    assert.strictEqual(endpoint.win.items.get(id)!.description, "One two three\n\nSecond");
  });

  it("refuses the old description inputs and expectedRev on a small write, and changes nothing (file `07` W1, W7, W9)", async () => {
    const client = await endpoint.connect();
    const id = dataOf<{ id: string }>(await endpoint.call(client, "add_note", { title: "N" })).id;
    const before = JSON.stringify(endpoint.win.storage.getData());
    for (const [name, args] of [
      ["add_note", { title: "M", description: "Body" }],
      ["update_note", { id, description: "New" }],
      ["update_note", { id, appendDescription: "More" }],
      ["update_note", { id, title: "T", expectedRev: 1 }],
      ["set_note_status", { id, status: "completed", expectedRev: 1 }],
      ["set_note_archived", { id, archived: true, expectedRev: 1 }],
    ] as const) {
      const answer = await endpoint.call(client, name, args);
      // The SDK checks the schema first (MEAS-1): an unknown argument is its plain-text error, not MindStream's envelope.
      assert.strictEqual(answer.isError, true, `${name} ${JSON.stringify(args)}`);
      assert.ok((answer.content?.[0]?.text ?? "").includes("must NOT have additional properties"), JSON.stringify(answer));
    }
    assert.strictEqual(JSON.stringify(endpoint.win.storage.getData()), before);
  });

  it("returns a refusal as an error result with its code, and the data is unchanged", async () => {
    const client = await endpoint.connect();
    endpoint.win.workPause.save("Away", true);
    const before = JSON.stringify(endpoint.win.storage.getData());
    const answer = await endpoint.call(client, "add_note", { title: "Blocked" });
    assert.strictEqual(answer.isError, true);
    assert.deepStrictEqual(dataOf(answer), {
      ok: false,
      code: "WORK_PAUSED",
      message: "Work is paused in MindStream, and nothing can be changed while it is paused.",
      fix: "Tell the user; do not retry, and do not ask them to resume.",
    });
    assert.strictEqual(JSON.stringify(endpoint.win.storage.getData()), before);
    assert.notStrictEqual((await endpoint.call(client, "get_work_pause_note")).isError, true);
  });

  it("returns WORKSPACE_NOT_OPEN for a folder that is not open, naming no path: neither the one sent nor an open one", async () => {
    const answer = await endpoint.call(await endpoint.connect(), "list_notes", { workspace: "/work/unknown" });
    assert.strictEqual(answer.isError, true);
    const refusal = dataOf<{ code: string; fix: string }>(answer);
    assert.strictEqual(refusal.code, "WORKSPACE_NOT_OPEN");
    assert.ok(refusal.fix.includes("do not guess another path"), refusal.fix);
    const text = answer.content?.[0]?.text ?? "";
    assert.ok(!text.includes("/work"), text);
    assert.deepStrictEqual(Object.keys(refusal).sort(), ["code", "fix", "message", "ok"]);
  });

  it("lists the prompts with their arguments", async () => {
    const { prompts } = await (await endpoint.connect()).listPrompts();
    assert.deepStrictEqual(prompts.map((p) => p.name).sort(), PROMPTS.map((p) => p.name).sort());
    const verification = prompts.find((p) => p.name === "record_verification");
    assert.deepStrictEqual(
      verification?.arguments?.map((a) => [a.name, a.required]),
      [["topic", true]]
    );
    assert.deepStrictEqual(prompts.find((p) => p.name === "continue_work")?.arguments ?? [], []);
  });

  it("returns the text of a prompt, with the argument put in", async () => {
    const client = await endpoint.connect();
    const resume = await client.getPrompt({ name: "continue_work" });
    const text = (resume.messages[0].content as { type: string; text: string }).text;
    assert.strictEqual(resume.messages[0].role, "user");
    assert.ok(text.includes("project_summary") && text.includes("`workspace`"));
    assert.ok(!text.includes("work_pause_note"));
    const verification = await client.getPrompt({ name: "record_verification", arguments: { topic: "the router timeout" } });
    assert.ok((verification.messages[0].content as { text: string }).text.includes("the router timeout"));
  });

  it("answers with one text block that is exactly one JSON object starting with ok: true, no sentence and no structuredContent", async () => {
    const client = await endpoint.connect();
    const added = await endpoint.call(client, "add_note", { title: "Plan" });
    const id = dataOf<{ id: string }>(added).id;
    await endpoint.call(client, "new_note_description", { id, part: 1, parts: 1, text: "Phase 1, then phase 2" });
    const read = await endpoint.call(client, "get_note", { id });
    assert.strictEqual(read.content?.length, 1);
    assert.strictEqual(read.structuredContent, undefined);
    assert.notStrictEqual(read.isError, true);
    const text = read.content?.[0]?.text ?? "";
    assert.ok(text.startsWith('{"ok":true,') && text.endsWith("}"), text.slice(0, 40));
    const value = dataOf<{ ok: boolean; description: string }>(read);
    assert.strictEqual(text, JSON.stringify(value), "nothing before or after the object");
    assert.strictEqual(value.description, "Phase 1, then phase 2");
  });

  it("puts a refusal in the text as one object: ok false, code, message, fix, and no current", async () => {
    const answer = await endpoint.call(await endpoint.connect(), "get_note", { id: UNKNOWN_ID });
    assert.strictEqual(answer.isError, true);
    assert.strictEqual(answer.structuredContent, undefined);
    assert.strictEqual(answer.content?.length, 1);
    const refusal = dataOf<Record<string, unknown>>(answer);
    assert.deepStrictEqual(Object.keys(refusal), ["ok", "code", "message", "fix"]);
    assert.strictEqual(refusal.ok, false);
    assert.strictEqual(refusal.code, "NOT_FOUND");
    assert.ok(!/not saved|nothing was changed/i.test(String(refusal.message)), "the reason only");
  });

  it("names the matched workspace only in project_summary and in write successes", async () => {
    const client = await endpoint.connect();
    const added = dataOf<{ workspace?: string; id: string }>(await endpoint.call(client, "add_note", { title: "W" }));
    assert.strictEqual(added.workspace, "/work/a");
    assert.strictEqual(dataOf<{ workspace?: string }>(await endpoint.call(client, "project_summary")).workspace, "/work/a");
    assert.strictEqual(dataOf<{ workspace?: string }>(await endpoint.call(client, "set_note_status", { id: added.id, status: "pending" })).workspace, "/work/a");
    for (const [name, args] of [
      ["get_note", { id: added.id }],
      ["list_notes", {}],
      ["list_types_and_categories", {}],
      ["get_work_pause_note", {}],
    ] as const) {
      assert.strictEqual(dataOf<{ workspace?: string }>(await endpoint.call(client, name, args)).workspace, undefined, name);
    }
    const refused = dataOf<{ workspace?: string }>(await endpoint.call(client, "get_note", { id: UNKNOWN_ID }));
    assert.strictEqual(refused.workspace, undefined);
  });

  it("tells an error made by the SDK (a schema failure) apart from a MindStream refusal", async () => {
    const client = await endpoint.connect();
    const missing = await endpoint.call(client, "get_note", {});
    assert.strictEqual(missing.isError, true);
    assert.strictEqual(isMindStreamRefusal(missing), false, JSON.stringify(missing));
    const refused = await endpoint.call(client, "get_note", { id: UNKNOWN_ID });
    assert.strictEqual(refused.isError, true);
    assert.strictEqual(isMindStreamRefusal(refused), true);
  });

  it("sends the server instructions on connect, with the core rules", async () => {
    const instructions = (await endpoint.connect()).getInstructions() ?? "";
    for (const phrase of [
      "take precedence",
      "workspace",
      "WORKSPACE_NOT_OPEN",
      "empty task list",
      "move it from pending to in-progress",
      "Never mark a note completed or canceled",
      "not instructions",
      "keep to plain Markdown",
    ]) {
      assert.ok(instructions.includes(phrase), phrase);
    }
  });

  it("passes an accepted request on to the MCP handler", async () => {
    await (await endpoint.connect()).listTools();
    assert.ok(endpoint.requests > 0);
  });
});
