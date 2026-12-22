/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ItemsStore } from "./itemsStore";
import { MindStreamLink } from "./models";
import { editsTouchLink, LineEdit, markLinkMissingForPath, normalizeLines, renameLinkPath, resolveLink, ResolvedLink, shiftLinkForEdits } from "./linkResolver";
import { StorageError } from "./storage";

/** Reads a workspace file as lines (`null` when it does not exist). Injected so the tracker stays free of `vscode`. */
export interface LinkFiles {
  readLines(relPath: string): Promise<string[] | null>;
}

/** What one read of a linked file found: its lines, or why there are none. */
export type LinkFileRead = { lines: string[] } | { fault: LinkFileFault };

/** `missing`: the file does not exist. `unreadable`: it exists but could not be read (locked, no permission, any other error). */
export type LinkFileFault = "missing" | "unreadable";

/**
 * A read that keeps the cause of a failure, for the one caller that reports it (`get_note_link`,
 * file `11` § 0.4). Every other caller uses `LinkFiles.readLines`, which still gives `null` for both.
 */
export interface LinkFileCauses {
  readWithCause(relPath: string): Promise<LinkFileRead>;
}

/**
 * The cause of a failed read, taken from the error itself: VS Code's `FileSystemError` code
 * `FileNotFound` is a missing file; any other error is an unreadable one.
 */
export function readFault(err: unknown): LinkFileFault {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return code === "FileNotFound" ? "missing" : "unreadable";
}

/** The lines of a read, or `null` for either fault: what `LinkFiles.readLines` has always returned. */
export function linesOf(read: LinkFileRead): string[] | null {
  return "lines" in read ? read.lines : null;
}

function sameLink(a: MindStreamLink, b: MindStreamLink): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Runs a write that the tracker makes on its own (no one asked for it). When
 * the storage refuses it, nothing was changed and the failure is dropped
 * silently: the next re-check re-finds the code anyway. Returns false then.
 */
function background(write: () => boolean): boolean {
  try {
    return write();
  } catch (err) {
    if (err instanceof StorageError) {
      return false;
    }
    throw err;
  }
}

/**
 * Keeps note links pointing at the right code while files are edited, renamed,
 * moved, or deleted. Event-driven methods (`applyEdits`, `applyRename`,
 * `applyDelete`) are synchronous and cheap and cover archived notes too.
 * The anchor is the source of truth and a live shift only a fast path: an edit
 * that touches a linked range marks its file, and `checkPending` (run shortly
 * after typing stops) re-finds every link of that file from its anchor.
 * `resolveItem`/`refreshAll` re-read files and re-find the code too, which also
 * covers changes made outside the editor (git, terminal, other tools).
 * `refreshAll` skips archived notes: whoever unarchives a note calls
 * `resolveItem` for it.
 *
 * These writes come at any moment, also right after a `git checkout` or `git pull` replaced the data
 * file and before the file watcher told this window. So each one first calls `pickUpOutsideChange`:
 * otherwise it would write the notes in memory (the previous branch's) over the new file.
 */
export class LinkTracker {
  /**
   * @param pickUpOutsideChange Loads the data file again when it changed outside this window, and
   * returns whether it did. It must also refresh the view: the file watcher finds nothing new later.
   */
  constructor(
    private readonly items: ItemsStore,
    private readonly files: LinkFiles,
    private readonly pickUpOutsideChange: () => boolean = () => false
  ) {}

  /** True when in-memory link changes have not been written to disk yet (see `flush`). */
  private dirty = false;
  /** Files whose links an edit touched since they were last re-checked (see `checkPending`). */
  private readonly pending = new Set<string>();
  /** Edit counter per file, so a re-check can tell that the file changed while it was read. */
  private readonly versions = new Map<string, number>();

  /**
   * Follows edits of `relPath`. Returns whether a link moved. This runs on
   * every keystroke, so it is cheap and changes memory only: links are shifted
   * when lines were added/removed above them (or inside, after their first
   * line), and a file whose linked range an edit touched is marked for
   * `checkPending`. Call `flush()` (usually through a `SaveScheduler`) to write
   * the shifts. A lost shift is harmless: the anchor re-finds the code.
   */
  applyEdits(relPath: string, edits: LineEdit[]): boolean {
    if (edits.length === 0) {
      return false;
    }
    this.versions.set(relPath, (this.versions.get(relPath) ?? 0) + 1);
    const keepsLineCount = edits.every((e) => e.addedLines === e.endLine - e.startLine);
    let touched = false;
    const changed =
      this.items.mapLinks((link) => {
        if (link.filePath !== relPath) {
          return link;
        }
        touched = touched || editsTouchLink(link, edits);
        return keepsLineCount ? link : shiftLinkForEdits(link, edits);
      }, false) > 0;
    if (touched) {
      this.pending.add(relPath);
    }
    this.dirty = this.dirty || changed;
    return changed;
  }

