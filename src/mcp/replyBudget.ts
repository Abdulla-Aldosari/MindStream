/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { quoted } from "../domainError";
import { invalid } from "../noteInput";
import { UNNAMED_AGENT } from "../notesService";
import { CLIENTS, ClientId } from "./clientList";
import { ToolFailure, ToolKind, ToolResult } from "./mcpTypes";

/**
 * The reply budget of an MCP request. The client is known from the path of its
 * URL (`/mcp/<client-id>`; a plain `/mcp` is `safe`), the user's value of
 * `mindstream.mcp.replyBudget` or else its profile gives the budget, captured
 * once per request, and the budget travels with the request: to the local tools
 * and in a forwarded call. It is never kept in shared state. One serializer renders
 * every tool result, and one measure (`replyBytesOf`) counts its UTF-8 bytes.
 * No SDK import and no `vscode` import.
 */

/** The path of the plain address: the `safe` profile. */
export const MCP_PATH = "/mcp";

/** A profile: a known client, or `safe` for the plain address (and any other agent). */
export type ProfileId = Exclude<ClientId, "other"> | "safe";

/** The smallest and largest reply budget a request can carry (bytes). */
export const MIN_REPLY_BYTES = 6_000;
export const MAX_REPLY_BYTES = 100_000;

/** The reply budget of each profile (UTF-8 bytes of the final tool result). Production values; a re-test of a client only corrects its row. */
export const PROFILE_REPLY_BYTES: Readonly<Record<ProfileId, number>> = {
  safe: 6_000,
  cline: 6_000,
  antigravity: 8_000,
  vibe: 12_000,
  copilot: 18_000,
  cursor: 28_000,
  codex: 28_000,
  kilo: 40_000,
  zoo: 64_000,
  "claude-code": 40_000,
};

/** What one request knows of its client: the profile and the reply budget in force. */
export interface ReplyContext {
  profile: ProfileId;
  replyBytes: number;
}

function isProfileId(value: unknown): value is ProfileId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PROFILE_REPLY_BYTES, value);
}

/** The client name the user sees for an agent's job (file `13` K7): the client's label, or "An AI agent" for the plain address. */
export function agentName(profile: ProfileId): string {
  return CLIENTS.find((client) => client.id === profile)?.label ?? UNNAMED_AGENT;
}

/** The context of a profile: the user's own budget for it when one passed the check, else the profile's budget. */
export function contextOf(profile: ProfileId, overrides: BudgetOverrides = {}): ReplyContext {
  return { profile, replyBytes: overrides[profile] ?? PROFILE_REPLY_BYTES[profile] };
}

/** The setting of the user's own reply budgets (file `02` B5): an object keyed by client id, `other` being the plain address. */
export const REPLY_BUDGET_SETTING = "mindstream.mcp.replyBudget";

/** The user's budgets that passed the check, by profile. A profile with no entry uses its own budget. */
export type BudgetOverrides = Readonly<Partial<Record<ProfileId, number>>>;

/** A value of the setting that is ignored. */
export interface BudgetProblem {
  /** The key it was set under, or `undefined` when the whole setting is not an object. */
  key?: string;
  /** The value as read, kept only to tell a changed value from the same one; never shown. */
  value: unknown;
  /** One line for the Output and the panel: the key (cut) and what applies instead, never the value. */
  message: string;
}

/** The setting after the check: the budgets that apply, and every value that is ignored. */
export interface BudgetSetting {
  overrides: BudgetOverrides;
  problems: BudgetProblem[];
}

