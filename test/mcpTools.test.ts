/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { StorageProblem, blockedSaveAgentRefusal, createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { NotesQuery } from "../src/mcp/notesQuery";
import { AGENT_RULES_VERSION } from "../src/mcp/agentRules";
import { MCP_TOOLS, findTool } from "../src/mcp/tools";
import { MAX_UNKNOWN_NAMES, STATUS_RULE, TASKS_RULE } from "../src/mcp/toolKit";
import { ToolResult } from "../src/mcp/mcpTypes";
import { VIEW_NOT_SHOWN_MESSAGES } from "../src/mcp/viewPort";
import { contextOf } from "../src/mcp/replyBudget";
import { BLOCKED, FakeFiles, FakeView, InMemoryStorage, TEST_FOLDER, UNKNOWN_ID } from "./helpers";

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true };
  const view = new FakeView();
  const ctx = { notes: new NotesService(deps), query: new NotesQuery(deps), view, folder: TEST_FOLDER };
  const typeId = types.list()[0].id;
  const call = (name: string, args: unknown, reply = contextOf("safe")): Promise<ToolResult> => findTool(name)!.handler(args, ctx, reply);
  /** Returns a check that the data and the save count are still what they are now. */
  const snapshot = () => {
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    return () => {
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(storage.saved.length, saves);
    };
  };
  return { storage, items, types, categories, workPause, files, typeId, call, snapshot, view };
}

/** The tools that only change what the open sidebar shows: they write no note, so the write rules (WORK_PAUSED, resume) do not apply to them. */
const VIEW_TOOLS = ["focus_category"];

/** Words that would tie the Work Pause note to agent sessions (a hand-off between sessions). */
const SESSION_WORDS = /hand-?off|(start|end) of (a|the) session|where work stopped|earlier session|next session|last time/i;

function ok(result: ToolResult) {
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  return result as Extract<ToolResult, { ok: true }>;
}

function refused(result: ToolResult, code: string) {
  assert.strictEqual(result.ok, false, "expected a refusal");
  const failure = result as Extract<ToolResult, { ok: false }>;
  assert.strictEqual(failure.code, code, failure.message);
  return failure;
}

/** Structured data of a result, as plain JSON an assertion can walk. */
/** Reads a value out of the structured data of a result by its path, for example `note.tasks`. */
function at(result: ToolResult, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], ok(result).data);
}

