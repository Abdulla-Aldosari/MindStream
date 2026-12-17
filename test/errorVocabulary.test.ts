/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { ERROR_CODES } from "../src/domainError";
import { isToolResult } from "../src/mcp/innerCall";
import { MCP_ERROR_CODES, PAGE_ERROR_CODES, REPLY_ERROR_CODES, ROUTER_ERROR_CODES } from "../src/mcp/mcpTypes";
import { MIN_REPLY_BYTES } from "../src/mcp/replyBudget";
import { findTool } from "../src/mcp/tools";
import { TestEndpoint, dataOf } from "./mcpEndpoint";
import { TEST_TOKEN } from "./mcpWindow";

/**
 * The 24 codes of file `11` § 0.6, written here by hand on purpose (the build list is built from the code):
 * `DATA_TOO_LARGE` comes with `after-reform/01-data-file-size-cap.md`, so the build has 23 until then.
 */
const VOCABULARY = [
  "INVALID_INPUT",
  "NOT_FOUND",
  "CONFLICT",
  "DUPLICATE",
  "LINK_INVALID",
  "NOTE_ARCHIVED",
  "STORAGE_BLOCKED",
  "WORK_PAUSED",
  "WRITE_FAILED",
  "DATA_TOO_LARGE",
  "WRITE_RECEIPT_TOO_LARGE",
  "REPLY_TOO_LARGE",
  "PAGES_NOT_READY",
  "LIST_EXPIRED",
  "NOTE_BUSY",
  "NOTE_BEING_EDITED",
  "UPLOAD_CANCELED",
  "UPLOAD_UNKNOWN",
  "DESCRIPTION_EXISTS",
  "NO_MATCH",
  "AMBIGUOUS_MATCH",
  "WORKSPACE_NOT_OPEN",
  "WORKSPACE_NOT_RESPONDING",
  "WORKSPACE_VERSION_MISMATCH",
];
const NOT_YET = ["DATA_TOO_LARGE"];

describe("the error vocabulary (file 11 § 0.6, § 0.9 item 2, F4)", () => {
  it("is the 24 codes of § 0.6 less DATA_TOO_LARGE: 23, each once, from all four lists", () => {
    assert.strictEqual(VOCABULARY.length, 24);
    assert.strictEqual(MCP_ERROR_CODES.length, 23);
    assert.strictEqual(new Set(MCP_ERROR_CODES).size, MCP_ERROR_CODES.length, "no code twice");
    assert.deepStrictEqual([...MCP_ERROR_CODES].sort(), VOCABULARY.filter((code) => !NOT_YET.includes(code)).sort());
    assert.deepStrictEqual(MCP_ERROR_CODES, [...ERROR_CODES, ...ROUTER_ERROR_CODES, ...REPLY_ERROR_CODES, ...PAGE_ERROR_CODES]);
    for (const code of ["WRITE_RECEIPT_TOO_LARGE", "REPLY_TOO_LARGE", "PAGES_NOT_READY", "WORKSPACE_VERSION_MISMATCH"]) {
      assert.ok(MCP_ERROR_CODES.includes(code as never), `FACT-40, FACT-44, FACT-49: ${code}`);
    }
  });

  it("lets a forwarded refusal of every code pass the router, and no other code", () => {
    for (const code of MCP_ERROR_CODES) {
      assert.ok(isToolResult({ ok: false, code, message: "m", fix: "f" }), code);
    }
    assert.ok(!isToolResult({ ok: false, code: "DATA_TOO_LARGE", message: "m", fix: "f" }));
  });

  it("names every code in the project_summary description, built from the code, and no code there is unknown", () => {
    const description = findTool("project_summary")!.description;
    assert.ok(description.includes(`Every refusal code a MindStream tool can return: ${MCP_ERROR_CODES.join(", ")}.`));
    const named = description.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g) ?? [];
    for (const code of named) {
      assert.ok(MCP_ERROR_CODES.includes(code as never), code);
    }
  });
});

describe("the finished project_summary (F3, F4)", () => {
  let endpoint: TestEndpoint;

  beforeEach(async () => {
    endpoint = await new TestEndpoint(process.pid).start();
  });

  afterEach(async () => {
    await endpoint.stop();
  });

  it("answers the F4 fields and every F3 limit, without errorCodes, within 6,000 bytes", async () => {
    const client = await endpoint.connect(TEST_TOKEN, "/mcp");
    const answer = await endpoint.call(client, "project_summary");
    const data = dataOf<Record<string, unknown>>(answer);
    assert.deepStrictEqual(Object.keys(data), [
      "ok",
      "statusCounts",
      "priorityCounts",
      "archivedCount",
      "linkStateCounts",
      "priorityEnabled",
      "workPaused",
      "storageProblem",
      "agentRulesVersion",
      "limits",
      "workspace",
    ]);
    assert.deepStrictEqual(Object.keys(data.limits as object), ["replyBytes", "listPageMax", "descriptionChars", "uploadPartChars", "uploadPartsMax"]);
    const text = answer.content?.[0]?.text ?? "";
    assert.ok(Buffer.byteLength(JSON.stringify({ content: [{ type: "text", text }] }), "utf8") <= MIN_REPLY_BYTES);
  });
});
