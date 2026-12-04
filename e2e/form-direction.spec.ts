/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, showSidebar, test, type Session } from "./helpers";

// A direction the user switches by hand (Ctrl+Shift in the field) lasts as long as the
// note form is open. A state message from the host (an emoji recorded, a resized field,
// an agent's change) must not put the setting's direction back.

// Runs in the page, where the field is an element; the e2e project has no DOM types.
const SET_RTL = (el: { setAttribute(name: string, value: string): void }) => el.setAttribute("dir", "rtl");

/** Rewrites the user's settings.json of a running window (VS Code watches it). */
function writeUserSetting(session: Session, key: string, value: unknown): void {
  const file = path.join(session.userData, "User", "settings.json");
  const settings = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  settings[key] = value;
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), "utf8");
}

test("a direction switched by hand in the description stays after an emoji is inserted", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "ltr");
  await sidebar.locator("#f-desc").evaluate(SET_RTL);

  await sidebar.locator("#emoji-hint").click();
  await sidebar.locator("#emoji-grid .emoji-pick").first().click();
  await expect(sidebar.locator("#emoji-picker")).toBeHidden();
  // The host answers the emoji with a state message: wait for the recent list it carries.
  await sidebar.locator("#emoji-hint").click();
  await expect(sidebar.locator("#emoji-recents-grid .emoji-pick")).toHaveCount(1);

  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "rtl");
});

test("a direction switched by hand stays after the description field is resized", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-desc").evaluate(SET_RTL);
  await sidebar.locator("#f-title").evaluate(SET_RTL);

  // A drag on the handle ends in `setDescriptionHeight`; the observer sends it for any new height.
  await sidebar.locator("#f-desc").evaluate((el) => el.style.setProperty("--desc-height", "300px"));
  await expect.poll(() => sidebar.locator("#f-desc").evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBeGreaterThan(250);
  // Another state message afterwards, so the host's answer to the resize has certainly arrived.
  await sidebar.locator("#emoji-hint").click();
  await sidebar.locator("#emoji-grid .emoji-pick").first().click();
  await sidebar.locator("#emoji-hint").click();
  await expect(sidebar.locator("#emoji-recents-grid .emoji-pick")).toHaveCount(1);

  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "rtl");
  await expect(sidebar.locator("#f-title")).toHaveAttribute("dir", "rtl");
});

test("a new form starts from the setting again, not from the last hand-made direction", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await sidebar.locator("#f-desc").evaluate(SET_RTL);
  await sidebar.locator("#modal-cancel").click();
  await expect(sidebar.locator("#modal")).toBeHidden();

  await sidebar.locator(".empty-create-btn").click();
  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "ltr");
  await expect(sidebar.locator("#f-title")).toHaveAttribute("dir", "ltr");
});

test("changing the direction setting while the form is open applies it", async ({ launch }) => {
  const session = await launch();
  const sidebar = await showSidebar(session.page);

  await sidebar.locator(".empty-create-btn").click();
  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "ltr");

  writeUserSetting(session, "mindstream.ui.direction", "rtl");

  await expect(sidebar.locator("#f-desc")).toHaveAttribute("dir", "rtl");
  await expect(sidebar.locator("#f-title")).toHaveAttribute("dir", "rtl");
});
