/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { answerDialog, buildData, dialog, expect, notification, readData, runCommand, seedId, showSidebar, test, waitForData } from "./helpers";

test("Merge matches types and categories by name, takes the newer version of a note, and backs up first", async ({ launch }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-home-"));
  // An export of this same project (its workspaceID) made elsewhere: the same
  // default type and category names, but other type ids. The file holds a copy
  // of the current note (same id) changed later, and one new note.
  const current = buildData([{ title: "Shared note" }]);
  const other = buildData([{ title: "Shared note, changed elsewhere" }, { title: "New from the file" }]);
  other.workspaceID = current.workspaceID;
  other.items[0].updatedAt = "2026-11-20T10:00:00.000Z";
  other.items[1].typeId = other.types[2].id;
  const importFile = path.join(home, "incoming.json");
  fs.writeFileSync(importFile, JSON.stringify(other, null, 2), "utf8");

  const session = await launch({ data: current, home, settings: { "files.simpleDialog.enable": true } });
  const sidebar = await showSidebar(session.page);
  await expect(sidebar.locator(".card", { hasText: "Shared note" })).toBeVisible();

  await runCommand(session.page, "MindStream: Import JSON");
  // The in-window file picker opens on the workspace folder: once it shows that
  // folder, replace the path with the file's and open it.
  const input = session.page.locator(".quick-input-widget .quick-input-box input");
  await expect(input).toHaveValue(new RegExp(path.basename(session.workspace)));
  await input.fill(importFile);
  await expect(input).toHaveValue(importFile);
  await input.press("Enter");

  // One dialog only: it tells what Merge will do, and asks nothing else.
  await expect(dialog(session.page)).toContainText("Merge: adds 1 note, 0 types, and 0 categories; updates 1 note with the newer version from the file");
  await answerDialog(session.page, "Merge");

  await waitForData(session, (data) => data.items.length === 2);
  const data = readData(session);
  // No type or category repeated: the file's ones matched by name.
  expect(data.types.map((t) => t.label)).toEqual(current.types.map((t) => t.label));
  expect(data.categories).toHaveLength(current.categories.length);
  // The note changed later in the file replaced the current one, in place.
  expect(data.items[0].id).toBe(seedId(1));
  expect(data.items[0].title).toBe("Shared note, changed elsewhere");
  expect(data.items.find((it) => it.title === "New from the file")?.typeId).toBe(current.types[2].id);

  // The backup is the data file as it was before the import, byte for byte.
  const backupDir = path.join(home, ".mindstream-notes");
  const backups = fs.readdirSync(backupDir);
  expect(backups).toHaveLength(1);
  expect(backups[0]).toMatch(/\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.mindstream\.data\.json$/);
  expect(JSON.parse(fs.readFileSync(path.join(backupDir, backups[0]), "utf8"))).toEqual(current);
  await expect(notification(session.page, /Updated 1 note with the newer version from the file/)).toBeVisible();

  await expect(sidebar.locator(".card", { hasText: "Shared note, changed elsewhere" })).toBeVisible();
});

test("Merge of a file from another project only adds, with new ids, and the dialog says so first", async ({ launch }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-home-"));
  // Another project's export: the same note id by chance, and another workspaceID.
  const current = buildData([{ title: "Mine" }]);
  const other = buildData([{ title: "Theirs" }]);
  const importFile = path.join(home, "other-project.json");
  fs.writeFileSync(importFile, JSON.stringify(other, null, 2), "utf8");

  const session = await launch({ data: current, home, settings: { "files.simpleDialog.enable": true } });
  const sidebar = await showSidebar(session.page);
  await expect(sidebar.locator(".card", { hasText: "Mine" })).toBeVisible();

  await runCommand(session.page, "MindStream: Import JSON");
  const input = session.page.locator(".quick-input-widget .quick-input-box input");
  await expect(input).toHaveValue(new RegExp(path.basename(session.workspace)));
  await input.fill(importFile);
  await expect(input).toHaveValue(importFile);
  await input.press("Enter");

  await expect(dialog(session.page)).toContainText("This file comes from another project (another workspaceID): Merge adds all its notes as new notes.");
  await expect(dialog(session.page)).toContainText("Merge: adds 1 note, 0 types, and 0 categories");
  await answerDialog(session.page, "Merge");

  await waitForData(session, (data) => data.items.length === 2);
  const data = readData(session);
  expect(data.workspaceID).toBe(current.workspaceID);
  expect(data.items[0]).toMatchObject({ id: seedId(1), title: "Mine" });
  expect(data.items[1].title).toBe("Theirs");
  expect(data.items[1].id).not.toBe(seedId(1));
  expect(data.items[1].typeId).toBe(current.types[0].id);
  await expect(sidebar.locator(".card", { hasText: "Theirs" })).toBeVisible();
});
