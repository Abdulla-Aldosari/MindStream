/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ClientId } from "./clientList";
import { ClientConfigInput, buildClientConfig, entryText, wholeFileText } from "./clientConfigs";

/**
 * What a client page shows, built as plain data (no `vscode` import) so every
 * rule is unit-tested. The page never receives the real token: it gets a masked
 * copy to draw, plus the id of each copy button. The extension host keeps the
 * token and answers a copy request itself.
 */

/** What a copy button copies. The id travels to the host; the text never reaches the page. */
export type GuideCopyId = "name" | "url" | "header" | "command" | "entry" | "file" | "prompt";

/** A piece of code drawn to explain, never copied and never holding the real token. */
export interface GuideExample {
  label?: string;
  shown: string;
}

export interface GuideStep {
  text: string;
  example?: GuideExample;
}

export interface GuideField {
  label: string;
  /** What the page draws. Never holds the real token. */
  shown: string;
  copy?: GuideCopyId;
  /** The value is the token header: the page offers a show/hide control for it. */
  secret?: boolean;
}

export interface GuideMethod {
  /** Unique inside the client; the page uses the index for its tabs. */
  id: string;
  title: string;
  summary: string;
  steps: GuideStep[];
  fields: GuideField[];
  /** A block copied as a whole, drawn masked. */
  block?: { language: "shell" | "json" | "toml" | "text"; shown: string; copy: GuideCopyId };
  result?: GuideExample;
  note?: string;
}

export interface ClientGuide {
  id: ClientId;
  label: string;
  summary: string;
  methods: GuideMethod[];
}

export type GuideInput = ClientConfigInput;

/** What the page shows instead of the token. Same length for every token, so it says nothing about it. */
export const MASKED_TOKEN = "••••••••••••";

/** The placeholder the prompt and the examples hold where the user pastes the token. */
export const TOKEN_PLACEHOLDER = "<PASTE_TOKEN>";

/** The header exactly as a form takes it: no quotation marks. */
export function headerText(token: string): string {
  return `Authorization: Bearer ${token}`;
}

/** The same text with the token replaced, for drawing. */
export function masked(text: string, token: string): string {
  return text.split(token).join(MASKED_TOKEN);
}

export { buildClientConfig, entryText, wholeFileText };

/** The two spaces of one indentation level in the JSON a page shows. */
const INDENT = "  ";

/** Indents every line of a text by `levels` levels. */
function indent(text: string, levels: number): string {
  const pad = INDENT.repeat(levels);
  return text
    .split("\n")
    .map((line) => `${pad}${line}`)
    .join("\n");
}

/** The entry of a JSON client as an object, for the whole-file text. */
function jsonBody(client: ClientId, input: GuideInput): Record<string, unknown> {
  const entry = JSON.parse(`{${buildClientConfig(client, input).text}}`) as Record<string, Record<string, unknown>>;
  return entry[input.serverName];
}

const NAME_FIELD = (input: GuideInput): GuideField => ({ label: "Name", shown: input.serverName, copy: "name" });
const URL_FIELD = (input: GuideInput): GuideField => ({ label: "URL", shown: input.url, copy: "url" });
const HEADER_FIELD = (input: GuideInput): GuideField => ({
  label: "Headers",
  shown: masked(headerText(input.token), input.token),
  copy: "header",
  secret: true,
});

/** Where a client's file is, one line per system, for the first step of a file way. */
function paths(lines: string[]): GuideExample {
  return { label: "Where the file is:", shown: lines.join("\n") };
}

/**
 * The two ways of a JSON file client, by the state of the file: an empty or new
 * file needs the whole text; a file with content needs only the entry.
 */
