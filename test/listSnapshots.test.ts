/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as v8 from "v8";
import { createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { ERROR_CODES } from "../src/domainError";
import { MAX_LABEL, MAX_NOTE_TITLE, MAX_TASKS } from "../src/noteInput";
import { MindStreamLink } from "../src/models";
import { NotesQuery } from "../src/mcp/notesQuery";
import { findTool } from "../src/mcp/tools";
import { ToolFailure, ToolResult } from "../src/mcp/mcpTypes";
import { MAX_REPLY_BYTES, MIN_REPLY_BYTES, PROFILE_REPLY_BYTES, ReplyContext, contextOf, replyBytesOf } from "../src/mcp/replyBudget";
import { LIST_IDLE_MS, LIST_MAX_AGE_MS, LIST_TOKEN_LENGTH, ListSnapshots, MAX_LIST_SNAPSHOTS, expiresInOf, listPageMax, rowsThatFit, systemClock } from "../src/mcp/listSnapshots";
import { SWEEP_PERIOD_MS, Sweep } from "../src/mcp/sweep";
import { BLOCKED, FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER, UNKNOWN_ID } from "./helpers";

const SAFE = contextOf("safe");
const ZOO = contextOf("zoo");

/** A clock the test moves by hand. */
function manualClock() {
  let now = 0;
  return { clock: () => now, advance: (ms: number) => void (now += ms) };
}

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const time = manualClock();
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true, clock: time.clock };
  const query = new NotesQuery(deps);
  const ctx = { notes: new NotesService(deps), query, view: new FakeView(), folder: TEST_FOLDER };
  const typeId = types.list()[0].id;
  const call = (name: string, args: unknown, reply: ReplyContext = SAFE): Promise<ToolResult> => findTool(name)!.handler(args, ctx, reply);
  const many = (count: number, title = (i: number) => `note ${i} ${"x".repeat(200)}`) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(items.create({ typeId, title: title(i) }).id);
    }
    return ids;
  };
  return { storage, items, types, categories, query, call, typeId, time, many };
}

type Page = {
  notes: { id: string; title: string; typeId?: string; categoryId?: string; status?: string }[];
  total: number;
  returned: number;
  offset: number;
  nextOffset: number | null;
  token: string | null;
  expiresIn?: number;
  fixed?: Record<string, string>;
  types: Record<string, string>;
  categories: Record<string, string>;
};

function ok<T = Page>(result: ToolResult): T {
  assert.strictEqual(result.ok, true, JSON.stringify(result).slice(0, 300));
  return (result as Extract<ToolResult, { ok: true }>).data as T;
}

function refused(result: ToolResult, code: string): ToolFailure {
  assert.strictEqual(result.ok, false, `expected ${code}, got ${JSON.stringify(result).slice(0, 200)}`);
  const failure = result as ToolFailure;
  assert.strictEqual(failure.code, code, failure.message);
  return failure;
}

/** Reads a whole list as an agent would: page 1 with the filter, then only the token and each nextOffset; every reply within the budget. */
async function walk(
  call: ReturnType<typeof setup>["call"],
  tool: string,
  filter: Record<string, unknown>,
  reply: ReplyContext = SAFE,
  between?: (page: number) => void
): Promise<{ pages: Record<string, unknown>[]; first: Record<string, unknown> }> {
  const pages: Record<string, unknown>[] = [];
  let result = await call(tool, filter, reply);
  for (;;) {
    assert.ok(replyBytesOf(result) <= reply.replyBytes, `page ${pages.length + 1} takes ${replyBytesOf(result)} bytes`);
    const data = ok<Record<string, unknown>>(result);
    pages.push(data);
    if (data.nextOffset === null) {
      return { pages, first: pages[0] };
    }
    between?.(pages.length);
    result = await call(tool, { token: pages[0].token, offset: data.nextOffset }, reply);
  }
}

