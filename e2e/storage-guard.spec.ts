/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import { GENERAL_CATEGORY_ID } from "../src/models";
import type { Frame, Locator } from "@playwright/test";
import { Session, buildData, expect, expectCommandHidden, notification, readData, runCommand, showSidebar, test, waitForData } from "./helpers";

const BROKEN = '{"items": [ {"title": "my notes"'; // a truncated file

/** The page is the notice alone, and nothing that uses the notes can be reached. */
async function expectStopped(session: Session, sidebar: Frame): Promise<Locator> {
  const notice = sidebar.locator("#data-file-lock");
  await expect(notice).toBeVisible();
  for (const hidden of ["#toolbar", "#list", "#empty", ".empty-create-btn"]) {
    await expect(sidebar.locator(hidden)).toBeHidden();
  }
  await expect(session.page.locator('.part.sidebar .title-actions .action-label[aria-label^="Quick Note"]')).toHaveCount(0);
  return notice;
}

test("a broken data file stops the workspace: only the notice, with the place and no file text, and the file is never overwritten", async ({ launch }) => {
  const session = await launch({ rawData: BROKEN });
  const sidebar = await showSidebar(session.page);

  await expect(notification(session.page, /not valid/)).toBeVisible();
  await expect(notification(session.page, /Saving is turned off/)).toBeVisible();

  const notice = await expectStopped(session, sidebar);
  await expect(notice.locator(".data-file-lock-title")).toContainText("is not valid");
  await expect(notice).toContainText("it is not valid JSON");
  await expect(notice).not.toContainText("my notes");
  await expect(notice.locator(".data-file-lock-options li")).toHaveCount(2);
  await expect(notice.locator(".data-file-lock-help")).toHaveAttribute(
    "href",
    "https://github.com/Abdulla-Aldosari/MindStream/blob/main/docs/faqs.md#mindstream-stopped-the-data-file-is-not-valid"
  );
  await expectCommandHidden(session.page, "MindStream: Quick Note");
  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(BROKEN);
  expect(fs.existsSync(`${session.dataFile}.tmp`)).toBe(false);
});

test("fixing the file clears the stop by itself and a note can then be saved", async ({ launch }) => {
  const session = await launch({ rawData: BROKEN });
  const sidebar = await showSidebar(session.page);
  await expectStopped(session, sidebar);

  fs.writeFileSync(session.dataFile, JSON.stringify(buildData([{ title: "Recovered note" }]), null, 2), "utf8");
  await expect(notification(session.page, /Saving is back on/)).toBeVisible();
  await expect(sidebar.locator("#data-file-lock")).toBeHidden({ timeout: 30_000 });
  await expect(sidebar.locator(".card", { hasText: "Recovered note" })).toBeVisible();

  await runCommand(session.page, "MindStream: Quick Note");
  await expect(sidebar.locator("#modal")).toBeVisible();
  await sidebar.locator("#f-title").fill("Saved after the fix");
  await sidebar.locator("#modal-save").click();

  await expect(sidebar.locator("#modal")).toBeHidden();
  await waitForData(session, (d) => d.items.some((n) => n.title === "Saved after the fix"));
  expect(readData(session).items.map((n) => n.title)).toEqual(["Recovered note", "Saved after the fix"]);
});

test("deleting a broken file clears the stop", async ({ launch }) => {
  const session = await launch({ rawData: BROKEN });
  const sidebar = await showSidebar(session.page);
  await expectStopped(session, sidebar);

  fs.rmSync(session.dataFile);

  await expect(notification(session.page, /Saving is back on/)).toBeVisible();
  await expect(sidebar.locator("#data-file-lock")).toBeHidden({ timeout: 30_000 });
});

const NEWER = JSON.stringify({ ...buildData([{ title: "From the future" }]), version: 2, futureKey: { a: 1 } }, null, 2);

