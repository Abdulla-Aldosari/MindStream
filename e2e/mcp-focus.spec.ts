/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { GENERAL_CATEGORY_ID } from "../src/models";
import { buildData, expect, fixtureId, readData, showSidebar, test, waitForData } from "./helpers";
import { Agent, dataOf, freePort, waitForMcp } from "./mcpAgent";

/** The id of the "Plan" category of `seeded`. */
const PLAN_ID = fixtureId("cat", 1);

/** Two categories: the user looks at General while an agent fills "Plan". */
function seeded() {
  const data = buildData([{ title: "In General" }]);
  data.categories.push({ id: PLAN_ID, label: "Plan", order: 20, createdAt: "2026-11-01T10:00:00.000Z" });
  return data;
}

test("an agent's focus_category shows the category in the open sidebar, and add_note with revealInSidebar brings the new note into view", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: seeded() });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await expect(sidebar.locator("#category-filter-btn .cs-btn-label")).toHaveText("All Categories");
    const focused = await agent.call("focus_category", { categoryId: PLAN_ID });
    expect(focused.isError).not.toBe(true);
    expect(dataOf<{ shown: boolean }>(focused).shown).toBe(true);
    await expect(sidebar.locator("#category-filter-btn .cs-btn-label")).toHaveText("Plan");
    await expect(sidebar.locator(".card")).toHaveCount(0);

    const added = await agent.call("add_note", { title: "Step 1 of the plan", categoryId: PLAN_ID, revealInSidebar: true });
    expect(added.isError).not.toBe(true);
    expect(Object.keys(dataOf(added))).not.toContain("sidebar");
    await expect(sidebar.locator(".card", { hasText: "Step 1 of the plan" })).toBeVisible();

    // Another category on screen: revealing a note of "General" switches the filter to it.
    await agent.call("add_note", { title: "Back in General", categoryId: GENERAL_CATEGORY_ID, revealInSidebar: true });
    await expect(sidebar.locator("#category-filter-btn .cs-btn-label")).toHaveText("General");
    await expect(sidebar.locator(".card", { hasText: "Back in General" })).toBeVisible();
    await waitForData(session, (d) => d.items.length === 3);
  } finally {
    await agent.close();
  }
});

test("an open note form is never interrupted: the filter stays, the answer says busy, and the note is still saved", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: seeded() });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await sidebar.locator(".card", { hasText: "In General" }).waitFor();
    await sidebar.locator("#toolbar").click();
    await session.page.keyboard.press("Control+Alt+M");
    await expect(sidebar.locator("#modal")).toBeVisible();
    await sidebar.locator("#f-title").fill("Half typed");

    const focused = await agent.call("focus_category", { categoryId: PLAN_ID });
    expect(focused.isError).not.toBe(true);
    expect(dataOf<{ shown: boolean; reason: string }>(focused)).toMatchObject({ shown: false, reason: "busy" });
    await expect(sidebar.locator("#category-filter-btn .cs-btn-label")).toHaveText("All Categories");
    await expect(sidebar.locator("#f-title")).toHaveValue("Half typed");

    const added = await agent.call("add_note", { title: "Saved while busy", categoryId: PLAN_ID, revealInSidebar: true });
    expect(added.isError).not.toBe(true);
    expect(Object.keys(dataOf(added))).not.toContain("sidebar");
    await waitForData(session, (d) => d.items.some((n) => n.title === "Saved while busy"));
    await expect(sidebar.locator("#modal")).toBeVisible();
    await expect(sidebar.locator("#f-title")).toHaveValue("Half typed");
    expect(readData(session).items).toHaveLength(2);
  } finally {
    await agent.close();
  }
});

test("a collapsed group is opened to show the revealed note", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: seeded() });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await sidebar.locator(".group-header", { hasText: "Pending" }).click();
    await expect(sidebar.locator(".group-header", { hasText: "Pending" })).toHaveClass(/collapsed/);
    await expect(sidebar.locator(".card")).toHaveCount(0);

    const added = await agent.call("add_note", { title: "Hidden in a group", categoryId: PLAN_ID, revealInSidebar: true });
    expect(added.isError).not.toBe(true);
    await expect(sidebar.locator(".group-header", { hasText: "Pending" })).not.toHaveClass(/collapsed/);
    await expect(sidebar.locator(".card", { hasText: "Hidden in a group" })).toBeVisible();
  } finally {
    await agent.close();
  }
});

test("revealing a note sets a type filter that hides it back to All Types and shows its hidden priority again, leaving other hidden priorities hidden", async ({ launch }) => {
  const port = await freePort();
  const data = seeded();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    // The user looks at another type, with High and Low priorities hidden.
    await sidebar.locator("#type-filter-btn").click();
    await sidebar.locator(`#type-filter-menu .cs-item[data-value="${data.types[1].id}"]`).click();
    await sidebar.locator("#view-options-btn").click();
    const menu = sidebar.locator(".dm-menu");
    await menu.locator('[role="menuitemcheckbox"]', { hasText: "High" }).click();
    await menu.locator('[role="menuitemcheckbox"]', { hasText: "Low" }).click();
    await session.page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    const added = await agent.call("add_note", { title: "High priority step", categoryId: PLAN_ID, typeId: data.types[0].id, priority: "high", revealInSidebar: true });
    expect(added.isError).not.toBe(true);
    await expect(sidebar.locator(".card", { hasText: "High priority step" })).toBeVisible();
    await expect(sidebar.locator("#type-filter-btn .cs-btn-label")).toHaveText("All Types");
    // Only the note's own priority came back: Low is still hidden.
    await sidebar.locator("#view-options-btn").click();
    await expect(menu.locator('[role="menuitemcheckbox"]', { hasText: "High" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.locator('[role="menuitemcheckbox"]', { hasText: "Low" })).toHaveAttribute("aria-checked", "false");
  } finally {
    await agent.close();
  }
});

test("while work is paused, focus_category changes nothing and says why", async ({ launch }) => {
  const port = await freePort();
  const paused = seeded();
  paused.workPauseNote = { text: "Away", updatedAt: "2026-11-01T10:00:00.000Z", paused: true };
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: paused });
  await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    const before = JSON.stringify(readData(session));
    const focused = await agent.call("focus_category", { categoryId: PLAN_ID });
    expect(dataOf<{ shown: boolean; reason: string }>(focused)).toMatchObject({ shown: false, reason: "work-paused" });
    expect(JSON.stringify(readData(session))).toBe(before);
  } finally {
    await agent.close();
  }
});
