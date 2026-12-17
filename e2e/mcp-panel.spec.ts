/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { answerDialog, dialog, expect, guideFrame, notification, runCommand, test } from "./helpers";
import { Agent, connectionOf, dataOf, freePort, openConnectPanel, readClipboard, waitForMcp } from "./mcpAgent";

test("the connect panel opens a list of named rows, a client page, and copies from the current values", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  await session.app.evaluate(({ clipboard }) => clipboard.writeText("untouched"));

  await runCommand(session.page, "MindStream: Connect an AI agent (MCP)");
  const panel = await guideFrame(session.page);

  // The list: a status strip, one named button row per client, the two footer buttons.
  await expect(panel.locator(".guide-strip")).toContainText(`Running on http://127.0.0.1:${port}/mcp`);
  await expect(panel.locator(".guide-client")).toHaveCount(10);
  await expect(panel.locator(".guide-client").first()).toContainText("GitHub Copilot");
  await expect(panel.locator(".guide-client").last()).toContainText("Any other agent");
  await expect(panel.locator(".guide-footer-buttons .guide-text-btn")).toHaveCount(2);
  expect(await readClipboard(session)).toBe("untouched");

  // A client page: Back, tabs by the state of the file, the token only masked.
  await panel.locator('.guide-client[data-client="cursor"]').click();
  await expect(panel.locator(".guide-title")).toHaveText("Cursor");
  await expect(panel.locator(".guide-tab")).toHaveCount(2);
  expect(await panel.locator("body").innerText()).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);

  // The whole file for an empty file, the entry only for a file with content.
  await panel.locator('#guide-panel-0 [data-copy-id="file"]').click();
  await expect.poll(() => readClipboard(session)).toContain('"mcpServers"');
  const whole = JSON.parse(await readClipboard(session)) as { mcpServers: { mindstream: { url: string; headers: { Authorization: string } } } };
  expect(whole.mcpServers.mindstream.url).toBe(`http://127.0.0.1:${port}/mcp/cursor`);
  expect(whole.mcpServers.mindstream.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]{43}$/);

  await panel.locator("#guide-tab-1").click();
  await panel.locator('#guide-panel-1 [data-copy-id="entry"]').click();
  await expect.poll(() => readClipboard(session)).toMatch(/^"mindstream": \{/);

  // Back returns to the list; running the command again shows the same tab.
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await expect(panel.locator(".guide-client")).toHaveCount(10);
  await runCommand(session.page, "MindStream: Connect an AI agent (MCP)");
  await guideFrame(session.page);
  await expect(session.page.locator(".tabs-container .tab", { hasText: "Connect an AI agent" })).toHaveCount(1);
});

test("after Regenerate MCP token, a copy gives the new token, not the old one", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);
  await panel.locator('.guide-client[data-client="other"]').click();
  await panel.locator('#guide-panel-0 [data-copy-id="header"]').click();
  await expect.poll(() => readClipboard(session)).toMatch(/^Authorization: Bearer \S{43}$/);
  const oldHeader = await readClipboard(session);

  // The panel's footer asks the same modal confirmation as the command.
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await panel.locator(".guide-footer-buttons .guide-text-btn", { hasText: "Regenerate MCP token" }).click();
  await answerDialog(session.page, "Regenerate");
  await expect(notification(session.page, /MindStream MCP token regenerated/)).toBeVisible({ timeout: 30_000 });

  await panel.locator('.guide-client[data-client="other"]').click();
  await panel.locator('#guide-panel-0 [data-copy-id="header"]').click();
  await expect.poll(async () => (await readClipboard(session)) !== oldHeader).toBe(true);
  expect(await readClipboard(session)).toMatch(/^Authorization: Bearer \S{43}$/);
});

test("the eye button shows the real header for a while and the page masks it again", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);
  await panel.locator('.guide-client[data-client="other"]').click();

  const header = panel.locator("#guide-panel-0 .guide-field", { hasText: "Headers" }).locator(".guide-field-value");
  await expect(header).toHaveText("Authorization: Bearer ••••••••••••");
  await panel.locator('#guide-panel-0 [aria-label^="Show the header"]').click();
  await expect(header).toHaveText(/^Authorization: Bearer [A-Za-z0-9_-]{43}$/);
  // Leaving the page drops it: a redraw shows the mask again.
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await panel.locator('.guide-client[data-client="other"]').click();
  await expect(header).toHaveText("Authorization: Bearer ••••••••••••");
});

test("Copy agent rules in the footer copies the rules with no token", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);
  await panel.locator(".guide-footer-buttons .guide-text-btn", { hasText: "Copy agent rules" }).click();
  await expect.poll(() => readClipboard(session)).toContain("## MindStream notes (MCP)");
  expect(await readClipboard(session)).not.toMatch(/Bearer|127\.0\.0\.1/);
});

