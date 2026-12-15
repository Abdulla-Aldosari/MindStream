/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as http from "http";
import { quoted } from "../domainError";
import { invalid } from "../noteInput";
import { ToolContext, ToolDispatcher, ToolFailure, ToolKind, ToolResult } from "./mcpTypes";
import { InnerCall, isToolResult, versionMismatch } from "./innerCall";
import { ReplyContext } from "./replyBudget";
import { PROTOCOL_VERSION, RegistryEntry, RouterRegistry } from "./routerRegistry";
import { Platform, matchWorkspace, requireWorkspace } from "./workspaceMatch";
import { toToolError } from "./toolErrors";
import { findTool } from "./tools";

/** How long a forwarded call may take before the answer is `WORKSPACE_NOT_RESPONDING`. */
export const FORWARD_TIMEOUT_MS = 10_000;

export interface DispatcherOptions {
  /** The folder this window serves. */
  ownFolder: string;
  /** Runs a tool on this window's own notes. */
  ctx: ToolContext;
  registry: RouterRegistry;
  platform: Platform;
  /** The user's token, read for every call so a regenerated one applies at once. */
  token: () => string;
  timeoutMs?: number;
  log?: (line: string) => void;
}

/** The outcome of a forwarded call: an answer; a window that is gone (nothing ran); or no usable answer (the call may have run). */
type Forwarded = { kind: "result"; result: ToolResult } | { kind: "unreachable" } | { kind: "silent"; reason: string };

/** No window serves the folder. It names no path: not the one sent, and not the folders that are open. */
function notOpen(): ToolFailure {
  return {
    ok: false,
    code: "WORKSPACE_NOT_OPEN",
    message: "No VS Code window has this folder open with MindStream, so the call was not run.",
    fix: "Ask the user to open the folder in VS Code or to give you the right path; do not guess another path.",
  };
}

/** The forwarded call got no usable answer: the result is unknown, never a refusal. */
function notResponding(kind: ToolKind): ToolFailure {
  return {
    ok: false,
    code: "WORKSPACE_NOT_RESPONDING",
    message: "The VS Code window of this folder gave no usable answer, so the call may have run.",
    fix:
      kind === "write"
        ? "Do not repeat the write blindly: check the affected data first, or follow the tool's documented retry procedure if it has one; if the result still cannot be established, tell the user."
        : "Call again if you still need the result.",
  };
}

/**
 * POSTs a call to an inner server on a new connection. Never throws: every
 * outcome is a `Forwarded`. Connections are not pooled: an idle pooled socket
 * the inner server closed would fail with `ECONNRESET`, which cannot be told
 * apart from a reset after the call ran. With a new connection, only
 * `ECONNREFUSED` proves that nothing ran; any other failure may come after the
 * call was applied, so it is "silent", never "unreachable", and is not retried.
 */
function forward(entry: RegistryEntry, call: InnerCall, token: string, timeoutMs: number): Promise<Forwarded> {
  return new Promise((resolve) => {
    const body = JSON.stringify(call);
    const req = http.request(
      {
        host: "127.0.0.1",
        port: entry.port,
        path: "/call",
        method: "POST",
        agent: false,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), authorization: `Bearer ${token}` },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode !== 200) {
            resolve({ kind: "silent", reason: `status ${res.statusCode}` });
            return;
          }
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            resolve({ kind: "silent", reason: "the answer was not understood" });
            return;
          }
          // Only a valid result is passed on; anything else is no usable answer, never a refusal.
          resolve(isToolResult(parsed) ? { kind: "result", result: parsed } : { kind: "silent", reason: "the answer was not a valid result" });
        });
        res.on("error", () => resolve({ kind: "silent", reason: "the connection broke" }));
      }
    );
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ECONNREFUSED") {
        // A connection that could not even be made means the window is gone: nothing ran.
        resolve({ kind: "unreachable" });
      } else {
        resolve({ kind: "silent", reason: err.code ?? "network error" });
      }
    });
    req.setTimeout(timeoutMs, () => {
      resolve({ kind: "silent", reason: `no answer in ${timeoutMs / 1000} s` });
      req.destroy();
    });
    req.end(body);
  });
}

/** Splits `workspace` off the arguments: the router consumes it, the tool never sees it. */
function splitWorkspace(args: unknown, platform: Platform): { workspace: string; rest: Record<string, unknown> } {
  const input = typeof args === "object" && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  const { workspace, ...rest } = input;
  return { workspace: requireWorkspace(workspace, platform), rest };
}

/** The read tool whose success also names the matched folder. */
const WORKSPACE_READ_TOOL = "project_summary";

/**
 * Adds the matched folder to a success of `project_summary` or of a write, so
 * the agent can confirm where it wrote. Other reads and every refusal carry no folder.
 */
function withWorkspace(result: ToolResult, folder: string, name: string, kind: ToolKind): ToolResult {
  if (!result.ok || (kind !== "write" && name !== WORKSPACE_READ_TOOL)) {
    return result;
  }
  return { ...result, data: { ...result.data, workspace: folder } };
}

/**
 * The dispatcher of the window that holds the fixed port. A call whose folder is
 * this window's runs here; another open folder's call is forwarded to the
 * window that serves it; any other folder is refused. The router only routes:
 * it never reads or writes another workspace's data file.
 */
export function createDispatcher(options: DispatcherOptions): ToolDispatcher {
  const { ownFolder, ctx, registry, platform, log } = options;
  const timeoutMs = options.timeoutMs ?? FORWARD_TIMEOUT_MS;

  async function runLocal(name: string, rest: Record<string, unknown>, context: ReplyContext): Promise<ToolResult> {
    // The caller checked that the tool exists.
    return findTool(name)!.handler(rest, ctx, context);
  }

  /** The window that serves `workspace`: this one, another live one, or none. */
  function pick(workspace: string): RegistryEntry | undefined {
    const cached = matchWorkspace(workspace, registry.liveEntries(), platform);
    // A miss re-reads the directory: a window may have opened since the cache was filled.
    return cached ?? matchWorkspace(workspace, registry.liveEntries(true), platform);
  }

  return async (name, args, context) => {
    const tool = findTool(name);
    if (!tool) {
      return toToolError(invalid(`${quoted(name)} is not a MindStream tool`, "List the tools and use one of them."));
    }
    let workspace: string;
    let rest: Record<string, unknown>;
    try {
      ({ workspace, rest } = splitWorkspace(args, platform));
    } catch (err) {
      return toToolError(err);
    }
    const entry = pick(workspace);
    if (!entry) {
      return notOpen();
    }
    if (entry.folder === ownFolder) {
      return withWorkspace(await runLocal(name, rest, context), entry.folder, name, tool.kind);
    }
    if (entry.protocol !== PROTOCOL_VERSION) {
      return versionMismatch();
    }
    // The request's budget goes with the call: the other window builds the reply for this client.
    const answer = await forward(entry, { protocol: PROTOCOL_VERSION, name, args: rest, context }, options.token(), timeoutMs);
    if (answer.kind === "result") {
      return withWorkspace(answer.result, entry.folder, name, tool.kind);
    }
    if (answer.kind === "unreachable") {
      // The window is gone: its entry is stale, and nothing ran.
      registry.drop(entry);
      log?.(`dropped the stale entry of ${entry.folder}`);
      return notOpen();
    }
    log?.(`forwarded call to ${entry.folder} failed: ${answer.reason}`);
    return notResponding(tool.kind);
  };
}
