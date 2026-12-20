/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import { MAX_NOTE_DESCRIPTION, MAX_NOTE_TITLE } from "../src/noteInput";
import { MAX_WORK_PAUSE_TEXT } from "../src/workPause";
import { buildData, expect, readData, runCommand, showSidebar, test, waitForData } from "./helpers";

// Nothing a user types or pastes is ever cut: a field has no `maxlength`, shows a
// counter near its limit, and the form refuses Save over it.

test("a title over the limit is kept whole, flagged, and refused: nothing is cut or saved", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  const title = "t".repeat(MAX_NOTE_TITLE + 1);
  await sidebar.locator("#f-title").fill(title);

  await expect(sidebar.locator("#f-title")).not.toHaveAttribute("maxlength", /.*/);
  await expect(sidebar.locator("#f-title")).toHaveValue(title);
  await expect(sidebar.locator("#f-title-limit")).toBeVisible();
  await expect(sidebar.locator("#f-title-limit")).toHaveText(`${MAX_NOTE_TITLE + 1} / ${MAX_NOTE_TITLE}`);
  await expect(sidebar.locator("#f-title-limit")).toHaveClass(/over/);
  await expect(sidebar.locator("#f-title")).toHaveAttribute("aria-invalid", "true");

  await sidebar.locator("#modal-save").click();
  await expect(sidebar.locator("#modal")).toBeVisible();
  await expect(sidebar.locator("#modal-save")).toBeEnabled();
  await expect(sidebar.locator("#f-title")).toBeFocused();
  await expect(sidebar.locator("#f-title")).toHaveValue(title);
  // A new project has no data file until the first save: nothing was written.
  expect(fs.existsSync(session.dataFile)).toBe(false);
});

test("shortening a title back to the limit clears the error and lets Save through", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-title").fill("t".repeat(MAX_NOTE_TITLE + 1));
  await expect(sidebar.locator("#f-title")).toHaveAttribute("aria-invalid", "true");

  await sidebar.locator("#f-title").fill("t".repeat(MAX_NOTE_TITLE));
  await expect(sidebar.locator("#f-title-limit")).not.toHaveClass(/over/);
  await expect(sidebar.locator("#f-title")).toHaveAttribute("aria-invalid", "false");

  await sidebar.locator("#modal-save").click();
  await expect(sidebar.locator("#modal")).toBeHidden();
  await waitForData(session, (d) => d.items.some((n) => n.title.length === MAX_NOTE_TITLE));
});

test("the counter stays hidden for a short title and appears from 80% of the limit", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-title").fill("A short title");
  await expect(sidebar.locator("#f-title-limit")).toBeHidden();

  await sidebar.locator("#f-title").fill("t".repeat(Math.ceil(MAX_NOTE_TITLE * 0.8)));
  await expect(sidebar.locator("#f-title-limit")).toBeVisible();
  await expect(sidebar.locator("#f-title-limit")).not.toHaveClass(/over/);
});

test("a description over the limit is kept whole, flagged, and refused", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-title").fill("Long description");
  await sidebar.locator("#f-desc").fill("d".repeat(MAX_NOTE_DESCRIPTION + 1));

  await expect(sidebar.locator("#f-desc")).not.toHaveAttribute("maxlength", /.*/);
  await expect(sidebar.locator("#f-desc-limit")).toBeVisible();
  await expect(sidebar.locator("#f-desc-limit")).toHaveClass(/over/);
  await expect(sidebar.locator("#f-desc")).toHaveAttribute("aria-invalid", "true");

  await sidebar.locator("#modal-save").click();
  await expect(sidebar.locator("#modal")).toBeVisible();
  await expect(sidebar.locator("#f-desc")).toBeFocused();
  expect(await sidebar.locator("#f-desc").inputValue()).toHaveLength(MAX_NOTE_DESCRIPTION + 1);
  expect(fs.existsSync(session.dataFile)).toBe(false);
});

