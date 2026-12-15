/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { invalid } from "../noteInput";
import { WORKSPACE_RULE, defineTool } from "./toolKit";
import { focusQuietly } from "./viewPort";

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
  run: async (args, { notes, view }) => {
    const { categoryId } = args;
    if (typeof categoryId !== "string" || !categoryId) {
      throw invalid("categoryId is empty or not a text", `Send a category id from list_types_and_categories, or ${JSON.stringify(ALL_CATEGORIES)}.`);
    }
    // "all" is compared exactly; a category id is folded and checked (INVALID_INPUT, then NOT_FOUND)
    // before the sidebar is asked anything, and the sidebar gets the stored spelling.
    const shownId = categoryId === ALL_CATEGORIES ? ALL_CATEGORIES : notes.getCategory(categoryId).id;
    const outcome = await focusQuietly(view, { categoryId: shownId });
    return { shown: outcome.shown, ...(outcome.reason ? { reason: outcome.reason } : {}), message: outcome.message };
  },
});
