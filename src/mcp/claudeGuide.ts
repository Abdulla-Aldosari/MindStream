/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { buildClientConfig } from "./clientConfigs";

/**
 * What the Claude Code guide panel shows, built as plain data (no `vscode`
 * import) so every rule is unit-tested. The page never receives the real
 * token: it gets a masked copy to draw, plus the id of each copy button. The
 * extension host keeps the token and answers a copy request itself, so a
 * script in the page has nothing to read.
 */

/** The three ways to connect Claude Code, in the order the guide lists them. */
export type GuideMethodId = "panel" | "terminal" | "json";

/**
 * What a copy button copies. The id travels to the host; the text never reaches
 * the page. Transport and scope have no id: the form takes them as a choice
 * from a list, not as text to paste.
 */
export type GuideCopyId = "name" | "url" | "header" | "command" | "json";

/** A piece of code drawn under a step or after a block, to show what to expect. It is never copied. */
export interface GuideExample {
  label?: string;
  /** Never holds the real token. */
  shown: string;
}

export interface GuideStep {
  text: string;
  /** Drawn under the step's text. */
  example?: GuideExample;
}

export interface GuideField {
  label: string;
  /** What the page draws. Never holds the real token. */
  shown: string;
  /** The button that copies this value, when it has one. */
  copy?: GuideCopyId;
  /** The value is the token header: the page offers a show/hide control for it. */
  secret?: boolean;
}

export interface GuideMethod {
  id: GuideMethodId;
  title: string;
  /** One sentence: when this way fits. */
  summary: string;
  /** Numbered steps; a step can carry an example. */
  steps: GuideStep[];
  /** The values to enter, for the panel way. */
  fields: GuideField[];
  /** A block of text to copy as a whole (the command, the JSON), drawn masked. */
  block?: { language: "shell" | "json"; shown: string; copy: GuideCopyId };
  /** What the result should look like once the block is used. Never copied. */
  result?: GuideExample;
  /** A sentence to read after the steps, such as what the way needs. */
  note?: string;
}

export interface GuideData {
  title: string;
  intro: string;
  methods: GuideMethod[];
  /** A closing sentence about the token. */
  footer: string;
}

export interface GuideInput {
  url: string;
  token: string;
  serverName: string;
}

/** What the page shows instead of the token. Same length for every token, so it says nothing about it. */
export const MASKED_TOKEN = "••••••••••••";

/** The name Claude Code lists the server under, as the user types it in its form. */
export const GUIDE_SERVER_NAME = "Mindstream";

const TRANSPORT_TEXT = "HTTP (remote)";
const SCOPE_TEXT = "User (available in all your projects)";
/** The two spaces of one indentation level in the JSON the guide shows. */
const INDENT = "  ";

/** The header exactly as the form takes it: no quotation marks. */
export function headerText(token: string): string {
  return `Authorization: Bearer ${token}`;
}

/**
 * The entry to paste inside the top-level `mcpServers` object of
 * `~/.claude.json`: the name and its object only, with no braces around it, so
 * it fits between the braces already in the file.
 */
export function jsonEntryText(input: GuideInput): string {
  const whole = JSON.stringify({ [GUIDE_SERVER_NAME]: { type: "http", url: input.url, headers: { Authorization: `Bearer ${input.token}` } } }, null, 2);
  // Drop the outer braces and one indentation level.
  return whole
    .split("\n")
    .slice(1, -1)
    .map((line) => line.slice(INDENT.length))
    .join("\n");
}

/** The `mcpServers` object of the file with the entry inside it, as the file should look. */
export function jsonResultText(input: GuideInput): string {
  const entry = jsonEntryText(input)
    .split("\n")
    .map((line) => `${INDENT}${INDENT}${line}`)
    .join("\n");
  return `${INDENT}"mcpServers": {\n${entry}\n${INDENT}}`;
}

/** Where `.claude.json` is on each system: the home folder of the user who runs Claude Code. */
const FILE_PATHS_TEXT = [
  "Windows:  %USERPROFILE%\\.claude.json",
  "          (C:\\Users\\<your name>\\.claude.json)",
  "macOS:    ~/.claude.json",
  "          (/Users/<your name>/.claude.json)",
  "Linux:    ~/.claude.json",
  "          (/home/<your name>/.claude.json)",
].join("\n");

/** The empty `mcpServers` object with a hint of where the entry goes. */
const JSON_PLACE_TEXT = `"mcpServers": {\n${INDENT}... paste the copied entry here ...\n}`;

