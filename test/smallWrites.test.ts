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
import { DomainError } from "../src/domainError";
import { NotesService } from "../src/notesService";
import { NotesQuery } from "../src/mcp/notesQuery";
import { MCP_TOOLS } from "../src/mcp/tools";
import { DESCRIPTION_TOOLS } from "../src/mcp/descriptionTools";
import { ToolResult } from "../src/mcp/mcpTypes";
import { MIN_REPLY_BYTES, ReplyContext, contextOf, replyBytesOf } from "../src/mcp/replyBudget";
import { VIEW_FOCUS_REASONS, VIEW_NOT_SHOWN_MESSAGES } from "../src/mcp/viewPort";
import { LARGEST_RECEIPTS, largestReceiptBytes } from "../src/mcp/writeReceipt";
import { findPrompt } from "../src/mcp/prompts";
import { FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER } from "./helpers";
import { TestWindow, makeRegistryDir, refused } from "./mcpWindow";

/** The write tools of this stage: every one answers with a small receipt. */
/** The registered tools and the description tools built before their registration (Stage 9). */
const ALL_TOOLS = [...MCP_TOOLS, ...DESCRIPTION_TOOLS];
const WRITE_TOOLS = ALL_TOOLS.filter((tool) => tool.kind === "write").map((tool) => tool.name);

/** Titles of 300 UTF-16 units that JSON escapes, or that take several UTF-8 bytes. */
const TITLES: Record<string, string> = {
  control: "\u0001".repeat(300),
  quotes: '"'.repeat(300),
  backslashes: "\\".repeat(300),
  arabic: "ع".repeat(300),
  emoji: "😀".repeat(150),
  cjk: "漢".repeat(300),
};

function setup(folder = TEST_FOLDER) {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true };
  const view = new FakeView();
  const ctx = { notes: new NotesService(deps), query: new NotesQuery(deps), view, folder };
  const typeId = types.list()[0].id;
  const call = (name: string, args: unknown, reply: ReplyContext = contextOf("safe")): Promise<ToolResult> =>
    ALL_TOOLS.find((tool) => tool.name === name)!.handler(args, ctx, reply);
  const snapshot = () => {
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    return () => {
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(storage.saved.length, saves);
    };
  };
  return { storage, items, categories, files, view, typeId, call, snapshot, notes: ctx.notes };
}

function ok(result: ToolResult): Record<string, unknown> {
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  return (result as Extract<ToolResult, { ok: true }>).data;
}

/** The bytes of a result as the router sends it: with the registered folder as `workspace` on a success. */
function sentBytes(result: ToolResult, folder = TEST_FOLDER): number {
  return replyBytesOf(result.ok ? { ok: true, data: { ...result.data, workspace: folder } } : result);
}

/** A folder text whose largest receipt for `tool` takes exactly `bytes` (the folder is plain ASCII: one byte per character). */
function folderFor(tool: string, bytes: number): string {
  const base = largestReceiptBytes(tool, "");
  return `/${"f".repeat(bytes - base - 1)}`;
}

/** One successful call of every write tool on a note with this title, with its arguments. */
async function callEveryWrite(title: string) {
  const env = setup();
  const { items, typeId, call, categories } = env;
  const note = items.create({ typeId, title, tasks: [{ title: title.slice(0, 250), completed: false }] });
  const results: [string, ToolResult][] = [];
  results.push(["add_note", await call("add_note", { title })]);
  results.push(["update_note", await call("update_note", { id: note.id, priority: "high" })]);
  results.push(["set_note_status", await call("set_note_status", { id: note.id, status: "in-progress" })]);
  results.push(["set_task_completed", await call("set_task_completed", { id: note.id, index: 0, title: items.get(note.id)!.tasks![0].title, completed: true })]);
  results.push(["set_note_tasks", await call("set_note_tasks", { id: note.id, expectedRev: items.get(note.id)!.rev, tasks: [{ title: "x", completed: true }] })]);
  results.push(["set_note_archived", await call("set_note_archived", { id: note.id, archived: true })]);
  results.push(["add_category", await call("add_category", { label: title.slice(0, 80) })]);
  results.push(["add_type", await call("add_type", { label: `${title.slice(0, 79)}T`, icon: "a".repeat(60) })]);
  results.push(["focus_category", await call("focus_category", { categoryId: categories.list()[0].id })]);
  return results;
}

