/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// A request of an automated caller (an MCP agent) to show a category and,
// optionally, to bring one note into view. The page changes only when it is
// idle: nothing the user is working in (a note form, the viewer, a management
// modal, the emoji picker, an open menu) is ever closed or replaced. The page
// always answers, so the host never waits for nothing.

import { $, persist, state, vscode } from "./core.js";
import { isDataFileLocked } from "./dataFileLockPanel.js";
import { revealNote, renderList } from "./list.js";
import { populateCategoryFilter, populateTypeFilter } from "./toolbar.js";
import { isWorkPaused } from "./workPausePanel.js";

// Every element that is a window of its own while it is not hidden.
const OVERLAY_IDS = ["modal", "view-modal", "categories-modal", "report-modal", "types-modal", "icons-modal", "emoji-picker", "emoji-edit-modal", "work-pause-example"];

function isBusy() {
  if (OVERLAY_IDS.some((id) => !$(id).hidden)) {
    return true;
  }
  return document.querySelector(".cs-menu:not([hidden]), .dm-menu:not([hidden])") !== null;
}

// The reason the page must be left as it is, or null when it may change.
function blockedReason(categoryId) {
  if (isDataFileLocked()) {
    return "data-file-locked";
  }
  if (isWorkPaused()) {
    return "work-paused";
  }
  if (isBusy()) {
    return "busy";
  }
  if (categoryId !== "all" && !state.categories.some((c) => c.id === categoryId)) {
    return "category-unknown";
  }
  return null;
}

function answer(requestId, result) {
  vscode.postMessage({ type: "focusCategoryResult", requestId, ...result });
}

export function handleFocusCategory(msg) {
  const categoryId = typeof msg.categoryId === "string" ? msg.categoryId : "";
  const reason = blockedReason(categoryId);
  if (reason) {
    answer(msg.requestId, { ok: false, reason });
    return;
  }
  state.categoryFilter = categoryId;
  persist();
  populateCategoryFilter();
  populateTypeFilter();
  renderList();
  if (typeof msg.noteId === "string") {
    answer(msg.requestId, { ok: true, noteRevealed: revealNote(msg.noteId) });
    return;
  }
  answer(msg.requestId, { ok: true });
}
