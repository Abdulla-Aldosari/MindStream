/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { STATUS_LABEL, buildMarkdownExport, buildWeeklyReportText, validateImportData } from "../src/export";
import { buildWeeklyReport } from "../src/report";
import { DATA_VERSION, GENERAL_CATEGORY_ID, MINDSTREAM_STATUSES, STATUS_LABEL as MODEL_STATUS_LABEL } from "../src/models";
import { withCheckCharacter } from "../src/ids";
import { InMemoryStorage } from "./helpers";

describe("STATUS_LABEL", () => {
  it("maps every status to a readable label", () => {
    assert.deepStrictEqual(STATUS_LABEL, {
      pending: "Pending",
      "in-progress": "In Progress",
      completed: "Completed",
      canceled: "Canceled",
    });
  });

  it("is the same object the sidebar uses, with one label per status", () => {
    assert.strictEqual(STATUS_LABEL, MODEL_STATUS_LABEL);
    assert.deepStrictEqual(Object.keys(STATUS_LABEL), [...MINDSTREAM_STATUSES]);
  });

  it("each label reads like its status id", () => {
    for (const status of MINDSTREAM_STATUSES) {
      assert.strictEqual(STATUS_LABEL[status].toLowerCase().replace(" ", "-"), status);
    }
  });
});

describe("buildMarkdownExport", () => {
  function setup() {
    const storage = new InMemoryStorage(createEmptyData());
    const items = new ItemsStore(storage);
    const types = new TypesRegistry(storage);
    const categories = new CategoriesRegistry(storage);
    return { storage, items, types, categories };
  }

  it("returns only the header for an empty store", () => {
    const { items, types, categories } = setup();
    assert.deepStrictEqual(buildMarkdownExport(items, types, categories), ["# MindStream Notes", ""]);
  });

  it("renders type, status, category, created date and archived flag", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Bug").id;
    const item = items.create({ typeId, title: "Fix crash", categoryId: GENERAL_CATEGORY_ID });
    item.createdAt = "2020-01-02T00:00:00.000Z";
    items.setArchived(item.id, true);

    const text = buildMarkdownExport(items, types, categories).join("\n");
    assert.ok(text.includes("## [Bug] Fix crash"));
    assert.ok(text.includes("- Status: Pending"));
    assert.ok(text.includes("- Category: General"));
    assert.ok(text.includes("- Created: 2020-01-02"));
    assert.ok(text.includes("- Archived"));
  });

  it("includes the completed line and description when present", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Fix").id;
    const item = items.create({ typeId, title: "Task", description: "Details here" });
    items.changeStatus(item.id, "completed");

    const text = buildMarkdownExport(items, types, categories).join("\n");
    assert.ok(text.includes("- Status: Completed"));
    assert.ok(text.includes("- Completed: "));
    assert.ok(text.includes("Details here"));
  });

  it("renders the canceled status and its date, without a completed line", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Idea").id;
    const item = items.create({ typeId, title: "Dropped" });
    items.changeStatus(item.id, "canceled");

    const text = buildMarkdownExport(items, types, categories).join("\n");
    assert.ok(text.includes("- Status: Canceled"));
    assert.ok(text.includes("- Canceled: "));
    assert.ok(!text.includes("- Completed: "));
  });

  it("renders the tasks of a task group as a checklist, in order", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Plan").id;
    items.create({
      typeId,
      title: "Release",
      tasks: [
        { title: "Write notes", completed: true },
        { title: "Tag", completed: false },
      ],
    });
    const lines = buildMarkdownExport(items, types, categories);
    const first = lines.indexOf("- [x] Write notes");
    assert.ok(first > 0);
    assert.strictEqual(lines[first + 1], "- [ ] Tag");
  });

  describe("space between notes", () => {
    const SPACER = "\u3164";

    function three() {
      const { items, types, categories } = setup();
      const typeId = types.add("Bug").id;
      items.create({ typeId, title: "One" });
      items.create({ typeId, title: "Two" });
      items.create({ typeId, title: "Three" });
      return { items, types, categories };
    }

    it("writes no space for a single note", () => {
      const { items, types, categories } = setup();
      items.create({ typeId: types.add("Bug").id, title: "Only" });
      assert.ok(!buildMarkdownExport(items, types, categories).join("\n").includes(SPACER));
    });

    it("writes three empty paragraphs before every note except the first", () => {
      const { items, types, categories } = three();
      const lines = buildMarkdownExport(items, types, categories);
      const titles = lines.map((l, i) => (l.startsWith("## [") ? i : -1)).filter((i) => i >= 0);
      assert.strictEqual(titles.length, 3);
      assert.ok(!lines.slice(0, titles[0]).includes(SPACER));
      for (const at of titles.slice(1)) {
        assert.deepStrictEqual(lines.slice(at - 6, at), [SPACER, "", SPACER, "", SPACER, ""]);
      }
      assert.strictEqual(lines.filter((l) => l === SPACER).length, 6);
    });

    it("keeps a blank line between the divider and the first space, so it never becomes a heading", () => {
      const { items, types, categories } = three();
      const lines = buildMarkdownExport(items, types, categories);
      const first = lines.indexOf(SPACER);
      assert.strictEqual(lines[first - 1], "");
      assert.strictEqual(lines[first - 2], "---");
    });

    it("writes the space only between the notes it is given", () => {
      const { items, types, categories } = three();
      const [a, , c] = items.list(true);
      const lines = buildMarkdownExport(items, types, categories, { notes: [a, c] });
      assert.strictEqual(lines.filter((l) => l.startsWith("## [")).length, 2);
      assert.strictEqual(lines.filter((l) => l === SPACER).length, 3);
    });
  });

  it("exports only the notes it is given, in that order", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Bug").id;
    const a = items.create({ typeId, title: "A" });
    items.create({ typeId, title: "B" });
    const c = items.create({ typeId, title: "C" });
    const text = buildMarkdownExport(items, types, categories, { notes: [c, a] }).join("\n");
    assert.ok(text.indexOf("] C") < text.indexOf("] A"));
    assert.ok(!text.includes("] B"));
  });

  it("writes a description and a task list exactly as stored, even one that starts with a heading or leaves a fence open", () => {
    const { items, types, categories } = setup();
    const typeId = types.add("Plan").id;
    const description = "# Side effects to check:\n\n- one\ntwo\n```\nunclosed";
    items.create({ typeId, title: "Plan", description, tasks: [{ title: "Step", completed: false }] });
    const lines = buildMarkdownExport(items, types, categories);
    assert.ok(lines.includes(description));
    assert.ok(lines.includes("- [ ] Step"));
  });

  it("never changes the text of a title, a description, or a task, even when a preview would hide it", () => {
    const { items, types, categories } = setup();
    const description = "<type>(<scope>): one\ntwo\ntext\n---\nC:\\Users\\dev\\(old) folder\\";
    items.create({ typeId: types.add("Idea").id, title: "Format <type>: <subject>", description, tasks: [{ title: "Show <scope>", completed: false }] });
    const lines = buildMarkdownExport(items, types, categories);
    assert.ok(lines.includes("## [Idea] Format <type>: <subject>"));
    assert.ok(lines.includes(description));
    assert.ok(lines.includes("- [ ] Show <scope>"));
    assert.ok(!lines.join("\n").includes("<!--"));
  });
});