test("a stored description over the limit stops the workspace at once: the place and the rule, never the text, and the file is never cut", async ({ launch }) => {
  const text = JSON.stringify(buildData([{ title: "Edited by hand", description: "d".repeat(MAX_NOTE_DESCRIPTION + 1) }]), null, 2);
  const session = await launch({ rawData: text });
  const sidebar = await showSidebar(session.page);

  const notice = sidebar.locator("#data-file-lock");
  await expect(notice).toBeVisible();
  await expect(sidebar.locator("#list")).toBeHidden();
  await expect(notice).toContainText(`field "description": it is ${MAX_NOTE_DESCRIPTION + 1} characters long; the limit is ${MAX_NOTE_DESCRIPTION}`);
  await expect(notice).not.toContainText("Edited by hand");
  await expect(notice).not.toContainText("dddd");
  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(text);
});

test("a stored description of exactly the limit opens whole; one more character keeps the draft and the stored note", async ({ launch }) => {
  const long = "d".repeat(MAX_NOTE_DESCRIPTION);
  const session = await launch({ data: buildData([{ title: "At the limit", description: long }]) });
  const sidebar = await showSidebar(session.page);
  const before = fs.readFileSync(session.dataFile, "utf8");

  await sidebar.locator(".card", { hasText: "At the limit" }).locator('[data-tooltip="Edit"]').click();
  await expect(sidebar.locator("#modal")).toBeVisible();
  expect(await sidebar.locator("#f-desc").inputValue()).toBe(long);
  await expect(sidebar.locator("#f-desc-limit")).not.toHaveClass(/over/);
  await expect(sidebar.locator("#f-desc")).toHaveAttribute("aria-invalid", "false");

  await sidebar.locator("#f-desc").fill(`${long}d`);
  await expect(sidebar.locator("#f-desc-limit")).toHaveClass(/over/);
  await sidebar.locator("#modal-save").click();
  await expect(sidebar.locator("#modal")).toBeVisible();
  await expect(sidebar.locator("#f-desc")).toBeFocused();
  expect(await sidebar.locator("#f-desc").inputValue()).toHaveLength(MAX_NOTE_DESCRIPTION + 1);
  expect(fs.readFileSync(session.dataFile, "utf8")).toBe(before);
  expect(readData(session).items[0].description).toBe(long);
});

test("a Work Pause note over the limit is kept whole, flagged, and refused", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "A note" }]) });
  const sidebar = await showSidebar(session.page);

  await runCommand(session.page, "MindStream: Pause work and show note");
  const text = "w".repeat(MAX_WORK_PAUSE_TEXT + 1);
  await sidebar.locator("#work-pause-input").fill(text);

  await expect(sidebar.locator("#work-pause-input")).not.toHaveAttribute("maxlength", /.*/);
  await expect(sidebar.locator("#work-pause-input")).toHaveValue(text);
  await expect(sidebar.locator("#work-pause-limit")).toBeVisible();
  await expect(sidebar.locator("#work-pause-limit")).toHaveText("10,001 / 10,000");
  await expect(sidebar.locator("#work-pause-limit")).toHaveClass(/over/);
  await expect(sidebar.locator("#work-pause-input")).toHaveAttribute("aria-invalid", "true");

  await sidebar.locator("#work-pause-save").click();
  await expect(sidebar.locator("#work-pause-input")).toBeVisible();
  await expect(sidebar.locator("#work-pause-input")).toBeFocused();
  await expect(sidebar.locator("#work-pause-input")).toHaveValue(text);
  await expect(sidebar.locator("body")).not.toHaveClass(/work-pause-locked/);
  expect(readData(session).workPauseNote).toBeUndefined();
});

test("a Work Pause note of exactly the limit saves whole and pauses", async ({ launch }) => {
  const session = await launch({ data: buildData([{ title: "A note" }]) });
  const sidebar = await showSidebar(session.page);

  await runCommand(session.page, "MindStream: Pause work and show note");
  await sidebar.locator("#work-pause-input").fill("w".repeat(MAX_WORK_PAUSE_TEXT));
  await sidebar.locator("#work-pause-save").click();

  await expect(sidebar.locator("body")).toHaveClass(/work-pause-locked/);
  await waitForData(session, (d) => d.workPauseNote?.paused === true);
  expect(readData(session).workPauseNote?.text).toHaveLength(MAX_WORK_PAUSE_TEXT);
});