describe("Stage 6: the largest receipt of every write tool", () => {
  it("has one largest receipt for every write tool, and none for a read", () => {
    assert.deepStrictEqual(Object.keys(LARGEST_RECEIPTS).sort(), [...WRITE_TOOLS].sort());
  });

  it("fits 6,000 bytes for every write tool with a normal folder path", () => {
    for (const tool of WRITE_TOOLS) {
      const bytes = largestReceiptBytes(tool, "D:\\Dev\\VS Code Extensions\\MindStream");
      assert.ok(bytes <= MIN_REPLY_BYTES, `${tool}: ${bytes}`);
    }
  });

  for (const [kind, title] of Object.entries(TITLES)) {
    it(`never sends a receipt above its largest one, with a title of 300 units (${kind})`, async () => {
      for (const [tool, result] of await callEveryWrite(title)) {
        const sent = sentBytes(result);
        assert.ok(sent <= largestReceiptBytes(tool, TEST_FOLDER), `${tool} (${kind}): ${sent} > ${largestReceiptBytes(tool, TEST_FOLDER)}`);
        assert.ok(sent <= MIN_REPLY_BYTES, `${tool} (${kind}): ${sent}`);
      }
    });
  }

  it("measures focus_category shown and not shown, and every not-shown sentence fits", async () => {
    const { call, view } = setup();
    const shown = await call("focus_category", { categoryId: "all" });
    assert.deepStrictEqual(ok(shown), { shown: true });
    for (const reason of VIEW_FOCUS_REASONS) {
      view.outcome = { shown: false, reason, message: "ignored" };
      const result = await call("focus_category", { categoryId: "all" });
      assert.deepStrictEqual(ok(result), { shown: false, reason, message: VIEW_NOT_SHOWN_MESSAGES[reason] });
      assert.ok(sentBytes(result) <= largestReceiptBytes("focus_category", TEST_FOLDER), reason);
    }
  });

  it("keeps the largest refusals of the writes within 6,000 bytes (a costliest 300-unit title in NOTE_ARCHIVED, a costliest label in DUPLICATE)", async () => {
    const { call, items, typeId, categories } = setup();
    const note = items.create({ typeId, title: TITLES.control, tasks: [{ title: "A", completed: false }] });
    items.setArchived(note.id, true);
    const failures = [
      refused(await call("update_note", { id: note.id, title: "B" }), "NOTE_ARCHIVED"),
      refused(await call("set_task_completed", { id: note.id, index: 0, title: "y".repeat(5000), completed: true }), "CONFLICT"),
      refused(await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [] }), "CONFLICT"),
      refused(await call("set_note_tasks", { id: note.id, expectedRev: note.rev, tasks: Array.from({ length: 41 }, () => ({ title: "t", completed: false })) }), "INVALID_INPUT"),
    ];
    categories.add(TITLES.control.slice(0, 80));
    failures.push(refused(await call("add_category", { label: TITLES.control.slice(0, 80) }), "DUPLICATE"));
    for (const failure of failures) {
      assert.ok(replyBytesOf(failure) <= MIN_REPLY_BYTES, `${failure.code}: ${replyBytesOf(failure)}`);
    }
  });
});

