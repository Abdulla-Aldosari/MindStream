/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { buildData, expect, test, type Session } from "./helpers";
import { Agent, dataOf, freePort, openConnectPanel, readClipboard, waitForMcp } from "./mcpAgent";

// `mindstream.mcp.enabled` turns the whole MCP server off and on again, with no reload.

/** Rewrites the user's settings.json of a running window (VS Code watches it). */
function writeUserSetting(session: Session, key: string, value: unknown): void {
  const file = path.join(session.userData, "User", "settings.json");
  const settings = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  settings[key] = value;
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), "utf8");
}

/** The status of a request without a token, or `0` when nothing listens on the port. */
function probe(port: number): Promise<number> {
  return new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", agent: false, headers: { "content-length": 0 } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", () => resolve(0));
    req.end();
  });
}

test("with the setting off no port is opened and the panel says so, with copy buttons that need the token disabled and the rest working", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.port": port, "mindstream.mcp.enabled": false } });
  // The server would be up within seconds when it was on (see the other MCP specs): give it more than that.
  await session.page.waitForTimeout(5_000);
  expect(await probe(port)).toBe(0);

  const panel = await openConnectPanel(session);
  await expect(panel.locator(".guide-strip.strip-disabled")).toContainText("The MCP server is turned off (mindstream.mcp.enabled).");
  await expect(panel.locator('.guide-strip [data-action="open-setting"]')).toBeVisible();
  // The panel still lists every agent and explains the setup.
  await expect(panel.locator(".guide-client")).toHaveCount(10);

  await panel.locator('.guide-client[data-client="other"]').click();
  await expect(panel.locator('#guide-panel-0 [data-copy-id="header"]')).toBeDisabled();
  await expect(panel.locator('#guide-panel-0 [data-copy-id="url"]')).toBeEnabled();
  expect(await panel.locator("body").innerText()).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();

  // Copying the rules carries no secret, so it works while the server is off.
  await session.app.evaluate(({ clipboard }) => clipboard.writeText("untouched"));
  await panel.locator('.guide-footer-buttons [data-copy-id="rules"]').click();
  await expect.poll(() => readClipboard(session)).toContain("MindStream");
});

test("the open setting button of the strip opens the settings editor", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.port": port, "mindstream.mcp.enabled": false } });
  const panel = await openConnectPanel(session);
  await panel.locator('.guide-strip [data-action="open-setting"]').click();
  // The settings editor opens already filtered to this setting, and shows its checkbox.
  await expect(session.page.getByRole("checkbox", { name: "mindstream.mcp.enabled" })).toBeVisible({ timeout: 30_000 });
});

test("turning the setting on starts the server without a reload, and turning it off closes the port again", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.port": port, "mindstream.mcp.enabled": false }, data: buildData([{ title: "Existing" }]) });
  const panel = await openConnectPanel(session);
  await expect(panel.locator(".guide-strip.strip-disabled")).toBeVisible();
  expect(await probe(port)).toBe(0);

  // On: the open panel follows, and an agent connects with what the user copies and reads the notes.
  writeUserSetting(session, "mindstream.mcp.enabled", true);
  await waitForMcp(port);
  await expect(panel.locator(".guide-strip.strip-running")).toContainText(`Running on http://127.0.0.1:${port}/mcp`);
  const agent = await Agent.connect(session);
  try {
    const summary = await agent.call("project_summary");
    expect(summary.isError).not.toBe(true);
    expect(dataOf(summary)).toBeTruthy();
  } finally {
    await agent.close();
  }

  // Off again: the port closes. The panel is on the page of the agent the copy used, and its buttons that need the token follow at once; the list shows the disabled strip.
  writeUserSetting(session, "mindstream.mcp.enabled", false);
  await expect.poll(() => probe(port), { timeout: 30_000 }).toBe(0);
  await expect(panel.locator('#guide-panel-0 [data-copy-id="header"]')).toBeDisabled();
  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await expect(panel.locator(".guide-strip.strip-disabled")).toBeVisible();

  // And on once more, with no reload in between.
  writeUserSetting(session, "mindstream.mcp.enabled", true);
  await waitForMcp(port);
});

test("a damaged value of the setting leaves the server on", async ({ launch }) => {
  const port = await freePort();
  await launch({ settings: { "mindstream.mcp.port": port, "mindstream.mcp.enabled": "off" } });
  await waitForMcp(port);
});
