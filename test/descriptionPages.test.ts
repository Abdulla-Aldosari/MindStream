/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { createEmptyData, unreadableProblem } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker, linesOf, readFault } from "../src/linkTracker";
import { buildLinkAt } from "../src/linkResolver";
import { NotesService } from "../src/notesService";
import { MindStreamLink } from "../src/models";
import { MAX_LABEL, MAX_NOTE_DESCRIPTION, MAX_NOTE_TITLE, MAX_TASKS } from "../src/noteInput";
import { MAX_TASK_TITLE } from "../src/tasks";
import { MAX_WORK_PAUSE_TEXT } from "../src/workPause";
import { NotesQuery } from "../src/mcp/notesQuery";
import { findTool } from "../src/mcp/tools";
import { ToolFailure, ToolResult } from "../src/mcp/mcpTypes";
import { isToolResult } from "../src/mcp/innerCall";
import { MIN_REPLY_BYTES, ReplyContext, contextOf, replyBytesOf } from "../src/mcp/replyBudget";
import { DescriptionPages, MAX_PAGE_OBJECTS, PAGE_NUMBER_STAND_IN, cutPages, fitsReply, splitsPair } from "../src/mcp/descriptionPages";
import { noteSummaryShape } from "../src/mcp/noteView";
import { listPageMax } from "../src/mcp/listSnapshots";
import { BLOCKED, FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER, UNKNOWN_ID } from "./helpers";
import { MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS } from "../src/uploadStore";

const SAFE = contextOf("safe");
const ZOO = contextOf("zoo");
const budget = (replyBytes: number): ReplyContext => ({ profile: "safe", replyBytes });

/** Texts that JSON escapes, that take several UTF-8 bytes, or that hold no line break. */
const TEXTS: Record<string, string> = {
  arabic: "عربي بلا فواصل أسطر ".repeat(400).slice(0, 8000),
  emoji: "😀🎉".repeat(2000),
  escaped: '"\\\u0001\t'.repeat(2000),
  lines: Array.from({ length: 600 }, (_, i) => `| row ${i} | value ${i} |`).join("\n"),
  mixed: `${"a😀ب\n".repeat(900)}${"\u0001".repeat(500)}`,
};

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true };
  const query = new NotesQuery(deps);
  const ctx = { notes: new NotesService(deps), query, view: new FakeView(), folder: TEST_FOLDER };
  const typeId = types.list()[0].id;
  const call = (name: string, args: unknown, reply: ReplyContext = SAFE): Promise<ToolResult> => findTool(name)!.handler(args, ctx, reply);
  const linkAt = (filePath: string, lineStart: number, lineEnd = lineStart): MindStreamLink => buildLinkAt(filePath, files.files.get(filePath) ?? [], lineStart, lineEnd)!;
  /** A new window over the same data: the page objects are gone. */
  const reload = () => {
    const fresh = new NotesQuery(deps);
    return (name: string, args: unknown, reply: ReplyContext = SAFE): Promise<ToolResult> => findTool(name)!.handler(args, { ...ctx, query: fresh }, reply);
  };
  return { storage, items, types, categories, workPause, files, query, call, typeId, linkAt, reload };
}

function ok(result: ToolResult): Record<string, unknown> {
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  return (result as Extract<ToolResult, { ok: true }>).data;
}

function refused(result: ToolResult, code: string): ToolFailure {
  assert.strictEqual(result.ok, false, `expected ${code}, got ${JSON.stringify(result).slice(0, 200)}`);
  const failure = result as ToolFailure;
  assert.strictEqual(failure.code, code, failure.message);
  return failure;
}

/** Reads every page of a description in order, as the tool description tells an agent to, checking each reply against the budget. */
async function readAllPages(call: ReturnType<typeof setup>["call"], id: string, rev: number, reply: ReplyContext): Promise<{ text: string; pages: number }> {
  let text = "";
  let page: number | null = 1;
  let pages = 0;
  while (page !== null) {
    const result = await call("get_note_description", { id, expectedRev: rev, page }, reply);
    assert.ok(replyBytesOf(result) <= reply.replyBytes, `page ${page} takes ${replyBytesOf(result)} bytes`);
    const data = ok(result);
    assert.strictEqual(data.id, id);
    assert.strictEqual(data.rev, rev);
    assert.strictEqual(data.page, page);
    assert.ok((data.text as string).length > 0 || (data.pages === 1 && data.text === ""));
    text += data.text as string;
    pages = data.pages as number;
    page = data.nextPage as number | null;
  }
  return { text, pages };
}

