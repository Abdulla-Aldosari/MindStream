/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ERROR_CODES, MindStreamErrorCode, RefusalFields } from "../domainError";
import { NotesService } from "../notesService";
import { NotesQuery } from "./notesQuery";
import { ViewPort } from "./viewPort";
import type { ReplyContext } from "./replyBudget";

/** Shared types of the tool layer. No MCP SDK import and no `vscode` import. */

/** What a tool handler works on: the one write entry point, the read layer, and the only way to change what the sidebar shows. */
export interface ToolContext {
  notes: NotesService;
  query: NotesQuery;
  view: ViewPort;
  /**
   * This window's folder exactly as it is registered with the router: the `workspace` text the
   * router adds to a write's receipt, so a write can measure its largest receipt before any change
   * (file `02` B10), whether the call is local or forwarded.
   */
  folder: string;
}

/** The fields of a tool's result: note views, never raw items. `ok`, `code` and `fix` are never among them. */
export type ToolData = Record<string, unknown>;

export interface ToolSuccess {
  ok: true;
  data: ToolData;
}

/** The codes the workspace router and the inner server give; the tools never do. */
export const ROUTER_ERROR_CODES = ["WORKSPACE_NOT_OPEN", "WORKSPACE_NOT_RESPONDING", "WORKSPACE_VERSION_MISMATCH"] as const;

/** The codes of the reply budget: a read whose value cannot fit its own reply. */
export const REPLY_ERROR_CODES = ["REPLY_TOO_LARGE"] as const;

/** The codes of the paged reads: a page above 1 asked when no page object exists for its key (file `05` N3). */
export const PAGE_ERROR_CODES = ["PAGES_NOT_READY"] as const;

/** The refusals of `NotesService`, plus those that only the MCP layer (the router, the inner server, the reply budget, the paged reads) can give. */
export type McpErrorCode = MindStreamErrorCode | (typeof ROUTER_ERROR_CODES)[number] | (typeof REPLY_ERROR_CODES)[number] | (typeof PAGE_ERROR_CODES)[number];

/**
 * Every code a tool call can be refused with, from every list above (file `11` § 0.6, F4): the one list
 * that the forwarded-answer check and the `project_summary` description read, so a code added to any
 * list reaches both. A new list of codes is added here.
 */
export const MCP_ERROR_CODES: readonly McpErrorCode[] = [...ERROR_CODES, ...ROUTER_ERROR_CODES, ...REPLY_ERROR_CODES, ...PAGE_ERROR_CODES];

/**
 * No confirmed success. With every code except `WORKSPACE_NOT_RESPONDING` it is
 * a refusal: this call applied nothing. `WORKSPACE_NOT_RESPONDING` means the
 * result is unknown.
 */
export interface ToolFailure {
  ok: false;
  code: McpErrorCode;
  /** The reason only, as a sentence. */
  message: string;
  /** One next step, with every restriction it needs. */
  fix: string;
  /** Bounded extra values of the code (`CONFLICT`: `id`, `rev`; `DUPLICATE`: `id`, `label`; `REPLY_TOO_LARGE`: `replyBytes`, `id`; `PAGES_NOT_READY`: `id`), sent at the top level beside `code`. */
  fields?: RefusalFields;
}

export type ToolResult = ToolSuccess | ToolFailure;

export type ToolKind = "read" | "write";

/**
 * Runs one tool call and answers with its result: the local window's tools, or
 * (through the workspace router) the window that owns the folder. `args`
 * still holds `workspace`; the dispatcher consumes it. `context` is the
 * request's reply budget, chosen once from its path; it goes with the call.
 */
export type ToolDispatcher = (name: string, args: unknown, context: ReplyContext) => Promise<ToolResult>;

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: false;
}

export interface ToolDefinition {
  name: string;
  title: string;
  /** What the tool does, when to use it, when not to, and its key rules. */
  description: string;
  /** Plain JSON Schema with root type "object"; always requires `workspace`. */
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
  /** A write's success carries the matched `workspace`; a read's does not (except `project_summary`). */
  kind: ToolKind;
  /** `met`: every reply is built within the request's budget, and the final check guards it; `pending`: the stage that owns the tool has not done so yet. */
  replyBudget: "met" | "pending";
  /**
   * Runs the tool on its arguments without `workspace` (the router consumes
   * it), with the reply budget of the request. A refusal is returned as
   * `ok: false`; only a bug is thrown.
   */
  handler(args: unknown, ctx: ToolContext, reply: ReplyContext): Promise<ToolResult>;
}