describe("buildWeeklyReportText", () => {
  const typeId = withCheckCharacter("type001");

  function makeItems(): ItemsStore {
    return new ItemsStore(new InMemoryStorage(createEmptyData()));
  }

  it("renders the summary and both lists when populated", () => {
    const items = makeItems();
    const completed = items.create({ typeId, title: "Shipped" });
    items.changeStatus(completed.id, "completed");
    const wip = items.create({ typeId, title: "WIP" });
    items.changeStatus(wip.id, "in-progress");

    const report = buildWeeklyReport(items, new Date());
    const text = buildWeeklyReportText(report).join("\n");

    assert.ok(text.includes(`Week of ${report.weekLabel}`));
    assert.ok(text.includes(`Created this week:   ${report.createdCount} notes`));
    assert.ok(text.includes("Completed:"));
    assert.ok(text.includes("- Shipped"));
    assert.ok(text.includes("In progress:"));
    assert.ok(text.includes("- WIP"));
  });

  it("omits the lists when empty", () => {
    const items = makeItems();
    const report = buildWeeklyReport(items, new Date());
    const text = buildWeeklyReportText(report).join("\n");
    assert.ok(!text.includes("Completed:"));
    assert.ok(!text.includes("In progress:"));
  });
});

describe("validateImportData", () => {
  const entry = { id: withCheckCharacter("entry01"), label: "X" };
  const item = { id: withCheckCharacter("n00000a"), typeId: entry.id, categoryId: GENERAL_CATEGORY_ID, title: "A", status: "pending" };

  it("accepts a data file, including one without notes", () => {
    assert.deepStrictEqual(validateImportData(createEmptyData()), { ok: true });
    assert.deepStrictEqual(validateImportData({ types: [entry], categories: [entry], items: [item] }), { ok: true });
  });

  it("rejects JSON that is not a data object", () => {
    for (const raw of [null, 42, "text", [], [item]]) {
      assert.strictEqual(validateImportData(raw).ok, false, JSON.stringify(raw));
    }
  });

  it("rejects a file exported by a newer version and says to update first", () => {
    const result = validateImportData({ version: DATA_VERSION + 1, types: [entry], categories: [entry], items: [item] });
    assert.strictEqual(result.ok, false);
    assert.ok(!result.ok && result.reason.includes(`data version ${DATA_VERSION + 1}`));
    assert.ok(!result.ok && result.reason.includes("Update MindStream first"));
    assert.deepStrictEqual(validateImportData({ version: DATA_VERSION, types: [entry], categories: [entry], items: [item] }), { ok: true });
  });

  it("rejects an unrelated JSON file such as VS Code settings", () => {
    const result = validateImportData({ "editor.fontSize": 14, "files.autoSave": "afterDelay" });
    assert.strictEqual(result.ok, false);
  });

  it("rejects a file missing one of the lists", () => {
    const result = validateImportData({ types: [], categories: [] });
    assert.deepStrictEqual(result, { ok: false, reason: 'it has no "items" list' });
  });

  it("rejects the whole file when one entry is malformed", () => {
    const noType = { id: withCheckCharacter("n00000b"), categoryId: GENERAL_CATEGORY_ID, title: "No type", status: "pending" };
    const result = validateImportData({ types: [entry], categories: [entry], items: [item, noType] });
    assert.strictEqual(result.ok, false);
    assert.ok(!result.ok && result.reason.includes(`note 2 in "items" (ID "${noType.id}"), field "typeId"`), JSON.stringify(result));
  });
});
