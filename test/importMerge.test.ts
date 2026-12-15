/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { isNewer, labelKey, planMerge, sameNoteContent } from "../src/importMerge";
import { GENERAL_CATEGORY_ID, MindStreamCategoryDef, MindStreamData, MindStreamItem, MindStreamTypeDef } from "../src/models";
import { createEmptyData } from "../src/storage";

function data(partial: Partial<MindStreamData>): MindStreamData {
  return {
    version: 1,
    workspaceID: "p8x2m4ka",
    types: [],
    categories: [{ id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "x" }],
    items: [],
    ...partial,
  };
}

function type(id: string, label: string, extra: Partial<MindStreamTypeDef> = {}): MindStreamTypeDef {
  return { id, label, createdAt: "x", ...extra };
}

function category(id: string, label: string, extra: Partial<MindStreamCategoryDef> = {}): MindStreamCategoryDef {
  return { id, label, createdAt: "x", ...extra };
}

function note(id: string, extra: Partial<MindStreamItem> = {}): MindStreamItem {
  return {
    id,
    typeId: "t",
    categoryId: GENERAL_CATEGORY_ID,
    title: id,
    status: "pending",
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    rev: 1,
    ...extra,
  };
}

describe("labelKey", () => {
  it("ignores case, outer spaces and repeated spaces", () => {
    assert.strictEqual(labelKey("  Before   Release "), labelKey("before release"));
    assert.strictEqual(labelKey("BUG"), "bug");
  });

  it("keeps Arabic names as they are", () => {
    assert.strictEqual(labelKey(" خطة  عمل "), "خطة عمل");
  });
});

