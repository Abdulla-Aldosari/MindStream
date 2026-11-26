/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { MULTI_LINE_SELECTION_CONTEXT_KEY } from "../src/linkResolver";

interface MenuEntry {
  command: string;
  when?: string;
}

interface Manifest {
  contributes: {
    commands: { command: string; title: string }[];
    menus: { "editor/context": MenuEntry[]; commandPalette: MenuEntry[] };
  };
}

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as Manifest;
const editorMenu = manifest.contributes.menus["editor/context"];
const titleOf = (command: string): string | undefined => manifest.contributes.commands.find((c) => c.command === command)?.title;

describe("editor context menu for linking a note to code", () => {
  const single = editorMenu.find((e) => e.command === "mindstream.addNoteToLine");
  const several = editorMenu.find((e) => e.command === "mindstream.addNoteToLines");

  it("names the command after what it will link", () => {
    assert.strictEqual(titleOf("mindstream.addNoteToLine"), "Add note to this line");
    assert.strictEqual(titleOf("mindstream.addNoteToLines"), "Add note to selected lines");
  });

  it("shows exactly one of the two entries, chosen by the multi-line selection key", () => {
    assert.ok(single?.when?.includes(`!${MULTI_LINE_SELECTION_CONTEXT_KEY}`));
    assert.ok(several?.when?.endsWith(` && ${MULTI_LINE_SELECTION_CONTEXT_KEY}`));
    assert.ok(!several?.when?.includes(`!${MULTI_LINE_SELECTION_CONTEXT_KEY}`));
  });

  it("keeps both entries locked while work is paused", () => {
    assert.ok(single?.when?.includes("!mindstream.workPaused"));
    assert.ok(several?.when?.includes("!mindstream.workPaused"));
  });

  it("hides both commands from the Command Palette", () => {
    for (const command of ["mindstream.addNoteToLine", "mindstream.addNoteToLines"]) {
      assert.strictEqual(manifest.contributes.menus.commandPalette.find((e) => e.command === command)?.when, "false");
    }
  });
});