describe("list snapshots: the store and its clock (file 06 X2)", () => {
  it("ends a snapshot at the idle timeout and at the maximum age, exactly at the edges", () => {
    const store = new ListSnapshots(
      () => 0,
      () => "aaaaaaaaaaaa"
    );
    const idle = store.create("list_notes", [], 0);
    assert.strictEqual(store.take("aaaaaaaaaaaa", "list_notes", LIST_IDLE_MS - 1), idle);
    assert.throws(
      () => store.take("aaaaaaaaaaaa", "list_notes", LIST_IDLE_MS),
      (err: { failure?: ToolFailure }) => err.failure?.code === "LIST_EXPIRED"
    );
    assert.strictEqual(store.size, 0, "an expired snapshot is deleted at once");

    let n = 0;
    const aged = new ListSnapshots(
      () => 0,
      () => `bbbbbbbbbbb${n++}`
    );
    const snapshot = aged.create("list_notes", [], 0);
    // Read every 299 seconds: idle never ends it, the maximum age does.
    for (let t = 299_000; t < LIST_MAX_AGE_MS; t += 299_000) {
      aged.touch(aged.take(snapshot.token, "list_notes", t), t);
    }
    assert.strictEqual(aged.take(snapshot.token, "list_notes", LIST_MAX_AGE_MS - 1), snapshot);
    assert.throws(() => aged.take(snapshot.token, "list_notes", LIST_MAX_AGE_MS));
  });

  it("computes expiresIn as whole seconds, the smaller of 300 and what is left of 1,800", () => {
    const store = new ListSnapshots(
      () => 0,
      () => "cccccccccccc"
    );
    const snapshot = store.create("list_notes", [], 0);
    assert.strictEqual(expiresInOf(snapshot, 0), 300);
    assert.strictEqual(expiresInOf(snapshot, 1_500_000), 300);
    assert.strictEqual(expiresInOf(snapshot, 1_500_001), 299);
    assert.strictEqual(expiresInOf(snapshot, LIST_MAX_AGE_MS - 999), 0);
  });

  it("keeps at most 50 snapshots: the 51st drops the least recently used", () => {
    let n = 0;
    const store = new ListSnapshots(
      () => 0,
      () => String(n++).padStart(LIST_TOKEN_LENGTH, "t")
    );
    const made = Array.from({ length: MAX_LIST_SNAPSHOTS }, () => store.create("list_notes", [], 0));
    store.touch(made[0], 1);
    store.create("list_notes", [], 2);
    assert.strictEqual(store.size, MAX_LIST_SNAPSHOTS);
    assert.strictEqual(store.take(made[0].token, "list_notes", 3), made[0], "the touched one stays");
    assert.throws(() => store.take(made[1].token, "list_notes", 3), "the least recently used is gone");
  });

  it("gives a token of one list tool no page of the other", () => {
    const store = new ListSnapshots(
      () => 0,
      () => "dddddddddddd"
    );
    store.create("list_notes", [], 0);
    assert.throws(
      () => store.take("dddddddddddd", "list_types_and_categories", 1),
      (err: { failure?: ToolFailure }) => err.failure?.fix === "Call list_types_and_categories again with no token or offset."
    );
    assert.strictEqual(store.size, 1);
  });

  it("frees expired snapshots in the sweep, and only those", () => {
    const time = manualClock();
    let n = 0;
    const store = new ListSnapshots(time.clock, () => `eeeeeeeeeee${n++}`);
    store.create("list_notes", [], 0);
    time.advance(LIST_IDLE_MS - 1);
    const fresh = store.create("list_notes", [], time.clock());
    store.sweep();
    assert.strictEqual(store.size, 2);
    time.advance(1);
    store.sweep();
    assert.strictEqual(store.size, 1);
    assert.strictEqual(store.take(fresh.token, "list_notes", time.clock()), fresh);
  });

  it("makes opaque tokens of the published form, never two alike", () => {
    const store = new ListSnapshots();
    const tokens = new Set(Array.from({ length: 50 }, () => store.create("list_notes", [], 0).token));
    assert.strictEqual(tokens.size, 50);
    for (const token of tokens) {
      assert.match(token, /^[A-Za-z0-9_-]{12}$/);
    }
  });

  it("counts on a clock that never goes back and follows the larger of the monotonic and the wall time", () => {
    const realNow = Date.now;
    let wall = realNow();
    Date.now = () => wall;
    try {
      const clock = systemClock();
      const a = clock();
      wall -= 60_000; // the wall clock is set back
      const b = clock();
      assert.ok(b >= a);
      wall += 3_600_000; // the computer slept an hour: the wall clock moved, the monotonic one may not have
      assert.ok(clock() >= 3_540_000);
    } finally {
      Date.now = realNow;
    }
  });
});