/** The profile a key of the setting sets: a client id, with `other` for the plain address. */
export function profileOfClient(client: ClientId): ProfileId {
  return client === "other" ? "safe" : client;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks the setting (file `02` B5). A key that is not a client id, a value that is
 * not a whole number, or one outside `MIN_REPLY_BYTES` to `MAX_REPLY_BYTES` is
 * ignored with one problem; the profile's own budget then applies. A setting that
 * is not an object is ignored whole. Nothing is thrown.
 */
export function parseBudgetSetting(raw: unknown): BudgetSetting {
  if (raw === undefined || raw === null) {
    return { overrides: {}, problems: [] };
  }
  if (!isPlainObject(raw)) {
    return {
      overrides: {},
      problems: [{ value: raw, message: `${REPLY_BUDGET_SETTING} is ignored: it must be an object of client ids and whole numbers. Every client uses its own budget.` }],
    };
  }
  const overrides: Partial<Record<ProfileId, number>> = {};
  const problems: BudgetProblem[] = [];
  for (const [key, value] of Object.entries(raw)) {
    const client = CLIENTS.find((c) => c.id === key);
    if (!client) {
      const ids = CLIENTS.map((c) => c.id).join(", ");
      problems.push({ key, value, message: `${REPLY_BUDGET_SETTING}: the key ${quoted(key)} is ignored: it is not a client id (${ids}).` });
      continue;
    }
    const profile = profileOfClient(client.id);
    if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_REPLY_BYTES || value > MAX_REPLY_BYTES) {
      const own = PROFILE_REPLY_BYTES[profile];
      problems.push({
        key,
        value,
        message: `${REPLY_BUDGET_SETTING}: the value of "${key}" is ignored: it must be a whole number from ${MIN_REPLY_BYTES} to ${MAX_REPLY_BYTES}. ${client.label} uses its own budget of ${own} bytes.`,
      });
      continue;
    }
    overrides[profile] = value;
  }
  return { overrides, problems };
}

/** True when both give every profile the same budget. */
export function sameOverrides(a: BudgetOverrides, b: BudgetOverrides): boolean {
  return (Object.keys(PROFILE_REPLY_BYTES) as ProfileId[]).every((profile) => a[profile] === b[profile]);
}

/** The problems of `next` that `previous` did not have (a new key, or a key whose value changed): each is told once. */
export function newBudgetProblems(previous: readonly BudgetProblem[], next: readonly BudgetProblem[]): BudgetProblem[] {
  const same = (a: BudgetProblem, b: BudgetProblem) => a.key === b.key && JSON.stringify(a.value) === JSON.stringify(b.value);
  return next.filter((problem) => !previous.some((old) => same(old, problem)));
}

/** The client ids that have their own path: every client except `other`, which uses the plain address. */
const CLIENT_PATH_IDS: readonly string[] = CLIENTS.map((c) => c.id).filter((id) => id !== "other");

/**
 * The path gate: the context of a request path, or `undefined` for any other
 * path. Accepts exactly `/mcp` (`safe`) and `/mcp/<id>` for a client id other
 * than `other`: case-sensitive, with no trailing slash. A mistyped id is never
 * mapped to `safe`. The path is a label, not an identity or a credential.
 */
export function contextOfPath(path: string, overrides: BudgetOverrides = {}): ReplyContext | undefined {
  if (path === MCP_PATH) {
    return contextOf("safe", overrides);
  }
  const prefix = `${MCP_PATH}/`;
  if (!path.startsWith(prefix)) {
    return undefined;
  }
  const id = path.slice(prefix.length);
  return CLIENT_PATH_IDS.includes(id) && isProfileId(id) ? contextOf(id, overrides) : undefined;
}

/** The step of a forwarded call without a valid context: the windows run different builds. */
export const RELOAD_WINDOWS_FIX = "Reload all VS Code windows of MindStream.";

/**
 * The context of a forwarded call, checked: an object with exactly a known
 * `profile` and an integer `replyBytes` from `MIN_REPLY_BYTES` to
 * `MAX_REPLY_BYTES`. Anything else is refused as `INVALID_INPUT` before the
 * tool is looked up; the refusal repeats no value it received.
 */
export function parseReplyContext(value: unknown): ReplyContext {
  if (value === undefined || value === null) {
    throw invalid("the forwarded call carries no reply context", RELOAD_WINDOWS_FIX);
  }
  const input = typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  const keysOk = input !== undefined && Object.keys(input).every((key) => key === "profile" || key === "replyBytes");
  const replyBytes = input?.replyBytes;
  const bytesOk = typeof replyBytes === "number" && Number.isInteger(replyBytes) && replyBytes >= MIN_REPLY_BYTES && replyBytes <= MAX_REPLY_BYTES;
  if (!input || !keysOk || !isProfileId(input.profile) || !bytesOk) {
    throw invalid("the forwarded call carries a malformed reply context", RELOAD_WINDOWS_FIX);
  }
  return { profile: input.profile, replyBytes: replyBytes };
}

