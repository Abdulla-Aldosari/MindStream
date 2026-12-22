/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { CLIENTS, ClientId } from "../src/mcp/clientList";
import { MASKED_TOKEN, TOKEN_PLACEHOLDER, buildGuide, copyIdsOf, copyTextFor, headerText, promptText } from "../src/mcp/clientGuides";
import { endpointUrl } from "../src/mcp/mcpControllerLogic";

const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";
const INPUT = { url: endpointUrl(18741), token: TOKEN, serverName: "mindstream" };
const ids = CLIENTS.map((c) => c.id);
const FILE_CLIENTS: ClientId[] = ["cursor", "cline", "kilo", "zoo", "antigravity"];

describe("clientGuides: what the page may see", () => {
  it("has a page for every client of the list, with the same label", () => {
    for (const client of CLIENTS) {
      const guide = buildGuide(client.id, INPUT);
      assert.strictEqual(guide.id, client.id);
      assert.strictEqual(guide.label, client.label);
      assert.ok(guide.methods.length > 0, client.id);
    }
  });

  it("never carries the real token anywhere in the data of any page", () => {
    for (const id of ids) {
      assert.ok(!JSON.stringify(buildGuide(id, INPUT)).includes(TOKEN), id);
    }
  });

  it("draws the masked token where the token would be, for every client that sends a header", () => {
    for (const id of ids.filter((x) => x !== "copilot")) {
      assert.ok(JSON.stringify(buildGuide(id, INPUT)).includes(MASKED_TOKEN), id);
    }
  });

  it("uses the entry name mindstream, in lower case, on every page", () => {
    for (const id of ids.filter((x) => x !== "copilot")) {
      const text = JSON.stringify(buildGuide(id, INPUT));
      assert.ok(text.includes("mindstream"), id);
      assert.ok(!text.includes("Mindstream"), id);
    }
  });

  it("gives a file client two ways: an empty or new file, and a file that already has content", () => {
    for (const id of FILE_CLIENTS) {
      assert.deepStrictEqual(
        buildGuide(id, INPUT).methods.map((m) => m.id),
        ["empty", "content"],
        id
      );
    }
  });

  it("gives a TOML client one block, because a table is appended to any file", () => {
    for (const id of ["codex", "vibe"] as ClientId[]) {
      assert.strictEqual(buildGuide(id, INPUT).methods.length, 1, id);
      assert.strictEqual(buildGuide(id, INPUT).methods[0].block?.language, "toml", id);
    }
  });

  it("gives Claude Code its three ways in order: the chat, the CLI, the file", () => {
    assert.deepStrictEqual(
      buildGuide("claude-code", INPUT).methods.map((m) => m.id),
      ["panel", "terminal", "json"]
    );
  });

  it("marks only the header field as secret, and gives it a copy button", () => {
    const fields = buildGuide("claude-code", INPUT).methods[0].fields;
    assert.deepStrictEqual(
      fields.filter((f) => f.secret).map((f) => f.label),
      ["Headers"]
    );
    assert.strictEqual(fields.find((f) => f.label === "Headers")?.copy, "header");
    assert.strictEqual(fields.find((f) => f.label === "Transport")?.copy, undefined);
    assert.strictEqual(fields.find((f) => f.label === "Scope")?.copy, undefined);
  });

  it("shows the Kilo object as mcp and the type value each client needs", () => {
    const kilo = JSON.stringify(buildGuide("kilo", INPUT));
    assert.ok(kilo.includes('\\"mcp\\": {') && kilo.includes('\\"type\\": \\"remote\\"'));
    assert.ok(JSON.stringify(buildGuide("zoo", INPUT)).includes('\\"type\\": \\"streamable-http\\"'));
    assert.ok(JSON.stringify(buildGuide("cline", INPUT)).includes('\\"type\\": \\"streamableHttp\\"'));
  });

  it("never writes the Vibe tool permission", () => {
    const vibe = JSON.stringify(buildGuide("vibe", INPUT));
    assert.ok(!vibe.includes("permission") && !vibe.includes("[tools"));
  });

  it("says Cursor's global file is not read by its cloud agents, and the Cline form has no header field", () => {
    assert.ok(JSON.stringify(buildGuide("cursor", INPUT)).includes("cloud agents do not read it"));
    assert.ok(JSON.stringify(buildGuide("cline", INPUT)).includes("no header field"));
  });

  it("tells, in every way of Cursor, that it is not an extension and which address is for which window", () => {
    for (const method of buildGuide("cursor", INPUT).methods) {
      assert.ok(method.note?.includes("Cursor has no extension for other editors"), method.id);
      assert.ok(method.note?.includes("open this panel there instead"), method.id);
    }
    for (const id of ["antigravity", "codex"] as ClientId[]) {
      assert.ok(!JSON.stringify(buildGuide(id, INPUT)).includes("no extension for other editors"), id);
    }
  });
});

