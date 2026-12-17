/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as http from "node:http";
import { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Frame } from "@playwright/test";
import { expect, guideFrame, runCommand, type Session } from "./helpers";

/** What the result of a tool call looks like to a test. */
export interface AgentAnswer {
  isError?: boolean;
  content?: { type: string; text: string }[];
}

/**
 * The object of a result: its one text block parsed as JSON, `{ ok: true, ...data }`
 * or `{ ok: false, code, message, fix, ...fields }`. Throws when the result is
 * not exactly one text block holding one JSON object.
 */
export function dataOf<T = Record<string, unknown>>(answer: AgentAnswer): T {
  const blocks = answer.content ?? [];
  if (blocks.length !== 1 || blocks[0].type !== "text") {
    throw new Error(`The result is not one text block: ${JSON.stringify(blocks)}`);
  }
  const value: unknown = JSON.parse(blocks[0].text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`The result text is not one JSON object: ${blocks[0].text}`);
  }
  return value as T;
}

/** A free port: opened and released at once, so a test never touches 18741 on the developer's machine. */
export async function freePort(): Promise<number> {
  const probe = http.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/** The status bar item of MindStream's MCP server: shown only while another program holds the port. */
export const mcpStatus = (session: Session) => session.page.locator('.statusbar-item[aria-label*="MindStream MCP"]');

/** The status of a request without a token to the endpoint: 401 once a MindStream window holds the port and has its token. */
function probe(port: number): Promise<number> {
  return new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", agent: false, headers: { "content-length": 0 } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", () => resolve(0));
    req.end();
  });
}

/** Waits until MindStream serves MCP on the port (the server starts with the window, with no visible sign). */
export async function waitForMcp(port: number): Promise<void> {
  await expect.poll(() => probe(port), { timeout: 30_000 }).toBe(401);
}

export const readClipboard = (session: Session) => session.app.evaluate(({ clipboard }) => clipboard.readText());

/** Opens the connect panel from the Command Palette and returns its frame. */
export async function openConnectPanel(session: Session): Promise<Frame> {
  await runCommand(session.page, "MindStream: Connect an AI agent (MCP)");
  return guideFrame(session.page);
}

/**
 * The address and token a user gets from the connect panel, the way a user gets
 * them: open the page of Any other agent and press its copy buttons.
 */
export async function connectionOf(session: Session): Promise<{ url: string; token: string }> {
  const panel = await openConnectPanel(session);
  await panel.locator(`.guide-client[data-client="other"]`).click();
  await panel.locator('#guide-panel-0 [data-copy-id="url"]').click();
  await expect.poll(() => readClipboard(session), { timeout: 30_000 }).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  const url = await readClipboard(session);
  await panel.locator('#guide-panel-0 [data-copy-id="header"]').click();
  await expect.poll(() => readClipboard(session), { timeout: 30_000 }).toMatch(/^Authorization: Bearer \S+$/);
  const token = (await readClipboard(session)).replace("Authorization: Bearer ", "");
  return { url, token };
}
/** An agent: the official v2 client connected with what the user copied. Close it when done. */
export class Agent {
  private constructor(
    private readonly client: Client,
    private readonly workspace: string
  ) {}

  /** Connects to the plain `/mcp`, or to `/mcp/<clientId>` as that client's setup does (its name shows in the sidebar). */
  static async connect(session: Session, clientId?: string): Promise<Agent> {
    const { url, token } = await connectionOf(session);
    const client = new Client({ name: "e2e-agent", version: "1.0.0" });
    const endpoint = clientId ? `${url}/${clientId}` : url;
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return new Agent(client, session.workspace);
  }

  /** The instructions the server sent when this agent connected (what a client puts in the model's context). */
  instructions(): string | undefined {
    return this.client.getInstructions();
  }

  /** Calls a tool for this window's folder, or another one through `args.workspace`. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<AgentAnswer> {
    return (await this.client.callTool({ name, arguments: { workspace: this.workspace, ...args } })) as AgentAnswer;
  }

  close(): Promise<void> {
    return this.client.close();
  }
}