/** The MCP result of a tool result, as the server sends it (structurally the SDK's `CallToolResult`). */
export interface RenderedResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: true;
}

/** Names of the envelope: a tool's data never uses them. */
const ENVELOPE_NAMES = ["ok", "code", "fix"];

/** Throws (a bug, never a refusal) when tool data or refusal fields would hide an envelope name. */
function assertNoEnvelopeName(values: Record<string, unknown>, reserved: readonly string[]): void {
  const clash = reserved.find((name) => Object.prototype.hasOwnProperty.call(values, name));
  if (clash !== undefined) {
    throw new Error(`A tool result uses the envelope name "${clash}".`);
  }
}

/**
 * The one serializer of tool results: one text block whose text is exactly one
 * JSON object. A success is `{"ok":true, ...data}`; a refusal is
 * `{"ok":false,"code","message","fix", ...fields}` with `isError: true`.
 */
export function renderResult(result: ToolResult): RenderedResult {
  if (result.ok) {
    assertNoEnvelopeName(result.data, ENVELOPE_NAMES);
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, ...result.data }) }] };
  }
  const fields = result.fields ?? {};
  assertNoEnvelopeName(fields, [...ENVELOPE_NAMES, "message"]);
  const text = JSON.stringify({ ok: false, code: result.code, message: result.message, fix: result.fix, ...fields });
  return { isError: true, content: [{ type: "text", text }] };
}

/**
 * The size a reply counts against the budget: the UTF-8 bytes of the final MCP
 * tool result (the text block plus `isError` when present). JSON-RPC, HTTP and
 * SSE framing are not counted. Builders measure a candidate with this, never
 * with a second estimate.
 */
export function replyBytesOf(result: ToolResult): number {
  return Buffer.byteLength(JSON.stringify(renderResult(result)), "utf8");
}

/** True when the result fits the request's budget. */
export function fitsBudget(result: ToolResult, context: ReplyContext): boolean {
  return replyBytesOf(result) <= context.replyBytes;
}

/** The `fix` of `REPLY_TOO_LARGE`: the tool has no other way to deliver the value. */
export const REPLY_TOO_LARGE_FIX = "This tool cannot deliver this value within the reply budget.";

/**
 * The guard of a read whose value cannot fit its own reply. The message is a
 * fixed template with an id and numbers only, never content, and it does not
 * say that nothing changed (a read can refresh a stored link). `id` is given
 * only when it is a validated stored id.
 */
export function replyTooLarge(replyBytes: number, id?: string): ToolFailure {
  const subject = id === undefined ? "The reply" : `The reply for the ID "${id}"`;
  return {
    ok: false,
    code: "REPLY_TOO_LARGE",
    message: `${subject} is larger than the reply budget of ${replyBytes} bytes.`,
    fix: REPLY_TOO_LARGE_FIX,
    fields: id === undefined ? { replyBytes } : { replyBytes, id },
  };
}

/** What the final check needs of a tool. */
export interface BudgetedTool {
  name: string;
  kind: ToolKind;
  /** `met`: the tool builds every reply within the budget; `pending`: its own stage has not made it so yet. */
  replyBudget: "met" | "pending";
}

/**
 * The final check of every reply, after the router added what it adds. A
 * reply within the budget passes unchanged. Over the budget:
 * - a refusal is a bug (refusals are bounded by construction), thrown;
 * - a success of a tool that meets its budget: a read becomes `REPLY_TOO_LARGE`
 *   (the value is not consumed), a write is a bug, thrown (its receipt was
 *   checked before the change, so a refusal now would hide an applied write);
 * - a success of a tool whose budget is still pending passes unchanged.
 * Nothing is cut.
 */
export function checkReply(result: ToolResult, tool: BudgetedTool, context: ReplyContext): ToolResult {
  const size = replyBytesOf(result);
  if (size <= context.replyBytes) {
    return result;
  }
  if (!result.ok) {
    throw new Error(`The ${result.code} refusal of ${tool.name} takes ${size} bytes, above the reply budget of ${context.replyBytes}.`);
  }
  if (tool.replyBudget === "pending") {
    return result;
  }
  if (tool.kind === "write") {
    throw new Error(`The receipt of ${tool.name} takes ${size} bytes, above the reply budget of ${context.replyBytes}.`);
  }
  return replyTooLarge(context.replyBytes);
}
