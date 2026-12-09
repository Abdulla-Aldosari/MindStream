/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createEmptyData, DATA_FILE_LABEL, StorageError, StorageProblem, StorageService, blockedSaveAgentMessage, isDataFilePath, writeFailedAgentMessage } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { NotesQuery } from "../src/mcp/notesQuery";
import { AGENT_RULES, SERVER_INSTRUCTIONS } from "../src/mcp/agentRules";
import { PROMPTS } from "../src/mcp/prompts";
import { MCP_TOOLS, findTool } from "../src/mcp/tools";
import { DATA_FILE_RULE } from "../src/mcp/toolKit";
import { ToolResult } from "../src/mcp/mcpTypes";
import { FakeFiles, FakeView, InMemoryStorage } from "./helpers";

/** What no text an agent receives may carry: the data file's name or path, or an order to touch it. */
const FORBIDDEN = /mindstream\.data|\.vscode|restore the file|move .* to a safe place|locking the file/i;

const PROBLEMS: StorageProblem[] = [
  { kind: "unreadable", message: `Cannot read ${DATA_FILE_LABEL}.`, howToFix: "Unlock the file." },
  { kind: "invalid", message: `${DATA_FILE_LABEL} is not valid: the note "secret title" has an unknown status.`, howToFix: "Restore the file from Git." },
  { kind: "newer", message: `${DATA_FILE_LABEL} is from a newer version.`, howToFix: `Move ${DATA_FILE_LABEL} to a safe place.`, fileVersion: 9 },
];

function setup() {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const deps = { storage, items, types, categories, workPause, links, files, priorityEnabled: () => true };
  const ctx = { notes: new NotesService(deps), query: new NotesQuery(deps), view: new FakeView() };
  const call = (name: string, args: unknown): Promise<ToolResult> => findTool(name)!.handler(args, ctx);
  return { storage, items, files, call, query: ctx.query, typeId: types.list()[0].id };
}

describe("agent replies never name the data file", () => {
  it("words each storage problem for an agent: the kind and what to tell the user, no file", () => {
    for (const problem of PROBLEMS) {
      const text = blockedSaveAgentMessage(problem);
      assert.ok(!FORBIDDEN.test(text), text);
      assert.ok(!text.includes("secret title"), text);
      assert.ok(/nothing was changed/i.test(text), text);
      assert.ok(text.includes("Tell the user"), text);
    }
    assert.ok(blockedSaveAgentMessage(PROBLEMS[0]).includes("Try again only after"));
    assert.ok(blockedSaveAgentMessage(PROBLEMS[1]).includes("do not try to repair them yourself"));
    assert.ok(blockedSaveAgentMessage(PROBLEMS[2]).includes("update MindStream"));
    assert.ok(blockedSaveAgentMessage(PROBLEMS[2]).includes("data version 9"));
  });

  it("keeps only the system error code of a failed write, never a path", () => {
    const err = Object.assign(new Error(`EACCES: permission denied, open 'C:\\p\\${DATA_FILE_LABEL}.tmp'`), { code: "EACCES" });
    const text = writeFailedAgentMessage(err);
    assert.ok(text.includes("(EACCES)"), text);
    assert.ok(!FORBIDDEN.test(text) && !text.includes("C:\\"), text);
    assert.ok(text.includes("writable") && text.includes("free space"));
    assert.ok(!writeFailedAgentMessage(new Error("odd path /x/y")).includes("/x/y"));
  });

  for (const problem of PROBLEMS) {
    it(`every refused write (${problem.kind}) tells the agent the kind and not the file`, async () => {
      const { storage, call, items, typeId } = setup();
      const id = items.create({ typeId, title: "A" }).id;
      const before = JSON.stringify(storage.getData());
      const saves = storage.saved.length;
      storage.problem = problem;
      const result = await call("set_note_status", { id, status: "in-progress" });
      assert.strictEqual(result.ok, false);
      if (!result.ok) {
        assert.strictEqual(result.code, "STORAGE_BLOCKED");
        assert.ok(!FORBIDDEN.test(result.message), result.message);
        assert.strictEqual(result.message, blockedSaveAgentMessage(problem));
      }
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(storage.saved.length, saves);
    });

    it(`project_summary (${problem.kind}) carries the same wording and no file`, () => {
      const { storage, query } = setup();
      storage.problem = problem;
      const text = query.projectSummary().storageProblem ?? "";
      assert.strictEqual(text, blockedSaveAgentMessage(problem));
      assert.ok(!FORBIDDEN.test(text), text);
    });
  }

  it("a real invalid data file refuses a save with the agent wording, and the user's message still names the file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-agent-safe-"));
    try {
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "{ not json", "utf8");
      const storage = StorageService.forDir(dir);
      assert.throws(
        () => storage.saveData(createEmptyData()),
        (err: unknown) => {
          assert.ok(err instanceof StorageError);
          assert.ok(err.message.includes(DATA_FILE_LABEL), "the user's message keeps the file name");
          assert.ok(err.agentMessage && !FORBIDDEN.test(err.agentMessage), err.agentMessage);
          return true;
        }
      );
      assert.strictEqual(fs.readFileSync(file, "utf8"), "{ not json");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a refusal without wording of its own gets a generic reply with no file", async () => {
    const { call, storage, items, typeId } = setup();
    const id = items.create({ typeId, title: "A" }).id;
    storage.saveData = () => {
      throw new StorageError("WRITE_FAILED", `Not saved: could not write ${DATA_FILE_LABEL}.`);
    };
    const result = await call("set_note_status", { id, status: "in-progress" });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.ok(!FORBIDDEN.test(result.message), result.message);
      assert.ok(result.message.includes("Tell the user"));
    }
  });
});

