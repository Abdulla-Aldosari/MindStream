/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ClientId } from "./clientList";

/**
 * Pure builders of the text a user pastes into each AI client's own
 * configuration. Every text is one global entry, the same for every project:
 * MindStream never edits another tool's file and never writes the token into a
 * file of the project (such a file can be committed). No `vscode` import.
 */

export interface ClientConfigInput {
  url: string;
  token: string;
  /** The name of the entry in the client's configuration. */
  serverName: string;
}

export interface ClientConfig {
  text: string;
  language: "json" | "toml" | "shell" | "text";
  /** A full sentence: where the text goes. Always a global place, never a project file. */
  where: string;
}

/** The token is generated as base64url; anything else could break out of a shell command or a quoted value. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
/** A URL without a character that could break out of a quoted value. */
const URL_PATTERN = /^https?:\/\/[^\s"'`$\\]+$/;
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

function check(input: ClientConfigInput): void {
  if (!TOKEN_PATTERN.test(input.token)) {
    throw new Error("The MCP token has characters a configuration cannot carry safely.");
  }
  if (!URL_PATTERN.test(input.url)) {
    throw new Error("The MCP address has characters a configuration cannot carry safely.");
  }
  if (!NAME_PATTERN.test(input.serverName)) {
    throw new Error("The MCP server name must be letters, digits, dashes, and underscores.");
  }
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** The text for one client. Throws when the token, address, or name could not be carried safely. */
export function buildClientConfig(client: ClientId, input: ClientConfigInput): ClientConfig {
  check(input);
  const { url, token, serverName } = input;
  const headers = { Authorization: `Bearer ${token}` };
  switch (client) {
    case "copilot":
      return {
        text: `copilot mcp add --transport http --header "Authorization: Bearer ${token}" ${serverName} ${url}`,
        language: "shell",
        where:
          "GitHub Copilot in VS Code needs nothing pasted. Only for the Copilot CLI: run this command once in a terminal where the copilot command works; it saves the server in ~/.copilot/mcp-config.json.",
      };
    case "claude-code":
      return {
        text: `claude mcp add --transport http --scope user ${serverName} ${url} --header "Authorization: Bearer ${token}"`,
        language: "shell",
        where:
          "Run this command once in a terminal where the claude command works. The Claude Code extension for VS Code does not add claude to your PATH, so it needs the standalone Claude Code CLI; without it, type /mcp in the Claude Code chat and add the server there. --scope user stores it for your user, so every project sees it.",
      };
    case "codex":
      return {
        text: [`[mcp_servers.${serverName}]`, `url = ${JSON.stringify(url)}`, `http_headers = { "Authorization" = ${JSON.stringify(`Bearer ${token}`)} }`].join("\n"),
        language: "toml",
        where: "Add this table to ~/.codex/config.toml (create the file if it does not exist).",
      };
    case "vibe":
      return {
        text: [
          "[[mcp_servers]]",
          `name = ${JSON.stringify(serverName)}`,
          'transport = "streamable-http"',
          `url = ${JSON.stringify(url)}`,
          "",
          "[mcp_servers.headers]",
          `Authorization = ${JSON.stringify(`Bearer ${token}`)}`,
        ].join("\n"),
        language: "toml",
        where: "Add these tables to ~/.vibe/config.toml (create the file if it does not exist).",
      };
    case "cursor":
      return { text: entryText(serverName, { url, headers }), language: "json", where: "Add this entry inside the mcpServers object of ~/.cursor/mcp.json." };
    case "cline":
      return {
        text: entryText(serverName, { type: "streamableHttp", url, headers, disabled: false, autoApprove: [] }),
        language: "json",
        where: "Add this entry inside the mcpServers object of cline_mcp_settings.json (in Cline: MCP Servers, Configure, Configure MCP Servers).",
      };
    case "kilo":
      return {
        text: entryText(serverName, { type: "remote", url, headers }),
        language: "json",
        where: "Add this entry inside the mcp object of ~/.config/kilo/kilo.jsonc (create the object if the file has none).",
      };
    case "zoo":
      return {
        text: entryText(serverName, { type: "streamable-http", url, headers, disabled: false, alwaysAllow: [] }),
        language: "json",
        where: "Add this entry inside the mcpServers object of mcp_settings.json (in Zoo Code: Settings, MCP Servers, Edit Global MCP).",
      };
    case "antigravity":
      return { text: entryText(serverName, { url, headers }), language: "json", where: "Add this entry inside the mcpServers object of ~/.gemini/config/mcp_config.json." };
    case "other":
      return {
        text: `URL: ${url}\nHeader: Authorization: Bearer ${token}`,
        language: "text",
        where: "Give any MCP client that speaks Streamable HTTP this address and this header.",
      };
  }
}

/** The `"name": { ... }` entry without the outer braces, so it fits inside an object already in a file. */
export function entryText(serverName: string, body: Record<string, unknown>): string {
  const lines = json({ [serverName]: body }).split("\n");
  return lines
    .slice(1, -1)
    .map((line) => line.slice(2))
    .join("\n");
}

/** A whole file holding the entry under `key`, for a file that is empty or new. */
export function wholeFileText(key: string, serverName: string, body: Record<string, unknown>): string {
  return json({ [key]: { [serverName]: body } });
}
