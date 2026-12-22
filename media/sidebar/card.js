/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// Note cards: layout, priority indicator, and the footer actions (status
// cycle, view, edit, archive, delete). Archived cards are read-only: no status
// cycle and no Edit.

import { esc, state, typeOf, vscode } from "./core.js";
import { agentJobFor } from "./agentJobs.js";
import { buildLinkBadge, linkRowObserver } from "./linkBadge.js";
import { openEdit } from "./noteEditor.js";
import { openNotePreview, openView } from "./noteViewer.js";
import { buildProgressBar } from "./taskProgress.js";

// "canceled" is deliberately outside the click cycle: only Ctrl+Shift+Click
// moves a note into or out of it, so a dropped idea is never set by accident.
const STATUS_CYCLE = ["pending", "in-progress", "completed"];

// The card shows two lines, so it gets only the start of a long description:
// enough to overflow them in a very wide sidebar. The full text stays in
// state.items for the viewer, the editor and copying.
const CARD_DESCRIPTION_CHARS = 1000;

function buildCardBase(item) {
  const t = typeOf(item.typeId);
  const card = document.createElement("div");
  card.className = `card${item.archived ? " archived" : ""}${item.status === "canceled" ? " canceled" : ""}`;
  card.dataset.id = item.id;
  card.setAttribute("dir", state.direction);

  const head = document.createElement("div");
  head.className = "card-head";

  // Priority indicator (style chosen by the mindstream.priority.style
  // setting). Notes without a priority get none, so unassigned notes are
  // never shown as an implicit level.
  const indicator = state.priority.cardIndicator;
  const level = indicator && state.priority.levels.includes(item.priority) ? item.priority : null;
  const levelText = level ? `Priority: ${state.priority.labels[level] || level}` : "";
  if (level) {
    card.classList.add(`prio-${level}`, `prio-ind-${indicator}`);
  }

  const title = document.createElement("div");
  title.className = "card-title";
  if (level && indicator === "dot") {
    title.appendChild(buildPriorityDot(level, levelText));
  }
  title.appendChild(document.createTextNode(item.title));
  // Stripe styles are color-only; give screen readers the level as text.
  if (level && (indicator === "stripe" || indicator === "typeStripe")) {
    const srText = document.createElement("span");
    srText.className = "sr-only";
    srText.textContent = ` (${levelText})`;
    title.appendChild(srText);
  }
  head.appendChild(title);

  const typeBadge = document.createElement("span");
  typeBadge.className = "card-type";
  typeBadge.innerHTML = `<span class="${iconClass(t.icon)}"></span> ${esc(t.label)}`;
  if (level && indicator === "typeStripe") {
    typeBadge.dataset.tooltip = levelText;
  }
  head.appendChild(typeBadge);
  card.appendChild(head);

  if (item.description) {
    const desc = document.createElement("div");
    desc.className = "card-desc";
    desc.textContent = item.description.slice(0, CARD_DESCRIPTION_CHARS);
    card.appendChild(desc);
  }

  if (item.link) {
    const linkRow = document.createElement("div");
    linkRow.className = "card-link";
    linkRow.appendChild(buildLinkBadge(item));
    card.appendChild(linkRow);
    linkRowObserver.observe(linkRow);
  }

  // Task group: progress of its checklist (completed / total).
  if (TaskList.isTaskGroup(item)) {
    card.classList.add("card-task-group");
    card.appendChild(buildProgressBar(item.tasks));
  }

  const footer = document.createElement("div");
  footer.className = "card-footer";

  // Status + priority chip travel together on the left side.
  const meta = document.createElement("div");
  meta.className = "card-meta";

  const status = document.createElement("span");
  status.className = "status " + item.status;
  status.textContent = state.statusLabels[item.status] || item.status;
  meta.appendChild(status);

  if (level && indicator === "chip") {
    const chip = document.createElement("span");
    chip.className = "prio-chip";
    chip.appendChild(buildPriorityDot(level, ""));
    chip.appendChild(document.createTextNode(state.priority.labels[level] || level));
    meta.appendChild(chip);
  }

  footer.appendChild(meta);
  card.appendChild(footer);

  return card;
}

// Small colored dot for a priority level. With `label`, it is announced to
// screen readers and shows the label as a tooltip; without, it is decorative.
function buildPriorityDot(level, label) {
  const dot = document.createElement("span");
  dot.className = `prio-dot prio-${level}`;
  if (label) {
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", label);
    dot.dataset.tooltip = label;
  } else {
    dot.setAttribute("aria-hidden", "true");
  }
  return dot;
}

