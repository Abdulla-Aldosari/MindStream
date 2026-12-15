/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamErrorCode, RefusalFields } from "../domainError";
import { NotesService } from "../notesService";
import { NotesQuery } from "./notesQuery";
import { ViewPort } from "./viewPort";

/** Shared types of the tool layer. No MCP SDK import and no `vscode` import. */

/** What a tool handler works on: the one write entry point, the read layer, and the only way to change what the sidebar shows. */
export interface ToolContext {
  notes: NotesService;
  query: NotesQuery;
  view: ViewPort;
}

/** The fields of a tool's result: note views, never raw items. `ok`, `code` and `fix` are never among them. */
export type ToolData = Record<string, unknown>;

export interface ToolSuccess {
  ok: true;
  data: ToolData;
}

/** The codes the workspace router and the inner server give; the tools never do. */
export const ROUTER_ERROR_CODES = ["WORKSPACE_NOT_OPEN", "WORKSPACE_NOT_RESPONDING", "WORKSPACE_VERSION_MISMATCH"] as const;

/** The refusals of `NotesService`, plus those that only the workspace router and the inner server can give. */
export type McpErrorCode = MindStreamErrorCode | (typeof ROUTER_ERROR_CODES)[number];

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
  /** Bounded extra values of the code (`CONFLICT`: `id`; `DUPLICATE`: `id`, `label`), sent at the top level beside `code`. */
  fields?: RefusalFields;
}

export type ToolResult = ToolSuccess | ToolFailure;

export type ToolKind = "read" | "write";

/**
 * Runs one tool call and answers with its result: the local window's tools, or
 * (through the workspace router) the window that owns the folder. `args`
 * still holds `workspace`; the dispatcher consumes it.
 */
export type ToolDispatcher = (name: string, args: unknown) => Promise<ToolResult>;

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
  /**
   * Runs the tool on its arguments without `workspace` (the router consumes
   * it). A refusal is returned as `ok: false`; only a bug is thrown.
   */
  handler(args: unknown, ctx: ToolContext): Promise<ToolResult>;
}