describe("clientGuides: what a copy button puts on the clipboard", () => {
  it("copies the header with the real token and no quotation marks", () => {
    for (const id of ["claude-code", "other"] as ClientId[]) {
      assert.strictEqual(copyTextFor(id, "header", INPUT), `Authorization: Bearer ${TOKEN}`, id);
    }
    assert.strictEqual(headerText(TOKEN), `Authorization: Bearer ${TOKEN}`);
    assert.ok(!copyTextFor("other", "header", INPUT)!.includes('"'));
  });

  it("copies the name and the address as plain values", () => {
    assert.strictEqual(copyTextFor("other", "name", INPUT), "mindstream");
    assert.strictEqual(copyTextFor("other", "url", INPUT), INPUT.url);
  });

  it("copies Claude Code's command with --scope user and the entry with its own type", () => {
    assert.ok(copyTextFor("claude-code", "command", INPUT)!.includes("--scope user"));
    const entry = copyTextFor("claude-code", "entry", INPUT)!;
    assert.ok(entry.startsWith('"mindstream": {') && !entry.startsWith("{"));
    assert.deepStrictEqual(JSON.parse(`{${entry}}`), { mindstream: { type: "http", url: INPUT.url, headers: { Authorization: `Bearer ${TOKEN}` } } });
  });

  it("copies an entry that is valid JSON inside braces, and joins another entry by a comma", () => {
    for (const id of FILE_CLIENTS) {
      const entry = copyTextFor(id, "entry", INPUT)!;
      assert.ok(entry.startsWith('"mindstream": {'), id);
      const placed = JSON.parse(`{${entry}}`) as Record<string, unknown>;
      assert.deepStrictEqual(Object.keys(placed), ["mindstream"], id);
      const joined = JSON.parse(`{ "other": { "url": "http://x" }, ${entry} }`) as Record<string, unknown>;
      assert.deepStrictEqual(Object.keys(joined), ["other", "mindstream"], id);
    }
  });

  it("copies a whole file that holds the same entry under the client's key", () => {
    for (const id of FILE_CLIENTS) {
      const key = id === "kilo" ? "mcp" : "mcpServers";
      const file = JSON.parse(copyTextFor(id, "file", INPUT)!) as Record<string, Record<string, unknown>>;
      const entry = JSON.parse(`{${copyTextFor(id, "entry", INPUT)}}`) as Record<string, unknown>;
      assert.deepStrictEqual(file, { [key]: entry }, id);
    }
  });

  it("copies the TOML tables of Codex and Vibe as they are written", () => {
    assert.ok(copyTextFor("codex", "entry", INPUT)!.startsWith("[mcp_servers.mindstream]"));
    assert.ok(copyTextFor("vibe", "entry", INPUT)!.startsWith("[[mcp_servers]]"));
  });

  it("copies nothing for an id the client's page does not list, or for a value that is not an id", () => {
    assert.strictEqual(copyTextFor("other", "file", INPUT), undefined);
    assert.strictEqual(copyTextFor("copilot", "header", INPUT), undefined);
    for (const bad of ["token", "", "constructor", "__proto__", "scope", "transport", 5, null, undefined, {}, ["header"]]) {
      assert.strictEqual(copyTextFor("claude-code", bad, INPUT), undefined, String(bad));
    }
  });

  it("every id a page lists copies something", () => {
    for (const id of ids) {
      for (const copy of copyIdsOf(buildGuide(id, INPUT))) {
        assert.ok(copyTextFor(id, copy, INPUT), `${id}: ${copy}`);
      }
    }
  });

  it("copies the current token: a new token gives a new text", () => {
    const next = { ...INPUT, token: "Another-token_0123456789-abcdefghijklmnopqrstuv" };
    assert.ok(copyTextFor("other", "header", next)!.includes(next.token));
    assert.ok(!copyTextFor("other", "header", next)!.includes(TOKEN));
  });
});

describe("clientGuides: the Any other agent prompt", () => {
  it("holds the address, the entry name, and the placeholder, and never the token", () => {
    const prompt = promptText(INPUT);
    assert.ok(prompt.includes(INPUT.url) && prompt.includes('"mindstream"') && prompt.includes(TOKEN_PLACEHOLDER));
    assert.ok(!prompt.includes(TOKEN));
    assert.strictEqual(copyTextFor("other", "prompt", INPUT), prompt);
  });

  it("tells the agent to use the transport value of its own documentation, and not to guess", () => {
    const prompt = promptText(INPUT);
    assert.ok(prompt.includes("exact transport value"));
    assert.ok(prompt.includes("Do not guess"));
  });
});

describe("clientGuides: a token, address, or name that could not be carried safely", () => {
  const unsafe: [string, Partial<typeof INPUT>][] = [
    ["a token with a quote", { token: 'abc"def' }],
    ["a token with a newline", { token: "abc\ndef" }],
    ["an empty token", { token: "" }],
    ["a url with a quote", { url: 'http://127.0.0.1:1/mcp"; rm -rf' }],
    ["a url that is not http", { url: "file:///etc/passwd" }],
    ["a server name with a space", { serverName: "my server" }],
  ];

  it("builds nothing and copies nothing, for every client", () => {
    for (const [label, change] of unsafe) {
      for (const id of ids) {
        assert.throws(() => buildGuide(id, { ...INPUT, ...change }), /cannot carry safely|must be letters/, `${id}: ${label}`);
        assert.throws(() => copyTextFor(id, "header", { ...INPUT, ...change }), /cannot carry safely|must be letters/, `${id}: ${label}`);
      }
    }
  });
});