export function buildCard(item) {
  const card = buildCardBase(item);
  // While an agent writes the description, the card says so and its buttons
  // are disabled; the host's gate refuses those writes anyway (file `13` § 3).
  const job = agentJobFor(item.id);
  if (job) {
    card.classList.add("agent-locked");
    const badge = document.createElement("span");
    badge.className = "agent-badge";
    badge.dataset.tooltip = `AI agent: ${job.client} is writing the description`;
    badge.innerHTML = `<span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true"></span><span class="agent-badge-label">AI agent</span>`;
    card.querySelector(".card-head").insertBefore(badge, card.querySelector(".card-type"));
  }

  // An archived note is read-only: its status is a plain badge and it has no
  // Edit button (the host refuses those writes too, see ItemsStore).
  if (!item.archived && !job) {
    const status = card.querySelector(".card-footer .status");
    status.dataset.tooltip = statusTooltip(item.status);
    status.addEventListener("click", (e) => cycleStatus(item, e));
  }

  const footer = card.querySelector(".card-footer");

  // The card actions travel together on the right side.
  const actions = document.createElement("div");
  actions.className = "card-actions";

  // The button shows only for a description too long for the card, so Ctrl+Click
  // always has a description to show in the Markdown preview.
  const viewBtn = btnIcon("codicon-eye", "View note", (e) => {
    if (e.ctrlKey || e.metaKey) {
      openNotePreview(item);
    } else {
      openView(item);
    }
  });
  viewBtn.classList.add("card-view-btn");
  viewBtn.dataset.tooltipFooter = "Ctrl+Click: open in the Markdown preview";
  setPreviewMark(viewBtn, state.previewOpenIds.includes(item.id));
  actions.appendChild(viewBtn);
  if (!item.archived) {
    actions.appendChild(btnIcon("codicon-edit", "Edit", () => openEdit(item)));
  }
  actions.appendChild(btnIcon("codicon-archive", item.archived ? "Unarchive" : "Archive", () => toggleArchive(item)));
  actions.appendChild(btnIcon("codicon-trash", "Delete permanently", () => deleteItem(item), true));

  if (job) {
    actions.querySelectorAll("button:not(.card-view-btn)").forEach((b) => (b.disabled = true));
  }
  footer.appendChild(actions);

  card.addEventListener("dblclick", (e) => {
    if (e.target.closest("button, .status")) {
      return;
    }
    openView(item);
  });

  return card;
}

// Marks a View button whose note is open in a Markdown preview tab (the same
// pressed look as the note form's editor-tab button), so the cards still to be
// opened stand out from the ones already open.
function setPreviewMark(btn, open) {
  btn.classList.toggle("preview-open", open);
  btn.setAttribute("aria-pressed", String(open));
  if (open) {
    btn.dataset.tooltipHeader = "Open in the Markdown preview";
  } else {
    delete btn.dataset.tooltipHeader;
  }
}

// Re-marks every card's View button after a preview tab opened or closed, with
// no redraw of the list.
export function markOpenPreviews() {
  document.querySelectorAll(".card").forEach((card) => {
    const btn = card.querySelector(".card-view-btn");
    if (btn) {
      setPreviewMark(btn, state.previewOpenIds.includes(card.dataset.id));
    }
  });
}

export function buildReportCard(item) {
  return buildCardBase(item);
}

function btnIcon(codicon, title, onClick, danger) {
  const b = document.createElement("button");
  b.className = `icon-btn${danger ? " danger" : ""}`;
  b.dataset.tooltip = title;
  b.innerHTML = `<span class="codicon ${codicon}"></span>`;
  b.addEventListener("click", onClick);
  return b;
}

function statusTooltip(status) {
  const cancel = "Ctrl+Shift+Click: Change to 'Canceled'";
  if (status === "pending") {
    return `Change status to 'In Progress'\nCtrl+Click: Change to 'Completed'\n${cancel}`;
  }
  if (status === "in-progress") {
    return `Change status to 'Completed'\nCtrl+Click: Change to 'Pending'\n${cancel}`;
  }
  if (status === "canceled") {
    return "Canceled: this note will not be completed\nCtrl+Shift+Click: Change to 'Pending'";
  }
  // completed
  return `Change status to 'Pending'\n${cancel}`;
}

function cycleStatus(item, event) {
  const ctrl = !!(event && (event.ctrlKey || event.metaKey));
  const shift = !!(event && event.shiftKey);
  let next;

  if (ctrl && shift) {
    // The only way into and out of "canceled".
    next = item.status === "canceled" ? "pending" : "canceled";
  } else if (item.status === "canceled") {
    // Any other click leaves a canceled note as it is.
    return;
  } else if (!ctrl) {
    // Normal click: forward cycle.
    const i = STATUS_CYCLE.indexOf(item.status);
    next = STATUS_CYCLE[(i + 1) % STATUS_CYCLE.length];
  } else if (item.status === "pending") {
    next = "completed";
  } else if (item.status === "in-progress") {
    next = "pending";
  } else {
    // completed + Ctrl+Click: no-op
    return;
  }

  vscode.postMessage({ type: "changeStatus", id: item.id, status: next });
}

function toggleArchive(item) {
  vscode.postMessage({ type: "toggleArchive", id: item.id, archived: !item.archived });
}

function deleteItem(item) {
  vscode.postMessage({ type: "deleteItem", id: item.id });
}