function fileMethods(client: ClientId, input: GuideInput, spec: { file: string; key: string; where: GuideExample; keyHint?: string; editorNote?: string }): GuideMethod[] {
  const body = jsonBody(client, input);
  const config = buildClientConfig(client, input);
  const whole = wholeFileText(spec.key, input.serverName, body);
  const hint = `${INDENT}... paste the copied entry here ...`;
  const empty = `"${spec.key}": {\n${hint}\n}`;
  const afterEntry = `{\n  "${spec.key}": {\n${indent(masked(config.text, input.token), 2)}\n  }\n}`;
  return [
    {
      id: "empty",
      title: "The file is empty or new",
      summary: `Use this when ${spec.file} does not exist or has nothing in it.`,
      steps: [
        { text: `Open ${spec.file}. Create the file if it does not exist.`, example: spec.where },
        { text: "Paste the whole text below into the file, replacing what is there, then save." },
      ],
      fields: [],
      block: { language: "json", shown: masked(whole, input.token), copy: "file" },
      note: [spec.keyHint, spec.editorNote].filter(Boolean).join(" ") || undefined,
    },
    {
      id: "content",
      title: "The file already has content",
      summary: `Use this when ${spec.file} already holds other settings: only the entry is added.`,
      steps: [
        { text: `Open ${spec.file}.`, example: spec.where },
        { text: `Find the "${spec.key}" object. Create it if it is missing.`, example: { label: `Paste the copied entry between its braces:`, shown: empty } },
        { text: "Paste the entry below inside it, with a comma after the previous entry if other servers are there. Save the file." },
      ],
      fields: [],
      block: { language: "json", shown: masked(config.text, input.token), copy: "entry" },
      result: { label: "The file then looks like this:", shown: afterEntry },
      note: ["The entry has no braces of its own: they are already in the file. Keep a comma between two entries.", spec.editorNote].filter(Boolean).join(" "),
    },
  ];
}

/** Cursor is not an extension: a Cursor window reaches the MindStream of the editor that shows the panel, and the Cursor IDE has its own port. */
const CURSOR_EDITOR_NOTE =
  "Cursor has no extension for other editors. Use this address when a Cursor window (the agent or the Cursor IDE) should reach the MindStream of the editor that shows this panel. If MindStream is installed inside the Cursor IDE, open this panel there instead: it has its own port.";

const FAQ_NOTE = "A VS Code window with your project folder must stay open: MindStream serves a folder only while its window is open.";

const COPILOT_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "copilot",
  label: "GitHub Copilot",
  summary: "Automatic in VS Code.",
  methods: [
    {
      id: "vscode",
      title: "In VS Code",
      summary: "Nothing to copy: Copilot in VS Code finds MindStream by itself.",
      steps: [{ text: "Open the Command Palette and run MCP: List Servers." }, { text: "MindStream is in the list. Choose it to see its tools or its output." }],
      fields: [],
      note: `The screens can look different between VS Code versions. ${FAQ_NOTE}`,
    },
    {
      id: "cli",
      title: "The Copilot CLI",
      summary: "Only for the Copilot CLI in a terminal. It saves the server for your user in ~/.copilot/mcp-config.json.",
      steps: [{ text: "Open a terminal where the copilot command works." }, { text: "Run the command below once." }],
      fields: [],
      block: { language: "shell", shown: masked(buildClientConfig("copilot", input).text, input.token), copy: "command" },
      note: "If the terminal says copilot was not found, install the Copilot CLI first.",
    },
  ],
});

const CLAUDE_FILE = ["Windows:  %USERPROFILE%\\.claude.json", "          (C:\\Users\\<your name>\\.claude.json)", "macOS:    ~/.claude.json", "Linux:    ~/.claude.json"];

