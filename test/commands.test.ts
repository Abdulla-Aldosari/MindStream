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
import { GENERAL_CATEGORY_ID, MindStreamData } from "../src/models";
import { DONT_SHOW_AGAIN } from "../src/markdownCheck";
import { withCheckCharacter } from "../src/ids";
import { MAX_NOTE_DESCRIPTION } from "../src/noteInput";
import {
  CommandsDeps,
  EXPORT_ANYWAY,
  ExportScope,
  INCLUDE_ARCHIVED_CHOICE,
  PickChoice,
  UriLike,
  exportJson,
  exportMarkdown,
  exportWeeklyReport,
  importJson,
  requireWorkspace,
} from "../src/commands";
import { BLOCKED, FakeFiles, InMemoryStorage } from "./helpers";
import { NotesService } from "../src/notesService";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";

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
  lastSaveTitle: string | undefined;
  saveDialogs = 0;
  /** What the user answers to "Everything / Custom". */
  scope: ExportScope | undefined = "everything";
  /** One answer per multi-select list, in the order they are asked; `null` means the user cancelled that list. */
  manyAnswers: (string[] | null)[] = [];
  /** The lists that were shown. */
  manyShown: { title: string; choices: PickChoice[] }[] = [];
  /** The value of `mindstream.markdownCheck.warn`. */
  markdownCheck = true;
  /** How many times the user pressed "Don't show again" (the setting was turned off). */
  markdownCheckTurnedOff = 0;
  /** The warning messages shown with their buttons, in order. */
  warnings: { message: string; modal: boolean | undefined; buttons: string[] }[] = [];

  joinPath(basePath: string, fileName: string): UriLike {
    return { fsPath: path.join(basePath, fileName) };
  }

  async showSaveDialog(defaultUri: UriLike | undefined, _filters?: Record<string, string[]>, title?: string): Promise<UriLike | undefined> {
    this.lastDefaultUri = defaultUri;
    this.lastSaveTitle = title;
    this.saveDialogs += 1;
    return this.saveUri;
  }

  async pickExportScope(): Promise<ExportScope | undefined> {
    return this.scope;
  }

  async pickMany(title: string, choices: PickChoice[]): Promise<string[] | undefined> {
    this.manyShown.push({ title, choices });
    const answer = this.manyAnswers.shift();
    if (answer === null) {
      return undefined;
    }
    return answer ?? choices.filter((c) => c.picked).map((c) => c.id);
  }

  markdownCheckEnabled(): boolean {
    return this.markdownCheck;
  }

  async disableMarkdownCheck(): Promise<void> {
    this.markdownCheckTurnedOff += 1;
    this.markdownCheck = false;
  }

  /** The lists shown before the save dialog (the statuses, types, and categories). */
  selectionLists(): { title: string; choices: PickChoice[] }[] {
    return this.manyShown;
  }

  async showOpenDialog(): Promise<UriLike[] | undefined> {
    return this.openUris;
  }

  async showWarningMessage(message: string, options?: { modal: boolean }, ...buttons: string[]): Promise<string | undefined> {
    this.warningMessages.push(message);
    this.warnings.push({ message, modal: options?.modal, buttons });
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

  describe("what to export", () => {
    /** Two types and two categories, with a note of each combination and one archived note. */
    function populated() {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const types = new TypesRegistry(storage);
      const categories = new CategoriesRegistry(storage);
      const bug = types.add("Bug").id;
      const idea = types.add("Idea").id;
      const work = categories.add("Work").id;
      items.create({ typeId: bug, title: "Alpha", categoryId: GENERAL_CATEGORY_ID });
      items.create({ typeId: idea, title: "Beta", categoryId: work });
      const c = items.create({ typeId: bug, title: "Gamma", categoryId: work });
      items.changeStatus(c.id, "completed");
      const d = items.create({ typeId: idea, title: "Delta", categoryId: GENERAL_CATEGORY_ID });
      items.setArchived(d.id, true);
      return { items, types, categories, ids: { bug, idea, work } };
    }

    function exported(deps: FakeDeps): string {
      return fs.readFileSync(deps.saveUri!.fsPath, "utf8");
    }

    it("asks nothing more for Everything and exports every note, archived ones included", async () => {
      const deps = new FakeDeps();
      const { items, types, categories } = populated();
      deps.saveUri = { fsPath: tmpFile("all.md") };
      await exportMarkdown(deps, items, types, categories);
      const text = exported(deps);
      for (const title of ["Alpha", "Beta", "Gamma", "Delta"]) {
        assert.ok(text.includes(`] ${title}`), title);
      }
      assert.strictEqual(deps.selectionLists().length, 0);
      assert.strictEqual(deps.lastSaveTitle, "MindStream: 4 notes will be exported");
      assert.ok(deps.infos.some((m) => m.includes("4 note(s)")));
    });

    it("lists every status ticked and the archived choice unticked, then leaves archived notes out", async () => {
      const deps = new FakeDeps();
      const { items, types, categories } = populated();
      deps.scope = "custom";
      deps.saveUri = { fsPath: tmpFile("custom.md") };
      await exportMarkdown(deps, items, types, categories);

      const lists = deps.selectionLists();
      assert.deepStrictEqual(
        lists[0].choices.map((c) => [c.id, c.picked]),
        [
          ["pending", true],
          ["in-progress", true],
          ["completed", true],
          ["canceled", true],
          [INCLUDE_ARCHIVED_CHOICE, false],
        ]
      );
      assert.deepStrictEqual(
        lists[1].choices.map((c) => [c.label, c.picked]),
        [
          ["Bug", true],
          ["Idea", true],
        ]
      );
      assert.deepStrictEqual(
        lists[2].choices.map((c) => [c.label, c.picked]),
        [
          ["General", true],
          ["Work", true],
        ]
      );
      assert.ok(!exported(deps).includes("] Delta"));
      assert.strictEqual(deps.lastSaveTitle, "MindStream: 3 notes will be exported");
      assert.ok(deps.infos.some((m) => m.includes("3 note(s)")));
    });

    it("includes archived notes when that choice is ticked", async () => {
      const deps = new FakeDeps();
      const { items, types, categories } = populated();
      deps.scope = "custom";
      deps.manyAnswers = [["pending", "in-progress", "completed", "canceled", INCLUDE_ARCHIVED_CHOICE]];
      deps.saveUri = { fsPath: tmpFile("archived.md") };
      await exportMarkdown(deps, items, types, categories);
      assert.ok(exported(deps).includes("] Delta"));
    });

    it("filters by status, type, and category together", async () => {
      const deps = new FakeDeps();
      const { items, types, categories, ids } = populated();
      deps.scope = "custom";
      deps.manyAnswers = [["pending"], [ids.idea], [ids.work]];
      deps.saveUri = { fsPath: tmpFile("combo.md") };
      await exportMarkdown(deps, items, types, categories);
      const text = exported(deps);
      assert.ok(text.includes("] Beta"));
      for (const other of ["Alpha", "Gamma", "Delta"]) {
        assert.ok(!text.includes(`] ${other}`), other);
      }
    });

    it("skips the type and category lists when the notes use only one of each", async () => {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const types = new TypesRegistry(storage);
      const categories = new CategoriesRegistry(storage);
      const typeId = types.add("Bug").id;
      types.add("Unused");
      items.create({ typeId, title: "Only", categoryId: GENERAL_CATEGORY_ID });
      const deps = new FakeDeps();
      deps.scope = "custom";
      deps.saveUri = { fsPath: tmpFile("one.md") };
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.selectionLists().length, 1);
      assert.ok(exported(deps).includes("] Only"));
    });

    it("writes nothing and opens no save dialog when the choice matches no note", async () => {
      const deps = new FakeDeps();
      const { items, types, categories } = populated();
      deps.scope = "custom";
      deps.manyAnswers = [[]];
      deps.saveUri = { fsPath: tmpFile("none.md") };
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.saveDialogs, 0);
      assert.ok(!fs.existsSync(deps.saveUri.fsPath));
      assert.ok(deps.infos.some((m) => m.includes("No notes match your choice")));
    });

    it("writes nothing when the user cancels at any step", async () => {
      const cases: { name: string; scope: ExportScope | undefined; answers: (ids: { bug: string; idea: string }) => (string[] | null)[] }[] = [
        { name: "scope", scope: undefined, answers: () => [] },
        { name: "statuses", scope: "custom", answers: () => [null] },
        { name: "types", scope: "custom", answers: () => [["pending"], null] },
        { name: "categories", scope: "custom", answers: (ids) => [["pending"], [ids.bug, ids.idea], null] },
      ];
      for (const c of cases) {
        const deps = new FakeDeps();
        const { items, types, categories, ids } = populated();
        deps.scope = c.scope;
        deps.manyAnswers = c.answers(ids);
        deps.saveUri = { fsPath: tmpFile("cancelled.md") };
        await exportMarkdown(deps, items, types, categories);
        assert.strictEqual(deps.saveDialogs, 0, c.name);
        assert.ok(!fs.existsSync(deps.saveUri.fsPath), c.name);
        assert.strictEqual(deps.infos.length, 0, c.name);
      }
    });

    it("writes nothing when the user closes the save dialog", async () => {
      const deps = new FakeDeps();
      const { items, types, categories } = populated();
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.saveDialogs, 1);
      assert.strictEqual(deps.infos.length, 0);
    });
  });

  describe("the Markdown warning", () => {
    const PROBLEM = "Shape <type>(<scope>)\nthen text\n---";

    function withNotes(...notes: { title: string; description?: string; tasks?: { title: string; completed: boolean }[] }[]) {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const types = new TypesRegistry(storage);
      const categories = new CategoriesRegistry(storage);
      const typeId = types.add("Idea").id;
      for (const note of notes) {
        items.create({ typeId, ...note });
      }
      return { storage, items, types, categories };
    }

    function fresh(): FakeDeps {
      const deps = new FakeDeps();
      deps.saveUri = { fsPath: tmpFile("warned.md") };
      return deps;
    }

    it("asks nothing when no note has a problem, and exports", async () => {
      const deps = fresh();
      const { items, types, categories } = withNotes({ title: "Clean", description: "plain text\n\n---\n\nmore" });
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.warnings.length, 0);
      assert.ok(fs.existsSync(deps.saveUri!.fsPath));
    });

    it("warns before the save dialog with a modal that names the notes and the first problem of each", async () => {
      const deps = fresh();
      deps.warningResult = EXPORT_ANYWAY;
      const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM }, { title: "Clean" });
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.warnings.length, 1);
      const [warning] = deps.warnings;
      assert.strictEqual(warning.modal, true);
      assert.deepStrictEqual(warning.buttons, [EXPORT_ANYWAY, DONT_SHOW_AGAIN]);
      assert.ok(warning.message.startsWith("1 note has Markdown that a preview hides or changes. They are exported as they are written."));
      assert.ok(warning.message.includes("- Has problems: description, line 1: <type> is hidden (+1 more)"), warning.message);
      assert.ok(!warning.message.includes("Clean"));
      assert.strictEqual(deps.saveDialogs, 1);
    });

    it("exports the text exactly as it is stored when the user chooses Export anyway", async () => {
      const deps = fresh();
      deps.warningResult = EXPORT_ANYWAY;
      const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM });
      await exportMarkdown(deps, items, types, categories);
      assert.ok(fs.readFileSync(deps.saveUri!.fsPath, "utf8").includes(`\n${PROBLEM}\n`));
      assert.strictEqual(deps.markdownCheckTurnedOff, 0);
    });

    it("writes nothing and opens no save dialog when the user cancels or dismisses the warning", async () => {
      for (const answer of [undefined, "Cancel"]) {
        const deps = fresh();
        deps.warningResult = answer;
        const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM });
        await exportMarkdown(deps, items, types, categories);
        assert.strictEqual(deps.saveDialogs, 0, String(answer));
        assert.ok(!fs.existsSync(deps.saveUri!.fsPath), String(answer));
        assert.strictEqual(deps.infos.length, 0, String(answer));
        assert.strictEqual(deps.markdownCheckTurnedOff, 0, String(answer));
      }
    });

    it("turns the setting off and exports when the user chooses Don't show again", async () => {
      const deps = fresh();
      deps.warningResult = DONT_SHOW_AGAIN;
      const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM });
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.markdownCheckTurnedOff, 1);
      assert.strictEqual(deps.markdownCheck, false);
      assert.strictEqual(deps.saveDialogs, 1);
      assert.ok(fs.existsSync(deps.saveUri!.fsPath));
    });

    it("does not warn, and exports, while the setting is off", async () => {
      const deps = fresh();
      deps.markdownCheck = false;
      const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM });
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.warnings.length, 0);
      assert.ok(fs.existsSync(deps.saveUri!.fsPath));
    });

    it("reads the title and the task titles too, and counts the notes beyond the first five", async () => {
      const deps = fresh();
      deps.warningResult = EXPORT_ANYWAY;
      const notes = Array.from({ length: 7 }, (_, n) => ({ title: `Note <a${n}>`, tasks: [{ title: "Open C:\\a\\(b)", completed: false }] }));
      const { items, types, categories } = withNotes(...notes);
      await exportMarkdown(deps, items, types, categories);
      const message = deps.warnings[0].message;
      assert.ok(message.startsWith("7 notes have Markdown"));
      assert.ok(message.includes("title: <a0> is hidden (+1 more)"), message);
      assert.strictEqual(message.split("\n").filter((l) => l.startsWith("- ")).length, 6);
      assert.ok(message.endsWith("- and 2 more"));
    });

    it("checks only the notes that are exported", async () => {
      const deps = fresh();
      deps.scope = "custom";
      const { items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM }, { title: "Clean" });
      items.changeStatus(items.list(true)[0].id, "completed");
      deps.manyAnswers = [["pending"]];
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(deps.warnings.length, 0);
      assert.ok(fs.readFileSync(deps.saveUri!.fsPath, "utf8").includes("] Clean"));
    });

    it("changes no note: the data is the same after a warned export", async () => {
      const deps = fresh();
      deps.warningResult = EXPORT_ANYWAY;
      const { storage, items, types, categories } = withNotes({ title: "Has problems", description: PROBLEM });
      const before = JSON.stringify(storage.getData());
      await exportMarkdown(deps, items, types, categories);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
    });
  });
});

