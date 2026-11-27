/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

// media/mcpGuide.js is a browser script: its page code is guarded by
// `typeof document`, so requiring it in Node only exposes the pure helpers.
const { tabAfterKey, copyLabel } = require("../media/mcpGuide.js") as {
  tabAfterKey: (key: string, index: number, count: number) => number;
  copyLabel: (label?: string) => string;
};

const PAGE_SOURCE = fs.readFileSync(path.join(__dirname, "..", "media", "mcpGuide.js"), "utf8");
const PAGE_STYLE = fs.readFileSync(path.join(__dirname, "..", "media", "mcpGuide.css"), "utf8");

describe("mcpGuide page: tab keys", () => {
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

describe("mcpGuide page: labels", () => {
  it("names what a copy button copies, in lower case after the verb", () => {
    assert.strictEqual(copyLabel("Headers"), "Copy headers");
    assert.strictEqual(copyLabel("the command"), "Copy the command");
    assert.strictEqual(copyLabel(), "Copy");
  });
});

describe("mcpGuide page: the webview rules", () => {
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
    assert.ok(!/\btoken\b/i.test(PAGE_SOURCE.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")));
  });

  it("styles only with theme variables for colors: no hard-coded color in the page style", () => {
    const withoutShadow = PAGE_STYLE.replace(/box-shadow:[^;]+;/g, "");
    assert.ok(!/#[0-9a-fA-F]{3,8}\b(?![^(]*\))/.test(withoutShadow.replace(/var\([^)]*\)/g, "")), "a color outside var(...)");
  });
});