const CLAUDE_GUIDE = (input: GuideInput): ClientGuide => {
  const config = buildClientConfig("claude-code", input);
  const entry = entryText(input.serverName, { type: "http", url: input.url, headers: { Authorization: `Bearer ${input.token}` } });
  const place = `"mcpServers": {\n${INDENT}... paste the copied entry here ...\n}`;
  return {
    id: "claude-code",
    label: "Claude Code",
    summary: "Step-by-step guide.",
    methods: [
      {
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
          NAME_FIELD(input),
          { label: "Transport", shown: "HTTP (remote)" },
          URL_FIELD(input),
          HEADER_FIELD(input),
          { label: "Scope", shown: "User (available in all your projects)" },
        ],
        note: "Paste the header exactly as it is shown, with no quotation marks. The form can look a little different between Claude Code versions.",
      },
      {
        id: "terminal",
        title: "With the Claude Code CLI",
        summary: "Needs the standalone Claude Code CLI. The VS Code extension keeps its own copy and does not put claude on your PATH.",
        steps: [{ text: "Open a terminal where the claude command works." }, { text: "Run the command below once." }],
        fields: [],
        block: { language: "shell", shown: masked(config.text, input.token), copy: "command" },
        note: "If the terminal says claude is not recognized, use the chat way, or install the standalone CLI first.",
      },
      {
        id: "json",
        title: "By editing ~/.claude.json",
        summary: "For people who prefer to edit the file themselves.",
        steps: [
          {
            text: "Open the file .claude.json in your home folder. In VS Code, choose File > Open File and type its path; the name starts with a dot, so a file browser may hide it.",
            example: paths(CLAUDE_FILE),
          },
          {
            text: "Find the top-level mcpServers object. Create it if it is missing; do not use the one inside a project.",
            example: { label: "Paste the copied entry between its braces:", shown: place },
          },
          { text: "Paste the entry below inside it, with a comma after the previous entry if other servers are there." },
          { text: "Save the file, then reload Claude Code." },
        ],
        fields: [],
        block: { language: "json", shown: masked(entry, input.token), copy: "entry" },
        result: { label: "The file then looks like this:", shown: `${INDENT}"mcpServers": {\n${indent(masked(entry, input.token), 2)}\n${INDENT}}` },
        note: "The entry has no braces of its own: they are already in the file. Claude Code writes this file for itself (your account, your projects, and the MCP servers), so change only the mcpServers object and keep a copy of the file first.",
      },
    ],
  };
};

const CURSOR_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "cursor",
  label: "Cursor",
  summary: "~/.cursor/mcp.json",
  methods: fileMethods("cursor", input, {
    file: "~/.cursor/mcp.json",
    key: "mcpServers",
    where: paths(["Windows:  %USERPROFILE%\\.cursor\\mcp.json", "macOS:    ~/.cursor/mcp.json", "Linux:    ~/.cursor/mcp.json"]),
    keyHint: "This is the global file: every project you open in Cursor sees the server. Cursor's cloud agents do not read it.",
    editorNote: CURSOR_EDITOR_NOTE,
  }),
});

const CLINE_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "cline",
  label: "Cline",
  summary: "Cline MCP settings",
  methods: fileMethods("cline", input, {
    file: "cline_mcp_settings.json",
    key: "mcpServers",
    where: {
      label: "How to open it:",
      shown: "In the Cline panel, click the MCP Servers icon in the top toolbar,\nopen the Configure tab, then click Configure MCP Servers.",
    },
    keyHint: 'Keep "type": "streamableHttp": without it Cline assumes the old SSE transport. The Remote Servers form of Cline has no header field, so it cannot carry the token.',
  }),
});

/** A TOML client: a table is appended to a file, so an empty and a non-empty file take the same text. */
function tomlMethod(client: ClientId, input: GuideInput, spec: { file: string; where: GuideExample; note: string; steps?: string[] }): GuideMethod[] {
  const text = buildClientConfig(client, input).text;
  return [
    {
      id: "toml",
      title: `By editing ${spec.file}`,
      summary: `The same text for a new file and for a file that already has content: it is added at the end.`,
      steps: [
        { text: `Open ${spec.file}. Create the file if it does not exist.`, example: spec.where },
        { text: "Paste the text below at the end of the file, then save." },
        ...(spec.steps ?? []).map((step) => ({ text: step })),
      ],
      fields: [],
      block: { language: "toml", shown: masked(text, input.token), copy: "entry" },
      note: spec.note,
    },
  ];
}

