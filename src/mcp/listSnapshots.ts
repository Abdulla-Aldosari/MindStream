/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { randomBytes } from "crypto";
import { performance } from "perf_hooks";
import { MINDSTREAM_STATUSES } from "../models";
import { invalid } from "../noteInput";
import { fitsReply } from "./descriptionPages";
import type { ToolData } from "./mcpTypes";
import { replyTooLarge } from "./replyBudget";
import { ToolRefusal } from "./toolErrors";

/**
 * The list snapshots of one window (file `06` L1, X2, X3): a fixed, read-only
 * picture of a list taken at page 1, kept only when the list needs more than one
 * page, and cut into pages under the budget of each request. A snapshot ends 300
 * seconds after its last page or 1,800 seconds after page 1, whichever comes
 * first, at a window reload, or as the least recently used of more than
 * `MAX_LIST_SNAPSHOTS`. No edit of the notes touches it. No `vscode` import.
 */

/** A snapshot ends this long after the last page it returned (file `06` X2). */
export const LIST_IDLE_MS = 300_000;
/** A snapshot ends this long after page 1, however often it is read (file `06` X2). */
export const LIST_MAX_AGE_MS = 1_800_000;
/** Most snapshots one window keeps, counted apart from the description page objects (file `13` K8). */
export const MAX_LIST_SNAPSHOTS = 50;

/** Milliseconds from an arbitrary start; never goes back. */
export type Clock = () => number;

/**
 * The clock of the snapshot times: the larger of the time the process's monotonic
 * clock counted and the time the wall clock moved since the clock was made, and
 * never less than an earlier reading. A monotonic clock that stops while the
 * computer sleeps, or a wall clock set back, can therefore not keep a snapshot
 * alive longer; a wall clock set forward only ends snapshots sooner (DEC-32).
 */
export function systemClock(): Clock {
  const monotonicStart = performance.now();
  const wallStart = Date.now();
  let last = 0;
  return () => {
    last = Math.max(last, performance.now() - monotonicStart, Date.now() - wallStart);
    return last;
  };
}

/** Characters of a token: base64url of 9 random bytes. */
export const LIST_TOKEN_LENGTH = 12;
const TOKEN_FORM = /^[A-Za-z0-9_-]{12}$/;

function randomToken(): string {
  return randomBytes(9).toString("base64url");
}

/** The list tools, each with its own snapshots and its own `LIST_EXPIRED` fix (file `11` § 0.6). */
export type ListTool = "list_notes" | "list_types_and_categories";

/** One kept picture: its rows in order and what every page repeats. */
export interface ListSnapshot<T> {
  readonly token: string;
  readonly tool: ListTool;
  readonly picture: T;
  readonly snapshotAt: number;
  lastAccessedAt: number;
}

/** The refusal of a snapshot that is unknown, expired, removed early or lost at a restart (file `06` X4). */
export function listExpired(tool: ListTool): ToolRefusal {
  const fix = tool === "list_notes" ? "Call list_notes again with your original filter and no token or offset." : "Call list_types_and_categories again with no token or offset.";
  return new ToolRefusal({ ok: false, code: "LIST_EXPIRED", message: "This list is no longer available.", fix });
}

/** The `token` a caller sent, refused with `INVALID_INPUT` when it cannot be a token; `undefined` when none was sent. */
export function checkedToken(raw: unknown, tool: ListTool): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "string" || !TOKEN_FORM.test(raw)) {
    throw invalid("token is not a token this tool gave", `Send the token exactly as ${tool} returned it, or start again without a token.`);
  }
  return raw;
}

/** The snapshots of one window, keyed by token. */
export class ListSnapshots {
  /** In order of use: the first entry is the least recently used. */
  private readonly snapshots = new Map<string, ListSnapshot<unknown>>();

  constructor(
    readonly clock: Clock = systemClock(),
    private readonly newToken: () => string = randomToken
  ) {}

  private expired(snapshot: ListSnapshot<unknown>, now: number): boolean {
    return now - snapshot.lastAccessedAt >= LIST_IDLE_MS || now - snapshot.snapshotAt >= LIST_MAX_AGE_MS;
  }

  /** Keeps a new picture taken at `now` as the most recently used, dropping the least recently used ones above `MAX_LIST_SNAPSHOTS`. */
  create<T>(tool: ListTool, picture: T, now: number): ListSnapshot<T> {
    let token = this.newToken();
    while (this.snapshots.has(token)) {
      token = this.newToken();
    }
    const snapshot: ListSnapshot<T> = { token, tool, picture, snapshotAt: now, lastAccessedAt: now };
    this.snapshots.set(token, snapshot);
    for (const oldest of this.snapshots.keys()) {
      if (this.snapshots.size <= MAX_LIST_SNAPSHOTS) {
        break;
      }
      this.snapshots.delete(oldest);
    }
    return snapshot;
  }