describe("Stage 6: a receipt that cannot fit is refused before any change (B10, W10)", () => {
  it("refuses every write tool with WRITE_RECEIPT_TOO_LARGE when its largest receipt is one byte over the budget, and changes nothing", async () => {
    for (const tool of WRITE_TOOLS) {
      const folder = folderFor(tool, MIN_REPLY_BYTES + 1);
      const { call, items, typeId, categories, view, snapshot } = setup(folder);
      const note = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: false }] });
      const argsOf: Record<string, unknown> = {
        add_note: { title: "New", revealInSidebar: true },
        update_note: { id: note.id, title: "Changed" },
        set_note_status: { id: note.id, status: "completed" },
        set_task_completed: { id: note.id, index: 0, title: "A", completed: true },
        set_note_tasks: { id: note.id, expectedRev: note.rev, tasks: [] },
        set_note_archived: { id: note.id, archived: true },
        add_category: { label: "New" },
        add_type: { label: "New" },
        focus_category: { categoryId: categories.list()[0].id },
        new_note_description: { id: note.id, part: 1, parts: 1, text: "New" },
        replace_note_description: { id: note.id, part: 1, parts: 2, text: "Part", expectedRev: note.rev },
        append_note_description: { id: note.id, part: 1, parts: 1, text: "More" },
        edit_note_description: { id: items.create({ typeId, title: "D", description: "Old text" }).id, expectedRev: 1, edits: [{ find: "Old", replace: "New" }] },
      };
      const unchanged = snapshot();
      const failure = refused(await call(tool, argsOf[tool]), "WRITE_RECEIPT_TOO_LARGE");
      assert.deepStrictEqual(failure, {
        ok: false,
        code: "WRITE_RECEIPT_TOO_LARGE",
        message: "This write cannot be confirmed within the reply budget of this client.",
        fix: "Tell the user.",
      });
      unchanged();
      assert.deepStrictEqual(view.requests, [], `${tool} asked the sidebar`);
    }
  });

  it("lets the same write through when its largest receipt is exactly the budget", async () => {
    const { call, items, typeId } = setup(folderFor("set_note_status", MIN_REPLY_BYTES));
    const id = items.create({ typeId, title: "N" }).id;
    ok(await call("set_note_status", { id, status: "completed" }));
    assert.strictEqual(items.get(id)!.status, "completed");
  });

  it("uses the budget of the request: a larger client's budget lets the same folder through", async () => {
    const { call, items } = setup(folderFor("add_note", MIN_REPLY_BYTES + 1));
    refused(await call("add_note", { title: "N" }), "WRITE_RECEIPT_TOO_LARGE");
    ok(await call("add_note", { title: "N" }, contextOf("antigravity")));
    assert.strictEqual(items.list().length, 1);
  });

  it("comes after the other refusals of the write: DUPLICATE, NOTE_ARCHIVED, CONFLICT and the input win", async () => {
    // A folder long enough that every write's largest receipt is over the budget.
    const { call, items, typeId, categories } = setup(`/${"f".repeat(MIN_REPLY_BYTES)}`);
    categories.add("Taken");
    refused(await call("add_category", { label: "taken" }), "DUPLICATE");
    const note = items.create({ typeId, title: "N" });
    refused(await call("set_note_tasks", { id: note.id, expectedRev: note.rev + 1, tasks: [] }), "CONFLICT");
    refused(await call("set_note_tasks", { id: note.id, expectedRev: note.rev, tasks: [{ title: "", completed: false }] }), "INVALID_INPUT");
    items.setArchived(note.id, true);
    refused(await call("update_note", { id: note.id, title: "B" }), "NOTE_ARCHIVED");
  });

  it("refuses a forwarded write the same way: the window that runs it measures its own registered folder", async () => {
    const registry = makeRegistryDir();
    const alive = new Set<number>();
    const longFolder = `/work/${"x".repeat(6000)}`;
    const a = await new TestWindow("/work/a", 201, registry.dir, alive).open();
    const b = await new TestWindow(longFolder, 202, registry.dir, alive).open();
    try {
      const id = b.items.create({ typeId: b.typeId, title: "N" }).id;
      const before = JSON.stringify(b.storage.getData());
      const failure = refused(await a.caller()("set_note_status", { workspace: longFolder, id, status: "completed" }), "WRITE_RECEIPT_TOO_LARGE");
      assert.ok(!JSON.stringify(failure).includes("xxxx"), "no path is echoed");
      assert.strictEqual(JSON.stringify(b.storage.getData()), before);
      refused(await a.caller()("add_note", { workspace: longFolder, title: "N2" }), "WRITE_RECEIPT_TOO_LARGE");
      assert.strictEqual(b.items.list().length, 1);
      // A read in the same window is not a write: it is not refused for the folder.
      assert.strictEqual((await a.caller()("get_note", { workspace: longFolder, id })).ok, true);
      // The same write through a client with a budget large enough succeeds, and the receipt names the folder.
      const done = await a.caller()("set_note_status", { workspace: longFolder, id, status: "completed" }, contextOf("vibe"));
      assert.strictEqual(ok(done).workspace, longFolder);
    } finally {
      await a.close();
      await b.close();
      registry.remove();
    }
  });

  it("refuses a local write in the window that holds the port the same way", async () => {
    const registry = makeRegistryDir();
    const alive = new Set<number>();
    const longFolder = `/work/${"y".repeat(6000)}`;
    const w = await new TestWindow(longFolder, 203, registry.dir, alive).open();
    try {
      refused(await w.caller()("add_note", { workspace: longFolder, title: "N" }), "WRITE_RECEIPT_TOO_LARGE");
      assert.strictEqual(w.items.list().length, 0);
    } finally {
      await w.close();
      registry.remove();
    }
  });

  it("a save that fails after the gate refuses with WRITE_FAILED: no receipt, nothing stored, no sidebar request", async () => {
    const { call, storage, view, snapshot } = setup();
    const unchanged = snapshot();
    const realSave = storage.saveData.bind(storage);
    const committed = JSON.stringify(storage.getData());
    // As a failed disk write does: memory goes back to the last saved state, then the save throws.
    storage.saveData = () => {
      storage.data = JSON.parse(committed);
      throw new StorageError("WRITE_FAILED", "Not saved: forced.", { message: "MindStream could not save.", fix: "Tell the user." });
    };
    refused(await call("add_note", { title: "N", revealInSidebar: true }), "WRITE_FAILED");
    storage.saveData = realSave;
    unchanged();
    assert.deepStrictEqual(view.requests, []);
  });
});

