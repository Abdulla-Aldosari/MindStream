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
 * store lives in memory only), when the service drops it, or when the user
 * cancels it (file `13` K3); a canceled `uploadId` is remembered for 10
 * minutes (K11). Listeners hear every change of the open set, so the sidebar's
 * bar follows it with no call (K13). No cap on the number of uploads and no
 * `vscode` import.
 */

/** Most parts one upload may have (file `08` X4; provisional, not measured). */
export const MAX_UPLOAD_PARTS = 20;
/** Most UTF-16 units one part may carry, and the most `find` and `replace` text of one edit call (file `08` U-4, T6; provisional). */
export const UPLOAD_PART_CHARS = 50_000;
/** An open upload ends this long after its last accepted part (file `08` U-5). */
export const UPLOAD_IDLE_MS = 600_000;
/** A canceled `uploadId` answers `UPLOAD_CANCELED` this long after the cancel, then `UPLOAD_UNKNOWN` (file `13` K11). */
export const CANCEL_RECORD_MS = 600_000;
/** Characters of an `uploadId`: base64url of 9 random bytes. Opaque to the caller (file `11` F6). */
export const UPLOAD_ID_LENGTH = 12;

/** What the saved text does with the stored description. */
export type UploadAction = "new" | "replace" | "append";

/** One open upload. Only `UploadStore` changes it. */
export interface OpenUpload {
  readonly noteId: string;
  readonly uploadId: string;
  readonly action: UploadAction;
  /** The name of the client that opened it, as the sidebar's bar shows it (file `13` K7). */
  readonly client: string;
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
  client: string;
  parts: number;
  totalLength?: number;
  expectedRev?: number;
}

interface Slot {
  noteId: string;
  uploadId: string;
  action: UploadAction;
  client: string;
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
  /** Canceled `uploadId` to its note and the time of the cancel (file `13` K11). */
  private readonly canceled = new Map<string, { noteId: string; at: number }>();
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly clock: Clock = systemClock(),
    private readonly newUploadId: () => string = randomUploadId
  ) {}

  private expired(slot: Slot, now: number): boolean {
    return now - slot.lastAcceptedAt >= UPLOAD_IDLE_MS;
  }

  /** Called after every change of the open uploads: opened, ended, canceled, expired. */
  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener (the sidebar's refresh) never turns a change of the uploads into a failure.
      }
    }
  }

  /** The open upload of a note, or `undefined`. An expired one is dropped on the spot (file `13` K13). */
  find(noteId: string): OpenUpload | undefined {
    const slot = this.slots.get(noteId);
    if (slot && this.expired(slot, this.clock())) {
      this.slots.delete(noteId);
      this.notify();
      return undefined;
    }
    return slot;
  }

  /** Every open upload that has not expired, oldest first. Drops nothing, so it is safe inside a listener. */
  list(): OpenUpload[] {
    const now = this.clock();
    return [...this.slots.values()].filter((slot) => !this.expired(slot, now));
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
      client: opening.client,
      parts: opening.parts,
      totalLength: opening.totalLength,
      expectedRev: opening.expectedRev,
      held: new Map([[1, text]]),
      heldLength: text.length,
      lastAcceptedAt: this.clock(),
    };
    this.slots.set(noteId, slot);
    this.notify();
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
    if (this.slots.delete(noteId)) {
      this.notify();
    }
  }

  /**
   * The user's cancel from the sidebar's bar (file `13` K3, K11): ends the open upload of the note when
   * it is the one named, and remembers its `uploadId`. Returns whether it ended one.
   */
  cancel(noteId: string, uploadId: string): boolean {
    const slot = this.find(noteId);
    if (!slot || slot.uploadId !== uploadId) {
      return false;
    }
    this.slots.delete(noteId);
    this.canceled.set(uploadId, { noteId, at: this.clock() });
    this.notify();
    return true;
  }

  /** Whether the user canceled this upload of the note less than `CANCEL_RECORD_MS` ago. An expired record is dropped on the spot. */
  isCanceled(noteId: string, uploadId: string): boolean {
    const record = this.canceled.get(uploadId);
    if (!record) {
      return false;
    }
    if (this.clock() - record.at >= CANCEL_RECORD_MS) {
      this.canceled.delete(uploadId);
      return false;
    }
    return record.noteId === noteId;
  }

  /** Frees every expired upload and cancel record; the sweep's task (file `13` K13). Tells the listeners when an upload ended. */
  sweep(): void {
    const now = this.clock();
    let freed = false;
    for (const [noteId, slot] of this.slots) {
      if (this.expired(slot, now)) {
        this.slots.delete(noteId);
        freed = true;
      }
    }
    for (const [uploadId, record] of this.canceled) {
      if (now - record.at >= CANCEL_RECORD_MS) {
        this.canceled.delete(uploadId);
      }
    }
    if (freed) {
      this.notify();
    }
  }

  /** How many uploads are held, expired ones included until they are found or swept. */
  get size(): number {
    return this.slots.size;
  }

  /** How many cancel records are held, expired ones included until they are read or swept. */
  get canceledSize(): number {
    return this.canceled.size;
  }
}
