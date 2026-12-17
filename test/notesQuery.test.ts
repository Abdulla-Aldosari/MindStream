/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { buildLinkAt } from "../src/linkResolver";
import { errorCodeOf } from "../src/domainError";
import { GENERAL_CATEGORY_ID, MindStreamLink } from "../src/models";
import { NotesQuery } from "../src/mcp/notesQuery";
import { listPageMax } from "../src/mcp/listSnapshots";
import { NoteFullShape } from "../src/mcp/noteView";
import { AGENT_RULES_VERSION } from "../src/mcp/agentRules";
import { BLOCKED, FakeFiles, InMemoryStorage, UNKNOWN_ID } from "./helpers";

function setup(options: { priority?: boolean } = {}) {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const query = new NotesQuery({ storage, items, types, categories, workPause, links, files, priorityEnabled: () => options.priority !== false });
  const typeId = types.list()[0].id;
  const linkAt = (filePath: string, lineStart: number, lineEnd = lineStart): MindStreamLink => buildLinkAt(filePath, files.files.get(filePath) ?? [], lineStart, lineEnd)!;
  return { storage, items, types, categories, workPause, files, query, typeId, linkAt };
}

/** A budget no note of these tests reaches: `getNote` returns the Full and a list is one page. */
const WIDE = 100_000;

const titles = (r: { notes: { title: string }[] }) => r.notes.map((n) => n.title);
const refuses = (code: string) => (err: unknown) => errorCodeOf(err) === code;

describe("NotesQuery.listNotes filters", () => {
  it("lists the notes that are not archived by default", () => {
    const { query, items, typeId } = setup();
    items.create({ typeId, title: "A" });
    const b = items.create({ typeId, title: "B" });
    items.setArchived(b.id, true);
    const result = query.listNotes(undefined, WIDE);
    assert.deepStrictEqual(titles(result), ["A"]);
    assert.strictEqual(result.total, 1);
  });

  it("filters archived: include and only", () => {
    const { query, items, typeId } = setup();
    items.create({ typeId, title: "A" });
    items.setArchived(items.create({ typeId, title: "B" }).id, true);
    assert.deepStrictEqual(titles(query.listNotes({ archived: "include" }, WIDE)).sort(), ["A", "B"]);
    assert.deepStrictEqual(titles(query.listNotes({ archived: "only" }, WIDE)), ["B"]);
  });

  it("filters by status, type, category, and priority (with none for unassigned)", () => {
    const { query, items, types, categories, typeId } = setup();
    const otherType = types.add("Other");
    const cat = categories.add("Cat");
    items.create({ typeId, title: "pending-high", priority: "high" });
    items.create({ typeId: otherType.id, title: "typed", status: "completed" });
    items.create({ typeId, title: "categorized", categoryId: cat.id, priority: "low" });
    assert.deepStrictEqual(titles(query.listNotes({ status: ["completed"] }, WIDE)), ["typed"]);
    assert.deepStrictEqual(titles(query.listNotes({ typeId: otherType.id }, WIDE)), ["typed"]);
    assert.deepStrictEqual(titles(query.listNotes({ categoryId: cat.id }, WIDE)), ["categorized"]);
    assert.deepStrictEqual(titles(query.listNotes({ priority: ["high"] }, WIDE)), ["pending-high"]);
    assert.deepStrictEqual(titles(query.listNotes({ priority: ["none"] }, WIDE)), ["typed"]);
    assert.deepStrictEqual(titles(query.listNotes({ priority: ["low", "none"] }, WIDE)).sort(), ["categorized", "typed"]);
  });

  it("filters by code link: hasLink and linkState", () => {
    const { query, items, files, typeId, linkAt } = setup();
    files.files.set("a.ts", ["one", "two"]);
    items.create({ typeId, title: "plain" });
    const linked = items.create({ typeId, title: "linked", link: linkAt("a.ts", 1) });
    items.create({ typeId, title: "stale", link: { ...linkAt("a.ts", 2), state: "changed" } });
    assert.deepStrictEqual(titles(query.listNotes({ hasLink: false }, WIDE)), ["plain"]);
    assert.deepStrictEqual(titles(query.listNotes({ hasLink: true }, WIDE)).sort(), ["linked", "stale"]);
    assert.deepStrictEqual(titles(query.listNotes({ linkState: ["changed"] }, WIDE)), ["stale"]);
    assert.deepStrictEqual(titles(query.listNotes({ linkState: ["ok"] }, WIDE)), ["linked"]);
    assert.strictEqual(query.listNotes({ linkState: ["ok"] }, WIDE).notes[0].id, linked.id);
  });

  it("searches the title, the description, and the task titles, ignoring case", () => {
    const { query, items, typeId } = setup();
    items.create({ typeId, title: "Fix SAVE bug" });
    items.create({ typeId, title: "B", description: "mentions Cache here" });
    items.create({ typeId, title: "C", tasks: [{ title: "Check the cache", completed: false }] });
    items.create({ typeId, title: "D" });
    assert.deepStrictEqual(titles(query.listNotes({ text: "save" }, WIDE)), ["Fix SAVE bug"]);
    assert.deepStrictEqual(titles(query.listNotes({ text: "CACHE" }, WIDE)).sort(), ["B", "C"]);
  });

  it("combines filters (every one must match)", () => {
    const { query, items, typeId } = setup();
    items.create({ typeId, title: "A", status: "completed", priority: "high" });
    items.create({ typeId, title: "B", status: "completed", priority: "low" });
    items.create({ typeId, title: "C", status: "pending", priority: "high" });
    assert.deepStrictEqual(titles(query.listNotes({ status: ["completed"], priority: ["high"] }, WIDE)), ["A"]);
    assert.deepStrictEqual(titles(query.listNotes({ status: ["completed"], priority: ["high"], text: "b" }, WIDE)), []);
  });
});