describe("exportJson", () => {
  /** A `storeWorkspaceId` that must not be called. */
  const noSave = (): boolean => assert.fail("the export must not save the project");

  it("writes the data as pretty-printed JSON", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    deps.saveUri = { fsPath: tmpFile("data.json") };

    await exportJson(deps, storage, noSave);

    const content = fs.readFileSync(deps.saveUri.fsPath, "utf8");
    assert.deepStrictEqual(JSON.parse(content), storage.getData());
  });

  it("does not write when the save dialog is cancelled", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    storage.workspaceIdStored = false;
    deps.saveUri = undefined;

    await exportJson(deps, storage, noSave);

    assert.strictEqual(deps.infos.length, 0);
    assert.strictEqual(storage.saved.length, 0);
  });

  describe("first export (the data file has no workspaceID yet)", () => {
    function firstExport(): { deps: FakeDeps; storage: InMemoryStorage; notes: NotesService } {
      const storage = new InMemoryStorage(createEmptyData());
      storage.workspaceIdStored = false;
      const deps = new FakeDeps();
      deps.saveUri = { fsPath: tmpFile("data.json") };
      const items = new ItemsStore(storage);
      const files = new FakeFiles();
      const notes = new NotesService({
        storage,
        items,
        types: new TypesRegistry(storage),
        categories: new CategoriesRegistry(storage),
        workPause: new WorkPauseStore(storage),
        links: new LinkTracker(items, files),
        files,
        priorityEnabled: () => true,
      });
      return { deps, storage, notes };
    }

    it("saves the project first, then writes an export that carries the saved workspaceID", async () => {
      const { deps, storage, notes } = firstExport();
      await exportJson(deps, storage, () => notes.storeWorkspaceId());
      assert.strictEqual(storage.saved.length, 1);
      assert.strictEqual(storage.isWorkspaceIdStored(), true);
      const exported = JSON.parse(fs.readFileSync(deps.saveUri!.fsPath, "utf8")) as MindStreamData;
      assert.strictEqual(exported.workspaceID, storage.saved[0].workspaceID);
      assert.deepStrictEqual(deps.infos, ["MindStream: Exported data to JSON."]);
    });

    it("writes no export when the save is refused", async () => {
      const { deps, storage, notes } = firstExport();
      storage.problem = { kind: "invalid", message: "The file is broken.", howToFix: "Fix it." };
      await exportJson(deps, storage, () => notes.storeWorkspaceId());
      assert.strictEqual(fs.existsSync(deps.saveUri!.fsPath), false);
      assert.strictEqual(storage.saved.length, 0);
      assert.strictEqual(deps.errors.length, 1);
      assert.match(
        deps.errors[0],
        /^MindStream: Nothing was exported: the project must be saved once before its first export, and it could not be saved\. Not saved: The file is broken\./
      );
      assert.strictEqual(deps.infos.length, 0);
    });

    it("writes no export while work is paused", async () => {
      const { deps, storage, notes } = firstExport();
      storage.data.workPauseNote = { text: "Back next week.", updatedAt: "", paused: true };
      await exportJson(deps, storage, () => notes.storeWorkspaceId());
      assert.strictEqual(fs.existsSync(deps.saveUri!.fsPath), false);
      assert.strictEqual(storage.saved.length, 0);
      assert.match(deps.errors[0], /^MindStream: Nothing was exported: .*work is paused/);
    });

    it("reports the save and the failed export separately", async () => {
      const { deps, storage, notes } = firstExport();
      deps.saveUri = { fsPath: path.join(tmpFile("missing-folder"), "data.json") };
      await exportJson(deps, storage, () => notes.storeWorkspaceId());
      assert.strictEqual(storage.saved.length, 1);
      assert.strictEqual(deps.errors.length, 1);
      assert.match(deps.errors[0], /^MindStream: Project identity saved; export failed: /);
      assert.strictEqual(deps.infos.length, 0);
    });

    it("never saves on a later export", async () => {
      const { deps, storage, notes } = firstExport();
      await exportJson(deps, storage, () => notes.storeWorkspaceId());
      await exportJson(deps, storage, noSave);
      assert.strictEqual(storage.saved.length, 1);
    });
  });
});

