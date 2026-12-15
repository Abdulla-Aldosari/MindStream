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
import {
  createEmptyData,
  DEFAULT_TYPES,
  DEFAULT_CATEGORIES,
  describeStorageTransition,
  newerProblem,
  normalizeData,
  parseDataText,
  renameWithRetry,
  serializeFailedMessage,
  StorageError,
  StorageProblem,
  StorageService,
} from "../src/storage";
import { DATA_VERSION, GENERAL_CATEGORY_ID } from "../src/models";
import { ItemsStore } from "../src/itemsStore";
import { withCheckCharacter } from "../src/ids";

/** Well-formed ids for the notes and the type of the fixtures. */
const T1 = withCheckCharacter("type001");
const N1 = withCheckCharacter("n0000n1");
const N2 = withCheckCharacter("n0000n2");

describe("renameWithRetry", () => {
  const failing = (code: string, times: number) => {
    let calls = 0;
    const rename = () => {
      calls++;
      if (calls <= times) {
        throw Object.assign(new Error(code), { code });
      }
    };
    return { rename, calls: () => calls };
  };

  it("retries a transient EPERM with a growing pause until the rename works", () => {
    const f = failing("EPERM", 2);
    const pauses: number[] = [];
    renameWithRetry("a", "b", f.rename, (ms) => pauses.push(ms));
    assert.strictEqual(f.calls(), 3);
    assert.deepStrictEqual(pauses, [20, 40]);
  });

  it("gives up after the last attempt and throws the transient error", () => {
    const f = failing("EBUSY", 99);
    assert.throws(() => renameWithRetry("a", "b", f.rename, () => undefined, 3), /EBUSY/);
    assert.strictEqual(f.calls(), 3);
  });

  it("throws any other error at once, without retrying", () => {
    const f = failing("ENOENT", 99);
    assert.throws(() => renameWithRetry("a", "b", f.rename, () => assert.fail("must not sleep")), /ENOENT/);
    assert.strictEqual(f.calls(), 1);
  });
});

describe("createEmptyData", () => {
  it("creates versioned empty data with ready-made types and the General category", () => {
    const data = createEmptyData();
    assert.strictEqual(data.version, DATA_VERSION);
    assert.strictEqual(data.items.length, 0);
    assert.strictEqual(data.types.length, DEFAULT_TYPES.length);

    const general = data.categories[0];
    assert.strictEqual(data.categories.length, 1);
    assert.strictEqual(general.id, GENERAL_CATEGORY_ID);
    assert.strictEqual(general.isDefault, true);

    const ids = new Set(data.types.map((t) => t.id));
    assert.strictEqual(ids.size, data.types.length);
    for (const t of data.types) {
      assert.ok(t.id.length > 0);
      assert.ok(t.createdAt.length > 0);
    }
  });
});

describe("normalizeData workPauseNote", () => {
  it("never adds the key when the file has none", () => {
    assert.ok(!("workPauseNote" in normalizeData({ items: [] })));
    assert.ok(!("workPauseNote" in createEmptyData()));
  });

  it("keeps a valid note as the last key", () => {
    const note = { text: "Stopped here", updatedAt: "2026-11-11T10:00:00.000Z", paused: true };
    const data = normalizeData({ version: 1, types: [], categories: [], items: [], workPauseNote: note });
    assert.deepStrictEqual(data.workPauseNote, note);
    assert.strictEqual(Object.keys(data).pop(), "workPauseNote");
  });

  it("drops a key of the wrong shape and fixes an active note without text", () => {
    assert.ok(!("workPauseNote" in normalizeData({ workPauseNote: "oops" })));
    assert.ok(!("workPauseNote" in normalizeData({ workPauseNote: [] })));
    assert.strictEqual(normalizeData({ workPauseNote: { text: "", paused: true } }).workPauseNote?.paused, false);
  });

  it("round-trips through StorageService", () => {
    const text = JSON.stringify({ version: 1, types: [], categories: [], items: [], workPauseNote: { text: "A", updatedAt: "", paused: false } });
    const storage = StorageService.fromText(text);
    assert.strictEqual(storage.getData().workPauseNote?.text, "A");
  });
});

