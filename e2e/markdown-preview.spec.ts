/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import type { Page } from "@playwright/test";
import { buildData, expect, notification, readData, runCommand, showSidebar, test, waitForData } from "./helpers";

/** Every editor tab of a file name (the text editor and the Markdown preview alike). */
function tabsOf(page: Page, fileName: string) {
  return page.locator(`.tabs-container .tab[aria-label*="${fileName}"]`);
}

/** A button of the active editor's title bar, by its label. */
function titleAction(page: Page, label: string) {
  return page.locator(`.editor-group-container.active .editor-actions .action-label[aria-label^="${label}"]`).first();
}

/** The text shown by every open Markdown preview (its page lives in a nested webview frame). */
async function previewTexts(page: Page): Promise<string[]> {
  const texts: string[] = [];
  for (const frame of page.frames()) {
    const body = frame.locator(".markdown-body");
    if ((await body.count().catch(() => 0)) > 0) {
      texts.push(
        await body
          .first()
          .innerText()
          .catch(() => "")
      );
    }
  }
  return texts;
}

async function expectPreviewShows(page: Page, text: string): Promise<void> {
  await expect.poll(async () => (await previewTexts(page)).some((t) => t.includes(text))).toBe(true);
}

/** Replaces the text of the first text editor and saves it. */
async function typeInTextTab(page: Page, text: string): Promise<void> {
  await page.locator(".editor-instance .monaco-editor").first().click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(text);
  await page.keyboard.press("Control+S");
}

