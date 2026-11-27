/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { GUIDE_SERVER_NAME, MASKED_TOKEN, buildGuide, commandText, copyTextFor, headerText, jsonEntryText, jsonResultText } from "../src/mcp/claudeGuide";
import { endpointUrl } from "../src/mcp/mcpControllerLogic";

const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";
const INPUT = { url: endpointUrl(18741), token: TOKEN, serverName: "mindstream" };

describe("claudeGuide: what the page may see", () => {
  it("never carries the token anywhere in the data the page draws", () => {
    assert.ok(!JSON.stringify(buildGuide(INPUT)).includes(TOKEN));
  });

  it("draws the masked token where the token would be, in the header, the command, and the JSON", () => {
    const text = JSON.stringify(buildGuide(INPUT));
    assert.ok(text.includes(`Authorization: Bearer ${MASKED_TOKEN}`));
    assert.ok(text.includes(`Bearer ${MASKED_TOKEN}`));
  });

  it("lists the three ways in order: the chat, the CLI, the file", () => {
    assert.deepStrictEqual(
      buildGuide(INPUT).methods.map((m) => m.id),
      ["panel", "terminal", "json"]
    );
  });

  it("marks only the header field as secret, and gives it a copy button", () => {
    const fields = buildGuide(INPUT).methods[0].fields;
    assert.deepStrictEqual(
      fields.filter((f) => f.secret).map((f) => f.label),
      ["Headers"]
    );
    assert.strictEqual(fields.find((f) => f.label === "Headers")?.copy, "header");
  });

  it("gives Transport and Scope no copy button: the form takes them as a choice, not as text", () => {
    const fields = buildGuide(INPUT).methods[0].fields;
    for (const label of ["Transport", "Scope"]) {
      assert.strictEqual(fields.find((f) => f.label === label)?.copy, undefined, label);
    }
    assert.deepStrictEqual(
      fields.filter((f) => f.copy).map((f) => f.label),
      ["Name", "URL", "Headers"]
    );
    assert.strictEqual(fields.find((f) => f.label === "Scope")?.shown, "User (available in all your projects)");
  });

  it("tells the chat way which values are pasted and which are chosen from a list", () => {
    const text = buildGuide(INPUT)
      .methods[0].steps.map((s) => s.text)
      .join(" ");
    assert.ok(text.includes("choose Transport and Scope from the form's own lists"));
  });

  it("gives the chat way the five fields the form asks for, in its order", () => {
    const fields = buildGuide(INPUT).methods[0].fields;
    assert.deepStrictEqual(
      fields.map((f) => f.label),
      ["Name", "Transport", "URL", "Headers", "Scope"]
    );
    assert.strictEqual(fields[0].shown, GUIDE_SERVER_NAME);
    assert.strictEqual(fields[2].shown, INPUT.url);
  });

  it("says the CLI is a separate install, and that the extension does not add claude to the PATH", () => {
    const terminal = buildGuide(INPUT).methods[1];
    assert.ok(terminal.summary.includes("standalone Claude Code CLI"));
    assert.ok(terminal.summary.includes("does not put claude on your PATH"));
  });

  it("tells the file way to use the top-level mcpServers, not one inside a project", () => {
    const steps = buildGuide(INPUT)
      .methods[2].steps.map((s) => s.text)
      .join(" ");
    assert.ok(steps.includes("top-level mcpServers"));
    assert.ok(steps.includes("do not use the one inside a project"));
  });

  it("names where .claude.json is on Windows, macOS, and Linux, under the first step", () => {
    const first = buildGuide(INPUT).methods[2].steps[0];
    assert.ok(first.text.includes("File > Open File"));
    assert.ok(first.text.includes("starts with a dot"));
    const paths = first.example?.shown ?? "";
    assert.ok(paths.includes("%USERPROFILE%\\.claude.json"));
    assert.ok(paths.includes("C:\\Users\\<your name>\\.claude.json"));
    assert.ok(paths.includes("/Users/<your name>/.claude.json"));
    assert.ok(paths.includes("/home/<your name>/.claude.json"));
    assert.ok(!paths.includes(TOKEN));
  });

  it("warns that Claude Code writes this file itself, and to keep a copy", () => {
    const note = buildGuide(INPUT).methods[2].note ?? "";
    assert.ok(note.includes("writes this file for itself"));
    assert.ok(note.includes("keep a copy"));
  });

  it("shows the empty mcpServers object with a hint, under the step that names it", () => {
    const step = buildGuide(INPUT).methods[2].steps.find((s) => s.text.includes("top-level mcpServers"));
    assert.ok(step?.example, "the step has an example");
    assert.strictEqual(step.example.shown, '"mcpServers": {\n  ... paste the copied entry here ...\n}');
  });

  it("shows the file as it should look after the paste, with the token masked", () => {
    const result = buildGuide(INPUT).methods[2].result;
    assert.ok(result, "the way has an expected result");
    assert.strictEqual(
      result.shown,
      [
        '  "mcpServers": {',
        '    "Mindstream": {',
        '      "type": "http",',
        `      "url": "${INPUT.url}",`,
        '      "headers": {',
        `        "Authorization": "Bearer ${MASKED_TOKEN}"`,
        "      }",
        "    }",
        "  }",
      ].join("\n")
    );
  });

  it("gives an example and a result no copy button: they are shown to read, never copied", () => {
    const json = buildGuide(INPUT).methods[2];
    assert.deepStrictEqual(Object.keys(json.result!).sort(), ["label", "shown"]);
    assert.ok(json.steps.every((s) => !s.example || Object.keys(s.example).every((k) => k === "label" || k === "shown")));
  });
});

