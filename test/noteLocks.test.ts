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
import { AgentWriteRefusal, NotesService, UNNAMED_AGENT } from "../src/notesService";
import { CANCEL_RECORD_MS, UPLOAD_IDLE_MS, UploadStore } from "../src/uploadStore";
import { NotesQuery } from "../src/mcp/notesQuery";
import { MCP_TOOLS } from "../src/mcp/tools";
import { DESCRIPTION_TOOLS } from "../src/mcp/descriptionTools";
import { ToolResult } from "../src/mcp/mcpTypes";
import { ReplyContext, agentName, contextOf } from "../src/mcp/replyBudget";
import { FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER } from "./helpers";
import { refused } from "./mcpWindow";

/**
 * The locks of file `13`: the gate of K9 in every covered write (`NOTE_BUSY` for any writer while an
 * upload of the note is open; `NOTE_BEING_EDITED` for an agent while the user's form has unsaved
 * changes), the refusal shapes of K10, the cancel record of K11, and the change events the bar
 * follows (K3, K13).
 */

const CURSOR = contextOf("cursor");

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  let now = 0;
  const uploads = new UploadStore(() => now);
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true, uploads };
  const notes = new NotesService(deps);
  const ctx = { notes, query: new NotesQuery(deps), view: new FakeView(), folder: TEST_FOLDER };
  const typeId = types.list()[0].id;
  const tool = (name: string) => [...MCP_TOOLS, ...DESCRIPTION_TOOLS].find((t) => t.name === name)!;
  const call = (name: string, args: unknown, reply: ReplyContext = CURSOR): Promise<ToolResult> => tool(name).handler(args, ctx, reply);
  const note = (title = "Plan", description = "Old") => items.create({ typeId, title, description, tasks: [{ title: "T", completed: false }] });
  const refusals: AgentWriteRefusal[] = [];
  notes.onDidRefuseAgentWrite((r) => refusals.push(r));
  const advance = (ms: number) => {
    now += ms;
  };
  return { storage, items, categories, workPause, notes, uploads, call, note, typeId, refusals, advance };
}

function ok(result: ToolResult): Record<string, unknown> {
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  return (result as Extract<ToolResult, { ok: true }>).data;
}

/** Every covered agent write of K9 on note `id` (rev 1, one task "T", description "Old"). */
function coveredCalls(id: string): [string, Record<string, unknown>][] {
  return [
    ["update_note", { id, title: "Agent" }],
    ["set_note_status", { id, status: "completed" }],
    ["set_note_archived", { id, archived: true }],
    ["set_task_completed", { id, index: 0, title: "T", completed: true }],
    ["set_note_tasks", { id, expectedRev: 1, tasks: [] }],
    ["new_note_description", { id, part: 1, parts: 1, text: "x" }],
    ["replace_note_description", { id, part: 1, parts: 1, text: "x", expectedRev: 1 }],
    ["append_note_description", { id, part: 1, parts: 1, text: "x" }],
    ["edit_note_description", { id, expectedRev: 1, edits: [{ find: "Old", replace: "New" }] }],
  ];
}