describe("cutPages", () => {
  const fitsBytes = (bytes: number) => (pageText: string) => fitsReply({ text: pageText }, bytes);

  it("gives an empty text one empty page, and a text that fits one page", () => {
    assert.deepStrictEqual(cutPages("", 6000, fitsBytes(6000)), [0]);
    assert.deepStrictEqual(cutPages("short\ntext", 6000, fitsBytes(6000)), [10]);
  });

  it("ends a page just after the last line feed of the longest prefix that fits, else at a code point", () => {
    const text = `${"a".repeat(30)}\n${"b".repeat(30)}\n${"c".repeat(30)}`;
    const ends = cutPages(text, 100, fitsBytes(100));
    // Each page ends with a line feed, except the last.
    for (const end of ends.slice(0, -1)) {
      assert.strictEqual(text[end - 1], "\n", String(ends));
    }
    assert.strictEqual(ends[ends.length - 1], text.length);
    const noBreak = "x".repeat(500);
    const cut = cutPages(noBreak, 100, fitsBytes(100));
    // The longest prefix: one more unit would not fit.
    assert.ok(fitsBytes(100)(noBreak.slice(0, cut[0])));
    assert.ok(!fitsBytes(100)(noBreak.slice(0, cut[0] + 1)));
  });

  it("never splits a surrogate pair, and every page has at least one code point", () => {
    for (const text of [TEXTS.emoji, TEXTS.mixed, `x${"😀".repeat(300)}`]) {
      const ends = cutPages(text, 200, fitsBytes(200));
      let start = 0;
      for (const end of ends) {
        assert.ok(end > start);
        assert.ok(!splitsPair(text, end), `split at ${end}`);
        start = end;
      }
    }
  });
});

describe("DescriptionPages: the page objects of one window", () => {
  const object = (n: number) => ({ id: `id${n}`, rev: 1, replyBytes: 6000, ends: [n] });

  it("keeps at most 50: the 51st drops the least recently used", () => {
    const pages = new DescriptionPages();
    for (let n = 1; n <= MAX_PAGE_OBJECTS; n++) {
      pages.add(object(n));
    }
    assert.strictEqual(pages.size, MAX_PAGE_OBJECTS);
    // Using the first one makes the second the least recently used.
    assert.ok(pages.find("id1", 1, 6000));
    pages.add(object(51));
    assert.strictEqual(pages.size, MAX_PAGE_OBJECTS);
    assert.ok(pages.find("id1", 1, 6000));
    assert.strictEqual(pages.find("id2", 1, 6000), undefined);
    assert.ok(pages.find("id51", 1, 6000));
  });

  it("keys an object by note, rev and budget, drops the stale ones of a note, and clears all", () => {
    const pages = new DescriptionPages();
    pages.add({ id: "a", rev: 1, replyBytes: 6000, ends: [1] });
    pages.add({ id: "a", rev: 2, replyBytes: 6000, ends: [1] });
    pages.add({ id: "a", rev: 2, replyBytes: 64000, ends: [1] });
    pages.add({ id: "b", rev: 1, replyBytes: 6000, ends: [1] });
    assert.strictEqual(pages.find("a", 2, 18000), undefined);
    pages.dropStale("a", 2);
    assert.strictEqual(pages.find("a", 1, 6000), undefined);
    assert.ok(pages.find("a", 2, 64000));
    pages.dropStale("a");
    assert.strictEqual(pages.size, 1);
    pages.clear();
    assert.strictEqual(pages.size, 0);
  });

  it("the 51st description read through the tool evicts the oldest object", async () => {
    const { call, items, typeId } = setup();
    const ids = Array.from({ length: MAX_PAGE_OBJECTS + 1 }, (_, i) => items.create({ typeId, title: `N${i}`, description: `${"x".repeat(5000)}\n${"y".repeat(5000)}` }).id);
    for (const id of ids) {
      ok(await call("get_note_description", { id, expectedRev: 1, page: 1 }));
    }
    refused(await call("get_note_description", { id: ids[0], expectedRev: 1, page: 2 }), "PAGES_NOT_READY");
    ok(await call("get_note_description", { id: ids[1], expectedRev: 1, page: 2 }));
  });
});

