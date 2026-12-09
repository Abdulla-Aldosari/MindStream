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
const { tabAfterKey, copyLabel, blockLabel, stripClass, stripIcon, needsToken, disabledReason } = require("../media/mcpConnect.js") as {
  tabAfterKey: (key: string, index: number, count: number) => number;
  copyLabel: (label?: string) => string;
  blockLabel: (copyId: string) => string;
  stripClass: (state: string) => string;
  stripIcon: (state: string) => string;
  needsToken: (copyId: string) => boolean;
  disabledReason: (ready: boolean, copyId: string, state?: string) => string;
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
    assert.strictEqual(stripClass("checking"), "strip-checking");
    assert.strictEqual(stripClass("disabled"), "strip-disabled");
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

  it("says the server is turned off, not 'not ready', when the strip is disabled", () => {
    for (const id of ["header", "command", "entry", "file"]) {
      const reason = disabledReason(false, id, "disabled");
      assert.ok(reason.includes("turned off"), id);
      assert.ok(reason.includes("mindstream.mcp.enabled"), id);
      assert.ok(!reason.includes("not ready yet"), id);
    }
    for (const id of ["name", "url", "prompt", "rules"]) {
      assert.strictEqual(disabledReason(false, id, "disabled"), "", id);
    }
  });

  it("keeps the 'not ready' reason for the other states", () => {
    for (const state of ["starting", "blocked", "running", undefined]) {
      assert.ok(disabledReason(false, "header", state).includes("not ready yet"), String(state));
    }
  });
});

describe("mcpConnect page: the strip icon", () => {
  it("is a spinner while the port is checked, and a dot in every other state", () => {
    assert.ok(stripIcon("checking").includes("codicon-loading"));
    assert.ok(stripIcon("checking").includes("codicon-modifier-spin"));
    for (const state of ["running", "starting", "blocked", "disabled", ""]) {
      assert.ok(stripIcon(state).includes("codicon-circle-filled"), state);
      assert.ok(!stripIcon(state).includes("modifier-spin"), state);
    }
  });

  it("stops spinning for a user who asks for reduced motion", () => {
    assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*codicon-modifier-spin[\s\S]*animation: none/.test(PAGE_STYLE));
  });
});

describe("mcpConnect page: a status message updates in place", () => {
  it("handles status without drawing the page again, so a selection and the focus stay", () => {
    const handler = PAGE_SOURCE.slice(PAGE_SOURCE.indexOf("function applyStatus"), PAGE_SOURCE.indexOf('window.addEventListener("message"'));
    assert.ok(handler.length > 0, "applyStatus exists");
    assert.ok(!handler.includes("replaceChildren"), "the page is not cleared");
    assert.ok(!handler.includes("focusTitle"), "the focus is not moved");
    assert.ok(!/render(List|Client)?\(/.test(handler), "the page is not drawn again");
    assert.ok(/message\.type === "status"[\s\S]{0,200}applyStatus\(\)/.test(PAGE_SOURCE));
  });
});

describe("mcpConnect page: the open-setting button of the disabled strip", () => {
  it("is drawn only for the disabled state, and asks the host to open the setting without naming it", () => {
    assert.ok(/stripState\(\)\s*===\s*"disabled"/.test(PAGE_SOURCE));
    assert.ok(PAGE_SOURCE.includes('type: "openSettings"'));
    assert.ok(!PAGE_SOURCE.includes("workbench.action.openSettings"));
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
