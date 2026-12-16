/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { DomainError } from "../src/domainError";
import { applyEdits, cleanEdits, cleanPartInput, countOccurrences } from "../src/descriptionInput";
import { MAX_NOTE_DESCRIPTION } from "../src/noteInput";
import { MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS } from "../src/uploadStore";

/** Asserts a refusal with this code and, when given, these fields; returns it. */
function refusedWith(run: () => unknown, code: string, fields?: Record<string, unknown>): DomainError {
  try {
    run();
  } catch (err) {
    assert.ok(err instanceof DomainError, String(err));
    assert.strictEqual(err.code, code, err.message);
    if (fields) {
      assert.deepStrictEqual(err.fields, fields);
    }
    return err;
  }
  assert.fail(`expected ${code}`);
}

describe("Stage 9: the input of the description tools", () => {
  describe("cleanPartInput", () => {
    it("accepts part 1 alone, a single call, and a later part with its uploadId", () => {
      assert.deepStrictEqual(cleanPartInput("new", { part: 1, parts: 3, text: "a", totalLength: 9 }), {
        part: 1,
        parts: 3,
        text: "a",
        totalLength: 9,
        expectedRev: undefined,
        uploadId: undefined,
      });
      assert.strictEqual(cleanPartInput("replace", { part: 1, parts: 1, text: "", expectedRev: 4 }).text, "", "a single-call replace may clear");
      assert.strictEqual(cleanPartInput("append", { part: 3, text: "c", uploadId: "u" }).part, 3);
      assert.strictEqual(cleanPartInput("new", { part: 1, parts: MAX_UPLOAD_PARTS, text: "x".repeat(UPLOAD_PART_CHARS) }).parts, MAX_UPLOAD_PARTS);
    });

    const bad: [string, Parameters<typeof cleanPartInput>[0], Parameters<typeof cleanPartInput>[1]][] = [
      ["part 0", "new", { part: 0, parts: 1, text: "a" }],
      ["part not whole", "new", { part: 1.5, parts: 2, text: "a" }],
      ["part as text", "new", { part: "1", parts: 1, text: "a" }],
      ["a later part without uploadId (Q2)", "new", { part: 2, text: "a" }],
      ["uploadId not text (F6)", "new", { part: 2, text: "a", uploadId: 7 }],
      ["part 1 without parts", "new", { part: 1, text: "a" }],
      ["parts 0", "new", { part: 1, parts: 0, text: "a" }],
      [`parts above ${MAX_UPLOAD_PARTS} (X4)`, "new", { part: 1, parts: MAX_UPLOAD_PARTS + 1, text: "a" }],
      ["totalLength negative", "new", { part: 1, parts: 1, text: "a", totalLength: -1 }],
      ["totalLength above the description limit", "new", { part: 1, parts: 2, text: "a", totalLength: MAX_NOTE_DESCRIPTION + 1 }],
      ["expectedRev on new (U-7)", "new", { part: 1, parts: 1, text: "a", expectedRev: 1 }],
      ["expectedRev on append (U-7)", "append", { part: 1, parts: 1, text: "a", expectedRev: 1 }],
      ["replace part 1 without expectedRev", "replace", { part: 1, parts: 2, text: "a" }],
      ["expectedRev 0", "replace", { part: 1, parts: 1, text: "a", expectedRev: 0 }],
      ["text missing", "new", { part: 1, parts: 1 }],
      ["text above the part limit (U-4)", "append", { part: 1, parts: 1, text: "x".repeat(UPLOAD_PART_CHARS + 1) }],
      ["empty text on new (X3)", "new", { part: 1, parts: 1, text: "" }],
      ["empty text on append (X3)", "append", { part: 1, parts: 1, text: "" }],
      ["empty text in a multipart replace", "replace", { part: 1, parts: 2, text: "", expectedRev: 1 }],
      ["empty text in a later replace part", "replace", { part: 2, text: "", uploadId: "u" }],
    ];
    for (const [name, action, input] of bad) {
      it(`refuses ${name} with INVALID_INPUT`, () => {
        refusedWith(() => cleanPartInput(action, input), "INVALID_INPUT");
      });
    }

    it("never repeats the caller's text in a refusal", () => {
      const err = refusedWith(() => cleanPartInput("new", { part: 1, parts: 1, text: `SECRET${"x".repeat(UPLOAD_PART_CHARS)}` }), "INVALID_INPUT");
      assert.ok(!err.message.includes("SECRET"));
      assert.ok(err.message.includes(String(UPLOAD_PART_CHARS + 6)), "the length is given");
    });
  });

  describe("cleanEdits", () => {
    it("accepts a list of {find, replace}, an empty replace included", () => {
      assert.deepStrictEqual(
        cleanEdits([
          { find: "a", replace: "" },
          { find: "b", replace: "c" },
        ]),
        [
          { find: "a", replace: "" },
          { find: "b", replace: "c" },
        ]
      );
    });

    it("bounds all the find and replace text of a call by the part limit (T6), not the number of edits", () => {
      const half = UPLOAD_PART_CHARS / 2;
      assert.strictEqual(cleanEdits([{ find: "f".repeat(half), replace: "r".repeat(half) }]).length, 1);
      assert.strictEqual(cleanEdits(Array.from({ length: UPLOAD_PART_CHARS }, () => ({ find: "a", replace: "" }))).length, UPLOAD_PART_CHARS);
      refusedWith(() => cleanEdits([{ find: "f".repeat(half), replace: "r".repeat(half + 1) }]), "INVALID_INPUT");
    });

    const bad: [string, unknown][] = [
      ["no list", undefined],
      ["an empty list (F6)", []],
      ["an entry that is not an object", ["a"]],
      ["an entry that is a list", [["a", "b"]]],
      ["an unknown field", [{ find: "a", replace: "b", all: true }]],
      ["an empty find (F6)", [{ find: "", replace: "b" }]],
      ["a missing replace", [{ find: "a" }]],
      ["a replace that is not text", [{ find: "a", replace: 1 }]],
    ];
    for (const [name, edits] of bad) {
      it(`refuses ${name} with INVALID_INPUT`, () => {
        refusedWith(() => cleanEdits(edits), "INVALID_INPUT");
      });
    }
  });

  describe("countOccurrences and applyEdits", () => {
    it("counts overlapping occurrences (T3)", () => {
      assert.strictEqual(countOccurrences("aaa", "aa"), 2);
      assert.strictEqual(countOccurrences("abab", "ab"), 2);
      assert.strictEqual(countOccurrences("abc", "d"), 0);
    });

    it("applies every edit against the text as it was before the call", () => {
      assert.strictEqual(
        applyEdits("one two three", [
          { find: "three", replace: "3" },
          { find: "one", replace: "two" },
        ]),
        "two two 3",
        "a replacement is never matched by another edit"
      );
      assert.strictEqual(
        applyEdits("ab", [
          { find: "a", replace: "" },
          { find: "b", replace: "c" },
        ]),
        "c",
        "touching passages do not overlap"
      );
    });

    it("matches literally: no line-ending conversion, trailing spaces and combining marks count", () => {
      assert.strictEqual(applyEdits("a\r\nb", [{ find: "a\r\nb", replace: "x" }]), "x");
      refusedWith(() => applyEdits("a\r\nb", [{ find: "a\nb", replace: "x" }]), "NO_MATCH", { edit: 1 });
      refusedWith(() => applyEdits("end ", [{ find: "end  ", replace: "x" }]), "NO_MATCH", { edit: 1 });
      refusedWith(() => applyEdits("كَتَبَ", [{ find: "كتب", replace: "x" }]), "NO_MATCH", { edit: 1 });
      assert.strictEqual(applyEdits("😀 a", [{ find: "😀", replace: "🎉" }]), "🎉 a");
    });

    it("refuses in list order: NO_MATCH {edit}, AMBIGUOUS_MATCH {edit, count}", () => {
      refusedWith(
        () =>
          applyEdits("aaa b", [
            { find: "b", replace: "" },
            { find: "aa", replace: "" },
            { find: "z", replace: "" },
          ]),
        "AMBIGUOUS_MATCH",
        { edit: 2, count: 2 }
      );
      refusedWith(
        () =>
          applyEdits("aaa b", [
            { find: "z", replace: "" },
            { find: "aa", replace: "" },
          ]),
        "NO_MATCH",
        { edit: 1 }
      );
    });

    it("refuses overlapping passages with INVALID_INPUT naming both edits", () => {
      const err = refusedWith(
        () =>
          applyEdits("abcdef", [
            { find: "cde", replace: "" },
            { find: "f", replace: "" },
            { find: "bc", replace: "" },
          ]),
        "INVALID_INPUT"
      );
      assert.ok(err.message.includes("edits 1 and 3"), err.message);
      refusedWith(
        () =>
          applyEdits("abcdef", [
            { find: "abcdef", replace: "" },
            { find: "cd", replace: "" },
          ]),
        "INVALID_INPUT"
      );
    });

    it("never repeats the caller's passages in a refusal", () => {
      const err = refusedWith(() => applyEdits("text", [{ find: "SECRET", replace: "x" }]), "NO_MATCH");
      assert.ok(!err.message.includes("SECRET"));
    });
  });
});
