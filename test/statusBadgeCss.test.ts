/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/
import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

const root = path.join(__dirname, "..");
const css = fs.readFileSync(path.join(root, "media", "sidebar.css"), "utf8");

const LIGHT_THEMES = ["body.vscode-light", "body.vscode-high-contrast-light"];
const FILLED = ["in-progress", "completed", "canceled"];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ruleBody(selector: string): string {
  const escaped = escapeRegExp(selector);
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `rule ${selector} not found`);
  return match[1];
}

function declaration(body: string, name: string): string {
  const escaped = escapeRegExp(name);
  const match = new RegExp(`(?:^|[\\s;])${escaped}\\s*:\\s*([^;]+);`).exec(body);
  assert.ok(match, `${name} not declared`);
  return match[1].trim();
}

describe("Status badge CSS in light themes", () => {
  // The light-theme token block (the first rule with exactly these selectors).
  const tokens = ruleBody(LIGHT_THEMES.join(",\n"));

  it("uses fixed colors that no theme token can change", () => {
    for (const name of ["--ms-status-badge-text-color", ...FILLED.map((s) => `--ms-status-${s}-fill`)]) {
      assert.match(declaration(tokens, name), /^#[0-9a-f]{6}$/i, `${name} must be a fixed hex color`);
    }
  });

  it("writes the badge text in white", () => {
    assert.strictEqual(declaration(tokens, "--ms-status-badge-text-color").toLowerCase(), "#ffffff");
  });

  it("fills In Progress, Completed and Canceled in Light and High Contrast Light", () => {
    for (const status of FILLED) {
      const body = ruleBody(LIGHT_THEMES.map((t) => `${t} .status.${status}`).join(",\n"));
      assert.strictEqual(declaration(body, "color"), "var(--ms-status-badge-text-color)");
      assert.strictEqual(declaration(body, "background"), `var(--ms-status-${status}-fill)`);
      assert.strictEqual(declaration(body, "border-color"), `var(--ms-status-${status}-fill)`);
    }
  });

  it("leaves Pending outlined and dark themes unchanged", () => {
    assert.ok(!/body\.vscode-(high-contrast-)?light \.status\.pending/.test(css));
    assert.ok(!/body\.vscode-(dark|high-contrast) \.status\./.test(css));
    assert.strictEqual(declaration(ruleBody(".status.in-progress"), "color"), "var(--status-in-progress-color)");
    assert.strictEqual(declaration(ruleBody(".status.completed"), "color"), "var(--status-completed-color)");
  });
});
