/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { PORT_RANGE_END, PORT_RANGE_START, portForEditor, stableHash } from "../src/mcp/editorPort";

describe("the port of each editor", () => {
  it("gives VS Code the first port of the range, the one the documentation shows", () => {
    assert.strictEqual(PORT_RANGE_START, 18741);
    assert.strictEqual(portForEditor("vscode"), 18741);
  });

  it("gives each known editor its own port, so two editors on one machine never share one", () => {
    const editors = ["vscode", "cursor", "vscodium", "vscode-insiders", "windsurf", "antigravity", "trae", "kiro"];
    const ports = editors.map((e) => portForEditor(e));
    assert.strictEqual(new Set(ports).size, editors.length, ports.join(","));
    assert.strictEqual(portForEditor("cursor"), 18742);
  });

  it("gives the old and the new name of the same editor the same port", () => {
    assert.strictEqual(portForEditor("devin"), portForEditor("windsurf"));
  });

  it("treats the scheme case-insensitively and ignores spaces", () => {
    assert.strictEqual(portForEditor("  Cursor "), portForEditor("cursor"));
    assert.strictEqual(portForEditor("VSCODE"), 18741);
  });

  it("treats an empty or missing scheme as VS Code", () => {
    for (const bad of ["", "   ", undefined, null, 5, {}, []]) {
      assert.strictEqual(portForEditor(bad), 18741, String(bad));
    }
  });

  it("gives an unknown editor the same port every time, inside the range and after the known ones", () => {
    for (const scheme of ["some-new-editor", "fork-x", "zed", "positron", "a", "editor-2027"]) {
      const port = portForEditor(scheme);
      assert.strictEqual(port, portForEditor(scheme), scheme);
      assert.ok(port >= 18749 && port <= PORT_RANGE_END, `${scheme}: ${port}`);
    }
  });

  it("never leaves the range, whatever the scheme", () => {
    for (let i = 0; i < 2000; i += 1) {
      const port = portForEditor(`editor-${i}`);
      assert.ok(port >= PORT_RANGE_START && port <= PORT_RANGE_END, `editor-${i}: ${port}`);
    }
  });

  it("spreads unknown editors over the range instead of piling them on one port", () => {
    const used = new Set<number>();
    for (let i = 0; i < 500; i += 1) {
      used.add(portForEditor(`editor-${i}`));
    }
    assert.ok(used.size > 30, `only ${used.size} different ports`);
  });

  it("is not fooled by a scheme named like a property of Object", () => {
    for (const scheme of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const port = portForEditor(scheme);
      assert.ok(Number.isInteger(port) && port >= 18749 && port <= PORT_RANGE_END, `${scheme}: ${port}`);
    }
  });

  it("hashes the same text to the same number, and different texts differently", () => {
    assert.strictEqual(stableHash("cursor"), stableHash("cursor"));
    assert.notStrictEqual(stableHash("cursor"), stableHash("vscode"));
    assert.ok(stableHash("") >= 0);
  });
});