describe("planMerge: types and categories", () => {
  it("never repeats the default types of two projects (same names, different ids)", () => {
    const target = createEmptyData();
    const incoming = createEmptyData();
    incoming.items.push(note("i1", { typeId: incoming.types[2].id }));

    const { data: merged, summary } = planMerge(target, incoming);

    assert.strictEqual(merged.types.length, target.types.length);
    assert.strictEqual(merged.categories.length, target.categories.length);
    assert.strictEqual(summary.typesAdded, 0);
    assert.strictEqual(summary.typesMatched, incoming.types.length);
    // The imported note now points at the current type with the same name.
    assert.strictEqual(merged.items[0].typeId, target.types[2].id);
  });

  it("matches names regardless of case and spaces, and keeps the current icon, color and order", () => {
    const target = data({ types: [type("a", "Bug", { icon: "bug", color: "#f00", order: 10 })], categories: [category("c1", "Before Release", { order: 10 })] });
    const incoming = data({
      types: [type("b", " bug ", { icon: "note", color: "#0f0", order: 99 })],
      categories: [category("c2", "before   release", { order: 99 })],
      items: [note("i1", { typeId: "b", categoryId: "c2" })],
    });

    const { data: merged } = planMerge(target, incoming);

    assert.deepStrictEqual(merged.types, [type("a", "Bug", { icon: "bug", color: "#f00", order: 10 })]);
    assert.deepStrictEqual(merged.categories, [category("c1", "Before Release", { order: 10 })]);
    assert.strictEqual(merged.items[0].typeId, "a");
    assert.strictEqual(merged.items[0].categoryId, "c1");
  });

  it("a name match wins over an id match (an entry renamed on one side)", () => {
    // Current: Bug = A, Defect = B. Imported: Bug = B (Defect was renamed to Bug there).
    const target = data({ types: [type("A", "Bug"), type("B", "Defect")] });
    const incoming = data({ types: [type("B", "Bug")], items: [note("i1", { typeId: "B" })] });

    const { data: merged } = planMerge(target, incoming);

    assert.strictEqual(merged.types.length, 2);
    assert.strictEqual(merged.items[0].typeId, "A");
  });

  it("an id match without a name match is the same entry renamed: kept with the current name", () => {
    const target = data({ types: [type("A", "Bug")] });
    const incoming = data({ types: [type("A", "Defect")], items: [note("i1", { typeId: "A" })] });

    const { data: merged, summary } = planMerge(target, incoming);

    assert.deepStrictEqual(
      merged.types.map((t) => t.label),
      ["Bug"]
    );
    assert.strictEqual(summary.typesMatched, 1);
    assert.strictEqual(merged.items[0].typeId, "A");
  });

  it("adds new types and categories after the current ones in order", () => {
    const target = data({ types: [type("a", "Bug", { order: 30 })] });
    const incoming = data({ types: [type("b", "Idea", { order: 5 })], categories: [category("c9", "Later", { order: 1 })] });

    const { data: merged, summary } = planMerge(target, incoming);

    assert.strictEqual(merged.types[1].id, "b");
    assert.strictEqual(merged.types[1].order, 40);
    assert.strictEqual(merged.categories[1].id, "c9");
    assert.strictEqual(merged.categories[1].order, 10);
    assert.strictEqual(summary.typesAdded, 1);
    assert.strictEqual(summary.categoriesAdded, 1);
  });

  it("moves the default type of an imported category to the matching current type", () => {
    const target = data({ types: [type("a", "Bug")] });
    const incoming = data({ types: [type("b", "bug")], categories: [category("c2", "Release", { defaultTypeId: "b" })] });

    const { data: merged } = planMerge(target, incoming);

    assert.strictEqual(merged.categories.find((c) => c.id === "c2")?.defaultTypeId, "a");
  });

  it("maps every id once, so a note is never moved twice", () => {
    // Imported B is the current A by name; imported A ("Task") is the current A by id.
    const target = data({ types: [type("A", "Bug")] });
    const incoming = data({ types: [type("B", "Bug"), type("A", "Task")], items: [note("i1", { typeId: "B" }), note("i2", { typeId: "A" })] });

    const { data: merged } = planMerge(target, incoming);

    assert.strictEqual(merged.items.find((n) => n.id === "i1")?.typeId, "A");
    assert.strictEqual(merged.items.find((n) => n.id === "i2")?.typeId, "A");
    assert.strictEqual(merged.types.length, 1);
  });

  it("changes neither input", () => {
    const target = data({ types: [type("a", "Bug")], items: [note("i1")] });
    const incoming = data({ types: [type("b", "Idea")], items: [note("i1", { title: "Changed" }), note("i2")] });
    const before = JSON.stringify([target, incoming]);

    planMerge(target, incoming);

    assert.strictEqual(JSON.stringify([target, incoming]), before);
  });
});

