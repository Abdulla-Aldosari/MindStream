/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { TestWindow, at, makeRegistryDir, refused } from "./mcpWindow";
import { UNKNOWN_ID } from "./helpers";

const titles = (w: TestWindow) => w.storage.getData().items.map((n) => n.title);

describe("workspace router: routing among three windows in one process", () => {
  let registry: ReturnType<typeof makeRegistryDir>;
  let alive: Set<number>;
  let a: TestWindow;
  let b: TestWindow;
  let c: TestWindow;

  beforeEach(async () => {
    registry = makeRegistryDir();
    alive = new Set();
    a = await new TestWindow("/work/a", 101, registry.dir, alive).open();
    b = await new TestWindow("/work/b", 102, registry.dir, alive).open();
    c = await new TestWindow("/work/c", 103, registry.dir, alive).open();
  });

  afterEach(async () => {
    await Promise.all([a, b, c].map((w) => w.close()));
    registry.remove();
  });

  it("runs a call for its own folder locally and reports the folder it served", async () => {
    const result = await a.dispatcher()("add_note", { workspace: "/work/a", title: "Local" });
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(at(result, "workspace"), "/work/a");
    assert.deepStrictEqual(titles(a), ["Local"]);
    assert.strictEqual(b.storage.getData().items.length, 0);
  });

  it("forwards a call for another window's folder and writes only that window's storage", async () => {
    const result = await a.dispatcher()("add_note", { workspace: "/work/b", title: "For B" });
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(at(result, "workspace"), "/work/b");
    assert.deepStrictEqual(titles(b), ["For B"]);
    assert.strictEqual(a.storage.getData().items.length, 0);
    assert.strictEqual(c.storage.getData().items.length, 0);
  });

  it("never writes another window's storage from the router window", async () => {
    await a.dispatcher()("add_note", { workspace: "/work/b", title: "One" });
    await a.dispatcher()("add_note", { workspace: "/work/c", title: "Two" });
    assert.strictEqual(a.storage.saved.length, 0);
    assert.strictEqual(b.storage.saved.length, 1);
    assert.strictEqual(c.storage.saved.length, 1);
  });

  it("serves a subfolder of an open folder and picks the longest folder among nested ones", async () => {
    const nested = await new TestWindow("/work/a/packages/app", 104, registry.dir, alive).open();
    try {
      await a.dispatcher()("add_note", { workspace: "/work/a/packages/app/src", title: "Deep" });
      assert.deepStrictEqual(titles(nested), ["Deep"]);
      await a.dispatcher()("add_note", { workspace: "/work/a/docs", title: "Shallow" });
      assert.deepStrictEqual(titles(a), ["Shallow"]);
    } finally {
      await nested.close();
    }
  });

  it("finds a window that opened after the registry was cached", async () => {
    const dispatch = a.dispatcher();
    await dispatch("list_notes", { workspace: "/work/a" });
    const late = await new TestWindow("/work/late", 105, registry.dir, alive).open();
    try {
      const result = await dispatch("add_note", { workspace: "/work/late", title: "Late" });
      assert.strictEqual(result.ok, true, JSON.stringify(result));
      assert.strictEqual(late.storage.getData().items.length, 1);
    } finally {
      await late.close();
    }
  });

  it("answers WORKSPACE_NOT_OPEN with no path when no window serves the folder: neither the one sent nor the open ones", async () => {
    const failure = refused(await a.dispatcher()("list_notes", { workspace: "/work/elsewhere" }), "WORKSPACE_NOT_OPEN");
    const text = JSON.stringify(failure);
    assert.ok(!text.includes("/work"), text);
    assert.ok(failure.fix.includes("Ask the user") && failure.fix.includes("do not guess another path"), failure.fix);
    assert.strictEqual(failure.fields, undefined);
  });

  it("names the folder only in a success of project_summary or of a write, never in another read or a refusal, local or forwarded", async () => {
    const dispatch = a.dispatcher();
    for (const folder of ["/work/a", "/work/b"]) {
      assert.strictEqual(at(await dispatch("project_summary", { workspace: folder }), "workspace"), folder);
      assert.strictEqual(at(await dispatch("list_notes", { workspace: folder }), "workspace"), undefined);
      assert.strictEqual(at(await dispatch("list_types_and_categories", { workspace: folder }), "workspace"), undefined);
      const refusal = refused(await dispatch("get_note", { workspace: folder, id: UNKNOWN_ID }), "NOT_FOUND");
      assert.ok(!JSON.stringify(refusal).includes("/work"), JSON.stringify(refusal));
    }
    (b.ctx.view as unknown as { outcome: unknown }).outcome = { shown: false, reason: "sidebar-not-visible", message: "The sidebar is not open." };
    const shown = await dispatch("focus_category", { workspace: "/work/b", categoryId: "all" });
    assert.strictEqual(at(shown, "shown"), false);
    assert.strictEqual(at(shown, "workspace"), "/work/b", "a view action that changed nothing still names the folder");
  });

  it("bounds an unknown tool name in its refusal", async () => {
    const failure = refused(await a.dispatcher()("x".repeat(500), { workspace: "/work/a" }), "INVALID_INPUT");
    assert.ok(failure.message.includes(`"${"x".repeat(40)}…"`), failure.message);
    assert.ok(failure.message.length < 120, failure.message);
  });

  it("never matches a folder that only shares a prefix", async () => {
    refused(await a.dispatcher()("list_notes", { workspace: "/work/a-other" }), "WORKSPACE_NOT_OPEN");
    refused(await a.dispatcher()("list_notes", { workspace: "/work" }), "WORKSPACE_NOT_OPEN");
  });

  it("refuses a missing or relative workspace and an unknown tool as INVALID_INPUT", async () => {
    const dispatch = a.dispatcher();
    refused(await dispatch("list_notes", {}), "INVALID_INPUT");
    refused(await dispatch("list_notes", { workspace: "work/a" }), "INVALID_INPUT");
    refused(await dispatch("list_notes", { workspace: 7 }), "INVALID_INPUT");
    refused(await dispatch("list_notes", undefined), "INVALID_INPUT");
    refused(await dispatch("delete_note", { workspace: "/work/a" }), "INVALID_INPUT");
  });

  it("refuses a write of the Work Pause note (no such tool) and leaves the user's note unchanged", async () => {
    a.workPause.save("Away for a month: finish the router tests first.");
    const before = JSON.stringify(a.storage.getData());
    const saves = a.storage.saved.length;
    refused(await a.dispatcher()("save_work_pause_note", { workspace: "/work/a", text: "Agent text" }), "INVALID_INPUT");
    assert.strictEqual(JSON.stringify(a.storage.getData()), before);
    assert.strictEqual(a.storage.saved.length, saves);
  });

  it("returns a refusal of the other window unchanged: WORK_PAUSED", async () => {
    b.workPause.save("Away", true);
    const failure = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "Blocked" }), "WORK_PAUSED");
    assert.strictEqual(failure.fix, "Tell the user; do not retry, and do not ask them to resume.");
    assert.strictEqual(b.storage.getData().items.length, 0);
  });

  it("returns a CONFLICT of the other window with the note id and its current rev at the top level and no note", async () => {
    const note = b.items.create({ typeId: b.typeId, title: "N", description: "Old" });
    b.items.update(note.id, { description: "Older" });
    const stale = { workspace: "/work/b", id: note.id, description: "New", expectedRev: 1 };
    const failure = refused(await a.dispatcher()("update_note", stale), "CONFLICT");
    assert.deepStrictEqual(failure.fields, { id: note.id, rev: 2 });
    assert.strictEqual(failure.fix, "Read the note again, then redo your change on what you read.");
    assert.ok(!JSON.stringify(failure).includes("Old"), "the stored description is never sent");
  });
});
