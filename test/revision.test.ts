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
import { GENERAL_CATEGORY_ID, MindStreamData, MindStreamItem, MindStreamLink } from "../src/models";
import { REV_OVERFLOW_AGENT_REFUSAL, StorageError, StorageService, createEmptyData, parseDataText } from "../src/storage";
import { ArchivedNoteError, ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { FIRST_REV, assignRevs, isStoredRev, loadedRev, reconcileRevs, sameVisibleContent, snapshotNotes } from "../src/revision";
import { sameNoteContent } from "../src/importMerge";
import { withCheckCharacter } from "../src/ids";
import { BLOCKED, InMemoryStorage } from "./helpers";

const MAX = Number.MAX_SAFE_INTEGER;

/** Well-formed ids for the notes and the type of the fixtures. */
const T1 = withCheckCharacter("type001");
const A = withCheckCharacter("n00000a");
const B = withCheckCharacter("n00000b");
const N1 = withCheckCharacter("n0000n1");
const N2 = withCheckCharacter("n0000n2");
const PUSHED = withCheckCharacter("pshed01");
const FULL = withCheckCharacter("f00000f");
const FREE = withCheckCharacter("free000");

function note(id: string, over: Partial<MindStreamItem> = {}): MindStreamItem {
  return {
    id,
    typeId: T1,
    categoryId: GENERAL_CATEGORY_ID,
    title: id,
    status: "pending",
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    rev: 1,
    ...over,
  };
}

function linkAt(lineStart: number, state: MindStreamLink["state"] = "ok"): MindStreamLink {
  return { filePath: "src/a.ts", lineStart, state, anchor: { text: ["return 1;"], before: "function f() {", after: "}" } };
}

function withDir(run: (dir: string, file: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-rev-test-"));
  try {
    run(dir, path.join(dir, ".vscode", "mindstream.data.json"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(file: string, data: unknown): string {
  const text = JSON.stringify(data, null, 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, "utf8");
  return text;
}

function readFile(file: string): MindStreamData {
  return JSON.parse(fs.readFileSync(file, "utf8")) as MindStreamData;
}

function dataWith(...items: MindStreamItem[]): MindStreamData {
  const data = createEmptyData();
  data.items.push(...items);
  return data;
}

/** A store over a storage whose save does nothing. */
function memoryStore() {
  const storage = StorageService.fromText(null);
  const items = new ItemsStore(storage);
  const typeId = storage.getData().types[0].id;
  return { storage, items, typeId, rev: (id: string) => items.get(id)!.rev };
}

describe("revision token (rev)", () => {
  describe("stored values", () => {
    it("accepts only a safe whole number of 1 or more", () => {
      for (const good of [1, 2, 1000, MAX]) {
        assert.strictEqual(isStoredRev(good), true, String(good));
        assert.strictEqual(loadedRev(good), good);
      }
      for (const bad of [undefined, null, 0, -1, 1.5, "3", MAX + 1, Number.NaN, Infinity, true, {}]) {
        assert.strictEqual(isStoredRev(bad), false, String(bad));
        assert.strictEqual(loadedRev(bad), FIRST_REV, String(bad));
      }
    });

    it("loading keeps a valid rev and gives 1 to a missing one", () => {
      const raw = dataWith(note(A, { rev: 7 }), note(B));
      delete (raw.items[1] as Partial<MindStreamItem>).rev;
      const s = StorageService.fromText(JSON.stringify(raw));
      assert.strictEqual(s.getProblem(), undefined);
      assert.deepStrictEqual(
        s.getData().items.map((it) => it.rev),
        [7, 1]
      );
    });

    it("a stored rev that is not a safe whole number of 1 or more stops the load (invalid), naming the field and not the value", () => {
      for (const bad of ["4", 0, -3, 1.5, MAX + 1, null, true]) {
        const r = parseDataText(JSON.stringify(dataWith(note(A, { rev: bad as unknown as number }))));
        assert.ok("problem" in r, String(bad));
        assert.strictEqual(r.problem.kind, "invalid", String(bad));
        assert.ok(r.problem.message.includes(`(ID "${A}"), field "rev"`), r.problem.message);
        assert.ok(!r.problem.message.split(A).join("").includes(JSON.stringify(bad)), r.problem.message);
      }
    });
  });

  describe("saves in this window", () => {
    it("a new note starts at 1, and each visible change raises it by exactly 1 in the same save", () => {
      const { storage, items, typeId, rev } = memoryStore();
      const other = new TypesRegistry(storage).add("Other").id;
      const category = new CategoriesRegistry(storage).add("Later").id;
      const id = items.create({ typeId, title: "A", tasks: [{ title: "T", completed: false }] }).id;
      assert.strictEqual(rev(id), 1);
      const steps: [string, () => void][] = [
        ["title", () => items.update(id, { title: "B" })],
        ["description", () => items.update(id, { description: "Text" })],
        ["type", () => items.update(id, { typeId: other })],
        ["category", () => items.update(id, { categoryId: category })],
        ["priority", () => items.update(id, { priority: "high" })],
        [
          "tasks",
          () =>
            items.update(id, {
              tasks: [
                { title: "T", completed: false },
                { title: "U", completed: false },
              ],
            }),
        ],
        [
          "task order",
          () =>
            items.update(id, {
              tasks: [
                { title: "U", completed: false },
                { title: "T", completed: false },
              ],
            }),
        ],
        ["tick", () => assert.ok(items.setTaskCompleted(id, 0, "U", true))],
        ["status", () => items.changeStatus(id, "in-progress")],
        ["archive", () => items.setArchived(id, true)],
        ["unarchive", () => items.setArchived(id, false)],
        ["clear tasks", () => items.update(id, { tasks: [] })],
      ];
      steps.forEach(([name, step], i) => {
        step();
        assert.strictEqual(rev(id), i + 2, name);
      });
    });

    it("writes rev into the data file with the change", () => {
      withDir((dir, file) => {
        const s = StorageService.forDir(dir);
        const items = new ItemsStore(s);
        const id = items.create({ typeId: s.getData().types[0].id, title: "A" }).id;
        assert.strictEqual(readFile(file).items[0].rev, 1);
        items.update(id, { title: "B" });
        assert.strictEqual(readFile(file).items[0].rev, 2);
      });
    });

    it("a write that changes nothing visible keeps it, and only the changed note moves", () => {
      const { items, typeId, rev } = memoryStore();
      const id = items.create({ typeId, title: "A", description: "D" }).id;
      const other = items.create({ typeId, title: "Other" }).id;
      items.update(id, {});
      items.update(id, { title: "A", description: "D" });
      items.changeStatus(id, "pending");
      items.setArchived(id, false);
      assert.strictEqual(items.setTaskCompleted(id, 0, "none", true), false);
      assert.strictEqual(rev(id), 1);
      items.update(other, { title: "Other 2" });
      assert.strictEqual(rev(id), 1);
      assert.strictEqual(rev(other), 2);
    });

    it("a refused write does not move it", () => {
      const storage = new InMemoryStorage(createEmptyData());
      const items = new ItemsStore(storage);
      const id = items.create({ typeId: storage.getData().types[0].id, title: "A" }).id;
      storage.problem = BLOCKED;
      assert.throws(() => items.update(id, { title: "B" }), StorageError);
      storage.problem = undefined;
      assert.strictEqual(items.get(id)!.rev, 1);
      items.setArchived(id, true);
      assert.throws(() => items.update(id, { title: "C" }), ArchivedNoteError);
      assert.strictEqual(items.get(id)!.rev, 2);
    });

    it("link tracking never moves it (setLink, mapLinks, a deferred save)", () => {
      const { items, typeId, rev } = memoryStore();
      const id = items.create({ typeId, title: "Linked", link: linkAt(2) }).id;
      items.setLink(id, linkAt(3, "changed"));
      assert.strictEqual(
        items.mapLinks((l) => ({ ...l, lineStart: l.lineStart + 1 })),
        1
      );
      assert.strictEqual(
        items.mapLinks((l) => ({ ...l, lineStart: l.lineStart + 1 }), false),
        1
      );
      items.save();
      assert.strictEqual(items.get(id)!.link?.lineStart, 5);
      assert.strictEqual(rev(id), 1);
    });

    it("TypesRegistry.reassign raises the rev of each note it moves, once", () => {
      const { storage, items, typeId, rev } = memoryStore();
      const types = new TypesRegistry(storage);
      const target = types.add("Target").id;
      const moved = items.create({ typeId, title: "Moved" }).id;
      const stays = items.create({ typeId: target, title: "Stays" }).id;
      assert.strictEqual(types.reassign(typeId, target), 1);
      assert.strictEqual(rev(moved), 2);
      assert.strictEqual(rev(stays), 1);
    });

    it("ignores any rev a caller leaves on a note", () => {
      const { storage, items, typeId, rev } = memoryStore();
      const id = items.create({ typeId, title: "A" }).id;
      items.get(id)!.rev = 99;
      items.save();
      assert.strictEqual(rev(id), 1);
      const data = storage.getData();
      data.items.push(note(PUSHED, { typeId, rev: 42 }));
      storage.saveData(data);
      assert.strictEqual(rev(PUSHED), 1);
    });

    it("an increase past the largest safe integer refuses the write with WRITE_FAILED and saves nothing", () => {
      withDir((dir, file) => {
        const text = writeFile(file, dataWith(note(FULL, { title: "full", rev: MAX }), note(FREE)));
        const s = StorageService.forDir(dir);
        const items = new ItemsStore(s);
        assert.throws(
          () => items.update(FULL, { title: "Again" }),
          (e: unknown) =>
            e instanceof StorageError &&
            e.code === "WRITE_FAILED" &&
            e.message.startsWith("Not saved:") &&
            e.message.includes("Nothing was changed.") &&
            e.agentRefusal === REV_OVERFLOW_AGENT_REFUSAL
        );
        assert.strictEqual(fs.readFileSync(file, "utf8"), text);
        assert.strictEqual(items.get(FULL)!.title, "full");
        assert.strictEqual(items.get(FULL)!.rev, MAX);
        // Another note still saves; the full one keeps its value.
        items.update(FREE, { title: "Free 2" });
        assert.deepStrictEqual(
          readFile(file).items.map((it) => it.rev),
          [MAX, 2]
        );
      });
    });
  });

  describe("outside changes of the data file", () => {
    /** A note `N1` at rev 5 in this window, saved to disk. */
    function atRevFive(run: (s: StorageService, items: ItemsStore, file: string) => void): void {
      withDir((dir, file) => {
        writeFile(file, dataWith(note(N1, { link: linkAt(2) })));
        const s = StorageService.forDir(dir);
        const items = new ItemsStore(s);
        for (const title of ["b", "c", "d", "e"]) {
          items.update(N1, { title });
        }
        assert.strictEqual(items.get(N1)!.rev, 5);
        run(s, items, file);
      });
    }

    /** Writes the file as another tool would: `change` edits the stored note `N1`. Returns the text. */
    function editOutside(file: string, change: (n: MindStreamItem) => void): string {
      const data = readFile(file);
      change(data.items[0]);
      return writeFile(file, data);
    }

    const cases: [string, number, boolean, number][] = [
      ["a lower counter and other content: the window's rev + 1", 2, true, 6],
      ["an equal counter and other content: the window's rev + 1", 5, true, 6],
      ["a higher counter and other content: the file's rev", 9, true, 9],
      ["a lower counter and the same content: the window's rev", 2, false, 5],
      ["a higher counter and the same content: the file's rev", 8, false, 8],
    ];
    for (const [name, fileRev, changed, expected] of cases) {
      it(`${name}, reloaded twice, never saved`, () => {
        atRevFive((s, items, file) => {
          const text = editOutside(file, (n) => {
            n.rev = fileRev;
            if (changed) {
              n.title = "Outside";
            }
          });
          assert.strictEqual(s.reloadIfExternal(), true);
          assert.strictEqual(items.get(N1)!.rev, expected);
          assert.strictEqual(s.reloadIfExternal(), false);
          assert.strictEqual(items.get(N1)!.rev, expected);
          assert.strictEqual(fs.readFileSync(file, "utf8"), text, "a reload never saves");
        });
      });
    }

    it("a second outside change counts from the reconciled value; the next save writes it", () => {
      atRevFive((s, items, file) => {
        editOutside(file, (n) => {
          n.rev = 2;
          n.title = "One";
        });
        s.reloadIfExternal();
        editOutside(file, (n) => {
          n.rev = 2;
          n.title = "Two";
        });
        s.reloadIfExternal();
        assert.strictEqual(items.get(N1)!.rev, 7);
        items.create({ typeId: s.getData().types[0].id, title: "Unrelated" });
        assert.strictEqual(readFile(file).items[0].rev, 7);
      });
    });

    it("a note only in the file keeps its rev, and a note gone from the file is gone", () => {
      atRevFive((s, items, file) => {
        const data = readFile(file);
        data.items = [note(N2, { rev: 4 })];
        writeFile(file, data);
        s.reloadIfExternal();
        assert.strictEqual(items.get(N1), undefined);
        assert.strictEqual(items.get(N2)!.rev, 4);
      });
    });

    it("a failed save restores the reconciled values, not the raw file", () => {
      atRevFive((s, items, file) => {
        editOutside(file, (n) => {
          n.rev = 2;
          n.title = "Outside";
        });
        s.reloadIfExternal();
        fs.mkdirSync(`${file}.tmp`);
        assert.throws(
          () => items.update(N1, { title: "Mine" }),
          (e: unknown) => e instanceof StorageError && e.code === "WRITE_FAILED"
        );
        assert.strictEqual(items.get(N1)!.title, "Outside");
        assert.strictEqual(items.get(N1)!.rev, 6);
        fs.rmdirSync(`${file}.tmp`);
        items.update(N1, { title: "Mine" });
        assert.strictEqual(readFile(file).items[0].rev, 7);
      });
    });

    it("an outside link edit raises rev; link tracking in this window does not", () => {
      atRevFive((s, items, file) => {
        items.setLink(N1, linkAt(3, "changed"));
        assert.strictEqual(items.get(N1)!.rev, 5);
        editOutside(file, (n) => {
          n.link = { ...n.link!, lineStart: 9 };
        });
        s.reloadIfExternal();
        assert.strictEqual(items.get(N1)!.rev, 6);
        // The link's state alone is not content.
        editOutside(file, (n) => {
          n.link = { ...n.link!, state: "changed" };
        });
        s.reloadIfExternal();
        assert.strictEqual(items.get(N1)!.rev, 6);
      });
    });
  });

  describe("the comparison", () => {
    it("compares every visible field one by one, and only them", () => {
      const base = note("n", { description: "D", priority: "high", tasks: [{ title: "T", completed: false }], link: linkAt(2) });
      const differs: Partial<MindStreamItem>[] = [
        { title: "x" },
        { description: "x" },
        { typeId: "x" },
        { categoryId: "x" },
        { status: "completed" },
        { priority: "low" },
        { archived: true },
        { tasks: [{ title: "T", completed: true }] },
        { tasks: [{ title: "x", completed: false }] },
        { tasks: [] },
      ];
      for (const over of differs) {
        assert.strictEqual(sameVisibleContent(base, { ...base, ...over }, false), false, JSON.stringify(over));
        assert.strictEqual(sameNoteContent(base, { ...base, ...over }), false, JSON.stringify(over));
      }
      const same: Partial<MindStreamItem>[] = [{ rev: 9 }, { updatedAt: "x", createdAt: "x", completedAt: "x", archivedAt: "x" }, { link: linkAt(2, "changed") }];
      for (const over of same) {
        assert.strictEqual(sameVisibleContent(base, { ...base, ...over }, true), true, JSON.stringify(over));
      }
      const moved = { ...base, link: linkAt(3) };
      assert.strictEqual(sameVisibleContent(base, moved, false), true);
      assert.strictEqual(sameVisibleContent(base, moved, true), false);
      assert.strictEqual(sameNoteContent(base, moved), false);
      assert.strictEqual(sameVisibleContent(base, { ...base, link: undefined }, true), false);
    });

    it("reads an absent value as the empty one, as the screen does", () => {
      const bare = note("n");
      const empty = note("n", { description: "", tasks: [], priority: undefined });
      assert.strictEqual(sameVisibleContent(bare, empty, true), true);
      const open = note("n", { link: { ...linkAt(4), lineEnd: undefined } });
      assert.strictEqual(sameVisibleContent(open, note("n", { link: { ...linkAt(4), lineEnd: 4 } }), true), true);
    });

    it("assignRevs changes nothing when one note cannot rise", () => {
      const saved = snapshotNotes([note("a", { rev: 3 }), note("b", { rev: MAX })]);
      const next = [note("a", { title: "x", rev: 3 }), note("b", { title: "y", rev: MAX })];
      assert.strictEqual(assignRevs(saved, next, false), next[1]);
      assert.deepStrictEqual(
        next.map((n) => n.rev),
        [3, MAX]
      );
    });

    it("the saved copy is not reached by later in-place edits", () => {
      const live = note("a", { tasks: [{ title: "T", completed: false }], link: linkAt(2) });
      const saved = snapshotNotes([live]);
      live.tasks![0].completed = true;
      live.link!.lineStart = 7;
      assert.strictEqual(assignRevs(saved, [live], true), undefined);
      assert.strictEqual(live.rev, 2);
    });

    it("a reload where + 1 would pass the largest safe integer keeps the greater value", () => {
      const loaded = [note("a", { title: "outside", rev: 4 })];
      reconcileRevs([note("a", { rev: MAX })], loaded);
      assert.strictEqual(loaded[0].rev, MAX);
    });
  });
});
