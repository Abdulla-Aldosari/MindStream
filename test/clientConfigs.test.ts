/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { buildClientConfig, entryText, wholeFileText } from "../src/mcp/clientConfigs";
import { CLIENTS, ClientId } from "../src/mcp/clientList";
import { endpointUrl } from "../src/mcp/mcpControllerLogic";

const URL_TEXT = endpointUrl(18741);
const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";
const HEADER = `Bearer ${TOKEN}`;

const build = (client: ClientId) => buildClientConfig(client, { url: URL_TEXT, token: TOKEN, serverName: "mindstream" });
/** The entry of a client as an object: its text has no outer braces, so it is wrapped to be parsed. */
const entry = (client: ClientId) => (JSON.parse(`{${build(client).text}}`) as Record<string, Record<string, unknown>>).mindstream;

describe("the client list", () => {
  it("lists every client once, Copilot first and Any other agent last", () => {
    const ids = CLIENTS.map((c) => c.id);
    assert.strictEqual(new Set(ids).size, ids.length);
    assert.deepStrictEqual([...ids].sort(), ["antigravity", "claude-code", "cline", "codex", "copilot", "cursor", "kilo", "other", "vibe", "zoo"]);
    assert.strictEqual(ids[0], "copilot");
    assert.strictEqual(ids[ids.length - 1], "other");
    assert.strictEqual(CLIENTS[0].description, "Automatic in VS Code");
  });

  it("does not list a client that was removed", () => {
    for (const gone of ["zed", "gemini", "generic"]) {
      assert.ok(!CLIENTS.some((c) => (c.id as string) === gone), gone);
    }
  });
});

describe("buildClientConfig: the text of each client", () => {
  it("Copilot CLI: the add command with --transport http and the header", () => {
    const config = build("copilot");
    assert.strictEqual(config.language, "shell");
    assert.strictEqual(config.text, `copilot mcp add --transport http --header "Authorization: ${HEADER}" mindstream ${URL_TEXT}`);
  });

  it("Claude Code: a command with --transport http, --scope user, the url, and the header", () => {
    const config = build("claude-code");
    assert.strictEqual(config.language, "shell");
    assert.strictEqual(config.text, `claude mcp add --transport http --scope user mindstream ${URL_TEXT} --header "Authorization: ${HEADER}"`);
    assert.ok(!config.text.includes("--scope project") && !config.text.includes("--scope local"));
  });

  it("Claude Code: says the extension alone does not provide the claude command, and names /mcp as the way without it", () => {
    const { where } = build("claude-code");
    assert.ok(where.includes("does not add claude to your PATH"));
    assert.ok(where.includes("standalone Claude Code CLI"));
    assert.ok(where.includes("/mcp"));
  });

  it("Cursor: the url and headers, and no type", () => {
    assert.deepStrictEqual(entry("cursor"), { url: URL_TEXT, headers: { Authorization: HEADER } });
  });

  it("Cline: type streamableHttp (a missing type means the legacy SSE)", () => {
    assert.deepStrictEqual(entry("cline"), { type: "streamableHttp", url: URL_TEXT, headers: { Authorization: HEADER }, disabled: false, autoApprove: [] });
  });

  it("Kilo Code: type remote (the usual values are refused), url and headers", () => {
    assert.deepStrictEqual(entry("kilo"), { type: "remote", url: URL_TEXT, headers: { Authorization: HEADER } });
  });

  it("Zoo Code: type streamable-http (not streamableHttp)", () => {
    assert.deepStrictEqual(entry("zoo"), { type: "streamable-http", url: URL_TEXT, headers: { Authorization: HEADER }, disabled: false, alwaysAllow: [] });
  });

  it("Google Antigravity: url (not serverUrl) and headers", () => {
    const value = entry("antigravity");
    assert.deepStrictEqual(value, { url: URL_TEXT, headers: { Authorization: HEADER } });
    assert.strictEqual("serverUrl" in value, false);
  });

  it("every JSON entry has no outer braces: it starts at the name", () => {
    for (const id of ["cursor", "cline", "kilo", "zoo", "antigravity"] as ClientId[]) {
      const { text } = build(id);
      assert.ok(text.startsWith('"mindstream": {') && text.endsWith("}"), id);
    }
  });

  it("Codex: a TOML table with url and http_headers, line by line", () => {
    const config = build("codex");
    assert.strictEqual(config.language, "toml");
    assert.deepStrictEqual(config.text.split("\n"), ["[mcp_servers.mindstream]", `url = "${URL_TEXT}"`, `http_headers = { "Authorization" = "${HEADER}" }`]);
  });

  it("Mistral Vibe: [[mcp_servers]] with streamable-http and a headers table, and no tool permission", () => {
    const config = build("vibe");
    assert.strictEqual(config.language, "toml");
    assert.deepStrictEqual(config.text.split("\n"), [
      "[[mcp_servers]]",
      'name = "mindstream"',
      'transport = "streamable-http"',
      `url = "${URL_TEXT}"`,
      "",
      "[mcp_servers.headers]",
      `Authorization = "${HEADER}"`,
    ]);
    assert.ok(!config.text.includes("permission") && !config.text.includes("[tools"));
  });

  it("Any other agent: the address and the exact header", () => {
    const config = build("other");
    assert.strictEqual(config.language, "text");
    assert.deepStrictEqual(config.text.split("\n"), [`URL: ${URL_TEXT}`, `Header: Authorization: ${HEADER}`]);
  });
});

describe("entryText and wholeFileText", () => {
  it("an entry joins another entry by a comma and the file stays valid", () => {
    const other = '"other": { "url": "http://x" }';
    const file = JSON.parse(`{ "mcpServers": { ${other}, ${build("cursor").text} } }`) as { mcpServers: Record<string, unknown> };
    assert.deepStrictEqual(Object.keys(file.mcpServers), ["other", "mindstream"]);
  });

  it("a whole file is valid JSON holding the same entry under the given key", () => {
    const body = { url: URL_TEXT, headers: { Authorization: HEADER } };
    const file = JSON.parse(wholeFileText("mcpServers", "mindstream", body)) as Record<string, Record<string, unknown>>;
    assert.deepStrictEqual(file, { mcpServers: { mindstream: body } });
    assert.deepStrictEqual(JSON.parse(`{${entryText("mindstream", body)}}`), { mindstream: body });
  });
});
