/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as path from "node:path";
import type { Page } from "@playwright/test";
import { answerDialog, buildData, dialog, expect, notification, readData, runCommand, showSidebar, test } from "./helpers";

const WARNING = /This note has Markdown that a preview hides or changes/;

/** Every editor tab of a file name (the text editor and the Markdown preview alike). */
function tabsOf(page: Page, fileName: string) {
  return page.locator(`.tabs-container .tab[aria-label*="${fileName}"]`);
}

/** The user's settings.json of a window, as an object. */
function userSettings(userData: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(userData, "User", "settings.json"), "utf8")) as Record<string, unknown>;
}

/** A card shows its View button only when the description does not fit the card, so every description here ends with filler lines. */
const filler = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long description`).join("\n");

const problem = `Shape <type>(<scope>)\nsome text\n---\nOpen C:\\Users\\dev\\(old) folder\\\nnext\n${filler}`;

test("opening a note with problems in the preview shows a warning that names where, and changes nothing", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Has problems", description: problem }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar
    .locator(".card", { hasText: "Has problems" })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Has problems.md")).toHaveCount(1);
  await expect(notification(session.page, WARNING)).toBeVisible();
  await expect(notification(session.page, /Line 1: <type> is hidden/)).toBeVisible();
  await expect(notification(session.page, /Line 3: the text above --- becomes a heading/)).toBeVisible();
  await expect(notification(session.page, /Line 4: a backslash in a path is hidden/)).toBeVisible();

  // The note is the same: the warning never writes it.
  expect(readData(session).items[0].description).toBe(problem);
});

test("showing an open preview again does not warn a second time, and opening it again after closing does", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Twice", description: `<type> here\n${filler}` }]) });
  const sidebar = await showSidebar(session.page);
  const viewBtn = sidebar.locator(".card", { hasText: "Twice" }).locator(".card-view-btn");

  await viewBtn.click({ modifiers: ["Control"] });
  await expect(notification(session.page, WARNING)).toBeVisible();
  await runCommand(session.page, "Notifications: Clear All Notifications");
  await expect(notification(session.page, WARNING)).toHaveCount(0);

  // The tab is open: showing it again is not an opening.
  await viewBtn.click({ modifiers: ["Control"] });
  await session.page.waitForTimeout(1500);
  await expect(notification(session.page, WARNING)).toHaveCount(0);

  // Closed and opened again: a new opening, so it warns again.
  await tabsOf(session.page, "Twice.md").click();
  await session.page.keyboard.press("Control+W");
  await expect(tabsOf(session.page, "Twice.md")).toHaveCount(0);
  await viewBtn.click({ modifiers: ["Control"] });
  await expect(notification(session.page, WARNING)).toBeVisible();
});

test("a note without a problem opens in the preview with no warning", async ({ launch }) => {
  const description = `# Heading\n\nSome \`<type>\` in code\n\n---\n\nC:\\Users\\dev\\Plain\\\n${filler}`;
  const session = await launch({ data: buildData([{ title: "Clean one", description }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar
    .locator(".card", { hasText: "Clean one" })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Clean one.md")).toHaveCount(1);
  await session.page.waitForTimeout(1500);
  await expect(notification(session.page, WARNING)).toHaveCount(0);
});

test("the note form's preview warns about the text in the form", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "From form", description: "plain" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "From form" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-desc").fill("Typed <name> in the form");
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "From form.md")).toHaveCount(1);
  await expect(notification(session.page, WARNING)).toBeVisible();
  await expect(notification(session.page, /Line 1: <name> is hidden/)).toBeVisible();
});

test("Don't show again turns the setting off, and no preview warns afterwards", async ({ launch }) => {
  const session = await launch({
    data: buildData([
      { title: "First", description: `<one> here\n${filler}` },
      { title: "Second", description: `<two> here\n${filler}` },
    ]),
  });
  const sidebar = await showSidebar(session.page);

  await sidebar
    .locator(".card", { hasText: "First" })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  const toast = session.page.locator(".notifications-toasts .notification-list-item", { hasText: "This note has Markdown" });
  await expect(toast).toBeVisible();
  await toast.hover();
  await toast.getByRole("button", { name: "Don't show again" }).click();
  await expect.poll(() => userSettings(session.userData)["mindstream.markdownCheck.warn"]).toBe(false);

  await sidebar
    .locator(".card", { hasText: "Second" })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Second.md")).toHaveCount(1);
  await session.page.waitForTimeout(1500);
  await expect(notification(session.page, /Line 1: <two> is hidden/)).toHaveCount(0);
});

test("the setting off keeps every preview silent from the start", async ({ launch }) => {
  const session = await launch({ settings: { "mindstream.markdownCheck.warn": false }, data: buildData([{ title: "Quiet", description: `<type> here\n${filler}` }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar
    .locator(".card", { hasText: "Quiet" })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Quiet.md")).toHaveCount(1);
  await session.page.waitForTimeout(1500);
  await expect(notification(session.page, WARNING)).toHaveCount(0);
});

test("Export Markdown warns before the save dialog, and Cancel exports nothing", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Export me <type>", description: "plain" }]) });
  await showSidebar(session.page);

  await runCommand(session.page, "MindStream: Export Markdown");
  await session.page.locator(".quick-input-list .monaco-list-row", { hasText: "Everything" }).first().click();
  await expect(dialog(session.page)).toBeVisible();
  await expect(dialog(session.page)).toContainText("1 note has Markdown that a preview hides or changes");
  await expect(dialog(session.page)).toContainText("Export me <type>: title: <type> is hidden");
  await expect(dialog(session.page).locator(".dialog-buttons .monaco-button", { hasText: "Export anyway" })).toBeVisible();
  await answerDialog(session.page, "Cancel");

  await session.page.waitForTimeout(1000);
  expect(fs.existsSync(path.join(session.workspace, "mindstream-notes.md"))).toBe(false);
  expect(readData(session).items[0].title).toBe("Export me <type>");
});
