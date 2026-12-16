/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * The one clock of the times that end something held in memory: list
 * snapshots (file `06` X2) and open description uploads (file `08` U-5).
 * A test passes its own clock. No `vscode` import.
 */

import { performance } from "perf_hooks";

/** Milliseconds from an arbitrary start; never goes back. */
export type Clock = () => number;

/**
 * The larger of the time the process's monotonic clock counted and the time
 * the wall clock moved since the clock was made, and never less than an
 * earlier reading. A monotonic clock that stops while the computer sleeps, or
 * a wall clock set back, can therefore not keep anything alive longer; a wall
 * clock set forward only ends it sooner (DEC-32).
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