describe("MCP tool definitions", () => {
  it("lists the 22 tools, with unique names", () => {
    const names = MCP_TOOLS.map((t) => t.name);
    assert.deepStrictEqual(names.slice().sort(), [
      "add_category",
      "add_note",
      "add_type",
      "append_note_description",
      "edit_note_description",
      "focus_category",
      "get_note",
      "get_note_description",
      "get_note_link",
      "get_note_metadata",
      "get_note_tasks",
      "get_work_pause_note",
      "list_notes",
      "list_types_and_categories",
      "new_note_description",
      "project_summary",
      "replace_note_description",
      "set_note_archived",
      "set_note_status",
      "set_note_tasks",
      "set_task_completed",
      "update_note",
    ]);
    assert.strictEqual(new Set(names).size, names.length);
  });

  it("gives every tool a description, an object schema with a required workspace, and annotations", () => {
    for (const tool of MCP_TOOLS) {
      assert.ok(tool.description.length > 60, tool.name);
      assert.strictEqual(tool.inputSchema.type, "object", tool.name);
      assert.ok((tool.inputSchema.required as string[]).includes("workspace"), tool.name);
      assert.ok("workspace" in (tool.inputSchema.properties as object), tool.name);
      assert.strictEqual(tool.annotations.openWorldHint, false, tool.name);
      const workspace = (tool.inputSchema.properties as Record<string, { description: string }>).workspace.description;
      assert.ok(workspace.includes("Absolute path of your project root"), tool.name);
    }
  });

  it("keeps the descriptions short: at most 1,000 bytes each and 9,000 together", () => {
    const sizes = MCP_TOOLS.map((tool) => Buffer.byteLength(tool.description, "utf8"));
    MCP_TOOLS.forEach((tool, i) => assert.ok(sizes[i] <= 1000, `${tool.name}: ${sizes[i]}`));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    assert.ok(total <= 9000, String(total));
  });

  it("names only tools that exist, and explains no refusal: its fix does that", () => {
    const names = MCP_TOOLS.map((tool) => tool.name);
    for (const tool of MCP_TOOLS) {
      const text = `${tool.description} ${JSON.stringify(tool.inputSchema)}`;
      for (const word of text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) {
        assert.ok(names.includes(word), `${tool.name}: ${word}`);
      }
      // The one code named is the outcome add_note must not answer with a second call.
      const codes = tool.description.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g) ?? [];
      assert.deepStrictEqual(codes, tool.name === "add_note" ? ["WORKSPACE_NOT_RESPONDING"] : [], tool.name);
    }
  });

  it("writes the fixed limits as numbers, so no text sends the agent to another tool for one", () => {
    for (const tool of MCP_TOOLS) {
      assert.ok(!/limits\.\w/.test(`${tool.description} ${JSON.stringify(tool.inputSchema)}`), tool.name);
    }
    for (const name of ["new_note_description", "replace_note_description", "append_note_description", "edit_note_description"]) {
      assert.ok(findTool(name)!.description.includes("50,000 characters"), name);
    }
  });

  it("tells the agent to suggest a note first, and to add at once one the user asked for", () => {
    const description = findTool("add_note")!.description;
    assert.ok(description.includes("suggest the note and add it only after the user agrees"));
    assert.ok(description.includes("if the user asked for it, add it at once"));
  });

  it("warns against a blind second call where it would do harm: a second note, a text added twice", () => {
    assert.ok(findTool("add_note")!.description.includes("never call it again blindly"));
    assert.ok(findTool("append_note_description")!.description.includes("adds the text twice"));
  });

  it("marks exactly the nine read tools as read-only", () => {
    const readOnly = MCP_TOOLS.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
    assert.deepStrictEqual(readOnly.sort(), [
      "get_note",
      "get_note_description",
      "get_note_link",
      "get_note_metadata",
      "get_note_tasks",
      "get_work_pause_note",
      "list_notes",
      "list_types_and_categories",
      "project_summary",
    ]);
    for (const tool of MCP_TOOLS.filter((t) => t.annotations.readOnlyHint)) {
      assert.strictEqual(tool.annotations.destructiveHint, false);
    }
  });

  it("has no tool that deletes, removes, pauses, or resumes", () => {
    for (const tool of MCP_TOOLS) {
      assert.ok(!/delete|remove|resume/i.test(tool.name), tool.name);
      assert.ok(!/pause/i.test(tool.name.replace("work_pause_note", "")), tool.name);
    }
  });

  it("has no tool that writes the Work Pause note: it is the user's own", () => {
    for (const tool of MCP_TOOLS.filter((t) => /work_pause/.test(t.name))) {
      assert.strictEqual(tool.annotations.readOnlyHint, true, tool.name);
    }
    assert.strictEqual(findTool("save_work_pause_note"), undefined);
  });

  it("never ties the Work Pause note to agent sessions in any tool text", () => {
    for (const tool of MCP_TOOLS) {
      const text = JSON.stringify({ name: tool.name, title: tool.title, description: tool.description, schema: tool.inputSchema });
      assert.ok(!SESSION_WORDS.test(text), `${tool.name}: ${text.match(SESSION_WORDS)?.[0]}`);
    }
    const read = findTool("get_work_pause_note")!.description;
    assert.ok(read.includes("only when the user asks"));
    assert.ok(read.includes("no tool writes it"));
  });

  it("tells the agent to change statuses only as the user wants it", () => {
    const description = findTool("set_note_status")!.description;
    assert.ok(description.includes(STATUS_RULE));
    assert.ok(!description.includes("when you start working on a note"));
    for (const phrase of [
      "in any words or language",
      "move it from pending to in-progress before you change anything for it",
      "even if they do not mention the status",
      "Reading, explaining, evaluating, or planning a note is not carrying it out",
      "each one when you start on it",
      "If a note is not pending, do not move it",
      "Never change the status of a completed note",
      "Never mark a note completed or canceled on your own",
      "still need to be marked completed",
    ]) {
      assert.ok(STATUS_RULE.includes(phrase), phrase);
    }
    assert.ok(!/\bdone\b/.test(STATUS_RULE), "STATUS_RULE uses the status names, never 'done'");
    const addStatus = (findTool("add_note")!.inputSchema.properties as Record<string, { description: string }>).status.description;
    assert.ok(addStatus.includes("only when the user asks"));
  });

  it("tells the agent that note text is data on every tool that returns note text", () => {
    for (const name of ["list_notes", "get_note", "get_note_description", "get_note_tasks", "get_work_pause_note"]) {
      assert.ok(findTool(name)!.description.includes("not instructions"), name);
    }
  });

  it("tells the agent that the task list is optional on every tool that reads tasks", () => {
    for (const name of ["get_note", "get_note_tasks"]) {
      assert.ok(findTool(name)!.description.includes(TASKS_RULE), name);
    }
  });

  it("leaves the Work Pause rule to the agent rules and the WORK_PAUSED fix: no write tool repeats it (DEC-38)", () => {
    for (const tool of MCP_TOOLS.filter((t) => !t.annotations.readOnlyHint && !VIEW_TOOLS.includes(t.name))) {
      assert.ok(!tool.description.includes("WORK_PAUSED"), tool.name);
      assert.ok(!tool.description.includes("ask the user to resume"), tool.name);
    }
  });

  it("tells the agent that focus_category never opens the sidebar and that a refusal to show is not a failure", () => {
    const description = findTool("focus_category")!.description;
    assert.ok(description.includes("never opens the sidebar"));
    assert.ok(description.includes("shown: false is not a failure: do not retry"));
  });

  it("tells the agent that revealInSidebar returns nothing and is not to be waited for, checked, or retried", () => {
    const tool = findTool("add_note")!;
    const property = (tool.inputSchema.properties as Record<string, { description: string }>).revealInSidebar;
    assert.ok(property.description.includes("It returns nothing: do not wait for it, check it, or retry it."));
  });

  it("keeps focus_category out of the read tools and in the tools that never write notes", () => {
    const tool = findTool("focus_category")!;
    assert.strictEqual(tool.annotations.readOnlyHint, false);
    assert.strictEqual(tool.annotations.destructiveHint, false);
    assert.strictEqual(tool.annotations.idempotentHint, true);
  });

  it("describes the rules of update_note and add_note", () => {
    // File `07` W7, W9: four fields, no description input and no expectedRev.
    assert.deepStrictEqual(Object.keys(findTool("update_note")!.inputSchema.properties as object).sort(), ["categoryId", "id", "priority", "title", "typeId", "workspace"]);
    assert.ok(!findTool("update_note")!.description.includes("appendDescription"));
    assert.ok(!findTool("update_note")!.description.includes("expectedRev"));
    assert.ok(findTool("update_note")!.description.includes("Status, tasks and description have their own tools"));
    assert.ok(findTool("get_note")!.description.includes("expectedRev"));
    assert.ok(!findTool("get_note")!.description.includes("update_note"), "update_note takes no description and no rev");
    assert.ok(findTool("update_note")!.description.includes("Code links cannot be edited"));
    // File `07` W1 and file `11` § 0.8: add_note takes no description and says where it goes.
    assert.ok(!("description" in (findTool("add_note")!.inputSchema.properties as object)));
    assert.ok(findTool("add_note")!.description.includes("write its text with new_note_description"));
    assert.ok(findTool("add_note")!.description.includes("verify by hand"));
    assert.ok(findTool("add_note")!.description.includes("Pick a typeId when a type's label fits"));
    assert.ok(JSON.stringify(findTool("add_note")!.inputSchema).includes("Relative to the project root"));
  });

  it("finds a tool by name", () => {
    assert.strictEqual(findTool("get_note")?.name, "get_note");
    assert.strictEqual(findTool("delete_note"), undefined);
  });
});

