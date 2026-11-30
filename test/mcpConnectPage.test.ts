/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

// media/mcpConnect.js is a browser script: its page code is guarded by
// `typeof document`, so requiring it in Node only exposes the pure helpers.
const { tabAfterKey, copyLabel, blockLabel, stripClass, needsToken, disabledReason } = require("../media/mcpConnect.js") as {
  tabAfterKey: (key: string, index: number, count: number) => number;
  copyLabel: (label?: string) => string;
  blockLabel: (copyId: string) => string;
  stripClass: (state: string) => string;
  needsToken: (copyId: string) => boolean;
  disabledReason: (ready: boolean, copyId: string) => string;
};

const PAGE_SOURCE = fs.readFileSync(path.join(__dirname, "..", "media", "mcpConnect.js"), "utf8");
const PAGE_STYLE = fs.readFileSync(path.join(__dirname, "..", "media", "mcpConnect.css"), "utf8");

describe("mcpConnect page: tab keys", () => {
  it("moves right and left with wrapping, and jumps with Home and End", () => {
    assert.strictEqual(tabAfterKey("ArrowRight", 0, 3), 1);
    assert.strictEqual(tabAfterKey("ArrowRight", 2, 3), 0);
    assert.strictEqual(tabAfterKey("ArrowLeft", 0, 3), 2);
    assert.strictEqual(tabAfterKey("ArrowLeft", 2, 3), 1);
    assert.strictEqual(tabAfterKey("Home", 2, 3), 0);
    assert.strictEqual(tabAfterKey("End", 0, 3), 2);
  });

  it("leaves the tab where it is for any other key, and has no tab when there are none", () => {
    assert.strictEqual(tabAfterKey("a", 1, 3), 1);
    assert.strictEqual(tabAfterKey("Enter", 2, 3), 2);
    assert.strictEqual(tabAfterKey("ArrowRight", 0, 0), -1);
  });
});

describe("mcpConnect page: labels", () => {
  it("names what a copy button copies, in lower case after the verb", () => {
    assert.strictEqual(copyLabel("Headers"), "Copy headers");
    assert.strictEqual(copyLabel("the command"), "Copy the command");
    assert.strictEqual(copyLabel(), "Copy");
  });
});

describe("mcpConnect page: the strip and the disabled buttons", () => {
  it("styles the strip by its state, and falls back to the running look", () => {
    assert.strictEqual(stripClass("blocked"), "strip-blocked");
    assert.strictEqual(stripClass("starting"), "strip-starting");
    assert.strictEqual(stripClass("running"), "strip-running");
    assert.strictEqual(stripClass("anything"), "strip-running");
    assert.strictEqual(stripClass(""), "strip-running");
  });

  it("names what each block copies, and a neutral name for an unknown id", () => {
    assert.strictEqual(blockLabel("command"), "the command");
    assert.strictEqual(blockLabel("entry"), "the entry");
    assert.strictEqual(blockLabel("file"), "the whole file");
    assert.strictEqual(blockLabel("prompt"), "the prompt");
    assert.strictEqual(blockLabel("zzz"), "the text");
  });

  it("disables the buttons that copy a secret until the server is ready, and says why", () => {
    for (const id of ["header", "command", "entry", "file"]) {
      assert.ok(needsToken(id), id);
      assert.ok(disabledReason(false, id).includes("not ready yet"), id);
      assert.strictEqual(disabledReason(true, id), "", id);
    }
  });

  it("keeps the buttons that copy no secret enabled before the server is ready", () => {
    for (const id of ["name", "url", "prompt", "rules"]) {
      assert.strictEqual(needsToken(id), false, id);
      assert.strictEqual(disabledReason(false, id), "", id);
    }
  });
});

describe("mcpConnect page: the webview rules", () => {
  it("never writes a style attribute or an inline style, and never uses a native select or the title attribute", () => {
    assert.ok(!/\.style\.(?!setProperty)/.test(PAGE_SOURCE), "inline style assignment");
    assert.ok(!/setAttribute\(\s*["']style["']/.test(PAGE_SOURCE));
    assert.ok(!/<select/i.test(PAGE_SOURCE));
    assert.ok(!/setAttribute\(\s*["']title["']/.test(PAGE_SOURCE));
    assert.ok(!/\.title\s*=/.test(PAGE_SOURCE));
  });

  it("writes every text with textContent, never as HTML", () => {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(PAGE_SOURCE));
  });

  it("never reads a token: the page has no field, parameter, or message that carries one", () => {
    // Comments and the quoted texts the user reads ("Regenerate MCP token") are not code: only identifiers and message fields count.
    const code = PAGE_SOURCE.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").replace(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""');
    assert.ok(!/\btoken\b/i.test(code), "an identifier or a field named token");
    assert.ok(!/needsToken|hasToken/.test(code.replace(/\bneedsToken\b/g, "")), "a flag named after the token");
  });

  it("styles only with theme variables for colors: no hard-coded color in the page style", () => {
    const withoutShadow = PAGE_STYLE.replace(/box-shadow:[^;]+;/g, "");
    assert.ok(!/#[0-9a-fA-F]{3,8}\b(?![^(]*\))/.test(withoutShadow.replace(/var\([^)]*\)/g, "")), "a color outside var(...)");
  });
});