describe("the data file cannot be reached through a code link", () => {
  it("recognizes the data file path only", () => {
    assert.strictEqual(isDataFilePath(DATA_FILE_LABEL), true);
    assert.strictEqual(isDataFilePath(".VSCODE/MindStream.Data.json"), true);
    assert.strictEqual(isDataFilePath("src/storage.ts"), false);
    assert.strictEqual(isDataFilePath(".vscode/settings.json"), false);
  });

  it("add_note refuses a codeLocation on the data file with LINK_INVALID and saves nothing", async () => {
    const { call, files, storage } = setup();
    files.files.set(DATA_FILE_LABEL, ["{", "}"]);
    const saves = storage.saved.length;
    const result = await call("add_note", { title: "A", codeLocation: { filePath: DATA_FILE_LABEL, lineStart: 1 } });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.code, "LINK_INVALID");
      assert.ok(!FORBIDDEN.test(result.message), result.message);
    }
    assert.strictEqual(storage.saved.length, saves);
    assert.ok(!files.reads.includes(DATA_FILE_LABEL), "the file is not even read");
  });

  it("get_note returns no excerpt for a link that already points at the data file", async () => {
    const { query, items, files, typeId } = setup();
    files.files.set(DATA_FILE_LABEL, ["line one", "line two"]);
    const link = { filePath: DATA_FILE_LABEL, lineStart: 1, anchor: { before: [], text: ["line one"], after: [] }, state: "ok" };
    const id = items.create({ typeId, title: "N", link: link as never }).id;
    const result = await query.getNote(id);
    assert.strictEqual(result.excerpt, null);
  });
});

describe("no text sent to an agent tells it to touch the data file", () => {
  const withoutRule = (text: string) => text.split(DATA_FILE_RULE).join("");
  const flat = (text: string) => text.split("\n").join(" ").replace(/ +/g, " ");

  it("the server instructions, the tool texts, and the prompts name the file only inside the one rule", () => {
    assert.ok(SERVER_INSTRUCTIONS.includes(DATA_FILE_RULE));
    assert.ok(!FORBIDDEN.test(withoutRule(SERVER_INSTRUCTIONS)));
    for (const tool of MCP_TOOLS) {
      assert.ok(!FORBIDDEN.test(JSON.stringify({ d: tool.description, s: tool.inputSchema, t: tool.title })), tool.name);
    }
    for (const prompt of PROMPTS) {
      const text = JSON.stringify({ d: prompt.description, a: prompt.arguments, t: withoutRule(prompt.build({ topic: "x" })) });
      assert.ok(!FORBIDDEN.test(text), prompt.name);
    }
  });

  it("the copied rules carry the data-file rule once and no other mention of the file", () => {
    assert.ok(flat(AGENT_RULES).includes(DATA_FILE_RULE));
    assert.strictEqual(AGENT_RULES.split(".vscode/mindstream.data.json").length - 1, 1);
  });

  it("does not let the user's own rules override the data-file rule", () => {
    assert.ok(SERVER_INSTRUCTIONS.includes("except the rule on the data file"));
    assert.ok(flat(AGENT_RULES).includes("except the rule on the data file"));
  });
});
