/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { CodeExcerpt, MAX_EXCERPT_LINES, MAX_EXCERPT_LINE_CHARS, buildExcerpt } from "../src/mcp/noteView";

/** Accepts every excerpt: only the caps apply. */
const always = () => true;
/** Accepts an excerpt whose JSON takes at most `bytes` bytes. */
const within = (bytes: number) => (excerpt: CodeExcerpt) => Buffer.byteLength(JSON.stringify(excerpt), "utf8") <= bytes;

describe("buildExcerpt", () => {
  const file = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
  const lineNumbers = (excerpt: CodeExcerpt | null) => excerpt!.lines.map((l) => l.line);

  it("returns the linked lines with context on each side, numbered from 1, with nothing left out", () => {
    const excerpt = buildExcerpt(file, { filePath: "f", lineStart: 5, lineEnd: 6, state: "ok" }, 2, always);
    assert.deepStrictEqual(lineNumbers(excerpt), [3, 4, 5, 6, 7, 8]);
    assert.deepStrictEqual(excerpt!.lines[0], { line: 3, text: "line 3" });
    assert.strictEqual("linesLeftOut" in excerpt!, false);
  });

  it("stops at the start and the end of the file", () => {
    assert.deepStrictEqual(lineNumbers(buildExcerpt(file, { filePath: "f", lineStart: 1, state: "ok" }, 2, always)), [1, 2, 3]);
    assert.deepStrictEqual(lineNumbers(buildExcerpt(file, { filePath: "f", lineStart: 10, state: "ok" }, 2, always)), [8, 9, 10]);
  });

  it("returns only the linked lines without context", () => {
    assert.deepStrictEqual(lineNumbers(buildExcerpt(file, { filePath: "f", lineStart: 4, lineEnd: 5, state: "ok" }, 0, always)), [4, 5]);
  });

  it("returns null when the link points past the end of the file", () => {
    assert.strictEqual(buildExcerpt(file, { filePath: "f", lineStart: 50, state: "changed" }, 3, always), null);
  });

  it("caps the number of lines and counts the rest as left out", () => {
    const big = Array.from({ length: 500 }, (_, i) => `l${i + 1}`);
    const excerpt = buildExcerpt(big, { filePath: "f", lineStart: 1, lineEnd: 400, state: "ok" }, 0, always)!;
    assert.strictEqual(excerpt.lines.length, MAX_EXCERPT_LINES);
    assert.strictEqual(excerpt.linesLeftOut, 400 - MAX_EXCERPT_LINES);
  });

  it("cuts a very long line at the cap and marks it as cut", () => {
    const excerpt = buildExcerpt(["x".repeat(MAX_EXCERPT_LINE_CHARS + 500)], { filePath: "f", lineStart: 1, state: "ok" }, 0, always)!;
    assert.strictEqual(excerpt.lines[0].text.length, MAX_EXCERPT_LINE_CHARS);
    assert.strictEqual(excerpt.lines[0].cut, true);
  });

  it("never splits a surrogate pair at the cap", () => {
    const line = `${"x".repeat(MAX_EXCERPT_LINE_CHARS - 1)}😀tail`;
    const excerpt = buildExcerpt([line], { filePath: "f", lineStart: 1, state: "ok" }, 0, always)!;
    assert.strictEqual(excerpt.lines[0].text, "x".repeat(MAX_EXCERPT_LINE_CHARS - 1));
    assert.strictEqual(excerpt.lines[0].cut, true);
  });

  it("stops at the budget: whole lines, then the next line cut and marked, and the rest counted apart", () => {
    const lines = ["aaaa", "bbbb", "c".repeat(40), "dddd", "eeee"];
    const fits = within(130);
    const excerpt = buildExcerpt(lines, { filePath: "f", lineStart: 1, lineEnd: 5, state: "ok" }, 0, fits)!;
    assert.ok(fits(excerpt));
    assert.deepStrictEqual(excerpt.lines.slice(0, 2), [
      { line: 1, text: "aaaa" },
      { line: 2, text: "bbbb" },
    ]);
    const cut = excerpt.lines[2];
    assert.strictEqual(cut.line, 3);
    assert.strictEqual(cut.cut, true);
    assert.ok(cut.text.length > 0 && cut.text.length < lines[2].length);
    assert.strictEqual(excerpt.lines.length, 3);
    assert.strictEqual(excerpt.linesLeftOut, 2);
    // One more unit of the cut line would not fit.
    const longer: CodeExcerpt = { ...excerpt, lines: [...excerpt.lines.slice(0, 2), { ...cut, text: lines[2].slice(0, cut.text.length + 1) }] };
    assert.strictEqual(fits(longer), false);
  });

  it("cuts by the budget at a code-point boundary", () => {
    const line = "😀".repeat(50);
    const excerpt = buildExcerpt([line], { filePath: "f", lineStart: 1, state: "ok" }, 0, within(60))!;
    const text = excerpt.lines[0].text;
    assert.strictEqual(text.length % 2, 0);
    assert.strictEqual(text, "😀".repeat(text.length / 2));
    assert.strictEqual(excerpt.lines[0].cut, true);
  });

  it("carries no line, and says how many were left out, when not even a cut first line fits", () => {
    const excerpt = buildExcerpt(["abc", "def"], { filePath: "f", lineStart: 1, lineEnd: 2, state: "ok" }, 0, within(40))!;
    assert.deepStrictEqual(excerpt, { lines: [], linesLeftOut: 2 });
  });
});
