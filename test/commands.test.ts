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
import { createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { GENERAL_CATEGORY_ID } from "../src/models";
import { CommandsDeps, UriLike, exportJson, exportMarkdown, exportWeeklyReport, importJson, requireWorkspace } from "../src/commands";
import { BLOCKED, InMemoryStorage } from "./helpers";

class FakeDeps implements CommandsDeps {
  workspacePath = "/fake/ws";
  importBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-backup-test-"));
  saveUri: UriLike | undefined;
  openUris: UriLike[] | undefined;
  warningResult: string | undefined;
  infos: string[] = [];
  errors: string[] = [];
  executed: string[] = [];
  warningMessages: string[] = [];
  lastDefaultUri: UriLike | undefined;

  joinPath(basePath: string, fileName: string): UriLike {
    return { fsPath: path.join(basePath, fileName) };
  }

  async showSaveDialog(defaultUri: UriLike | undefined): Promise<UriLike | undefined> {
    this.lastDefaultUri = defaultUri;
    return this.saveUri;
  }

  async showOpenDialog(): Promise<UriLike[] | undefined> {
    return this.openUris;
  }

  async showWarningMessage(message: string): Promise<string | undefined> {
    this.warningMessages.push(message);
    return this.warningResult;
  }

  backups(): string[] {
    return fs.readdirSync(this.importBackupDir);
  }

  async showInformationMessage(message: string): Promise<unknown> {
    this.infos.push(message);
    return undefined;
  }

  async showErrorMessage(message: string): Promise<unknown> {
    this.errors.push(message);
    return undefined;
  }

  async executeCommand(command: string): Promise<unknown> {
    this.executed.push(command);
    return undefined;
  }
}

function tmpFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-cmd-test-"));
  return path.join(dir, name);
}

describe("requireWorkspace", () => {
  it("executes the open-folder command when the user picks Open Folder", async () => {
    const deps = new FakeDeps();
    deps.warningResult = "Open Folder";
    await requireWorkspace(deps);
    assert.deepStrictEqual(deps.executed, ["vscode.openFolder"]);
  });

  it("does nothing when the user dismisses the prompt", async () => {
    const deps = new FakeDeps();
    deps.warningResult = undefined;
    await requireWorkspace(deps);
    assert.strictEqual(deps.executed.length, 0);
  });
});

describe("exportMarkdown", () => {
  function setup() {
    const storage = new InMemoryStorage(createEmptyData());
    return {
      items: new ItemsStore(storage),
      types: new TypesRegistry(storage),
      categories: new CategoriesRegistry(storage),
    };
  }

  it("shows an info message when there are no notes", async () => {
    const deps = new FakeDeps();
    const { items, types, categories } = setup();
    await exportMarkdown(deps, items, types, categories);
    assert.strictEqual(deps.infos.length, 1);
    assert.strictEqual(deps.saveUri, undefined);
  });

  it("writes markdown to the chosen path and reports the count", async () => {
    const deps = new FakeDeps();
    const { items, types, categories } = setup();
    const typeId = types.add("Bug").id;
    items.create({ typeId, title: "Fix crash", categoryId: GENERAL_CATEGORY_ID });

    deps.saveUri = { fsPath: tmpFile("notes.md") };
    await exportMarkdown(deps, items, types, categories);

    assert.strictEqual(deps.lastDefaultUri!.fsPath, path.join("/fake/ws", "mindstream-notes.md"));
    const content = fs.readFileSync(deps.saveUri.fsPath, "utf8");
    assert.ok(content.includes("## [Bug] Fix crash"));
    assert.ok(deps.infos.some((m) => m.includes("1 note(s)")));
  });
});

describe("exportJson", () => {
  it("writes the data as pretty-printed JSON", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    deps.saveUri = { fsPath: tmpFile("data.json") };

    await exportJson(deps, storage);

    const content = fs.readFileSync(deps.saveUri.fsPath, "utf8");
    assert.deepStrictEqual(JSON.parse(content), storage.getData());
  });

  it("does not write when the save dialog is cancelled", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    deps.saveUri = undefined;

    await exportJson(deps, storage);

    assert.strictEqual(deps.infos.length, 0);
  });
});