describe("the sweep (file 13 K13)", () => {
  it("runs every task on one timer, keeps going past a failing task, and stops on dispose", () => {
    const errors: unknown[] = [];
    const sweep = new Sweep((err) => errors.push(err));
    const ran: string[] = [];
    sweep.add(() => {
      throw new Error("boom");
    });
    const second = sweep.add(() => ran.push("second"));
    let tick: (() => void) | undefined;
    let cleared = 0;
    const timer = sweep.start({ set: (run, period) => ((tick = run), assert.strictEqual(period, SWEEP_PERIOD_MS), "h"), clear: () => void cleared++ });
    assert.throws(() => sweep.start(), /already running/);
    tick!();
    assert.deepStrictEqual(ran, ["second"]);
    assert.strictEqual(errors.length, 1);
    second.dispose();
    tick!();
    assert.deepStrictEqual(ran, ["second"]);
    timer.dispose();
    timer.dispose();
    assert.strictEqual(cleared, 1);
    assert.ok(SWEEP_PERIOD_MS <= 60_000);
  });
});

describe("list page maximum (file 06 L6, file 11 F3)", () => {
  it("grows with the budget and is never below what the smallest page holds", () => {
    let previous = 0;
    for (const bytes of [MIN_REPLY_BYTES, ...Object.values(PROFILE_REPLY_BYTES), MAX_REPLY_BYTES].sort((a, b) => a - b)) {
      const max = listPageMax(bytes);
      assert.ok(max >= previous, String(bytes));
      previous = max;
    }
    assert.ok(listPageMax(MIN_REPLY_BYTES) > 1);
  });

  it("is the count of one-character notes with fixed filters that fills one page exactly", async () => {
    const { call, items, typeId, categories } = setup();
    const cat = categories.add("C");
    const max = listPageMax(SAFE.replyBytes);
    for (let i = 0; i < max + 1; i++) {
      items.create({ typeId, title: "x", categoryId: cat.id });
    }
    const page = ok(await call("list_notes", { typeId, categoryId: cat.id, status: ["pending"] }));
    assert.ok(page.returned <= max);
    assert.ok(page.returned >= max - 2, `${page.returned} of ${max}`);
  });
});