const CODEX_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "codex",
  label: "Codex",
  summary: "~/.codex/config.toml",
  methods: tomlMethod("codex", input, {
    file: "~/.codex/config.toml",
    where: paths(["Windows:  %USERPROFILE%\\.codex\\config.toml", "macOS:    ~/.codex/config.toml", "Linux:    ~/.codex/config.toml"]),
    note: "Codex has no command that carries a token: its add command reads the token from an environment variable, so the file is the way.",
  }),
});

const VIBE_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "vibe",
  label: "Mistral Vibe",
  summary: "~/.vibe/config.toml",
  methods: tomlMethod("vibe", input, {
    file: "~/.vibe/config.toml",
    where: paths(["Windows:  %USERPROFILE%\\.vibe\\config.toml", "macOS:    ~/.vibe/config.toml", "Linux:    ~/.vibe/config.toml"]),
    steps: ["To check, type /mcp in the Vibe chat: it lists mindstream as enabled."],
    note: "The Vibe extension has no screen to add or list MCP servers: the file is the only way. If the file already has other [[mcp_servers]] tables, add these after them.",
  }),
});

const KILO_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "kilo",
  label: "Kilo Code",
  summary: "~/.config/kilo/kilo.jsonc",
  methods: fileMethods("kilo", input, {
    file: "~/.config/kilo/kilo.jsonc",
    key: "mcp",
    where: paths(["Windows:  %USERPROFILE%\\.config\\kilo\\kilo.jsonc", "macOS:    ~/.config/kilo/kilo.jsonc", "Linux:    ~/.config/kilo/kilo.jsonc"]),
    keyHint:
      'The object is named "mcp", not "mcpServers". The type must be "remote": the usual values are refused. Kilo\'s MCP Servers screen only lists servers; it cannot add one by hand.',
  }),
});

const ZOO_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "zoo",
  label: "Zoo Code",
  summary: "Edit Global MCP",
  methods: fileMethods("zoo", input, {
    file: "mcp_settings.json",
    key: "mcpServers",
    where: {
      label: "How to open it:",
      shown: 'In Zoo Code, open Settings, then MCP Servers, then click Edit Global MCP\n(not Edit Project MCP). A new file holds { "mcpServers": {} }.',
    },
    keyHint: 'The type is "streamable-http", with a dash (Cline writes it differently). The MCP Marketplace button installs prepared servers only.',
  }),
});

const ANTIGRAVITY_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "antigravity",
  label: "Google Antigravity",
  summary: "~/.gemini/config/mcp_config.json",
  methods: fileMethods("antigravity", input, {
    file: "~/.gemini/config/mcp_config.json",
    key: "mcpServers",
    where: paths(["Windows:  %USERPROFILE%\\.gemini\\config\\mcp_config.json", "macOS:    ~/.gemini/config/mcp_config.json", "Linux:    ~/.gemini/config/mcp_config.json"]),
    keyHint: "The file can exist with nothing in it (zero bytes): then use this way.",
  }),
});

/**
 * The prompt the user gives to an agent that has no page here. It holds the
 * address, the header name, and the entry name, and a placeholder where the
 * token goes: the real token would pass through the AI provider and stay in the
 * chat history, so it is never in the prompt.
 */
export function promptText(input: GuideInput): string {
  return [
    `Add an MCP server named "${input.serverName}" to my configuration, for every project.`,
    `It is a Streamable HTTP server at ${input.url}.`,
    `Send the header: Authorization: Bearer ${TOKEN_PLACEHOLDER}`,
    "I will paste the real token myself. Do not ask me to send it to you, and do not write it anywhere else.",
    "Use the setup way your own documentation describes for a remote server with a header.",
    "Use the exact transport value your documentation names for it, and tell me which value and which file or screen you used.",
    "Do not guess: if you are not sure of a path or a field, ask me.",
  ].join("\n");
}