describe("get_note: Full or Summary by the measured reply (file 05 N1)", () => {
  it("the largest Summary fits 6,000 bytes", () => {
    const largest = noteSummaryShape({
      id: "zzzzzzzz",
      rev: Number.MAX_SAFE_INTEGER,
      title: "\u0001".repeat(MAX_NOTE_TITLE),
      status: "in-progress",
      priority: "critical",
      typeId: "zzzzzzzz",
      categoryId: "zzzzzzzz",
      archived: true,
      description: "x".repeat(200_000),
      tasks: Array.from({ length: MAX_TASKS }, () => ({ title: "t", completed: true })),
      link: { filePath: "p".repeat(10_000), lineStart: 1, state: "changed" },
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:00:00.000Z",
    });
    const bytes = replyBytesOf({ ok: true, data: { ...largest } });
    assert.ok(bytes <= MIN_REPLY_BYTES, String(bytes));
    assert.ok(!JSON.stringify(largest).includes("ppp"), "no link path in the Summary");
  });

  it("a real note with the largest title answers its Summary within 6,000 bytes", async () => {
    const { call, items, typeId, files, linkAt } = setup();
    files.files.set("a.ts", ["one"]);
    const id = items.create({ typeId, title: "\u0001".repeat(MAX_NOTE_TITLE), description: "d".repeat(MAX_NOTE_DESCRIPTION), priority: "critical", link: linkAt("a.ts", 1) }).id;
    const result = await call("get_note", { id });
    const data = ok(result);
    assert.ok(replyBytesOf(result) <= SAFE.replyBytes);
    assert.strictEqual("description" in data, false);
    assert.strictEqual(data.descriptionLength, MAX_NOTE_DESCRIPTION);
    assert.strictEqual(data.linkState, "ok");
    assert.strictEqual("link" in data, false);
  });

  it("returns the Full exactly when it fits the actual budget, else the Summary", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", description: "x".repeat(8000) }).id;
    const full = await call("get_note", { id }, ZOO);
    assert.strictEqual(ok(full).description, "x".repeat(8000));
    const size = replyBytesOf(full);
    assert.strictEqual(ok(await call("get_note", { id }, budget(size))).description, "x".repeat(8000));
    const summary = ok(await call("get_note", { id }, budget(size - 1)));
    assert.strictEqual("description" in summary, false);
    assert.strictEqual("tasks" in summary, false);
    assert.strictEqual("typeLabel" in summary, false);
    assert.strictEqual(summary.descriptionLength, 8000);
    assert.strictEqual("description" in ok(await call("get_note", { id }, SAFE)), false);
  });

  it("makes no page object", async () => {
    const { call, items, typeId, query } = setup();
    const id = items.create({ typeId, title: "N", description: "x".repeat(8000) }).id;
    await call("get_note", { id });
    await call("get_note_metadata", { id });
    assert.strictEqual(query.pages.size, 0);
  });
});

