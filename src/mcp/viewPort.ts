/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * What an automated caller (an MCP agent) may do to the open sidebar: show a
 * category, and scroll a note into view. It never touches the data and never
 * opens the sidebar. The rules live here once, so every tool that shows
 * something goes through `ViewFocus`; the host (`SidebarProvider`) only
 * supplies the facts and the round trip to the page. No `vscode` import.
 *
 * A request passes only when the sidebar is open and visible, work is not
 * paused, the data file is not locked, and the page itself is idle (no note
 * form, dialog, or menu is open). Otherwise nothing changes on screen.
 */

/** Why the sidebar was left as it is. */
export const VIEW_FOCUS_REASONS = ["sidebar-not-visible", "work-paused", "data-file-locked", "busy", "category-unknown", "not-responding"] as const;

export type ViewFocusReason = (typeof VIEW_FOCUS_REASONS)[number];

export interface ViewFocusRequest {
  /** A category id, or `"all"` for All Categories. */
  categoryId: string;
  /** A note to scroll into view (its collapsed group is opened). */
  noteId?: string;
}

export interface ViewFocusOutcome {
  /** True when the sidebar now shows the category. */
  shown: boolean;
  reason?: ViewFocusReason;
  /** One complete sentence: what happened and what the caller should do. */
  message: string;
  /** Only when a note was asked for and the sidebar was changed: whether the note is now in view. */
  noteRevealed?: boolean;
}

/** What the page answers to a request. */
export interface ViewFocusAnswer {
  ok: boolean;
  reason?: ViewFocusReason;
  noteRevealed?: boolean;
}

export interface ViewPort {
  focus(request: ViewFocusRequest): Promise<ViewFocusOutcome>;
}

const LEFT_AS_IS = "The sidebar was left as it is. Do not retry.";

/** The sentence of each reason, written for the agent that reads it. */
export const VIEW_NOT_SHOWN_MESSAGES: Readonly<Record<ViewFocusReason, string>> = {
  "sidebar-not-visible": `The MindStream sidebar is not open on screen, and an agent never opens it. ${LEFT_AS_IS}`,
  "work-paused": `Work is paused, so the sidebar shows only the Work Pause note. Only the user resumes work. ${LEFT_AS_IS}`,
  "data-file-locked": `The sidebar shows a notice about the data file instead of the notes. ${LEFT_AS_IS}`,
  busy: `The user has a note form, a dialog, or a menu open in the sidebar, and it was not interrupted. ${LEFT_AS_IS}`,
  "category-unknown": `The sidebar does not list this category. ${LEFT_AS_IS}`,
  "not-responding": `The sidebar did not answer in time. ${LEFT_AS_IS}`,
};

function notShown(reason: ViewFocusReason): ViewFocusOutcome {
  return { shown: false, reason, message: VIEW_NOT_SHOWN_MESSAGES[reason] };
}

export interface ViewFocusDeps {
  /** True only while the sidebar is open and visible to the eye. */
  isVisible(): boolean;
  isPaused(): boolean;
  isLocked(): boolean;
  /** True while the host is handling a message of the page (a dialog may be waiting for the user). */
  isBusy(): boolean;
  /** Sends the request to the page and waits for its answer. */
  ask(request: ViewFocusRequest): Promise<ViewFocusAnswer>;
}

export class ViewFocus implements ViewPort {
  constructor(private readonly deps: ViewFocusDeps) {}

  /** The reason the sidebar cannot be changed now, or `undefined` when it can. */
  private blockedReason(): ViewFocusReason | undefined {
    try {
      if (!this.deps.isVisible()) {
        return "sidebar-not-visible";
      }
      if (this.deps.isLocked()) {
        return "data-file-locked";
      }
      if (this.deps.isPaused()) {
        return "work-paused";
      }
      if (this.deps.isBusy()) {
        return "busy";
      }
    } catch {
      // A view that was disposed meanwhile is not visible.
      return "sidebar-not-visible";
    }
    return undefined;
  }

  async focus(request: ViewFocusRequest): Promise<ViewFocusOutcome> {
    const blocked = this.blockedReason();
    if (blocked) {
      return notShown(blocked);
    }
    let answer: ViewFocusAnswer;
    try {
      answer = await this.deps.ask(request);
    } catch {
      answer = { ok: false, reason: "not-responding" };
    }
    if (!answer.ok) {
      return notShown(answer.reason ?? "not-responding");
    }
    return {
      shown: true,
      message: "The sidebar now shows this category.",
      ...(answer.noteRevealed === undefined ? {} : { noteRevealed: answer.noteRevealed }),
    };
  }
}

/**
 * Asks the port and never throws: a tool that already stored a note must not
 * fail because the sidebar could not be shown.
 */
export async function focusQuietly(view: ViewPort, request: ViewFocusRequest): Promise<ViewFocusOutcome> {
  try {
    return await view.focus(request);
  } catch {
    return notShown("not-responding");
  }
}

/** The answer a page message carries, checked field by field: the page is a trust boundary. */
export function parseFocusAnswer(raw: { ok?: unknown; reason?: unknown; noteRevealed?: unknown }): ViewFocusAnswer {
  if (raw.ok === true) {
    return { ok: true, ...(typeof raw.noteRevealed === "boolean" ? { noteRevealed: raw.noteRevealed } : {}) };
  }
  const reason = VIEW_FOCUS_REASONS.find((known) => known === raw.reason);
  return { ok: false, reason: reason ?? "not-responding" };
}