describe("list_notes pages (file 06 L1 to L5)", () => {
  it("answers one page with token null and no expiresIn when the list fits", async () => {
    const { call, many } = setup();
    many(3);
    const page = ok(await call("list_notes", {}));
    assert.deepStrictEqual([page.total, page.returned, page.offset, page.nextOffset, page.token], [3, 3, 0, null, null]);
    assert.strictEqual("expiresIn" in page, false);
    assert.strictEqual("fixed" in page, false);
    assert.deepStrictEqual(Object.keys(page), ["notes", "total", "returned", "offset", "nextOffset", "token", "types", "categories"]);
  });

  it("keeps a snapshot only when more than one page is needed, and gives every note once over all pages", async () => {
    const { call, many, query } = setup();
    const ids = many(80);
    const { pages, first } = await walk(call, "list_notes", {});
    assert.ok(pages.length > 1);
    assert.strictEqual(typeof first.token, "string");
    assert.strictEqual(first.expiresIn, 300);
    const seen = pages.flatMap((p) => (p.notes as { id: string }[]).map((n) => n.id));
    assert.deepStrictEqual([...seen].sort(), [...ids].sort());
    for (const page of pages) {
      assert.strictEqual(page.returned, (page.notes as unknown[]).length);
      assert.strictEqual(page.token, first.token);
    }
    assert.strictEqual(query.lists.size, 1);
  });

  it("walks the picture of page 1 while notes are edited, deleted and added", async () => {
    const { call, many, items, typeId } = setup();
    const ids = many(60);
    const { pages } = await walk(call, "list_notes", {}, SAFE, (n) => {
      items.update(ids[n], { title: `edited ${n}` });
      items.delete(ids[60 - n]);
      items.create({ typeId, title: `added ${n}` });
    });
    const seen = pages.flatMap((p) => (p.notes as { id: string; title: string }[]).map((note) => note.id));
    assert.deepStrictEqual([...seen].sort(), [...ids].sort(), "each original id once, no added note");
    assert.ok(pages.every((p) => (p.notes as { title: string }[]).every((note) => !note.title.startsWith("edited") && !note.title.startsWith("added"))));
    assert.strictEqual(pages[0].total, 60);
    // A ghost: a deleted note is still in the picture, and get_note answers NOT_FOUND.
    refused(await call("get_note", { id: ids[59] }), "NOT_FOUND");
  });

  it("cuts different pages for two budgets, each from its own snapshot", async () => {
    const { call, many, query } = setup();
    const ids = many(400);
    const small = await walk(call, "list_notes", {}, SAFE);
    const large = await walk(call, "list_notes", {}, ZOO);
    assert.ok(small.pages.length > large.pages.length);
    assert.notStrictEqual(small.first.token, large.first.token);
    for (const run of [small, large]) {
      assert.deepStrictEqual(run.pages.flatMap((p) => (p.notes as { id: string }[]).map((n) => n.id)).sort(), [...ids].sort());
    }
    // A token read with another budget is cut for that budget: the budget is never part of the snapshot.
    const mixed = ok(await call("list_notes", { token: large.first.token, offset: 0 }, SAFE));
    assert.ok(mixed.returned < (large.first.returned as number));
    assert.strictEqual(query.lists.size, 2);
  });

  it("returns an empty last page at offset equal to total, and any page again until the snapshot ends", async () => {
    const { call, many } = setup();
    many(60);
    const { pages, first } = await walk(call, "list_notes", {});
    const empty = ok(await call("list_notes", { token: first.token, offset: first.total }));
    assert.deepStrictEqual([empty.returned, empty.nextOffset, empty.notes.length], [0, null, 0]);
    assert.deepStrictEqual(empty.types, {});
    const again = ok(await call("list_notes", { token: first.token, offset: 0 }));
    assert.deepStrictEqual(again.notes, pages[0].notes);
  });

  it("honours limit on page 1 and on later pages, within 1 to listPageMax", async () => {
    const { call, many } = setup();
    many(7);
    const first = ok(await call("list_notes", { limit: 3 }));
    assert.deepStrictEqual([first.returned, first.nextOffset, typeof first.token], [3, 3, "string"]);
    const second = ok(await call("list_notes", { token: first.token, offset: 3, limit: 1 }));
    assert.deepStrictEqual([second.returned, second.nextOffset], [1, 4]);
    for (const limit of [0, -1, 1.5, "3", listPageMax(SAFE.replyBytes) + 1]) {
      refused(await call("list_notes", { limit }), "INVALID_INPUT");
    }
    ok(await call("list_notes", { limit: listPageMax(ZOO.replyBytes) }, ZOO));
  });

  it("checks in the order of L1: stopped storage, the input, the filter ids, the token, then the offset", async () => {
    const { call, many, storage, time } = setup();
    many(60);
    const first = ok(await call("list_notes", {}));
    const token = first.token as string;
    refused(await call("list_notes", { token: "short" }), "INVALID_INPUT");
    refused(await call("list_notes", { token: 7 }), "INVALID_INPUT");
    const withFilter = refused(await call("list_notes", { token, status: ["pending"] }), "INVALID_INPUT");
    assert.ok(withFilter.message.includes("status"), withFilter.message);
    const noToken = refused(await call("list_notes", { offset: 2 }), "INVALID_INPUT");
    assert.strictEqual(noToken.fix, "Start without offset, then follow nextOffset with the token.");
    refused(await call("list_notes", { token: "AAAAAAAAAAAA", limit: 0 }), "INVALID_INPUT");
    refused(await call("list_notes", { typeId: UNKNOWN_ID }), "NOT_FOUND");
    refused(await call("list_notes", { categoryId: UNKNOWN_ID }), "NOT_FOUND");
    refused(await call("list_notes", { typeId: "nope" }), "INVALID_INPUT");
    const unknown = refused(await call("list_notes", { token: "AAAAAAAAAAAA" }), "LIST_EXPIRED");
    assert.deepStrictEqual(unknown, {
      ok: false,
      code: "LIST_EXPIRED",
      message: "This list is no longer available.",
      fix: "Call list_notes again with your original filter and no token or offset.",
    });
    const above = refused(await call("list_notes", { token, offset: 61 }), "INVALID_INPUT");
    assert.ok(above.message.includes("60"), above.message);
    // STORAGE_BLOCKED comes first, for continuations too; the snapshot is kept and serves again.
    storage.problem = BLOCKED;
    refused(await call("list_notes", { token, offset: first.nextOffset }), "STORAGE_BLOCKED");
    refused(await call("list_notes", { token: "bad" }), "STORAGE_BLOCKED");
    storage.problem = undefined;
    ok(await call("list_notes", { token, offset: first.nextOffset }));
    // A refused request never renews the snapshot.
    time.advance(LIST_IDLE_MS - 1);
    refused(await call("list_notes", { token, offset: 61 }), "INVALID_INPUT");
    time.advance(1);
    refused(await call("list_notes", { token, offset: 0 }), "LIST_EXPIRED");
  });

  it("renews the idle time only with a returned page, and ends at the maximum age however often it is read", async () => {
    const { call, many, time, query } = setup();
    many(60);
    const token = ok(await call("list_notes", {})).token;
    for (let t = 0; t < 6; t++) {
      time.advance(LIST_IDLE_MS - 1);
      const page = ok(await call("list_notes", { token, offset: 0 }));
      assert.ok((page.expiresIn as number) <= 300);
    }
    time.advance(LIST_MAX_AGE_MS - 6 * (LIST_IDLE_MS - 1));
    refused(await call("list_notes", { token, offset: 0 }), "LIST_EXPIRED");
    assert.strictEqual(query.lists.size, 0);
  });

  it("makes no snapshot for an unknown filter id and an empty list for a known one with no note", async () => {
    const { call, many, categories, query } = setup();
    many(60);
    const empty = categories.add("Empty");
    refused(await call("list_notes", { categoryId: UNKNOWN_ID }), "NOT_FOUND");
    const page = ok(await call("list_notes", { categoryId: empty.id }));
    assert.deepStrictEqual([page.total, page.returned, page.nextOffset, page.token, page.notes.length], [0, 0, null, null, 0]);
    assert.deepStrictEqual(page.fixed, { categoryId: empty.id });
    assert.strictEqual(query.lists.size, 0);
  });

  it("echoes typeId, categoryId and a single status in fixed and leaves them out of the entries; the maps cover the page", async () => {
    const { call, items, types, categories, typeId } = setup();
    const other = types.add("Other");
    const cat = categories.add("Cat");
    items.create({ typeId, title: "a", categoryId: cat.id });
    items.create({ typeId: other.id, title: "b", categoryId: cat.id, status: "in-progress" });
    const byCategory = ok(await call("list_notes", { categoryId: cat.id.toUpperCase(), status: ["pending", "in-progress"] }));
    assert.deepStrictEqual(byCategory.fixed, { categoryId: cat.id });
    assert.ok(byCategory.notes.every((n) => !("categoryId" in n) && "typeId" in n && "status" in n));
    assert.deepStrictEqual(byCategory.types, { [typeId]: types.label(typeId), [other.id]: "Other" });
    assert.deepStrictEqual(byCategory.categories, { [cat.id]: "Cat" });
    const single = ok(await call("list_notes", { typeId, status: ["pending", "pending"] }));
    assert.deepStrictEqual(single.fixed, { typeId, status: "pending" });
    assert.deepStrictEqual(Object.keys(single.notes[0]), ["id", "rev", "title", "categoryId", "descriptionLength"]);
  });

  it("keeps the labels of page 1 after a rename, and the entries of a note in its final form", async () => {
    const { call, items, types, typeId, many } = setup();
    many(60);
    const link: MindStreamLink = { filePath: "a.ts", lineStart: 1, anchor: { text: ["x"], before: "", after: "" }, state: "changed" };
    const special = items.create({
      typeId,
      title: "special",
      priority: "critical",
      description: "😀b",
      tasks: [
        { title: "t", completed: true },
        { title: "u", completed: false },
      ],
      link,
    });
    items.setArchived(special.id, true);
    const first = ok(await call("list_notes", { archived: "include" }));
    const label = types.label(typeId);
    types.rename(typeId, "Renamed");
    const entry = first.notes.find((n) => n.id === special.id)!;
    assert.deepStrictEqual(entry, {
      id: special.id,
      rev: items.get(special.id)!.rev,
      title: "special",
      status: "pending",
      priority: "critical",
      typeId,
      categoryId: items.get(special.id)!.categoryId,
      archived: true,
      descriptionLength: 3,
      taskCounts: { done: 1, total: 2 },
      linkState: "changed",
    });
    const next = ok(await call("list_notes", { token: first.token, offset: first.nextOffset }));
    assert.strictEqual(next.types[typeId], label);
  });

  it("fits the largest entry, with both label rows, the token, the time field and fixed, in 6,000 bytes", () => {
    const { query, items, types, categories } = setup();
    const worst = "\u0001".repeat(MAX_LABEL);
    const type = types.add(worst);
    const cat = categories.add("\u0002".repeat(MAX_LABEL));
    const link: MindStreamLink = { filePath: "a.ts", lineStart: 1, anchor: { text: ["x"], before: "", after: "" }, state: "missing" };
    const tasks = Array.from({ length: MAX_TASKS }, (_, i) => ({ title: `t${i}`, completed: true }));
    for (let i = 0; i < 2; i++) {
      const note = items.create({
        typeId: type.id,
        categoryId: cat.id,
        title: "\u0001".repeat(MAX_NOTE_TITLE),
        priority: "critical",
        description: "d".repeat(50_000),
        tasks,
        link,
      });
      items.setArchived(note.id, true);
      items.get(note.id)!.rev = Number.MAX_SAFE_INTEGER;
    }
    const page = query.listNotes({ archived: "only", status: ["pending", "in-progress"] }, MIN_REPLY_BYTES);
    assert.ok(page.token !== null, "two such entries do not fit one page");
    assert.strictEqual(page.returned, 1);
    const bytes = replyBytesOf({ ok: true, data: { ...page, total: Number.MAX_SAFE_INTEGER, nextOffset: Number.MAX_SAFE_INTEGER, offset: Number.MAX_SAFE_INTEGER } });
    assert.ok(bytes <= MIN_REPLY_BYTES, String(bytes));
  });

  it("pages Arabic, emoji and escaped titles within each budget", async () => {
    const { call, many } = setup();
    const titles = ["عنوان عربي طويل ".repeat(18), "😀🎉".repeat(75), '"\\\u0001'.repeat(100)];
    const ids = many(90, (i) => titles[i % 3].slice(0, MAX_NOTE_TITLE).trim());
    for (const reply of [SAFE, contextOf("copilot")]) {
      const { pages } = await walk(call, "list_notes", {}, reply);
      assert.deepStrictEqual(pages.flatMap((p) => (p.notes as { id: string }[]).map((n) => n.id)).sort(), [...ids].sort());
    }
  });

  it("refuses an entry that cannot fit alone with the REPLY_TOO_LARGE guard and keeps no snapshot", () => {
    const { query, many } = setup();
    many(2);
    assert.throws(
      () => rowsThatFit(1, 10, () => ({ notes: ["x"] })),
      (err: { failure?: ToolFailure }) => err.failure?.code === "REPLY_TOO_LARGE"
    );
    assert.throws(
      () => query.listNotes({ limit: 1 }, 50),
      (err: { failure?: ToolFailure }) => err.failure?.code === "REPLY_TOO_LARGE"
    );
    assert.strictEqual(query.lists.size, 0);
  });
});

