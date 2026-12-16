/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { StorageError, createEmptyData } from "../src/storage";
import { ArchivedNoteError, ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { DomainError, ERROR_CODES, errorCodeOf } from "../src/domainError";
import { MAX_NOTE_TITLE } from "../src/noteInput";
import { MAX_WORK_PAUSE_TEXT } from "../src/workPause";
import { BLOCKED, FakeFiles, InMemoryStorage, UNKNOWN_ID } from "./helpers";
import { GENERAL_CATEGORY_ID } from "../src/models";

function setup(options: { priority?: boolean } = {}) {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const notes = new NotesService({ storage, items, types, categories, workPause, links, files, priorityEnabled: () => options.priority !== false });
  let changes = 0;
  notes.onDidChange(() => changes++);
  const typeId = storage.getData().types[0].id;
  /** Returns a check that the data and the save count are still what they are now. */
  const snapshot = () => {
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    return () => {
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(storage.saved.length, saves);
    };
  };
  return { storage, items, types, categories, workPause, files, notes, typeId, snapshot, changes: () => changes };
}

describe("NotesService refusals change nothing", () => {
  it("refuses every write while work is paused (WORK_PAUSED), naming the only way out", async () => {
    const { notes, items, workPause, typeId, snapshot, categories } = setup();
    const id = items.create({ typeId, title: "A", tasks: [{ title: "T", completed: false }] }).id;
    const cat = categories.add("C");
    workPause.save("Away", true);
    const unchanged = snapshot();
    const writes: (() => unknown)[] = [
      () => notes.addNote({ title: "B" }),
      () => notes.updateNote(id, { title: "B" }),
      () => notes.updateNote(id, { appendDescription: "x" }),
      () => notes.changeStatus(id, "completed"),
      () => notes.setTaskCompleted(id, 0, "T", true),
      () => notes.deleteNote(id),
      () => notes.addCategory("D"),
      () => notes.renameCategory(cat.id, "E"),
      () => notes.setCategoryDefaultType(cat.id, typeId),
      () => notes.deleteCategory(cat.id),
      () => notes.addType("T2"),
      () => notes.renameType(typeId, "T3"),
      () => notes.setTypeIcon(typeId, "bug"),
      () => notes.deleteType(typeId),
      () => notes.restoreDefaultTypes(),
      () => notes.checkWritable(),
      // Without the user's own panel flag, the note cannot change either.
      () => notes.saveWorkPauseNote("New text", { base: "Away" }),
    ];
    for (const write of writes) {
      assert.throws(
        write,
        (err: unknown) =>
          err instanceof DomainError && err.code === "WORK_PAUSED" && err.message.includes("✓ Work paused - click to resume") && err.message.includes("Nothing was changed.")
      );
    }
    await assert.rejects(notes.setArchived(id, true), code("WORK_PAUSED"));
    unchanged();
  });

  it("lets only the user's own panel edit the Work Pause note while paused", () => {
    const { notes, workPause } = setup();
    workPause.save("Away", true);
    notes.saveWorkPauseNote("Away, back Monday", { base: "Away", userEditWhilePaused: true });
    assert.strictEqual(workPause.get().text, "Away, back Monday");
    assert.strictEqual(workPause.isPaused(), true);
  });

  it("refuses before any change while saving is off (STORAGE_BLOCKED)", async () => {
    const { notes, items, storage, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    storage.problem = BLOCKED;
    const unchanged = snapshot();
    assert.throws(() => notes.addNote({ title: "B" }), StorageError);
    assert.throws(() => notes.changeStatus(id, "completed"), code("STORAGE_BLOCKED"));
    assert.throws(() => notes.addCategory("C"), code("STORAGE_BLOCKED"));
    await assert.rejects(notes.setArchived(id, true), code("STORAGE_BLOCKED"));
    unchanged();
  });

  it("refuses unknown ids (NOT_FOUND) and a non-text id (INVALID_INPUT) instead of doing nothing silently", async () => {
    const { notes, snapshot } = setup();
    const unchanged = snapshot();
    assert.throws(() => notes.updateNote(UNKNOWN_ID, { title: "X" }), code("NOT_FOUND"));
    assert.throws(() => notes.changeStatus(UNKNOWN_ID, "completed"), code("NOT_FOUND"));
    assert.throws(() => notes.setTaskCompleted(UNKNOWN_ID, 0, "T", true), code("NOT_FOUND"));
    assert.throws(() => notes.deleteNote(UNKNOWN_ID), code("NOT_FOUND"));
    assert.throws(() => notes.addNote({ title: "X", typeId: UNKNOWN_ID }), code("NOT_FOUND"));
    assert.throws(() => notes.addNote({ title: "X", typeId: null }), code("INVALID_INPUT"));
    assert.throws(() => notes.addNote({ title: "X", categoryId: UNKNOWN_ID }), code("NOT_FOUND"));
    assert.throws(() => notes.renameCategory(UNKNOWN_ID, "X"), code("NOT_FOUND"));
    assert.throws(() => notes.setCategoryDefaultType(GENERAL_CATEGORY_ID, UNKNOWN_ID), code("NOT_FOUND"));
    assert.throws(() => notes.renameType(UNKNOWN_ID, "X"), code("NOT_FOUND"));
    await assert.rejects(notes.setArchived(UNKNOWN_ID, true), code("NOT_FOUND"));
    unchanged();
  });

  it("refuses writes to an archived note (NOTE_ARCHIVED) but allows unarchiving", async () => {
    const { notes, items, typeId } = setup();
    const id = items.create({ typeId, title: "Frozen", tasks: [{ title: "T", completed: false }] }).id;
    items.setArchived(id, true);
    assert.throws(() => notes.updateNote(id, { title: "X" }), ArchivedNoteError);
    assert.throws(() => notes.changeStatus(id, "completed"), code("NOTE_ARCHIVED"));
    assert.throws(() => notes.setTaskCompleted(id, 0, "T", true), code("NOTE_ARCHIVED"));
    await notes.setArchived(id, false);
    assert.strictEqual(items.get(id)!.archived, false);
  });

  it("every refusal code is listed in ERROR_CODES", () => {
    assert.deepStrictEqual([...ERROR_CODES].sort(), [
      "AMBIGUOUS_MATCH",
      "CONFLICT",
      "DESCRIPTION_EXISTS",
      "DUPLICATE",
      "INVALID_INPUT",
      "LINK_INVALID",
      "LIST_EXPIRED",
      "NOTE_ARCHIVED",
      "NOTE_BUSY",
      "NOT_FOUND",
      "NO_MATCH",
      "STORAGE_BLOCKED",
      "UPLOAD_UNKNOWN",
      "WORK_PAUSED",
      "WRITE_FAILED",
      "WRITE_RECEIPT_TOO_LARGE",
    ]);
    assert.strictEqual(errorCodeOf(new Error("plain")), undefined);
  });
});

const code = (expected: string) => (err: unknown) => errorCodeOf(err) === expected;

describe("NotesService notes", () => {
  it("addNote applies the defaults: General, the category's default type, pending, the default priority", () => {
    const { notes, types, categories, changes } = setup();
    const fix = types.list().find((t) => t.label === "Issue")!;
    const cat = categories.add("Bugs");
    categories.setDefaultType(cat.id, fix.id);
    const plain = notes.addNote({ title: "  Plain  " });
    assert.strictEqual(plain.title, "Plain");
    assert.strictEqual(plain.categoryId, GENERAL_CATEGORY_ID);
    assert.strictEqual(plain.typeId, types.list()[0].id);
    assert.strictEqual(plain.status, "pending");
    assert.strictEqual(plain.priority, "low");
    assert.strictEqual(notes.addNote({ title: "Bug", categoryId: cat.id }).typeId, fix.id);
    assert.strictEqual(changes(), 2);
  });

  it("addNote writes no priority while priority is off, and refuses one that is sent", () => {
    const { notes, snapshot } = setup({ priority: false });
    assert.ok(!("priority" in notes.addNote({ title: "A" })));
    const unchanged = snapshot();
    assert.throws(
      () => notes.addNote({ title: "B", priority: "high" }),
      (err: unknown) => errorCodeOf(err) === "INVALID_INPUT" && /priority is turned off/.test((err as Error).message)
    );
    unchanged();
  });

  it("refuses invalid input (INVALID_INPUT) instead of cutting or guessing it", () => {
    const { notes, snapshot } = setup();
    const unchanged = snapshot();
    const bad: unknown[] = [
      { title: "" },
      { title: 5 },
      { title: "x".repeat(MAX_NOTE_TITLE + 1) },
      { title: "A", status: "rejected" },
      { title: "A", priority: "urgent" },
      { title: "A", description: 7 },
      { title: "A", tasks: "one" },
      { title: "A", tasks: [{ title: "x".repeat(501) }] },
    ];
    for (const input of bad) {
      assert.throws(() => notes.addNote(input as never), code("INVALID_INPUT"));
    }
    unchanged();
  });

  it("updateNote changes only the fields sent and reports each change", () => {
    const { notes, items, typeId } = setup();
    const id = items.create({ typeId, title: "A", description: "Keep", priority: "low" }).id;
    const result = notes.updateNote(id, { title: "B", priority: "high" });
    assert.deepStrictEqual(
      result.changes.map((c) => [c.field, c.before, c.after]),
      [
        ["title", "A", "B"],
        ["priority", "low", "high"],
      ]
    );
    assert.strictEqual(items.get(id)!.description, "Keep");
  });

  it("updateNote with the same values writes nothing", () => {
    const { notes, items, typeId, snapshot, changes } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    const unchanged = snapshot();
    assert.deepStrictEqual(notes.updateNote(id, { title: "A" }).changes, []);
    unchanged();
    assert.strictEqual(changes(), 0);
  });

  it("appendDescription adds a paragraph without a base, trims nothing, and can never overwrite", () => {
    const { notes, items, typeId } = setup();
    const id = items.create({ typeId, title: "A", description: "First.\n" }).id;
    notes.updateNote(id, { appendDescription: "  Cause: locked file.  " });
    // File `08` X3: neither the stored end nor the added text is trimmed; only the blank line is added.
    assert.strictEqual(items.get(id)!.description, "First.\n\n\n  Cause: locked file.  ");
    const empty = items.create({ typeId, title: "B" }).id;
    notes.updateNote(empty, { appendDescription: "Only" });
    assert.strictEqual(items.get(empty)!.description, "Only");
    assert.throws(() => notes.updateNote(id, { appendDescription: "  " }), code("INVALID_INPUT"));
    assert.throws(() => notes.updateNote(id, { appendDescription: "x", description: "y" }, { expectedRev: items.get(id)!.rev }), code("INVALID_INPUT"));
  });

  it("changeStatus reports the status it replaced and writes nothing when it is the same", () => {
    const { notes, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    assert.strictEqual(notes.changeStatus(id, "completed").previous, "pending");
    const unchanged = snapshot();
    assert.strictEqual(notes.changeStatus(id, "completed").previous, "completed");
    unchanged();
    assert.throws(() => notes.changeStatus(id, "rejected"), code("INVALID_INPUT"));
  });

  it("refuses the old status names done and none, and changes nothing", () => {
    const { notes, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    const unchanged = snapshot();
    for (const old of ["done", "none", "Done", "None"]) {
      assert.throws(() => notes.changeStatus(id, old), code("INVALID_INPUT"));
      assert.throws(() => notes.addNote({ title: "B", status: old }), code("INVALID_INPUT"));
    }
    unchanged();
    assert.strictEqual(items.get(id)!.status, "pending");
  });

  it("setArchived re-finds the code of a note when it is unarchived", async () => {
    const { notes, items, files, typeId } = setup();
    const link = { filePath: "src/a.ts", lineStart: 2, state: "ok" as const, anchor: { text: ["return 1;"], before: "function f() {", after: "}" } };
    const id = items.create({ typeId, title: "Linked", link }).id;
    await notes.setArchived(id, true);
    assert.deepStrictEqual(files.reads, []);
    files.files.set("src/a.ts", ["new", "function f() {", "  return 1;", "}"]);
    const result = await notes.setArchived(id, false);
    assert.strictEqual(result.previous, true);
    assert.deepStrictEqual(files.reads, ["src/a.ts"]);
    assert.strictEqual(items.get(id)!.link?.lineStart, 3);
    await assert.rejects(notes.setArchived(id, "no"), code("INVALID_INPUT"));
  });
});

describe("NotesService concurrency", () => {
  /** A note read by an automated caller at rev 1, then edited by the user (rev 2). */
  function readThenChangedElsewhere() {
    const ctx = setup();
    const note = ctx.items.create({ typeId: ctx.typeId, title: "Fix save", description: "Line 40", tasks: [{ title: "Repro", completed: false }] });
    const readRev = note.rev;
    ctx.items.update(note.id, { description: "Line 40, also line 52" });
    return { ...ctx, id: note.id, readRev };
  }

  it("replacing the description or the tasks without a base is refused, so a stale copy can never overwrite", () => {
    const { notes, id, snapshot } = readThenChangedElsewhere();
    const unchanged = snapshot();
    assert.throws(
      () => notes.updateNote(id, { description: "From an old copy" }),
      (err: unknown) => errorCodeOf(err) === "INVALID_INPUT" && /needs the version it is based on/.test((err as Error).message)
    );
    assert.throws(() => notes.updateNote(id, { tasks: [] }), code("INVALID_INPUT"));
    unchanged();
  });

  it("refuses a rewrite based on an older read (CONFLICT) with the note id and its current rev only, never the note", () => {
    const { notes, id, readRev, snapshot } = readThenChangedElsewhere();
    const unchanged = snapshot();
    assert.strictEqual(readRev, 1);
    assert.throws(
      () => notes.updateNote(id, { description: "Line 40. Fixed." }, { expectedRev: readRev }),
      (err: unknown) =>
        err instanceof DomainError &&
        err.code === "CONFLICT" &&
        JSON.stringify(err.fields) === JSON.stringify({ id, rev: 2 }) &&
        /the note changed since your rev 1 \(now 2\)/.test(err.message)
    );
    unchanged();
  });

  it("succeeds once the caller re-reads and redoes the change on the current content", () => {
    const { notes, items, id } = readThenChangedElsewhere();
    const current = notes.getNote(id);
    notes.updateNote(id, { description: `${current.description}. Fixed.` }, { expectedRev: current.rev });
    assert.strictEqual(items.get(id)!.description, "Line 40, also line 52. Fixed.");
  });

  it("commands need no base: status, append, a single task, and other fields still work on a note changed elsewhere", () => {
    const { notes, items, id } = readThenChangedElsewhere();
    notes.changeStatus(id, "in-progress");
    notes.updateNote(id, { appendDescription: "Verified by hand." });
    notes.setTaskCompleted(id, 0, "Repro", true);
    notes.updateNote(id, { title: "Fix the save", priority: "critical" });
    const note = items.get(id)!;
    assert.strictEqual(note.status, "in-progress");
    assert.strictEqual(note.description, "Line 40, also line 52\n\nVerified by hand.");
    assert.strictEqual(note.tasks?.[0].completed, true);
    assert.strictEqual(note.priority, "critical");
  });

  it("a stale task position is a CONFLICT, never a check on the wrong task", () => {
    const { notes, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "G", tasks: [{ title: "One", completed: false }] }).id;
    items.update(id, {
      tasks: [
        { title: "Zero", completed: false },
        { title: "One", completed: false },
      ],
    });
    const unchanged = snapshot();
    assert.throws(() => notes.setTaskCompleted(id, 0, "One", true), code("CONFLICT"));
    unchanged();
  });

  it("a write first picks up a change made outside this instance", () => {
    const { notes, storage, items, typeId, changes } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    let reloads = 0;
    storage.reloadIfExternal = () => {
      reloads++;
      return reloads === 1;
    };
    notes.changeStatus(id, "completed");
    assert.strictEqual(reloads, 1);
    // One notice for the outside change, one for the write.
    assert.strictEqual(changes(), 2);
  });
});

describe("NotesService code links", () => {
  it("linkFor builds the link from the file content, as the editor command does", async () => {
    const { notes, files } = setup();
    files.files.set("src/a.ts", ["a", "function f() {", "  return 1;", "}"]);
    const link = await notes.linkFor({ filePath: "src/a.ts", lineStart: 2, lineEnd: 3 });
    assert.deepStrictEqual(
      { filePath: link.filePath, lineStart: link.lineStart, lineEnd: link.lineEnd, state: link.state },
      { filePath: "src/a.ts", lineStart: 2, lineEnd: 3, state: "ok" }
    );
    assert.deepStrictEqual(link.anchor?.text, ["function f() {", "return 1;"]);
    const note = notes.addNote({ title: "Linked" }, link);
    assert.strictEqual(note.link?.filePath, "src/a.ts");
  });

  it("linkFor refuses (LINK_INVALID) paths outside the project, missing files, and lines the file does not have", async () => {
    const { notes, files } = setup();
    files.files.set("src/a.ts", ["one", "two"]);
    for (const location of [
      { filePath: "../secret.txt", lineStart: 1 },
      { filePath: "/etc/passwd", lineStart: 1 },
      { filePath: "C:/x.ts", lineStart: 1 },
      { filePath: "src\\a.ts", lineStart: 1 },
      { filePath: "src/missing.ts", lineStart: 1 },
      { filePath: "src/a.ts", lineStart: 0 },
      { filePath: "src/a.ts", lineStart: 2, lineEnd: 1 },
      { filePath: "src/a.ts", lineStart: 3 },
      { filePath: "src/a.ts", lineStart: 1, lineEnd: 9 },
    ]) {
      await assert.rejects(notes.linkFor(location), code("LINK_INVALID"));
    }
  });

  it("addNote refuses a malformed link and stores nothing", () => {
    const { notes, snapshot } = setup();
    const unchanged = snapshot();
    assert.throws(() => notes.addNote({ title: "A" }, { filePath: "../x", lineStart: 1, state: "ok" }), code("LINK_INVALID"));
    unchanged();
  });
});

describe("NotesService categories and types", () => {
  it("adds trimmed names and refuses a name already in use (DUPLICATE), naming the existing entry", () => {
    const { notes, snapshot } = setup();
    const cat = notes.addCategory("  Before   Release ");
    assert.strictEqual(cat.label, "Before Release");
    const unchanged = snapshot();
    assert.throws(
      () => notes.addCategory("before release"),
      (err: unknown) => err instanceof DomainError && err.code === "DUPLICATE" && err.fields?.id === cat.id && err.fields?.label === "Before Release"
    );
    assert.throws(() => notes.addType("issue"), code("DUPLICATE"));
    assert.throws(() => notes.addCategory(""), code("INVALID_INPUT"));
    assert.throws(() => notes.addType("Bug", "<b>"), code("INVALID_INPUT"));
    unchanged();
  });

  it("deleteCategory removes the category and its notes in one save; the built-in one is refused", () => {
    const { notes, items, storage, typeId, snapshot } = setup();
    const cat = notes.addCategory("Temp");
    items.create({ typeId, title: "In it", categoryId: cat.id });
    items.create({ typeId, title: "Elsewhere" });
    const saves = storage.saved.length;
    assert.strictEqual(notes.deleteCategory(cat.id), 1);
    assert.strictEqual(storage.saved.length, saves + 1);
    assert.deepStrictEqual(
      items.list(true).map((n) => n.title),
      ["Elsewhere"]
    );
    const unchanged = snapshot();
    assert.throws(() => notes.deleteCategory(GENERAL_CATEGORY_ID), code("INVALID_INPUT"));
    unchanged();
  });

  it("a refused category delete leaves the category and its notes", () => {
    const { notes, items, storage, typeId, snapshot } = setup();
    const cat = notes.addCategory("Temp");
    items.create({ typeId, title: "In it", categoryId: cat.id });
    const unchanged = snapshot();
    storage.problem = BLOCKED;
    assert.throws(() => notes.deleteCategory(cat.id), StorageError);
    unchanged();
  });

  it("deleteType refuses the last type or one in use, with a reason", () => {
    const { notes, items, types, typeId, snapshot } = setup();
    items.create({ typeId, title: "Uses it" });
    const unchanged = snapshot();
    assert.throws(
      () => notes.deleteType(typeId),
      (err: unknown) => errorCodeOf(err) === "INVALID_INPUT" && /used by 1 note/.test((err as Error).message)
    );
    unchanged();
    for (const t of types.list().slice(1)) {
      notes.deleteType(t.id);
    }
    assert.match(notes.typeDeletionProblem(typeId) ?? "", /last type/);
  });

  it("restoreDefaultTypes adds the missing ones once and tells the listeners", () => {
    const { notes, types, changes } = setup();
    const removed = types.list().slice(-2);
    for (const t of removed) {
      types.remove(t.id);
    }
    const before = changes();
    assert.deepStrictEqual(
      notes.restoreDefaultTypes().map((t) => t.label),
      removed.map((t) => t.label)
    );
    assert.strictEqual(changes(), before + 1);
    assert.strictEqual(types.list().length, 11);
  });

  it("restoreDefaultTypes writes and notifies nothing when no default is missing", () => {
    const { notes, snapshot, changes } = setup();
    const unchanged = snapshot();
    const before = changes();
    assert.deepStrictEqual(notes.restoreDefaultTypes(), []);
    unchanged();
    assert.strictEqual(changes(), before);
  });

  it("restoreDefaultTypes refuses while saving is off and changes nothing", () => {
    const { notes, types, storage, snapshot } = setup();
    types.remove(types.list()[3].id);
    const unchanged = snapshot();
    storage.problem = BLOCKED;
    assert.throws(() => notes.restoreDefaultTypes(), code("STORAGE_BLOCKED"));
    unchanged();
  });

  it("renames and icons write nothing when unchanged", () => {
    const { notes, typeId, types, snapshot } = setup();
    const label = types.get(typeId)!.label;
    const icon = types.get(typeId)!.icon;
    const unchanged = snapshot();
    notes.renameType(typeId, label);
    notes.setTypeIcon(typeId, icon);
    unchanged();
  });
});

describe("NotesService Work Pause note", () => {
  it("saves a first note without a base, then needs one to replace it", () => {
    const { notes, workPause } = setup();
    notes.saveWorkPauseNote("  Stopped at the storage tests  ");
    assert.strictEqual(workPause.get().text, "Stopped at the storage tests");
    assert.throws(() => notes.saveWorkPauseNote("Replaced"), code("INVALID_INPUT"));
    notes.saveWorkPauseNote("Replaced", { base: "Stopped at the storage tests" });
    assert.strictEqual(workPause.get().text, "Replaced");
  });

  it("takes no expectedRev: only the text the user edited (base) can replace the note", () => {
    const { notes, workPause, snapshot } = setup();
    notes.saveWorkPauseNote("Mine");
    const unchanged = snapshot();
    const options = { expectedRev: 1 } as unknown as Parameters<NotesService["saveWorkPauseNote"]>[1];
    assert.throws(() => notes.saveWorkPauseNote("Agent text", options), code("INVALID_INPUT"));
    assert.strictEqual(workPause.get().text, "Mine");
    unchanged();
  });

  it("refuses a text based on an older version (CONFLICT), keeping the newer one", () => {
    const { notes, workPause, snapshot } = setup();
    notes.saveWorkPauseNote("Mine");
    const readAt = workPause.get().updatedAt;
    workPause.save("Written elsewhere");
    (workPause.get() as { updatedAt: string }).updatedAt = "changed";
    workPause.save("Written elsewhere, again");
    const unchanged = snapshot();
    assert.throws(() => notes.saveWorkPauseNote("Old copy", { base: "Mine" }), code("CONFLICT"));
    assert.ok(readAt);
    unchanged();
  });

  it("refuses an empty or too long text instead of cutting it", () => {
    const { notes, snapshot } = setup();
    const unchanged = snapshot();
    assert.throws(() => notes.saveWorkPauseNote("   "), code("INVALID_INPUT"));
    assert.throws(() => notes.saveWorkPauseNote("x".repeat(MAX_WORK_PAUSE_TEXT + 1)), code("INVALID_INPUT"));
    unchanged();
  });

  it("accepts a text of exactly the limit and stores it whole", () => {
    const { notes } = setup();
    const text = "x".repeat(MAX_WORK_PAUSE_TEXT);
    assert.strictEqual(notes.saveWorkPauseNote(text).note.text, text);
  });

  it("an unchanged text writes nothing, but a pause request with it still pauses", () => {
    const { notes, workPause, snapshot } = setup();
    notes.saveWorkPauseNote("Same");
    const unchanged = snapshot();
    assert.strictEqual(notes.saveWorkPauseNote("Same", { base: "Same" }).changed, false);
    unchanged();
    notes.saveWorkPauseNote("Same", { base: "Same", pause: true });
    assert.strictEqual(workPause.isPaused(), true);
  });

  describe("deleteWorkPauseNote", () => {
    it("deletes the note while paused, which resumes work, in one write", () => {
      const { notes, workPause, storage, changes } = setup();
      workPause.save("Away", true);
      const saves = storage.saved.length;
      const before = changes();
      notes.deleteWorkPauseNote("Away");
      assert.strictEqual(workPause.isPaused(), false);
      assert.strictEqual(workPause.get().text, "");
      assert.ok(!("workPauseNote" in storage.getData()));
      assert.strictEqual(storage.saved.length, saves + 1);
      assert.strictEqual(changes(), before + 1);
    });

    it("matches the shown text ignoring line endings and outer spaces", () => {
      const { notes, workPause } = setup();
      workPause.save("Line 1\nLine 2", true);
      notes.deleteWorkPauseNote("  Line 1\r\nLine 2 ");
      assert.strictEqual(workPause.get().text, "");
    });

    it("refuses (CONFLICT) when the note changed since it was shown, changing nothing", () => {
      const { notes, workPause, snapshot } = setup();
      workPause.save("Newer text", true);
      const unchanged = snapshot();
      assert.throws(() => notes.deleteWorkPauseNote("Older text"), code("CONFLICT"));
      assert.throws(() => notes.deleteWorkPauseNote(undefined), code("CONFLICT"));
      unchanged();
    });

    it("refuses (INVALID_INPUT) when there is no note", () => {
      const { notes, snapshot } = setup();
      const unchanged = snapshot();
      assert.throws(() => notes.deleteWorkPauseNote(""), code("INVALID_INPUT"));
      unchanged();
    });

    it("refuses while saving is off (STORAGE_BLOCKED): the note and the lock stay", () => {
      const { notes, workPause, storage, snapshot } = setup();
      workPause.save("Away", true);
      storage.problem = BLOCKED;
      const unchanged = snapshot();
      assert.throws(() => notes.checkWorkPauseNoteDeletable("Away"), code("STORAGE_BLOCKED"));
      assert.throws(() => notes.deleteWorkPauseNote("Away"), code("STORAGE_BLOCKED"));
      assert.strictEqual(workPause.isPaused(), true);
      unchanged();
    });
  });
});
