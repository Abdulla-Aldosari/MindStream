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
import { createEmptyData, StorageService } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { LinkTracker } from "../src/linkTracker";
import { MindStreamLink } from "../src/models";
import { buildLinkAt } from "../src/linkResolver";
import { BLOCKED, FakeFiles, InMemoryStorage } from "./helpers";

const SOURCE = ["a", "function f() {", "  return 1;", "}", "b"];

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const files = new FakeFiles();
  const tracker = new LinkTracker(items, files);
  const typeId = storage.getData().types[0].id;
  const link: MindStreamLink = {
    filePath: "src/a.ts",
    lineStart: 3,
    state: "ok",
    anchor: { text: ["return 1;"], before: "function f() {", after: "}" },
  };
  const note = items.create({ typeId, title: "N", link });
  files.files.set("src/a.ts", SOURCE);
  return { storage, items, files, tracker, typeId, note };
}

describe("LinkTracker", () => {
  it("applyEdits shifts only links of the edited file and reports a change", () => {
    const { items, tracker, note, typeId } = setup();
    const other = items.create({ typeId, title: "O", link: { filePath: "src/b.ts", lineStart: 3, state: "ok" } });
    assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]), true);
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 4);
    assert.strictEqual(items.get(other.id)?.link?.lineStart, 3);
    assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 9, endLine: 9, addedLines: 1 }]), false);
  });

  it("applyEdits ignores edits that keep the line count, without touching any note", () => {
    const { storage, items, tracker, note } = setup();
    const saves = storage.saved.length;
    assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 0 }]), false);
    assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 2, addedLines: 2 }]), false);
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    assert.strictEqual(tracker.flush(), false);
    assert.strictEqual(storage.saved.length, saves);
  });

  it("applyEdits shifts in memory only, and flush writes once", () => {
    const { storage, items, tracker, note } = setup();
    const saves = storage.saved.length;
    tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
    tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 5);
    assert.strictEqual(storage.saved.length, saves);
    assert.strictEqual(tracker.flush(), true);
    assert.strictEqual(storage.saved.length, saves + 1);
    assert.strictEqual(storage.saved[storage.saved.length - 1].items[0].link?.lineStart, 5);
    assert.strictEqual(tracker.flush(), false);
  });

  it("flush drops a write that cannot be turned into text, silently, and memory goes back", () => {
    const { storage, items, tracker, note } = setup();
    // A BigInt on any note makes JSON.stringify throw when the data is saved.
    (items.get(note.id) as unknown as Record<string, unknown>).extra = 1n;
    const saves = storage.saved.length;
    tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 4);

    assert.strictEqual(tracker.flush(), false);

    assert.strictEqual(storage.saved.length, saves);
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    assert.strictEqual("extra" in (items.get(note.id) as object), false);
  });

  it("applyRename and applyDelete update links without touching the note", () => {
    const { items, tracker, note } = setup();
    const before = items.get(note.id)?.updatedAt;
    assert.strictEqual(tracker.applyRename("src", "lib"), true);
    assert.strictEqual(items.get(note.id)?.link?.filePath, "lib/a.ts");
    assert.strictEqual(tracker.applyDelete("lib/a.ts"), true);
    assert.strictEqual(items.get(note.id)?.link?.state, "missing");
    assert.ok(items.get(note.id));
    assert.strictEqual(items.get(note.id)?.updatedAt, before);
  });

  it("resolveItem relocates the link after an external change and persists it", async () => {
    const { items, files, tracker, note } = setup();
    files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
    const r = await tracker.resolveItem(note.id);
    assert.strictEqual(r?.outcome, "moved");
    assert.strictEqual(items.get(note.id)?.link?.lineStart, 5);
  });

  it("resolveItem marks a vanished file as missing and a returned file as ok", async () => {
    const { items, files, tracker, note } = setup();
    files.files.delete("src/a.ts");
    assert.strictEqual((await tracker.resolveItem(note.id))?.outcome, "missing");
    assert.strictEqual(items.get(note.id)?.link?.state, "missing");
    files.files.set("src/a.ts", SOURCE);
    assert.strictEqual((await tracker.resolveItem(note.id))?.outcome, "ok");
    assert.strictEqual(items.get(note.id)?.link?.state, "ok");
  });

  it("resolveItem ignores notes without a link", async () => {
    const { items, tracker, typeId } = setup();
    const plain = items.create({ typeId, title: "P" });
    assert.strictEqual(await tracker.resolveItem(plain.id), undefined);
  });

  it("refreshAll reads each file once and saves only real changes", async () => {
    const { storage, items, files, tracker, typeId } = setup();
    items.create({ typeId, title: "Second", link: { filePath: "src/a.ts", lineStart: 1, state: "ok" } });
    const savesBefore = storage.saved.length;
    assert.strictEqual(await tracker.refreshAll(), false);
    assert.strictEqual(storage.saved.length, savesBefore);
    assert.strictEqual(files.reads.length, 1);
    files.files.delete("src/a.ts");
    assert.strictEqual(await tracker.refreshAll(), true);
    assert.ok(items.list().every((it) => it.link?.state === "missing"));
  });

  describe("re-check after an edit touches linked code (checkPending)", () => {
    // Lines 3-4 of a 6-line file: a short range (its anchor holds both lines).
    const FILE = ["a", "b", "function f() {", "  return 1;", "}", "c"];

    function rangeSetup() {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const files = new FakeFiles();
      const tracker = new LinkTracker(items, files);
      const typeId = storage.getData().types[0].id;
      const note = items.create({ typeId, title: "R", link: buildLinkAt("src/a.ts", FILE, 3, 4)! });
      files.files.set("src/a.ts", FILE);
      return { storage, items, files, tracker, typeId, note };
    }

    it("puts the link back after lines added above and inside it are undone in one edit (Don't Save)", async () => {
      const { items, files, tracker, note } = rangeSetup();
      // Typing: two lines above, then two inside the range (after its first line).
      tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 2 }]);
      tracker.applyEdits("src/a.ts", [{ startLine: 5, endLine: 5, addedLines: 2 }]);
      assert.deepStrictEqual([items.get(note.id)?.link?.lineStart, items.get(note.id)?.link?.lineEnd], [5, 8]);

      // "Don't Save": VS Code restores the saved text as ONE edit from the first to the
      // last differing line. It crosses the range start, so the live shift leaves it alone.
      assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 5, addedLines: 1 }]), false);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 5);
      assert.strictEqual(tracker.hasPendingChecks(), true);

      files.files.set("src/a.ts", FILE);
      assert.strictEqual(await tracker.checkPending(), true);

      const link = items.get(note.id)?.link;
      assert.deepStrictEqual([link?.lineStart, link?.lineEnd, link?.state], [3, 4, "ok"]);
      assert.strictEqual(tracker.hasPendingChecks(), false);
    });

    it("keeps a range grown on purpose (Enter at the end of its last line)", async () => {
      const { items, files, tracker, note } = rangeSetup();
      tracker.applyEdits("src/a.ts", [{ startLine: 3, endLine: 3, addedLines: 1 }]);
      files.files.set("src/a.ts", ["a", "b", "function f() {", "  return 1;", "  more();", "}", "c"]);
      assert.strictEqual(await tracker.checkPending(), false);
      assert.deepStrictEqual([items.get(note.id)?.link?.lineStart, items.get(note.id)?.link?.lineEnd], [3, 5]);
    });

    it("flags typing on the linked line as changed, and an undo brings it back to ok", async () => {
      const { items, files, tracker, note } = setup();
      // Typing that keeps the line count still marks the file.
      assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]), false);
      assert.strictEqual(tracker.hasPendingChecks(), true);
      files.files.set("src/a.ts", ["a", "function f() {", "  return 42;", "}", "b"]);
      assert.strictEqual(await tracker.checkPending(), true);
      assert.strictEqual(items.get(note.id)?.link?.state, "changed");

      tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
      files.files.set("src/a.ts", SOURCE);
      assert.strictEqual(await tracker.checkPending(), true);
      assert.strictEqual(items.get(note.id)?.link?.state, "ok");
    });

    it("does not mark a file for edits only above or below its links, and reads nothing", async () => {
      const { files, tracker } = setup();
      tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
      tracker.applyEdits("src/a.ts", [{ startLine: 9, endLine: 9, addedLines: 0 }]);
      tracker.applyEdits("src/other.ts", [{ startLine: 0, endLine: 0, addedLines: 0 }]);
      assert.strictEqual(tracker.hasPendingChecks(), false);
      assert.strictEqual(await tracker.checkPending(), false);
      assert.deepStrictEqual(files.reads, []);
    });

    it("changes memory only; flush writes the result once", async () => {
      const { storage, items, files, tracker, note } = setup();
      const saves = storage.saved.length;
      tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      assert.strictEqual(await tracker.checkPending(), true);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 5);
      assert.strictEqual(storage.saved.length, saves);
      assert.strictEqual(tracker.flush(), true);
      assert.strictEqual(storage.saved.length, saves + 1);
      assert.strictEqual(storage.saved[storage.saved.length - 1].items[0].link?.lineStart, 5);
    });

    it("re-checks archived notes of the file too", async () => {
      const { items, files, tracker, note } = setup();
      items.setArchived(note.id, true);
      tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
      files.files.set("src/a.ts", ["a", "function f() {", "  return 42;", "}", "b"]);
      assert.strictEqual(await tracker.checkPending(), true);
      assert.strictEqual(items.get(note.id)?.link?.state, "changed");
    });

    it("skips a file edited again while it was read; that edit leaves it marked for the next run", async () => {
      const { items, files, tracker, note } = setup();
      tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
      files.files.set("src/a.ts", ["a", "function f() {", "  return 42;", "}", "b"]);
      const read = files.readLines.bind(files);
      files.readLines = async (relPath) => {
        const lines = await read(relPath);
        tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
        return lines;
      };
      assert.strictEqual(await tracker.checkPending(), false);
      assert.strictEqual(items.get(note.id)?.link?.state, "ok");
      assert.strictEqual(tracker.hasPendingChecks(), true);
    });

    it("while the storage refuses saves, the result is dropped silently and nothing changes", async () => {
      const { storage, files, tracker } = setup();
      const before = JSON.stringify(storage.getData());
      storage.problem = BLOCKED;
      tracker.applyEdits("src/a.ts", [{ startLine: 2, endLine: 2, addedLines: 0 }]);
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      await tracker.checkPending();
      const savesBefore = storage.saved.length;

      assert.strictEqual(tracker.flush(), false);

      assert.strictEqual(storage.saved.length, savesBefore);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
    });
  });

  describe("archived notes", () => {
    it("refreshAll does not read a file that only archived notes link to", async () => {
      const { storage, items, files, tracker, note } = setup();
      items.setArchived(note.id, true);
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      const savesBefore = storage.saved.length;
      assert.strictEqual(await tracker.refreshAll(), false);
      assert.deepStrictEqual(files.reads, []);
      assert.strictEqual(storage.saved.length, savesBefore);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    });

    it("refreshAll reads a shared file once and moves only the active note's link", async () => {
      const { items, files, tracker, note, typeId } = setup();
      const active = items.create({ typeId, title: "Active", link: { ...items.get(note.id)!.link! } });
      items.setArchived(note.id, true);
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      assert.strictEqual(await tracker.refreshAll(), true);
      assert.deepStrictEqual(files.reads, ["src/a.ts"]);
      assert.strictEqual(items.get(active.id)?.link?.lineStart, 5);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    });

    it("live edits, renames and deletes still reach archived notes", () => {
      const { items, tracker, note } = setup();
      items.setArchived(note.id, true);
      assert.strictEqual(tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]), true);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 4);
      assert.strictEqual(tracker.applyRename("src", "lib"), true);
      assert.strictEqual(items.get(note.id)?.link?.filePath, "lib/a.ts");
      assert.strictEqual(tracker.applyDelete("lib/a.ts"), true);
      assert.strictEqual(items.get(note.id)?.link?.state, "missing");
    });

    it("resolveItem re-finds an archived note's code once it is called", async () => {
      const { items, files, tracker, note } = setup();
      items.setArchived(note.id, true);
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      await tracker.refreshAll();
      items.setArchived(note.id, false);
      assert.strictEqual((await tracker.resolveItem(note.id))?.outcome, "moved");
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 5);
    });
  });

  describe("when the data file was replaced outside this window (git checkout, git pull)", () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-links-"));
    });
    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const LINK: MindStreamLink = { filePath: "src/a.ts", lineStart: 3, state: "ok", anchor: { text: ["return 1;"], before: "function f() {", after: "}" } };

    /** A window that holds the notes of "feature" while the file already holds those of "main". */
    function setupReplaced(mainText?: string) {
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      const storage = StorageService.forDir(dir);
      const items = new ItemsStore(storage);
      const typeId = storage.getData().types[0].id;
      const linked = items.create({ typeId, title: "Linked", link: LINK });
      const base = fs.readFileSync(file, "utf8");
      const mainStorage = StorageService.fromText(base);
      new ItemsStore(mainStorage).create({ typeId, title: "Main only" });
      items.create({ typeId, title: "Feature only" });
      let shown = 0;
      const files = new FakeFiles();
      files.files.set("src/a.ts", SOURCE);
      const tracker = new LinkTracker(items, files, () => {
        const changed = storage.reloadIfExternal();
        shown += changed ? 1 : 0;
        return changed;
      });
      const replace = () => fs.writeFileSync(file, mainText ?? JSON.stringify(mainStorage.getData(), null, 2));
      const titles = () => (JSON.parse(fs.readFileSync(file, "utf8")) as { items: { title: string }[] }).items.map((it) => it.title);
      const storedLink = () => (JSON.parse(fs.readFileSync(file, "utf8")) as { items: { link?: MindStreamLink }[] }).items[0].link;
      return { file, storage, items, files, tracker, linked, replace, titles, storedLink, shown: () => shown };
    }

    it("refreshAll keeps the new file's notes, updates their links, and shows them", async () => {
      const w = setupReplaced();
      w.files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      w.replace();
      assert.strictEqual(await w.tracker.refreshAll(), true);
      assert.deepStrictEqual(w.titles(), ["Linked", "Main only"]);
      assert.strictEqual(w.storedLink()?.lineStart, 5);
      assert.strictEqual(w.shown(), 1);
    });

    it("resolveItem keeps the new file's notes and still finds the code", async () => {
      const w = setupReplaced();
      w.files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      w.replace();
      assert.strictEqual((await w.tracker.resolveItem(w.linked.id))?.link.lineStart, 5);
      assert.deepStrictEqual(w.titles(), ["Linked", "Main only"]);
      assert.strictEqual(w.storedLink()?.lineStart, 5);
    });

    it("flush writes nothing over the new file", () => {
      const w = setupReplaced();
      w.tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
      w.replace();
      const before = fs.readFileSync(w.file, "utf8");
      assert.strictEqual(w.tracker.flush(), false);
      assert.strictEqual(fs.readFileSync(w.file, "utf8"), before);
      assert.strictEqual(w.shown(), 1);
    });

    it("applyRename and applyDelete change the links of the new file's notes only", () => {
      const w = setupReplaced();
      w.replace();
      assert.strictEqual(w.tracker.applyRename("src", "lib"), true);
      assert.deepStrictEqual(w.titles(), ["Linked", "Main only"]);
      assert.strictEqual(w.storedLink()?.filePath, "lib/a.ts");
      w.replace();
      assert.strictEqual(w.tracker.applyDelete("src/a.ts"), true);
      assert.deepStrictEqual(w.titles(), ["Linked", "Main only"]);
      assert.strictEqual(w.storedLink()?.state, "missing");
    });

    it("a file with conflict markers is never written", async () => {
      const conflicted = "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> feature\n";
      const w = setupReplaced(conflicted);
      w.files.files.delete("src/a.ts");
      w.replace();
      assert.strictEqual(await w.tracker.refreshAll(), false);
      assert.strictEqual(w.tracker.applyRename("src", "lib"), false);
      assert.strictEqual(fs.readFileSync(w.file, "utf8"), conflicted);
      assert.strictEqual(w.shown(), 1);
    });
  });

  describe("while the storage refuses saves", () => {
    it("every background write is dropped silently and changes nothing", async () => {
      const { storage, items, files, tracker, note } = setup();
      const before = JSON.stringify(storage.getData());
      storage.problem = BLOCKED;

      tracker.applyEdits("src/a.ts", [{ startLine: 0, endLine: 0, addedLines: 1 }]);
      assert.strictEqual(tracker.flush(), false);
      assert.strictEqual(tracker.applyRename("src", "lib"), false);
      assert.strictEqual(tracker.applyDelete("src/a.ts"), false);
      files.files.delete("src/a.ts");
      assert.strictEqual(await tracker.refreshAll(), false);

      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    });

    it("resolveItem still returns where the code is, without storing it", async () => {
      const { storage, items, files, tracker, note } = setup();
      storage.problem = BLOCKED;
      files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      const r = await tracker.resolveItem(note.id);
      assert.strictEqual(r?.link.lineStart, 5);
      assert.strictEqual(items.get(note.id)?.link?.lineStart, 3);
    });

    it("works normally again once saving is back", () => {
      const { storage, items, tracker, note } = setup();
      storage.problem = BLOCKED;
      assert.strictEqual(tracker.applyRename("src", "lib"), false);
      storage.problem = undefined;
      assert.strictEqual(tracker.applyRename("src", "lib"), true);
      assert.strictEqual(items.get(note.id)?.link?.filePath, "lib/a.ts");
    });
  });
});
