/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { evaluate, RulesReleaseInput } from "../scripts/check-rules-release";

function input(overrides: Partial<RulesReleaseInput>): RulesReleaseInput {
  return {
    hasTag: true,
    tagTextExists: true,
    textSame: false,
    currentVersion: null,
    tagVersion: null,
    ...overrides,
  };
}

describe("check-rules-release evaluate", () => {
  it("succeeds when there is no last tag", () => {
    const result = evaluate(input({ hasTag: false, tagTextExists: false }));
    assert.strictEqual(result.ok, true);
  });

  it("succeeds when the rules doc is absent from the tag", () => {
    const result = evaluate(input({ tagTextExists: false }));
    assert.strictEqual(result.ok, true);
  });

  it("succeeds when the text and version both match the tag", () => {
    const result = evaluate(input({ textSame: true, currentVersion: 2, tagVersion: 2 }));
    assert.strictEqual(result.ok, true);
  });

  it("succeeds when the text changed and the version went up", () => {
    const result = evaluate(input({ textSame: false, currentVersion: 3, tagVersion: 2 }));
    assert.strictEqual(result.ok, true);
  });

  it("fails when the text is unchanged but the version differs", () => {
    for (const currentVersion of [1, 3]) {
      const result = evaluate(input({ textSame: true, currentVersion, tagVersion: 2 }));
      assert.strictEqual(result.ok, false, `currentVersion ${currentVersion}`);
    }
  });

  it("fails when the text changed but the version is the same", () => {
    const result = evaluate(input({ textSame: false, currentVersion: 2, tagVersion: 2 }));
    assert.strictEqual(result.ok, false);
  });

  it("fails when the current version is lower than the tag, whatever the text", () => {
    for (const textSame of [true, false]) {
      const result = evaluate(input({ textSame, currentVersion: 1, tagVersion: 2 }));
      assert.strictEqual(result.ok, false, `textSame ${textSame}`);
    }
  });

  it("fails when a version cannot be read, even though the doc exists in the tag", () => {
    assert.strictEqual(evaluate(input({ textSame: true, currentVersion: null, tagVersion: 2 })).ok, false);
    assert.strictEqual(evaluate(input({ textSame: true, currentVersion: 2, tagVersion: null })).ok, false);
  });
});
