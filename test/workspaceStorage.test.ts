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
import type { WorkspaceFolder } from "vscode";
import { createWorkspaceStorage } from "../src/workspaceStorage";
import { GENERAL_CATEGORY_ID } from "../src/models";
import { withCheckCharacter } from "../src/ids";

function fakeFolder(fsPath: string): WorkspaceFolder {
  return { uri: { fsPath } } as unknown as WorkspaceFolder;
}

describe("createWorkspaceStorage", () => {
  it("returns null when no workspace folder is open", () => {
    assert.strictEqual(createWorkspaceStorage(undefined), null);
  });

  it("binds a StorageService to the workspace folder and persists data", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-ws-test-"));
    try {
      const storage = createWorkspaceStorage(fakeFolder(dir));
      assert.ok(storage);
      assert.strictEqual(storage!.getData().categories[0].id, GENERAL_CATEGORY_ID);

      const data = storage!.getData();
      data.items.push({
        id: withCheckCharacter("n0000n1"),
        typeId: withCheckCharacter("type001"),
        categoryId: GENERAL_CATEGORY_ID,
        title: "Hello",
        status: "pending",
        archived: false,
        createdAt: "2020-01-01T00:00:00.000Z",
        updatedAt: "2020-01-01T00:00:00.000Z",
        rev: 1,
      });
      storage!.saveData(data);

      const reloaded = createWorkspaceStorage(fakeFolder(dir));
      assert.strictEqual(reloaded!.getData().items.length, 1);
      assert.strictEqual(reloaded!.getData().items[0].title, "Hello");
      assert.ok(fs.existsSync(path.join(dir, ".vscode", "mindstream.data.json")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
