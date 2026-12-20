/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { StorageError, createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { MAX_NOTE_DESCRIPTION } from "../src/noteInput";
import { MAX_UPLOAD_PARTS, UPLOAD_IDLE_MS, UPLOAD_PART_CHARS, UploadStore } from "../src/uploadStore";
import { NotesQuery } from "../src/mcp/notesQuery";
import { MCP_TOOLS, findTool } from "../src/mcp/tools";
import { DESCRIPTION_TOOLS } from "../src/mcp/descriptionTools";
import { ToolFailure, ToolResult } from "../src/mcp/mcpTypes";
import { ReplyContext, contextOf, replyBytesOf } from "../src/mcp/replyBudget";
import { largestReceiptBytes } from "../src/mcp/writeReceipt";
import { BLOCKED, FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER, UNKNOWN_ID } from "./helpers";
import { refused } from "./mcpWindow";

const SAFE = contextOf("safe");
const TINY: ReplyContext = { profile: "safe", replyBytes: 200 };
const MULTIPART = ["new_note_description", "replace_note_description", "append_note_description"] as const;
type Multipart = (typeof MULTIPART)[number];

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
  // Through the public registry (Stage 10): the private contracts of Stage 9 run as an agent reaches them.
  const tool = (name: string) => findTool(name)!;
  const call = (name: string, args: unknown, reply: ReplyContext = SAFE): Promise<ToolResult> => tool(name).handler(args, ctx, reply);
  /** A new window over the same data: the open uploads are gone. */
  const reloaded = () => {
    const fresh = { ...ctx, notes: new NotesService({ ...deps, uploads: new UploadStore(() => now) }) };
    return (name: string, args: unknown): Promise<ToolResult> => tool(name).handler(args, fresh, SAFE);
  };
  const advance = (ms: number) => {
    now += ms;
  };
  /** Asserts that neither the data nor the saved file changed since this was called. */
  const snapshot = () => {
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    return () => {
      assert.strictEqual(JSON.stringify(storage.getData()), before, "the data changed");
      assert.strictEqual(storage.saved.length, saves, "something was saved");
    };
  };
  const note = (description?: string, title = "N") => items.create({ typeId, title, description });
  /** Makes the next save throw this storage refusal, as a failed or blocked disk save does. */
  const failNextSave = (code: "WRITE_FAILED" | "STORAGE_BLOCKED") => {
    const save = storage.saveData.bind(storage);
    const committed = JSON.stringify(storage.getData());
    storage.saveData = () => {
      storage.saveData = save;
      // As a real save that fails: the data in memory goes back to the last saved state.
      storage.data = JSON.parse(committed);
      throw new StorageError(code, "Not saved.", { message: "The save failed.", fix: "Tell the user." });
    };
  };
  return { storage, items, workPause, notes, uploads, call, reloaded, advance, snapshot, note, failNextSave };
}

function ok(result: ToolResult): Record<string, unknown> {
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  return (result as Extract<ToolResult, { ok: true }>).data;
}

/** The arguments of part 1 of `tool` (with `expectedRev` for a replace). */
function first(tool: Multipart, id: string, parts: number, text: string, rev = 1, extra: Record<string, unknown> = {}) {
  return { id, part: 1, parts, text, ...(tool === "replace_note_description" ? { expectedRev: rev } : {}), ...extra };
}

/** Splits `text` into `parts` pieces of near-equal length (cut anywhere, inside a surrogate pair too). */
function split(text: string, parts: number): string[] {
  const size = Math.ceil(text.length / parts);
  return Array.from({ length: parts }, (_, i) => text.slice(i * size, (i + 1) * size));
}