/** The terminal command, from the same builder the other clients use, so the two never differ. */
export function commandText(input: GuideInput): string {
  return buildClientConfig("claude-code", input).text;
}

/** The same text with the token replaced, for drawing. */
function masked(text: string, token: string): string {
  return text.split(token).join(MASKED_TOKEN);
}

const PANEL_METHOD = (input: GuideInput): GuideMethod => ({
  id: "panel",
  title: "In the Claude Code chat",
  summary: "No terminal and no extra install. This is the way for the VS Code extension on its own.",
  steps: [
    { text: "Open the Claude Code chat in VS Code." },
    { text: "Type /mcp and open the MCP settings." },
    { text: "Choose to add a server." },
    { text: "Fill the form with the values below. Paste the ones that have a copy button; choose Transport and Scope from the form's own lists." },
    { text: "Save, then ask Claude to list your MindStream notes to check the connection." },
  ],
  fields: [
    { label: "Name", shown: GUIDE_SERVER_NAME, copy: "name" },
    { label: "Transport", shown: TRANSPORT_TEXT },
    { label: "URL", shown: input.url, copy: "url" },
    { label: "Headers", shown: masked(headerText(input.token), input.token), copy: "header", secret: true },
    { label: "Scope", shown: SCOPE_TEXT },
  ],
  note: "Paste the header exactly as it is shown, with no quotation marks. The form can look a little different between Claude Code versions.",
});

const TERMINAL_METHOD = (input: GuideInput): GuideMethod => ({
  id: "terminal",
  title: "With the Claude Code CLI",
  summary: "Needs the standalone Claude Code CLI. The VS Code extension keeps its own copy and does not put claude on your PATH.",
  steps: [{ text: "Open a terminal where the claude command works." }, { text: "Run the command below once." }],
  fields: [],
  block: { language: "shell", shown: masked(commandText(input), input.token), copy: "command" },
  note: "If the terminal says claude is not recognized, use the chat way above, or install the standalone CLI first.",
});

const JSON_METHOD = (input: GuideInput): GuideMethod => ({
  id: "json",
  title: "By editing ~/.claude.json",
  summary: "For people who prefer to edit the file themselves.",
  steps: [
    {
      text: "Open the file .claude.json in your home folder. In VS Code, choose File > Open File and type its path; the name starts with a dot, so a file browser may hide it.",
      example: { label: "Where the file is:", shown: FILE_PATHS_TEXT },
    },
    {
      text: "Find the top-level mcpServers object. Create it if it is missing; do not use the one inside a project.",
      example: { label: "Paste the copied entry between its braces:", shown: JSON_PLACE_TEXT },
    },
    { text: "Paste the entry below inside it, with a comma after the previous entry if other servers are there." },
    { text: "Save the file, then reload Claude Code." },
  ],
  fields: [],
  block: { language: "json", shown: masked(jsonEntryText(input), input.token), copy: "json" },
  result: { label: "The file then looks like this:", shown: masked(jsonResultText(input), input.token) },
  note: "The entry has no braces of its own: they are already in the file. Keep a comma between two entries. Claude Code writes this file for itself (your account, your projects, and the MCP servers), so change only the mcpServers object and keep a copy of the file first.",
});

/**
 * What the page draws. Throws, like `buildClientConfig`, when the token, the
 * address, or the name could break out of a quoted value; nothing is built then.
 */
export function buildGuide(input: GuideInput): GuideData {
  // Validates the token, the address, and the name once, before anything is built.
  commandText(input);
  return {
    title: "Connect Claude Code to MindStream",
    intro: "Claude Code reads the server from its own settings. Pick the way that fits you: all three save the same entry for your user, so every project sees it.",
    methods: [PANEL_METHOD(input), TERMINAL_METHOD(input), JSON_METHOD(input)],
    footer: "The token is a password for the notes of this computer. MindStream shows it hidden and never writes it into a file of your project.",
  };
}

/** What the host puts on the clipboard for a copy button, or `undefined` for an id it does not know. */
export function copyTextFor(id: unknown, input: GuideInput): string | undefined {
  switch (id) {
    case "name":
      return GUIDE_SERVER_NAME;
    case "url":
      return input.url;
    case "header":
      return headerText(input.token);
    case "command":
      return commandText(input);
    case "json":
      return jsonEntryText(input);
    default:
      return undefined;
  }
}