test("the strip says that another program holds the port, and the panel still opens with the copy buttons disabled", async ({ launch }) => {
  const port = await freePort();
  const holder = http.createServer((_req, res) => res.end("not MindStream"));
  await new Promise<void>((resolve) => holder.listen(port, "127.0.0.1", resolve));
  try {
    const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
    // No wait for the server: the command is registered at once, and the strip follows when the port turns out to be held.
    const panel = await openConnectPanel(session);
    await expect(panel.locator(".guide-strip.strip-blocked")).toContainText(`Port ${port} is used by another program`);
    await expect(panel.locator(".guide-strip")).toContainText("mindstream.mcp.port");
    await panel.locator('.guide-client[data-client="cursor"]').click();
    await expect(panel.locator('#guide-panel-0 [data-copy-id="file"]')).toBeDisabled();
    // The page still explains the setup, and the buttons that copy no secret stay usable.
    await expect(panel.locator("#guide-panel-0 .guide-step").first()).toBeVisible();
    await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
    await panel.locator('.guide-client[data-client="other"]').click();
    await expect(panel.locator('#guide-panel-0 [data-copy-id="url"]')).toBeEnabled();
    await expect(panel.locator('#guide-panel-0 [data-copy-id="header"]')).toBeDisabled();
  } finally {
    holder.closeAllConnections();
    await new Promise<void>((resolve) => holder.close(() => resolve()));
  }
});

/** The page's DOM, typed only as far as these tests use it (the e2e project has no DOM library). */
interface PageDom {
  document: { createRange(): { selectNodeContents(node: unknown): void } };
  getSelection(): { removeAllRanges(): void; addRange(range: unknown): void; toString(): string } | null;
}

/** Selects the whole text of the element, as a user's drag would. */
const selectAll = (node: unknown) => {
  const dom = globalThis as unknown as PageDom;
  const range = dom.document.createRange();
  range.selectNodeContents(node);
  dom.getSelection()?.removeAllRanges();
  dom.getSelection()?.addRange(range);
};

/** The text the user has selected in the page now. */
const selectionText = () => (globalThis as unknown as PageDom).getSelection()?.toString() ?? "";

test("with the port held by another program, the panel opens at once on 'checking', turns to blocked, and keeps a selection", async ({ launch }) => {
  const port = await freePort();
  const holder = http.createServer((_req, res) => res.end("not MindStream"));
  await new Promise<void>((resolve) => holder.listen(port, "127.0.0.1", resolve));
  try {
    const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
    // The command opens the tab before any check ends: the panel never waits for the token or the port.
    const started = Date.now();
    const panel = await openConnectPanel(session);
    await expect(panel.locator(".guide-strip.strip-checking")).toContainText(`Checking port ${port}`);
    await expect(panel.locator(".guide-strip.strip-checking .codicon-loading.codicon-modifier-spin")).toHaveCount(1);
    expect(Date.now() - started).toBeLessThan(4_000);

    // The strip turns to blocked in place: the list is the same nodes, not drawn again.
    await panel
      .locator(".guide-client")
      .first()
      .evaluate((node) => node.setAttribute("data-e2e-mark", "kept"));
    await expect(panel.locator(".guide-strip.strip-blocked")).toContainText(`Port ${port} is used by another program`, { timeout: 30_000 });
    await expect(panel.locator('.guide-client[data-e2e-mark="kept"]')).toHaveCount(1);

    // A selection of the user stays while the server keeps retrying the port.
    await panel.locator(".guide-intro").evaluate(selectAll);
    const selected = () => panel.evaluate(selectionText);
    expect(await selected()).toContain("Pick the agent you use");
    await session.page.waitForTimeout(7_000);
    expect(await selected()).toContain("Pick the agent you use");
    await expect(panel.locator('.guide-client[data-e2e-mark="kept"]')).toHaveCount(1);
  } finally {
    holder.closeAllConnections();
    await new Promise<void>((resolve) => holder.close(() => resolve()));
  }
});

test("a selection on a client page stays while the panel is open", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);
  await panel.locator('.guide-client[data-client="cursor"]').click();
  await expect(panel.locator(".guide-title")).toHaveText("Cursor");
  await panel.locator("#guide-panel-0 .guide-summary").evaluate(selectAll);
  const selected = () => panel.evaluate(selectionText);
  const text = await selected();
  expect(text.length).toBeGreaterThan(0);
  await session.page.waitForTimeout(3_000);
  expect(await selected()).toBe(text);
});

