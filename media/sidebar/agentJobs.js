/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The activity bar at the bottom of the sidebar: one row per open agent upload
// (spinner, client, the note's title, Cancel). It shows only while an upload is
// open; with two or more, a summary line opens the list. The host sends the
// jobs with every state and refreshes them when an upload ends with no call
// (save, cancel, expiry). The lock itself is the host's gate: what this module
// disables elsewhere (card buttons, the form's Save) is comfort only.

import { $, state, vscode } from "./core.js";

// Whether the list of two or more jobs is open; kept across redraws.
let expanded = false;

/** The open job of a note, or undefined. */
export function agentJobFor(noteId) {
  return state.agentJobs.find((job) => job.noteId === noteId);
}

/** True while an agent's upload of this note is open. */
export function isAgentLocked(noteId) {
  return !!noteId && !!agentJobFor(noteId);
}

// One job: `AI agent: <client> is writing "<title>"`, cut to one line by CSS,
// with the full title in the tooltip. The title is text, never markup.
function buildJobRow(job) {
  const row = document.createElement("div");
  row.className = "agent-job";
  const spinner = document.createElement("span");
  spinner.className = "codicon codicon-loading codicon-modifier-spin agent-job-spinner";
  spinner.setAttribute("aria-hidden", "true");
  row.appendChild(spinner);

  const text = document.createElement("span");
  text.className = "agent-job-text";
  text.dataset.tooltip = job.title;
  text.appendChild(document.createTextNode(`AI agent: ${job.client} is writing "`));
  const title = document.createElement("bdi");
  title.className = "agent-job-title";
  title.textContent = job.title;
  text.appendChild(title);
  text.appendChild(document.createTextNode('"'));
  row.appendChild(text);

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn btn-ghost agent-job-cancel";
  cancel.textContent = "Cancel";
  cancel.dataset.tooltip = "Cancel AI agent job";
  cancel.setAttribute("aria-label", `Cancel AI agent job: ${job.title}`);
  cancel.addEventListener("click", () => {
    cancel.disabled = true;
    vscode.postMessage({ type: "cancelAgentJob", noteId: job.noteId, uploadId: job.uploadId });
  });
  row.appendChild(cancel);
  return row;
}

/** Draws the bar from `state.agentJobs`; hidden when there is none. */
export function renderAgentJobs() {
  const bar = $("agent-jobs");
  const jobs = state.agentJobs;
  bar.textContent = "";
  bar.hidden = jobs.length === 0;
  if (jobs.length === 0) {
    expanded = false;
    return;
  }
  if (jobs.length === 1) {
    bar.appendChild(buildJobRow(jobs[0]));
    return;
  }
  const summary = document.createElement("button");
  summary.type = "button";
  summary.className = "agent-jobs-summary";
  summary.setAttribute("aria-expanded", String(expanded));
  summary.innerHTML = `<span class="codicon codicon-loading codicon-modifier-spin agent-job-spinner" aria-hidden="true"></span><span class="agent-jobs-count"></span><span class="codicon codicon-chevron-${expanded ? "down" : "up"} agent-jobs-chevron" aria-hidden="true"></span>`;
  summary.querySelector(".agent-jobs-count").textContent = `${jobs.length} AI agent jobs`;
  summary.addEventListener("click", () => {
    expanded = !expanded;
    renderAgentJobs();
  });
  bar.appendChild(summary);
  const list = document.createElement("div");
  list.className = "agent-jobs-list";
  list.hidden = !expanded;
  jobs.forEach((job) => list.appendChild(buildJobRow(job)));
  bar.appendChild(list);
}