describe("NotesQuery.listNotes order, paging, and input", () => {
  it("orders by priority (critical first, unassigned last), then the latest change first", () => {
    const { query, items, storage, typeId } = setup();
    const low = items.create({ typeId, title: "low", priority: "low" });
    const none = items.create({ typeId, title: "none" });
    const critical = items.create({ typeId, title: "critical", priority: "critical" });
    const olderLow = items.create({ typeId, title: "older-low", priority: "low" });
    const at = (id: string, updatedAt: string) => (storage.getData().items.find((n) => n.id === id)!.updatedAt = updatedAt);
    at(low.id, "2026-11-05T00:00:00.000Z");
    at(olderLow.id, "2026-11-01T00:00:00.000Z");
    at(none.id, "2026-11-09T00:00:00.000Z");
    at(critical.id, "2026-11-02T00:00:00.000Z");
    assert.deepStrictEqual(titles(query.listNotes(undefined, WIDE)), ["critical", "low", "older-low", "none"]);
  });

  it("pages with limit, then with the token and each nextOffset, and reports the total", () => {
    const { query, items, typeId } = setup();
    for (let i = 1; i <= 5; i++) {
      items.create({ typeId, title: `n${i}`, priority: "low" });
    }
    const first = query.listNotes({ limit: 2 }, WIDE);
    assert.strictEqual(first.notes.length, 2);
    assert.strictEqual(first.total, 5);
    assert.strictEqual(first.nextOffset, 2);
    assert.ok(first.token);
    const second = query.listNotes({ token: first.token, offset: 2, limit: 2 }, WIDE);
    assert.strictEqual(second.notes.length, 2);
    assert.strictEqual(new Set([...first.notes, ...second.notes].map((n) => n.id)).size, 4);
    const last = query.listNotes({ token: first.token, offset: 4, limit: 2 }, WIDE);
    assert.strictEqual(last.notes.length, 1);
    assert.strictEqual(last.nextOffset, null);
    assert.throws(() => query.listNotes({ offset: 2 }, WIDE), refuses("INVALID_INPUT"));
  });

  it("applies the page maximum of the client's budget as the default and the highest limit", () => {
    const { query } = setup();
    const max = listPageMax(6_000);
    assert.doesNotThrow(() => query.listNotes({ limit: max }, 6_000));
    assert.throws(() => query.listNotes({ limit: max + 1 }, 6_000), refuses("INVALID_INPUT"));
    assert.doesNotThrow(() => query.listNotes({ limit: max + 1 }, WIDE));
  });

  it("refuses every invalid filter field with INVALID_INPUT", () => {
    const { query } = setup();
    const bad: Record<string, unknown>[] = [
      { status: "completed" },
      { status: [] },
      { status: ["finished"] },
      { typeId: 5 },
      { typeId: "" },
      { categoryId: [] },
      { priority: ["urgent"] },
      { priority: "high" },
      { archived: "maybe" },
      { archived: true },
      { hasLink: "yes" },
      { linkState: ["broken"] },
      { text: "" },
      { text: "   " },
      { text: 4 },
      { limit: 0 },
      { limit: 1.5 },
      { limit: "10" },
      { offset: -1 },
      { offset: 0.5 },
      { unknownField: 1 },
    ];
    for (const filter of bad) {
      assert.throws(() => query.listNotes(filter, WIDE), refuses("INVALID_INPUT"), JSON.stringify(filter));
    }
    assert.throws(() => query.listNotes([] as never, WIDE), refuses("INVALID_INPUT"));
    assert.throws(() => query.listNotes("x" as never, WIDE), refuses("INVALID_INPUT"));
  });

  it("accepts null and an empty filter as no filter", () => {
    const { query, items, typeId } = setup();
    items.create({ typeId, title: "A" });
    assert.strictEqual(query.listNotes(null as never, WIDE).total, 1);
    assert.strictEqual(query.listNotes({}, WIDE).total, 1);
  });
});