test("an agent that sends an old token gets a warning whose button opens the panel", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  await connectionOf(session);
  const client = new Client({ name: "e2e-old-agent", version: "1.0.0" });
  await expect(
    client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${"x".repeat(43)}` } } }))
  ).rejects.toThrow();
  await expect(notification(session.page, /an AI agent is using an old token/)).toBeVisible({ timeout: 30_000 });
  await session.page.locator(".notifications-toasts .monaco-button", { hasText: "Connect an AI agent" }).first().click();
  const panel = await guideFrame(session.page);
  await expect(panel.locator(".guide-client")).toHaveCount(10);
});

test("with no port setting, the strip names the port of the editor, inside the range", async ({ launch }) => {
  // The test window is VS Code, so its port is 18741. The VS Code window the developer works in may hold it: this window is then blocked, and the strip names the same port in its warning. Either way it is the port of the editor.
  const session = await launch({ settings: { "mindstream.mcp.enabled": true } });
  const panel = await openConnectPanel(session);
  await expect(panel.locator(".guide-strip")).toContainText(/(127\.0\.0\.1:|Port )18741/);
});
test("a port set by the user is the address of the pages, even outside the range", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);
  await expect(panel.locator(".guide-strip")).toContainText(`http://127.0.0.1:${port}/mcp`);
});

test("the page of every client draws, and the tab opens with the page of a client", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  await runCommand(session.page, "MindStream: Connect an AI agent (MCP)");
  const panel = await guideFrame(session.page);

  const rows = await panel.locator(".guide-client").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-client")));
  expect(rows).toEqual(["copilot", "claude-code", "cursor", "cline", "codex", "vibe", "kilo", "zoo", "antigravity", "other"]);
  for (const id of rows) {
    await panel.locator(`.guide-client[data-client="${id}"]`).click();
    await expect(panel.locator(".guide-panel:not([hidden])")).toHaveCount(1);
    expect(await panel.locator("body").innerText()).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
    await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
    await expect(panel.locator(".guide-client")).toHaveCount(10);
  }
});

/** The user's settings.json of a running window, as VS Code wrote it. */
function userSettings(session: { userData: string }): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(session.userData, "User", "settings.json"), "utf8")) as Record<string, unknown>;
}

test("the reply budget: a user value applies, a wrong one falls back with a notice, a value above the client's own needs a confirmation, and a reset removes one key", async ({
  launch,
}) => {
  const port = await freePort();
  const session = await launch({
    settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port, "mindstream.mcp.replyBudget": { zoo: 7000, cursor: "bad" } },
  });
  await waitForMcp(port);
  const zoo = await Agent.connect(session, "zoo");
  const cursor = await Agent.connect(session, "cursor");
  const cline = await Agent.connect(session, "cline");
  const budgetOf = async (agent: Agent) => dataOf<{ limits: { replyBytes: number } }>(await agent.call("project_summary")).limits.replyBytes;
  expect(await budgetOf(zoo)).toBe(7000);
  expect(await budgetOf(cursor)).toBe(28_000);

  // The wrong value is named once, on the list and on every page; the value itself is never shown.
  const panel = await openConnectPanel(session);
  await expect(panel.locator(".guide-client")).toHaveCount(10);
  await expect(panel.locator(".guide-notice")).toHaveCount(1);
  await expect(panel.locator(".guide-notice")).toContainText('the value of "cursor" is ignored');

  // A reset removes the client's key only, and the next request uses the client's own budget.
  await panel.locator('.guide-client[data-client="zoo"]').click();
  await expect(panel.locator(".guide-budget-text")).toContainText("up to 7000 bytes");
  await panel.locator('[data-action="reset-budget"]').click();
  await expect(panel.locator(".guide-budget-text")).toHaveText("One reply of a MindStream tool may take up to 64000 bytes for this client: its own budget.");
  await expect(panel.locator('[data-action="reset-budget"]')).toBeDisabled();
  expect(userSettings(session)["mindstream.mcp.replyBudget"]).toEqual({ cursor: "bad" });
  expect(await budgetOf(zoo)).toBe(64_000);

  // A typed value out of the range is not sent.
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await panel.locator('.guide-client[data-client="cline"]').click();
  await panel.locator(".guide-budget-input").fill("5000");
  await panel.locator('[data-action="save-budget"]').click();
  await expect(panel.locator(".guide-budget-error")).toHaveText("Enter a whole number from 6000 to 100000.");

  // Above the client's own budget: Cancel saves nothing; Save writes the one key beside the others.
  await panel.locator(".guide-budget-input").fill("20000");
  await panel.locator('[data-action="save-budget"]').click();
  await expect(dialog(session.page)).toContainText("above the 6000 bytes it was measured to take whole");
  await answerDialog(session.page, "Cancel");
  expect(userSettings(session)["mindstream.mcp.replyBudget"]).toEqual({ cursor: "bad" });
  await panel.locator('[data-action="save-budget"]').click();
  await answerDialog(session.page, "Save");
  await expect(panel.locator(".guide-budget-text")).toContainText("up to 20000 bytes");
  await expect(panel.locator(".guide-budget-text")).toContainText("its replies may be cut or saved to a file");
  expect(userSettings(session)["mindstream.mcp.replyBudget"]).toEqual({ cursor: "bad", cline: 20_000 });
  expect(await budgetOf(cline)).toBe(20_000);
  await Promise.all([zoo, cursor, cline].map((agent) => agent.close()));
});