describe("importJson", () => {
  function makeImportFile(data: unknown): string {
    const file = tmpFile("incoming.json");
    fs.writeFileSync(file, JSON.stringify(data), "utf8");
    return file;
  }

  function incomingItem(id: string) {
    return {
      id,
      typeId: "t",
      categoryId: "general",
      title: "Imported",
      status: "pending",
      archived: false,
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
    };
  }

  function incomingData(id: string) {
    return {
      version: 1,
      types: [],
      categories: [{ id: "general", label: "General", isDefault: true, order: 0, createdAt: "x" }],
      items: [incomingItem(id)],
    };
  }

  it("does nothing when no file is selected", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    deps.openUris = undefined;
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(refreshed, false);
    assert.strictEqual(deps.errors.length, 0);
  });

  it("reports an error for an unreadable file", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    deps.openUris = [{ fsPath: tmpFile("missing.json") }];

    await importJson(deps, storage, () => {});

    assert.strictEqual(deps.errors.length, 1);
  });

  it("rejects a file that is not a MindStream data file: no dialog, nothing changed", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const before = JSON.stringify(storage.getData());
    deps.openUris = [{ fsPath: makeImportFile({ "editor.fontSize": 14, "files.autoSave": "afterDelay" }) }];
    deps.warningResult = "Replace";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(deps.warningMessages.length, 0);
    assert.strictEqual(deps.errors.length, 1);
    assert.ok(deps.errors[0].includes("not a MindStream data file"));
    assert.ok(deps.errors[0].includes("Nothing was changed"));
    assert.strictEqual(refreshed, false);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(storage.saved.length, 0);
  });

  it("rejects a file from a newer version: no dialog, nothing changed", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const before = JSON.stringify(storage.getData());
    deps.openUris = [{ fsPath: makeImportFile({ ...incomingData("imported-1"), version: 2 }) }];
    deps.warningResult = "Replace";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(deps.warningMessages.length, 0);
    assert.strictEqual(deps.errors.length, 1);
    assert.ok(deps.errors[0].includes("newer version of MindStream"));
    assert.ok(deps.errors[0].includes("Nothing was changed"));
    assert.strictEqual(refreshed, false);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(storage.saved.length, 0);
  });

  it("merges the imported data on Merge", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const items = new ItemsStore(storage);
    const typeId = storage.getData().types[0].id;
    items.create({ typeId, title: "Local", categoryId: GENERAL_CATEGORY_ID });

    deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
    deps.warningResult = "Merge";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(storage.getData().items.length, 2);
    assert.strictEqual(refreshed, true);
    assert.ok(deps.infos.some((m) => m.includes("merged")));
  });

  describe("Work Pause note", () => {
    const note = { text: "Imported note", updatedAt: "2020-01-01T00:00:00.000Z", paused: true };

    it("does nothing at all while the lock is on (no dialog, no change)", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage({ ...createEmptyData(), workPauseNote: { text: "Locked", updatedAt: "", paused: true } });
      deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
      deps.warningResult = "Replace";
      let refreshed = false;

      await importJson(deps, storage, () => (refreshed = true));

      assert.strictEqual(deps.warningMessages.length, 0);
      assert.strictEqual(deps.errors.length, 0);
      assert.strictEqual(refreshed, false);
      assert.strictEqual(storage.saved.length, 0);
      assert.strictEqual(storage.getData().items.length, 0);
    });

    it("Merge keeps the current note and ignores the imported one", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage({ ...createEmptyData(), workPauseNote: { text: "Mine", updatedAt: "", paused: false } });
      deps.openUris = [{ fsPath: makeImportFile({ ...incomingData("imported-1"), workPauseNote: note }) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(storage.getData().workPauseNote?.text, "Mine");
    });

    it("Replace brings in the imported note but never as active", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      deps.openUris = [{ fsPath: makeImportFile({ ...incomingData("imported-1"), workPauseNote: note }) }];
      deps.warningResult = "Replace";

      await importJson(deps, storage, () => {});

      assert.deepStrictEqual(storage.getData().workPauseNote, { ...note, paused: false });
    });

    it("Replace with a file that has no note removes the current one", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage({ ...createEmptyData(), workPauseNote: { text: "Old", updatedAt: "", paused: false } });
      deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
      deps.warningResult = "Replace";

      await importJson(deps, storage, () => {});

      assert.ok(!("workPauseNote" in storage.getData()));
    });
  });

  it("replaces the data on Replace", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const items = new ItemsStore(storage);
    const typeId = storage.getData().types[0].id;
    items.create({ typeId, title: "Local", categoryId: GENERAL_CATEGORY_ID });

    deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
    deps.warningResult = "Replace";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(storage.getData().items.length, 1);
    assert.strictEqual(storage.getData().items[0].id, "imported-1");
    assert.strictEqual(refreshed, true);
    assert.ok(deps.infos.some((m) => m.includes("Replaced")));
  });

  describe("while the storage refuses saves", () => {
    it("explains why before opening any dialog, and changes nothing", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      storage.problem = BLOCKED;
      deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
      deps.warningResult = "Replace";
      let refreshed = false;

      await importJson(deps, storage, () => (refreshed = true));

      assert.strictEqual(deps.errors.length, 1);
      assert.ok(deps.errors[0].includes(BLOCKED.message));
      assert.ok(deps.errors[0].includes("Nothing was changed."));
      assert.strictEqual(deps.warningMessages.length, 0);
      assert.strictEqual(refreshed, false);
      assert.strictEqual(storage.getData().items.length, 0);
    });

    it("a save refused after the dialog shows the reason and leaves the data untouched", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      items.create({ typeId: storage.getData().types[0].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
      deps.warningResult = "Merge";
      // The file breaks while the Merge/Replace dialog is open.
      deps.showWarningMessage = async (message: string) => {
        deps.warningMessages.push(message);
        storage.problem = BLOCKED;
        return "Merge";
      };
      let refreshed = false;

      await importJson(deps, storage, () => (refreshed = true));

      assert.strictEqual(deps.errors.length, 1);
      assert.ok(deps.errors[0].includes("Not saved:"));
      assert.strictEqual(refreshed, false);
      assert.strictEqual(deps.infos.length, 0);
      assert.deepStrictEqual(
        storage.getData().items.map((it) => it.title),
        ["Local"]
      );
      // Nothing was changed, so the backup made right before the write is removed.
      assert.deepStrictEqual(deps.backups(), []);
    });
  });

  describe("merge by name, newest note, and backup", () => {
    /** A project with one note, and a file from another project: same default names, other ids. */
    function setup(importedTitle = "Local") {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const local = items.create({ typeId: storage.getData().types[1].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      const other = createEmptyData();
      const same = importedTitle === "Local";
      other.items.push(
        { ...local, typeId: other.types[1].id, title: importedTitle, updatedAt: same ? local.updatedAt : "2099-01-01T00:00:00.000Z" },
        { ...incomingItem("imported-1"), status: "pending", typeId: other.types[2].id }
      );
      return { storage, local, file: makeImportFile(other) };
    }

    it("Merge never repeats types or categories that have the same names", async () => {
      const deps = new FakeDeps();
      const { storage, file } = setup();
      const typesBefore = storage.getData().types.length;
      const categoriesBefore = storage.getData().categories.length;
      deps.openUris = [{ fsPath: file }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      const data = storage.getData();
      assert.strictEqual(data.types.length, typesBefore);
      assert.strictEqual(data.categories.length, categoriesBefore);
      const imported = data.items.find((it) => it.id === "imported-1");
      assert.strictEqual(imported?.typeId, data.types[2].id);
      assert.ok(deps.warningMessages[0].includes("Merge: adds 1 note, 0 types, and 0 categories"));
    });

    it("a newer note in the file updates the current one, with no other question", async () => {
      const deps = new FakeDeps();
      const { storage, local, file } = setup("Changed elsewhere");
      deps.openUris = [{ fsPath: file }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(deps.warningMessages.length, 1);
      assert.ok(deps.warningMessages[0].includes("updates 1 note with the newer version from the file"));
      assert.strictEqual(storage.getData().items.find((it) => it.id === local.id)?.title, "Changed elsewhere");
      assert.ok(deps.infos[0].includes("Updated 1 note with the newer version from the file."));
    });

    it("an older note in the file keeps the current one, and says so", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      const local = new ItemsStore(storage).create({ typeId: storage.getData().types[0].id, title: "Mine", categoryId: GENERAL_CATEGORY_ID });
      const other = createEmptyData();
      other.items.push({ ...local, typeId: other.types[0].id, title: "Old copy", updatedAt: "2000-01-01T00:00:00.000Z" }, { ...incomingItem("imported-1"), status: "pending" });
      deps.openUris = [{ fsPath: makeImportFile(other) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(storage.getData().items.find((it) => it.id === local.id)?.title, "Mine");
      assert.ok(deps.warningMessages[0].includes("keeps your version of 1 note changed more recently here"));
      assert.ok(deps.infos[0].includes("Kept your version of 1 note changed more recently here."));
    });

    it("backs up the current notes before Merge and Replace, and names the backup in the message", async () => {
      for (const choice of ["Merge", "Replace"]) {
        const deps = new FakeDeps();
        const { storage, file } = setup();
        const before = JSON.parse(JSON.stringify(storage.getData()));
        deps.openUris = [{ fsPath: file }];
        deps.warningResult = choice;

        await importJson(deps, storage, () => {});

        const backups = deps.backups();
        assert.strictEqual(backups.length, 1, choice);
        assert.match(backups[0], /^ws\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.mindstream\.data\.json$/);
        // No data file on disk in this test: the notes in memory are written instead.
        const saved = JSON.parse(fs.readFileSync(path.join(deps.importBackupDir, backups[0]), "utf8"));
        assert.deepStrictEqual(saved, before);
        assert.ok(deps.infos[0].includes(path.join(deps.importBackupDir, backups[0])), choice);
      }
    });

    it("copies the data file byte for byte when it exists", async () => {
      const deps = new FakeDeps();
      const { storage, file } = setup();
      const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-ws-"));
      const dataFile = path.join(workspace, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(dataFile));
      const original = `${JSON.stringify(storage.getData(), null, 2)}\n  `;
      fs.writeFileSync(dataFile, original, "utf8");
      deps.workspacePath = workspace;
      deps.openUris = [{ fsPath: file }];
      deps.warningResult = "Replace";

      await importJson(deps, storage, () => {});

      const [backup] = deps.backups();
      assert.ok(backup.startsWith(`${path.basename(workspace)}.`));
      assert.strictEqual(fs.readFileSync(path.join(deps.importBackupDir, backup), "utf8"), original);
    });

    it("makes no backup when the project has no notes", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      deps.openUris = [{ fsPath: makeImportFile(incomingData("imported-1")) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(storage.getData().items.length, 1);
      assert.deepStrictEqual(deps.backups(), []);
      assert.ok(!deps.infos[0].includes("backup"));
    });

    it("a backup that cannot be written stops the import: nothing changed", async () => {
      const deps = new FakeDeps();
      const { storage, file } = setup();
      const before = JSON.stringify(storage.getData());
      // A file where the backup folder should be: the folder cannot be created.
      const blocker = tmpFile("not-a-folder");
      fs.writeFileSync(blocker, "x");
      deps.importBackupDir = path.join(blocker, "backups");
      deps.openUris = [{ fsPath: file }];
      deps.warningResult = "Replace";

      await importJson(deps, storage, () => {});

      assert.strictEqual(deps.errors.length, 1);
      assert.ok(deps.errors[0].includes("Import stopped"));
      assert.ok(deps.errors[0].includes("Nothing was changed"));
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(storage.saved.length, 1);
    });

    it("a file with nothing new changes nothing and makes no backup", async () => {
      const deps = new FakeDeps();
      const { storage } = setup();
      deps.openUris = [{ fsPath: makeImportFile(storage.getData()) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(storage.saved.length, 1);
      assert.deepStrictEqual(deps.backups(), []);
      assert.ok(deps.infos[0].includes("Nothing to merge"));
    });

    it("accepts an older file without a version", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      const old: Partial<ReturnType<typeof incomingData>> = incomingData("imported-1");
      delete old.version;
      deps.openUris = [{ fsPath: makeImportFile(old) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(deps.errors.length, 0);
      assert.strictEqual(storage.getData().items.length, 1);
    });
  });

  it("leaves the data untouched when the user cancels", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const file = makeImportFile({ version: 1, types: [], categories: [], items: [] });

    deps.openUris = [{ fsPath: file }];
    deps.warningResult = undefined;

    await importJson(deps, storage, () => {});

    assert.strictEqual(storage.getData().items.length, 0);
    assert.strictEqual(deps.infos.length, 0);
  });
});

describe("exportWeeklyReport", () => {
  it("writes the weekly report markdown", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const items = new ItemsStore(storage);
    deps.saveUri = { fsPath: tmpFile("report.md") };

    await exportWeeklyReport(deps, items);

    const content = fs.readFileSync(deps.saveUri.fsPath, "utf8");
    assert.ok(content.includes("MindStream Weekly Report"));
    assert.ok(deps.infos.some((m) => m.includes("weekly report")));
  });
});
