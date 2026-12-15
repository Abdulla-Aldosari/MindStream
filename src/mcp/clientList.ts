/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/** The AI clients the connection setup knows. Pure data, no `vscode` import. */

export type ClientId = "copilot" | "claude-code" | "cursor" | "cline" | "codex" | "vibe" | "kilo" | "zoo" | "antigravity" | "other";

export interface ClientChoice {
  id: ClientId;
  label: string;
  /** Shown beside the label in the list. */
  description: string;
}

/** The clients in the order the list shows them: Copilot first, because VS Code needs nothing pasted; Any other agent last. */
export const CLIENTS: readonly ClientChoice[] = [
  { id: "copilot", label: "GitHub Copilot", description: "Automatic in VS Code" },
  { id: "claude-code", label: "Claude Code", description: "Step-by-step guide" },
  { id: "cursor", label: "Cursor", description: "~/.cursor/mcp.json" },
  { id: "cline", label: "Cline", description: "Cline MCP settings" },
  { id: "codex", label: "Codex", description: "~/.codex/config.toml" },
  { id: "vibe", label: "Mistral Vibe", description: "~/.vibe/config.toml" },
  { id: "kilo", label: "Kilo Code", description: "~/.config/kilo/kilo.jsonc" },
  { id: "zoo", label: "Zoo Code", description: "Edit Global MCP" },
  { id: "antigravity", label: "Google Antigravity", description: "~/.gemini/config/mcp_config.json" },
  { id: "other", label: "Any other agent", description: "URL, header, and a prompt" },
];

/**
 * The address of a client's entry: the plain address plus `/<client-id>`, so
 * the server knows the client from the path and gives it the client's reply
 * budget. Any other agent keeps the plain address (the `safe` budget).
 */
export function clientUrl(baseUrl: string, client: ClientId): string {
  return client === "other" ? baseUrl : `${baseUrl}/${client}`;
}