const longText = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a very long description`).join("\n");

test("Open as Preview keeps the description locked, and Reopen as source file edits the same draft", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Swap view", description: "# Start" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "Swap view" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-desc-external").click();
  await expect(tabsOf(session.page, "Swap view.md")).toHaveCount(1);

  // VS Code's own button replaces the text tab with the Markdown preview.
  await titleAction(session.page, "Open as Preview").click();
  await expect(titleAction(session.page, "Reopen as source file")).toBeVisible();
  await expect(tabsOf(session.page, "Swap view.md")).toHaveCount(1);
  await expect(sidebar.locator("#f-desc")).toHaveJSProperty("readOnly", true);
  await expect(sidebar.locator("#f-desc-external")).toHaveAttribute("aria-pressed", "true");

  // Back to the text editor: the same draft, still writable, still feeding the form.
  await titleAction(session.page, "Reopen as source file").click();
  await expect(titleAction(session.page, "Open as Preview")).toBeVisible();
  await typeInTextTab(session.page, "# Edited after the preview");
  await expect(sidebar.locator("#f-desc")).toHaveValue("# Edited after the preview");
  await expect(tabsOf(session.page, "Swap view.md")).not.toHaveClass(/dirty/);
  await expect(notification(session.page, /Failed to save/)).toHaveCount(0);

  // Closing the last tab of the draft unlocks the field with the latest text.
  await runCommand(session.page, "View: Close Editor");
  await expect(tabsOf(session.page, "Swap view.md")).toHaveCount(0);
  await expect(sidebar.locator("#f-desc")).toHaveJSProperty("readOnly", false);
  await expect(sidebar.locator("#f-desc")).toHaveValue("# Edited after the preview");
  expect(readData(session).items[0].description).toBe("# Start");
});

test("Ctrl+Click on the editor button opens the Markdown preview; closing the note closes it", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Preview first", description: "# Heading\n\nSome **bold** text" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "Preview first" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await expect(sidebar.locator("#f-desc-external")).toHaveAttribute("data-tooltip-footer", "Ctrl+Click: open in the Markdown preview");
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });

  await expect(tabsOf(session.page, "Preview first.md")).toHaveCount(1);
  await expect(titleAction(session.page, "Reopen as source file")).toBeVisible();
  await expectPreviewShows(session.page, "Heading");
  await expect(sidebar.locator("#f-desc")).toHaveJSProperty("readOnly", true);

  // A plain click opens the text tab too; Ctrl+Click again only shows the open preview.
  await sidebar.locator("#f-desc-external").click();
  await expect(tabsOf(session.page, "Preview first.md")).toHaveCount(2);
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Preview first.md")).toHaveCount(2);

  // Cancel with nothing changed: the form closes and takes both tabs with it.
  await sidebar.locator("#modal-cancel").click();
  await expect(sidebar.locator("#modal")).toBeHidden();
  await expect(tabsOf(session.page, "Preview first.md")).toHaveCount(0);
});

test("Ctrl+Click with the text tab open shows the preview beside it, following the typing", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Side by side", description: "# One" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "Side by side" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-desc-external").click();
  await expect(tabsOf(session.page, "Side by side.md")).toHaveCount(1);
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });

  await expect(tabsOf(session.page, "Side by side.md")).toHaveCount(2);
  await expect(session.page.locator(".editor-group-container")).toHaveCount(2);
  await expectPreviewShows(session.page, "One");

  await typeInTextTab(session.page, "# Two");
  await expect(sidebar.locator("#f-desc")).toHaveValue("# Two");
  await expectPreviewShows(session.page, "Two");
});

test("Ctrl+Click with an empty description does nothing, and the tooltip says why", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Nothing yet" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "Nothing yet" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await expect(sidebar.locator("#f-desc-external")).toHaveAttribute("data-tooltip-footer", /description is empty/);
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });
  await session.page.waitForTimeout(1000);
  await expect(tabsOf(session.page, "Nothing yet.md")).toHaveCount(0);
  await expect(sidebar.locator("#f-desc")).toHaveJSProperty("readOnly", false);

  // Typing a description makes Ctrl+Click available.
  await sidebar.locator("#f-desc").fill("# Now something");
  await expect(sidebar.locator("#f-desc-external")).toHaveAttribute("data-tooltip-footer", "Ctrl+Click: open in the Markdown preview");
});

test("Ctrl+Click on a card's View button opens a read-only preview that follows the note", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Long plan", description: longText }]) });
  const sidebar = await showSidebar(session.page);

  const viewBtn = sidebar.locator(".card", { hasText: "Long plan" }).locator(".card-view-btn");
  await expect(viewBtn).toBeVisible();
  await expect(viewBtn).toHaveAttribute("data-tooltip-footer", "Ctrl+Click: open in the Markdown preview");
  await viewBtn.click({ modifiers: ["Control"] });

  await expect(tabsOf(session.page, "Long plan.md")).toHaveCount(1);
  await expect(sidebar.locator("#view-modal")).toBeHidden();
  await expectPreviewShows(session.page, "Line 40 of a very long description");

  // A saved change to the note reaches the open preview.
  await sidebar.locator(".card", { hasText: "Long plan" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-desc").fill(`${longText}\nAdded at the end`);
  await sidebar.locator("#modal-save").click();
  await waitForData(session, (d) => d.items[0].description?.endsWith("Added at the end") === true);
  await expectPreviewShows(session.page, "Added at the end");

  // Its source view is read-only: typing changes nothing and nothing is saved.
  await tabsOf(session.page, "Long plan.md").first().click();
  await titleAction(session.page, "Reopen as source file").click();
  await session.page.locator(".editor-instance .monaco-editor").first().click();
  await session.page.keyboard.insertText("typed");
  await expect(tabsOf(session.page, "Long plan.md")).not.toHaveClass(/dirty/);
  expect(readData(session).items[0].description?.includes("typed")).toBe(false);
});

test("the viewer's Open in Markdown preview is disabled without a description, and pausing work closes previews", async ({ launch }) => {
  const data = buildData([{ title: "Empty one" }, { title: "Full one", description: "# Full" }]);
  data.workPauseNote = { text: "Back soon.", updatedAt: "2026-11-01T10:00:00.000Z", paused: false };
  const session = await launch({ data });
  const sidebar = await showSidebar(session.page);
  const option = sidebar.locator('#viewer-options-menu .cs-item[data-action="open-preview"]');

  await sidebar.locator(".card", { hasText: "Empty one" }).dblclick();
  await sidebar.locator("#viewer-option-btn").click();
  await expect(option).toBeVisible();
  await expect(option).toHaveAttribute("aria-disabled", "true");
  // Playwright never clicks an aria-disabled element by itself; a user still can.
  await option.click({ force: true });
  // Disabled: the menu stays open and nothing opens.
  await expect(option).toBeVisible();
  await expect(tabsOf(session.page, "Empty one.md")).toHaveCount(0);
  await sidebar.locator("#viewer-option-btn").click();
  await sidebar.locator("#view-close-btn").click();

  await sidebar.locator(".card", { hasText: "Full one" }).dblclick();
  await sidebar.locator("#viewer-option-btn").click();
  await expect(option).toHaveAttribute("aria-disabled", "false");
  await option.click();
  await expect(tabsOf(session.page, "Full one.md")).toHaveCount(1);
  await expectPreviewShows(session.page, "Full");

  await sidebar.locator("#view-close-btn").click();
  await runCommand(session.page, "MindStream: Pause work and show note");
  await sidebar.locator("#work-pause-save").click();
  await expect(sidebar.locator("body")).toHaveClass(/work-pause-locked/);
  await expect(tabsOf(session.page, "Full one.md")).toHaveCount(0);
});

test("a card's View button is marked while its note is open in the preview, and follows the tabs", async ({ launch }) => {
  const session = await launch({
    data: buildData([
      { title: "First long", description: longText },
      { title: "Second long", description: longText },
    ]),
  });
  const sidebar = await showSidebar(session.page);
  const viewBtn = (title: string) => sidebar.locator(".card", { hasText: title }).locator(".card-view-btn");

  await expect(viewBtn("First long")).toBeVisible();
  await expect(viewBtn("First long")).not.toHaveClass(/preview-open/);

  // Open the first, then the second: each button is marked while its own tab is open.
  await viewBtn("First long").click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "First long.md")).toHaveCount(1);
  await expect(viewBtn("First long")).toHaveClass(/preview-open/);
  await expect(viewBtn("First long")).toHaveAttribute("aria-pressed", "true");
  await expect(viewBtn("Second long")).not.toHaveClass(/preview-open/);

  await viewBtn("Second long").click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Second long.md")).toHaveCount(1);
  await expect(viewBtn("Second long")).toHaveClass(/preview-open/);
  await expect(viewBtn("First long")).toHaveClass(/preview-open/);

  // Closing the second tab clears only its mark.
  await tabsOf(session.page, "Second long.md").click();
  await session.page.keyboard.press("Control+W");
  await expect(tabsOf(session.page, "Second long.md")).toHaveCount(0);
  await expect(viewBtn("Second long")).not.toHaveClass(/preview-open/);
  await expect(tabsOf(session.page, "First long.md")).toHaveCount(1);
  await expect(viewBtn("First long")).toHaveClass(/preview-open/);
  await expect(viewBtn("Second long")).toHaveAttribute("aria-pressed", "false");

  // The mark survives a redraw of the list (a note changes), and ends with the last tab.
  await sidebar.locator(".card", { hasText: "Second long" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-title").fill("Second renamed");
  await sidebar.locator("#modal-save").click();
  await expect(viewBtn("Second renamed")).toBeVisible();
  await expect(viewBtn("First long")).toHaveClass(/preview-open/);

  await tabsOf(session.page, "First long.md").click();
  await session.page.keyboard.press("Control+W");
  await expect(tabsOf(session.page, "First long.md")).toHaveCount(0);
  await expect(viewBtn("First long")).not.toHaveClass(/preview-open/);
});
