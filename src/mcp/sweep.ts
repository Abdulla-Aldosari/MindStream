/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * The one sweep of a window (file `13` K13): a single disposable timer that runs
 * every registered task, so expired list snapshots (and, later, uploads) are freed
 * even when no call comes. A sweep only frees memory: every read checks expiry
 * itself, so a late or missing sweep never lets an expired item serve. No `vscode`
 * import.
 */

/** How often the sweep runs: any value up to 60 seconds (DEC-5). Not measured. */
export const SWEEP_PERIOD_MS = 60_000;

export interface Disposable {
  dispose(): void;
}

/** The timer functions the sweep uses; tests pass their own. */
export interface SweepTimers {
  set(run: () => void, periodMs: number): unknown;
  clear(handle: unknown): void;
}

const NODE_TIMERS: SweepTimers = {
  set: (run, periodMs) => setInterval(run, periodMs),
  clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export class Sweep {
  private readonly tasks = new Set<() => void>();
  private running = false;

  /** `onError` receives a task's error; the other tasks still run. */
  constructor(private readonly onError: (err: unknown) => void = () => undefined) {}

  /** Adds a task to every run; disposing the result removes it. */
  add(task: () => void): Disposable {
    this.tasks.add(task);
    return { dispose: () => void this.tasks.delete(task) };
  }

  /** Runs every task once, now. */
  run(): void {
    for (const task of [...this.tasks]) {
      try {
        task();
      } catch (err) {
        this.onError(err);
      }
    }
  }

  /** Starts the one timer of this sweep; disposing the result stops it. A second start is a bug. */
  start(timers: SweepTimers = NODE_TIMERS, periodMs: number = SWEEP_PERIOD_MS): Disposable {
    if (this.running) {
      throw new Error("The sweep is already running.");
    }
    this.running = true;
    const handle = timers.set(() => this.run(), periodMs);
    return {
      dispose: () => {
        if (this.running) {
          this.running = false;
          timers.clear(handle);
        }
      },
    };
  }
}
