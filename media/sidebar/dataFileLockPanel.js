/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The data file lock notice. While the data file was written by a newer
// MindStream, the host sends only `dataFileLock` (the texts of the notice) and
// the page shows only this notice: every other element is hidden by
// `body.data-file-locked`. Every text is written with textContent.

import { $ } from "./core.js";
import { closeAllModals } from "./overlays.js";

const lockEl = $("data-file-lock");
let locked = false;

function fillLines(container, tag, lines) {
  container.replaceChildren(
    ...lines.map((line) => {
      const node = document.createElement(tag);
      node.textContent = line;
      return node;
    })
  );
}

function renderLock(view) {
  $("data-file-lock-title").textContent = view.title;
  fillLines($("data-file-lock-reason"), "p", view.reason || []);
  fillLines($("data-file-lock-options"), "li", view.options || []);
  const help = $("data-file-lock-help");
  help.textContent = view.helpLabel;
  // A link that does not lead to GitHub never gets an href: the page only opens the help page.
  if (typeof view.helpUrl === "string" && view.helpUrl.startsWith("https://github.com/")) {
    help.setAttribute("href", view.helpUrl);
  } else {
    help.removeAttribute("href");
  }
}

// Applies the lock part of a "state" message. Returns true while locked, in
// which case the caller must not render anything else.
export function applyDataFileLockState(msg) {
  const view = msg.dataFileLock;
  locked = !!view;
  if (locked) {
    closeAllModals();
    renderLock(view);
  }
  lockEl.hidden = !locked;
  document.body.classList.toggle("data-file-locked", locked);
  return locked;
}

// True while the page shows only the notice.
export function isDataFileLocked() {
  return locked;
}
