/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as path from "node:path";
import type { Page } from "@playwright/test";
import { buildData, expect, readData, runCommand, showSidebar, test, type Session } from "./helpers";

/** Every editor tab of a file name (the text editor and the Markdown preview alike). */
function tabsOf(page: Page, fileName: string) {
  return page.locator(`.tabs-container .tab[aria-label*="${fileName}"]`);
}

/** Rewrites the user's settings.json of a running window (VS Code watches it). */
function writeUserSetting(session: Session, key: string, value: unknown): void {
  const file = path.join(session.userData, "User", "settings.json");
  const settings = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  settings[key] = value;
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), "utf8");
}

/** The text of every open Markdown preview (each page lives in a nested webview frame). A `<br>` reads as a new line. */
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

/** Waits until an open preview shows `first` and `second`, on two lines (`split`) or run together on one. */
async function expectLines(page: Page, first: string, second: string, split: boolean): Promise<void> {
  const joined = new RegExp(`${first} ${second}`);
  const apart = new RegExp(`${first}\\s*\\n\\s*${second}`);
  await expect.poll(async () => (await previewTexts(page)).some((t) => (split ? apart.test(t) : joined.test(t)))).toBe(true);
}

/** A card shows its View button only when the description does not fit the card. */
const filler = Array.from({ length: 40 }, (_, i) => `Filler ${i + 1} of a long description`).join("\n");
const description = `First note line\nSecond note line\n\n${filler}`;

async function openCardPreview(page: Page, title: string): Promise<void> {
  const sidebar = await showSidebar(page);
  await sidebar
    .locator(".card", { hasText: title })
    .locator(".card-view-btn")
    .click({ modifiers: ["Control"] });
  await expect(tabsOf(page, `${title}.md`)).toHaveCount(1);
}

test("a note's preview keeps each line on its own line, and a workspace Markdown file keeps VS Code's rule", async ({ launch }) => {
  const session = await launch({
    data: buildData([{ title: "Lines kept", description }]),
    files: { "plain.md": ["First file line", "Second file line"] },
  });

  await openCardPreview(session.page, "Lines kept");
  await expectLines(session.page, "First note line", "Second note line", true);

  // The same window, a Markdown file of the project: its lines still run together.
  await session.page.keyboard.press("Control+P");
  await session.page.locator(".quick-input-widget .quick-input-box input").fill("plain.md");
  await session.page.locator(".quick-input-list .quick-input-list-entry", { hasText: "plain.md" }).first().waitFor();
  await session.page.keyboard.press("Enter");
  await expect(tabsOf(session.page, "plain.md")).toHaveCount(1);
  await runCommand(session.page, "Markdown: Open Preview");
  await expectLines(session.page, "First file line", "Second file line", false);

  // Only the HTML of the preview changes: the stored text and the file are as written.
  expect(readData(session).items[0].description).toBe(description);
  expect(fs.readFileSync(path.join(session.workspace, "plain.md"), "utf8")).toBe("First file line\nSecond file line");
});

test("the note form's preview of the description keeps each line too", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Form lines", description: "start" }]) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".card", { hasText: "Form lines" }).dblclick();
  await sidebar.locator("#view-edit").click();
  await sidebar.locator("#f-desc").fill("Typed first line\nTyped second line");
  await sidebar.locator("#f-desc-external").click({ modifiers: ["Control"] });
  await expect(tabsOf(session.page, "Form lines.md")).toHaveCount(1);
  await expectLines(session.page, "Typed first line", "Typed second line", true);
  await expect(sidebar.locator("#f-desc")).toHaveValue("Typed first line\nTyped second line");
});

test("with the setting off a note's lines run together, as in any Markdown file", async ({ launch }) => {
  const session = await launch({ settings: { "mindstream.markdownPreview.lineBreaks": false }, data: buildData([{ title: "Lines off", description }]) });

  await openCardPreview(session.page, "Lines off");
  await expectLines(session.page, "First note line", "Second note line", false);
});

test("changing the setting redraws an open preview at once", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "Lines live", description }]) });

  await openCardPreview(session.page, "Lines live");
  await expectLines(session.page, "First note line", "Second note line", true);

  writeUserSetting(session, "mindstream.markdownPreview.lineBreaks", false);
  await expectLines(session.page, "First note line", "Second note line", false);

  writeUserSetting(session, "mindstream.markdownPreview.lineBreaks", true);
  await expectLines(session.page, "First note line", "Second note line", true);
  await expect(tabsOf(session.page, "Lines live.md")).toHaveCount(1);
});