describe("get_note_description (file 05 N2, N3)", () => {
  for (const [name, text] of Object.entries(TEXTS)) {
    it(`reads ${name} text in order at 6,000 and 64,000, every reply within its budget, joined exactly`, async () => {
      const { call, items, typeId } = setup();
      const id = items.create({ typeId, title: name, description: text }).id;
      const small = await readAllPages(call, id, 1, SAFE);
      assert.strictEqual(small.text, text);
      const large = await readAllPages(call, id, 1, ZOO);
      assert.strictEqual(large.text, text);
      assert.ok(large.pages <= small.pages);
    });
  }

  it("reads an empty description as one empty page", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    assert.deepStrictEqual(ok(await call("get_note_description", { id, expectedRev: 1 })), { id, rev: 1, page: 1, pages: 1, nextPage: null, text: "" });
  });

  it("counts every number at 16 digits when it cuts, so a page never depends on the page count", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", description: "z".repeat(20_000) }).id;
    const first = ok(await call("get_note_description", { id, expectedRev: 1, page: 1 }));
    const n = PAGE_NUMBER_STAND_IN;
    assert.ok(fitsReply({ id, rev: n, page: n, pages: n, nextPage: n, text: first.text as string }, SAFE.replyBytes));
    assert.ok(!fitsReply({ id, rev: n, page: n, pages: n, nextPage: n, text: `${first.text as string}z` }, SAFE.replyBytes));
  });

  it("refuses a page above 1 before page 1 made the object, after a reload, and at another budget: PAGES_NOT_READY with the id", async () => {
    const { call, items, typeId, reload } = setup();
    const id = items.create({ typeId, title: "N", description: "w".repeat(20_000) }).id;
    const early = refused(await call("get_note_description", { id, expectedRev: 1, page: 2 }), "PAGES_NOT_READY");
    assert.deepStrictEqual(early.fields, { id });
    assert.strictEqual(early.fix, "Read the description again from page 1.");
    assert.ok(isToolResult(early), "a forwarded PAGES_NOT_READY passes the router");
    ok(await call("get_note_description", { id, expectedRev: 1, page: 1 }));
    ok(await call("get_note_description", { id, expectedRev: 1, page: 2 }));
    refused(await call("get_note_description", { id, expectedRev: 1, page: 2 }, ZOO), "PAGES_NOT_READY");
    refused(await reload()("get_note_description", { id, expectedRev: 1, page: 2 }), "PAGES_NOT_READY");
  });

  it("refuses a changed note with CONFLICT: id and current rev, no content, restart from page 1; the old object is dropped", async () => {
    const { call, items, typeId, query } = setup();
    const id = items.create({ typeId, title: "N", description: "v".repeat(20_000) }).id;
    ok(await call("get_note_description", { id, expectedRev: 1, page: 1 }));
    assert.strictEqual(query.pages.size, 1);
    items.update(id, { description: "secret new text" });
    const conflict = refused(await call("get_note_description", { id, expectedRev: 1, page: 2 }), "CONFLICT");
    assert.deepStrictEqual(conflict.fields, { id, rev: 2 });
    assert.strictEqual(conflict.message, "The note changed since your rev 1 (now 2).");
    assert.strictEqual(conflict.fix, "Discard what you read and start again from page 1 with rev 2.");
    assert.ok(!JSON.stringify(conflict).includes("secret"));
    assert.strictEqual(query.pages.size, 0);
  });

  it("drops every page object when a budget changes, while a list snapshot survives (N8)", async () => {
    const { call, items, typeId, query } = setup();
    const id = items.create({ typeId, title: "N", description: "v".repeat(20_000) }).id;
    for (let i = 0; i < 3; i++) {
      items.create({ typeId, title: `L${i}` });
    }
    ok(await call("get_note_description", { id, expectedRev: 1, page: 1 }));
    const list = ok(await call("list_notes", { limit: 1 }));
    assert.strictEqual(typeof list.token, "string");
    assert.strictEqual(query.pages.size, 1);
    assert.strictEqual(query.lists.size, 1);
    query.budgetChanged();
    assert.strictEqual(query.pages.size, 0);
    assert.strictEqual(query.lists.size, 1);
    refused(await call("get_note_description", { id, expectedRev: 1, page: 2 }), "PAGES_NOT_READY");
    const next = ok(await call("list_notes", { token: list.token, offset: 1, limit: 1 }));
    assert.strictEqual(next.offset, 1);
  });

  it("refuses a page above pages with the numbers of the rule", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", description: "short" }).id;
    // No object yet: page 3 is refused as not ready first; after page 1 it is a page that does not exist.
    refused(await call("get_note_description", { id, expectedRev: 1, page: 3 }), "PAGES_NOT_READY");
    ok(await call("get_note_description", { id, expectedRev: 1 }));
    const above = refused(await call("get_note_description", { id, expectedRev: 1, page: 3 }), "INVALID_INPUT");
    assert.strictEqual(above.message, "Page 3 does not exist: the description has 1 pages at rev 1.");
    assert.strictEqual(above.fix, "Ask a page from 1 to 1.");
  });

  it("checks in the order of N3: stopped storage, the id, the inputs, the rev, the object", async () => {
    const { call, items, typeId, storage } = setup();
    const id = items.create({ typeId, title: "N", description: "x" }).id;
    refused(await call("get_note_description", { id: "gone", expectedRev: "x", page: 0 }), "INVALID_INPUT");
    refused(await call("get_note_description", { id: UNKNOWN_ID, expectedRev: "x", page: 0 }), "NOT_FOUND");
    const input = refused(await call("get_note_description", { id, expectedRev: 9, page: 0 }), "INVALID_INPUT");
    assert.ok(/page/i.test(input.message), input.message);
    refused(await call("get_note_description", { id, expectedRev: 1.5 }), "INVALID_INPUT");
    refused(await call("get_note_description", { id }), "INVALID_INPUT");
    refused(await call("get_note_description", { id, expectedRev: 9, page: 2 }), "CONFLICT");
    storage.problem = BLOCKED;
    refused(await call("get_note_description", { id: "gone", expectedRev: "x" }), "STORAGE_BLOCKED");
  });
});

