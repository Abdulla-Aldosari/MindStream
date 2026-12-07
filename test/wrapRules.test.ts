/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { AGENT_RULES, AGENT_RULES_HEADING, AGENT_RULES_SOURCE, AGENT_RULES_WIDTH, AGENT_RULES_VERSION } from "../src/mcp/agentRules";
import { AGENT_RULES_DOC_PATH, renderAgentRulesDoc } from "../src/mcp/agentRulesDoc";
import { unwrapRules, wrapRules } from "../src/mcp/wrapRules";

const LONG = "- Always pass the absolute path of your project root as `workspace`. If a tool answers WORKSPACE_NOT_OPEN, tell the user; do not guess another path.";

describe("wrapRules", () => {
  it("keeps a short line, a heading, and a blank line as they are", () => {
    const text = "## A heading that is rather long but is a heading so it never wraps at all, whatever the width\n\nShort line.";
    assert.strictEqual(wrapRules(text, 20), text);
  });

  it("breaks a list item at the width and continues it indented by two spaces", () => {
    const lines = wrapRules(LONG, 60).split("\n");
    assert.ok(lines.length > 2);
    assert.ok(lines[0].startsWith("- Always pass"));
    for (const line of lines.slice(1)) {
      assert.ok(line.startsWith("  ") && !line.startsWith("   "), line);
    }
    for (const line of lines) {
      assert.ok(line.length <= 60, line);
    }
  });

  it("breaks a plain paragraph with no indent", () => {
    const lines = wrapRules("word ".repeat(40).trim(), 50).split("\n");
    assert.ok(lines.length > 1);
    for (const line of lines) {
      assert.ok(line.length <= 50 && !line.startsWith(" "), line);
    }
  });

  it("never splits inside backticks, even when the span holds spaces", () => {
    const text = `- Use the field \`revealInSidebar: true\` so the user sees it, and then \`focus_category\` as well, please do.`;
    for (const width of [20, 30, 40, 50]) {
      const wrapped = wrapRules(text, width);
      assert.ok(wrapped.includes("`revealInSidebar: true`"), `width ${width}`);
      assert.ok(wrapped.includes("`focus_category`"), `width ${width}`);
    }
  });

  it("never splits a Markdown link", () => {
    const text = "See the [rules file](docs/mindStreamAgentDefaultRules.md) for every rule the agent gets from MindStream.";
    assert.ok(wrapRules(text, 25).includes("[rules file](docs/mindStreamAgentDefaultRules.md)"));
  });

  it("lets a line run over the width only when one piece is longer than it", () => {
    const wrapped = wrapRules("- a `a very long span that cannot be split at all` b", 20);
    assert.deepStrictEqual(wrapped.split("\n"), ["- a", "  `a very long span that cannot be split at all`", "  b"]);
  });

  it("never starts a line with a piece that would open a new Markdown block", () => {
    const wrapped = wrapRules("- The agent says one thing - and then another thing, and 1. a third, and > a fourth thing here", 24);
    for (const line of wrapped.split("\n").slice(1)) {
      assert.ok(!/^\s*(?:[-*+>]|\d+[.)]|#{1,6})(?:\s|$)/.test(line), line);
    }
  });

  it("is undone by unwrapRules, so only the look of the text changes", () => {
    for (const width of [30, 60, 100, 1000]) {
      assert.strictEqual(unwrapRules(wrapRules(AGENT_RULES_SOURCE, width)), AGENT_RULES_SOURCE, `width ${width}`);
    }
  });

  it("keeps every list item and paragraph break of the text", () => {
    const wrapped = wrapRules(AGENT_RULES_SOURCE, AGENT_RULES_WIDTH);
    assert.strictEqual(wrapped.split("\n").filter((l) => l.startsWith("- ")).length, AGENT_RULES_SOURCE.split("\n").filter((l) => l.startsWith("- ")).length);
    assert.strictEqual(wrapped.split("\n\n").length, AGENT_RULES_SOURCE.split("\n\n").length);
  });
});

describe("the wrapped agent rules", () => {
  it("is the source text, unwrapped back, and keeps its heading as the first line", () => {
    assert.strictEqual(unwrapRules(AGENT_RULES), AGENT_RULES_SOURCE);
    assert.strictEqual(AGENT_RULES.split("\n")[0], AGENT_RULES_HEADING);
    assert.strictEqual(AGENT_RULES_VERSION, 1, "wrapping never changes the version: raise it only when the meaning changes");
  });

  it("has no line over the width unless a single backticked piece or word is longer", () => {
    for (const line of AGENT_RULES.split("\n")) {
      if (line.length > AGENT_RULES_WIDTH) {
        assert.ok(!/\s/.test(line.trim().replace(/`[^`]*`/g, "x")) || /`/.test(line), line);
      }
    }
    assert.ok(Math.max(...AGENT_RULES.split("\n").map((l) => l.length)) <= AGENT_RULES_WIDTH + 40);
  });
});

describe("docs/mindStreamAgentDefaultRules.md", () => {
  it("is exactly what `npm run docs:rules` writes: run it again after changing the rules", () => {
    const file = path.join(__dirname, "..", ...AGENT_RULES_DOC_PATH.split("/"));
    assert.ok(fs.existsSync(file), `${AGENT_RULES_DOC_PATH} is missing: run "npm run docs:rules"`);
    const onDisk = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    assert.strictEqual(onDisk, renderAgentRulesDoc(), `${AGENT_RULES_DOC_PATH} is out of date: run "npm run docs:rules"`);
  });

  it("holds the copied snippet whole, under a generated-file comment", () => {
    const doc = renderAgentRulesDoc();
    assert.ok(doc.startsWith("<!-- Generated from src/mcp/agentRules.ts"));
    assert.ok(doc.includes(`\n\n${AGENT_RULES}`));
  });
});