describe("NotesQuery.getNote", () => {
  it("returns the note in full with its tasks and the stored link, without reading the file", () => {
    const { query, items, files, typeId, linkAt } = setup();
    files.files.set("a.ts", ["l1", "l2", "l3", "l4", "l5", "l6", "l7"]);
    const note = items.create({ typeId, title: "N", description: "Body", tasks: [{ title: "T", completed: false }], link: linkAt("a.ts", 4, 5) });
    files.reads.length = 0;
    const result = query.getNote(note.id, WIDE) as NoteFullShape;
    assert.strictEqual(result.description, "Body");
    assert.deepStrictEqual(result.tasks, [{ index: 0, title: "T", completed: false }]);
    assert.strictEqual(result.updatedAt, note.updatedAt);
    assert.deepStrictEqual(result.link, { filePath: "a.ts", lineStart: 4, lineEnd: 5 });
    assert.strictEqual(result.linkState, "ok");
    assert.deepStrictEqual(result.taskCounts, { done: 0, total: 1 });
    assert.deepStrictEqual(files.reads, []);
  });

  it("does not re-find moved code: the link is shown as stored", () => {
    const { query, items, files, storage, typeId, linkAt } = setup();
    files.files.set("a.ts", ["x", "target", "y"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 2) }).id;
    files.files.set("a.ts", ["new1", "new2", "x", "target", "y"]);
    const saves = storage.saved.length;
    assert.strictEqual((query.getNote(id, WIDE) as NoteFullShape).link!.lineStart, 2);
    assert.strictEqual(storage.saved.length, saves);
  });

  it("leaves out the link and the counts of a note without them, and gives an empty description and task list", () => {
    const { query, items, typeId } = setup();
    const result = query.getNote(items.create({ typeId, title: "N" }).id, WIDE) as NoteFullShape;
    assert.strictEqual("link" in result, false);
    assert.strictEqual("linkState" in result, false);
    assert.strictEqual("taskCounts" in result, false);
    assert.strictEqual(result.description, "");
    assert.deepStrictEqual(result.tasks, []);
  });

  it("reads an archived note", () => {
    const { query, items, typeId } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    items.setArchived(id, true);
    assert.strictEqual(query.getNote(id, WIDE).archived, true);
  });

  it("refuses an unknown id with NOT_FOUND, and a malformed or non-text id with INVALID_INPUT", () => {
    const { query } = setup();
    assert.throws(() => query.getNote(UNKNOWN_ID, WIDE), refuses("NOT_FOUND"));
    assert.throws(() => query.getNote("gone", WIDE), refuses("INVALID_INPUT"));
    assert.throws(() => query.getNote(undefined, WIDE), refuses("INVALID_INPUT"));
    assert.throws(() => query.getNote(42, WIDE), refuses("INVALID_INPUT"));
  });
});