describe("DEFAULT_TYPES / DEFAULT_CATEGORIES", () => {
  it("ships 11 default types", () => {
    assert.strictEqual(DEFAULT_TYPES.length, 11);
  });

  it("lists the default types by expected use, with General first", () => {
    assert.deepStrictEqual(
      DEFAULT_TYPES.map((t) => [t.label, t.icon]),
      [
        ["General", "note"],
        ["Task", "tasklist"],
        ["Issue", "issues"],
        ["Idea", "lightbulb"],
        ["Feature", "star"],
        ["Plan", "list-ordered"],
        ["Refactor", "sync"],
        ["Question", "question"],
        ["Docs", "book"],
        ["Test", "beaker"],
        ["Resource", "link"],
      ]
    );
    assert.strictEqual(createEmptyData().types[0].label, "General");
  });

  it("ships the General default category", () => {
    assert.strictEqual(DEFAULT_CATEGORIES.length, 1);
    assert.strictEqual(DEFAULT_CATEGORIES[0].id, GENERAL_CATEGORY_ID);
    assert.strictEqual(DEFAULT_CATEGORIES[0].label, "General");
  });
});

describe("normalizeData link", () => {
  const base = {
    id: "i",
    typeId: "t",
    categoryId: GENERAL_CATEGORY_ID,
    title: "T",
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("keeps a valid link and the link fields it does not know", () => {
    const d = normalizeData({ items: [{ ...base, link: { filePath: "src/a.ts", lineStart: 2, state: "ok", gitCommit: "abc" } }] });
    assert.deepStrictEqual(d.items[0].link, { filePath: "src/a.ts", lineStart: 2, state: "ok", gitCommit: "abc" } as unknown);
  });

  it("drops a link that points outside the workspace, keeping the note", () => {
    const d = normalizeData({ items: [{ ...base, link: { filePath: "../secret.txt", lineStart: 1, state: "ok" } }] });
    assert.strictEqual(d.items.length, 1);
    assert.strictEqual("link" in d.items[0], false);
  });
});

describe("normalizeData priority", () => {
  const base = {
    id: "i",
    typeId: "t",
    categoryId: GENERAL_CATEGORY_ID,
    title: "T",
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("keeps a valid priority", () => {
    const d = normalizeData({ items: [{ ...base, priority: "critical" }] });
    assert.strictEqual(d.items[0].priority, "critical");
  });

  it("never adds a priority key to notes without one", () => {
    const d = normalizeData({ items: [{ ...base }] });
    assert.strictEqual("priority" in d.items[0], false);
  });

  it("drops an unknown priority instead of guessing a level", () => {
    for (const bad of ["urgent", "High", 2, null]) {
      const d = normalizeData({ items: [{ ...base, priority: bad }] });
      assert.strictEqual("priority" in d.items[0], false, String(bad));
    }
  });
});

describe("normalizeData", () => {
  it("returns empty data for null / non-object input", () => {
    for (const raw of [null, undefined, 42, "text", true]) {
      const d = normalizeData(raw);
      assert.strictEqual(d.version, DATA_VERSION);
      assert.strictEqual(d.types.length, DEFAULT_TYPES.length);
      assert.strictEqual(d.items.length, 0);
    }
  });

  it("fills missing arrays and version", () => {
    const d = normalizeData({});
    assert.strictEqual(d.version, DATA_VERSION);
    assert.strictEqual(d.types.length, DEFAULT_TYPES.length);
    assert.strictEqual(d.categories.length, 1);
    assert.deepStrictEqual(d.items, []);
  });

  it("restores the default types when the file has none, and keeps existing ones", () => {
    assert.strictEqual(normalizeData({ types: [] }).types.length, DEFAULT_TYPES.length);
    const kept = normalizeData({ types: [{ id: "mine", label: "Mine", createdAt: "t" }] });
    assert.deepStrictEqual(
      kept.types.map((t) => t.id),
      ["mine"]
    );
  });

  it("injects the General category at the front when missing", () => {
    const d = normalizeData({ categories: [{ id: "x", label: "X", createdAt: "t" }] });
    assert.strictEqual(d.categories[0].id, GENERAL_CATEGORY_ID);
    assert.strictEqual(d.categories.length, 2);
  });

  it("does not duplicate the General category when already present", () => {
    const d = normalizeData({
      categories: [
        { id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "t" },
        { id: "x", label: "X", createdAt: "t" },
      ],
    });
    assert.strictEqual(d.categories.filter((c) => c.id === GENERAL_CATEGORY_ID).length, 1);
    assert.strictEqual(d.categories.length, 2);
  });

  it("drops items missing a categoryId", () => {
    const d = normalizeData({ items: [{ id: "x", typeId: "t", title: "No cat" }] });
    assert.strictEqual(d.items.length, 0);
  });

  it("fills missing archived on kept items", () => {
    const d = normalizeData({
      items: [
        {
          id: "x",
          typeId: "t",
          categoryId: GENERAL_CATEGORY_ID,
          title: "A",
          status: "completed",
          createdAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    });
    assert.strictEqual(d.items.length, 1);
    const it = d.items[0];
    assert.strictEqual(it.archived, false);
  });

  it("preserves a numeric version when provided", () => {
    const d = normalizeData({ version: 7 });
    assert.strictEqual(d.version, 7);
  });
});

describe("StorageService", () => {
  it("fromText: corrupt JSON is reported as a problem and blocks saving", () => {
    const s = StorageService.fromText("{not valid json");
    assert.strictEqual(s.getProblem()?.kind, "invalid");
    assert.throws(() => s.saveData(s.getData()), StorageError);
  });

  it("fromText: no file and an empty file both start a new project", () => {
    for (const text of [null, "", "  \n"]) {
      const s = StorageService.fromText(text);
      assert.strictEqual(s.getProblem(), undefined);
      assert.strictEqual(s.getData().version, DATA_VERSION);
      assert.strictEqual(s.getData().types.length, DEFAULT_TYPES.length);
    }
  });

  it("fromText: reads and normalizes valid JSON", () => {
    const s = StorageService.fromText(JSON.stringify({ version: 1, types: [], categories: [], items: [] }));
    assert.strictEqual(s.getData().version, 1);
    assert.strictEqual(s.getData().categories[0].id, GENERAL_CATEGORY_ID);
  });

  it("forDir: round-trips data through the filesystem", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-test-"));
    try {
      const s1 = StorageService.forDir(dir);
      const data = s1.getData();
      data.items.push({
        id: N1,
        typeId: T1,
        categoryId: GENERAL_CATEGORY_ID,
        title: "Hello",
        status: "pending",
        archived: false,
        createdAt: "2020-01-01T00:00:00.000Z",
        updatedAt: "2020-01-01T00:00:00.000Z",
        rev: 1,
      });
      s1.saveData(data);

      const s2 = StorageService.forDir(dir);
      assert.strictEqual(s2.getData().items.length, 1);
      assert.strictEqual(s2.getData().items[0].title, "Hello");

      const file = path.join(dir, ".vscode", "mindstream.data.json");
      assert.ok(fs.existsSync(file));
      assert.ok(!fs.existsSync(file + ".tmp"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("StorageService.reloadIfExternal", () => {
  it("returns false and keeps the in-memory data when the backend is unchanged", () => {
    const s = StorageService.fromText(JSON.stringify(createEmptyData()));
    const before = s.getData();

    assert.strictEqual(s.reloadIfExternal(), false);
    assert.strictEqual(s.getData(), before);
  });

  it("returns false for an event that just echoes this instance's own saveData()", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-reload-test-"));
    try {
      const s = StorageService.forDir(dir);
      const data = s.getData();
      s.saveData(data);

      assert.strictEqual(s.reloadIfExternal(), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns true and reloads when the backend file changed externally", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-reload-test-"));
    try {
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getData().items.length, 0);

      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const externalData = createEmptyData();
      externalData.items.push({
        id: N2,
        typeId: T1,
        categoryId: GENERAL_CATEGORY_ID,
        title: "External edit",
        status: "pending",
        archived: false,
        createdAt: "2020-01-01T00:00:00.000Z",
        updatedAt: "2020-01-01T00:00:00.000Z",
        rev: 1,
      });
      fs.writeFileSync(file, JSON.stringify(externalData, null, 2), "utf8");

      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getData().items.length, 1);
      assert.strictEqual(s.getData().items[0].title, "External edit");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a second call right after a detected external change returns false (no-op)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-reload-test-"));
    try {
      const s = StorageService.forDir(dir);
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(createEmptyData(), null, 2), "utf8");

      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.reloadIfExternal(), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("parseDataText", () => {
  it("treats no file, an empty file, and whitespace as a new project", () => {
    for (const raw of [null, "", " \r\n\t"]) {
      const r = parseDataText(raw);
      assert.ok("data" in r);
      assert.strictEqual(r.data.items.length, 0);
    }
  });

  it("ignores a leading byte order mark", () => {
    const r = parseDataText(`\uFEFF${JSON.stringify({ version: 1, types: [], categories: [], items: [] })}`);
    assert.ok("data" in r);
  });

  it("reports invalid JSON and non-object values instead of starting over", () => {
    for (const raw of ["{broken", "null", "[]", "42", '"text"', "true"]) {
      const r = parseDataText(raw);
      assert.ok("problem" in r, raw);
      assert.strictEqual(r.problem.kind, "invalid");
      assert.ok(r.problem.message.includes(".vscode/mindstream.data.json"));
      assert.ok(r.problem.howToFix.length > 0);
    }
  });
});

describe("serializeFailedMessage", () => {
  it("states the reason, that nothing changed, and the fix, without a trailing dot doubled", () => {
    const message = serializeFailedMessage(new RangeError("Invalid string length."));
    assert.strictEqual(
      message,
      "Not saved: MindStream could not turn the notes into text (Invalid string length). Nothing was changed. Delete or shorten some notes, then try again."
    );
  });
});

describe("describeStorageTransition", () => {
  const invalid: StorageProblem = { kind: "invalid", message: "Bad.", howToFix: "Fix it." };
  const invalidOther: StorageProblem = { kind: "invalid", message: "Bad again.", howToFix: "Fix it." };
  const unreadable: StorageProblem = { kind: "unreadable", message: "Locked.", howToFix: "Unlock it." };

  it("warns when a problem appears or changes kind", () => {
    assert.strictEqual(describeStorageTransition(undefined, invalid)?.level, "warning");
    assert.ok(describeStorageTransition(undefined, invalid)?.message.includes("Fix it."));
    assert.strictEqual(describeStorageTransition(invalid, unreadable)?.level, "warning");
  });

  it("stays quiet while the same kind of problem continues or nothing is wrong", () => {
    assert.strictEqual(describeStorageTransition(invalid, invalidOther), undefined);
    assert.strictEqual(describeStorageTransition(undefined, undefined), undefined);
  });

  it("tells the user once saving works again", () => {
    assert.strictEqual(describeStorageTransition(invalid, undefined)?.level, "info");
  });

  it("warns once for a newer file and stays quiet while it continues", () => {
    const newer = newerProblem(2);
    const newerAgain = newerProblem(3);
    const warning = describeStorageTransition(undefined, newer);
    assert.strictEqual(warning?.level, "warning");
    assert.ok(warning?.message.includes("newer version"));
    assert.strictEqual(describeStorageTransition(newer, newerAgain), undefined);
    assert.strictEqual(describeStorageTransition(invalid, newer)?.level, "warning");
  });

  it("names both ways out of a newer file, and carries its data version", () => {
    const newer = newerProblem(DATA_VERSION + 2);
    assert.strictEqual(newer.fileVersion, DATA_VERSION + 2);
    assert.ok(newer.howToFix.includes("Update MindStream"));
    assert.ok(newer.howToFix.includes("move .vscode/mindstream.data.json to a safe place"));
  });
});

describe("parseDataText newer and unknown values", () => {
  const note = { id: N1, typeId: T1, categoryId: GENERAL_CATEGORY_ID, title: "Broken note", archived: false, createdAt: "", updatedAt: "" };

  it("refuses a file with a higher version without reading it", () => {
    const r = parseDataText(JSON.stringify({ version: DATA_VERSION + 1, types: [], categories: [], items: [] }));
    assert.ok("problem" in r);
    assert.strictEqual(r.problem.kind, "newer");
    assert.ok(r.problem.message.includes(`data version ${DATA_VERSION + 1}`));
    assert.ok(r.problem.message.includes(`reads up to ${DATA_VERSION}`));
    assert.ok(r.problem.howToFix.includes("Update MindStream"));
  });

  it("accepts the current version and a file without a version", () => {
    assert.ok("data" in parseDataText(JSON.stringify({ version: DATA_VERSION })));
    assert.ok("data" in parseDataText(JSON.stringify({})));
  });

  it("refuses a note with an unknown status, naming the note's place and the field but not its title or the value", () => {
    const r = parseDataText(JSON.stringify({ version: 1, items: [{ ...note, status: "done" }] }));
    assert.ok("problem" in r);
    assert.strictEqual(r.problem.kind, "invalid");
    assert.ok(r.problem.message.includes(`note 1 in "items" (ID "${N1}"), field "status"`), r.problem.message);
    assert.ok(!r.problem.message.includes("Broken note"), r.problem.message);
    assert.ok(!r.problem.message.includes("done"), r.problem.message);
  });

  it("accepts every known status, and refuses a note without a status key (the status is required)", () => {
    for (const status of ["pending", "in-progress", "completed", "canceled"]) {
      assert.ok("data" in parseDataText(JSON.stringify({ items: [{ ...note, status }] })), status);
    }
    const r = parseDataText(JSON.stringify({ items: [note] }));
    assert.ok("problem" in r);
    assert.strictEqual(r.problem.kind, "invalid");
    assert.ok(r.problem.message.includes(`field "status"`), r.problem.message);
  });
});

describe("normalizeData keeps what it does not know", () => {
  const base = { id: "i", typeId: "t", categoryId: GENERAL_CATEGORY_ID, title: "T", status: "pending", createdAt: "", updatedAt: "" };

  it("keeps unknown keys at the top of the file and keeps workPauseNote last", () => {
    const d = normalizeData({ futureKey: { a: 1 }, version: 1, workPauseNote: { text: "A", updatedAt: "", paused: false }, items: [] });
    assert.deepStrictEqual((d as unknown as Record<string, unknown>).futureKey, { a: 1 });
    assert.strictEqual(Object.keys(d).pop(), "workPauseNote");
  });

  it("keeps unknown keys on a note, a type and a category", () => {
    const d = normalizeData({
      types: [{ id: "t", label: "T", createdAt: "", icon2: "x" }],
      categories: [{ id: GENERAL_CATEGORY_ID, label: "General", createdAt: "", extra: 1 }],
      items: [{ ...base, images: ["a.png"] }],
    });
    assert.deepStrictEqual((d.items[0] as unknown as Record<string, unknown>).images, ["a.png"]);
    assert.strictEqual((d.types[0] as unknown as Record<string, unknown>).icon2, "x");
    assert.strictEqual((d.categories[0] as unknown as Record<string, unknown>).extra, 1);
  });

  it("keeps unknown keys on a task, a link and an anchor, while still cleaning the known ones", () => {
    const d = normalizeData({
      items: [
        {
          ...base,
          tasks: [{ title: " A ", completed: true, id: "x" }],
          link: { filePath: "src/a.ts", lineStart: 2, state: "ok", gitCommit: "abc", anchor: { text: ["x"], before: "", after: "", hash: "h" } },
        },
      ],
    });
    assert.deepStrictEqual(d.items[0].tasks, [{ title: "A", completed: true, id: "x" }] as unknown);
    const link = d.items[0].link as unknown as Record<string, unknown>;
    assert.strictEqual(link.gitCommit, "abc");
    assert.strictEqual((link.anchor as Record<string, unknown>).hash, "h");
  });

  it("does not restore an invalid optional link field from the raw value", () => {
    const d = normalizeData({ items: [{ ...base, link: { filePath: "src/a.ts", lineStart: 5, lineEnd: 2, state: "ok", anchor: { text: "nope" } } }] });
    assert.deepStrictEqual(d.items[0].link, { filePath: "src/a.ts", lineStart: 5, state: "ok" });
  });
});

describe("StorageService protection of the data file", () => {
  function withDir(run: (dir: string, file: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-guard-test-"));
    try {
      run(dir, path.join(dir, ".vscode", "mindstream.data.json"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  function writeFile(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, "utf8");
  }

  function dataWithNote(title: string) {
    const data = createEmptyData();
    data.items.push({
      id: N1,
      typeId: data.types[0].id,
      categoryId: GENERAL_CATEGORY_ID,
      title,
      status: "pending",
      archived: false,
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
      rev: 1,
    });
    return data;
  }

  it("never overwrites a corrupt file: the save throws and the file stays byte for byte", () => {
    withDir((dir, file) => {
      const corrupt = '{"items": [ {"title": "my notes"'; // truncated
      writeFile(file, corrupt);
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getProblem()?.kind, "invalid");
      assert.throws(
        () => s.saveData(createEmptyData()),
        (e: unknown) => e instanceof StorageError && e.code === "STORAGE_BLOCKED"
      );
      assert.strictEqual(fs.readFileSync(file, "utf8"), corrupt);
      assert.ok(!fs.existsSync(`${file}.tmp`));
    });
  });

  it("the refused save message states the reason, that nothing changed, and the fix", () => {
    const s = StorageService.fromText("[]");
    try {
      s.saveData(s.getData());
      assert.fail("expected a StorageError");
    } catch (e) {
      assert.ok(e instanceof StorageError);
      assert.ok(e.message.startsWith("Not saved:"));
      assert.ok(e.message.includes("Nothing was changed."));
      assert.ok(e.message.includes(s.getProblem()!.howToFix));
    }
  });

  it("a refused save leaves the in-memory data exactly as it was, even after an in-place change", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Original")));
      const s = StorageService.forDir(dir);
      writeFile(file, "{broken");
      assert.strictEqual(s.reloadIfExternal(), true);
      // The last good data is still shown.
      assert.strictEqual(s.getData().items[0].title, "Original");

      const data = s.getData();
      data.items[0].title = "Changed in place";
      data.items.push({ ...data.items[0], id: N2 });
      assert.throws(() => s.saveData(data), StorageError);
      assert.strictEqual(s.getData().items.length, 1);
      assert.strictEqual(s.getData().items[0].title, "Original");
      assert.strictEqual(fs.readFileSync(file, "utf8"), "{broken");
    });
  });

  it("an unreadable file (a folder in its place) blocks saving", () => {
    withDir((dir, file) => {
      fs.mkdirSync(file, { recursive: true }); // reading a directory fails
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getProblem()?.kind, "unreadable");
      assert.strictEqual(s.getData().items.length, 0);
      assert.throws(() => s.saveData(s.getData()), StorageError);
      assert.ok(fs.statSync(file).isDirectory());
    });
  });

  it("a failed write throws WRITE_FAILED and restores memory, leaving the file untouched", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Original")));
      const s = StorageService.forDir(dir);
      // A folder where the temp file goes makes the write fail.
      fs.mkdirSync(`${file}.tmp`);
      const data = s.getData();
      data.items[0].title = "Changed";
      assert.throws(
        () => s.saveData(data),
        (e: unknown) => e instanceof StorageError && e.code === "WRITE_FAILED"
      );
      assert.strictEqual(s.getData().items[0].title, "Original");
      assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).items[0].title, "Original");
    });
  });

  it("data that cannot be turned into text is refused: WRITE_FAILED, memory restored, file and .tmp untouched", () => {
    withDir((dir, file) => {
      const original = JSON.stringify(dataWithNote("Original"));
      writeFile(file, original);
      const s = StorageService.forDir(dir);
      const data = s.getData();
      data.items[0].title = "Changed in place";
      // A BigInt makes JSON.stringify throw a TypeError.
      data.items.push({ ...data.items[0], id: N2, extra: 1n } as unknown as (typeof data.items)[number]);

      assert.throws(
        () => s.saveData(data),
        (e: unknown) =>
          e instanceof StorageError &&
          e.code === "WRITE_FAILED" &&
          e.message.startsWith("Not saved:") &&
          e.message.includes("turn the notes into text") &&
          e.message.includes("Nothing was changed.")
      );
      assert.deepStrictEqual(
        s.getData().items.map((it) => it.title),
        ["Original"]
      );
      assert.strictEqual(fs.readFileSync(file, "utf8"), original);
      assert.ok(!fs.existsSync(`${file}.tmp`));
    });
  });

  it("a circular value is refused the same way and the next save still works", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Original")));
      const s = StorageService.forDir(dir);
      const data = s.getData();
      const loop: Record<string, unknown> = {};
      loop.self = loop;
      data.items.push({ ...data.items[0], id: N2, loop } as unknown as (typeof data.items)[number]);

      assert.throws(
        () => s.saveData(data),
        (e: unknown) => e instanceof StorageError && e.code === "WRITE_FAILED"
      );
      assert.strictEqual(s.getData().items.length, 1);

      const good = s.getData();
      good.items[0].title = "Saved after the failure";
      s.saveData(good);
      assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).items[0].title, "Saved after the failure");
    });
  });

  it("recovers as soon as the file is fixed", () => {
    withDir((dir, file) => {
      writeFile(file, "{broken");
      const s = StorageService.forDir(dir);
      assert.ok(s.getProblem());
      writeFile(file, JSON.stringify(dataWithNote("Fixed")));
      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getProblem(), undefined);
      assert.strictEqual(s.getData().items[0].title, "Fixed");
      s.saveData(s.getData());
    });
  });

  it("recovers when the file returns to the last saved content (a lock released)", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Same")));
      const s = StorageService.forDir(dir);
      const good = fs.readFileSync(file, "utf8");
      writeFile(file, "{broken");
      s.reloadIfExternal();
      assert.ok(s.getProblem());
      writeFile(file, good);
      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getProblem(), undefined);
    });
  });

  it("deleting the broken file turns saving back on and keeps the last good notes", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Keep me")));
      const s = StorageService.forDir(dir);
      writeFile(file, "{broken");
      s.reloadIfExternal();
      fs.rmSync(file);
      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getProblem(), undefined);
      assert.strictEqual(s.getData().items[0].title, "Keep me");
      s.saveData(s.getData());
      assert.strictEqual(JSON.parse(fs.readFileSync(file, "utf8")).items[0].title, "Keep me");
    });
  });

  it("deleting a healthy file keeps the notes in memory and reports no change", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Still here")));
      const s = StorageService.forDir(dir);
      fs.rmSync(file);
      assert.strictEqual(s.reloadIfExternal(), false);
      assert.strictEqual(s.getData().items[0].title, "Still here");
    });
  });

  it("a file written by a newer version blocks saving and stays byte for byte", () => {
    withDir((dir, file) => {
      const newer = JSON.stringify({ version: DATA_VERSION + 1, types: [], categories: [], items: [], futureKey: 1 });
      writeFile(file, newer);
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getProblem()?.kind, "newer");
      assert.strictEqual(s.getData().items.length, 0);
      assert.throws(
        () => s.saveData(s.getData()),
        (e: unknown) => e instanceof StorageError && e.code === "STORAGE_BLOCKED" && e.message.includes("newer version")
      );
      assert.strictEqual(fs.readFileSync(file, "utf8"), newer);
      assert.ok(!fs.existsSync(`${file}.tmp`));
    });
  });

  it("putting the file back to the current version removes the newer problem", () => {
    withDir((dir, file) => {
      writeFile(file, JSON.stringify(dataWithNote("Mine")));
      const s = StorageService.forDir(dir);
      writeFile(file, JSON.stringify({ ...dataWithNote("Other"), version: DATA_VERSION + 1 }));
      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getProblem()?.kind, "newer");
      assert.strictEqual(s.getData().items[0].title, "Mine");
      writeFile(file, JSON.stringify(dataWithNote("Other")));
      assert.strictEqual(s.reloadIfExternal(), true);
      assert.strictEqual(s.getProblem(), undefined);
      assert.strictEqual(s.getData().items[0].title, "Other");
    });
  });

  it("a note with an unknown status blocks saving until the file is fixed", () => {
    withDir((dir, file) => {
      const bad = JSON.stringify({ ...dataWithNote("Odd"), items: [{ ...dataWithNote("Odd").items[0], status: "done" }] });
      writeFile(file, bad);
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getProblem()?.kind, "invalid");
      assert.throws(() => s.saveData(s.getData()), StorageError);
      assert.strictEqual(fs.readFileSync(file, "utf8"), bad);
    });
  });

  it("saving keeps the keys a newer MindStream wrote at version 1", () => {
    withDir((dir, file) => {
      const raw = dataWithNote("Keep") as unknown as Record<string, unknown>;
      raw.futureKey = { a: 1 };
      (raw.items as Record<string, unknown>[])[0].images = ["a.png"];
      (raw.items as Record<string, unknown>[])[0].tasks = [{ title: "T", completed: false, id: "x" }];
      writeFile(file, JSON.stringify(raw));
      const s = StorageService.forDir(dir);
      s.saveData(s.getData());
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.deepStrictEqual(saved.futureKey, { a: 1 });
      assert.deepStrictEqual(saved.items[0].images, ["a.png"]);
      assert.deepStrictEqual(saved.items[0].tasks, [{ title: "T", completed: false, id: "x" }]);
    });
  });

  it("a tags key in an old file survives an edit of the same note", () => {
    withDir((dir, file) => {
      const raw = dataWithNote("Tagged") as unknown as Record<string, unknown>;
      (raw.items as Record<string, unknown>[])[0].tags = ["a"];
      writeFile(file, JSON.stringify(raw));
      const s = StorageService.forDir(dir);
      new ItemsStore(s).update(N1, { title: "Tagged again" });
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.strictEqual(saved.items[0].title, "Tagged again");
      assert.deepStrictEqual(saved.items[0].tags, ["a"]);
    });
  });

  it("an empty file is a new project: saving works", () => {
    withDir((dir, file) => {
      writeFile(file, "");
      const s = StorageService.forDir(dir);
      assert.strictEqual(s.getProblem(), undefined);
      s.saveData(s.getData());
      assert.ok(fs.readFileSync(file, "utf8").length > 0);
    });
  });
});