describe("get_note_tasks (file 05 N5)", () => {
  it("reads 40 tasks of 250 escaped units through every slice at 6,000, whole tasks only, in order", async () => {
    const { call, items, typeId } = setup();
    const tasks = Array.from({ length: MAX_TASKS }, (_, i) => ({ title: `${i}${"\u0001".repeat(MAX_TASK_TITLE - String(i).length)}`, completed: i % 2 === 0 }));
    const id = items.create({ typeId, title: "N", tasks }).id;
    const seen: unknown[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const result = await call("get_note_tasks", { id, expectedRev: 1, offset });
      assert.ok(replyBytesOf(result) <= SAFE.replyBytes);
      const data = ok(result);
      assert.strictEqual(data.total, MAX_TASKS);
      assert.strictEqual(data.offset, offset);
      assert.ok((data.returned as number) >= 1);
      seen.push(...(data.tasks as unknown[]));
      offset = data.nextOffset as number | null;
    }
    assert.deepStrictEqual(
      seen,
      tasks.map((t, index) => ({ index, title: t.title, completed: t.completed }))
    );
  });

  it("answers offset equal to the count with an empty last slice, also for an empty list, and refuses an offset above it", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", tasks: [{ title: "a", completed: false }] }).id;
    assert.deepStrictEqual(ok(await call("get_note_tasks", { id, expectedRev: 1, offset: 1 })), { id, rev: 1, tasks: [], total: 1, returned: 0, offset: 1, nextOffset: null });
    const empty = items.create({ typeId, title: "E" }).id;
    assert.deepStrictEqual(ok(await call("get_note_tasks", { id: empty, expectedRev: 1 })), { id: empty, rev: 1, tasks: [], total: 0, returned: 0, offset: 0, nextOffset: null });
    const above = refused(await call("get_note_tasks", { id, expectedRev: 1, offset: 2 }), "INVALID_INPUT");
    assert.ok(above.message.includes("2") && above.message.includes("1 tasks"), above.message);
  });

  it("refuses a changed note with CONFLICT that restarts at offset 0", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", tasks: [{ title: "a", completed: false }] }).id;
    items.update(id, { title: "M" });
    const conflict = refused(await call("get_note_tasks", { id, expectedRev: 1 }), "CONFLICT");
    assert.deepStrictEqual(conflict.fields, { id, rev: 2 });
    assert.strictEqual(conflict.fix, "Discard what you read and start again from offset 0 with rev 2.");
    refused(await call("get_note_tasks", { id, expectedRev: 2, offset: -1 }), "INVALID_INPUT");
  });
});

describe("get_note_metadata (file 05 N6)", () => {
  it("returns facts without any note text", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "Secret title", description: "Secret body", tasks: [{ title: "Secret task", completed: true }] }).id;
    const data = ok(await call("get_note_metadata", { id }));
    assert.ok(!JSON.stringify(data).includes("Secret"));
    assert.strictEqual(data.titleLength, 12);
    assert.strictEqual(data.descriptionLength, 11);
    assert.deepStrictEqual(data.taskCounts, { done: 1, total: 1 });
    assert.strictEqual(data.link, null);
  });

  it("refuses a link path that cannot fit with REPLY_TOO_LARGE, its budget and the id", async () => {
    const { call, items, typeId } = setup();
    const link = { filePath: `${"deep/".repeat(1500)}a.ts`, lineStart: 1, state: "ok" } as MindStreamLink;
    const id = items.create({ typeId, title: "N", link }).id;
    const failure = refused(await call("get_note_metadata", { id }), "REPLY_TOO_LARGE");
    assert.deepStrictEqual(failure.fields, { replyBytes: SAFE.replyBytes, id });
    assert.ok(!failure.message.includes("deep/"));
    ok(await call("get_note_metadata", { id }, ZOO));
  });
});

