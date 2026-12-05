/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ViewFocusAnswer } from "./viewPort";

/** How long the page has to answer a request before it counts as not responding. */
export const FOCUS_ANSWER_TIMEOUT_MS = 2000;

/**
 * The answers the page owes to the requests sent to it: each request carries an
 * id, the page echoes it, and a request nobody answers in time ends as
 * `not-responding` (its entry is removed, so nothing is left waiting). No
 * `vscode` import.
 */
export class PendingAnswers {
  private lastId = 0;
  private readonly waiting = new Map<number, (answer: ViewFocusAnswer) => void>();

  constructor(private readonly timeoutMs: number = FOCUS_ANSWER_TIMEOUT_MS) {}

  /** `send` posts the request carrying the id and tells whether it was delivered. */
  ask(send: (requestId: number) => boolean | PromiseLike<boolean>): Promise<ViewFocusAnswer> {
    const requestId = (this.lastId += 1);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(requestId, { ok: false, reason: "not-responding" }), this.timeoutMs);
      this.waiting.set(requestId, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      const failed = () => this.answer(requestId, { ok: false, reason: "not-responding" });
      try {
        Promise.resolve(send(requestId)).then((delivered) => (delivered ? undefined : failed()), failed);
      } catch {
        failed();
      }
    });
  }

  /** Delivers an answer once; an unknown or repeated id is ignored. */
  answer(requestId: unknown, answer: ViewFocusAnswer): void {
    if (typeof requestId !== "number") {
      return;
    }
    const done = this.waiting.get(requestId);
    if (done) {
      this.waiting.delete(requestId);
      done(answer);
    }
  }

  /** Requests still waiting for an answer. */
  get size(): number {
    return this.waiting.size;
  }
}