describe("sameNoteContent", () => {
  it("ignores key order, the state and code snapshot of a link", () => {
    const link = { filePath: "a.ts", lineStart: 1, state: "ok" as const, anchor: { text: ["x"], before: "", after: "" } };
    const a = note("i1", { link });
    const b = { ...note("i1"), link: { ...link, state: "changed" as const, anchor: { text: ["y"], before: "a", after: "b" } } };
    const reordered = Object.fromEntries(Object.entries(b).reverse()) as unknown as MindStreamItem;
    assert.strictEqual(sameNoteContent(a, reordered), true);
  });

  it("ignores every date: created, updated, completed, canceled, archived", () => {
    const a = note("i1", { status: "completed", completedAt: "2026-01-01T00:00:00.000Z", archived: true, archivedAt: "2026-01-02T00:00:00.000Z" });
    const b = note("i1", {
      status: "completed",
      completedAt: "2026-05-01T00:00:00.000Z",
      archived: true,
      archivedAt: "2026-05-02T00:00:00.000Z",
      canceledAt: "2026-05-03T00:00:00.000Z",
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-12-04T23:51:41.665Z",
    });
    assert.strictEqual(sameNoteContent(a, b), true);
  });

  it("ignores an old statusHistory and any other key the user does not see", () => {
    const withHistory = { ...note("i1"), statusHistory: [{ status: "pending", at: "2026-10-04T17:42:25.937Z" }] } as MindStreamItem;
    assert.strictEqual(sameNoteContent(note("i1"), withHistory), true);
    assert.strictEqual(sameNoteContent(note("i1"), { ...note("i1"), futureField: 1 } as MindStreamItem), true);
  });

  it("reads an absent description, priority, task list, or end line like an empty one", () => {
    assert.strictEqual(sameNoteContent(note("i1"), note("i1", { description: "" })), true);
    assert.strictEqual(
      sameNoteContent(note("i1", { link: { filePath: "a.ts", lineStart: 3, state: "ok" } }), note("i1", { link: { filePath: "a.ts", lineStart: 3, lineEnd: 3, state: "ok" } })),
      true
    );
    assert.strictEqual(sameNoteContent(note("i1"), note("i1", { tasks: [] })), true);
  });

  it("sees every visible difference", () => {
    const base = note("i1", { description: "d", priority: "high", tasks: [{ title: "a", completed: false }], link: { filePath: "a.ts", lineStart: 1, state: "ok" } });
    const changes: Partial<MindStreamItem>[] = [
      { title: "x" },
      { description: "other" },
      { typeId: "other" },
      { categoryId: "other" },
      { status: "in-progress" },
      { priority: "low" },
      { archived: true },
      { tasks: [{ title: "a", completed: true }] },
      { tasks: [{ title: "b", completed: false }] },
      { link: { filePath: "b.ts", lineStart: 1, state: "ok" } },
      { link: { filePath: "a.ts", lineStart: 1, lineEnd: 4, state: "ok" } },
    ];
    for (const change of changes) {
      assert.strictEqual(sameNoteContent(base, { ...base, ...change }), false, JSON.stringify(change));
    }
    const withoutLink: MindStreamItem = { ...base };
    delete withoutLink.link;
    assert.strictEqual(sameNoteContent(base, withoutLink), false);
  });

  it("the same note saved later without a visible change is not an update", () => {
    const target = data({ items: [note("i1", { updatedAt: "2026-11-24T17:35:06.425Z" })] });
    const incoming = data({ items: [note("i1", { updatedAt: "2026-12-04T23:51:41.665Z" })] });
    const { data: merged, summary } = planMerge(target, incoming);
    assert.strictEqual(summary.notesUpdated, 0);
    assert.strictEqual(summary.notesUnchanged, 1);
    assert.strictEqual(merged.items[0].updatedAt, "2026-11-24T17:35:06.425Z");
  });
});

describe("isNewer", () => {
  it("compares times, and a tie is not newer", () => {
    assert.strictEqual(isNewer("2026-06-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"), true);
    assert.strictEqual(isNewer("2026-01-01T00:00:00.000Z", "2026-06-01T00:00:00.000Z"), false);
    assert.strictEqual(isNewer("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"), false);
  });

  it("a missing or invalid time is never newer, and loses to a valid one", () => {
    assert.strictEqual(isNewer(undefined, "2026-01-01T00:00:00.000Z"), false);
    assert.strictEqual(isNewer("not a date", "2026-01-01T00:00:00.000Z"), false);
    assert.strictEqual(isNewer("2026-01-01T00:00:00.000Z", undefined), true);
    assert.strictEqual(isNewer("2026-01-01T00:00:00.000Z", "x"), true);
    assert.strictEqual(isNewer(undefined, undefined), false);
  });
});