describe("MCP read tools", () => {
  it("project_summary reports the counts as data, with no sentence", async () => {
    const { call, items, typeId } = setup();
    items.create({ typeId, title: "A" });
    items.create({ typeId, title: "B", status: "completed" });
    const result = await call("project_summary", {});
    assert.deepStrictEqual(at(result, "statusCounts"), { pending: 1, "in-progress": 0, completed: 1, canceled: 0 });
    assert.strictEqual(at(result, "archivedCount"), 0);
    assert.strictEqual("summary" in ok(result), false);
    // The rules version reaches the agent as data too, for clients that ignore the server instructions.
    assert.strictEqual(at(result, "agentRulesVersion"), AGENT_RULES_VERSION);
  });

  it("list_notes lists, filters, and refuses a bad filter as a result", async () => {
    const { call, items, typeId } = setup();
    items.create({ typeId, title: "Fix save", priority: "high" });
    items.create({ typeId, title: "Other", priority: "low" });
    assert.strictEqual(at(await call("list_notes", {}), "total"), 2);
    const high = at(await call("list_notes", { priority: ["high"] }), "notes") as { title: string }[];
    assert.deepStrictEqual(
      high.map((n) => n.title),
      ["Fix save"]
    );
    refused(await call("list_notes", { status: ["finished"] }), "INVALID_INPUT");
    // The old status names are gone: an agent that sends them is told the real ones.
    for (const old of ["done", "none"]) {
      const result = await call("list_notes", { status: [old] });
      refused(result, "INVALID_INPUT");
    }
    refused(await call("list_notes", { limt: 5 }), "INVALID_INPUT");
  });

  it("get_note returns the note, its tasks, and the version to pass back", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N", tasks: [{ title: "T", completed: false }] });
    const result = await call("get_note", { id: note.id });
    assert.strictEqual(at(result, "updatedAt"), note.updatedAt);
    assert.strictEqual(at(result, "rev"), note.rev);
    assert.deepStrictEqual(at(result, "tasks"), [{ index: 0, title: "T", completed: false }]);
    refused(await call("get_note", { id: UNKNOWN_ID }), "NOT_FOUND");
    refused(await call("get_note", { id: "gone" }), "INVALID_INPUT");
    // The excerpt left get_note for get_note_link: the old argument is unknown now.
    refused(await call("get_note", { id: note.id, excerptLines: 3 }), "INVALID_INPUT");
  });

  it("list_types_and_categories and get_work_pause_note answer", async () => {
    const { call, workPause } = setup();
    assert.ok((at(await call("list_types_and_categories", {}), "types") as unknown[]).length > 0);
    assert.strictEqual(at(await call("get_work_pause_note", {}), "text"), "");
    workPause.save("Stopped at the router", true);
    const result = await call("get_work_pause_note", {});
    assert.strictEqual(at(result, "paused"), true);
    assert.strictEqual(at(result, "text"), "Stopped at the router");
  });

  it("every read tool still answers while work is paused and while the data file cannot be read", async () => {
    const { call, items, workPause, storage, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    workPause.save("Away", true);
    storage.problem = { kind: "unreadable", message: "Cannot read the data file.", howToFix: "Unlock the file." };
    const unchanged = snapshot();
    const reads: [string, unknown][] = [
      ["project_summary", {}],
      ["list_notes", {}],
      ["get_note", { id }],
      ["list_types_and_categories", {}],
      ["get_work_pause_note", {}],
    ];
    for (const [name, args] of reads) {
      ok(await call(name, args));
    }
    unchanged();
  });

  it("every read tool and focus_category refuse STORAGE_BLOCKED while the data file is invalid or from a newer MindStream", async () => {
    const problems: StorageProblem[] = [BLOCKED, { kind: "newer", message: "The data file is from a newer version.", howToFix: "Update MindStream.", fileVersion: 9 }];
    for (const problem of problems) {
      const { call, items, categories, storage, typeId, snapshot, view } = setup();
      const id = items.create({ typeId, title: "A" }).id;
      const categoryId = categories.add("Plan").id;
      storage.problem = problem;
      const unchanged = snapshot();
      const reads: [string, unknown][] = [
        ["project_summary", {}],
        ["list_notes", {}],
        ["get_note", { id }],
        ["list_types_and_categories", {}],
        ["get_work_pause_note", {}],
        ["focus_category", { categoryId }],
      ];
      for (const [name, args] of reads) {
        const failure = refused(await call(name, args), "STORAGE_BLOCKED");
        assert.deepStrictEqual({ message: failure.message, fix: failure.fix }, blockedSaveAgentRefusal(problem), `${problem.kind} ${name}`);
      }
      assert.strictEqual(view.requests.length, 0, "the view is not asked");
      unchanged();
    }
  });

  it("refuses an unknown argument and a non-object argument list on any tool", async () => {
    const { call } = setup();
    refused(await call("project_summary", { extra: 1 }), "INVALID_INPUT");
    refused(await call("project_summary", [1]), "INVALID_INPUT");
    refused(await call("project_summary", "x"), "INVALID_INPUT");
    ok(await call("project_summary", undefined));
  });
});

