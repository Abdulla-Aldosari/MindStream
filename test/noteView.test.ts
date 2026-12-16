/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { MindStreamItem, MindStreamLink } from "../src/models";
import { noteFullShape, noteMetadata, noteSummaryShape, toNoteSummary } from "../src/mcp/noteView";

const types = { label: (id: string) => (id === "t1" ? "Bug" : "(Deleted type)") };
const categories = { label: (id: string) => (id === "c1" ? "Release" : "(Deleted category)") };

function note(overrides: Partial<MindStreamItem> = {}): MindStreamItem {
  return {
    id: "n1",
    typeId: "t1",
    categoryId: "c1",
    title: "Fix save",
    status: "pending",
    archived: false,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-02T10:00:00.000Z",
    rev: 1,
    ...overrides,
  };
}

const link: MindStreamLink = { filePath: "src/a.ts", lineStart: 5, lineEnd: 6, anchor: { text: ["secret anchor"], before: "", after: "" }, state: "changed" };
const twoTasks = [
  { title: "a", completed: true },
  { title: "b", completed: false },
];

describe("toNoteSummary", () => {
  it("carries ids and labels side by side, with no priority as null", () => {
    const s = toNoteSummary(note(), types, categories);
    assert.deepStrictEqual(s.type, { id: "t1", label: "Bug" });
    assert.deepStrictEqual(s.category, { id: "c1", label: "Release" });
    assert.strictEqual(s.priority, null);
    assert.strictEqual(s.linkState, null);
    assert.strictEqual(s.archived, false);
    assert.strictEqual("tasks" in s, false);
    assert.strictEqual("completedAt" in s, false);
  });

  it("carries the note's rev in every shape, right after the id", () => {
    const item = note({ rev: 7 });
    for (const view of [toNoteSummary(item, types, categories), noteSummaryShape(item), noteFullShape(item, types, categories), noteMetadata(item, types, categories)]) {
      assert.strictEqual(view.rev, 7);
      assert.deepStrictEqual(Object.keys(view).slice(0, 2), ["id", "rev"]);
    }
  });

  it("reads a deleted type or category as its placeholder label, keeping the id", () => {
    const s = toNoteSummary(note({ typeId: "gone", categoryId: "gone2" }), types, categories);
    assert.deepStrictEqual(s.type, { id: "gone", label: "(Deleted type)" });
    assert.deepStrictEqual(s.category, { id: "gone2", label: "(Deleted category)" });
  });

  it("counts completed tasks, and reports the outcome times and link state", () => {
    const s = toNoteSummary(note({ priority: "high", status: "completed", completedAt: "d", tasks: twoTasks, link }), types, categories);
    assert.deepStrictEqual(s.tasks, { completed: 1, total: 2 });
    assert.strictEqual(s.priority, "high");
    assert.strictEqual(s.completedAt, "d");
    assert.strictEqual(s.linkState, "changed");
  });

  it("reports canceledAt for a canceled note", () => {
    assert.strictEqual(toNoteSummary(note({ status: "canceled", canceledAt: "c" }), types, categories).canceledAt, "c");
  });
});

describe("noteSummaryShape (get_note Summary)", () => {
  it("has the fixed fields only: no text, no labels, no dates, no link path", () => {
    const s = noteSummaryShape(note({ description: "Body", tasks: twoTasks, link, priority: "high", archived: true }));
    assert.deepStrictEqual(s, {
      id: "n1",
      rev: 1,
      title: "Fix save",
      status: "pending",
      priority: "high",
      typeId: "t1",
      categoryId: "c1",
      archived: true,
      descriptionLength: 4,
      taskCounts: { done: 1, total: 2 },
      linkState: "changed",
    });
  });

  it("leaves out what is not set", () => {
    assert.deepStrictEqual(noteSummaryShape(note()), { id: "n1", rev: 1, title: "Fix save", status: "pending", typeId: "t1", categoryId: "c1", descriptionLength: 0 });
  });

  it("counts the description in UTF-16 units: an emoji counts two", () => {
    assert.strictEqual(noteSummaryShape(note({ description: "😀a" })).descriptionLength, 3);
  });
});

describe("noteFullShape (get_note Full)", () => {
  it("adds the labels, the last change, the stored link, the tasks with 0-based indexes and the description", () => {
    const d = noteFullShape(note({ description: "Body", tasks: twoTasks, link }), types, categories);
    assert.strictEqual(d.typeLabel, "Bug");
    assert.strictEqual(d.categoryLabel, "Release");
    assert.strictEqual(d.updatedAt, "2026-11-02T10:00:00.000Z");
    assert.strictEqual(d.description, "Body");
    assert.deepStrictEqual(d.tasks, [
      { index: 0, title: "a", completed: true },
      { index: 1, title: "b", completed: false },
    ]);
    assert.deepStrictEqual(d.link, { filePath: "src/a.ts", lineStart: 5, lineEnd: 6 });
    assert.strictEqual(d.linkState, "changed");
    assert.strictEqual("createdAt" in d, false);
  });

  it("holds every Summary field with the same value", () => {
    const item = note({ description: "Body", tasks: twoTasks, link, priority: "low" });
    const full = noteFullShape(item, types, categories) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(noteSummaryShape(item))) {
      assert.deepStrictEqual(full[key], value, key);
    }
  });

  it("reads a note without a description as empty text and without tasks as an empty list, with no link", () => {
    const d = noteFullShape(note(), types, categories);
    assert.strictEqual(d.description, "");
    assert.deepStrictEqual(d.tasks, []);
    assert.strictEqual("link" in d, false);
  });

  it("never shows the anchor text", () => {
    assert.strictEqual(JSON.stringify(noteFullShape(note({ link }), types, categories)).includes("secret anchor"), false);
  });
});

describe("noteMetadata (get_note_metadata)", () => {
  it("carries every fact, null when unset, and no text", () => {
    const m = noteMetadata(note({ description: "Body text" }), types, categories);
    assert.deepStrictEqual(m, {
      id: "n1",
      rev: 1,
      titleLength: 8,
      status: "pending",
      priority: null,
      typeId: "t1",
      typeLabel: "Bug",
      categoryId: "c1",
      categoryLabel: "Release",
      archived: false,
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-02T10:00:00.000Z",
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      descriptionLength: 9,
      taskCounts: null,
      linkState: null,
      link: null,
    });
  });

  it("reports the dates, the counts and the stored link when set, never the anchor", () => {
    const m = noteMetadata(note({ status: "completed", completedAt: "d", archived: true, archivedAt: "a", tasks: twoTasks, link }), types, categories);
    assert.strictEqual(m.completedAt, "d");
    assert.strictEqual(m.archivedAt, "a");
    assert.strictEqual(m.archived, true);
    assert.deepStrictEqual(m.taskCounts, { done: 1, total: 2 });
    assert.deepStrictEqual(m.link, { filePath: "src/a.ts", lineStart: 5, lineEnd: 6 });
    assert.strictEqual(m.linkState, "changed");
    assert.strictEqual(JSON.stringify(m).includes("secret anchor"), false);
    assert.strictEqual(JSON.stringify(m).includes("Fix save"), false);
  });
});
