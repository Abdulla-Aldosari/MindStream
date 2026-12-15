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
  ID_ALPHABET,
  ID_LENGTH,
  RandomSymbol,
  checkCharacter,
  foldIdCase,
  idFault,
  newId,
  newIds,
  newWorkspaceId,
  takenCategoryIds,
  takenNoteIds,
  takenTypeIds,
  withCheckCharacter,
} from "../src/ids";
import { GENERAL_CATEGORY_ID, MindStreamData, MindStreamItem } from "../src/models";
import { DEFAULT_TYPES, createEmptyData, normalizeData, parseDataText, StorageService } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { InMemoryStorage } from "./helpers";

/** A random source that returns the alphabet positions of `text`, in order, then fails. */
function scripted(text: string): RandomSymbol {
  const symbols = [...text].map((ch) => ID_ALPHABET.indexOf(ch));
  let i = 0;
  return () => {
    if (i >= symbols.length) {
      throw new Error("scripted random ran out");
    }
    return symbols[i++];
  };
}

/** A seeded generator, so a failure can be repeated. */
function seededIds(count: number): string[] {
  let state = 0x2545f491;
  const random: RandomSymbol = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % 32;
  };
  return Array.from({ length: count }, () => newId(new Set(), random));
}

function replaceAt(id: string, pos: number, ch: string): string {
  return `${id.slice(0, pos)}${ch}${id.slice(pos + 1)}`;
}

const ID_SHAPE = /^[0-9a-hjkmnp-tv-z]{8}$/;

describe("ids: the check character (I2)", () => {
  it("matches the three worked vectors", () => {
    assert.strictEqual(withCheckCharacter("k7m2qx0"), "k7m2qx0m");
    assert.strictEqual(withCheckCharacter("k7m2qxd"), "k7m2qxde");
    assert.strictEqual(withCheckCharacter("t3a9kf0"), "t3a9kf0k");
  });

  it("makes the built-in category id 00000012 a valid id", () => {
    assert.strictEqual(GENERAL_CATEGORY_ID, "00000012");
    assert.strictEqual(checkCharacter("0000001"), "2");
    assert.strictEqual(idFault(GENERAL_CATEGORY_ID), undefined);
  });

  it("uses 32 distinct characters without i, l, o and u", () => {
    assert.strictEqual(new Set(ID_ALPHABET).size, 32);
    for (const ch of "ilou") {
      assert.ok(!ID_ALPHABET.includes(ch), ch);
    }
  });

  it("refuses to compute a check of anything but seven alphabet characters", () => {
    assert.throws(() => checkCharacter("k7m2qx"));
    assert.throws(() => checkCharacter("k7m2ox0"));
  });

  const bases = ["k7m2qx0m", "k7m2qxde", "t3a9kf0k", GENERAL_CATEGORY_ID, ...seededIds(300)];

  it("detects every one-character change at all 8 positions", () => {
    let checked = 0;
    for (const id of bases) {
      for (let pos = 0; pos < ID_LENGTH; pos++) {
        for (const ch of ID_ALPHABET) {
          if (ch === id[pos]) {
            continue;
          }
          assert.strictEqual(idFault(replaceAt(id, pos, ch)), "check", `${id} at ${pos} -> ${ch}`);
          checked++;
        }
      }
    }
    assert.strictEqual(checked, bases.length * ID_LENGTH * 31);
  });

  it("detects every exchange of two different characters, at any distance, the check position included", () => {
    let checked = 0;
    for (const id of bases) {
      for (let a = 0; a < ID_LENGTH; a++) {
        for (let b = a + 1; b < ID_LENGTH; b++) {
          if (id[a] === id[b]) {
            continue;
          }
          const swapped = replaceAt(replaceAt(id, a, id[b]), b, id[a]);
          assert.strictEqual(idFault(swapped), "check", `${id} swap ${a},${b}`);
          checked++;
        }
      }
    }
    assert.ok(checked > bases.length * 20);
  });

  it("lets exactly 1 in 31 two-character slips pass, for every pair of positions (exhaustive)", () => {
    // The check is linear, so the result does not depend on the id the slip starts from.
    const id = "k7m2qx0m";
    for (let a = 0; a < ID_LENGTH; a++) {
      for (let b = a + 1; b < ID_LENGTH; b++) {
        let passed = 0;
        let total = 0;
        for (const ca of ID_ALPHABET) {
          for (const cb of ID_ALPHABET) {
            if (ca === id[a] || cb === id[b]) {
              continue;
            }
            total++;
            if (idFault(replaceAt(replaceAt(id, a, ca), b, cb)) === undefined) {
              passed++;
            }
          }
        }
        assert.strictEqual(total, 961);
        assert.strictEqual(passed, 31, `positions ${a},${b}`);
      }
    }
  });
});