describe("claudeGuide: what a copy button puts on the clipboard", () => {
  it("copies the header with the real token and no quotation marks", () => {
    assert.strictEqual(copyTextFor("header", INPUT), `Authorization: Bearer ${TOKEN}`);
    assert.strictEqual(copyTextFor("header", INPUT), headerText(TOKEN));
    assert.ok(!copyTextFor("header", INPUT)!.includes('"'));
  });

  it("copies the name and the address as plain values", () => {
    assert.strictEqual(copyTextFor("name", INPUT), "Mindstream");
    assert.strictEqual(copyTextFor("url", INPUT), INPUT.url);
  });

  it("copies nothing for the scope or the transport: they are choices in the form", () => {
    for (const id of ["scope", "transport"]) {
      assert.strictEqual(copyTextFor(id, INPUT), undefined, id);
    }
  });

  it("copies the command from the same builder as the other clients, with --scope user", () => {
    const command = copyTextFor("command", INPUT)!;
    assert.strictEqual(command, commandText(INPUT));
    assert.ok(command.includes("--scope user"));
    assert.ok(command.includes(`Bearer ${TOKEN}`));
  });

  it("copies the entry without outer braces, so it fits inside the mcpServers object already in the file", () => {
    const copied = copyTextFor("json", INPUT)!;
    assert.strictEqual(copied, jsonEntryText(INPUT));
    assert.ok(copied.startsWith('"Mindstream": {'), "starts at the name, not at an opening brace");
    assert.ok(copied.endsWith("}") && !copied.startsWith("{"), "no braces around the whole");
    assert.strictEqual(
      copied,
      ['"Mindstream": {', '  "type": "http",', `  "url": "${INPUT.url}",`, '  "headers": {', `    "Authorization": "Bearer ${TOKEN}"`, "  }", "}"].join("\n")
    );
  });

  it("makes valid JSON of the entry once it is placed inside braces, and of the shown file once it is wrapped", () => {
    const placed = JSON.parse(`{${copyTextFor("json", INPUT)}}`) as Record<string, { type: string; url: string; headers: Record<string, string> }>;
    assert.deepStrictEqual(placed, { Mindstream: { type: "http", url: INPUT.url, headers: { Authorization: `Bearer ${TOKEN}` } } });
    const file = JSON.parse(`{${jsonResultText(INPUT)}}`) as { mcpServers: Record<string, unknown> };
    assert.deepStrictEqual(file.mcpServers, placed);
  });

  it("joins with another entry by a comma, and the file stays valid", () => {
    const other = '"other": { "type": "http", "url": "http://x" }';
    const file = JSON.parse(`{ "mcpServers": { ${other}, ${copyTextFor("json", INPUT)} } }`) as { mcpServers: Record<string, unknown> };
    assert.deepStrictEqual(Object.keys(file.mcpServers), ["other", "Mindstream"]);
  });

  it("copies nothing for an id it does not know, or for a value that is not an id", () => {
    for (const bad of ["token", "", "constructor", "__proto__", 5, null, undefined, {}, ["header"]]) {
      assert.strictEqual(copyTextFor(bad, INPUT), undefined, String(bad));
    }
  });
});

describe("claudeGuide: a token or address that could not be carried safely", () => {
  const unsafe: [string, Partial<typeof INPUT>][] = [
    ["a token with a quote", { token: 'abc"def' }],
    ["a token with a space", { token: "abc def" }],
    ["a token with a newline", { token: "abc\ndef" }],
    ["an empty token", { token: "" }],
    ["a url with a quote", { url: 'http://127.0.0.1:1/mcp"; rm -rf' }],
    ["a url that is not http", { url: "file:///etc/passwd" }],
  ];

  it("builds nothing for the page, as every other client does", () => {
    for (const [label, change] of unsafe) {
      assert.throws(() => buildGuide({ ...INPUT, ...change }), /cannot carry safely|must be letters/, label);
    }
  });
});