describe("Stage 6: set_note_tasks replaces the whole list or nothing", () => {
  it("replaces the list, folds line breaks and outer spaces, empties it with [], and returns the receipt", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N" });
    const result = await call("set_note_tasks", {
      id: note.id,
      expectedRev: 1,
      tasks: [
        { title: "  one\r\n two ", completed: true },
        { title: "three", completed: false },
      ],
    });
    assert.deepStrictEqual(ok(result), { id: note.id, title: "N", rev: 2, changed: ["tasks"], taskCounts: { done: 1, total: 2 } });
    assert.deepStrictEqual(items.get(note.id)!.tasks, [
      { title: "one two", completed: true },
      { title: "three", completed: false },
    ]);
    const emptied = await call("set_note_tasks", { id: note.id, expectedRev: 2, tasks: [] });
    assert.deepStrictEqual(ok(emptied), { id: note.id, title: "N", rev: 3, changed: ["tasks"], taskCounts: { done: 0, total: 0 } });
    assert.strictEqual(items.get(note.id)!.tasks, undefined);
  });

  it("accepts 40 tasks of 250 characters", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N" });
    const tasks = Array.from({ length: 40 }, (_, i) => ({ title: `${i}`.padEnd(250, "ع"), completed: i % 2 === 0 }));
    const result = await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks });
    assert.deepStrictEqual(ok(result).taskCounts, { done: 20, total: 40 });
  });

  it("refuses 41 tasks, a title of 251, and each malformed entry with INVALID_INPUT, and changes nothing", async () => {
    const { call, items, typeId, snapshot } = setup();
    const note = items.create({ typeId, title: "N", tasks: [{ title: "Keep", completed: false }] });
    const unchanged = snapshot();
    const good = { title: "fine", completed: false };
    const lists: unknown[] = [
      Array.from({ length: 41 }, () => good),
      [good, { title: "x".repeat(251), completed: false }],
      [good, { title: "   ", completed: false }],
      [good, { title: "\r\n", completed: false }],
      [good, { title: "no completed" }],
      [good, { title: "bad completed", completed: "yes" }],
      [good, { title: 7, completed: false }],
      [good, { title: "extra", completed: false, note: "x" }],
      [good, null],
      [good, "a task"],
      [good, [good]],
      "not a list",
    ];
    for (const tasks of lists) {
      const failure = refused(await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks }), "INVALID_INPUT");
      assert.ok(!failure.message.includes("no completed") && !failure.message.includes("xxxxxxxx"), failure.message);
    }
    refused(await call("set_note_tasks", { id: note.id, tasks: [] }), "INVALID_INPUT");
    unchanged();
  });

  it("checks expectedRev before the no-change comparison: a stale rev is CONFLICT even for the same list, with the fixed text", async () => {
    const { call, items, typeId, snapshot } = setup();
    const note = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: false }] });
    items.update(note.id, { title: "N2" });
    const unchanged = snapshot();
    const failure = refused(await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [{ title: "A", completed: false }] }), "CONFLICT");
    assert.deepStrictEqual(failure, {
      ok: false,
      code: "CONFLICT",
      message: "The note changed since your rev 1 (now 2).",
      fix: "Read the note again, then redo your change on what you read.",
      fields: { id: note.id, rev: 2 },
    });
    unchanged();
  });

  it("a no-op replacement keeps rev and does not conflict: changed: []", async () => {
    const { call, items, typeId, storage } = setup();
    const note = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: true }] });
    const saves = storage.saved.length;
    const same = await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [{ title: " A ", completed: true }] });
    assert.deepStrictEqual(ok(same), { id: note.id, title: "N", rev: 1, changed: [], taskCounts: { done: 1, total: 1 } });
    assert.strictEqual(storage.saved.length, saves, "nothing was written");
    ok(await call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [] }));
  });

  it("two replacements with the same rev at the same time: exactly one is saved, the other gets CONFLICT (Q1)", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N" });
    const [first, second] = await Promise.all([
      call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [{ title: "first", completed: false }] }),
      call("set_note_tasks", { id: note.id, expectedRev: 1, tasks: [{ title: "second", completed: false }] }),
    ]);
    assert.deepStrictEqual([first.ok, second.ok], [true, false]);
    refused(second, "CONFLICT");
    assert.deepStrictEqual(items.get(note.id)!.tasks, [{ title: "first", completed: false }]);
    assert.strictEqual(items.get(note.id)!.rev, 2);
  });
});