describe("NotesQuery.getNoteLink", () => {
  it("returns the linked code with context", async () => {
    const { query, items, files, typeId, linkAt } = setup();
    files.files.set("a.ts", ["l1", "l2", "l3", "l4", "l5", "l6", "l7"]);
    const note = items.create({ typeId, title: "N", link: linkAt("a.ts", 4, 5) });
    const result = await query.getNoteLink(note.id, 1, WIDE);
    assert.deepStrictEqual(
      result.excerpt!.lines.map((l) => l.line),
      [3, 4, 5, 6]
    );
    assert.strictEqual(result.excerpt!.linesLeftOut, undefined);
  });

  it("uses 3 lines of context by default and refuses an excerptLines out of range", async () => {
    const { query, items, files, typeId, linkAt } = setup();
    files.files.set(
      "a.ts",
      Array.from({ length: 30 }, (_, i) => `l${i + 1}`)
    );
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 15) }).id;
    assert.strictEqual((await query.getNoteLink(id, undefined, WIDE)).excerpt!.lines.length, 7);
    assert.strictEqual((await query.getNoteLink(id, 0, WIDE)).excerpt!.lines.length, 1);
    assert.strictEqual((await query.getNoteLink(id, 20, WIDE)).excerpt!.lines.length, 30);
    await assert.rejects(query.getNoteLink(id, 21, WIDE), refuses("INVALID_INPUT"));
    await assert.rejects(query.getNoteLink(id, -1, WIDE), refuses("INVALID_INPUT"));
    await assert.rejects(query.getNoteLink(id, "3", WIDE), refuses("INVALID_INPUT"));
  });

  it("returns only the id of a note without a link", async () => {
    const { query, items, typeId } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    assert.deepStrictEqual(await query.getNoteLink(id, undefined, WIDE), { id });
  });

  it("re-finds moved code, stores the new place without raising rev, and excerpts it", async () => {
    const { query, items, files, storage, typeId, linkAt } = setup();
    files.files.set("a.ts", ["x", "target", "y"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 2) }).id;
    const rev = items.get(id)!.rev;
    files.files.set("a.ts", ["new1", "new2", "x", "target", "y"]);
    const result = await query.getNoteLink(id, 0, WIDE);
    assert.strictEqual(result.link!.lineStart, 4);
    assert.strictEqual(result.linkState, "ok");
    assert.strictEqual(result.excerpt!.lines[0].text, "target");
    assert.strictEqual(items.get(id)!.link!.lineStart, 4);
    assert.strictEqual(items.get(id)!.rev, rev);
    assert.ok(storage.saved.length > 0);
  });

  it("reports a link whose code changed, and a missing file as fileMissing", async () => {
    const { query, items, files, typeId, linkAt } = setup();
    files.files.set("a.ts", ["x", "target", "y"]);
    files.files.set("b.ts", ["only"]);
    const changed = items.create({ typeId, title: "C", link: linkAt("a.ts", 2) }).id;
    const missing = items.create({ typeId, title: "M", link: linkAt("b.ts", 1) }).id;
    files.files.set("a.ts", ["completely", "different", "file"]);
    files.files.delete("b.ts");
    const c = await query.getNoteLink(changed, undefined, WIDE);
    assert.strictEqual(c.linkState, "changed");
    assert.ok(c.excerpt);
    const m = await query.getNoteLink(missing, undefined, WIDE);
    assert.strictEqual(m.linkState, "missing");
    assert.strictEqual(m.excerptError, "fileMissing");
    assert.strictEqual(m.excerpt, undefined);
  });

  it("refuses an unknown id with NOT_FOUND, and a malformed id with INVALID_INPUT", async () => {
    const { query } = setup();
    await assert.rejects(query.getNoteLink(UNKNOWN_ID, undefined, WIDE), refuses("NOT_FOUND"));
    await assert.rejects(query.getNoteLink("gone", undefined, WIDE), refuses("INVALID_INPUT"));
  });
});

