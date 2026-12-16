/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as path from "node:path";
import { buildData, expect, readData, seedLink, test, waitForData } from "./helpers";
import { Agent, dataOf, freePort, waitForMcp } from "./mcpAgent";

const FILE = "src/linked.ts";
const SOURCE = ["export function one() {}", "export function two() {}", "export function three() {}"];

// The unreadable case (a file that exists but cannot be read) is covered by unit tests only: a reliably unreadable file is hard to make on Windows.
test("get_note_link reports a linked file deleted on disk as fileMissing, from the real read error, and the stored state becomes missing", async ({ launch }) => {
  const port = await freePort();
  const session = await launch({
    settings: { "mindstream.mcp.enabled": true, "mindstream.mcp.port": port },
    data: buildData([{ title: "Linked", link: seedLink(FILE, SOURCE, 2) }]),
    files: { [FILE]: SOURCE },
  });
  await waitForMcp(port);
  const agent = await Agent.connect(session);
  try {
    const { id, rev } = readData(session).items[0];
    const found = await agent.call("get_note_link", { id, excerptLines: 0 });
    expect(found.isError).not.toBe(true);
    expect(dataOf<{ excerpt: { lines: { text: string }[] } }>(found).excerpt.lines[0].text).toBe(SOURCE[1]);

    // Deleted outside VS Code (no rename or delete event): only the read finds it gone.
    fs.rmSync(path.join(session.workspace, ...FILE.split("/")));
    const gone = await agent.call("get_note_link", { id });
    expect(gone.isError).not.toBe(true);
    const data = dataOf<Record<string, unknown>>(gone);
    expect(data).toMatchObject({ id, linkState: "missing", excerptError: "fileMissing" });
    expect("excerpt" in data).toBe(false);

    // The re-find stores the missing state, as before the reform, without raising rev.
    await waitForData(session, (d) => d.items[0].link?.state === "missing");
    expect(readData(session).items[0].rev).toBe(rev);
  } finally {
    await agent.close();
  }
});
