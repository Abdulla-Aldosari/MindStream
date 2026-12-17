/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import {
  MAX_UPLOAD_PARTS,
  UPLOAD_ID_LENGTH,
  UPLOAD_IDLE_MS,
  UPLOAD_PART_CHARS,
  UploadStore,
  heldCountWith,
  heldLengthWith,
  joinedTextWith,
  missingParts,
} from "../src/uploadStore";

/** A clock the test moves by hand. */
function manualClock() {
  let now = 1_000;
  return {
    clock: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("Stage 9: the upload store", () => {
  it("keeps the provisional constants of file 08 (U-4, U-5, X4)", () => {
    assert.strictEqual(MAX_UPLOAD_PARTS, 20);
    assert.strictEqual(UPLOAD_PART_CHARS, 50_000);
    assert.strictEqual(UPLOAD_IDLE_MS, 600_000);
  });

  it("opens one upload per note with a fresh opaque uploadId of base64url characters", () => {
    const store = new UploadStore();
    const a = store.open("note0001", { action: "new", client: "Cursor", parts: 3 }, "one");
    const b = store.open("note0002", { action: "append", client: "Cursor", parts: 2, totalLength: 9 }, "two");
    assert.match(a.uploadId, new RegExp(`^[A-Za-z0-9_-]{${UPLOAD_ID_LENGTH}}$`));
    assert.notStrictEqual(a.uploadId, b.uploadId);
    assert.strictEqual(store.find("note0001"), a);
    assert.strictEqual(store.find("note0002")?.totalLength, 9);
    assert.strictEqual(store.size, 2);
  });

  it("holds parts in any order, replaces a part sent again, and reports missing parts and the held length", () => {
    const store = new UploadStore();
    const up = store.open("note0001", { action: "replace", client: "Cursor", parts: 4, expectedRev: 3 }, "aa");
    assert.deepStrictEqual(missingParts(up), [2, 3, 4]);
    store.accept(up, 4, "dddd");
    store.accept(up, 3, "c");
    assert.strictEqual(heldLengthWith(up, 3, "ccc"), 2 + 4 + 3, "a part sent again is counted without the one it replaces");
    store.accept(up, 3, "ccc");
    assert.strictEqual(up.heldLength, 9);
    assert.deepStrictEqual(missingParts(up), [2]);
    assert.strictEqual(heldCountWith(up, 3), 3, "a held part counts once");
    assert.strictEqual(heldCountWith(up, 2), 4);
    assert.strictEqual(joinedTextWith(up, 2, "b"), "aabcccdddd", "joined in order with nothing between the parts");
  });

  it("a restart replaces every held part and keeps the uploadId (U-6)", () => {
    const store = new UploadStore();
    const first = store.open("note0001", { action: "new", client: "Cursor", parts: 3, totalLength: 30 }, "old");
    store.accept(first, 2, "old2");
    const again = store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "new");
    assert.strictEqual(again.uploadId, first.uploadId);
    assert.strictEqual(again.parts, 2);
    assert.strictEqual(again.totalLength, undefined);
    assert.deepStrictEqual([...again.held], [[1, "new"]]);
    assert.strictEqual(again.heldLength, 3);
    assert.throws(() => store.accept(first, 2, "x"), /no longer open/, "the replaced upload cannot take parts");
  });

  it("ends an upload exactly 10 minutes after its last accepted part, found on the spot (K13)", () => {
    const time = manualClock();
    const store = new UploadStore(time.clock);
    const up = store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "a");
    time.advance(UPLOAD_IDLE_MS - 1);
    assert.strictEqual(store.find("note0001"), up);
    store.accept(up, 2, "b");
    time.advance(UPLOAD_IDLE_MS - 1);
    assert.strictEqual(store.find("note0001"), up, "the time counts from the last accepted part");
    time.advance(1);
    assert.strictEqual(store.find("note0001"), undefined);
    assert.strictEqual(store.size, 0, "found expired, it is dropped at once");
  });

  it("the sweep frees only the expired uploads", () => {
    const time = manualClock();
    const store = new UploadStore(time.clock);
    store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "a");
    time.advance(UPLOAD_IDLE_MS / 2);
    store.open("note0002", { action: "new", client: "Cursor", parts: 2 }, "b");
    time.advance(UPLOAD_IDLE_MS / 2);
    assert.strictEqual(store.size, 2);
    store.sweep();
    assert.strictEqual(store.size, 1);
    assert.strictEqual(store.find("note0001"), undefined);
    assert.ok(store.find("note0002"));
  });

  it("drop ends the upload of one note and leaves the others", () => {
    const store = new UploadStore();
    store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "a");
    store.open("note0002", { action: "new", client: "Cursor", parts: 2 }, "b");
    store.drop("note0001");
    store.drop("note0003");
    assert.strictEqual(store.find("note0001"), undefined);
    assert.ok(store.find("note0002"));
  });

  it("a new store (a window reload) holds nothing, and a new upload after an end gets a new uploadId", () => {
    const ids = ["first-id-000", "second-id-00"];
    const store = new UploadStore(undefined, () => ids.shift()!);
    const first = store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "a");
    store.drop("note0001");
    const second = store.open("note0001", { action: "new", client: "Cursor", parts: 2 }, "a");
    assert.strictEqual(first.uploadId, "first-id-000");
    assert.strictEqual(second.uploadId, "second-id-00");
    assert.strictEqual(new UploadStore().find("note0001"), undefined);
  });
});
