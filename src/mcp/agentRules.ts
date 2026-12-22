/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import {
  DATA_FILE_RULE,
  DATA_RULE,
  DESCRIPTION_TOOLS_RULE,
  LIST_RULE,
  MARKDOWN_RULE,
  ORDERED_NOTES_RULE,
  PARALLEL_RULE,
  RESTART_RULE,
  SHOW_IN_SIDEBAR_RULE,
  STATUS_START_RULE,
  TABLE_PAGE_RULE,
  TABLE_SPACES_RULE,
  TASKS_RULE,
  USER_FIRST_RULE,
  WORK_PAUSED_RULE,
} from "./toolKit";
import { wrapRules } from "./wrapRules";

/**
 * The rules snippet a user copies into the rules file of their AI agent. Tools
 * alone do not tell an agent when a note is worth suggesting. This is the
 * baseline for every client; the MCP prompts add shortcuts for the clients that
 * show them. Pure text, no `vscode`.
 *
 * The rules are general criteria, not a procedure: each user has their own way
 * with notes, so the text says the agent suggests and the user decides, and that
 * the user's own instructions come first (except the rule on the data file).
 * The rules stay short: the tool descriptions and the server instructions carry
 * the other details (statuses, workspace), so nothing is said twice. The
 * Work Pause note is the user's own note for a long absence: nothing here tells
 * an agent to read it, and no tool writes it.
 */
export const AGENT_RULES_COPIED_MESSAGE =
  "MindStream agent rules copied. Paste them into your agent's rules file (for example AGENTS.md, CLAUDE.md, or .cursor/rules), so it knows how to work with your notes: it suggests, and you decide.";

/**
 * The version of the rules snippet below. The user copies the snippet into their
 * own rules file, where MindStream can no longer change it, so a version number
 * is the only way to tell a copy that is out of date from the current one.
 *
 * Raise it whenever the MEANING of the rules, a tool name, or a refusal code they
 * mention changes. Rewording alone does not raise it. The number is in the heading
 * of the snippet (`AGENT_RULES_HEADING`), in `SERVER_INSTRUCTIONS` (above version 1), and in the
 * `project_summary` data, so an agent can compare it with the copy it was given.
 */
export const AGENT_RULES_VERSION = 1;

/** The start of the heading of every version of the rules snippet: an agent looks for it, then reads the number after it. */
export const AGENT_RULES_HEADING_PREFIX = "## MindStream notes (MCP) - rules v";

/** The heading of the current snippet, such as `## MindStream notes (MCP) - rules v1`. */
export const AGENT_RULES_HEADING = `${AGENT_RULES_HEADING_PREFIX}${AGENT_RULES_VERSION}`;

/**
 * The rule sentences the copied snippet takes from `toolKit.ts`, in this order. `SERVER_INSTRUCTIONS` uses the ones an
 * agent needs before it opens a tool; the others reach every agent in a tool's description or in a refusal's `fix`.
 * The two sentences of file `10` D9 share one item.
 */
export const SHARED_RULES: readonly string[] = [
  TASKS_RULE,
  ORDERED_NOTES_RULE,
  LIST_RULE,
  DESCRIPTION_TOOLS_RULE,
  `${TABLE_PAGE_RULE} ${TABLE_SPACES_RULE}`,
  PARALLEL_RULE,
  RESTART_RULE,
  WORK_PAUSED_RULE,
];

export const AGENT_RULES_SOURCE = `${AGENT_RULES_HEADING}

- MindStream's tools hold the user's notes. Follow each tool's description; the user's own rules come first, except the rule on the data file below.
- When something worth keeping comes up outside the task (a problem, a decision, work for later, a hand-off), suggest a note; call \`add_note\` only after the user agrees.
- Notes are the user's records, not facts about the project: read them only when the work is about notes. Completed, canceled, and archived notes are history.
${SHARED_RULES.map((rule) => `- ${rule}`).join("\n")}
- ${DATA_FILE_RULE}
- If the MindStream tools are missing or fail with 401/Unauthorized, or the VS Code window of the project is closed, ask the user to run "MindStream: Connect an AI agent (MCP)", paste the entry into this client, and reconnect.
`;

/** The longest line of the copied snippet, in characters (a single backticked name or link is never split, so it may run over). */
export const AGENT_RULES_WIDTH = 100;

/**
 * The snippet the user copies, and the text of `docs/mindStreamAgentDefaultRules.md`: `AGENT_RULES_SOURCE` broken
 * into lines of at most `AGENT_RULES_WIDTH` characters, so it reads well in a rules file. A line break inside a
 * paragraph or list item is a space to every reader, so wrapping never changes the meaning (and never raises
 * `AGENT_RULES_VERSION`); `unwrapRules(AGENT_RULES)` is `AGENT_RULES_SOURCE`.
 */
export const AGENT_RULES = wrapRules(AGENT_RULES_SOURCE, AGENT_RULES_WIDTH);

/**
 * What to tell the user when the rules file they copied is older than the current version, or `undefined` for version 1:
 * no older copy can exist then, so the sentence would only take space.
 */
export function rulesVersionRule(version: number): string | undefined {
  if (version <= 1) {
    return undefined;
  }
  return `The current MindStream agent rules are v${version}. If the user's rules file has the heading "${AGENT_RULES_HEADING_PREFIX}" followed by a lower number, tell the user once that the rules are out of date and can be copied again with "MindStream: Copy agent rules for MCP".`;
}

/** The most characters the server instructions may have: a client was seen to cut them after 4,096, and what is cut never reaches the agent. */
export const MAX_SERVER_INSTRUCTIONS = 4096;

/**
 * The instructions the server sends when a client connects (MCP `instructions`). Clients that support it put this in
 * the model's context, so the core rules reach the agent without the user copying anything. They hold only what an agent
 * needs before it opens a tool, the most important rules first; the rest is in the description of the tool it is about.
 */
export const SERVER_INSTRUCTIONS = [
  "MindStream keeps this project's notes: what is pending, what is in progress, and what must be verified by hand.",
  USER_FIRST_RULE,
  DATA_FILE_RULE,
  "Pass the absolute path of your project root as workspace in every call. If a call answers WORKSPACE_NOT_OPEN, tell the user; do not guess another path.",
  DATA_RULE,
  STATUS_START_RULE,
  TASKS_RULE,
  DESCRIPTION_TOOLS_RULE,
  PARALLEL_RULE,
  RESTART_RULE,
  ORDERED_NOTES_RULE,
  SHOW_IN_SIDEBAR_RULE,
  MARKDOWN_RULE,
  TABLE_SPACES_RULE,
  rulesVersionRule(AGENT_RULES_VERSION),
]
  .filter((rule) => rule !== undefined)
  .join(" ");