  /**
   * The snapshot of a token, found and checked in one step (file `06` L1 step 3): `LIST_EXPIRED` when
   * it is unknown, belongs to the other list tool, or has expired at `now` (an expired one is deleted
   * at once). Finding it never renews it.
   */
  take<T>(token: string, tool: ListTool, now: number): ListSnapshot<T> {
    const snapshot = this.snapshots.get(token);
    if (snapshot && this.expired(snapshot, now)) {
      this.snapshots.delete(token);
    } else if (snapshot && snapshot.tool === tool) {
      return snapshot as ListSnapshot<T>;
    }
    throw listExpired(tool);
  }

  /** Marks a page as returned at `now` (file `06` L1 step 6): the snapshot is now the most recently used. */
  touch(snapshot: ListSnapshot<unknown>, now: number): void {
    snapshot.lastAccessedAt = now;
    if (this.snapshots.get(snapshot.token) === snapshot) {
      this.snapshots.delete(snapshot.token);
      this.snapshots.set(snapshot.token, snapshot);
    }
  }

  /** Forgets a snapshot (one whose page 1 was refused). */
  remove(snapshot: ListSnapshot<unknown>): void {
    if (this.snapshots.get(snapshot.token) === snapshot) {
      this.snapshots.delete(snapshot.token);
    }
  }

  /** Frees every snapshot that has expired; the sweep's task (file `13` K13). */
  sweep(): void {
    const now = this.clock();
    for (const [token, snapshot] of this.snapshots) {
      if (this.expired(snapshot, now)) {
        this.snapshots.delete(token);
      }
    }
  }

  /** How many snapshots are kept. */
  get size(): number {
    return this.snapshots.size;
  }
}

/**
 * The `expiresIn` of a page returned at `now` (file `06` X2): whole seconds, the smaller of the idle
 * time (renewed by this page) and what is left of the maximum age, rounded down so it is a "no later
 * than".
 */
export function expiresInOf(snapshot: ListSnapshot<unknown>, now: number): number {
  const left = Math.min(LIST_IDLE_MS, LIST_MAX_AGE_MS - (now - snapshot.snapshotAt));
  return Math.max(0, Math.floor(left / 1000));
}

/**
 * How many whole rows from `offset` one page takes (file `06` L2): the most rows, at most `max`, for
 * which the page `build(count)` fits `replyBytes`, measured as it is sent. A page grows with every row
 * it takes, so a binary search finds the count. A row that cannot fit even alone is the guard
 * `REPLY_TOO_LARGE`: the row is not consumed and nothing is cut.
 */
export function rowsThatFit(max: number, replyBytes: number, build: (count: number) => ToolData): number {
  if (max <= 0) {
    return 0;
  }
  if (fitsReply(build(max), replyBytes)) {
    return max;
  }
  let low = 0;
  let high = max;
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (fitsReply(build(mid), replyBytes)) {
      low = mid;
    } else {
      high = mid;
    }
  }
  if (low === 0) {
    throw new ToolRefusal(replyTooLarge(replyBytes));
  }
  return low;
}

/** What an 8-character id counts as while the page maximum is measured. */
const STAND_IN_ID = "00000000";
const SHORTEST_STATUS = MINDSTREAM_STATUSES.reduce((a, b) => (b.length < a.length ? b : a));

/** The page of `count` of the smallest entries a list can hold, with all three filters echoed in `fixed` or none. */
function smallestPage(count: number, withFixed: boolean): ToolData {
  const entry = withFixed
    ? { id: STAND_IN_ID, rev: 1, title: "x", descriptionLength: 0 }
    : { id: STAND_IN_ID, rev: 1, title: "x", status: SHORTEST_STATUS, typeId: STAND_IN_ID, categoryId: STAND_IN_ID, descriptionLength: 0 };
  return {
    notes: new Array(count).fill(entry),
    total: count,
    returned: count,
    offset: 0,
    nextOffset: null,
    token: null,
    ...(withFixed ? { fixed: { typeId: STAND_IN_ID, categoryId: STAND_IN_ID, status: SHORTEST_STATUS } } : {}),
    types: { [STAND_IN_ID]: "x" },
    categories: { [STAND_IN_ID]: "x" },
  };
}

const pageMaxByBudget = new Map<number, number>();

/**
 * `listPageMax` (file `06` L6): the number of the smallest possible entries (8-character ids, a
 * one-character title, no optional field) that fit one page of a client with this reply budget,
 * measured with the real serializer. It is a ceiling: no real page can hold more entries.
 */
export function listPageMax(replyBytes: number): number {
  const known = pageMaxByBudget.get(replyBytes);
  if (known !== undefined) {
    return known;
  }
  const most = (withFixed: boolean): number => {
    let low = 0;
    let high = replyBytes;
    while (high - low > 1) {
      const mid = low + Math.floor((high - low) / 2);
      if (fitsReply(smallestPage(mid, withFixed), replyBytes)) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return low;
  };
  const max = Math.max(1, most(true), most(false));
  pageMaxByBudget.set(replyBytes, max);
  return max;
}