describe("get_note_link (file 05 N5, N7)", () => {
  it("bounds the excerpt to the budget, marks cut lines and counts the left-out ones", async () => {
    const { call, items, typeId, files, linkAt } = setup();
    files.files.set(
      "big.ts",
      Array.from({ length: 60 }, (_, i) => `${i}:${"\u0001".repeat(1990)}`)
    );
    const id = items.create({ typeId, title: "N", link: linkAt("big.ts", 30) }).id;
    const result = await call("get_note_link", { id, excerptLines: 20 });
    assert.ok(replyBytesOf(result) <= SAFE.replyBytes, String(replyBytesOf(result)));
    const excerpt = ok(result).excerpt as { lines: { line: number; text: string; cut?: true }[]; linesLeftOut?: number };
    const delivered = excerpt.lines.length;
    assert.ok(delivered >= 1);
    assert.strictEqual(excerpt.lines[0].line, 10);
    assert.strictEqual(excerpt.lines[delivered - 1].cut, true);
    assert.strictEqual(excerpt.linesLeftOut, 41 - delivered);
  });

  it("refuses a link path that cannot fit even with no lines: REPLY_TOO_LARGE with the id", async () => {
    const { call, items, typeId, files } = setup();
    const path = `${"deep/".repeat(1500)}a.ts`;
    files.files.set(path, ["one"]);
    const id = items.create({ typeId, title: "N", link: { filePath: path, lineStart: 1, state: "ok" } as MindStreamLink }).id;
    const failure = refused(await call("get_note_link", { id }), "REPLY_TOO_LARGE");
    assert.deepStrictEqual(failure.fields, { replyBytes: SAFE.replyBytes, id });
  });

  it("looks the note up again after the re-find: a note deleted meanwhile is NOT_FOUND", async () => {
    const { call, items, typeId, files, linkAt } = setup();
    files.files.set("a.ts", ["one"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 1) }).id;
    const read = files.readLines.bind(files);
    files.readLines = async (relPath: string) => {
      items.delete(id);
      return read(relPath);
    };
    refused(await call("get_note_link", { id }), "NOT_FOUND");
  });

  it("is the only read that re-finds a link: the other reads neither read the file nor move the link", async () => {
    const { call, items, typeId, files, linkAt, workPause } = setup();
    files.files.set("a.ts", ["x", "target", "y"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 2), tasks: [{ title: "t", completed: false }] }).id;
    files.files.set("a.ts", ["new", "x", "target", "y"]);
    files.reads.length = 0;
    workPause.save("Away", false);
    for (const [name, args] of [
      ["get_note", { id }],
      ["get_note_description", { id, expectedRev: 1 }],
      ["get_note_tasks", { id, expectedRev: 1 }],
      ["get_note_metadata", { id }],
      ["project_summary", {}],
      ["get_work_pause_note", {}],
    ] as const) {
      ok(await call(name, args));
    }
    assert.deepStrictEqual(files.reads, []);
    assert.strictEqual(items.get(id)!.link!.lineStart, 2);
    const linked = ok(await call("get_note_link", { id, excerptLines: 0 }));
    assert.strictEqual((linked.link as { lineStart: number }).lineStart, 3);
    assert.strictEqual(items.get(id)!.link!.lineStart, 3);
  });
});

describe("get_note_link: a missing file and an unreadable file (file 11 § 0.4, DEC-31)", () => {
  it("reports a file that does not exist as fileMissing, and the re-find stores missing", async () => {
    const { call, items, typeId, files, linkAt } = setup();
    files.files.set("a.ts", ["one", "two"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 1) }).id;
    files.files.delete("a.ts");
    const data = ok(await call("get_note_link", { id }));
    assert.strictEqual(data.excerptError, "fileMissing");
    assert.strictEqual(data.linkState, "missing");
    assert.strictEqual("excerpt" in data, false);
    assert.strictEqual(items.get(id)!.link!.state, "missing");
  });

  it("reports a file that exists but cannot be read as fileUnreadable; the stored state is still missing, as before the reform", async () => {
    const { call, items, typeId, files, linkAt } = setup();
    files.files.set("a.ts", ["one", "two"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 1) }).id;
    const rev = items.get(id)!.rev;
    files.unreadable.add("a.ts");
    const data = ok(await call("get_note_link", { id }));
    assert.strictEqual(data.excerptError, "fileUnreadable");
    assert.strictEqual(data.linkState, "missing");
    assert.strictEqual(items.get(id)!.link!.state, "missing");
    assert.strictEqual(items.get(id)!.rev, rev);
  });

  it("the rare case: the re-find reads the file, then the excerpt read fails, with its own cause", async () => {
    for (const [fault, expected] of [
      ["unreadable", "fileUnreadable"],
      ["missing", "fileMissing"],
    ] as const) {
      const { call, items, typeId, files, linkAt } = setup();
      files.files.set("a.ts", ["one", "two"]);
      const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 1) }).id;
      const read = files.readWithCause.bind(files);
      let calls = 0;
      files.readWithCause = async (relPath: string) => {
        calls += 1;
        const result = await read(relPath);
        // After the re-find's read, the file goes away or gets locked.
        if (fault === "unreadable") {
          files.unreadable.add(relPath);
        } else {
          files.files.delete(relPath);
        }
        return result;
      };
      const data = ok(await call("get_note_link", { id }));
      assert.strictEqual(calls, 2, "the re-find read, then the excerpt read");
      assert.strictEqual(data.excerptError, expected, fault);
      assert.strictEqual(data.linkState, "ok", "the re-find found the code");
      assert.strictEqual(items.get(id)!.link!.state, "ok");
    }
  });
});