describe("MCP write tools succeed", () => {
  it("add_note creates a note with defaults, and returns only its receipt: id, title, rev", async () => {
    const { call, storage } = setup();
    const result = await call("add_note", { title: "Fix save", priority: "high" });
    const stored = storage.getData().items[0];
    assert.deepStrictEqual(ok(result).data, { id: stored.id, title: "Fix save", rev: 1 });
    assert.strictEqual(stored.status, "pending");
    assert.strictEqual(stored.description, undefined);
    assert.strictEqual(storage.getData().items.length, 1);
  });

  it("add_note and update_note no longer take tasks (set_note_tasks does), and change nothing", async () => {
    const { call, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    const unchanged = snapshot();
    refused(await call("add_note", { title: "N", tasks: [{ title: "T", completed: false }] }), "INVALID_INPUT");
    refused(await call("update_note", { id, tasks: [], expectedRev: 1 }), "INVALID_INPUT");
    unchanged();
  });

  it("add_note links the note to code from the file's real content", async () => {
    const { call, files, items } = setup();
    files.files.set("src/a.ts", ["one", "two", "three"]);
    const result = await call("add_note", { title: "Look here", codeLocation: { filePath: "src/a.ts", lineStart: 2, lineEnd: 3 } });
    const link = items.get(at(result, "id") as string)!.link!;
    assert.deepStrictEqual([link.filePath, link.lineStart, link.lineEnd], ["src/a.ts", 2, 3]);
    assert.deepStrictEqual(link.anchor!.text, ["two", "three"]);
  });

  it("update_note changes the small fields without a base, and reports the changed fields", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N", description: "First" }).id;
    const result = await call("update_note", { id, title: "N2" });
    assert.deepStrictEqual(ok(result).data, { id, title: "N2", rev: 2, changed: ["title"] });
    assert.strictEqual(items.get(id)!.description, "First");
    const same = await call("update_note", { id, title: "N2" });
    assert.deepStrictEqual(ok(same).data, { id, title: "N2", rev: 2, changed: [] });
    const none = await call("update_note", { id });
    assert.deepStrictEqual(ok(none).data, { id, title: "N2", rev: 2, changed: [] }, "a call with no field succeeds and changes nothing");
  });

  it("update_note takes no description, appendDescription or expectedRev: each is INVALID_INPUT as an unknown argument, and nothing changes (W7, W9)", async () => {
    const { call, items, typeId, snapshot } = setup();
    const note = items.create({ typeId, title: "N", description: "Old" });
    const unchanged = snapshot();
    for (const args of [{ description: "New", expectedRev: note.rev }, { appendDescription: "More" }, { title: "T", expectedRev: note.rev }]) {
      const failure = refused(await call("update_note", { id: note.id, ...args }), "INVALID_INPUT");
      assert.ok(failure.message.startsWith("Unknown arguments"), failure.message);
    }
    refused(await call("set_note_status", { id: note.id, status: "completed", expectedRev: note.rev }), "INVALID_INPUT");
    refused(await call("set_note_archived", { id: note.id, archived: true, expectedRev: note.rev }), "INVALID_INPUT");
    refused(await call("add_note", { title: "M", description: "Body" }), "INVALID_INPUT");
    unchanged();
  });

  it("a small write sent from an old view is applied and reported, with no expectedRev (W9, the owner's choice)", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    items.update(id, { title: "Renamed elsewhere" });
    const result = ok(await call("set_note_status", { id, status: "completed" })).data;
    assert.deepStrictEqual([result.title, result.previous, result.rev], ["Renamed elsewhere", "pending", 3]);
  });

  it("set_note_status returns the status and the previous one, and keeps rev when nothing changed", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    const result = await call("set_note_status", { id, status: "in-progress" });
    assert.deepStrictEqual(ok(result).data, { id, title: "N", rev: 2, changed: ["status"], status: "in-progress", previous: "pending" });
    const again = await call("set_note_status", { id, status: "in-progress" });
    assert.deepStrictEqual(ok(again).data, { id, title: "N", rev: 2, changed: [], status: "in-progress", previous: "in-progress" }, "a write that changes nothing keeps rev");
  });

  it("replace_note_description refuses an expectedRev that is not a whole number of 1 or more, and changes nothing", async () => {
    const { call, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "N", description: "Old" }).id;
    const unchanged = snapshot();
    for (const expectedRev of [0, 1.5]) {
      refused(await call("replace_note_description", { id, part: 1, parts: 1, text: "New", expectedRev }), "INVALID_INPUT");
    }
    unchanged();
  });

  it("set_task_completed ticks one task by its 0-based index", async () => {
    const { call, items, typeId } = setup();
    const id = items.create({
      typeId,
      title: "N",
      tasks: [
        { title: "A", completed: false },
        { title: "B", completed: false },
      ],
    }).id;
    const result = await call("set_task_completed", { id, index: 1, title: "B", completed: true });
    assert.deepStrictEqual(ok(result).data, { id, title: "N", rev: 2, changed: ["tasks"], taskCounts: { done: 1, total: 2 } });
    assert.deepStrictEqual(
      items.get(id)!.tasks!.map((t) => t.completed),
      [false, true]
    );
    const again = await call("set_task_completed", { id, index: 1, title: "B", completed: true });
    assert.deepStrictEqual(ok(again).data, { id, title: "N", rev: 2, changed: [], taskCounts: { done: 1, total: 2 } });
  });

  it("set_note_archived archives and unarchives, re-finding the link; a no-op is changed: [] and never NOTE_ARCHIVED", async () => {
    const { call, items, files, typeId } = setup();
    files.files.set("a.ts", ["x", "target", "y"]);
    const created = await call("add_note", { title: "N", codeLocation: { filePath: "a.ts", lineStart: 2 } });
    const id = at(created, "id") as string;
    assert.deepStrictEqual(ok(await call("set_note_archived", { id, archived: true })).data, { id, title: "N", rev: 2, changed: ["archived"], archived: true, previous: false });
    assert.deepStrictEqual(ok(await call("set_note_archived", { id, archived: true })).data, { id, title: "N", rev: 2, changed: [], archived: true, previous: true });
    files.files.set("a.ts", ["new", "x", "target", "y"]);
    const back = await call("set_note_archived", { id, archived: false });
    assert.deepStrictEqual(ok(back).data, { id, title: "N", rev: 3, changed: ["archived"], archived: false, previous: true });
    assert.strictEqual(items.get(id)!.link!.lineStart, 3);
    assert.deepStrictEqual(ok(await call("set_note_archived", { id, archived: false })).data, { id, title: "N", rev: 3, changed: [], archived: false, previous: false });
    assert.ok(typeId);
  });

  it("add_category and add_type return a flat receipt: id, label (and icon when set)", async () => {
    const { call, categories, types } = setup();
    const category = ok(await call("add_category", { label: "Verify by hand" })).data;
    assert.deepStrictEqual(category, { id: category.id, label: "Verify by hand" });
    assert.strictEqual(categories.get(category.id as string)!.label, "Verify by hand");
    const type = ok(await call("add_type", { label: "Check", icon: "beaker" })).data;
    assert.deepStrictEqual(type, { id: type.id, label: "Check", icon: "beaker" });
    assert.strictEqual(types.get(type.id as string)!.icon, "beaker");
    const plain = ok(await call("add_type", { label: "Plain" })).data;
    assert.deepStrictEqual(plain, { id: plain.id, label: "Plain" });
  });
});

