/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/* eslint-disable @typescript-eslint/no-explicit-any -- the fixtures are raw JSON on purpose: the tests write values of the wrong type into them. */

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { describeDataFault, findDataFault, isWorkspaceIdFormat } from "../src/dataValidator";
import { StorageError, StorageService, createEmptyData, normalizeData, parseDataText } from "../src/storage";
import { GENERAL_CATEGORY_ID, MindStreamData } from "../src/models";
import { withCheckCharacter } from "../src/ids";
import { checkedId, DomainError } from "../src/domainError";
import { MAX_TASKS, MAX_NOTE_TITLE, MAX_LABEL, MAX_ICON, cleanTasks } from "../src/noteInput";
import { MAX_TASK_TITLE } from "../src/tasks";
import { MAX_WORK_PAUSE_TEXT } from "../src/workPause";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { NotesQuery } from "../src/mcp/notesQuery";
import { MCP_TOOLS, findTool } from "../src/mcp/tools";
import { ToolResult } from "../src/mcp/mcpTypes";
import { contextOf } from "../src/mcp/replyBudget";
import { planForeignMerge, planMerge } from "../src/importMerge";
import { validateImportData } from "../src/export";
import { BLOCKED, FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER } from "./helpers";

const NOTE_ID = withCheckCharacter("k7m2qx0");
const TYPE_ID = withCheckCharacter("abcdefg");
const CATEGORY_ID = withCheckCharacter("hjkmnpq");

/** A small file that passes every rule, with every optional field present. */
function validFile(): Record<string, any> {
  return {
    version: 1,
    workspaceID: "ab12cd34",
    types: [{ id: TYPE_ID, label: "Bug", icon: "bug", color: "#f00", order: 1, createdAt: "2026-01-01T00:00:00.000Z" }],
    categories: [
      { id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "2026-01-01T00:00:00.000Z" },
      { id: CATEGORY_ID, label: "Before Release", defaultTypeId: TYPE_ID, order: 10, createdAt: "2026-01-01T00:00:00.000Z" },
    ],
    items: [
      {
        id: NOTE_ID,
        typeId: TYPE_ID,
        categoryId: CATEGORY_ID,
        title: "A note",
        description: "Line one\n\n  indented",
        status: "pending",
        priority: "high",
        archived: false,
        link: { filePath: "src/a.ts", lineStart: 2, lineEnd: 4, state: "changed", anchor: { text: ["a", "b"], before: "", after: "c", endText: ["d"] } },
        tasks: [
          { title: "Step one", completed: true },
          { title: "Step two", completed: false },
        ],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        rev: 3,
        images: ["001.png"],
      },
    ],
    workPauseNote: { text: "Back on Monday", updatedAt: "2026-01-02T00:00:00.000Z", paused: true },
  };
}

function faultOf(file: Record<string, unknown>): string | undefined {
  const fault = findDataFault(file);
  return fault ? describeDataFault(fault) : undefined;
}

function note(file: Record<string, any>): Record<string, any> {
  return file.items[0];
}