describe("ids: idFault order (fixtures of each failure kind)", () => {
  it("names a character outside the alphabet first", () => {
    assert.strictEqual(idFault("k7m2oxa0"), "alphabet");
    assert.strictEqual(idFault("k7m2o"), "alphabet");
    // Stored ids are checked as written: upper case is outside the alphabet.
    assert.strictEqual(idFault("K7M2QX0M"), "alphabet");
    assert.strictEqual(idFault("general"), "alphabet");
    assert.strictEqual(idFault("6f1c2d9a-0b7e-4c43-9a51-2f0d8e7c1b3a"), "alphabet");
  });

  it("then a length other than 8", () => {
    assert.strictEqual(idFault("k7m2qx"), "length");
    assert.strictEqual(idFault(""), "length");
    assert.strictEqual(idFault("k7m2qx0m0"), "length");
  });

  it("then a failed check", () => {
    assert.strictEqual(idFault("k7m2qx0n"), "check");
    assert.strictEqual(idFault("k7m2qx0m"), undefined);
  });
});

describe("ids: foldIdCase (I3)", () => {
  it("lowers ASCII A-Z only", () => {
    assert.strictEqual(foldIdCase("K7M2QX0M"), "k7m2qx0m");
    assert.strictEqual(foldIdCase("k7M2qX0m"), "k7m2qx0m");
  });

  it("changes nothing else: no trimming, no look-alike mapping, no quote removal, no other case", () => {
    assert.strictEqual(foldIdCase(" k7m2qx0m "), " k7m2qx0m ");
    assert.strictEqual(foldIdCase("k7m2qxOm"), "k7m2qxom");
    assert.strictEqual(foldIdCase('"k7m2qx0m"'), '"k7m2qx0m"');
    assert.strictEqual(foldIdCase("İÄＫ"), "İÄＫ");
    assert.strictEqual(foldIdCase("all"), "all");
  });
});

