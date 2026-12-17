/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The locks around an agent's description upload and the user's unsaved note
// form, seen from a real window: the activity bar and the card badge, Cancel,
// two clients at once, the user's Save, Import and Pause during an upload, and
// the unsaved state of the form that holds agent writes back.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  answerDialog,
  buildData,
  dialog,
  expect,
  notification,
  readData,
  runCommand,
  showSidebar,
  sidebarFrame,
  test,
  waitForData,
  type LaunchOptions,
  type Session,
} from "./helpers";
import { Agent, dataOf, freePort, waitForMcp, type AgentAnswer } from "./mcpAgent";

/** An Arabic title long enough for the bar to cut it with an ellipsis. */
const LONG_ARABIC_TITLE = "خطة الأسبوع: the release plan, with every step written out so that the title is much wider than the sidebar";

const NOTE_BUSY_FIX = "Continue your open upload with its uploadId; restart with part 1 only to replace it. Otherwise wait.";

type Reply = { ok: boolean; code?: string; message?: string; fix?: string; id?: string; uploadId?: string };
const replyOf = (answer: AgentAnswer) => dataOf<Reply>(answer);

/** A window with MCP on a free port and the sidebar shown. */
async function open(launch: (options?: LaunchOptions) => Promise<Session>, notes: { title: string; description?: string }[], home?: string) {
  const port = await freePort();
  const session = await launch({
    settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port, "files.simpleDialog.enable": true },
    data: buildData(notes),
    ...(home ? { home } : {}),
  });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  return { session, sidebar };
}

const idOf = (session: Session, title: string) => readData(session).items.find((n) => n.title === title)!.id;

/**
 * Waits until the host knows the note's form has unsaved changes (the page
 * reports it after the event), with a call that changes nothing: the note's
 * own status.
 */
async function waitUntilHeld(agent: Agent, session: Session, id: string): Promise<void> {
  const status = readData(session).items.find((n) => n.id === id)!.status;
  await expect.poll(async () => replyOf(await agent.call("set_note_status", { id, status })).code, { timeout: 15_000 }).toBe("NOTE_BEING_EDITED");
}

/** Waits until the same harmless call passes: the host no longer holds agent writes back for the note. */
async function waitUntilFree(agent: Agent, session: Session, id: string): Promise<void> {
  const status = readData(session).items.find((n) => n.id === id)!.status;
  await expect.poll(async () => replyOf(await agent.call("set_note_status", { id, status })).ok, { timeout: 15_000 }).toBe(true);
}

