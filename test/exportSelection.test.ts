/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { MINDSTREAM_STATUSES, MindStreamItem } from "../src/models";
import { filterNotes } from "../src/exportSelection";

function note(id: string, over: Partial<MindStreamItem> = {}): MindStreamItem {
  return {
    id,
    typeId: "t1",
    categoryId: "c1",
    title: id,
    status: "pending",
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    rev: 1,
    ...over,
  };
}

const ALL = [...MINDSTREAM_STATUSES];
const ids = (notes: MindStreamItem[]): string[] => notes.map((n) => n.id);

describe("filterNotes", () => {
  it("keeps every note when every status is chosen and archived ones are included", () => {
    const notes = [note("a"), note("b", { archived: true }), note("c", { status: "completed" })];
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, includeArchived: true })), ["a", "b", "c"]);
  });

  it("leaves archived notes out unless asked", () => {
    const notes = [note("a"), note("b", { archived: true })];
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, includeArchived: false })), ["a"]);
  });

  it("filters by status, whether the note is archived or not", () => {
    const notes = [note("a"), note("b", { status: "completed" }), note("c", { status: "completed", archived: true })];
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ["completed"], includeArchived: true })), ["b", "c"]);
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ["completed"], includeArchived: false })), ["b"]);
  });

  it("filters by type and by category, and an omitted list means any", () => {
    const notes = [note("a"), note("b", { typeId: "t2" }), note("c", { categoryId: "c2" })];
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, typeIds: ["t2"], includeArchived: false })), ["b"]);
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, categoryIds: ["c2"], includeArchived: false })), ["c"]);
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, typeIds: ["t1"], categoryIds: ["c1"], includeArchived: false })), ["a"]);
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ALL, includeArchived: false })), ["a", "b", "c"]);
  });

  it("matches nothing when a list is empty", () => {
    const notes = [note("a")];
    assert.deepStrictEqual(filterNotes(notes, { statuses: [], includeArchived: true }), []);
    assert.deepStrictEqual(filterNotes(notes, { statuses: ALL, typeIds: [], includeArchived: true }), []);
    assert.deepStrictEqual(filterNotes(notes, { statuses: ALL, categoryIds: [], includeArchived: true }), []);
  });

  it("keeps the original order and does not change the notes it was given", () => {
    const notes = [note("z"), note("a", { status: "canceled" }), note("m")];
    const copy = JSON.stringify(notes);
    assert.deepStrictEqual(ids(filterNotes(notes, { statuses: ["pending"], includeArchived: false })), ["z", "m"]);
    assert.strictEqual(JSON.stringify(notes), copy);
  });
});
