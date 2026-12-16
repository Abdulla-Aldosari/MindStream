/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { randomBytes } from "crypto";
import { Clock, systemClock } from "./clock";

/**
 * The open multi-part description writes of one window (file `08` U-8, U-9,
 * X4; file `13` K8, K13). It holds state only: one open upload per note, its
 * parts, and when it ends. Every rule (who may send a part, what is refused,
 * when the text is saved) is in `NotesService`, the one entry point for
 * writes. An upload ends 10 minutes after its last accepted part, found on
 * the spot by `find` or freed by the window's sweep, at a window reload (the
 * store lives in memory only), or when the service drops it. No cap on the
 * number of uploads and no `vscode` import.
 */

/** Most parts one upload may have (file `08` X4; provisional, not measured). */
export const MAX_UPLOAD_PARTS = 20;
/** Most UTF-16 units one part may carry, and the most `find` and `replace` text of one edit call (file `08` U-4, T6; provisional). */
export const UPLOAD_PART_CHARS = 50_000;
/** An open upload ends this long after its last accepted part (file `08` U-5). */
export const UPLOAD_IDLE_MS = 600_000;
/** Characters of an `uploadId`: base64url of 9 random bytes. Opaque to the caller (file `11` F6). */
export const UPLOAD_ID_LENGTH = 12;

/** What the saved text does with the stored description. */
export type UploadAction = "new" | "replace" | "append";

/** One open upload. Only `UploadStore` changes it. */
export interface OpenUpload {
  readonly noteId: string;
  readonly uploadId: string;
  readonly action: UploadAction;
  /** How many parts the whole text has. */
  readonly parts: number;
  /** UTF-16 units of the whole text, when part 1 sent it. */
  readonly totalLength?: number;
  /** The `rev` part 1 of `replace` was based on. */
  readonly expectedRev?: number;
  /** Part number to its text. */
  readonly held: ReadonlyMap<number, string>;
  /** UTF-16 units of all held parts. */
  readonly heldLength: number;
  readonly lastAcceptedAt: number;
}

/** What part 1 opens: everything but the text and the times. */
export interface UploadOpening {
  action: UploadAction;
  parts: number;
  totalLength?: number;
  expectedRev?: number;
}

interface Slot {
  noteId: string;
  uploadId: string;
  action: UploadAction;
  parts: number;
  totalLength?: number;
  expectedRev?: number;
  held: Map<number, string>;
  heldLength: number;
  lastAcceptedAt: number;
}

function randomUploadId(): string {
  return randomBytes(9).toString("base64url");
}

/** The UTF-16 units the held parts would hold once `text` is part `part`: a part sent again is counted without the one it replaces. */
export function heldLengthWith(upload: OpenUpload, part: number, text: string): number {
  return upload.heldLength - (upload.held.get(part)?.length ?? 0) + text.length;
}

/** The numbers of the parts still missing, in order. */
export function missingParts(upload: OpenUpload): number[] {
  const missing: number[] = [];
  for (let part = 1; part <= upload.parts; part++) {
    if (!upload.held.has(part)) {
      missing.push(part);
    }
  }
  return missing;
}

/** How many parts would be held once `part` is held: a part sent again is counted once. */
export function heldCountWith(upload: OpenUpload, part: number): number {
  return upload.held.size + (upload.held.has(part) ? 0 : 1);
}

/**
 * The whole text once `text` is part `part`: the parts joined in order with nothing between them
 * (file `08` X3). Only for an upload that then has no missing part.
 */
export function joinedTextWith(upload: OpenUpload, part: number, text: string): string {
  const pieces: string[] = [];
  for (let n = 1; n <= upload.parts; n++) {
    pieces.push(n === part ? text : (upload.held.get(n) ?? ""));
  }
  return pieces.join("");
}

export class UploadStore {
  private readonly slots = new Map<string, Slot>();

  constructor(
    readonly clock: Clock = systemClock(),
    private readonly newUploadId: () => string = randomUploadId
  ) {}

  private expired(slot: Slot, now: number): boolean {
    return now - slot.lastAcceptedAt >= UPLOAD_IDLE_MS;
  }

  /** The open upload of a note, or `undefined`. An expired one is dropped on the spot (file `13` K13). */
  find(noteId: string): OpenUpload | undefined {
    const slot = this.slots.get(noteId);
    if (slot && this.expired(slot, this.clock())) {
      this.slots.delete(noteId);
      return undefined;
    }
    return slot;
  }

  /**
   * Opens an upload with its part 1, or restarts the open one of the note
   * (file `08` U-6): a restart replaces every held part and keeps the
   * `uploadId`. A note never has two open uploads.
   */
  open(noteId: string, opening: UploadOpening, text: string): OpenUpload {
    const restarted = this.find(noteId);
    const slot: Slot = {
      noteId,
      uploadId: restarted?.uploadId ?? this.newUploadId(),
      action: opening.action,
      parts: opening.parts,
      totalLength: opening.totalLength,
      expectedRev: opening.expectedRev,
      held: new Map([[1, text]]),
      heldLength: text.length,
      lastAcceptedAt: this.clock(),
    };
    this.slots.set(noteId, slot);
    return slot;
  }

  /** Holds part `part` of an open upload; a part sent again replaces itself (file `08` T2). */
  accept(upload: OpenUpload, part: number, text: string): OpenUpload {
    const slot = this.slots.get(upload.noteId);
    if (slot !== upload) {
      throw new Error("The upload is no longer open.");
    }
    slot.heldLength = heldLengthWith(slot, part, text);
    slot.held.set(part, text);
    slot.lastAcceptedAt = this.clock();
    return slot;
  }

  /** Ends the open upload of a note, if any: its parts are dropped and the note is free. */
  drop(noteId: string): void {
    this.slots.delete(noteId);
  }

  /** Frees every expired upload; the sweep's task (file `13` K13). */
  sweep(): void {
    const now = this.clock();
    for (const [noteId, slot] of this.slots) {
      if (this.expired(slot, now)) {
        this.slots.delete(noteId);
      }
    }
  }

  /** How many uploads are held, expired ones included until they are found or swept. */
  get size(): number {
    return this.slots.size;
  }
}