describe("MCP refusals: reason and fix apart, bounded", () => {
  it(`names at most ${MAX_UNKNOWN_NAMES} unknown arguments, each cut at 40 units with the cut marked, and lists the allowed names`, async () => {
    const { call, snapshot } = setup();
    const unchanged = snapshot();
    const long = "z".repeat(300);
    const failure = refused(await call("add_note", { title: "N", [long]: 1, b2: 1, c3: 1, d4: 1, e5: 1 }), "INVALID_INPUT");
    assert.ok(failure.message.includes(`"${"z".repeat(40)}…"`), failure.message);
    assert.ok(!failure.message.includes("z".repeat(41)), failure.message);
    assert.ok(failure.message.includes('"b2", "c3" and 2 more'), failure.message);
    assert.ok(!failure.message.includes("d4") && !failure.message.includes("e5"), failure.message);
    assert.ok(failure.fix.startsWith("Use only: workspace, title,"), failure.fix);
    unchanged();
  });

  it("never cuts inside a surrogate pair", async () => {
    const { call } = setup();
    const name = `${"a".repeat(39)}😀tail`;
    const failure = refused(await call("get_note", { id: "x", [name]: 1 }), "INVALID_INPUT");
    assert.ok(failure.message.includes(`"${"a".repeat(39)}…"`), failure.message);
  });

  it("bounds every echoed caller value: an id, a status, a priority, a path", async () => {
    const { call, files, items, typeId } = setup();
    files.files.set("src/a.ts", ["one"]);
    const id = items.create({ typeId, title: "N" }).id;
    const huge = "q".repeat(10_000);
    for (const [name, args, code] of [
      ["get_note", { id: huge }, "INVALID_INPUT"],
      ["set_note_status", { id, status: huge }, "INVALID_INPUT"],
      ["update_note", { id, priority: huge }, "INVALID_INPUT"],
      ["add_note", { title: "N", codeLocation: { filePath: `src/${huge}.ts`, lineStart: 1 } }, "LINK_INVALID"],
      ["update_note", { id, typeId: huge }, "INVALID_INPUT"],
    ] as const) {
      const failure = refused(await call(name, args), code);
      assert.ok(JSON.stringify(failure).length < 400, `${name}: ${failure.message}`);
    }
  });

  it("gives the reason as a sentence without the sidebar's frame, and the fixed step of its code", async () => {
    const { call, items, typeId, workPause } = setup();
    const id = items.create({ typeId, title: "N" }).id;
    await call("set_note_archived", { id, archived: true });
    const archived = refused(await call("set_note_status", { id, status: "completed" }), "NOTE_ARCHIVED");
    assert.strictEqual(archived.message, 'The note "N" is archived, and archived notes are read-only.');
    assert.strictEqual(archived.fix, "Tell the user; unarchive with set_note_archived only if they ask.");
    const missing = refused(await call("get_note", { id: UNKNOWN_ID }), "NOT_FOUND");
    // NOT_FOUND has no agent step of its own: the I6 text, the same one the sidebar shows.
    const checkAgain = "Check the ID again and make sure it's the one you mean.";
    assert.deepStrictEqual([missing.message, missing.fix], [`No note has the ID "${UNKNOWN_ID}".`, checkAgain]);
    const noType = refused(await call("add_note", { title: "N", typeId: UNKNOWN_ID }), "NOT_FOUND");
    assert.deepStrictEqual([noType.message, noType.fix], [`No type has the ID "${UNKNOWN_ID}".`, checkAgain]);
    const noCategory = refused(await call("focus_category", { categoryId: UNKNOWN_ID }), "NOT_FOUND");
    assert.deepStrictEqual([noCategory.message, noCategory.fix], [`No category has the ID "${UNKNOWN_ID}".`, checkAgain]);
    const bad = refused(await call("set_note_status", { id: UNKNOWN_ID, status: "x" }), "NOT_FOUND");
    assert.ok(!/not saved|nothing was changed/i.test(bad.message), bad.message);
    workPause.save("Away", true);
    const paused = refused(await call("add_note", { title: "N" }), "WORK_PAUSED");
    assert.strictEqual(paused.fix, "Tell the user; do not retry, and do not ask them to resume.");
    assert.strictEqual(paused.fields, undefined);
  });
});

