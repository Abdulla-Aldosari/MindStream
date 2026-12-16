/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as http from "http";
import { ERROR_CODES } from "../domainError";
import { invalid } from "../noteInput";
import { PAGE_ERROR_CODES, REPLY_ERROR_CODES, ROUTER_ERROR_CODES, ToolFailure, ToolResult } from "./mcpTypes";
import { ReplyContext } from "./replyBudget";

/** Largest `/call` body the inner server reads. It is not behind the SDK, so it bounds the body itself. */
export const MAX_INNER_BODY_BYTES = 1024 * 1024;

/** The body of `POST /call`: what the router forwards to the window that owns the folder. */
export interface InnerCall {
  protocol: number;
  name: string;
  /** The tool's arguments without `workspace`. */
  args: unknown;
  /** The reply budget of the request the router received: required. */
  context: ReplyContext;
}

/** A `/call` body as parsed, before the version check: its `context` is checked after it (`parseReplyContext`). */
export interface ReceivedCall extends Omit<InnerCall, "context"> {
  context: unknown;
}

/** Writes a JSON answer with its length. */
export function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), ...headers });
  res.end(text);
}

/** Reads the body; resolves `undefined` (and stops reading) when it is over the limit. */
export function readBody(req: http.IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_INNER_BODY_BYTES) {
        resolve(undefined);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Parses a `/call` body; a malformed one is refused as `INVALID_INPUT`. */
export function parseCall(text: string): ReceivedCall {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("the call is not valid JSON", "Send { protocol, name, args, context } as JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid("the call must be an object", "Send { protocol, name, args, context }.");
  }
  const call = value as Record<string, unknown>;
  if (typeof call.name !== "string") {
    throw invalid("the call has no tool name", "Send the tool's name as text.");
  }
  return { protocol: call.protocol as number, name: call.name, args: call.args, context: call.context };
}

/**
 * The refusal for a window of another MindStream version, given by the router
 * before it forwards and by the inner server before it looks up the tool: nothing ran.
 */
export function versionMismatch(): ToolFailure {
  return {
    ok: false,
    code: "WORKSPACE_VERSION_MISMATCH",
    message: "The VS Code window of this folder runs another version of MindStream, so the call was not run.",
    fix: "Ask the user to reload the VS Code windows of MindStream, then make the call again.",
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const KNOWN_CODES: readonly string[] = [...ERROR_CODES, ...ROUTER_ERROR_CODES, ...REPLY_ERROR_CODES, ...PAGE_ERROR_CODES];

/**
 * True when a forwarded answer is a result the router may pass on: a boolean
 * `ok`; a success with its data as an object; a refusal with a known code, a
 * text message and fix, and fields (when present) of plain values. Anything
 * else is no usable answer, never a refusal.
 */
export function isToolResult(value: unknown): value is ToolResult {
  if (!isPlainObject(value) || typeof value.ok !== "boolean") {
    return false;
  }
  if (value.ok) {
    return isPlainObject(value.data);
  }
  const fieldsOk = value.fields === undefined || (isPlainObject(value.fields) && Object.values(value.fields).every((v) => ["string", "number", "boolean"].includes(typeof v)));
  return typeof value.code === "string" && KNOWN_CODES.includes(value.code) && typeof value.message === "string" && typeof value.fix === "string" && fieldsOk;
}