describe("importJson", () => {
  function makeImportFile(data: unknown): string {
    const file = tmpFile("incoming.json");
    fs.writeFileSync(file, JSON.stringify(data), "utf8");
    return file;
  }

  /** The id of the note in an import file, and the id of a type no project here holds. */
  const IMPORTED_ID = withCheckCharacter("ext0001");
  const FILE_TYPE_ID = withCheckCharacter("type00t");

  function incomingItem(id: string) {
    return {
      id,
      typeId: FILE_TYPE_ID,
      categoryId: GENERAL_CATEGORY_ID,
      title: "Imported",
      status: "pending",
      archived: false,
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
      rev: 1,
    };
  }

  /** An import file with one note; `workspaceID` is left out unless given (the project's own makes it a same-project file). */
  function incomingData(id: string, workspaceID?: string) {
    return {
      version: 1,
      ...(workspaceID === undefined ? {} : { workspaceID }),
      types: [],
      categories: [{ id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "x" }],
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
    deps.openUris = [{ fsPath: makeImportFile({ ...incomingData(IMPORTED_ID, storage.getData().workspaceID), version: 2 }) }];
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

  it("takes a description of exactly the limit whole, and refuses one unit more before the dialog and the backup (file 04 I9)", async () => {
    const atLimit = "م".repeat(MAX_NOTE_DESCRIPTION);
    const accept = new FakeDeps();
    const kept = new InMemoryStorage(createEmptyData());
    accept.openUris = [{ fsPath: makeImportFile({ ...incomingData(IMPORTED_ID), items: [{ ...incomingItem(IMPORTED_ID), description: atLimit }] }) }];
    accept.warningResult = "Merge";
    await importJson(accept, kept, () => {});
    assert.deepStrictEqual(accept.errors, []);
    assert.strictEqual(kept.getData().items.length, 1);
    assert.strictEqual(kept.getData().items[0].description, atLimit, "nothing is cut");

    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const before = JSON.stringify(storage.getData());
    deps.openUris = [{ fsPath: makeImportFile({ ...incomingData(IMPORTED_ID), items: [{ ...incomingItem(IMPORTED_ID), description: `${atLimit}x` }] }) }];
    deps.warningResult = "Replace";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(deps.warningMessages.length, 0, "no dialog");
    assert.strictEqual(deps.errors.length, 1);
    assert.ok(deps.errors[0].includes(`field "description": it is ${MAX_NOTE_DESCRIPTION + 1} characters long; the limit is ${MAX_NOTE_DESCRIPTION}`), deps.errors[0]);
    assert.ok(!deps.errors[0].includes("م"), "the refusal never shows the value");
    assert.ok(deps.errors[0].includes("Nothing was changed"));
    assert.strictEqual(refreshed, false);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(storage.saved.length, 0);
    assert.deepStrictEqual(deps.backups(), [], "no backup");
  });

  it("merges the imported data on Merge", async () => {
    const deps = new FakeDeps();
    const storage = new InMemoryStorage(createEmptyData());
    const items = new ItemsStore(storage);
    const typeId = storage.getData().types[0].id;
    items.create({ typeId, title: "Local", categoryId: GENERAL_CATEGORY_ID });

    deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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
      deps.openUris = [{ fsPath: makeImportFile({ ...incomingData(IMPORTED_ID, storage.getData().workspaceID), workPauseNote: note }) }];
      deps.warningResult = "Merge";

      await importJson(deps, storage, () => {});

      assert.strictEqual(storage.getData().workPauseNote?.text, "Mine");
      // The Merge ran: the file's note was added.
      assert.strictEqual(storage.getData().items.length, 1);
    });

    it("Replace brings in the imported note but never as active", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      deps.openUris = [{ fsPath: makeImportFile({ ...incomingData(IMPORTED_ID, storage.getData().workspaceID), workPauseNote: note }) }];
      deps.warningResult = "Replace";

      await importJson(deps, storage, () => {});

      assert.deepStrictEqual(storage.getData().workPauseNote, { ...note, paused: false });
    });

    it("Replace with a file that has no note removes the current one", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage({ ...createEmptyData(), workPauseNote: { text: "Old", updatedAt: "", paused: false } });
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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

    deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
    deps.warningResult = "Replace";
    let refreshed = false;

    await importJson(deps, storage, () => (refreshed = true));

    assert.strictEqual(storage.getData().items.length, 1);
    assert.strictEqual(storage.getData().items[0].id, IMPORTED_ID);
    assert.strictEqual(refreshed, true);
    assert.ok(deps.infos.some((m) => m.includes("Replaced")));
  });

  describe("while the storage refuses saves", () => {
    it("explains why before opening any dialog, and changes nothing", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      storage.problem = BLOCKED;
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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

    it("a storage problem that appears while the dialog is open stops the import before the backup, with the reason", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      items.create({ typeId: storage.getData().types[0].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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
      assert.ok(deps.errors[0].includes("Import is not possible right now."));
      assert.ok(deps.errors[0].includes(BLOCKED.message));
      assert.ok(deps.errors[0].includes("Nothing was changed."));
      assert.strictEqual(refreshed, false);
      assert.strictEqual(deps.infos.length, 0);
      assert.strictEqual(storage.saved.length, 1);
      assert.deepStrictEqual(
        storage.getData().items.map((it) => it.title),
        ["Local"]
      );
      assert.deepStrictEqual(deps.backups(), []);
    });

    it("a save refused after the dialog shows the reason and leaves the data untouched", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      items.create({ typeId: storage.getData().types[0].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
      deps.warningResult = "Merge";
      // The file breaks after the last check, right as the import writes.
      const save = storage.saveData.bind(storage);
      storage.saveData = (data, options) => {
        storage.problem = BLOCKED;
        save(data, options);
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

    it("an agent's open upload refuses the import before its dialog (file `13` K9)", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      new ItemsStore(storage).create({ typeId: storage.getData().types[0].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID)) }];
      deps.warningResult = "Replace";
      const saves = storage.saved.length;

      await importJson(
        deps,
        storage,
        () => undefined,
        () => "\u0637\u0648\u064a\u0644 Plan"
      );

      assert.deepStrictEqual(deps.errors, [
        'MindStream: Import is not possible right now. An AI agent is writing the description of "\u0637\u0648\u064a\u0644 Plan". Nothing was changed. Wait for it to finish, or cancel it from the bar at the bottom of the sidebar.',
      ]);
      assert.deepStrictEqual(deps.warningMessages, [], "the user is not asked for nothing");
      assert.strictEqual(storage.saved.length, saves);
      assert.deepStrictEqual(deps.backups(), []);
    });

    it("an upload opened while the dialog was open refuses the import after it, before the backup: nothing saved, no backup (I5)", async () => {
      const deps = new FakeDeps();
      const storage = new InMemoryStorage(createEmptyData());
      new ItemsStore(storage).create({ typeId: storage.getData().types[0].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      const before = JSON.stringify(storage.getData());
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID)) }];
      deps.warningResult = "Replace";
      const saves = storage.saved.length;
      let asked = 0;

      await importJson(
        deps,
        storage,
        () => undefined,
        () => (asked++ === 0 ? undefined : "Plan")
      );

      assert.strictEqual(deps.warningMessages.length, 1, "the dialog was shown");
      assert.strictEqual(deps.errors.length, 1);
      assert.ok(deps.errors[0].includes('An AI agent is writing the description of "Plan".'), deps.errors[0]);
      assert.strictEqual(storage.saved.length, saves);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.deepStrictEqual(deps.backups(), []);
    });
  });

  describe("merge by name, newest note, and backup", () => {
    /** A project with one note, and a file of the same project (same workspaceID) whose types have the same default names but other ids. */
    function setup(importedTitle = "Local") {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const local = items.create({ typeId: storage.getData().types[1].id, title: "Local", categoryId: GENERAL_CATEGORY_ID });
      const other = { ...createEmptyData(), workspaceID: storage.getData().workspaceID };
      const same = importedTitle === "Local";
      other.items.push(
        { ...local, typeId: other.types[1].id, title: importedTitle, updatedAt: same ? local.updatedAt : "2099-01-01T00:00:00.000Z" },
        { ...incomingItem(IMPORTED_ID), status: "pending", typeId: other.types[2].id }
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
      const imported = data.items.find((it) => it.id === IMPORTED_ID);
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
      const other = { ...createEmptyData(), workspaceID: storage.getData().workspaceID };
      other.items.push({ ...local, typeId: other.types[0].id, title: "Old copy", updatedAt: "2000-01-01T00:00:00.000Z" }, { ...incomingItem(IMPORTED_ID), status: "pending" });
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
      deps.openUris = [{ fsPath: makeImportFile(incomingData(IMPORTED_ID, storage.getData().workspaceID)) }];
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
      // A file from before `version` existed has no `workspaceID` either.
      const old: Partial<ReturnType<typeof incomingData>> = incomingData(IMPORTED_ID);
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

  describe("revision tokens (rev)", () => {
    const link = { filePath: "src/a.ts", lineStart: 2, state: "ok" as const, anchor: { text: ["return 1;"], before: "function f() {", after: "}" } };
    /** The id of a note that only the import file holds. */
    const NEW_ID = withCheckCharacter("new0001");

    /** A project with notes at known revs, and a copy of it to edit into the import file. */
    function project() {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const typeId = storage.getData().types[0].id;
      const create = (title: string, edits: number, extra: { link?: typeof link } = {}) => {
        const id = items.create({ typeId, title, categoryId: GENERAL_CATEGORY_ID, ...extra }).id;
        for (let i = 1; i <= edits; i++) {
          items.update(id, { title: `${title} ${i}` });
        }
        return id;
      };
      return { storage, items, create, copy: () => structuredClone(storage.getData()) };
    }

    async function runImport(storage: InMemoryStorage, file: unknown, choice: "Merge" | "Replace"): Promise<void> {
      const deps = new FakeDeps();
      deps.openUris = [{ fsPath: makeImportFile(file) }];
      deps.warningResult = choice;
      await importJson(deps, storage, () => {});
      assert.deepStrictEqual(deps.errors, []);
    }

    it("Merge ignores the file's counters: an updated note gets its rev + 1; unchanged and kept notes keep theirs; a new id starts at 1", async () => {
      const { storage, items, create, copy } = project();
      const updated = create("Updated", 1);
      const unchanged = create("Unchanged", 0);
      const kept = create("Kept", 2);
      const file = copy();
      const byId = (id: string) => file.items.find((it) => it.id === id)!;
      Object.assign(byId(updated), { title: "From the file", updatedAt: "2099-01-01T00:00:00.000Z", rev: 60 });
      Object.assign(byId(unchanged), { rev: 70 });
      Object.assign(byId(kept), { title: "Older copy", updatedAt: "2000-01-01T00:00:00.000Z", rev: 80 });
      file.items.push({ ...byId(unchanged), id: NEW_ID, title: "New", rev: 90 });

      await runImport(storage, file, "Merge");

      assert.strictEqual(items.get(updated)!.title, "From the file");
      assert.deepStrictEqual(
        [updated, unchanged, kept, NEW_ID].map((id) => items.get(id)!.rev),
        [3, 1, 3, 1]
      );
    });

    it("Replace ignores the file's counters: a changed note (a link change counts) gets its rev + 1; an unchanged one keeps its rev; a new id starts at 1", async () => {
      const { storage, items, create, copy } = project();
      const linked = create("Linked", 2, { link });
      const same = create("Same", 1);
      const file = copy();
      const byId = (id: string) => file.items.find((it) => it.id === id)!;
      Object.assign(byId(linked), { link: { ...link, lineStart: 5 }, rev: 50 });
      Object.assign(byId(same), { rev: 77 });
      file.items.push({ ...byId(same), id: NEW_ID, title: "New", rev: 40 });

      await runImport(storage, file, "Replace");

      assert.strictEqual(items.get(linked)!.link?.lineStart, 5);
      assert.deepStrictEqual(
        [linked, same, NEW_ID].map((id) => items.get(id)!.rev),
        [4, 2, 1]
      );
    });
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