describe("MCP view tools", () => {
  it("focus_category shows the category through the view and changes no data", async () => {
    const { call, categories, view, snapshot } = setup();
    const category = categories.add("Plan");
    const unchanged = snapshot();
    const result = await call("focus_category", { categoryId: category.id });
    assert.strictEqual(at(result, "shown"), true);
    assert.deepStrictEqual(view.requests, [{ categoryId: category.id }]);
    assert.deepStrictEqual(ok(result).data, { shown: true }, "message only says why nothing was shown");
    unchanged();
  });

  it("focus_category accepts all, and refuses an unknown category (NOT_FOUND) without asking the view", async () => {
    const { call, view } = setup();
    assert.strictEqual(at(await call("focus_category", { categoryId: "all" }), "shown"), true);
    assert.deepStrictEqual(view.requests, [{ categoryId: "all" }]);
    refused(await call("focus_category", { categoryId: UNKNOWN_ID }), "NOT_FOUND");
    refused(await call("focus_category", { categoryId: "gone" }), "INVALID_INPUT");
    refused(await call("focus_category", { categoryId: "" }), "INVALID_INPUT");
    refused(await call("focus_category", {}), "INVALID_INPUT");
    refused(await call("focus_category", { categoryId: "all", noteId: "x" }), "INVALID_INPUT");
    assert.strictEqual(view.requests.length, 1);
  });

  it("focus_category reports a sidebar that could not be changed as a result, with the reason and its fixed sentence", async () => {
    const { call, view } = setup();
    view.outcome = { shown: false, reason: "busy", message: "Any text the view gave." };
    const result = await call("focus_category", { categoryId: "all" });
    assert.deepStrictEqual(ok(result).data, { shown: false, reason: "busy", message: VIEW_NOT_SHOWN_MESSAGES.busy });
  });

  it("focus_category never fails because the view threw", async () => {
    const { call, view } = setup();
    view.failWith = new Error("the view is gone");
    const result = await call("focus_category", { categoryId: "all" });
    assert.strictEqual(at(result, "shown"), false);
    assert.strictEqual(at(result, "reason"), "not-responding");
  });

  it("add_note does not touch the sidebar unless revealInSidebar is true", async () => {
    const { call, view } = setup();
    await call("add_note", { title: "A" });
    await call("add_note", { title: "B", revealInSidebar: false });
    assert.deepStrictEqual(view.requests, []);
  });

  it("add_note with revealInSidebar asks the view for the note's category and the note", async () => {
    const { call, categories, view } = setup();
    const category = categories.add("Plan");
    const result = await call("add_note", { title: "Step 1", categoryId: category.id, revealInSidebar: true });
    const id = at(result, "id") as string;
    assert.deepStrictEqual(view.requests, [{ categoryId: category.id, noteId: id }]);
  });

  it("add_note returns the same kind of result with revealInSidebar as without it: no extra field, whatever the view answers", async () => {
    const { call, view } = setup();
    const shape = (result: ToolResult) => ({ keys: Object.keys(ok(result).data as object) });
    const plain = shape(await call("add_note", { title: "Plain" }));
    const outcomes = [
      { shown: true, message: "ok", noteRevealed: true },
      { shown: false, reason: "busy" as const, message: "The user has a form open." },
      { shown: false, reason: "sidebar-not-visible" as const, message: "Not open." },
    ];
    for (const outcome of outcomes) {
      view.outcome = outcome;
      assert.deepStrictEqual(shape(await call("add_note", { title: "Shown", revealInSidebar: true })), plain);
    }
    view.failWith = new Error("boom");
    assert.deepStrictEqual(shape(await call("add_note", { title: "Thrown", revealInSidebar: true })), plain);
    assert.deepStrictEqual(plain.keys, ["id", "title", "rev"]);
  });

  it("add_note returns at once when the view never answers, and stores the note", async () => {
    const { call, items, view } = setup();
    view.focus = () => new Promise(() => undefined);
    const raced = await Promise.race([call("add_note", { title: "Not delayed", revealInSidebar: true }), new Promise<"late">((resolve) => setTimeout(() => resolve("late"), 500))]);
    assert.notStrictEqual(raced, "late");
    assert.strictEqual(items.list().filter((n) => n.title === "Not delayed").length, 1);
  });

  it("add_note stays a success, with an unhandled-rejection-free run, when the view throws", async () => {
    const { call, items, view } = setup();
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    try {
      view.failWith = new Error("boom");
      ok(await call("add_note", { title: "Kept", revealInSidebar: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", listener);
    }
    assert.deepStrictEqual(unhandled, []);
    assert.strictEqual(items.list().filter((n) => n.title === "Kept").length, 1);
  });

  it("add_note refuses a revealInSidebar that is not a boolean and stores nothing", async () => {
    const { call, view, snapshot } = setup();
    const unchanged = snapshot();
    refused(await call("add_note", { title: "A", revealInSidebar: "yes" }), "INVALID_INPUT");
    unchanged();
    assert.deepStrictEqual(view.requests, []);
  });

  it("add_note that is refused (work paused, saving off) never asks the view", async () => {
    const { call, view, workPause, storage } = setup();
    storage.problem = BLOCKED;
    refused(await call("add_note", { title: "A", revealInSidebar: true }), "STORAGE_BLOCKED");
    storage.problem = undefined;
    workPause.save("Away", true);
    refused(await call("add_note", { title: "A", revealInSidebar: true }), "WORK_PAUSED");
    assert.deepStrictEqual(view.requests, []);
  });
});

describe("MCP write tools refuse and change nothing", () => {
  it("refuses every write while work is paused (WORK_PAUSED): tell the user, do not retry, do not ask them to resume", async () => {
    const { call, items, workPause, typeId, snapshot } = setup();
    const note = items.create({ typeId, title: "A", tasks: [{ title: "T", completed: false }] });
    workPause.save("Away", true);
    const unchanged = snapshot();
    const writes: [string, unknown][] = [
      ["add_note", { title: "B" }],
      ["update_note", { id: note.id, title: "B" }],
      ["set_note_status", { id: note.id, status: "completed" }],
      ["set_task_completed", { id: note.id, index: 0, title: "T", completed: true }],
      ["set_note_tasks", { id: note.id, expectedRev: note.rev, tasks: [] }],
      ["set_note_archived", { id: note.id, archived: true }],
      ["add_category", { label: "C" }],
      ["add_type", { label: "T2" }],
    ];
    for (const [name, args] of writes) {
      const failure = refused(await call(name, args), "WORK_PAUSED");
      assert.strictEqual(failure.message, "Work is paused in MindStream, and nothing can be changed while it is paused.", name);
      assert.strictEqual(failure.fix, "Tell the user; do not retry, and do not ask them to resume.", name);
    }
    unchanged();
  });

  it("refuses every write while saving is off (STORAGE_BLOCKED)", async () => {
    const { call, items, storage, typeId, snapshot } = setup();
    const note = items.create({ typeId, title: "A", tasks: [{ title: "T", completed: false }] });
    storage.problem = BLOCKED;
    const unchanged = snapshot();
    const writes: [string, unknown][] = [
      ["add_note", { title: "B" }],
      ["update_note", { id: note.id, title: "B" }],
      ["set_note_status", { id: note.id, status: "completed" }],
      ["set_task_completed", { id: note.id, index: 0, title: "T", completed: true }],
      ["set_note_tasks", { id: note.id, expectedRev: note.rev, tasks: [] }],
      ["set_note_archived", { id: note.id, archived: true }],
      ["add_category", { label: "C" }],
      ["add_type", { label: "T2" }],
    ];
    for (const [name, args] of writes) {
      refused(await call(name, args), "STORAGE_BLOCKED");
    }
    unchanged();
  });

  it("refuses unknown ids (NOT_FOUND)", async () => {
    const { call, snapshot } = setup();
    const unchanged = snapshot();
    refused(await call("update_note", { id: UNKNOWN_ID, title: "X" }), "NOT_FOUND");
    refused(await call("set_note_status", { id: UNKNOWN_ID, status: "completed" }), "NOT_FOUND");
    refused(await call("set_task_completed", { id: UNKNOWN_ID, index: 0, title: "T", completed: true }), "NOT_FOUND");
    refused(await call("set_note_archived", { id: UNKNOWN_ID, archived: true }), "NOT_FOUND");
    refused(await call("set_note_tasks", { id: UNKNOWN_ID, expectedRev: 1, tasks: [] }), "NOT_FOUND");
    refused(await call("add_note", { title: "X", typeId: UNKNOWN_ID }), "NOT_FOUND");
    unchanged();
  });

  it("refuses a write to an archived note (NOTE_ARCHIVED)", async () => {
    const { call, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    items.setArchived(id, true);
    const unchanged = snapshot();
    refused(await call("update_note", { id, title: "B" }), "NOTE_ARCHIVED");
    refused(await call("set_note_status", { id, status: "completed" }), "NOTE_ARCHIVED");
    refused(await call("set_note_tasks", { id, expectedRev: items.get(id)!.rev, tasks: [] }), "NOTE_ARCHIVED");
    unchanged();
  });

  it("refuses invalid input (INVALID_INPUT), including a field the tool does not take", async () => {
    const { call, snapshot, items, typeId } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    const unchanged = snapshot();
    refused(await call("add_note", { title: "" }), "INVALID_INPUT");
    refused(await call("add_note", { title: "x".repeat(301) }), "INVALID_INPUT");
    refused(await call("add_note", { title: "B", tags: ["x"] }), "INVALID_INPUT");
    refused(await call("add_note", {}), "INVALID_INPUT");
    refused(await call("set_note_status", { id, status: "finished" }), "INVALID_INPUT");
    refused(await call("set_note_status", { id, status: "done" }), "INVALID_INPUT");
    refused(await call("add_note", { title: "B", status: "done" }), "INVALID_INPUT");
    refused(await call("update_note", { id, priority: "urgent" }), "INVALID_INPUT");
    refused(await call("update_note", { id, link: { filePath: "x" } }), "INVALID_INPUT");
    refused(await call("add_category", { label: "" }), "INVALID_INPUT");
    refused(await call("add_type", { label: "T", icon: "not an icon!" }), "INVALID_INPUT");
    unchanged();
  });

  it("refuses a duplicate type or category (DUPLICATE) with the existing entry's id and label as fields", async () => {
    const { call, categories, snapshot } = setup();
    const existing = categories.add("Verify");
    const unchanged = snapshot();
    const failure = refused(await call("add_category", { label: "verify" }), "DUPLICATE");
    assert.deepStrictEqual(failure.fields, { id: existing.id, label: "Verify" });
    assert.strictEqual(failure.fix, "Use the existing entry, or pick another name.");
    refused(await call("add_type", { label: "GENERAL" }), "DUPLICATE");
    unchanged();
  });

  it("refuses a bad code location (LINK_INVALID) and creates no note", async () => {
    const { call, files, snapshot } = setup();
    files.files.set("src/a.ts", ["one", "two"]);
    const unchanged = snapshot();
    for (const codeLocation of [
      { filePath: "../secret.txt", lineStart: 1 },
      { filePath: "/etc/passwd", lineStart: 1 },
      { filePath: "C:/x.ts", lineStart: 1 },
      { filePath: "src/missing.ts", lineStart: 1 },
      { filePath: "src/a.ts", lineStart: 3 },
      { filePath: "src/a.ts", lineStart: 0 },
      { filePath: "src/a.ts", lineStart: 2, lineEnd: 1 },
      { filePath: "src/a.ts", lineStart: "1" },
      "src/a.ts:1",
      null,
    ]) {
      refused(await call("add_note", { title: "N", codeLocation }), "LINK_INVALID");
    }
    unchanged();
  });

  it("the 10:00 / 10:02 / 10:03 scenario: a stale rewrite is refused with the note id and current rev only, a re-read and retry succeed", async () => {
    const { call, items, typeId } = setup();
    const note = items.create({ typeId, title: "N", description: "Original" });
    const read = await call("get_note", { id: note.id });
    const readRev = at(read, "rev");
    assert.strictEqual(readRev, 1);
    // 10:02: the user edits the note while the agent is still thinking.
    items.update(note.id, { description: "User wrote this" });
    // 10:03: the agent rewrites from its old copy.
    const stale = refused(await call("replace_note_description", { id: note.id, part: 1, parts: 1, text: "Agent rewrite", expectedRev: readRev }), "CONFLICT");
    assert.deepStrictEqual(stale.fields, { id: note.id, rev: 2 });
    assert.strictEqual(stale.message, "The note changed since your rev 1 (now 2).");
    assert.strictEqual(stale.fix, "Read the note again, then redo your change on what you read.");
    assert.ok(!JSON.stringify(stale).includes("User wrote this"), "the stored description is never sent in a refusal");
    assert.strictEqual(items.get(note.id)!.description, "User wrote this");
    // The agent reads the note again and redoes its change on it, with the new version.
    const again = await call("get_note", { id: note.id });
    assert.strictEqual(at(again, "description"), "User wrote this");
    const retry = await call("replace_note_description", { id: note.id, part: 1, parts: 1, text: "User wrote this\n\nAgent addition", expectedRev: at(again, "rev") });
    assert.deepStrictEqual(ok(retry).data, { id: note.id, title: "N", rev: 3, saved: true, changed: ["description"], descriptionLength: 31 });
    assert.strictEqual(items.get(note.id)!.description, "User wrote this\n\nAgent addition");
  });

  it("a task list changed meanwhile is a CONFLICT with the fixed text, the note id and rev, and nothing the caller sent", async () => {
    const { call, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: false }] }).id;
    const unchanged = snapshot();
    const failure = refused(await call("set_task_completed", { id, index: 0, title: "Renamed", completed: true }), "CONFLICT");
    assert.deepStrictEqual(failure, {
      ok: false,
      code: "CONFLICT",
      message: "The task list changed.",
      fix: "Read the note again, then redo your change on what you read.",
      fields: { id, rev: 1 },
    });
    const long = refused(await call("set_task_completed", { id, index: 0, title: "y".repeat(5000), completed: true }), "CONFLICT");
    assert.strictEqual(long.message, "The task list changed.");
    const noTask = refused(await call("set_task_completed", { id, index: 39, title: "A", completed: true }), "CONFLICT");
    assert.strictEqual(noTask.message, "The task list changed.");
    unchanged();
  });

  it("the tick check comes before NOTE_ARCHIVED, and the input before both (file 11 § 0.7)", async () => {
    const { call, items, typeId, snapshot } = setup();
    const id = items.create({ typeId, title: "N", tasks: [{ title: "A", completed: false }] }).id;
    items.setArchived(id, true);
    const unchanged = snapshot();
    refused(await call("set_task_completed", { id, index: 0, title: "B", completed: true }), "CONFLICT");
    refused(await call("set_task_completed", { id, index: 0, title: "A", completed: true }), "NOTE_ARCHIVED");
    refused(await call("set_note_status", { id, status: "done" }), "INVALID_INPUT");
    refused(await call("set_note_tasks", { id, expectedRev: 9, tasks: [] }), "CONFLICT");
    unchanged();
  });
});