describe("NotesQuery types, categories, work pause note, and summary", () => {
  it("lists types and categories with their note counts (archived included)", () => {
    const { query, items, types, categories, typeId } = setup();
    const bug = types.add("Bug", "bug");
    const cat = categories.add("Cat");
    categories.setDefaultType(cat.id, bug.id);
    items.create({ typeId: bug.id, title: "A", categoryId: cat.id });
    items.setArchived(items.create({ typeId: bug.id, title: "B" }).id, true);
    const result = query.listTypesAndCategories(undefined, WIDE);
    const typeRow = result.types.find((t) => t.id === bug.id)!;
    assert.deepStrictEqual(typeRow, { id: bug.id, label: "Bug", noteCount: 2, icon: "bug" });
    assert.strictEqual(result.types.find((t) => t.id === typeId)!.noteCount, 0);
    const catRow = result.categories.find((c) => c.id === cat.id)!;
    assert.deepStrictEqual(catRow, { id: cat.id, label: "Cat", noteCount: 1, defaultTypeId: bug.id });
    const general = result.categories.find((c) => c.id === GENERAL_CATEGORY_ID)!;
    assert.deepStrictEqual(general, { id: GENERAL_CATEGORY_ID, label: general.label, noteCount: 1, isDefault: true });
    assert.deepStrictEqual(
      [result.total, result.returned, result.offset, result.nextOffset, result.token],
      [result.types.length + result.categories.length, result.total, 0, null, null]
    );
    assert.strictEqual("expiresIn" in result, false);
  });

  it("reads a never-saved Work Pause note as one empty page, not paused", () => {
    const { query } = setup();
    assert.deepStrictEqual(query.getWorkPauseNote(undefined, WIDE), { page: 1, pages: 1, nextPage: null, text: "", updatedAt: "", paused: false });
  });

  it("reads the Work Pause note text, version, and paused state", () => {
    const { query, workPause } = setup();
    workPause.save("Stopped at the router", true);
    const note = query.getWorkPauseNote(undefined, WIDE);
    assert.strictEqual(note.text, "Stopped at the router");
    assert.strictEqual(note.paused, true);
    assert.strictEqual(note.updatedAt, workPause.get().updatedAt);
  });

  it("counts notes per status, priority, and link state, with archived ones apart", () => {
    const { query, items, typeId, linkAt, files } = setup();
    files.files.set("a.ts", ["x", "y"]);
    items.create({ typeId, title: "A", priority: "critical" });
    items.create({ typeId, title: "B", status: "completed", priority: "low", link: linkAt("a.ts", 1) });
    items.create({ typeId, title: "C", status: "in-progress", link: { ...linkAt("a.ts", 2), state: "missing" } });
    items.setArchived(items.create({ typeId, title: "D", link: linkAt("a.ts", 1) }).id, true);
    const s = query.projectSummary();
    assert.deepStrictEqual(s.statusCounts, { pending: 1, "in-progress": 1, completed: 1, canceled: 0 });
    assert.deepStrictEqual(s.priorityCounts, { critical: 1, high: 0, medium: 0, low: 1, none: 1 });
    assert.strictEqual(s.archivedCount, 1);
    assert.deepStrictEqual(s.linkStateCounts, { ok: 1, changed: 0, missing: 1 });
    assert.strictEqual(s.priorityEnabled, true);
    assert.strictEqual(s.workPaused, false);
    assert.strictEqual(s.storageProblem, null);
    assert.strictEqual("errorCodes" in s, false, "F4: the codes are in the tool description, not in the reply");
    assert.strictEqual(s.agentRulesVersion, AGENT_RULES_VERSION);
  });

  it("reports the agent rules version even while work is paused or saving is off", () => {
    const { query, workPause, storage } = setup();
    workPause.save("Away", true);
    storage.problem = BLOCKED;
    assert.strictEqual(query.projectSummary().agentRulesVersion, AGENT_RULES_VERSION);
  });

  it("reports that priority is off", () => {
    assert.strictEqual(setup({ priority: false }).query.projectSummary().priorityEnabled, false);
  });
});

describe("NotesQuery reads keep working when writes are refused", () => {
  it("reads while work is paused", async () => {
    const { query, items, workPause, typeId } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    workPause.save("Away", true);
    assert.strictEqual(query.listNotes(undefined, WIDE).total, 1);
    assert.strictEqual(query.getNote(id, WIDE).title, "A");
    assert.strictEqual(query.getNoteDescription(id, items.get(id)!.rev, 1, WIDE).page, 1);
    assert.strictEqual(query.getNoteTasks(id, items.get(id)!.rev, 0, WIDE).total, 0);
    assert.strictEqual(query.getNoteMetadata(id, WIDE).id, id);
    assert.deepStrictEqual(await query.getNoteLink(id, undefined, WIDE), { id });
    assert.strictEqual(query.getWorkPauseNote(undefined, WIDE).paused, true);
    assert.strictEqual(query.listTypesAndCategories(undefined, WIDE).types.length > 0, true);
    assert.strictEqual(query.projectSummary().workPaused, true);
  });

  it("reads while saving is off, and writes nothing", async () => {
    const { query, items, storage, typeId } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    storage.problem = BLOCKED;
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    assert.strictEqual(query.listNotes(undefined, WIDE).total, 1);
    assert.strictEqual(query.getNote(id, WIDE).title, "A");
    assert.strictEqual(query.getWorkPauseNote(undefined, WIDE).text, "");
    assert.ok(query.projectSummary().storageProblem?.includes("the stored notes are not valid."));
    assert.ok(!query.projectSummary().storageProblem?.includes("data file"));
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(storage.saved.length, saves);
  });
});
