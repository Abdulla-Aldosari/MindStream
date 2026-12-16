/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { invalid } from "../noteInput";
import { WORKSPACE_RULE, defineTool } from "./toolKit";
import { VIEW_NOT_SHOWN_MESSAGES, focusQuietly } from "./viewPort";
import { receiptCheck } from "./writeReceipt";

/** The value that shows every category. */
export const ALL_CATEGORIES = "all";

/** The rule every tool that changes what the sidebar shows carries. */
export const VIEW_RULE = [
  "This changes only what the user sees in the sidebar, never the notes.",
  "It does nothing, and says why, when the sidebar is not open on screen (it never opens it), when work is paused, when the sidebar shows the data file notice, or when the user has a note form, a dialog, or a menu open.",
  "A result with shown false is not a failure: do not retry, and do not ask the user to open or resume anything.",
].join(" ");

export const focusCategory = defineTool({
  name: "focus_category",
  title: "Show a category in the sidebar",
  description: [
    `Makes the sidebar's category filter show this category, so the user sees its notes as you add them. Pass ${JSON.stringify(ALL_CATEGORIES)} for All Categories.`,
    "Use it before you add several notes to a category that may not be the one on screen. add_note with revealInSidebar does the same for one note.",
    VIEW_RULE,
    WORKSPACE_RULE,
  ].join(" "),
  properties: {
    categoryId: { type: "string", description: `A category id from list_types_and_categories, or ${JSON.stringify(ALL_CATEGORIES)}.` },
  },
  required: ["categoryId"],
  kind: "write",
  idempotent: true,
  replyBudget: "met",
  run: async (args, { notes, view, folder }, reply) => {
    const { categoryId } = args;
    if (typeof categoryId !== "string" || !categoryId) {
      throw invalid("categoryId is empty or not a text", `Send a category id from list_types_and_categories, or ${JSON.stringify(ALL_CATEGORIES)}.`);
    }
    // "all" is compared exactly; a category id is folded and checked (INVALID_INPUT, then NOT_FOUND)
    // before the sidebar is asked anything, and the sidebar gets the stored spelling.
    const shownId = categoryId === ALL_CATEGORIES ? ALL_CATEGORIES : notes.getCategory(categoryId).id;
    // A view action, not a save: its receipt is checked like a write's (file `02` B10), before the sidebar is asked.
    receiptCheck("focus_category", folder, reply)();
    const outcome = await focusQuietly(view, { categoryId: shownId });
    // `message` only says why nothing was shown (file `11` § 0.5), from the fixed sentences the largest
    // receipt was measured with; `noteRevealed` never applies here (no note is asked for).
    if (outcome.shown) {
      return { shown: true };
    }
    const reason = outcome.reason ?? "not-responding";
    return { shown: false, reason, message: VIEW_NOT_SHOWN_MESSAGES[reason] };
  },
});