describe("list_types_and_categories pages (file 06 X3)", () => {
  it("answers the default types and category in one page with token null", async () => {
    const { call } = setup();
    const page = ok<Record<string, unknown>>(await call("list_types_and_categories", {}));
    assert.deepStrictEqual([page.offset, page.nextOffset, page.token], [0, null, null]);
    assert.deepStrictEqual(Object.keys(page), ["types", "categories", "total", "returned", "offset", "nextOffset", "token"]);
    assert.strictEqual(page.total, (page.types as unknown[]).length + (page.categories as unknown[]).length);
  });

  it("pages types then categories through one sequence and the same expiry rules", async () => {
    const { call, types, categories, time, many } = setup();
    many(2);
    for (let i = 0; i < 60; i++) {
      types.add(`type ${i} ${"y".repeat(60)}`.slice(0, MAX_LABEL));
      categories.add(`category ${i} ${"z".repeat(60)}`.slice(0, MAX_LABEL));
    }
    const { pages, first } = await walk(call, "list_types_and_categories", {});
    assert.ok(pages.length > 1);
    const typeIds = pages.flatMap((p) => (p.types as { id: string }[]).map((t) => t.id));
    const categoryIds = pages.flatMap((p) => (p.categories as { id: string }[]).map((c) => c.id));
    assert.deepStrictEqual(
      typeIds,
      types.list().map((t) => t.id)
    );
    assert.deepStrictEqual(
      categoryIds,
      categories.list().map((c) => c.id)
    );
    const firstCategoryPage = pages.findIndex((p) => (p.categories as unknown[]).length > 0);
    assert.ok(
      pages.slice(firstCategoryPage + 1).every((p) => (p.types as unknown[]).length === 0),
      "no type after a category"
    );
    refused(await call("list_types_and_categories", { offset: 1 }), "INVALID_INPUT");
    refused(await call("list_types_and_categories", { token: first.token, limit: 2 }), "INVALID_INPUT");
    const notesToken = ok(await call("list_notes", { limit: 1 })).token;
    refused(await call("list_types_and_categories", { token: notesToken }), "LIST_EXPIRED");
    time.advance(LIST_IDLE_MS);
    const expired = refused(await call("list_types_and_categories", { token: first.token, offset: 0 }), "LIST_EXPIRED");
    assert.strictEqual(expired.fix, "Call list_types_and_categories again with no token or offset.");
  });
});