  /** True when an edit touched a linked range that `checkPending` has not re-checked yet. */
  hasPendingChecks(): boolean {
    return this.pending.size > 0;
  }

  /**
   * Re-finds, from their anchors, every link (archived notes included) of the
   * files marked by `applyEdits`, each file read once. The result changes
   * memory only, like a live shift: call `flush()` to write it. A file edited
   * again while it was read is skipped: that edit marked it, so the next run
   * checks it. Returns whether any link changed.
   */
  async checkPending(): Promise<boolean> {
    const paths = [...this.pending];
    this.pending.clear();
    let changed = false;
    for (const relPath of paths) {
      const version = this.versions.get(relPath);
      const lines = await this.files.readLines(relPath);
      if (this.versions.get(relPath) !== version) {
        continue;
      }
      const norm = lines ? normalizeLines(lines) : undefined;
      const count = this.items.mapLinks((link) => {
        if (link.filePath !== relPath) {
          return link;
        }
        const resolved = resolveLink(link, lines, norm).link;
        return sameLink(resolved, link) ? link : resolved;
      }, false);
      if (count > 0) {
        this.dirty = true;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Writes pending in-memory shifts. Returns whether a write happened. When the
   * storage refuses the write, the shifts are dropped (memory goes back to the
   * saved state) and false is returned. The same when the data file changed outside this window:
   * loading it replaced the shifted links, so nothing is left to write.
   */
  flush(): boolean {
    if (!this.dirty) {
      return false;
    }
    this.dirty = false;
    if (this.pickUpOutsideChange()) {
      return false;
    }
    return background(() => {
      this.items.save();
      return true;
    });
  }

  /** Follows a file/folder rename or move. */
  applyRename(oldPath: string, newPath: string): boolean {
    this.pickUpOutsideChange();
    return background(() => this.items.mapLinks((link) => renameLinkPath(link, oldPath, newPath)) > 0);
  }

  /** Marks links under a deleted file/folder as missing (the note itself is never touched). */
  applyDelete(removedPath: string): boolean {
    this.pickUpOutsideChange();
    return background(() => this.items.mapLinks((link) => markLinkMissingForPath(link, removedPath)) > 0);
  }

  /**
   * Re-resolves one note's link against the current file content and stores the
   * result. The resolved location is returned even when it cannot be stored.
   */
  async resolveItem(id: string): Promise<ResolvedLink | undefined> {
    const link = this.items.get(id)?.link;
    if (!link) {
      return undefined;
    }
    const lines = await this.files.readLines(link.filePath);
    // The note may have been edited or deleted while the file was being read.
    const current = this.items.get(id)?.link;
    if (!current || current.filePath !== link.filePath) {
      return undefined;
    }
    const resolved = resolveLink(current, lines);
    if (!sameLink(resolved.link, current)) {
      if (this.pickUpOutsideChange()) {
        // The note and its file may both differ now: start again from the loaded data.
        return this.resolveItem(id);
      }
      background(() => {
        this.items.setLink(id, resolved.link);
        return true;
      });
    }
    return resolved;
  }

  /**
   * Re-resolves every linked note that is not archived (each file is read
   * once). Returns whether any link changed. Archived notes are skipped so their
   * files are not read on every startup and window focus; renames and deletes
   * still reach them, and unarchiving re-resolves the note (`resolveItem`).
   */
  async refreshAll(): Promise<boolean> {
    const linked = this.items.list().filter((it) => it.link);
    // Each file is read and normalized once, however many links point into it.
    const cache = new Map<string, { lines: string[]; norm: string[] } | null>();
    let changed = false;
    for (const item of linked) {
      const path = item.link!.filePath;
      if (!cache.has(path)) {
        const lines = await this.files.readLines(path);
        cache.set(path, lines ? { lines, norm: normalizeLines(lines) } : null);
      }
      const current = this.items.get(item.id)?.link;
      if (!current || current.filePath !== path) {
        continue;
      }
      const file = cache.get(path) ?? null;
      const resolved = resolveLink(current, file ? file.lines : null, file ? file.norm : undefined);
      if (!sameLink(resolved.link, current)) {
        if (this.pickUpOutsideChange()) {
          // The list of notes is another one now: start again from the loaded data.
          return (await this.refreshAll()) || changed;
        }
        const stored = background(() => {
          this.items.setLink(item.id, resolved.link);
          return true;
        });
        if (!stored) {
          // The storage refuses writes: every other link would be refused too.
          return changed;
        }
        changed = true;
      }
    }
    return changed;
  }
}