describe("Stage 6: receipts report what the write left (Q1, G2)", () => {
  it("captures the unarchive receipt before the link is re-found: a change during that await is not reported", async () => {
    const { call, items, files, typeId } = setup();
    files.files.set("a.ts", ["x", "target"]);
    const id = ok(await call("add_note", { title: "Before", codeLocation: { filePath: "a.ts", lineStart: 2 }, typeId })).id as string;
    ok(await call("set_note_archived", { id, archived: true }));
    let release: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => (release = resolve));
    const realRead = files.readLines.bind(files);
    files.readLines = async (path: string) => {
      await reading;
      return realRead(path);
    };
    const pending = call("set_note_archived", { id, archived: false });
    await new Promise((resolve) => setImmediate(resolve));
    // While the link is being re-found, the note changes (as another write would change it).
    items.update(id, { title: "After" });
    release();
    const receipt = ok(await pending);
    assert.deepStrictEqual(receipt, { id, title: "Before", rev: 3, changed: ["archived"], archived: false, previous: true });
    assert.strictEqual(items.get(id)!.title, "After");
  });

  it("echoes the stored title of the note actually written, so a well-formed id of the wrong note shows", async () => {
    const { call, items, typeId } = setup();
    const meant = items.create({ typeId, title: "The note I meant" });
    const other = items.create({ typeId, title: "Another note" });
    const result = await call("set_note_status", { id: other.id, status: "in-progress" });
    assert.strictEqual(ok(result).title, "Another note");
    assert.notStrictEqual(ok(result).title, meant.title);
  });

  it("never echoes content: no description, no task title, no before or after values", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N", description: "SECRET-DESC", tasks: [{ title: "SECRET-TASK", completed: false }] });
    for (const result of [
      await call("update_note", { id: note.id, appendDescription: "MORE-SECRET" }),
      await call("set_task_completed", { id: note.id, index: 0, title: "SECRET-TASK", completed: true }),
      await call("set_note_tasks", { id: note.id, expectedRev: items.get(note.id)!.rev, tasks: [{ title: "NEW-SECRET", completed: false }] }),
    ]) {
      assert.ok(!/SECRET/.test(JSON.stringify(result)), JSON.stringify(result));
    }
  });

  it("keeps the sidebar's fuller message for a changed task list, while the agent gets the fixed text", () => {
    const { notes, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: false }] }).id;
    assert.throws(
      () => notes.setTaskCompleted(id, 0, "B", true),
      (err: unknown) => err instanceof DomainError && err.reason === "the task list changed" && err.message.includes('task 1 is not "B" any more')
    );
  });
});

describe("Stage 6: the interim record_verification prompt", () => {
  it("creates the note with add_note, then its tasks with set_note_tasks on the rev of that reply, and the steps run", async () => {
    const text = findPrompt("record_verification")!.build({ topic: "the router timeout" });
    assert.ok(text.includes("`add_note`") && text.includes("`set_note_tasks`") && text.includes("`expectedRev`"), text);
    assert.ok(!/add one task per manual check in `tasks`, and link/.test(text), "add_note no longer takes tasks");
    const { call, items } = setup();
    const added = ok(await call("add_note", { title: "Verify the router timeout", description: "What to check." }));
    const tasks = ok(await call("set_note_tasks", { id: added.id, expectedRev: added.rev, tasks: [{ title: "Unplug the network", completed: false }] }));
    assert.deepStrictEqual(tasks.taskCounts, { done: 0, total: 1 });
    assert.strictEqual(items.get(added.id as string)!.description, "What to check.");
  });
});