describe("readFault and the other callers of LinkFiles (unchanged by DEC-31)", () => {
  it("takes the cause from the real error: FileNotFound is missing, anything else unreadable", () => {
    assert.strictEqual(readFault({ code: "FileNotFound" }), "missing");
    for (const err of [{ code: "NoPermissions" }, { code: "Unavailable" }, { code: "EBUSY" }, new Error("locked"), "text", undefined, null]) {
      assert.strictEqual(readFault(err), "unreadable", String(err));
    }
  });

  it("readLines still gives null for a missing and for an unreadable file", async () => {
    assert.strictEqual(linesOf({ fault: "missing" }), null);
    assert.strictEqual(linesOf({ fault: "unreadable" }), null);
    assert.deepStrictEqual(linesOf({ lines: ["a"] }), ["a"]);
    const files = new FakeFiles();
    files.files.set("a.ts", ["a"]);
    files.unreadable.add("a.ts");
    assert.strictEqual(await files.readLines("a.ts"), null);
    assert.strictEqual(await files.readLines("gone.ts"), null);
  });

  it("the link tracker marks an unreadable file missing exactly as a missing one", async () => {
    const states: string[] = [];
    for (const lose of ["delete", "lock"] as const) {
      const { items, typeId, files, linkAt } = setup();
      files.files.set("a.ts", ["one", "two"]);
      const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 2) }).id;
      if (lose === "delete") {
        files.files.delete("a.ts");
      } else {
        files.unreadable.add("a.ts");
      }
      const tracker = new LinkTracker(items, files);
      await tracker.resolveItem(id);
      states.push(JSON.stringify(items.get(id)!.link));
    }
    assert.strictEqual(states[0], states[1]);
    assert.ok(states[0].includes('"state":"missing"'));
  });

  it("add_note refuses a link to an unreadable file with the same LINK_INVALID as a missing one", async () => {
    const { call, files } = setup();
    files.files.set("locked.ts", ["one"]);
    files.unreadable.add("locked.ts");
    const locked = refused(await call("add_note", { title: "N", codeLocation: { filePath: "locked.ts", lineStart: 1 } }), "LINK_INVALID");
    const gone = refused(await call("add_note", { title: "N", codeLocation: { filePath: "gone.ts", lineStart: 1 } }), "LINK_INVALID");
    assert.strictEqual(locked.message.replace("locked.ts", "X"), gone.message.replace("gone.ts", "X"));
    assert.strictEqual(locked.fix, gone.fix);
  });
});

describe("get_work_pause_note in pages (file 11 A2)", () => {
  async function readWorkPause(call: ReturnType<typeof setup>["call"], replies: ReplyContext[]): Promise<string> {
    let text = "";
    let page: number | null = 1;
    let pages: number | undefined;
    let updatedAt: unknown;
    for (let i = 0; page !== null; i++) {
      const reply = replies[Math.min(i, replies.length - 1)];
      const result = await call("get_work_pause_note", { page }, reply);
      assert.ok(replyBytesOf(result) <= reply.replyBytes);
      // The rule: start again from page 1 when updatedAt or pages changes, or the page no longer exists.
      const gone: boolean = !result.ok && result.code === "INVALID_INPUT" && result.message.startsWith(`Page ${page} does not exist`);
      const data: Record<string, unknown> = gone ? {} : ok(result);
      if (gone || (pages !== undefined && data.pages !== pages) || (updatedAt !== undefined && data.updatedAt !== updatedAt)) {
        text = "";
        page = 1;
        pages = undefined;
        updatedAt = undefined;
        continue;
      }
      pages = data.pages as number;
      updatedAt = data.updatedAt;
      assert.strictEqual(data.page, page);
      text += data.text as string;
      page = data.nextPage as number | null;
    }
    return text;
  }

  for (const [name, raw] of Object.entries(TEXTS)) {
    it(`reads ${name} text through all pages at 6,000 and 64,000, and across a budget change`, async () => {
      const { call, workPause } = setup();
      workPause.save(raw.slice(0, MAX_WORK_PAUSE_TEXT), true);
      // The store trims the text; the pages carry what it stored.
      const text = workPause.get().text;
      assert.ok(text.length >= 4000, String(text.length));
      assert.strictEqual(await readWorkPause(call, [SAFE]), text);
      assert.strictEqual(await readWorkPause(call, [ZOO]), text);
      // A budget change that changes the page count: the caller notices it and starts again (the A2 gap, a change that keeps the count, is not covered).
      assert.strictEqual(await readWorkPause(call, [SAFE, ZOO]), text);
      assert.strictEqual(await readWorkPause(call, [ZOO, SAFE]), text);
      const first = ok(await call("get_work_pause_note", {}));
      assert.strictEqual(first.paused, true);
      assert.ok((first.pages as number) >= 1);
    });
  }

  it("refuses a page above pages", async () => {
    const { call } = setup();
    const failure = refused(await call("get_work_pause_note", { page: 2 }), "INVALID_INPUT");
    assert.strictEqual(failure.message, "Page 2 does not exist: the Work Pause note has 1 pages.");
    refused(await call("get_work_pause_note", { page: 0 }), "INVALID_INPUT");
  });
});

