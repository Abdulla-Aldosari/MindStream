/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Pure rules of "show a note's description in the Markdown preview" (no
 * `vscode`), so they can be unit-tested directly. Each note is a read-only
 * virtual file, `/<note id>/<note title>.md`, whose content is the stored
 * description. It follows the data: every change to the note reaches an open
 * preview. A note deleted while its preview is open keeps showing the last text.
 */

import { draftFileName } from "./descriptionDraft";

/** URI scheme of the read-only files that show a stored note's description. */
export const NOTE_PREVIEW_SCHEME = "mindstream-preview";

/** Path of a note's preview file. The id comes first, so a renamed note keeps its tab. */
export function notePreviewPath(id: string, title: string): string {
  return `/${encodeURIComponent(id)}/${draftFileName(title)}`;
}

/** The note id of a preview file's path, or `undefined` when the path is not one. */
export function notePreviewId(path: string): string | undefined {
  const match = /^\/([^/]+)\/[^/]+$/.exec(path);
  if (!match) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

/** The notes whose preview files are among `paths`: unique ids, sorted, so equal sets compare equal. */
export function openPreviewIds(paths: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const path of paths) {
    const id = notePreviewId(path);
    if (id !== undefined) {
      ids.add(id);
    }
  }
  return [...ids].sort();
}

export interface NotePreviewFile {
  text: string;
  /** Moves every time the text changes, so VS Code reloads an open preview. */
  mtime: number;
}

/**
 * The content of the preview files. `lookup` returns the stored description
 * of a note ("" when it has none), or `undefined` when the note does not exist.
 */
export class NotePreviewFiles {
  private readonly known = new Map<string, NotePreviewFile>();
  private clock = Date.now();

  constructor(private readonly lookup: (id: string) => string | undefined) {}

  /**
   * The file of a note: its current description, or the last text shown when
   * the note was deleted meanwhile. `undefined` for a note never shown that no
   * longer exists.
   */
  read(id: string): NotePreviewFile | undefined {
    const live = this.lookup(id);
    const previous = this.known.get(id);
    if (live === undefined) {
      return previous;
    }
    if (previous && previous.text === live) {
      return previous;
    }
    const file = { text: live, mtime: ++this.clock };
    this.known.set(id, file);
    return file;
  }

  /** True when a note shown before has a different description now (a deleted note never changes). */
  hasChanged(id: string): boolean {
    const previous = this.known.get(id);
    const live = this.lookup(id);
    return previous !== undefined && live !== undefined && live !== previous.text;
  }
}
