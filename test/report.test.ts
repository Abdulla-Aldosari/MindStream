/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { createEmptyData } from "../src/storage";
import { ItemsStore } from "../src/itemsStore";
import { buildWeeklyReport, formatDate } from "../src/report";
import { withCheckCharacter } from "../src/ids";
import { InMemoryStorage } from "./helpers";

describe("formatDate", () => {
  it("formats a valid ISO timestamp as YYYY-MM-DD", () => {
    assert.strictEqual(formatDate("2020-03-05T12:00:00.000Z"), "2020-03-05");
  });

  it("returns the original string for invalid input", () => {
    assert.strictEqual(formatDate("not-a-date"), "not-a-date");
  });
});

describe("buildWeeklyReport", () => {
  const typeId = withCheckCharacter("type001");

  function makeStore(): ItemsStore {
    return new ItemsStore(new InMemoryStorage(createEmptyData()));
  }

  it("counts created, completed, in-progress and archived within the injected week", () => {
    const items = makeStore();
    const now = new Date();

    items.create({ typeId, title: "New" });
    const completedNow = items.create({ typeId, title: "Completed" });
    items.changeStatus(completedNow.id, "completed");
    const inProg = items.create({ typeId, title: "WIP" });
    items.changeStatus(inProg.id, "in-progress");
    const archNow = items.create({ typeId, title: "Arch" });
    items.setArchived(archNow.id, true);

    // Item created long ago must be excluded from this-week counts.
    const oldItem = items.create({ typeId, title: "Old" });
    oldItem.createdAt = "2000-01-01T00:00:00.000Z";

    const report = buildWeeklyReport(items, now);

    assert.strictEqual(report.createdCount, 4);
    assert.strictEqual(report.completedCount, 1);
    assert.strictEqual(report.inProgressCount, 1);
    assert.strictEqual(report.archivedCount, 1);
    assert.strictEqual(report.weekLabel, formatDate(now.toISOString()));
  });

  it("excludes items completed before the week", () => {
    const items = makeStore();
    const now = new Date();

    const oldCompleted = items.create({ typeId, title: "Old completed" });
    items.changeStatus(oldCompleted.id, "completed");
    const stored = items.get(oldCompleted.id)!;
    stored.completedAt = "2000-01-01T00:00:00.000Z";

    const report = buildWeeklyReport(items, now);
    assert.strictEqual(report.completedCount, 0);
  });
});
