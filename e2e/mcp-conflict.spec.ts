/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { answerDialog, buildData, expect, readData, showSidebar, test, waitForData, type Session } from "./helpers";
import { Agent, dataOf, freePort, waitForMcp } from "./mcpAgent";

/** Waits until the host knows the note's form has unsaved changes, with a call that changes nothing (the note's own status). */
async function waitUntilHeld(agent: Agent, session: Session, id: string): Promise<void> {
  const status = readData(session).items.find((n) => n.id === id)!.status;
  await expect.poll(async () => dataOf(await agent.call("set_note_status", { id, status })).code, { timeout: 15_000 }).toBe("NOTE_BEING_EDITED");
}

test("an agent write to a note whose form has unsaved changes is refused with NOTE_BEING_EDITED and a waiting notice, and goes through once the draft is gone", async ({
  launch,
}) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: buildData([{ title: "Fix save", description: "Line 40" }]) });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await sidebar.locator(".card", { hasText: "Fix save" }).locator('[data-tooltip="Edit"]').click();
    await expect(sidebar.locator("#modal")).toBeVisible();
    await sidebar.locator("#f-title").fill("Fix the save");

    const id = readData(session).items[0].id;
    await waitUntilHeld(agent, session, id);
    const write = { id, part: 1, parts: 1, text: "\n\nCause: the file is locked." };
    const answer = await agent.call("append_note_description", write);
    expect(answer.isError).toBe(true);
    expect(dataOf(answer)).toEqual({
      ok: false,
      code: "NOTE_BEING_EDITED",
      message: "The user is editing this note in MindStream and has not saved it.",
      fix: "Tell the user you are waiting for them to save or cancel the edit, then send the same call again. Do not write another note instead.",
      id,
    });

    // The form says an agent waits, names it, and counts down two minutes.
    await expect(sidebar.locator("#f-agent-wait")).toBeVisible();
    await expect(sidebar.locator("#f-agent-wait")).toContainText(
      "The AI agent is requesting to edit this note, but it is waiting for you to save your changes. Please save the note."
    );
    await expect(sidebar.locator("#f-agent-wait-client")).toHaveText("An AI agent");
    await expect(sidebar.locator("#f-agent-wait-countdown")).toHaveText(/^(2:00|1:[0-5]\d)$/);
    expect(readData(session).items[0].description).toBe("Line 40");

    // The draft is discarded: the same call goes through.
    await sidebar.locator("#modal-cancel").click();
    await answerDialog(session.page, "Discard");
    await expect(sidebar.locator("#modal")).toBeHidden();
    await expect.poll(async () => dataOf(await agent.call("append_note_description", write)).ok, { timeout: 15_000 }).toBe(true);
    await waitForData(session, (d) => d.items[0].description === "Line 40\n\nCause: the file is locked." && d.items[0].title === "Fix save");
  } finally {
    await agent.close();
  }
});

test("a note the agent adds appears in the sidebar at once, and a status it changes waits for the user's unsaved form, then goes through after the user's Save", async ({
  launch,
}) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: buildData([{ title: "Existing" }]) });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await agent.call("add_note", { title: "Found by the agent", priority: "high" });
    await expect(sidebar.locator(".card", { hasText: "Found by the agent" })).toBeVisible();

    await sidebar.locator(".card", { hasText: "Existing" }).locator('[data-tooltip="Edit"]').click();
    await sidebar.locator("#f-title").fill("Existing, renamed");
    const id = readData(session).items.find((n) => n.title === "Existing")!.id;
    await waitUntilHeld(agent, session, id);
    expect(dataOf(await agent.call("set_note_status", { id, status: "in-progress" })).code).toBe("NOTE_BEING_EDITED");

    await sidebar.locator("#modal-save").click();
    await expect(sidebar.locator("#modal")).toBeHidden();
    await waitForData(session, (d) => d.items.some((n) => n.title === "Existing, renamed" && n.status === "pending"));
    await expect.poll(async () => dataOf(await agent.call("set_note_status", { id, status: "in-progress" })).ok, { timeout: 15_000 }).toBe(true);
    await waitForData(session, (d) => d.items.some((n) => n.title === "Existing, renamed" && n.status === "in-progress"));
  } finally {
    await agent.close();
  }
});
