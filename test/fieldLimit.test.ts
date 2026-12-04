/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";

// media/fieldLimit.js is a side-effect-free browser script that exports its
// helpers for Node-based tests through a guarded `module.exports` block.
const FieldLimit = require("../media/fieldLimit.js") as {
  parseMax(value: unknown): number;
  lengthOf(value: unknown): number;
  isOver(value: unknown, max: number): boolean;
  shouldShow(value: unknown, max: number): boolean;
  counterText(value: unknown, max: number): string;
  describe(value: unknown, max: number): { visible: boolean; text: string; over: boolean };
};

describe("FieldLimit.parseMax", () => {
  it("reads a positive whole number, and 0 for anything else", () => {
    assert.strictEqual(FieldLimit.parseMax("300"), 300);
    assert.strictEqual(FieldLimit.parseMax(50000), 50000);
    for (const bad of [undefined, null, "", "abc", "0", "-5", "1.5", NaN]) {
      assert.strictEqual(FieldLimit.parseMax(bad), 0, String(bad));
    }
  });
});

describe("FieldLimit.lengthOf", () => {
  it("counts characters and reads a missing value as empty", () => {
    assert.strictEqual(FieldLimit.lengthOf("abc"), 3);
    assert.strictEqual(FieldLimit.lengthOf(""), 0);
    assert.strictEqual(FieldLimit.lengthOf(undefined), 0);
    assert.strictEqual(FieldLimit.lengthOf(null), 0);
  });

  it("counts like the host does (UTF-16 length), so both sides agree on the limit", () => {
    assert.strictEqual(FieldLimit.lengthOf("😀"), "😀".length);
    assert.strictEqual(FieldLimit.lengthOf("مرحبا"), 5);
  });
});

describe("FieldLimit.isOver", () => {
  it("is over only when the text is longer than the limit", () => {
    assert.strictEqual(FieldLimit.isOver("a".repeat(300), 300), false);
    assert.strictEqual(FieldLimit.isOver("a".repeat(301), 300), true);
  });

  it("never counts as over without a limit", () => {
    assert.strictEqual(FieldLimit.isOver("a".repeat(10), 0), false);
  });
});

describe("FieldLimit.shouldShow", () => {
  it("hides the counter below 80% of the limit and shows it from there", () => {
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(239), 300), false);
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(240), 300), true);
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(300), 300), true);
  });

  it("rounds the threshold up, so a limit that does not divide evenly never shows early", () => {
    // 80% of 7 is 5.6: the counter shows from 6 characters.
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(5), 7), false);
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(6), 7), true);
  });

  it("always shows over the limit", () => {
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(301), 300), true);
  });

  it("stays hidden for an empty field and without a limit", () => {
    assert.strictEqual(FieldLimit.shouldShow("", 300), false);
    assert.strictEqual(FieldLimit.shouldShow("a".repeat(50), 0), false);
  });
});

describe("FieldLimit.counterText", () => {
  it("writes the length and the limit with thousands separators", () => {
    assert.strictEqual(FieldLimit.counterText("a".repeat(240), 300), "240 / 300");
    assert.strictEqual(FieldLimit.counterText("a".repeat(1234), 50000), "1,234 / 50,000");
  });
});

describe("FieldLimit.describe", () => {
  it("is hidden and empty far from the limit", () => {
    assert.deepStrictEqual(FieldLimit.describe("short", 300), { visible: false, text: "5 / 300", over: false });
  });

  it("is visible near the limit, and not yet an error", () => {
    assert.deepStrictEqual(FieldLimit.describe("a".repeat(280), 300), { visible: true, text: "280 / 300", over: false });
  });

  it("is an error over the limit", () => {
    assert.deepStrictEqual(FieldLimit.describe("a".repeat(301), 300), { visible: true, text: "301 / 300", over: true });
  });

  it("is hidden, empty, and never an error without a limit", () => {
    assert.deepStrictEqual(FieldLimit.describe("a".repeat(500), 0), { visible: false, text: "", over: false });
  });
});