describe("ids: generation (I1, I4, I7, I8)", () => {
  it("makes 8 lower-case alphabet characters with a valid check", () => {
    for (let i = 0; i < 500; i++) {
      const id = newId(new Set());
      assert.match(id, ID_SHAPE);
      assert.strictEqual(idFault(id), undefined, id);
    }
  });

  it("draws again while the id is taken, and never adds to the taken set", () => {
    const taken = new Set(["k7m2qx0m"]);
    assert.strictEqual(newId(taken, scripted("k7m2qx0t3a9kf0")), "t3a9kf0k");
    assert.deepStrictEqual([...taken], ["k7m2qx0m"]);
  });

  it("keeps a batch distinct from the taken ids and from itself", () => {
    const taken = new Set(["k7m2qx0m"]);
    // The second draw repeats the first id of the batch, the first repeats a taken id.
    const ids = newIds(2, taken, scripted("k7m2qx0t3a9kf0t3a9kf0k7m2qxd"));
    assert.deepStrictEqual(ids, ["t3a9kf0k", "k7m2qxde"]);
  });

  it("makes a workspaceID of 8 alphabet characters, with no check character", () => {
    assert.strictEqual(newWorkspaceId(scripted("p8x2m4ka")), "p8x2m4ka");
    for (let i = 0; i < 200; i++) {
      assert.match(newWorkspaceId(), ID_SHAPE);
    }
  });

  describe("taken ids, per kind", () => {
    const note = (id: string, typeId: string, categoryId: string, archived = false): MindStreamItem => ({
      id,
      typeId,
      categoryId,
      title: id,
      status: "pending",
      archived,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      rev: 1,
    });
    const data: Pick<MindStreamData, "items" | "types" | "categories"> = {
      items: [note("k7m2qx0m", "t3a9kf0k", GENERAL_CATEGORY_ID), note("k7m2qxde", "gonetype", "gonecat0", true)],
      types: [{ id: "t3a9kf0k", label: "Task", createdAt: "x" }],
      categories: [
        { id: GENERAL_CATEGORY_ID, label: "General", isDefault: true, order: 0, createdAt: "x" },
        { id: "c0000002", label: "Work", defaultTypeId: "deftype0", createdAt: "x" },
      ],
    };

    it("notes: every note id, archived notes included", () => {
      assert.deepStrictEqual([...takenNoteIds(data)].sort(), ["k7m2qx0m", "k7m2qxde"]);
    });

    it("types: type ids, the typeId of every note (dangling too) and every defaultTypeId", () => {
      assert.deepStrictEqual([...takenTypeIds(data)].sort(), ["deftype0", "gonetype", "t3a9kf0k"]);
    });

    it("categories: category ids and the categoryId of every note (dangling too)", () => {
      assert.deepStrictEqual([...takenCategoryIds(data)].sort(), [GENERAL_CATEGORY_ID, "c0000002", "gonecat0"].sort());
    });

    it("is per kind: an id taken by a note is free for a type", () => {
      assert.strictEqual(newId(takenTypeIds(data), scripted("k7m2qx0")), "k7m2qx0m");
      assert.strictEqual(newId(takenNoteIds(data), scripted("k7m2qx0t3a9kf0")), "t3a9kf0k");
    });

    it("ignores values that are not text", () => {
      const odd = { items: [{ ...note("k7m2qx0m", "t3a9kf0k", "c0000002"), typeId: 7 as unknown as string }] };
      assert.deepStrictEqual([...takenTypeIds(odd)], []);
    });
  });

  it("gives new notes, types, categories and restored default types valid, distinct ids", () => {
    const storage = new InMemoryStorage(createEmptyData());
    const types = new TypesRegistry(storage);
    for (const t of storage.getData().types.slice(1)) {
      types.remove(t.id);
    }
    const restored = types.restoreDefaults();
    assert.strictEqual(restored.length, DEFAULT_TYPES.length - 1);
    const typeId = types.add("Mine").id;
    const categoryId = new CategoriesRegistry(storage).add("Work").id;
    const noteId = new ItemsStore(storage).create({ typeId, categoryId, title: "N" }).id;
    const data = storage.getData();
    const ids = [...data.types.map((t) => t.id), ...data.categories.map((c) => c.id), noteId];
    for (const id of ids) {
      assert.strictEqual(idFault(id), undefined, id);
    }
    assert.strictEqual(new Set(data.types.map((t) => t.id)).size, data.types.length);
    assert.strictEqual(new Set(data.categories.map((c) => c.id)).size, data.categories.length);
  });
});