test("a data file written by a newer version shows only a notice, hides every action, and is never overwritten", async ({ launch }) => {
  const session = await launch({ rawData: NEWER });
  const sidebar = await showSidebar(session.page);

  await expect(notification(session.page, /newer version of MindStream/)).toBeVisible();
  await expect(notification(session.page, /Saving is turned off/)).toBeVisible();

  // The page is the notice alone: the version, the two ways out, and an absolute link to the FAQ.
  const notice = sidebar.locator("#data-file-lock");
  await expect(notice).toBeVisible();
  await expect(notice.locator(".data-file-lock-title")).toContainText("v2");
  await expect(notice.locator(".data-file-lock-options li")).toHaveCount(2);
  await expect(notice.locator(".data-file-lock-options")).toContainText("move the file to a safe place");
  await expect(notice.locator(".data-file-lock-help")).toHaveAttribute(
    "href",
    "https://github.com/Abdulla-Aldosari/MindStream/blob/main/docs/faqs.md#the-data-file-is-from-a-newer-version-of-mindstream"
  );
  for (const hidden of ["#toolbar", "#list", "#empty", ".empty-create-btn"]) {
    await expect(sidebar.locator(hidden)).toBeHidden();
  }

  // No title bar button and no More menu: nothing that uses the notes can be reached.
  await expect(session.page.locator('.part.sidebar .title-actions .action-label[aria-label="More"]')).toHaveCount(0);
  await expect(session.page.locator('.part.sidebar .title-actions .action-label[aria-label^="Quick Note"]')).toHaveCount(0);
  await expectCommandHidden(session.page, "MindStream: Quick Note");

  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(NEWER);
  expect(fs.existsSync(`${session.dataFile}.tmp`)).toBe(false);
});

test("moving the newer file away brings the sidebar back with no reload, and a note can be saved", async ({ launch }) => {
  const session = await launch({ rawData: NEWER });
  const sidebar = await showSidebar(session.page);
  await expect(sidebar.locator("#data-file-lock")).toBeVisible();

  fs.renameSync(session.dataFile, `${session.dataFile}.saved`);
  await expect(sidebar.locator("#data-file-lock")).toBeHidden({ timeout: 30_000 });
  await expect(sidebar.locator("#toolbar")).toBeVisible();

  await runCommand(session.page, "MindStream: Quick Note");
  await sidebar.locator("#f-title").fill("A new start");
  await sidebar.locator("#modal-save").click();
  await expect(sidebar.locator("#modal")).toBeHidden();
  await waitForData(session, (d) => d.version === 1 && d.items.some((n) => n.title === "A new start"));
  // The newer file was moved aside, never touched.
  expect(fs.readFileSync(`${session.dataFile}.saved`, "utf8")).toBe(NEWER);
});

test("a note with an unknown status stops the workspace, naming the place and the rule but never the title or the value", async ({ launch }) => {
  const data = buildData([{ title: "Odd status note" }]);
  (data.items[0] as unknown as { status: string }).status = "done";
  const odd = JSON.stringify(data, null, 2);
  const session = await launch({ rawData: odd });
  const sidebar = await showSidebar(session.page);

  const notice = await expectStopped(session, sidebar);
  await expect(notice).toContainText(`note 1 in "items" (ID "${data.items[0].id}"), field "status"`);
  await expect(notice).not.toContainText("Odd status note");
  await expect(notice).not.toContainText("done");
  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(odd);
});

test("a note with 41 tasks stops the workspace with the count and the limit, and nothing is cut", async ({ launch }) => {
  const tasks = Array.from({ length: 41 }, (_, i) => ({ title: `Step ${i + 1}`, completed: false }));
  const data = buildData([{ title: "Long checklist", tasks }]);
  const text = JSON.stringify(data, null, 2);
  const session = await launch({ rawData: text });
  const sidebar = await showSidebar(session.page);

  const notice = await expectStopped(session, sidebar);
  await expect(notice).toContainText('field "tasks": it holds 41 tasks; the limit is 40');
  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(text);
});

test("an empty data file is a new project: a note can be saved", async ({ launch }) => {
  const session = await launch({ rawData: "" });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-title").fill("First note in an empty file");
  await sidebar.locator("#modal-save").click();

  await expect(sidebar.locator("#modal")).toBeHidden();
  await waitForData(session, (d) => d.items.length === 1);
  expect(readData(session).items[0].title).toBe("First note in an empty file");
});

test("a data file with no types gets the default types back: a note can be saved", async ({ launch }) => {
  const emptyTypes = {
    version: 1,
    types: [],
    categories: [{ id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "2026-11-01T10:00:00.000Z" }],
    items: [],
  };
  const session = await launch({ rawData: JSON.stringify(emptyTypes, null, 2) });
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await expect(sidebar.locator("#f-type-btn .cs-btn-label")).toHaveText("General");
  await sidebar.locator("#f-title").fill("Saved with restored types");
  await sidebar.locator("#modal-save").click();

  await expect(sidebar.locator("#modal")).toBeHidden();
  await waitForData(session, (d) => d.items.length === 1 && d.types.length > 0);
  const data = readData(session);
  expect(data.items[0].title).toBe("Saved with restored types");
  expect(data.types.some((t) => t.id === data.items[0].typeId)).toBe(true);
});
