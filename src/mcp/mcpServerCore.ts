/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { McpServer, createMcpHandler, fromJsonSchema, type CallToolResult, type JsonSchemaType, type McpHttpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler, type NodeMcpRequestHandler } from "@modelcontextprotocol/node";
import { ToolDispatcher, ToolResult } from "./mcpTypes";
import { BudgetOverrides, ReplyContext, checkReply, contextOfPath, renderResult } from "./replyBudget";
import { MCP_TOOLS } from "./tools";
import { PROMPTS, PromptDefinition } from "./prompts";
import { SERVER_INSTRUCTIONS } from "./agentRules";

/**
 * The only file that imports the MCP SDK for serving: a future SDK change
 * touches this file alone. It turns `MCP_TOOLS` into an MCP server and a Node
 * request handler; every rule stays in `NotesService`.
 */

export interface McpServerInfo {
  version: string;
  /** The user's reply budgets that passed the check, read once per request (file `02` B5). None: every profile uses its own. */
  budgets?: () => BudgetOverrides;
}

/**
 * The MCP result of a tool result: one text block whose text is exactly one
 * JSON object (the one serializer, `renderResult`). There is no
 * `structuredContent` on purpose: clients differ in what they give the model
 * (some only `structuredContent`, some both, so the data arrives twice), while
 * every client gives it the text.
 */
export function toCallToolResult(result: ToolResult): CallToolResult {
  return renderResult(result);
}

/**
 * A fresh MCP server (one per request: serving is stateless) with every tool
 * wired to `dispatch`, bound to this request's reply budget. Every reply passes
 * the final check (`checkReply`) after the router added what it adds.
 */
export function createMindStreamServer(dispatch: ToolDispatcher, info: McpServerInfo, context: ReplyContext): McpServer {
  const server = new McpServer({ name: "mindstream", version: info.version }, { instructions: SERVER_INSTRUCTIONS });
  for (const tool of MCP_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: fromJsonSchema(tool.inputSchema as JsonSchemaType),
        annotations: tool.annotations,
      },
      async (args: unknown) => toCallToolResult(checkReply(await dispatch(tool.name, args, context), tool, context))
    );
  }
  for (const prompt of PROMPTS) {
    server.registerPrompt(prompt.name, { title: prompt.title, description: prompt.description, argsSchema: fromJsonSchema(promptArgsSchema(prompt)) }, (args: unknown) => ({
      messages: [{ role: "user", content: { type: "text", text: prompt.build(promptArgsOf(args)) } }],
    }));
  }
  return server;
}

/** The JSON Schema of a prompt's arguments: an object whose properties are text. */
function promptArgsSchema(prompt: PromptDefinition): JsonSchemaType {
  const properties = Object.fromEntries(prompt.arguments.map((a) => [a.name, { type: "string", description: a.description }]));
  const required = prompt.arguments.filter((a) => a.required).map((a) => a.name);
  return { type: "object", properties, required, additionalProperties: false } as JsonSchemaType;
}

/** The text values a client sent; anything else is ignored. */
function promptArgsOf(args: unknown): Record<string, string | undefined> {
  const input = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * The reply budget of the request the SDK serves, from the path of its URL.
 * The path gate of `McpHttpServer` let only known paths through, so a miss here is a bug.
 */
export function contextOfRequest(request: Request | undefined, overrides: BudgetOverrides = {}): ReplyContext {
  const context = request ? contextOfPath(new URL(request.url).pathname, overrides) : undefined;
  if (!context) {
    throw new Error("An MCP request reached the server without a known path.");
  }
  return context;
}

/**
 * The web-standard MCP handler: serves the 2026-07-28 protocol, and 2025-era
 * clients statelessly. The SDK calls the factory once per HTTP request with
 * that request, so each request gets its own budget and no state is shared. The
 * user's budgets are read there, once: a change of the setting applies from the
 * next request.
 */
export function createMindStreamMcpHandler(dispatch: ToolDispatcher, info: McpServerInfo, onerror?: (error: Error) => void): McpHttpHandler {
  return createMcpHandler(({ requestInfo }) => createMindStreamServer(dispatch, info, contextOfRequest(requestInfo, info.budgets?.())), { onerror });
}

/** A Node `(req, res)` handler over the MCP handler, for `http.createServer`. */
export function createNodeMcpHandler(handler: McpHttpHandler, onerror?: (error: Error) => void): NodeMcpRequestHandler {
  return toNodeHandler(handler, { onerror });
}
