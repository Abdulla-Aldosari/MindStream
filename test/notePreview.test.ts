/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { NOTE_PREVIEW_SCHEME, NotePreviewFiles, notePreviewId, notePreviewPath, openPreviewIds } from "../src/notePreview";
import { DESCRIPTION_SCHEME } from "../src/descriptionDraft";

describe("notePreviewPath / notePreviewId", () => {
  it("puts the note id first and the title as a Markdown file name", () => {
    assert.strictEqual(notePreviewPath("abc-123", "Fix login"), "/abc-123/Fix login.md");
  });

  it("reads the id back, even when the title changes or the id needs escaping", () => {
    assert.strictEqual(notePreviewId(notePreviewPath("abc-123", "Fix login")), "abc-123");
    assert.strictEqual(notePreviewId("/abc-123/Renamed.md"), "abc-123");
    assert.strictEqual(notePreviewId(notePreviewPath("a/b c", "x")), "a/b c");
  });

  it("refuses a path that is not a preview file", () => {
    assert.strictEqual(notePreviewId("/only-one-part"), undefined);
    assert.strictEqual(notePreviewId("/a/b/c.md"), undefined);
    assert.strictEqual(notePreviewId(""), undefined);
    assert.strictEqual(notePreviewId("/%E0%A4%A/x.md"), undefined);
  });

  it("uses its own scheme, apart from the editable description draft", () => {
    assert.strictEqual(NOTE_PREVIEW_SCHEME, "mindstream-preview");
    assert.notStrictEqual(NOTE_PREVIEW_SCHEME, DESCRIPTION_SCHEME);
  });
});

describe("NotePreviewFiles", () => {
  function setup(initial: Record<string, string>) {
    const notes = new Map(Object.entries(initial));
    const files = new NotePreviewFiles((id) => notes.get(id));
    return { notes, files };
  }

  it("reads the stored description", () => {
    const { files } = setup({ a: "# Plan" });
    assert.strictEqual(files.read("a")?.text, "# Plan");
  });

  it("follows the data: a changed description is reported and read with a newer time", () => {
    const { notes, files } = setup({ a: "one" });
    const first = files.read("a");
    assert.strictEqual(files.hasChanged("a"), false);
    notes.set("a", "two");
    assert.strictEqual(files.hasChanged("a"), true);
    const second = files.read("a");
    assert.strictEqual(second?.text, "two");
    assert.ok((second?.mtime ?? 0) > (first?.mtime ?? 0));
    assert.strictEqual(files.hasChanged("a"), false);
  });

  it("keeps the same time while the text is the same", () => {
    const { files } = setup({ a: "same" });
    assert.strictEqual(files.read("a")?.mtime, files.read("a")?.mtime);
  });

  it("a deleted note keeps showing the last text and never reports a change", () => {
    const { notes, files } = setup({ a: "last words" });
    files.read("a");
    notes.delete("a");
    assert.strictEqual(files.read("a")?.text, "last words");
    assert.strictEqual(files.hasChanged("a"), false);
  });

  it("a note never shown that does not exist has no file", () => {
    const { files } = setup({});
    assert.strictEqual(files.read("missing"), undefined);
    assert.strictEqual(files.hasChanged("missing"), false);
  });
});

describe("openPreviewIds", () => {
  it("lists the notes of the preview files, once each and sorted", () => {
    const paths = [notePreviewPath("b", "Second"), notePreviewPath("a", "First"), notePreviewPath("b", "Second renamed")];
    assert.deepStrictEqual(openPreviewIds(paths), ["a", "b"]);
  });

  it("skips paths that are not preview files, and is empty without any", () => {
    assert.deepStrictEqual(openPreviewIds(["", "/a/b/c.md", "/only"]), []);
    assert.deepStrictEqual(openPreviewIds([]), []);
  });
});