describe("project_summary limits (file 11 F3, F4)", () => {
  it("reports replyBytes, listPageMax, descriptionChars, uploadPartChars and uploadPartsMax, never workspaceID", async () => {
    const { call } = setup();
    const data = ok(await call("project_summary", {}));
    assert.deepStrictEqual(data.limits, {
      replyBytes: SAFE.replyBytes,
      listPageMax: listPageMax(SAFE.replyBytes),
      descriptionChars: MAX_NOTE_DESCRIPTION,
      uploadPartChars: UPLOAD_PART_CHARS,
      uploadPartsMax: MAX_UPLOAD_PARTS,
    });
    assert.deepStrictEqual([UPLOAD_PART_CHARS, MAX_UPLOAD_PARTS], [50_000, 20], "DEC-36 and file 08 X4");
    assert.strictEqual("workspaceID" in data, false);
  });

  it("fits 6,000 bytes with every F3 limit at its largest, a long storage problem and a long folder", async () => {
    const { call, storage, items, typeId } = setup();
    items.create({ typeId, title: "N", priority: "critical" });
    storage.problem = unreadableProblem(new Error("x".repeat(5000)));
    const data = ok(await call("project_summary", {}));
    const limits = { ...(data.limits as object), listPageMax: Number.MAX_SAFE_INTEGER, uploadPartChars: Number.MAX_SAFE_INTEGER, uploadPartsMax: Number.MAX_SAFE_INTEGER };
    const folder = `C:/${"f".repeat(257)}`;
    const bytes = replyBytesOf({ ok: true, data: { ...data, limits, workspace: folder } });
    assert.ok(bytes <= MIN_REPLY_BYTES, String(bytes));
    assert.ok(!String(data.storageProblem).includes("xxxx"));
  });
});

describe("the new reads during Work Pause and while stopped", () => {
  it("every note read works while work is paused", async () => {
    const { call, items, typeId, workPause, files, linkAt } = setup();
    files.files.set("a.ts", ["one"]);
    const id = items.create({ typeId, title: "N", description: "d", tasks: [{ title: "t", completed: false }], link: linkAt("a.ts", 1) }).id;
    workPause.save("Away", true);
    for (const [name, args] of [
      ["get_note", { id }],
      ["get_note_description", { id, expectedRev: 1 }],
      ["get_note_tasks", { id, expectedRev: 1 }],
      ["get_note_metadata", { id }],
      ["get_note_link", { id }],
      ["get_work_pause_note", {}],
    ] as const) {
      ok(await call(name, args));
    }
  });

  it("a stopped workspace refuses every new read first and reads no file", async () => {
    const { call, items, typeId, storage, files, linkAt } = setup();
    files.files.set("a.ts", ["one"]);
    const id = items.create({ typeId, title: "N", link: linkAt("a.ts", 1) }).id;
    storage.problem = BLOCKED;
    files.reads.length = 0;
    for (const name of ["get_note", "get_note_description", "get_note_tasks", "get_note_metadata", "get_note_link", "get_work_pause_note"]) {
      refused(await call(name, { id, expectedRev: 1 }), "STORAGE_BLOCKED");
    }
    assert.deepStrictEqual(files.reads, []);
  });

  it("emoji count two units in every length an agent reads", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "😀", description: "😀😀" }).id;
    assert.strictEqual(ok(await call("get_note", { id })).descriptionLength, 4);
    assert.strictEqual(ok(await call("get_note_metadata", { id })).titleLength, 2);
  });

  it("labels at their largest still give a Full metadata reply within 6,000 bytes", async () => {
    const { call, items, types, categories } = setup();
    const type = types.add('"'.repeat(MAX_LABEL));
    const category = categories.add("\\".repeat(MAX_LABEL));
    const id = items.create({ typeId: type.id, categoryId: category.id, title: "\u0001".repeat(MAX_NOTE_TITLE) }).id;
    const result = await call("get_note_metadata", { id });
    assert.ok(replyBytesOf(result) <= SAFE.replyBytes, String(replyBytesOf(result)));
  });
});