test("an open upload shows in the bar and on its card with the client and the whole title, locks the note's buttons, and Cancel frees it with no other call", async ({
  launch,
}) => {
  const { session, sidebar } = await open(launch, [{ title: LONG_ARABIC_TITLE }, { title: "Other note" }]);
  const agent = await Agent.connect(session, "cursor");
  try {
    const id = idOf(session, LONG_ARABIC_TITLE);
    const opened = replyOf(await agent.call("new_note_description", { id, part: 1, parts: 2, text: "First half. " }));
    expect(opened.ok).toBe(true);

    const bar = sidebar.locator("#agent-jobs");
    await expect(bar).toBeVisible();
    const text = bar.locator(".agent-job-text");
    await expect(text).toHaveText(`AI agent: Cursor is writing "${LONG_ARABIC_TITLE}"`);
    await expect(text).toHaveAttribute("data-tooltip", LONG_ARABIC_TITLE);
    // The title is cut to one line with an ellipsis, never wrapped.
    await expect(text).toHaveCSS("text-overflow", "ellipsis");
    expect(await text.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

    const card = sidebar.locator(".card", { hasText: "the release plan" });
    await expect(card.locator(".agent-badge")).toBeVisible();
    await expect(card.locator(".agent-badge")).toHaveAttribute("data-tooltip", "AI agent: Cursor is writing the description");
    await expect(card.locator('[data-tooltip="Edit"]')).toBeDisabled();
    await expect(card.locator('[data-tooltip="Delete permanently"]')).toBeDisabled();
    await expect(card.locator(".card-view-btn")).toBeEnabled();
    const other = sidebar.locator(".card", { hasText: "Other note" });
    await expect(other.locator(".agent-badge")).toHaveCount(0);
    await expect(other.locator('[data-tooltip="Edit"]')).toBeEnabled();

    // Cancel ends the upload at once: the bar and the badge go with no call from the agent.
    await bar.locator(".agent-job-cancel").click();
    await expect(bar).toBeHidden();
    await expect(card.locator(".agent-badge")).toHaveCount(0);
    await expect(card.locator('[data-tooltip="Edit"]')).toBeEnabled();

    const next = await agent.call("new_note_description", { id, part: 2, parts: 2, uploadId: opened.uploadId, text: "Second half." });
    expect(next.isError).toBe(true);
    expect(replyOf(next)).toEqual({
      ok: false,
      code: "UPLOAD_CANCELED",
      message: "The user canceled this write.",
      fix: "Do not send more parts and do not start again unless the user asks.",
      id,
    });
    expect(readData(session).items.find((n) => n.id === id)!.description ?? "").toBe("");
  } finally {
    await agent.close();
  }
});

test("two clients and an unsaved form: the bar sums the jobs, each lock holds only its note, and a matching uploadId goes through", async ({ launch }) => {
  const { session, sidebar } = await open(launch, [{ title: "Plan A" }, { title: "Plan B" }, { title: "Plan C" }]);
  const cursor = await Agent.connect(session, "cursor");
  const claude = await Agent.connect(session, "claude-code");
  try {
    const [a, b, c] = ["Plan A", "Plan B", "Plan C"].map((title) => idOf(session, title));
    const jobA = replyOf(await cursor.call("new_note_description", { id: a, part: 1, parts: 2, text: "A1 " }));
    const jobB = replyOf(await claude.call("append_note_description", { id: b, part: 1, parts: 2, text: "B1 " }));
    expect([jobA.ok, jobB.ok]).toEqual([true, true]);

    const bar = sidebar.locator("#agent-jobs");
    await expect(bar.locator(".agent-jobs-summary")).toHaveText("2 AI agent jobs");
    await expect(bar.locator(".agent-jobs-list")).toBeHidden();
    await bar.locator(".agent-jobs-summary").click();
    await expect(bar.locator(".agent-job-text")).toHaveText(['AI agent: Cursor is writing "Plan A"', 'AI agent: Claude Code is writing "Plan B"']);

    // Another client's small write to a note under upload: NOTE_BUSY, nothing changed.
    const busy = await claude.call("set_note_status", { id: a, status: "completed" });
    expect(replyOf(busy)).toEqual({ ok: false, code: "NOTE_BUSY", message: "Another write of this note's description is open.", fix: NOTE_BUSY_FIX, id: a });

    // The user edits a third note: only that note holds agent writes back, and its form names the client.
    await sidebar.locator(".card", { hasText: "Plan C" }).locator('[data-tooltip="Edit"]').click();
    await sidebar.locator("#f-title").fill("Plan C, renamed");
    await waitUntilHeld(cursor, session, c);
    const held = replyOf(await cursor.call("append_note_description", { id: c, part: 1, parts: 1, text: "C" }));
    expect(held.code).toBe("NOTE_BEING_EDITED");
    await expect(sidebar.locator("#f-agent-wait-client")).toHaveText("Cursor");

    // Each upload ends with its own uploadId while the form stays unsaved.
    expect(replyOf(await cursor.call("new_note_description", { id: a, part: 2, parts: 2, uploadId: jobA.uploadId, text: "A2" })).ok).toBe(true);
    await expect(bar.locator(".agent-job-text")).toHaveText('AI agent: Claude Code is writing "Plan B"');
    expect(replyOf(await claude.call("append_note_description", { id: b, part: 2, parts: 2, uploadId: jobB.uploadId, text: "B2" })).ok).toBe(true);
    await expect(bar).toBeHidden();
    await waitForData(session, (d) => d.items.find((n) => n.id === a)!.description === "A1 A2" && d.items.find((n) => n.id === b)!.description === "B1 B2");
    expect(readData(session).items.find((n) => n.id === c)!.description ?? "").toBe("");
    await expect(sidebar.locator("#f-title")).toHaveValue("Plan C, renamed");
  } finally {
    await cursor.close();
    await claude.close();
  }
});

test("the user's form during an upload: a notice and no Save while it runs, then a conflict on Save that keeps the draft", async ({ launch }) => {
  const { session, sidebar } = await open(launch, [{ title: "Fix save" }]);
  const agent = await Agent.connect(session);
  try {
    const id = idOf(session, "Fix save");
    await sidebar.locator(".card", { hasText: "Fix save" }).locator('[data-tooltip="Edit"]').click();
    await expect(sidebar.locator("#modal")).toBeVisible();
    await waitUntilFree(agent, session, id);

    const opened = replyOf(await agent.call("new_note_description", { id, part: 1, parts: 2, text: "Cause: " }));
    expect(opened.ok).toBe(true);
    await expect(sidebar.locator("#f-agent-lock")).toHaveText(
      "AI agent: An AI agent is writing the description of this note. Wait for it to finish, or cancel it from the bar at the bottom of the sidebar."
    );
    await expect(sidebar.locator("#modal-save")).toBeDisabled();
    await sidebar.locator("#f-title").fill("Fix the save");

    // The open upload's own part passes both locks.
    expect(replyOf(await agent.call("new_note_description", { id, part: 2, parts: 2, uploadId: opened.uploadId, text: "the file is locked." })).ok).toBe(true);
    await expect(sidebar.locator("#f-agent-lock")).toBeHidden();
    await expect(sidebar.locator("#modal-save")).toBeEnabled();
    await expect(sidebar.locator("#f-changed-notice")).toContainText("changed elsewhere (description)");

    await sidebar.locator("#modal-save").click();
    await expect(notification(session.page, /changed elsewhere after you opened it \(description\)/)).toBeVisible();
    await expect(sidebar.locator("#modal")).toBeVisible();
    await expect(sidebar.locator("#f-title")).toHaveValue("Fix the save");
    const saved = readData(session).items[0];
    expect(saved.title).toBe("Fix save");
    expect(saved.description).toBe("Cause: the file is locked.");
  } finally {
    await agent.close();
  }
});

test("Import and Pause during an upload are refused: no backup is made, and the Work Pause note saves neither its text nor its state", async ({ launch }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-home-"));
  const incoming = buildData([{ title: "From the file" }]);
  const importFile = path.join(home, "incoming.json");
  fs.writeFileSync(importFile, JSON.stringify(incoming, null, 2), "utf8");
  const { session, sidebar } = await open(launch, [{ title: "Plan" }], home);
  const agent = await Agent.connect(session);
  try {
    const id = idOf(session, "Plan");
    const before = JSON.stringify(readData(session));

    // The upload opens while the Import dialog is already up: the Import stops after the dialog, before its backup.
    await runCommand(session.page, "MindStream: Import JSON");
    const input = session.page.locator(".quick-input-widget .quick-input-box input");
    await expect(input).toHaveValue(new RegExp(path.basename(session.workspace)));
    await input.fill(importFile);
    await expect(input).toHaveValue(importFile);
    await input.press("Enter");
    await expect(dialog(session.page)).toBeVisible();
    expect(replyOf(await agent.call("new_note_description", { id, part: 1, parts: 2, text: "One " })).ok).toBe(true);
    await answerDialog(session.page, "Merge");
    const refusedImport = 'MindStream: Import is not possible right now. An AI agent is writing the description of "Plan". Nothing was changed.';
    await expect(notification(session.page, refusedImport)).toBeVisible();
    expect(fs.existsSync(path.join(home, ".mindstream-notes"))).toBe(false);
    expect(JSON.stringify(readData(session))).toBe(before);

    // With the upload still open, Pause is refused: nothing is saved and the sidebar is not locked.
    await runCommand(session.page, "MindStream: Pause work and show note");
    await expect(sidebar.locator("#work-pause-input")).toBeVisible();
    await sidebar.locator("#work-pause-input").fill("Stopped at the plan.");
    await sidebar.locator("#work-pause-save").click();
    await expect(notification(session.page, 'Not saved: an AI agent is writing the description of "Plan". Nothing was changed.')).toBeVisible();
    await expect(sidebar.locator("body")).not.toHaveClass(/work-pause-locked/);
    expect(JSON.stringify(readData(session))).toBe(before);
  } finally {
    await agent.close();
  }
});

test("the form's unsaved state holds agent writes back while the sidebar is hidden, and ends when the form closes, the page reloads, or work is paused", async ({ launch }) => {
  const { session } = await open(launch, [{ title: "Hold" }]);
  let sidebar = await sidebarFrame(session.page);
  const agent = await Agent.connect(session);
  const editHold = async () => {
    await sidebar.locator(".card", { hasText: "Hold" }).locator('[data-tooltip="Edit"]').click();
    await expect(sidebar.locator("#modal")).toBeVisible();
    await sidebar.locator("#f-title").fill("Hold, renamed");
    await waitUntilHeld(agent, session, id);
  };
  const id = idOf(session, "Hold");
  try {
    // Hidden, the page keeps its form, so the hold stays.
    await editHold();
    await runCommand(session.page, "View: Toggle Primary Side Bar Visibility");
    await expect(session.page.locator(".part.sidebar")).toBeHidden();
    expect(replyOf(await agent.call("append_note_description", { id, part: 1, parts: 1, text: "x" })).code).toBe("NOTE_BEING_EDITED");
    await runCommand(session.page, "View: Toggle Primary Side Bar Visibility");
    await expect(sidebar.locator("#modal")).toBeVisible();
    await expect(sidebar.locator("#f-title")).toHaveValue("Hold, renamed");

    // Closed with Discard: free.
    await sidebar.locator("#modal-cancel").click();
    await answerDialog(session.page, "Discard");
    await waitUntilFree(agent, session, id);

    // The page reloads: its form is gone, so free.
    await editHold();
    await runCommand(session.page, "Developer: Reload Webviews");
    await waitUntilFree(agent, session, id);
    sidebar = await sidebarFrame(session.page);
    await expect(sidebar.locator("#modal")).toBeHidden();

    // Work paused from outside replaces the form; after resuming, the note is free.
    await editHold();
    const data = readData(session);
    data.workPauseNote = { text: "Paused in another window.", updatedAt: "2026-12-17T10:00:00.000Z", paused: true };
    fs.writeFileSync(session.dataFile, JSON.stringify(data, null, 2), "utf8");
    await expect(sidebar.locator("body")).toHaveClass(/work-pause-locked/);
    await sidebar.locator("#work-pause-resume").click();
    await expect(sidebar.locator("body")).not.toHaveClass(/work-pause-locked/);
    await waitUntilFree(agent, session, id);
    await expect(sidebar.locator("#modal")).toBeHidden();
  } finally {
    await agent.close();
  }
});
