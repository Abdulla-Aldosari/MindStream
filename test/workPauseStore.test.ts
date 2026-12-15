/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { StorageError, createEmptyData, parseDataText } from "../src/storage";
import { WorkPauseStore } from "../src/workPauseStore";
import { MAX_WORK_PAUSE_TEXT } from "../src/workPause";
import { BLOCKED, InMemoryStorage } from "./helpers";

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  let clock = 0;
  const store = new WorkPauseStore(storage, () => `2026-11-11T10:00:0${clock++}.000Z`);
  return { storage, store };
}

describe("WorkPauseStore", () => {
  it("reads as empty and not paused before the first save, without touching the file", () => {
    const { storage, store } = setup();
    assert.deepStrictEqual(store.get(), { text: "", updatedAt: "", paused: false });
    assert.strictEqual(store.isPaused(), false);
    assert.strictEqual(storage.saved.length, 0);
    assert.ok(!("workPauseNote" in storage.getData()));
  });

  it("save trims the text, stamps updatedAt, and stores it under workPauseNote", () => {
    const { storage, store } = setup();
    assert.strictEqual(store.save("  Stopped at line 84  "), true);
    assert.deepStrictEqual(store.get(), { text: "Stopped at line 84", updatedAt: "2026-11-11T10:00:00.000Z", paused: false });
    assert.deepStrictEqual(storage.getData().workPauseNote, store.get());
  });

  it("save rejects blank and non-string input and changes nothing", () => {
    const { storage, store } = setup();
    for (const bad of ["", "   \n ", undefined, null, 5, {}]) {
      assert.strictEqual(store.save(bad), false);
    }
    assert.strictEqual(storage.saved.length, 0);
  });

  it("save keeps updatedAt when the text did not change", () => {
    const { store } = setup();
    store.save("same");
    const first = store.get().updatedAt;
    store.save("same");
    assert.strictEqual(store.get().updatedAt, first);
    store.save("different");
    assert.notStrictEqual(store.get().updatedAt, first);
  });

  it("save never cuts the text: a text at the limit is kept whole, and a longer one is refused by the save (WRITE_FAILED), saving nothing", () => {
    const { storage, store } = setup();
    assert.strictEqual(store.save("x".repeat(MAX_WORK_PAUSE_TEXT)), true);
    assert.strictEqual(store.get().text.length, MAX_WORK_PAUSE_TEXT);
    const saves = storage.saved.length;
    const before = JSON.stringify(storage.getData());
    assert.throws(
      () => store.save("y".repeat(MAX_WORK_PAUSE_TEXT + 10)),
      (e: unknown) => e instanceof StorageError && e.code === "WRITE_FAILED" && e.message.includes('field "text"')
    );
    assert.strictEqual(storage.saved.length, saves);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(store.get().text.length, MAX_WORK_PAUSE_TEXT);
  });

  it("a data file with a Work Pause text longer than the limit does not load (invalid), and the message holds no text", () => {
    const data = createEmptyData();
    data.workPauseNote = { text: "y".repeat(MAX_WORK_PAUSE_TEXT + 500), updatedAt: "2026-11-11T10:00:00.000Z", paused: false };
    const r = parseDataText(JSON.stringify(data));
    assert.ok("problem" in r);
    assert.strictEqual(r.problem.kind, "invalid");
    assert.ok(r.problem.message.includes('field "text"'), r.problem.message);
    assert.ok(!r.problem.message.includes("yy"), r.problem.message);
  });

  it("save(…, true) saves and pauses in one write", () => {
    const { storage, store } = setup();
    assert.strictEqual(store.save("Go", true), true);
    assert.strictEqual(store.isPaused(), true);
    assert.strictEqual(storage.saved.length, 1);
  });

  it("save without pause keeps the current paused flag", () => {
    const { store } = setup();
    store.save("one", true);
    store.save("two");
    assert.strictEqual(store.isPaused(), true);
    assert.strictEqual(store.get().text, "two");
  });

  it("pause refuses when there is no text and work keeps running", () => {
    const { storage, store } = setup();
    assert.strictEqual(store.pause(), false);
    assert.strictEqual(store.isPaused(), false);
    assert.strictEqual(storage.saved.length, 0);
  });

  it("pause locks once, and resume unlocks but keeps the text", () => {
    const { storage, store } = setup();
    store.save("Keep me");
    assert.strictEqual(store.pause(), true);
    assert.strictEqual(store.pause(), true);
    assert.strictEqual(storage.saved.length, 2);
    store.resume();
    assert.strictEqual(store.isPaused(), false);
    assert.strictEqual(store.get().text, "Keep me");
    store.resume();
    assert.strictEqual(storage.saved.length, 3);
  });

  it("clear deletes the note and so ends the pause", () => {
    const { storage, store } = setup();
    store.save("Away", true);
    store.clear();
    assert.ok(!("workPauseNote" in storage.getData()));
    assert.deepStrictEqual(store.get(), { text: "", updatedAt: "", paused: false });
    assert.strictEqual(storage.saved.length, 2);
  });

  it("clear writes nothing when there is no note", () => {
    const { storage, store } = setup();
    store.clear();
    assert.strictEqual(storage.saved.length, 0);
  });

  it("clear refused by the storage keeps the note and the lock", () => {
    const { storage, store } = setup();
    store.save("Away", true);
    const before = JSON.stringify(storage.getData());
    storage.problem = BLOCKED;
    assert.throws(() => store.clear(), StorageError);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(store.isPaused(), true);
    assert.strictEqual(storage.saved.length, 1);
  });

  it("does not touch notes, types, or categories", () => {
    const { storage, store } = setup();
    const before = JSON.stringify({ t: storage.getData().types, c: storage.getData().categories, i: storage.getData().items });
    store.save("note", true);
    const after = JSON.stringify({ t: storage.getData().types, c: storage.getData().categories, i: storage.getData().items });
    assert.strictEqual(after, before);
  });

  it("treats a corrupt stored note as empty and not paused", () => {
    const { storage, store } = setup();
    (storage.getData() as unknown as Record<string, unknown>).workPauseNote = { text: "", paused: true };
    assert.strictEqual(store.isPaused(), false);
  });
});