describe("ids: workspaceID in the data", () => {
  it("is created in memory by createEmptyData and by normalizeData when missing, and opens the file after version", () => {
    assert.match(createEmptyData().workspaceID, ID_SHAPE);
    const data = normalizeData({ types: [], items: [], version: 1 });
    assert.match(data.workspaceID, ID_SHAPE);
    assert.deepStrictEqual(Object.keys(data).slice(0, 2), ["version", "workspaceID"]);
  });

  it("keeps a present value as written", () => {
    assert.strictEqual(normalizeData({ version: 1, workspaceID: "p8x2m4ka" }).workspaceID, "p8x2m4ka");
  });

  it("is reported as stored only when the file text holds it", () => {
    const without = parseDataText(JSON.stringify({ version: 1, items: [] }));
    const withId = parseDataText(JSON.stringify({ version: 1, workspaceID: "p8x2m4ka", items: [] }));
    assert.ok("data" in without && "data" in withId);
    assert.strictEqual(without.workspaceIdStored, false);
    assert.strictEqual(withId.workspaceIdStored, true);
    const empty = parseDataText(null);
    assert.ok("data" in empty);
    assert.strictEqual(empty.workspaceIdStored, false);
  });

  it("gives default types ids that avoid the type ids the notes and categories still carry", () => {
    const data = normalizeData({
      version: 1,
      types: [],
      categories: [{ id: GENERAL_CATEGORY_ID, label: "General", defaultTypeId: "deftype0", createdAt: "x" }],
      items: [{ id: "k7m2qx0m", typeId: "gonetype", categoryId: GENERAL_CATEGORY_ID }],
    });
    assert.strictEqual(data.types.length, DEFAULT_TYPES.length);
    assert.strictEqual(new Set(data.types.map((t) => t.id)).size, DEFAULT_TYPES.length);
    for (const t of data.types) {
      assert.strictEqual(idFault(t.id), undefined, t.id);
    }
  });

  describe("on disk", () => {
    let dir: string;
    let file: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-ids-test-"));
      file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const oldText = `${JSON.stringify({ version: 1, types: [{ id: "t3a9kf0k", label: "Task", createdAt: "x" }], categories: [], items: [] }, null, 2)}`;

    it("a load or a reload never saves it; the first save writes the id held in memory", () => {
      fs.writeFileSync(file, oldText, "utf8");
      const storage = StorageService.forDir(dir);
      const inMemory = storage.getData().workspaceID;
      assert.match(inMemory, ID_SHAPE);
      assert.strictEqual(storage.isWorkspaceIdStored(), false);
      assert.strictEqual(fs.readFileSync(file, "utf8"), oldText);

      const changed = oldText.replace('"Task"', '"Tasks"');
      fs.writeFileSync(file, changed, "utf8");
      assert.strictEqual(storage.reloadIfExternal(), true);
      assert.strictEqual(fs.readFileSync(file, "utf8"), changed);
      assert.strictEqual(storage.isWorkspaceIdStored(), false);

      const id = storage.getData().workspaceID;
      storage.saveData(storage.getData());
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as MindStreamData;
      assert.strictEqual(saved.workspaceID, id);
      assert.deepStrictEqual(Object.keys(saved).slice(0, 2), ["version", "workspaceID"]);
      assert.strictEqual(storage.isWorkspaceIdStored(), true);

      // Read back by a new instance, the stored id stays.
      const again = StorageService.forDir(dir);
      assert.strictEqual(again.getData().workspaceID, id);
      assert.strictEqual(again.isWorkspaceIdStored(), true);
    });

    it("counts as not stored once the file is deleted", () => {
      fs.writeFileSync(file, JSON.stringify({ version: 1, workspaceID: "p8x2m4ka" }), "utf8");
      const storage = StorageService.forDir(dir);
      assert.strictEqual(storage.isWorkspaceIdStored(), true);
      fs.rmSync(file);
      storage.reloadIfExternal();
      assert.strictEqual(storage.isWorkspaceIdStored(), false);
      assert.strictEqual(storage.getData().workspaceID, "p8x2m4ka");
    });

    it("two windows on one folder end with one workspaceID: a write reloads first and keeps the id saved by the other", () => {
      fs.writeFileSync(file, oldText, "utf8");
      const windowA = StorageService.forDir(dir);
      const windowB = StorageService.forDir(dir);
      assert.notStrictEqual(windowA.getData().workspaceID, windowB.getData().workspaceID);

      windowA.saveData(windowA.getData());
      const saved = windowA.getData().workspaceID;
      // Every write of window B starts with reloadIfExternal (NotesService.beginWrite).
      assert.strictEqual(windowB.reloadIfExternal(), true);
      assert.strictEqual(windowB.getData().workspaceID, saved);
      assert.strictEqual(windowB.isWorkspaceIdStored(), true);
      windowB.saveData(windowB.getData());
      assert.strictEqual((JSON.parse(fs.readFileSync(file, "utf8")) as MindStreamData).workspaceID, saved);
    });

    it("a new project (no file) writes nothing until its first save", () => {
      fs.rmSync(path.dirname(file), { recursive: true });
      const storage = StorageService.forDir(dir);
      assert.strictEqual(storage.isWorkspaceIdStored(), false);
      assert.strictEqual(fs.existsSync(file), false);
    });
  });
});