describe("the description tools (file 08; registered in Stage 10)", () => {
  it("are discoverable: in MCP_TOOLS and found by name, the same definitions", () => {
    const names = DESCRIPTION_TOOLS.map((t) => t.name);
    assert.deepStrictEqual(names, ["new_note_description", "replace_note_description", "append_note_description", "edit_note_description"]);
    for (const t of DESCRIPTION_TOOLS) {
      assert.strictEqual(findTool(t.name), t, t.name);
      assert.strictEqual(MCP_TOOLS.filter((m) => m.name === t.name).length, 1, t.name);
    }
    for (const t of DESCRIPTION_TOOLS) {
      assert.strictEqual(t.kind, "write");
      assert.strictEqual(t.replyBudget, "met");
    }
  });

  it("await nothing before their gate: a single call has saved before its handler is awaited (Q1)", () => {
    const env = setup();
    const a = env.note();
    const b = env.note("old");
    const c = env.note("old");
    const d = env.note("old");
    const calls: [string, unknown, string, string][] = [
      ["new_note_description", { id: a.id, part: 1, parts: 1, text: "new" }, a.id, "new"],
      ["replace_note_description", { id: b.id, part: 1, parts: 1, text: "rep", expectedRev: 1 }, b.id, "rep"],
      ["append_note_description", { id: c.id, part: 1, parts: 1, text: "+" }, c.id, "old+"],
      ["edit_note_description", { id: d.id, expectedRev: 1, edits: [{ find: "old", replace: "ed" }] }, d.id, "ed"],
    ];
    for (const [name, args, id, expected] of calls) {
      const saves = env.storage.saved.length;
      void env.call(name, args);
      assert.strictEqual(env.items.get(id)!.description, expected, name);
      assert.strictEqual(env.storage.saved.length, saves + 1, name);
    }
  });

  describe("one call", () => {
    const unicode: Record<string, string> = {
      arabic: "وصف عربي مع تشكيل: كَتَبَ ".repeat(50),
      zwj: "👨‍👩‍👧 family 🏳️‍🌈 ".repeat(40),
      escaped: '\u0001\u001f"\\\t '.repeat(60),
      crlf: "line one\r\nline two\r\n\r\n",
      surrogates: "lone \ud800 high, lone \udfff low, pair 😀",
      spaces: "  leading and trailing  \n",
    };
    for (const [kind, text] of Object.entries(unicode)) {
      it(`stores the text exactly as sent (${kind})`, async () => {
        const env = setup();
        const n = env.note();
        const data = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text, totalLength: text.length }));
        assert.strictEqual(env.items.get(n.id)!.description, text);
        assert.deepStrictEqual(data, { id: n.id, title: "N", rev: 2, saved: true, changed: ["description"], descriptionLength: text.length });
      });
    }

    it("takes a part of exactly the part limit (50,000 units of Arabic) and of 47,999", async () => {
      for (const length of [UPLOAD_PART_CHARS, 47_999]) {
        const env = setup();
        const n = env.note();
        const text = "ع".repeat(length);
        assert.strictEqual(ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text })).descriptionLength, length);
        assert.strictEqual(env.items.get(n.id)!.description, text);
      }
    });

    it("new_ refuses a note that has a description with DESCRIPTION_EXISTS {id, rev}", async () => {
      const env = setup();
      const n = env.note(" ");
      const unchanged = env.snapshot();
      const failure = refused(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "x" }), "DESCRIPTION_EXISTS");
      assert.deepStrictEqual(failure, {
        ok: false,
        code: "DESCRIPTION_EXISTS",
        message: "The note already has a description.",
        fix: "Use replace_note_description or edit_note_description.",
        fields: { id: n.id, rev: 1 },
      });
      unchanged();
    });

    it("replace_ clears with empty text in one call, changes nothing for the same text, and refuses a stale rev", async () => {
      const env = setup();
      const n = env.note("text");
      const same = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "text", expectedRev: 1 }));
      assert.deepStrictEqual(same, { id: n.id, title: "N", rev: 1, saved: true, changed: [], descriptionLength: 4 });
      const cleared = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "", expectedRev: 1 }));
      assert.deepStrictEqual(cleared, { id: n.id, title: "N", rev: 2, saved: true, changed: ["description"], descriptionLength: 0 });
      assert.strictEqual(env.items.get(n.id)!.description, "");
      const stale = refused(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "x", expectedRev: 1 }), "CONFLICT");
      assert.deepStrictEqual(stale.fields, { id: n.id, rev: 2 });
      ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "again" }));
    });

    it("append_ adds exactly the text: nothing trimmed, no separator (X3)", async () => {
      const env = setup();
      const n = env.note("First.\n");
      ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 1, text: "  Second  " }));
      assert.strictEqual(env.items.get(n.id)!.description, "First.\n  Second  ");
      const empty = env.note();
      ok(await env.call("append_note_description", { id: empty.id, part: 1, parts: 1, text: "Only" }));
      assert.strictEqual(env.items.get(empty.id)!.description, "Only");
    });

    it("new_ and append_ take no expectedRev: an unknown argument (U-7)", async () => {
      const env = setup();
      const n = env.note();
      for (const name of ["new_note_description", "append_note_description"]) {
        const failure = refused(await env.call(name, { id: n.id, part: 1, parts: 1, text: "x", expectedRev: 1 }), "INVALID_INPUT");
        assert.ok(failure.message.includes("expectedRev"), failure.message);
      }
    });
  });

  describe("edit_note_description", () => {
    it("changes passages and reports the receipt without saved", async () => {
      const env = setup();
      const n = env.note("Line one\r\nTODO: fix\r\nend  ");
      const data = ok(
        await env.call("edit_note_description", {
          id: n.id,
          expectedRev: 1,
          edits: [
            { find: "TODO: fix", replace: "Done" },
            { find: "end  ", replace: "" },
          ],
        })
      );
      assert.strictEqual(env.items.get(n.id)!.description, "Line one\r\nDone\r\n");
      assert.deepStrictEqual(data, { id: n.id, title: "N", rev: 2, changed: ["description"], descriptionLength: 16 });
    });

    it("changes nothing when every passage is replaced by itself, and keeps the rev", async () => {
      const env = setup();
      const n = env.note("abc");
      const unchanged = env.snapshot();
      assert.deepStrictEqual(ok(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "b", replace: "b" }] })), {
        id: n.id,
        title: "N",
        rev: 1,
        changed: [],
        descriptionLength: 3,
      });
      unchanged();
    });

    it("refuses NO_MATCH {edit}, AMBIGUOUS_MATCH {edit, count}, overlaps and a result above the limit, changing nothing", async () => {
      const env = setup();
      const n = env.note(`aaa ${"x".repeat(MAX_NOTE_DESCRIPTION - 10)}`);
      const unchanged = env.snapshot();
      const edit = (edits: unknown) => env.call("edit_note_description", { id: n.id, expectedRev: 1, edits });
      assert.deepStrictEqual(
        refused(
          await edit([
            { find: "aaa", replace: "" },
            { find: "zz", replace: "" },
          ]),
          "NO_MATCH"
        ).fields,
        { edit: 2 }
      );
      assert.deepStrictEqual(refused(await edit([{ find: "aa", replace: "b" }]), "AMBIGUOUS_MATCH").fields, { edit: 1, count: 2 });
      refused(
        await edit([
          { find: "aaa ", replace: "" },
          { find: "a x", replace: "" },
        ]),
        "INVALID_INPUT"
      );
      const tooLong = refused(await edit([{ find: "aaa", replace: "y".repeat(20) }]), "INVALID_INPUT");
      assert.ok(tooLong.message.includes(String(MAX_NOTE_DESCRIPTION)), tooLong.message);
      unchanged();
    });
  });

  describe("parts", () => {
    for (const tool of MULTIPART) {
      it(`${tool}: part 1 alone opens, parts come reversed and repeated, and only the call that fills the last gap saves`, async () => {
        const env = setup();
        const stored = tool === "new_note_description" ? undefined : "Stored.";
        const n = env.note(stored);
        const parts = split("Part one. Part two. Part three. Part four.", 4);
        const unchanged = env.snapshot();
        const opened = ok(await env.call(tool, first(tool, n.id, 4, parts[0])));
        const uploadId = opened.uploadId as string;
        assert.deepStrictEqual(opened, { id: n.id, title: "N", uploadId, saved: false, parts: 4, missing: [2, 3, 4], receivedLength: parts[0].length });
        ok(await env.call(tool, { id: n.id, uploadId, part: 4, text: "WRONG" }));
        const repeated = ok(await env.call(tool, { id: n.id, uploadId, part: 4, text: parts[3] }));
        assert.deepStrictEqual(repeated.missing, [2, 3]);
        assert.strictEqual(repeated.receivedLength, parts[0].length + parts[3].length, "a part sent again replaces itself");
        ok(await env.call(tool, { id: n.id, uploadId, part: 3, text: parts[2] }));
        unchanged();
        const saved = ok(await env.call(tool, { id: n.id, uploadId, part: 2, text: parts[1] }));
        const expected = tool === "append_note_description" ? `${stored}${parts.join("")}` : parts.join("");
        assert.deepStrictEqual(saved, { id: n.id, title: "N", rev: 2, saved: true, changed: ["description"], descriptionLength: expected.length });
        assert.strictEqual(env.items.get(n.id)!.description, expected);
        assert.strictEqual(env.uploads.size, 0, "the note is free after the save");
        refused(await env.call(tool, { id: n.id, uploadId, part: 2, text: parts[1] }), "UPLOAD_UNKNOWN");
      });

      it(`${tool}: concurrent parts save exactly once, and a late missing reply does not undo saved: true`, async () => {
        const env = setup();
        const n = env.note(tool === "new_note_description" ? undefined : "S");
        const parts = split("ابجد هوز حطي كلمن سعفص قرشت ثخذ ضظغ 😀😀", 6);
        const uploadId = ok(await env.call(tool, first(tool, n.id, 6, parts[0]))).uploadId;
        const saves = env.storage.saved.length;
        const results = await Promise.all([5, 2, 4, 6, 3, 4].map((part) => env.call(tool, { id: n.id, uploadId, part, text: parts[part - 1] })));
        const data = results.slice(0, 5).map(ok);
        assert.deepStrictEqual(
          data.map((d) => d.saved),
          [false, false, false, false, true],
          "only the call that fills the last gap saves"
        );
        assert.deepStrictEqual(data[3].missing, [3], "each call reports its own state after its part");
        refused(results[5], "UPLOAD_UNKNOWN");
        assert.strictEqual(env.storage.saved.length, saves + 1, "one save; the late repeat of a part changes nothing");
        assert.strictEqual(env.items.get(n.id)!.description, `${tool === "append_note_description" ? "S" : ""}${parts.join("")}`);
      });

      it(`${tool}: a cut inside a surrogate pair joins back to the same text`, async () => {
        const env = setup();
        const n = env.note(tool === "new_note_description" ? undefined : "S");
        const text = "😀🎉";
        const uploadId = ok(await env.call(tool, first(tool, n.id, 3, text.slice(0, 1)))).uploadId;
        ok(await env.call(tool, { id: n.id, uploadId, part: 3, text: text.slice(3) }));
        ok(await env.call(tool, { id: n.id, uploadId, part: 2, text: text.slice(1, 3) }));
        assert.strictEqual(env.items.get(n.id)!.description, `${tool === "append_note_description" ? "S" : ""}${text}`);
      });
    }

    it("two concurrent openers: one opens, the other gets NOTE_BUSY with the id only (K10)", async () => {
      const env = setup();
      const n = env.note();
      const [a, b] = await Promise.all([
        env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" }),
        env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "b" }),
      ]);
      ok(a);
      assert.deepStrictEqual(refused(b, "NOTE_BUSY"), {
        ok: false,
        code: "NOTE_BUSY",
        message: "Another write of this note's description is open.",
        fix: "Continue your open upload with its uploadId; restart with part 1 only to replace it. Otherwise wait.",
        fields: { id: n.id },
      });
    });

    it("while an upload is open every other description write of that note is NOTE_BUSY and leaves the upload as it was", async () => {
      const env = setup();
      const n = env.note();
      const other = env.note();
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" })).uploadId;
      refused(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "single" }), "NOTE_BUSY");
      refused(await env.call("append_note_description", { id: n.id, part: 1, parts: 2, text: "x" }), "NOTE_BUSY");
      refused(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "x", expectedRev: 9 }), "NOTE_BUSY");
      refused(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "a", replace: "b" }] }), "NOTE_BUSY");
      ok(await env.call("new_note_description", { id: other.id, part: 1, parts: 1, text: "free" }));
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      assert.strictEqual(env.items.get(n.id)!.description, "ab");
    });

    it("a restart (part 1 with its uploadId) replaces the held upload and keeps the uploadId (U-6)", async () => {
      const env = setup();
      const n = env.note("old");
      const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 3, text: "wrong", expectedRev: 1, totalLength: 99 })).uploadId;
      ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "wrong2" }));
      const restarted = ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 1, parts: 2, text: "new ", expectedRev: 1 }));
      assert.strictEqual(restarted.uploadId, uploadId);
      assert.deepStrictEqual(restarted.missing, [2]);
      assert.strictEqual(restarted.receivedLength, 4);
      ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "text" }));
      assert.strictEqual(env.items.get(n.id)!.description, "new text");
      const other = env.note();
      const again = ok(await env.call("new_note_description", { id: other.id, part: 1, parts: 2, text: "a" })).uploadId;
      const single = ok(await env.call("new_note_description", { id: other.id, uploadId: again, part: 1, parts: 1, text: "whole" }));
      assert.strictEqual(single.saved, true, "a restart as a single call saves at once");
    });

    it("a part 1 with an uploadId of nothing open is UPLOAD_UNKNOWN; a later part without one is INVALID_INPUT", async () => {
      const env = setup();
      const n = env.note();
      assert.deepStrictEqual(refused(await env.call("new_note_description", { id: n.id, uploadId: "made-up", part: 1, parts: 2, text: "a" }), "UPLOAD_UNKNOWN"), {
        ok: false,
        code: "UPLOAD_UNKNOWN",
        message: "No open write matches this uploadId.",
        fix: "Read the note before restarting; if you cannot establish what was saved, tell the user.",
        fields: { id: n.id },
      });
      refused(await env.call("new_note_description", { id: n.id, part: 2, text: "a" }), "INVALID_INPUT");
    });

    it("a part after expiry or after a reload is UPLOAD_UNKNOWN; expiry frees the note (U-5, K13)", async () => {
      const env = setup();
      const n = env.note();
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "a" })).uploadId;
      env.advance(UPLOAD_IDLE_MS - 1);
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      refused(await env.reloaded()("new_note_description", { id: n.id, uploadId, part: 3, text: "c" }), "UPLOAD_UNKNOWN");
      env.advance(UPLOAD_IDLE_MS);
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 3, text: "c" }), "UPLOAD_UNKNOWN");
      assert.strictEqual(env.items.get(n.id)!.description, undefined);
      ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "fresh" }));
      env.advance(UPLOAD_IDLE_MS);
      env.uploads.sweep();
      assert.strictEqual(env.uploads.size, 0, "the sweep frees an expired upload without a call");
    });

    it("bad input of one part keeps the held parts", async () => {
      const env = setup();
      const n = env.note("S");
      const uploadId = ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 3, text: "a", totalLength: 3 })).uploadId;
      const unchanged = env.snapshot();
      const bad: Record<string, unknown>[] = [
        { part: 4, text: "x" },
        { part: 2, text: "x".repeat(UPLOAD_PART_CHARS + 1) },
        { part: 2, text: "" },
        { part: 2, text: "x", parts: 4 },
        { part: 2, text: "x", totalLength: 9 },
        { part: 0, text: "x" },
        { part: 2, text: 5 },
        { part: 2, uploadId: 12, text: "x" },
      ];
      for (const args of bad) {
        refused(await env.call("append_note_description", { id: n.id, uploadId, ...args }), "INVALID_INPUT");
      }
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "x" }), "INVALID_INPUT");
      refused(await env.call("append_note_description", { id: n.id, uploadId, part: 1, parts: 3, text: "x", expectedRev: 1 }), "INVALID_INPUT");
      unchanged();
      ok(await env.call("append_note_description", { id: n.id, uploadId, part: 2, text: "b", parts: 3, totalLength: 3 }));
      ok(await env.call("append_note_description", { id: n.id, uploadId, part: 3, text: "c" }));
      assert.strictEqual(env.items.get(n.id)!.description, "Sabc");
    });

    it("a held total above the description limit is INVALID_INPUT and keeps the held parts (X4)", async () => {
      const env = setup();
      const n = env.note();
      // Two full parts hold exactly the limit (100,000 = 2 x 50,000); one more unit is over it.
      assert.strictEqual(MAX_NOTE_DESCRIPTION, 2 * UPLOAD_PART_CHARS);
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "x".repeat(UPLOAD_PART_CHARS) })).uploadId;
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "x".repeat(UPLOAD_PART_CHARS) }));
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 3, text: "y" }), "INVALID_INPUT");
      const appendTo = env.note("z".repeat(MAX_NOTE_DESCRIPTION - 1));
      refused(await env.call("append_note_description", { id: appendTo.id, part: 1, parts: 1, text: "ab" }), "INVALID_INPUT");
      ok(await env.call("append_note_description", { id: appendTo.id, part: 1, parts: 1, text: "a" }));
      assert.strictEqual(env.uploads.find(n.id)?.uploadId, uploadId, "the upload is still open");
    });

    it("totalLength: equal saves; unequal saves nothing, gives both numbers and drops the parts (U-3)", async () => {
      const env = setup();
      const n = env.note();
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "abc", totalLength: 7 })).uploadId;
      const unchanged = env.snapshot();
      const failure = refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "de" }), "INVALID_INPUT");
      assert.ok(failure.message.includes("5") && failure.message.includes("7"), failure.message);
      unchanged();
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "defg" }), "UPLOAD_UNKNOWN");
      ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "abcdefg", totalLength: 7 }));
    });

    it("a CONFLICT at part 3 drops the held parts and changes nothing", async () => {
      const env = setup();
      const n = env.note("old");
      const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 4, text: "a", expectedRev: 1 })).uploadId;
      ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      // The gate refuses every writer of this window (file `13` K9); a change from outside it (another window, the file) still lands.
      assert.throws(
        () => env.notes.updateNote(n.id, { title: "Changed here" }),
        (err: Error & { code?: string }) => err.code === "NOTE_BUSY"
      );
      env.items.update(n.id, { title: "Changed elsewhere" });
      const unchanged = env.snapshot();
      assert.deepStrictEqual(refused(await env.call("replace_note_description", { id: n.id, uploadId, part: 3, text: "c" }), "CONFLICT").fields, { id: n.id, rev: 2 });
      unchanged();
      refused(await env.call("replace_note_description", { id: n.id, uploadId, part: 4, text: "d" }), "UPLOAD_UNKNOWN");
      assert.strictEqual(env.items.get(n.id)!.description, "old");
    });

    it("DESCRIPTION_EXISTS at the save drops the parts (T1: checked at open and at the save)", async () => {
      const env = setup();
      const n = env.note();
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" })).uploadId;
      env.items.update(n.id, { description: "written elsewhere" });
      assert.deepStrictEqual(refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "DESCRIPTION_EXISTS").fields, { id: n.id, rev: 2 });
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_UNKNOWN");
      assert.strictEqual(env.items.get(n.id)!.description, "written elsewhere");
    });

    it("an append upload adds to the description stored at its save", async () => {
      const env = setup();
      const n = env.note("one");
      const uploadId = ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 2, text: "+a" })).uploadId;
      env.items.update(n.id, { description: "two" });
      ok(await env.call("append_note_description", { id: n.id, uploadId, part: 2, text: "+b" }));
      assert.strictEqual(env.items.get(n.id)!.description, "two+a+b");
    });

    it("NOTE_ARCHIVED, NOT_FOUND and WORK_PAUSED at a middle part drop the held parts", async () => {
      const cases: [string, (env: ReturnType<typeof setup>, id: string) => void][] = [
        ["NOTE_ARCHIVED", (env, id) => env.items.setArchived(id, true)],
        ["NOT_FOUND", (env, id) => env.items.delete(id)],
        ["WORK_PAUSED", (env) => env.workPause.save("Away", true)],
      ];
      for (const [code, act] of cases) {
        const env = setup();
        const n = env.note();
        const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "a" })).uploadId;
        act(env, n.id);
        refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), code);
        assert.strictEqual(env.uploads.size, 0, `${code} dropped the upload`);
      }
    });

    it("a refusal of another caller never drops the open upload", async () => {
      const env = setup();
      const n = env.note();
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" })).uploadId;
      env.workPause.save("Away", true);
      refused(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "x" }), "WORK_PAUSED");
      refused(await env.call("new_note_description", { id: n.id, uploadId: "someone-else", part: 2, text: "x" }), "WORK_PAUSED");
      env.workPause.resume();
      ok(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }));
      assert.strictEqual(env.items.get(n.id)!.description, "ab");
    });
  });

  describe("at the description limit of 100,000 (Stage 12, DEC-42)", () => {
    /** Natural Arabic words, 10 UTF-16 units, so every multiple of 10 is a whole number of words. */
    const WORDS = "\u0645\u0631\u062d\u0628\u0627 \u0628\u0643\u0645 ";
    const arabic = (units: number) => WORDS.repeat(Math.ceil(units / WORDS.length)).slice(0, units);

    it("the upload caps hold the limit: 2 parts of the part limit, or 20 parts of 5,000", () => {
      assert.strictEqual(MAX_NOTE_DESCRIPTION, 100000);
      assert.strictEqual(2 * UPLOAD_PART_CHARS, MAX_NOTE_DESCRIPTION);
      assert.strictEqual(MAX_UPLOAD_PARTS * 5000, MAX_NOTE_DESCRIPTION);
    });

    it("new_ in 2 parts of 50,000 and in 20 parts of 5,000 stores exactly 100,000 units, joined as sent", async () => {
      for (const parts of [2, MAX_UPLOAD_PARTS]) {
        const env = setup();
        const n = env.note();
        const size = MAX_NOTE_DESCRIPTION / parts;
        const texts = Array.from({ length: parts }, (_, i) => `${String(i).padStart(4, "0")}${arabic(size - 4)}`);
        let uploadId: unknown;
        for (let part = 1; part <= parts; part++) {
          const args = part === 1 ? { id: n.id, part, parts, text: texts[0], totalLength: MAX_NOTE_DESCRIPTION } : { id: n.id, uploadId, part, text: texts[part - 1] };
          const data = ok(await env.call("new_note_description", args));
          uploadId = part === 1 ? data.uploadId : uploadId;
          if (part === parts) {
            assert.strictEqual(data.descriptionLength, MAX_NOTE_DESCRIPTION);
          }
        }
        assert.strictEqual(env.items.get(n.id)!.description, texts.join(""));
        assert.strictEqual(env.uploads.size, 0);
      }
    });

    it("append_ fills a note of 90,000 to exactly 100,000; 10,001 more is refused with the note and the file unchanged", async () => {
      const env = setup();
      const full = env.note(arabic(90000));
      const tail = arabic(10000);
      const data = ok(await env.call("append_note_description", { id: full.id, part: 1, parts: 1, text: tail }));
      assert.strictEqual(data.descriptionLength, MAX_NOTE_DESCRIPTION);
      assert.strictEqual(env.items.get(full.id)!.description, `${arabic(90000)}${tail}`, "appended exactly, nothing trimmed");

      const over = env.note(arabic(90000));
      const unchanged = env.snapshot();
      const refusal = refused(await env.call("append_note_description", { id: over.id, part: 1, parts: 1, text: `${tail}x` }), "INVALID_INPUT");
      assert.ok(refusal.message.includes("100001") && refusal.message.includes(String(MAX_NOTE_DESCRIPTION)), refusal.message);
      assert.ok(!refusal.message.includes(WORDS.trim()), "the refusal never shows the text");
      unchanged();
    });

    it("edit_ may grow a note to exactly 100,000; one unit more is refused and nothing changes", async () => {
      const env = setup();
      const n = env.note(`[slot] ${arabic(MAX_NOTE_DESCRIPTION - 20)}`);
      const unchanged = env.snapshot();
      refused(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "[slot]", replace: "y".repeat(20) }] }), "INVALID_INPUT");
      unchanged();
      const data = ok(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "[slot]", replace: "y".repeat(19) }] }));
      assert.strictEqual(data.descriptionLength, MAX_NOTE_DESCRIPTION);
      assert.strictEqual(env.items.get(n.id)!.description, `${"y".repeat(19)} ${arabic(MAX_NOTE_DESCRIPTION - 20)}`);
    });

    it("an upload that would pass the limit is refused at whichever part passes it: the held parts and the note stay", async () => {
      for (let crossing = 1; crossing <= MAX_UPLOAD_PARTS; crossing++) {
        const env = setup();
        // A stored text that leaves room for crossing - 1 parts of 5,000 and 4,999 units of the next one.
        const n = env.note(arabic(MAX_NOTE_DESCRIPTION - 5000 * crossing + 1));
        const unchanged = env.snapshot();
        let uploadId: unknown;
        for (let part = 1; part < crossing; part++) {
          const args = part === 1 ? { id: n.id, part, parts: MAX_UPLOAD_PARTS, text: arabic(5000) } : { id: n.id, uploadId, part, text: arabic(5000) };
          const data = ok(await env.call("append_note_description", args));
          uploadId = part === 1 ? data.uploadId : uploadId;
        }
        const last = crossing === 1 ? { id: n.id, part: 1, parts: MAX_UPLOAD_PARTS, text: arabic(5000) } : { id: n.id, uploadId, part: crossing, text: arabic(5000) };
        const refusal = refused(await env.call("append_note_description", last), "INVALID_INPUT");
        assert.ok(refusal.message.includes(`above the limit of ${MAX_NOTE_DESCRIPTION}`), `part ${crossing}: ${refusal.message}`);
        unchanged();
        assert.strictEqual(env.uploads.size, crossing === 1 ? 0 : 1, `part ${crossing}: a refused first part opens nothing; a later one keeps the held parts`);
      }
    });
  });

  describe("refused saves (Q5, D11)", () => {
    for (const code of ["WRITE_FAILED", "STORAGE_BLOCKED"] as const) {
      it(`a ${code} final save leaves note, rev and data unchanged, drops the parts, and the note is writable again`, async () => {
        const env = setup();
        const n = env.note("old");
        const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 2, text: "a", expectedRev: 1 })).uploadId;
        const unchanged = env.snapshot();
        env.failNextSave(code);
        refused(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "b" }), code);
        unchanged();
        assert.strictEqual(env.items.get(n.id)!.rev, 1);
        refused(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_UNKNOWN");
        ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "ab", expectedRev: 1 }));
        assert.strictEqual(env.items.get(n.id)!.description, "ab");
      });
    }

    it("a failed single-call save changes nothing and opens nothing", async () => {
      const env = setup();
      const n = env.note();
      const unchanged = env.snapshot();
      env.failNextSave("WRITE_FAILED");
      refused(await env.call("new_note_description", { id: n.id, part: 1, parts: 1, text: "x" }), "WRITE_FAILED");
      unchanged();
      assert.strictEqual(env.uploads.size, 0);
    });

    it("WRITE_RECEIPT_TOO_LARGE on part 1 opens nothing; on a later part it drops the held parts", async () => {
      const env = setup();
      const n = env.note();
      const described = env.note("abc");
      const unchanged = env.snapshot();
      refused(await env.call("new_note_description", { id: n.id, part: 1, parts: 2, text: "a" }, TINY), "WRITE_RECEIPT_TOO_LARGE");
      assert.strictEqual(env.uploads.size, 0);
      const uploadId = ok(await env.call("new_note_description", { id: n.id, part: 1, parts: 3, text: "a" })).uploadId;
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }, TINY), "WRITE_RECEIPT_TOO_LARGE");
      refused(await env.call("new_note_description", { id: n.id, uploadId, part: 2, text: "b" }), "UPLOAD_UNKNOWN");
      refused(await env.call("edit_note_description", { id: described.id, expectedRev: 1, edits: [{ find: "b", replace: "x" }] }, TINY), "WRITE_RECEIPT_TOO_LARGE");
      unchanged();
    });
  });

  describe("the order of checks (file 11 § 0.7)", () => {
    it("at a part: storage, then the id, then the input, then the upload, then expectedRev, then archived, then the held length, then the receipt", async () => {
      const env = setup();
      const n = env.note("old");
      const archived = env.note("old");
      env.items.setArchived(archived.id, true);
      const archivedRev = env.items.get(archived.id)!.rev;
      const big = "x".repeat(UPLOAD_PART_CHARS);
      const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 3, text: big, expectedRev: 1 })).uploadId;
      ok(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: big }));
      const r = (args: Record<string, unknown>, reply: ReplyContext = SAFE) => env.call("replace_note_description", args, reply);
      refused(await r({ id: "bad", part: 0, text: "x" }), "INVALID_INPUT");
      refused(await r({ id: UNKNOWN_ID, part: 0, text: "x" }), "NOT_FOUND");
      refused(await r({ id: n.id, part: 1, parts: 1, text: "x" }), "INVALID_INPUT");
      refused(await r({ id: n.id, part: 1, parts: 1, text: "x", expectedRev: 9 }), "NOTE_BUSY");
      refused(await r({ id: archived.id, part: 1, parts: 1, text: "x", expectedRev: 9 }), "CONFLICT");
      refused(await r({ id: archived.id, part: 1, parts: 1, text: "x", expectedRev: archivedRev }), "NOTE_ARCHIVED");
      refused(await r({ id: n.id, uploadId, part: 3, text: "y" }, TINY), "INVALID_INPUT");
      assert.strictEqual(env.uploads.find(n.id)?.uploadId, uploadId, "the held-length refusal kept the parts");
      env.storage.problem = BLOCKED;
      assert.throws(
        () => env.notes.writeDescriptionPart("replace", { id: "bad", part: 0, text: "x" }),
        (err: { code?: string }) => err.code === "STORAGE_BLOCKED"
      );
      assert.strictEqual(env.uploads.size, 1, "a refusal of a call that names no open upload keeps it");
    });

    it("at the last part: totalLength before the receipt check, the receipt check before the no-change comparison", async () => {
      const env = setup();
      const n = env.note("same");
      const uploadId = ok(await env.call("replace_note_description", { id: n.id, part: 1, parts: 2, text: "sa", expectedRev: 1, totalLength: 9 })).uploadId;
      refused(await env.call("replace_note_description", { id: n.id, uploadId, part: 2, text: "me" }, TINY), "INVALID_INPUT");
      refused(await env.call("replace_note_description", { id: n.id, part: 1, parts: 1, text: "same", expectedRev: 1 }, TINY), "WRITE_RECEIPT_TOO_LARGE");
      refused(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "same", replace: "same" }] }, TINY), "WRITE_RECEIPT_TOO_LARGE");
    });

    it("edit_: the input, NOTE_BUSY, CONFLICT, NOTE_ARCHIVED, then the matches", async () => {
      const env = setup();
      const n = env.note("abc");
      const archived = env.note("abc");
      env.items.setArchived(archived.id, true);
      const archivedRev = env.items.get(archived.id)!.rev;
      const e = (id: string, expectedRev: unknown, edits: unknown) => env.call("edit_note_description", { id, expectedRev, edits });
      ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 2, text: "x" }));
      refused(await e(n.id, 9, []), "INVALID_INPUT");
      refused(await e(n.id, undefined, [{ find: "z", replace: "" }]), "INVALID_INPUT");
      refused(await e(n.id, 9, [{ find: "z", replace: "" }]), "NOTE_BUSY");
      refused(await e(archived.id, 9, [{ find: "z", replace: "" }]), "CONFLICT");
      refused(await e(archived.id, archivedRev, [{ find: "z", replace: "" }]), "NOTE_ARCHIVED");
    });
  });

  describe("reply sizes", () => {
    it("never sends a reply above the tool's largest receipt, with a title of 300 control characters", async () => {
      const env = setup();
      const title = "\u0001".repeat(300);
      const sent = (result: ToolResult) => replyBytesOf(result.ok ? { ok: true, data: { ...result.data, workspace: TEST_FOLDER } } : result);
      const results: [string, ToolResult][] = [];
      for (const tool of MULTIPART) {
        const n = env.note(tool === "new_note_description" ? undefined : "S", title);
        const opened = await env.call(tool, first(tool, n.id, 20, "a"));
        results.push([tool, opened]);
        results.push([tool, await env.call(tool, first(tool, n.id, 1, "whole", 1, { uploadId: ok(opened).uploadId }))]);
      }
      results.push(["edit_note_description", await env.call("edit_note_description", { id: env.note("abc", title).id, expectedRev: 1, edits: [{ find: "b", replace: "x" }] })]);
      for (const [tool, result] of results) {
        ok(result);
        assert.ok(sent(result) <= largestReceiptBytes(tool, TEST_FOLDER), `${tool}: ${sent(result)}`);
      }
    });

    it("keeps refusals small: no text, uploadId or title in them", async () => {
      const env = setup();
      const n = env.note("SECRET-DESCRIPTION", "SECRET-TITLE");
      const uploadId = ok(await env.call("append_note_description", { id: n.id, part: 1, parts: 2, text: "SECRET-TEXT" })).uploadId as string;
      const failures: ToolFailure[] = [
        refused(await env.call("append_note_description", { id: n.id, part: 1, parts: 1, text: "SECRET-TEXT" }), "NOTE_BUSY"),
        refused(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "SECRET-X", replace: "" }] }), "NOTE_BUSY"),
        refused(await env.call("append_note_description", { id: n.id, uploadId, part: 3, text: "SECRET-TEXT" }), "INVALID_INPUT"),
      ];
      env.uploads.drop(n.id);
      failures.push(refused(await env.call("edit_note_description", { id: n.id, expectedRev: 1, edits: [{ find: "SECRET-X", replace: "" }] }), "NO_MATCH"));
      for (const failure of failures) {
        const text = JSON.stringify(failure);
        assert.ok(!text.includes("SECRET") && !text.includes(uploadId), text);
      }
    });
  });
});
