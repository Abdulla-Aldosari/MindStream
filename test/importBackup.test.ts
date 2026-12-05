/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { backupFileName, backupStamp, createImportBackup, removeImportBackup, safeWorkspaceName } from "../src/importBackup";
import { createEmptyData } from "../src/storage";

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-backup-unit-"));
}

describe("importBackup", () => {
  const date = new Date(2026, 0, 5, 7, 8, 9);

  it("stamps the local time as yyyy-MM-dd-HH-mm-ss", () => {
    assert.strictEqual(backupStamp(date), "2026-01-05-07-08-09");
  });

  it("names the file after the workspace folder", () => {
    assert.strictEqual(backupFileName(path.join(os.tmpdir(), "My Project"), date), "My Project.2026-01-05-07-08-09.mindstream.data.json");
    assert.strictEqual(backupFileName("/x/app", date, 3), "app.2026-01-05-07-08-09-3.mindstream.data.json");
  });

  it("replaces characters a file name cannot hold, and never returns an empty name", () => {
    assert.strictEqual(safeWorkspaceName("/x/a:b*c?d\u0001e"), "a_b_c_d_e");
    assert.strictEqual(safeWorkspaceName(path.parse(process.cwd()).root), "workspace");
  });

  it("copies the data file byte for byte, creating the folder", () => {
    const dir = tmpDir();
    const dataFile = path.join(dir, "data.json");
    fs.writeFileSync(dataFile, '{ "kept": "exactly" }\n', "utf8");
    const backupDir = path.join(dir, "nested", "backups");

    const file = createImportBackup({ backupDir, workspaceDir: "/x/app", dataFile, data: createEmptyData(), now: date });

    assert.strictEqual(path.dirname(file), backupDir);
    assert.strictEqual(fs.readFileSync(file, "utf8"), '{ "kept": "exactly" }\n');
  });

  it("writes the data in memory when there is no data file", () => {
    const dir = tmpDir();
    const data = createEmptyData();
    const file = createImportBackup({ backupDir: dir, workspaceDir: "/x/app", dataFile: path.join(dir, "missing.json"), data, now: date });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")), data);
  });

  it("never overwrites an earlier backup made in the same second", () => {
    const dir = tmpDir();
    const request = { backupDir: dir, workspaceDir: "/x/app", dataFile: path.join(dir, "missing.json"), data: createEmptyData(), now: date };
    const first = createImportBackup(request);
    const second = createImportBackup(request);
    assert.notStrictEqual(first, second);
    assert.ok(second.endsWith("-2.mindstream.data.json"));
    assert.strictEqual(fs.readdirSync(dir).length, 2);
  });

  it("removes a backup without throwing, even when it is already gone", () => {
    const dir = tmpDir();
    const file = createImportBackup({ backupDir: dir, workspaceDir: "/x/app", dataFile: "", data: createEmptyData(), now: date });
    removeImportBackup(file);
    removeImportBackup(file);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  });
});