const OTHER_GUIDE = (input: GuideInput): ClientGuide => ({
  id: "other",
  label: "Any other agent",
  summary: "URL, header, and a prompt",
  methods: [
    {
      id: "values",
      title: "The values",
      summary: "For any agent that speaks Streamable HTTP and lets you set a header.",
      steps: [{ text: "Add a remote MCP server in your agent with these values. Paste the header exactly as shown, with no quotation marks." }],
      fields: [NAME_FIELD(input), URL_FIELD(input), HEADER_FIELD(input)],
      note: "Each agent names its transport differently (for example streamable-http, streamableHttp, or remote): use the value its own documentation gives.",
    },
    {
      id: "prompt",
      title: "Ask your agent to do it",
      summary: "Give this prompt to your agent. It sets itself up from its own documentation. The prompt never holds the token.",
      steps: [
        { text: "Copy the prompt below and paste it into your agent's chat." },
        { text: "When the agent is done, copy the header with the button on the first tab and paste the token where the agent says." },
      ],
      fields: [],
      block: { language: "text", shown: promptText(input), copy: "prompt" },
      note: "An agent can still be wrong: check the file or screen it names before you trust it.",
    },
  ],
});

const GUIDE_BUILDERS: Record<ClientId, (input: GuideInput) => ClientGuide> = {
  copilot: COPILOT_GUIDE,
  "claude-code": CLAUDE_GUIDE,
  cursor: CURSOR_GUIDE,
  cline: CLINE_GUIDE,
  codex: CODEX_GUIDE,
  vibe: VIBE_GUIDE,
  kilo: KILO_GUIDE,
  zoo: ZOO_GUIDE,
  antigravity: ANTIGRAVITY_GUIDE,
  other: OTHER_GUIDE,
};

/**
 * The page of one client. Throws, like `buildClientConfig`, when the token, the
 * address, or the name could break out of a quoted value; nothing is built then.
 */
export function buildGuide(client: ClientId, input: GuideInput): ClientGuide {
  buildClientConfig(client, input);
  return GUIDE_BUILDERS[client](input);
}

/** Every copy id a page lists, for the host to check a request against. */
export function copyIdsOf(guide: ClientGuide): GuideCopyId[] {
  const ids = new Set<GuideCopyId>();
  for (const method of guide.methods) {
    for (const field of method.fields) {
      if (field.copy) {
        ids.add(field.copy);
      }
    }
    if (method.block) {
      ids.add(method.block.copy);
    }
  }
  return [...ids];
}

/**
 * What the host puts on the clipboard for a copy button of a client, or
 * `undefined` for an id the client's page does not list. The id travels from
 * the page; the text is built here from the current values, never from the page.
 */
export function copyTextFor(client: ClientId, id: unknown, input: GuideInput): string | undefined {
  if (typeof id !== "string" || !copyIdsOf(buildGuide(client, input)).includes(id as GuideCopyId)) {
    return undefined;
  }
  const config = buildClientConfig(client, input);
  switch (id as GuideCopyId) {
    case "name":
      return input.serverName;
    case "url":
      return input.url;
    case "header":
      return headerText(input.token);
    case "prompt":
      return promptText(input);
    case "file": {
      const key = client === "kilo" ? "mcp" : "mcpServers";
      return wholeFileText(key, input.serverName, jsonBody(client, input));
    }
    case "command":
    case "entry":
      return claudeEntryOrConfig(client, input, id as GuideCopyId, config.text);
  }
}

/** Claude Code's file entry carries its own `type`; every other client's entry or command is its config text. */
function claudeEntryOrConfig(client: ClientId, input: GuideInput, id: GuideCopyId, text: string): string {
  if (client === "claude-code" && id === "entry") {
    return entryText(input.serverName, { type: "http", url: input.url, headers: { Authorization: `Bearer ${input.token}` } });
  }
  return text;
}