describe("findDataFault: the storage gate (file 04 I9, I6)", () => {
  it("passes a valid file, and normalizeData then changes no value that was supplied", () => {
    const file = validFile();
    assert.strictEqual(faultOf(file), undefined);
    // The Stop of Stage 4: normalizeData must never repair a value the gate accepted.
    const normalized = normalizeData(structuredClone(file));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(normalized)), file);
  });

  it("fills only absent fields with their documented defaults", () => {
    const file = validFile();
    delete note(file).rev;
    delete note(file).archived;
    delete file.workspaceID;
    delete note(file).tasks[1].completed;
    assert.strictEqual(faultOf(file), undefined);
    const normalized = normalizeData(structuredClone(file));
    assert.strictEqual(normalized.items[0].tasks?.[1].completed, false);
    assert.strictEqual(normalized.items[0].rev, 1);
    assert.strictEqual(normalized.items[0].archived, false);
    assert.ok(isWorkspaceIdFormat(normalized.workspaceID));
  });

  const limits: { what: string; set: (file: Record<string, any>, length: number) => void; limit: number }[] = [
    { what: "a note title", set: (f, n) => (note(f).title = "t".repeat(n)), limit: MAX_NOTE_TITLE },
    { what: "a type label", set: (f, n) => (f.types[0].label = "l".repeat(n)), limit: MAX_LABEL },
    { what: "a category label", set: (f, n) => (f.categories[1].label = "l".repeat(n)), limit: MAX_LABEL },
    { what: "a type icon", set: (f, n) => (f.types[0].icon = "i".repeat(n)), limit: MAX_ICON },
    { what: "the Work Pause text", set: (f, n) => (f.workPauseNote.text = "w".repeat(n)), limit: MAX_WORK_PAUSE_TEXT },
    { what: "a task title", set: (f, n) => (note(f).tasks[1].title = "s".repeat(n)), limit: MAX_TASK_TITLE },
    { what: "an anchor line", set: (f, n) => (note(f).link.anchor.text[0] = "a".repeat(n)), limit: 200 },
  ];
  for (const { what, set, limit } of limits) {
    it(`accepts ${what} at its limit (${limit}) and refuses one more, naming the length and the limit`, () => {
      const atLimit = validFile();
      set(atLimit, limit);
      assert.strictEqual(faultOf(atLimit), undefined);
      const over = validFile();
      set(over, limit + 1);
      assert.ok(faultOf(over)?.endsWith(`it is ${limit + 1} characters long; the limit is ${limit}`), faultOf(over));
    });
  }

  it("accepts 40 tasks and refuses 41 (W8), and the input check refuses 41 too", () => {
    assert.strictEqual(MAX_TASKS, 40);
    assert.strictEqual(MAX_TASK_TITLE, 250);
    const file = validFile();
    note(file).tasks = Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i}`, completed: false }));
    assert.strictEqual(faultOf(file), undefined);
    note(file).tasks.push({ title: "One more", completed: false });
    assert.strictEqual(faultOf(file), `note 1 in "items" (ID "${NOTE_ID}"), field "tasks": it holds 41 tasks; the limit is 40`);
    assert.throws(() => cleanTasks(note(file).tasks), /at most 40 tasks/);
    assert.throws(() => cleanTasks([{ title: "x".repeat(251), completed: false }]), /longer than 250/);
  });

  const malformed: [string, (file: Record<string, any>) => void, string][] = [
    ["a task title on two lines", (f) => (note(f).tasks[0].title = "a\nb"), 'task 1, field "title": it must be one line'],
    ["an empty task title", (f) => (note(f).tasks[0].title = "  "), 'task 1, field "title": it must not be empty'],
    ["a task title with outer spaces", (f) => (note(f).tasks[0].title = " a"), "it must be one line, with no spaces at its start or end"],
    ["a task that is not an object", (f) => (note(f).tasks[0] = "a"), "task 1: it must be an object"],
    ["a completed flag that is not a boolean", (f) => (note(f).tasks[0].completed = "yes"), 'field "completed": it must be true or false'],
    ["tasks that are not a list", (f) => (note(f).tasks = {}), 'field "tasks": it must be a list'],
    ["a title on two lines", (f) => (note(f).title = "a\nb"), 'field "title": it must be one line'],
    ["a missing title", (f) => delete note(f).title, 'field "title": it must be text'],
    ["an unknown status", (f) => (note(f).status = "doing"), 'field "status": it must be one of: pending, in-progress, completed, canceled'],
    ["an unknown priority", (f) => (note(f).priority = "urgent"), 'field "priority": it must be one of'],
    ["an archived flag that is not a boolean", (f) => (note(f).archived = "no"), 'field "archived": it must be true or false'],
    ["a description that is not text", (f) => (note(f).description = 5), 'field "description": it must be text'],
    ["a rev of 0", (f) => (note(f).rev = 0), 'field "rev": it must be a whole number of 1 or more'],
    ["a rev of 1.5", (f) => (note(f).rev = 1.5), 'field "rev"'],
    ["a rev as text", (f) => (note(f).rev = "2"), 'field "rev"'],
    ["a rev above the largest safe integer", (f) => (note(f).rev = Number.MAX_SAFE_INTEGER + 1), 'field "rev"'],
    ["a link path outside the project", (f) => (note(f).link.filePath = "../x.ts"), 'field "link.filePath": it must be a path inside the project'],
    ["a link with lineEnd not above lineStart", (f) => (note(f).link.lineEnd = 2), 'field "link.lineEnd"'],
    ["an unknown link state", (f) => (note(f).link.state = "lost"), 'field "link.state"'],
    ["an anchor of six lines", (f) => (note(f).link.anchor.text = ["1", "2", "3", "4", "5", "6"]), 'field "link.anchor.text": it must be a list of 1 to 5 lines'],
    ["an anchor line with outer spaces", (f) => (note(f).link.anchor.before = " x"), 'field "link.anchor.before": it must have no spaces'],
    ["an anchor before that is a list", (f) => (note(f).link.anchor.after = []), 'field "link.anchor.after": it must be text'],
    ["a label with a double space", (f) => (f.types[0].label = "A  B"), 'field "label": it must be one line, with single spaces'],
    ["an empty label", (f) => (f.categories[1].label = ""), 'field "label": it must not be empty'],
    ["an icon with a space", (f) => (f.types[0].icon = "my icon"), 'field "icon": it must be an icon name'],
    ["a paused Work Pause note without text", (f) => (f.workPauseNote.text = " "), 'field "paused": it cannot be true while the text is empty'],
    ["a Work Pause date that is not a date", (f) => (f.workPauseNote.updatedAt = "soon"), 'field "updatedAt": it must be empty or a date'],
    ["items that are not a list", (f) => (f.items = {}), 'the top-level field "items": it must be a list'],
    ["a version that is not a number", (f) => (f.version = "1"), 'the top-level field "version"'],
  ];
  for (const [what, breakIt, expected] of malformed) {
    it(`refuses ${what}`, () => {
      const file = validFile();
      breakIt(file);
      const fault = faultOf(file);
      assert.ok(fault?.includes(expected), `${fault} should include ${expected}`);
    });
  }

  it("checks every stored id and reference with the I2 check, as written, and keeps ids distinct per kind", () => {
    const cases: [(f: Record<string, any>) => void, string][] = [
      [(f) => (note(f).id = "general1"), 'note 1 in "items", field "id": it is not a valid ID: IDs use only 0-9 and a-z without i, l, o and u'],
      [(f) => (note(f).typeId = "abc"), 'field "typeId": it is not a valid ID: IDs are 8 characters, and this has 3'],
      [
        (f) => (note(f).categoryId = `${CATEGORY_ID.slice(0, 7)}${CATEGORY_ID[7] === "0" ? "1" : "0"}`),
        'field "categoryId": it is not a valid ID: its last character does not match the first seven',
      ],
      [(f) => (note(f).id = NOTE_ID.toUpperCase()), 'field "id": it is not a valid ID: IDs use only'],
      [(f) => (f.categories[1].defaultTypeId = "type-bug"), 'field "defaultTypeId": it is not a valid ID'],
      [(f) => (f.categories[0].id = "general"), 'category 1 in "categories", field "id"'],
      [(f) => f.items.push({ ...structuredClone(note(f)) }), `note 2 in "items" (ID "${NOTE_ID}"), field "id": note 1 has the same ID`],
      [(f) => (f.workspaceID = "ab12cd3"), 'the top-level field "workspaceID": it must be 8 characters'],
      [(f) => (f.workspaceID = "AB12CD34"), 'the top-level field "workspaceID"'],
      [(f) => (f.workspaceID = 12345678), 'the top-level field "workspaceID"'],
    ];
    for (const [breakIt, expected] of cases) {
      const file = validFile();
      breakIt(file);
      assert.ok(faultOf(file)?.includes(expected), `${faultOf(file)} should include ${expected}`);
    }
    // A type and a note may share an id: uniqueness is per kind. Dangling references are allowed.
    const shared = validFile();
    note(shared).id = TYPE_ID;
    note(shared).categoryId = withCheckCharacter("zzzzzzz");
    assert.strictEqual(faultOf(shared), undefined);
    // A workspaceID has no check character.
    const ws = validFile();
    ws.workspaceID = "zzzzzzzz";
    assert.strictEqual(faultOf(ws), undefined);
  });

  it("reports only the first problem, and never its value", () => {
    const file = validFile();
    note(file).title = `Secret ${"x".repeat(400)}`;
    note(file).status = "secret-status";
    file.types[0].label = "Secret ".repeat(20).trim();
    const fault = faultOf(file)!;
    assert.ok(fault.startsWith('type 1 in "types"'), "types are checked before the notes");
    assert.ok(!/secret/i.test(fault), fault);
  });

  it("keeps unknown keys at every level", () => {
    const file = validFile();
    file.futureTop = { a: 1 };
    note(file).futureNote = [1, 2];
    note(file).tasks[0].futureTask = true;
    note(file).link.futureLink = "x";
    assert.strictEqual(faultOf(file), undefined);
    const normalized = normalizeData(structuredClone(file)) as unknown as Record<string, any>;
    assert.deepStrictEqual(normalized.futureTop, { a: 1 });
    assert.deepStrictEqual(normalized.items[0].futureNote, [1, 2]);
    assert.strictEqual(normalized.items[0].tasks[0].futureTask, true);
    assert.strictEqual(normalized.items[0].link.futureLink, "x");
  });
});

describe("parseDataText with the gate", () => {
  it("refuses broken JSON with the line and column, never the parser's quote of the text", () => {
    const result = parseDataText('{\n  "items": [\n    { "title": "my secret" x }\n  ]\n}');
    assert.ok("problem" in result);
    assert.strictEqual(result.problem.kind, "invalid");
    assert.ok(/line 3, column \d+/.test(result.problem.message), result.problem.message);
    assert.ok(!result.problem.message.includes("secret"), result.problem.message);
    const token = parseDataText('{"a": secret}');
    assert.ok("problem" in token && !token.problem.message.includes("secret"), "an 'Unexpected token' message quotes the text: it is not shown");
  });

  it("refuses a file that is not an object", () => {
    for (const text of ["[]", "5", '"text"', "null"]) {
      const result = parseDataText(text);
      assert.ok("problem" in result && result.problem.kind === "invalid", text);
    }
  });

  it("refuses an invalid value before normalizeData could repair it, with the place and the rule", () => {
    const file = validFile();
    note(file).rev = -1;
    const result = parseDataText(JSON.stringify(file));
    assert.ok("problem" in result);
    assert.strictEqual(
      result.problem.message,
      `MindStream's data file (.vscode/mindstream.data.json) is not valid: note 1 in "items" (ID "${NOTE_ID}"), field "rev": it must be a whole number of 1 or more.`
    );
  });

  it("round-trips its own output: a new project, saved and loaded again, passes and keeps its values", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-gate-"));
    try {
      const storage = StorageService.forDir(dir);
      const items = new ItemsStore(storage);
      const typeId = storage.getData().types[0].id;
      items.create({ typeId, title: "First", categoryId: GENERAL_CATEGORY_ID, tasks: [{ title: "One", completed: false }] } as never);
      const text = fs.readFileSync(path.join(dir, ".vscode", "mindstream.data.json"), "utf8");
      const loaded = parseDataText(text);
      assert.ok("data" in loaded, JSON.stringify(loaded));
      assert.strictEqual(loaded.data.workspaceID, storage.getData().workspaceID);
      assert.strictEqual(loaded.data.items[0].rev, 1);
      assert.strictEqual(findDataFault(JSON.parse(text)), undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the save candidate is checked before it is written", () => {
  function withDir(run: (dir: string, file: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-gate-"));
    try {
      run(dir, path.join(dir, ".vscode", "mindstream.data.json"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("refuses a candidate that breaks a rule: the file and the live memory stay as last saved, and the workspace is not stopped", () => {
    withDir((dir, file) => {
      const storage = StorageService.forDir(dir);
      const items = new ItemsStore(storage);
      const typeId = storage.getData().types[0].id;
      const id = items.create({ typeId, title: "Kept", categoryId: GENERAL_CATEGORY_ID } as never).id;
      const onDisk = fs.readFileSync(file, "utf8");
      // Callers change getData() in place before saveData; a refusal must undo that too.
      const live = storage.getData();
      live.items[0].title = "two\nlines";
      let err: unknown;
      try {
        storage.saveData(live);
      } catch (e) {
        err = e;
      }
      assert.ok(err instanceof StorageError && err.code === "WRITE_FAILED", String(err));
      assert.ok((err as StorageError).message.includes(`note 1 in "items" (ID "${id}"), field "title": it must be one line`));
      assert.ok(!(err as StorageError).message.includes("two"), "the refusal never shows the value");
      assert.ok(!(err as StorageError).agentRefusal!.message.includes("title"), "the agent gets no detail");
      assert.strictEqual(fs.readFileSync(file, "utf8"), onDisk);
      assert.strictEqual(storage.getData().items[0].title, "Kept");
      assert.strictEqual(storage.getProblem(), undefined, "a refused candidate never stops a healthy workspace");
      items.update(id, { title: "Still saves" });
      assert.ok(fs.readFileSync(file, "utf8").includes("Still saves"));
    });
  });

  it("a second workspace is not affected by a stopped one", () => {
    withDir((badDir, badFile) => {
      withDir((goodDir) => {
        fs.mkdirSync(path.dirname(badFile), { recursive: true });
        fs.writeFileSync(badFile, JSON.stringify({ version: 1, types: [], categories: [], items: [{ id: "n1" }] }), "utf8");
        const bad = StorageService.forDir(badDir);
        const good = StorageService.forDir(goodDir);
        assert.strictEqual(bad.getProblem()?.kind, "invalid");
        assert.strictEqual(good.getProblem(), undefined);
        good.saveData(good.getData());
        assert.strictEqual(good.getProblem(), undefined);
      });
    });
  });
});

describe("the import file passes the same gate", () => {
  it("refuses a file with an invalid id, an over-limit value or a bad workspaceID, and accepts a valid one", () => {
    assert.deepStrictEqual(validateImportData(validFile()), { ok: true });
    const badId = validFile();
    note(badId).id = "imported-1";
    const tooMany = validFile();
    note(tooMany).tasks = Array.from({ length: 41 }, () => ({ title: "t", completed: false }));
    const badWorkspace = validFile();
    badWorkspace.workspaceID = "short";
    for (const file of [badId, tooMany, badWorkspace]) {
      const check = validateImportData(file);
      assert.ok(!check.ok, JSON.stringify(file).slice(0, 80));
    }
  });
});

describe("the reserved images key (file 12 M3)", () => {
  function imported(): MindStreamData {
    return normalizeData(validFile());
  }

  it("survives an edit, a same-project Merge, a foreign Merge and Replace, and never reaches an MCP reply", () => {
    const data = imported();
    const storage = new InMemoryStorage(structuredClone(data));
    const items = new ItemsStore(storage);
    items.update(NOTE_ID, { title: "Edited" });
    assert.deepStrictEqual((storage.getData().items[0] as unknown as Record<string, unknown>).images, ["001.png"]);
    assert.ok(JSON.stringify(storage.getData()).includes("001.png"), "Export JSON writes getData() as it is");

    const target = createEmptyData();
    const foreign = planForeignMerge(target, data).data.items[0] as unknown as Record<string, unknown>;
    assert.deepStrictEqual(foreign.images, ["001.png"]);
    const same = planMerge({ ...target, workspaceID: data.workspaceID }, data).data.items[0] as unknown as Record<string, unknown>;
    assert.deepStrictEqual(same.images, ["001.png"]);

    const types = new TypesRegistry(storage);
    const categories = new CategoriesRegistry(storage);
    const query = new NotesQuery({
      storage,
      items,
      types,
      categories,
      workPause: new WorkPauseStore(storage),
      links: new LinkTracker(items, new FakeFiles()),
      files: new FakeFiles(),
    } as never);
    const id = storage.getData().items[0].id;
    assert.ok(!JSON.stringify(query.getNote(id, 100_000)).includes("images"));
    assert.ok(!JSON.stringify(query.getNoteMetadata(id, 100_000)).includes("images"));
  });
});

describe("caller ids: the shared id step (file 04 I3, I6)", () => {
  function refusal(run: () => unknown): DomainError {
    try {
      run();
    } catch (err) {
      return err as DomainError;
    }
    assert.fail("expected a refusal");
  }

  it("gives the three I6 texts in their order: alphabet, then length, then the check", () => {
    const length = refusal(() => checkedId("note", "k7m2qx"));
    assert.strictEqual(length.code, "INVALID_INPUT");
    assert.strictEqual(length.reason, '"k7m2qx" is not a valid note ID: IDs are 8 characters, and this has 6');
    assert.strictEqual(length.fix, "Copy the ID exactly from list_notes or from the reply that gave it; do not retype or change it.");
    assert.strictEqual(
      refusal(() => checkedId("note", "k7m2oxa0")).reason,
      '"k7m2oxa0" is not a valid note ID: it contains "o"; IDs use only 0–9 and the letters a–z except i, l, o and u'
    );
    assert.strictEqual(
      refusal(() => checkedId("note", "k7m2qx0n")).reason,
      '"k7m2qx0n" is not a valid note ID: its last character does not match the first seven, so no entry can have this ID'
    );
    // Alphabet before length: a short id with a bad character names the character.
    assert.ok(refusal(() => checkedId("type", "ab!")).reason.includes('it contains "!"'));
    assert.ok(refusal(() => checkedId("category", "zz")).fix.includes("list_types_and_categories"));
  });

  it("folds ASCII upper case only, and echoes the value as sent, cut when long", () => {
    assert.strictEqual(checkedId("note", "K7M2QX0M"), "k7m2qx0m");
    assert.ok(refusal(() => checkedId("note", "K7M2OXA0")).reason.includes('it contains "O"'));
    const long = refusal(() => checkedId("note", "q".repeat(5000))).reason;
    assert.ok(long.length < 200 && long.includes("…"), long);
  });

  it("answers NOT_FOUND for a valid id that matches nothing, without saying it was deleted", async () => {
    const storage = new InMemoryStorage(createEmptyData());
    const deps = {
      storage,
      items: new ItemsStore(storage),
      types: new TypesRegistry(storage),
      categories: new CategoriesRegistry(storage),
      workPause: new WorkPauseStore(storage),
      files: new FakeFiles(),
      priorityEnabled: () => true,
    };
    const notes = new NotesService({ ...deps, links: new LinkTracker(deps.items, deps.files) });
    const missing = refusal(() => notes.getNote(NOTE_ID));
    assert.strictEqual(missing.code, "NOT_FOUND");
    assert.strictEqual(missing.reason, `no note has the ID "${NOTE_ID}"`);
    assert.strictEqual(missing.fix, "Check the ID again and make sure it's the one you mean.");
    assert.strictEqual(refusal(() => notes.getCategory(CATEGORY_ID)).reason, `no category has the ID "${CATEGORY_ID}"`);
    assert.strictEqual(refusal(() => notes.getNote("gone")).code, "INVALID_INPUT");
    assert.strictEqual(notes.getCategory("00000012").id, GENERAL_CATEGORY_ID);
  });
});

describe("a stopped workspace refuses every MCP tool (file 04 I9, file 13 K9)", () => {
  function context(storage: InMemoryStorage | StorageService) {
    const items = new ItemsStore(storage);
    const files = new FakeFiles();
    const workPause = new WorkPauseStore(storage);
    const deps = {
      storage,
      items,
      types: new TypesRegistry(storage),
      categories: new CategoriesRegistry(storage),
      workPause,
      links: new LinkTracker(items, files),
      files,
      priorityEnabled: () => true,
    };
    const ctx = { notes: new NotesService(deps), query: new NotesQuery(deps), view: new FakeView(), folder: TEST_FOLDER };
    return { workPause, call: (name: string, args: unknown): Promise<ToolResult> => findTool(name)!.handler(args, ctx, contextOf("safe")) };
  }

  it("every tool, reads and focus_category included, answers STORAGE_BLOCKED and saves nothing", async () => {
    const storage = new InMemoryStorage(createEmptyData());
    const { call } = context(storage);
    storage.problem = BLOCKED;
    for (const tool of MCP_TOOLS) {
      const result = await call(tool.name, {});
      assert.ok(!result.ok && result.code === "STORAGE_BLOCKED", `${tool.name}: ${JSON.stringify(result)}`);
    }
    assert.strictEqual(storage.saved.length, 0);
  });

  it("stopped and paused answers STORAGE_BLOCKED, not WORK_PAUSED", async () => {
    const storage = new InMemoryStorage(createEmptyData());
    const { call, workPause } = context(storage);
    workPause.save("Away", true);
    storage.problem = BLOCKED;
    const result = await call("add_note", { title: "X" });
    assert.ok(!result.ok && result.code === "STORAGE_BLOCKED", JSON.stringify(result));
  });

  it("a file that cannot be read for a moment stops writes only: reads go on", async () => {
    const storage = new InMemoryStorage(createEmptyData());
    const { call } = context(storage);
    storage.problem = { kind: "unreadable", message: "Locked.", howToFix: "Wait." };
    assert.strictEqual((await call("list_notes", {})).ok, true);
    const write = await call("add_note", { title: "X" });
    assert.ok(!write.ok && write.code === "STORAGE_BLOCKED");
  });

  it("the stop clears by itself once the file is fixed", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-gate-"));
    try {
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const good = createEmptyData();
      const bad = { ...good, items: [{ id: NOTE_ID, typeId: good.types[0].id, categoryId: GENERAL_CATEGORY_ID, title: "N", status: "pending", rev: 0 }] };
      fs.writeFileSync(file, JSON.stringify(bad), "utf8");
      const { call } = context(StorageService.forDir(dir));
      const stopped = await call("list_notes", {});
      assert.ok(!stopped.ok && stopped.code === "STORAGE_BLOCKED");
      assert.ok(!JSON.stringify(stopped).includes(NOTE_ID), "the reply names nothing read from the file");
      fs.writeFileSync(file, JSON.stringify({ ...bad, items: [{ ...bad.items[0], rev: 1 }] }), "utf8");
      const read = await call("list_notes", {});
      assert.ok(read.ok, JSON.stringify(read));
      assert.ok(JSON.stringify(read).includes(NOTE_ID));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