describe("LIST_EXPIRED (file 06 X4)", () => {
  it("is a known refusal code", () => {
    assert.ok((ERROR_CODES as readonly string[]).includes("LIST_EXPIRED"));
  });
});

describe("list entries stay fast objects (FACT-56)", () => {
  // V8's own test of an object's layout: false for an object in dictionary mode (for example after a
  // `delete`), which takes about 3 times the heap. The flag lets the next function compile `%`.
  const BROKEN = [
    "The V8 layout check itself no longer works in this Node or Electron (%HasFastProperties).",
    "Adapt this test to the new V8; do not change the code under test because of this failure.",
  ].join(" ");

  /** The layout check, after proving that it still tells a fast object from a dictionary; otherwise an error that says the check is broken. */
  function layoutCheck(): (o: object) => boolean {
    let check: (o: object) => unknown;
    try {
      v8.setFlagsFromString("--allow-natives-syntax");
      check = new Function("o", "return %HasFastProperties(o)") as (o: object) => unknown;
    } catch (err) {
      throw new Error(`${BROKEN} (${String(err)})`, { cause: err });
    }
    const slow: Record<string, number> = { a: 1, b: 2, c: 3 };
    delete slow.a;
    let fast: unknown;
    let dictionary: unknown;
    try {
      fast = check({ a: 1, b: 2, c: 3 });
      dictionary = check(slow);
    } catch (err) {
      throw new Error(`${BROKEN} (${String(err)})`, { cause: err });
    }
    if (fast !== true || dictionary !== false) {
      throw new Error(`${BROKEN} (a fast object gave ${String(fast)}, a dictionary gave ${String(dictionary)})`);
    }
    return check as (o: object) => boolean;
  }

  it("detects a dictionary-mode object, so the check below can fail", () => {
    layoutCheck();
  });

  it("keeps every entry of a snapshot out of dictionary mode, with and without fixed", () => {
    const hasFastProperties = layoutCheck();
    const { query, items, typeId } = setup();
    const link: MindStreamLink = { filePath: "a.ts", lineStart: 1, anchor: { text: ["x"], before: "", after: "" }, state: "ok" };
    items.create({ typeId, title: "plain" });
    items.create({ typeId, title: "rich", priority: "high", tasks: [{ title: "t", completed: false }], link });
    for (const filter of [
      {},
      { status: ["pending"] },
      { typeId },
      { categoryId: items.list()[0].categoryId },
      { typeId, categoryId: items.list()[0].categoryId, status: ["pending"] },
    ]) {
      const page = query.listNotes(filter, MIN_REPLY_BYTES);
      assert.strictEqual(page.notes.length, 2, JSON.stringify(filter));
      for (const entry of page.notes) {
        assert.ok(hasFastProperties(entry), `${JSON.stringify(filter)}: ${JSON.stringify(entry)}`);
      }
    }
  });
});
