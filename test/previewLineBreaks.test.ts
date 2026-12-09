/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { DESCRIPTION_SCHEME } from "../src/descriptionDraft";
import { NOTE_PREVIEW_SCHEME } from "../src/notePreview";
import { MarkdownItLike, PREVIEW_LINE_BREAKS_SETTING, RenderRule, addNoteLineBreaks, isPreviewLineBreaksOn, rendersNote } from "../src/previewLineBreaks";

/** A markdown-it stand-in whose own soft break rule is markdown-it's default (a break when `breaks` is on). */
function fakeMd(withRule = true): MarkdownItLike {
  const softbreak: RenderRule = (_tokens, _idx, options) => ((options as { breaks?: boolean }).breaks ? "<br>\n" : "\n");
  return { renderer: { rules: withRule ? { softbreak } : {} } };
}

function render(md: MarkdownItLike, env: unknown, options: { xhtmlOut?: boolean; breaks?: boolean } = {}): string {
  const rule = md.renderer.rules.softbreak;
  assert.ok(rule, "the soft break rule is set");
  return rule([], 0, options, env, {});
}

const env = (scheme: string) => ({ currentDocument: { scheme, path: "/id/Note.md" } });

describe("previewLineBreaks", () => {
  it("shows each line break in the preview of a stored note and of the description tab", () => {
    const md = addNoteLineBreaks(fakeMd(), () => true);
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME)), "<br>\n");
    assert.strictEqual(render(md, env(DESCRIPTION_SCHEME)), "<br>\n");
  });

  it("follows the engine's xhtmlOut option for the break", () => {
    const md = addNoteLineBreaks(fakeMd(), () => true);
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME), { xhtmlOut: true }), "<br />\n");
  });

  it("leaves every other document to the rule that was there before", () => {
    const md = addNoteLineBreaks(fakeMd(), () => true);
    assert.strictEqual(render(md, env("file")), "\n");
    assert.strictEqual(render(md, env("untitled")), "\n");
    // VS Code's own `markdown.preview.breaks` still applies to them.
    assert.strictEqual(render(md, env("file"), { breaks: true }), "<br>\n");
  });

  it("leaves a render without a document (a hover, a string) to the rule that was there before", () => {
    const md = addNoteLineBreaks(fakeMd(), () => true);
    for (const value of [undefined, null, {}, { currentDocument: undefined }, { currentDocument: "mindstream-preview" }, { currentDocument: { scheme: 7 } }, "text"]) {
      assert.strictEqual(render(md, value), "\n");
    }
  });

  it("with the setting off, a note's preview renders as VS Code decides", () => {
    const md = addNoteLineBreaks(fakeMd(), () => false);
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME)), "\n");
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME), { breaks: true }), "<br>\n");
  });

  it("reads the setting at each render, so a change applies without reloading", () => {
    let on = true;
    const md = addNoteLineBreaks(fakeMd(), () => on);
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME)), "<br>\n");
    on = false;
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME)), "\n");
  });

  it("works when the engine has no soft break rule of its own, and returns the same engine", () => {
    const md = fakeMd(false);
    assert.strictEqual(
      addNoteLineBreaks(md, () => true),
      md
    );
    assert.strictEqual(render(md, env(NOTE_PREVIEW_SCHEME)), "<br>\n");
    assert.strictEqual(render(md, env("file")), "\n");
  });

  it("rendersNote accepts only the two MindStream preview schemes", () => {
    assert.strictEqual(rendersNote(env(NOTE_PREVIEW_SCHEME)), true);
    assert.strictEqual(rendersNote(env(DESCRIPTION_SCHEME)), true);
    assert.strictEqual(rendersNote(env("mindstream-pause")), false);
    assert.strictEqual(rendersNote(env("file")), false);
  });

  it("is on unless the setting is explicitly false", () => {
    assert.strictEqual(isPreviewLineBreaksOn(undefined), true);
    assert.strictEqual(isPreviewLineBreaksOn(true), true);
    assert.strictEqual(isPreviewLineBreaksOn("false"), true);
    assert.strictEqual(isPreviewLineBreaksOn(0), true);
    assert.strictEqual(isPreviewLineBreaksOn(false), false);
  });

  it("package.json contributes the plugin and the setting", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as {
      contributes: { "markdown.markdownItPlugins"?: unknown; configuration: { properties: Record<string, { type?: string; default?: unknown }> } };
    };
    assert.strictEqual(manifest.contributes["markdown.markdownItPlugins"], true);
    const setting = manifest.contributes.configuration.properties[`mindstream.${PREVIEW_LINE_BREAKS_SETTING}`];
    assert.ok(setting, "the setting is declared");
    assert.strictEqual(setting.type, "boolean");
    assert.strictEqual(setting.default, true);
  });
});