describe("Stage 10: the note locks (file `13` K1 to K13)", () => {
  describe("NOTE_BUSY while an upload is open (K1, K9, K10, U-9)", () => {
    it("refuses every covered agent write of the note with the K10 shape, changes nothing, and keeps the upload", async () => {
      const env = setup();
      const n = env.note();
      const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 2, text: "a", expectedRev: 1 })).uploadId;
      const before = JSON.stringify(env.storage.getData());
      for (const [name, args] of coveredCalls(n.id)) {
        const failure = refused(await env.call(name, args), "NOTE_BUSY");
        assert.deepStrictEqual(Object.keys(failure).sort(), ["code", "fields", "fix", "message", "ok"], name);
        assert.deepStrictEqual(failure.fields, { id: n.id }, name);
        assert.strictEqual(failure.message, "Another write of this note's description is open.", name);
        assert.strictEqual(failure.fix, "Continue your open upload with its uploadId; restart with part 1 only to replace it. Otherwise wait.", name);
        assert.ok(!JSON.stringify(failure).includes("Plan") && !JSON.stringify(failure).includes(String(uploadId)), `${name}: no title or uploadId`);
      }
      assert.strictEqual(JSON.stringify(env.storage.getData()), before);
      ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      assert.strictEqual(env.items.get(n.id)!.description, "ab");
    });

    it("leaves other notes, add_note and the reads free", async () => {
      const env = setup();
      const locked = env.note("Locked", "");
      ok(await env.call("new_note_description", { id: locked.id, part: 1, parts: 2, text: "a" }));
      for (const [name, args] of coveredCalls("").filter(([name]) => name !== "new_note_description")) {
        // A fresh note per call, at rev 1, so each call meets only the locks.
        ok(await env.call(name, { ...args, id: env.note("Free").id }));
      }
      ok(await env.call("add_note", { title: "Another" }));
      ok(await env.call("get_note", { id: locked.id }));
    });

    it("the order of K9: INVALID_INPUT of the input comes before NOTE_BUSY, NOTE_BUSY before CONFLICT and NOTE_ARCHIVED", async () => {
      const env = setup();
      const n = env.note("Plan", "");
      ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" }));
      refused(await env.call("set_note_status", { id: n.id, status: "nope" }), "INVALID_INPUT");
      refused(await env.call("set_note_tasks", { id: n.id, expectedRev: 0, tasks: [] }), "INVALID_INPUT");
      refused(await env.call("set_note_tasks", { id: n.id, expectedRev: 9, tasks: [] }), "NOTE_BUSY");
      env.items.setArchived(n.id, true);
      refused(await env.call("update_note", { id: n.id, title: "x" }), "NOTE_BUSY");
    });
  });

  describe("NOTE_BEING_EDITED while the user's form has unsaved changes (K4, K5, K10, K12)", () => {
    it("refuses every covered agent write of that note with the K10 shape and tells the listener the note and the client", async () => {
      const env = setup();
      const n = env.note();
      env.notes.setEditorState(n.id, true);
      const before = JSON.stringify(env.storage.getData());
      for (const [name, args] of coveredCalls(n.id)) {
        const failure = refused(await env.call(name, args), "NOTE_BEING_EDITED");
        assert.deepStrictEqual(Object.keys(failure).sort(), ["code", "fields", "fix", "message", "ok"], name);
        assert.deepStrictEqual(failure.fields, { id: n.id });
        assert.strictEqual(failure.message, "The user is editing this note in MindStream and has not saved it.");
        assert.strictEqual(failure.fix, "Tell the user you are waiting for them to save or cancel the edit, then send the same call again. Do not write another note instead.");
        assert.ok(!JSON.stringify(failure).includes("Plan") && !JSON.stringify(failure).includes("Cursor"), name);
      }
      assert.strictEqual(JSON.stringify(env.storage.getData()), before);
      assert.strictEqual(env.uploads.size, 0, "part 1 opened nothing");
      assert.deepStrictEqual(
        env.refusals,
        coveredCalls(n.id).map(() => ({ noteId: n.id, client: "Cursor" }))
      );
    });

    it("the same call passes once the form is clean; other notes and add_note are never held", async () => {
      const env = setup();
      const n = env.note();
      const other = env.note("Other");
      env.notes.setEditorState(n.id, true);
      ok(await env.call("set_note_status", { id: other.id, status: "in-progress" }));
      ok(await env.call("add_note", { title: "New" }));
      refused(await env.call("set_note_status", { id: n.id, status: "in-progress" }), "NOTE_BEING_EDITED");
      env.notes.setEditorState(n.id, false);
      ok(await env.call("set_note_status", { id: n.id, status: "in-progress" }));
      env.notes.setEditorState(n.id, true);
      env.notes.clearEditorState();
      ok(await env.call("set_note_status", { id: n.id, status: "completed" }));
    });

    it("the order of K9: NOTE_BUSY before NOTE_BEING_EDITED, which comes before CONFLICT and NOTE_ARCHIVED; the input first", async () => {
      const env = setup();
      const n = env.note();
      env.notes.setEditorState(n.id, true);
      refused(await env.call("set_note_tasks", { id: n.id, expectedRev: 1, tasks: [{ title: "", completed: false }] }), "INVALID_INPUT");
      refused(await env.call("set_note_tasks", { id: n.id, expectedRev: 7, tasks: [] }), "NOTE_BEING_EDITED");
      refused(await env.call("edit_note_description", { id: n.id, expectedRev: 7, edits: [{ find: "Old", replace: "x" }] }), "NOTE_BEING_EDITED");
      env.items.setArchived(n.id, true);
      refused(await env.call("update_note", { id: n.id, title: "x" }), "NOTE_BEING_EDITED");
      env.items.setArchived(n.id, false);
      env.notes.setEditorState(undefined, false);
      ok(await env.call("new_note_description", { id: env.note("Busy", "").id, part: 1, parts: 2, text: "a" }));
      const busy = env.items.list().find((x) => x.title === "Busy")!;
      env.notes.setEditorState(busy.id, true);
      refused(await env.call("update_note", { id: busy.id, title: "x" }), "NOTE_BUSY");
    });

    it("a part that carries the open uploadId passes both locks; only a single call and the opening part 1 meet NOTE_BEING_EDITED (K9)", async () => {
      const env = setup();
      const n = env.note("Plan", "");
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "a" })).uploadId;
      env.notes.setEditorState(n.id, true);
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 1, parts: 2, text: "A" }));
      const saved = ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "B" }));
      assert.strictEqual(saved.saved, true);
      assert.strictEqual(env.items.get(n.id)!.description, "AB");
      assert.deepStrictEqual(env.refusals, []);
    });

    it('an agent on the plain address is named "An AI agent" in the notice and the bar (K7)', async () => {
      const env = setup();
      const n = env.note();
      env.notes.setEditorState(n.id, true);
      refused(await env.call("update_note", { id: n.id, title: "x" }, contextOf("safe")), "NOTE_BEING_EDITED");
      assert.deepStrictEqual(env.refusals, [{ noteId: n.id, client: UNNAMED_AGENT }]);
      env.notes.clearEditorState();
      ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 2, text: "+" }, contextOf("safe")));
      assert.deepStrictEqual(
        env.notes.agentJobs().map((j) => j.client),
        ["An AI agent"]
      );
      assert.strictEqual(agentName("claude-code"), "Claude Code");
      assert.strictEqual(agentName("copilot"), "GitHub Copilot");
      assert.strictEqual(agentName("safe"), "An AI agent");
    });
  });

  describe("the bar's jobs, the cancel record and the change events (K3, K7, K11, K13)", () => {
    it("lists each open upload with its note, title and client; the title is the stored one", async () => {
      const env = setup();
      const a = env.note("\u062e\u0637\u0629 \u0637\u0648\u064a\u0644\u0629 \u062c\u062f\u0627: the plan of the week, with a very long title that the bar cuts with an ellipsis");
      const b = env.note("Second", "");
      const ua = ok(await env.call("append_note_description", { id: a.id, part: 1, parts: 2, text: "+" })).uploadId;
      const ub = ok(await env.call("new_note_description", { id: b.id, part: 1, parts: 2, text: "x" }, contextOf("claude-code"))).uploadId;
      assert.deepStrictEqual(env.notes.agentJobs(), [
        { noteId: a.id, uploadId: ua, client: "Cursor", title: a.title },
        { noteId: b.id, uploadId: ub, client: "Claude Code", title: "Second" },
      ]);
    });

    it("a cancel frees the note at once; every later part, a restart included, gets UPLOAD_CANCELED for 10 minutes, then UPLOAD_UNKNOWN; a new part 1 opens a new upload", async () => {
      const env = setup();
      const n = env.note("Plan", "");
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "a" })).uploadId as string;
      assert.strictEqual(env.notes.cancelUpload(n.id, uploadId), true);
      ok(await env.call("set_note_status", { id: n.id, status: "in-progress" }));
      const failure = refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_CANCELED");
      assert.deepStrictEqual(failure.fields, { id: n.id });
      assert.strictEqual(failure.message, "The user canceled this write.");
      assert.strictEqual(failure.fix, "Do not send more parts and do not start again unless the user asks.");
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 3, text: "c" }), "UPLOAD_CANCELED");
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 1, parts: 1, text: "again" }), "UPLOAD_CANCELED");
      env.advance(CANCEL_RECORD_MS - 1);
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_CANCELED");
      env.advance(1);
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_UNKNOWN");
      const fresh = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "x" }));
      assert.notStrictEqual(fresh.uploadId, uploadId);
      assert.strictEqual(env.items.get(n.id)!.description, "");
    });

    it("a cancel names its upload: a wrong uploadId, another note or an expired upload ends nothing", async () => {
      const env = setup();
      const n = env.note("Plan", "");
      const other = env.note("Other", "");
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" })).uploadId as string;
      assert.strictEqual(env.notes.cancelUpload(n.id, "wrong"), false);
      assert.strictEqual(env.notes.cancelUpload(other.id, uploadId), false);
      assert.strictEqual(env.notes.cancelUpload(n.id, undefined), false);
      assert.strictEqual(env.uploads.size, 1);
      env.advance(UPLOAD_IDLE_MS);
      assert.strictEqual(env.notes.cancelUpload(n.id, uploadId), false, "expired before the cancel");
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_UNKNOWN");
    });

    it("tells its listeners when an upload opens, is saved, is canceled, expires on a read, and when the sweep frees one, with no call", async () => {
      const env = setup();
      let changes = 0;
      env.uploads.onDidChange(() => (changes += 1));
      const a = env.note("A", "");
      const ua = ok(await env.call("new_note_description", { id: a.id, part: 1, parts: 2, text: "a" })).uploadId as string;
      assert.strictEqual(changes, 1, "opened");
      ok(await env.call("new_note_description", { id: a.id, uploadId: ua, part: 2, text: "b" }));
      assert.strictEqual(changes, 2, "saved");
      const b = env.note("B", "");
      const ub = ok(await env.call("new_note_description", { id: b.id, part: 1, parts: 2, text: "a" })).uploadId as string;
      env.notes.cancelUpload(b.id, ub);
      assert.strictEqual(changes, 4, "opened, canceled");
      ok(await env.call("new_note_description", { id: b.id, part: 1, parts: 2, text: "a" }));
      env.advance(UPLOAD_IDLE_MS);
      assert.deepStrictEqual(env.notes.agentJobs(), [], "an expired upload is not listed");
      env.uploads.sweep();
      assert.strictEqual(changes, 6, "opened, swept");
      assert.strictEqual(env.uploads.size, 0);
      env.uploads.sweep();
      assert.strictEqual(changes, 6, "a sweep that frees nothing says nothing");
      const c = env.note("C", "");
      ok(await env.call("new_note_description", { id: c.id, part: 1, parts: 2, text: "a" }));
      env.advance(UPLOAD_IDLE_MS);
      ok(await env.call("set_note_status", { id: c.id, status: "in-progress" }));
      assert.strictEqual(changes, 8, "opened, expired on the gate's read");
    });

    it("the sweep frees expired cancel records", async () => {
      const env = setup();
      const n = env.note("Plan", "");
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" })).uploadId as string;
      env.notes.cancelUpload(n.id, uploadId);
      assert.strictEqual(env.uploads.canceledSize, 1);
      env.advance(CANCEL_RECORD_MS - 1);
      env.uploads.sweep();
      assert.strictEqual(env.uploads.canceledSize, 1);
      env.advance(1);
      env.uploads.sweep();
      assert.strictEqual(env.uploads.canceledSize, 0);
    });
  });

  describe("the user's actions on a locked note (K1, K2, K9)", () => {
    it("Save, status, archive, tick, delete, the category's delete and Pause are refused with the user's message; Import sees the title", async () => {
      const env = setup();
      const category = env.categories.add("Plans");
      const n = env.items.create({ typeId: env.typeId, title: "Plan", categoryId: category.id, tasks: [{ title: "T", completed: false }] });
      ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" }));
      const user =
        'Not saved: an AI agent is writing the description of "Plan". Nothing was changed. Wait for it to finish, or cancel it from the bar at the bottom of the sidebar.';
      const busy = (err: Error & { code?: string }) => err.code === "NOTE_BUSY" && err.message === user;
      const before = JSON.stringify(env.storage.getData());
      assert.throws(() => env.notes.updateNote(n.id, { title: "x" }, { base: {} }), busy);
      assert.throws(() => env.notes.changeStatus(n.id, "completed"), busy);
      await assert.rejects(env.notes.setArchived(n.id, true), busy);
      assert.throws(() => env.notes.setTaskCompleted(n.id, 0, "T", true), busy);
      assert.throws(() => env.notes.deleteNote(n.id), busy);
      assert.throws(() => env.notes.deleteCategory(category.id), busy);
      assert.throws(() => env.notes.saveWorkPauseNote("Away", { pause: true }), busy);
      assert.throws(() => env.notes.checkNoteFree(n.id), busy);
      assert.strictEqual(JSON.stringify(env.storage.getData()), before);
      assert.strictEqual(env.notes.lockedNoteTitle(), "Plan");
    });
  });
});
