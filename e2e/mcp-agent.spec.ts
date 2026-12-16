/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as path from "node:path";
import { buildData, clickMoreMenuItem, expect, expectCommandHidden, readData, runCommand, showSidebar, test, waitForData } from "./helpers";
import { AGENT_RULES_HEADING, AGENT_RULES_HEADING_PREFIX, AGENT_RULES_VERSION } from "../src/mcp/agentRules";
import { Agent, dataOf, freePort, readClipboard, waitForMcp } from "./mcpAgent";

test("while work is paused an agent's write is refused and changes nothing, reads still work, and resuming lets the same call succeed", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: buildData([{ title: "Existing" }]) });
  const sidebar = await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    await runCommand(session.page, "MindStream: Pause work and show note");
    await sidebar.locator("#work-pause-input").fill("Stopped before the release build.");
    await sidebar.locator("#work-pause-save").click();
    await waitForData(session, (d) => d.workPauseNote?.paused === true);
    const before = JSON.stringify(readData(session));

    const refused = await agent.call("add_note", { title: "Blocked by the lock" });
    expect(refused.isError).toBe(true);
    expect(dataOf(refused).code).toBe("WORK_PAUSED");
    expect(dataOf(refused).fix).toBe("Tell the user; do not retry, and do not ask them to resume.");
    expect(JSON.stringify(readData(session))).toBe(before);

    const read = await agent.call("get_work_pause_note");
    expect(read.isError).not.toBe(true);
    expect(dataOf<{ text: string }>(read).text).toContain("Stopped before the release build.");
    expect(dataOf<{ page: number; nextPage: number | null }>(read)).toMatchObject({ page: 1, nextPage: null });
    const listed = await agent.call("list_notes");
    expect(listed.isError).not.toBe(true);
    // Every note read works while work is paused.
    const { id, rev } = dataOf<{ notes: { id: string; rev: number }[] }>(listed).notes[0];
    for (const [name, args] of [
      ["get_note", { id }],
      ["get_note_description", { id, expectedRev: rev }],
      ["get_note_tasks", { id, expectedRev: rev }],
      ["get_note_metadata", { id }],
      ["get_note_link", { id }],
    ] as const) {
      const answer = await agent.call(name, args);
      expect(answer.isError, name).not.toBe(true);
      expect(dataOf<{ id: string }>(answer).id, name).toBe(id);
    }
    expect(JSON.stringify(readData(session))).toBe(before);

    // Same steps as the Work Pause spec: while locked the commands are hidden, and the palette round trip moves focus out of the webview so the More menu opens with its items.
    await expect(sidebar.locator("body")).toHaveClass(/work-pause-locked/);
    await expectCommandHidden(session.page, "MindStream: Quick Note");
    await clickMoreMenuItem(session.page, "Work paused - click to resume");
    await waitForData(session, (d) => d.workPauseNote?.paused === false);
    const accepted = await agent.call("add_note", { title: "Added after resuming" });
    expect(accepted.isError).not.toBe(true);
    await waitForData(session, (d) => d.items.some((n) => n.title === "Added after resuming"));
  } finally {
    await agent.close();
  }
});

test("a folder that is not open is refused without naming any folder, and nothing is written", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: buildData() });
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    const elsewhere = path.join(path.dirname(session.workspace), "mindstream-not-open");
    const answer = await agent.call("add_note", { workspace: elsewhere, title: "Nowhere" });
    expect(answer.isError).toBe(true);
    expect(dataOf(answer).code).toBe("WORKSPACE_NOT_OPEN");
    // No path in the refusal: not the one sent, and not the open folder (VS Code may change the drive-letter case, so compare without case).
    const text = JSON.stringify(dataOf(answer)).toLowerCase();
    expect(text).not.toContain(JSON.stringify(session.workspace.toLowerCase()).slice(1, -1));
    expect(text).not.toContain("mindstream-not-open");
    expect(String(dataOf(answer).fix)).toContain("do not guess another path");
    expect(readData(session).items).toHaveLength(0);

    const relative = await agent.call("list_notes", { workspace: "some/relative/path" });
    expect(dataOf(relative).code).toBe("INVALID_INPUT");
  } finally {
    await agent.close();
  }
});

test("the agent rules version reaches a connected agent: in the instructions, in project_summary, and in the rules the user copies", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({ settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port }, data: buildData() });
  await showSidebar(session.page);
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    // What a client puts in the model's context on connect.
    expect(agent.instructions()).toContain(`The current MindStream agent rules are v${AGENT_RULES_VERSION}.`);
    expect(agent.instructions()).toContain(AGENT_RULES_HEADING_PREFIX);

    // For a client that ignores the instructions, the same number arrives as data.
    const summary = await agent.call("project_summary");
    expect(summary.isError).not.toBe(true);
    expect(dataOf<{ agentRulesVersion: number }>(summary).agentRulesVersion).toBe(AGENT_RULES_VERSION);

    // The rules the user copies carry the very number the agent was told about.
    await runCommand(session.page, "MindStream: Copy agent rules for MCP");
    await expect.poll(() => readClipboard(session), { timeout: 30_000 }).toContain(AGENT_RULES_HEADING);
    expect((await readClipboard(session)).split("\n")[0]).toBe(AGENT_RULES_HEADING);
  } finally {
    await agent.close();
  }
});