describe("planMerge: notes (newest wins)", () => {
  const older = "2026-01-01T00:00:00.000Z";
  const newer = "2026-06-01T00:00:00.000Z";

  function setup(currentAt: string, importedAt: string) {
    const target = data({ items: [note("i1", { title: "Mine", updatedAt: currentAt }), note("i2")] });
    const incoming = data({ items: [note("i1", { title: "Theirs", updatedAt: importedAt }), note("i2"), note("i3")] });
    return { target, incoming };
  }

  it("adds new notes and skips notes that look the same", () => {
    const { target, incoming } = setup(older, older);
    incoming.items[0] = note("i1", { title: "Mine", updatedAt: newer });

    const { data: merged, summary } = planMerge(target, incoming);

    assert.deepStrictEqual(
      merged.items.map((n) => n.id),
      ["i1", "i2", "i3"]
    );
    assert.strictEqual(summary.notesAdded, 1);
    assert.strictEqual(summary.notesUnchanged, 2);
    assert.strictEqual(summary.notesUpdated, 0);
    // A newer date alone changes nothing: the current note keeps its dates.
    assert.strictEqual(merged.items[0].updatedAt, older);
  });

  it("a newer imported note replaces the current one in place, with all its fields", () => {
    const { target, incoming } = setup(older, newer);
    const { data: merged, summary } = planMerge(target, incoming);
    assert.strictEqual(merged.items[0].id, "i1");
    assert.strictEqual(merged.items[0].title, "Theirs");
    assert.strictEqual(merged.items[0].updatedAt, newer);
    assert.strictEqual(merged.items.length, 3);
    assert.strictEqual(summary.notesUpdated, 1);
    assert.strictEqual(summary.notesKept, 0);
  });

  it("an older imported note, a tie, or a missing date keeps the current one", () => {
    for (const [currentAt, importedAt] of [
      [newer, older],
      [older, older],
      [older, ""],
    ]) {
      const { target, incoming } = setup(currentAt, importedAt);
      const { data: merged, summary } = planMerge(target, incoming);
      assert.strictEqual(merged.items[0].title, "Mine", `${currentAt} vs ${importedAt}`);
      assert.strictEqual(summary.notesKept, 1);
      assert.strictEqual(summary.notesUpdated, 0);
    }
  });

  it("a newer note moved to another category takes its category (matched by name)", () => {
    const target = data({
      categories: [category(GENERAL_CATEGORY_ID, "General"), category("c-mine", "Features")],
      items: [note("i1", { categoryId: "c-mine", updatedAt: older })],
    });
    const incoming = data({
      categories: [category(GENERAL_CATEGORY_ID, "General"), category("c-theirs", "Features")],
      items: [note("i1", { categoryId: GENERAL_CATEGORY_ID, updatedAt: newer })],
    });
    const { data: merged } = planMerge(target, incoming);
    assert.strictEqual(merged.items[0].categoryId, GENERAL_CATEGORY_ID);
    assert.strictEqual(merged.categories.length, 2);
  });

  it("never removes a note that the file does not have", () => {
    const target = data({ items: [note("i1"), note("only-here")] });
    const incoming = data({ items: [note("i1")] });
    assert.ok(planMerge(target, incoming).data.items.some((n) => n.id === "only-here"));
  });

  it("merging the same file twice adds nothing the second time", () => {
    const target = createEmptyData();
    target.items.push(note("mine", { typeId: target.types[0].id }));
    const incoming = createEmptyData();
    incoming.categories.push(category("c-new", "Release"));
    incoming.items.push(note("theirs", { typeId: incoming.types[1].id, categoryId: "c-new" }));

    const once = planMerge(target, incoming).data;
    const twice = planMerge(once, incoming);

    assert.deepStrictEqual(twice.data, once);
    assert.strictEqual(twice.summary.notesAdded + twice.summary.typesAdded + twice.summary.categoriesAdded, 0);
  });

  it("keeps the current Work Pause note", () => {
    const target = data({ workPauseNote: { text: "Mine", updatedAt: "", paused: false } });
    const incoming = data({ workPauseNote: { text: "Theirs", updatedAt: "", paused: false } });
    assert.strictEqual(planMerge(target, incoming).data.workPauseNote?.text, "Mine");
  });
});
