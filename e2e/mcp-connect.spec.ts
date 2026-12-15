/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { buildData, clickMoreMenuItem, dismissExtensionsDisabledToast, expect, guideFrame, notification, readData, runCommand, showSidebar, test, waitForData } from "./helpers";
import { connectionOf, dataOf, freePort, openConnectPanel, readClipboard, waitForMcp } from "./mcpAgent";

test("the values copied from the panel work: a real client can add a note with them", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);

  const { url, token } = await connectionOf(session);
  expect(url).toBe(`http://127.0.0.1:${port}/mcp`);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

  const client = new Client({ name: "e2e-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  try {
    const answer = (await client.callTool({ name: "add_note", arguments: { workspace: session.workspace, title: "Added by an agent" } })) as {
      isError?: boolean;
    };
    expect(answer.isError).not.toBe(true);
    await expect(sidebar.locator(".card", { hasText: "Added by an agent" })).toBeVisible();
    await waitForData(session, (data) => data.items.some((n) => n.title === "Added by an agent"));
    expect(readData(session).items).toHaveLength(1);
  } finally {
    await client.close();
  }
});

test("the file clients copy their own address and the same token, and nothing reaches a project file", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await waitForMcp(port);
  const panel = await openConnectPanel(session);

  await panel.locator('.guide-client[data-client="cursor"]').click();
  await panel.locator('#guide-panel-0 [data-copy-id="file"]').click();
  await expect.poll(() => readClipboard(session)).toContain('"mcpServers"');
  const cursor = JSON.parse(await readClipboard(session)) as { mcpServers: { mindstream: { url: string; headers: { Authorization: string } } } };
  expect(cursor.mcpServers.mindstream.url).toBe(`http://127.0.0.1:${port}/mcp/cursor`);
  const token = cursor.mcpServers.mindstream.headers.Authorization.replace("Bearer ", "");

  await panel.locator(".guide-text-btn", { hasText: "Back" }).click();
  await panel.locator('.guide-client[data-client="codex"]').click();
  await panel.locator('#guide-panel-0 [data-copy-id="entry"]').click();
  await expect.poll(() => readClipboard(session)).toContain("[mcp_servers.mindstream]");
  expect(await readClipboard(session)).toContain(`Bearer ${token}`);
  expect(await readClipboard(session)).toContain(`url = "http://127.0.0.1:${port}/mcp/codex"`);

  // In the extension host, the copied address selects the client's reply budget, and an unknown client path is 404.
  const client = new Client({ name: "e2e-cursor", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(cursor.mcpServers.mindstream.url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  try {
    const answer = await client.callTool({ name: "project_summary", arguments: { workspace: session.workspace } });
    expect(dataOf<{ limits: { replyBytes: number } }>(answer as Parameters<typeof dataOf>[0]).limits.replyBytes).toBe(28000);
  } finally {
    await client.close();
  }
  const unknown = await fetch(`http://127.0.0.1:${port}/mcp/nobody`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: "{}",
  });
  expect(unknown.status).toBe(404);

  const fs = await import("node:fs");
  const found = fs.readdirSync(session.workspace, { recursive: true, encoding: "utf8" }).filter((name) => /mcp/i.test(name));
  expect(found).toEqual([]);
});

test("the panel is not locked by Work Pause: it only reads", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({
    settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port },
    data: { ...buildData(), workPauseNote: { text: "Away until Monday", updatedAt: "2026-11-01T10:00:00.000Z", paused: true } },
  });
  await showSidebar(session.page);
  await waitForMcp(port);

  const { url } = await connectionOf(session);
  expect(url).toBe(`http://127.0.0.1:${port}/mcp`);
});

test("the More menu opens the panel, and no longer lists Copy agent rules while the command still runs", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port } });
  await showSidebar(session.page);
  await waitForMcp(port);

  await dismissExtensionsDisabledToast(session.page);
  await session.page.locator('.part.sidebar .title-actions .action-label[aria-label="More"]').first().click();
  await expect(session.page.locator(".monaco-menu .action-item", { hasText: "Connect an AI agent" })).toHaveCount(1);
  await expect(session.page.locator(".monaco-menu .action-item", { hasText: "Copy agent rules" })).toHaveCount(0);
  await session.page.keyboard.press("Escape");

  await clickMoreMenuItem(session.page, "Connect an AI agent");
  const panel = await guideFrame(session.page, 10_000);
  await expect(panel.locator(".guide-client")).toHaveCount(10);

  // The command stays in the Command Palette.
  await runCommand(session.page, "MindStream: Copy agent rules for MCP");
  await expect(notification(session.page, /MindStream agent rules copied/)).toBeVisible({ timeout: 30_000 });
  expect(await readClipboard(session)).toContain("## MindStream notes (MCP)");
});
