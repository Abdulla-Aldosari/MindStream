/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { DATA_RULE, MARKDOWN_RULE, SHOW_IN_SIDEBAR_RULE, STATUS_RULE, USER_FIRST_RULE, WORK_PAUSE_NOTE_RULE } from "./toolKit";
import { wrapRules } from "./wrapRules";

/**
 * The rules snippet a user copies into the rules file of their AI agent. Tools
 * alone do not tell an agent when a note is worth suggesting. This is the
 * baseline for every client; the MCP prompts add shortcuts for the clients that
 * show them. Pure text, no `vscode`.
 *
 * The rules are general criteria, not a procedure: each user has their own way
 * with notes, so the text says the agent suggests and the user decides, and that
 * the user's own instructions replace these defaults. A hand-off between
 * conversations is an ordinary note the user agrees to; the Work Pause note is
 * the user's own note for a long absence: nothing here tells an agent to read it
 * on its own or ties it to a hand-off, and no tool writes it.
 */
export const AGENT_RULES_COPIED_MESSAGE =
  "MindStream agent rules copied. Paste them into your agent's rules file (for example AGENTS.md, CLAUDE.md, or .cursor/rules), so it knows how to work with your notes: it suggests, and you decide.";

/**
 * The one rule that names a hand-off. It is an ordinary note the user agrees to,
 * never the Work Pause note: the tests remove exactly this sentence before they
 * check that no text ties the Work Pause note to a hand-off.
 */
export const HANDOFF_RULE =
  'When the user wants to continue in a new conversation, suggest a note that says what was done and what comes next, in a category such as "Hand-Off". Write it only after the user agrees.';

/**
 * The version of the rules snippet below. The user copies the snippet into their
 * own rules file, where MindStream can no longer change it, so a version number
 * is the only way to tell a copy that is out of date from the current one.
 *
 * Raise it whenever the MEANING of the rules, a tool name, or a refusal code they
 * mention changes. Rewording alone does not raise it. The number is in the heading
 * of the snippet (`AGENT_RULES_HEADING`), in `SERVER_INSTRUCTIONS`, and in the
 * `project_summary` data, so an agent can compare it with the copy it was given.
 */
export const AGENT_RULES_VERSION = 1;

/** The start of the heading of every version of the rules snippet: an agent looks for it, then reads the number after it. */
export const AGENT_RULES_HEADING_PREFIX = "## MindStream notes (MCP) - rules v";

/** The heading of the current snippet, such as `## MindStream notes (MCP) - rules v1`. */
export const AGENT_RULES_HEADING = `${AGENT_RULES_HEADING_PREFIX}${AGENT_RULES_VERSION}`;

export const AGENT_RULES_SOURCE = `${AGENT_RULES_HEADING}

MindStream keeps this project's notes: what is pending, what is in progress, and what must be verified by hand. Use its tools instead of keeping that in the chat.

- ${USER_FIRST_RULE}
- Always pass the absolute path of your project root as \`workspace\`. If a tool answers WORKSPACE_NOT_OPEN, tell the user; do not guess another path. If it answers WORKSPACE_NOT_RESPONDING, read the note again before retrying a write: the first call may have been applied.
- Before working with the notes, call \`project_summary\` to see their state.
- Suggest, do not record on your own. The notes are the user's. When something comes up that is worth keeping and is outside the task at hand (a problem you found, a decision, a piece of information, or work for later), tell the user what you would write and suggest recording it as a note. Call \`add_note\` only after the user agrees.
- Fit each note to the user's own structure: read \`list_types_and_categories\` and choose the type and category that match what the note is (a plan goes where plans are kept). If nothing fits, suggest a new category or type and ask before creating it with \`add_category\`.
- ${HANDOFF_RULE}
- ${SHOW_IN_SIDEBAR_RULE.replace("focus_category", "`focus_category`").replace("revealInSidebar: true", "`revealInSidebar: true`").replace("add_note", "`add_note`")}
- When a note is about specific code, link it with \`codeLocation\` (the exact lines). When you changed code that you could not verify, suggest a "verify by hand" note with one task per manual check.
- If the user has told you when, where, and how to record notes (names, format, tasks), follow that instead of these defaults.
- To add findings to a note, use \`update_note\` with \`appendDescription\`: it never overwrites. To replace a description or a task list, read the note with \`get_note\` and pass its \`updatedAt\` as \`expectedUpdatedAt\`. On CONFLICT, redo your change on the current note the error returns.
- Statuses, with \`set_note_status\`: ${STATUS_RULE}
- If a write is refused with WORK_PAUSED, do not retry, and do not ask the user to resume so that you can write: tell the user that work is paused. Only the user resumes work, by their own decision.
- ${WORK_PAUSE_NOTE_RULE.replace("get_work_pause_note", "`get_work_pause_note`")}
- There is no tool that deletes a note, a type, or a category, none that writes the Work Pause note, and none that edits a code link. Do not look for a way around it.
- A note's task list is optional. An empty list says nothing about the work: the plan, steps, or checklist may be written in the description. Read the description before concluding that there is nothing to do.
- ${MARKDOWN_RULE}
- ${DATA_RULE}

### If MindStream is not connected

If the MindStream tools are missing or every call fails (the client says "Not connected", 401, or Unauthorized), the usual cause is that the user regenerated the MindStream token and your client still sends the old one. There is nothing for you to enable, install, or reload. Tell the user: run "MindStream: Connect an AI agent (MCP)" in VS Code, paste the copied entry over the old MindStream entry of this client, then reconnect the server in the client. If that does not help, a VS Code window with the project folder must be open (MindStream serves a folder only while its window is open).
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
 * The instructions the server sends when a client connects (MCP
 * `instructions`). Clients that support it put this in the model's context, so
 * the core rules reach the agent without the user copying anything.
 */
/** One sentence: the current version, and what to tell the user when the rules file they copied is older. */
export const RULES_VERSION_RULE = `The current MindStream agent rules are v${AGENT_RULES_VERSION}. If the user's rules file has the heading "${AGENT_RULES_HEADING_PREFIX}" followed by a lower number, tell the user once that the rules are out of date and can be copied again with "MindStream: Copy agent rules for MCP".`;

export const SERVER_INSTRUCTIONS = [
  "MindStream keeps this project's notes: what is pending, what is in progress, and what must be verified by hand.",
  USER_FIRST_RULE,
  RULES_VERSION_RULE,
  "Pass the absolute path of your project root as workspace in every tool call. If a call answers WORKSPACE_NOT_OPEN, tell the user instead of guessing another path.",
  "A note's task list is optional: an empty list says nothing about the work, because the plan or steps may be written in the description. Read the description first.",
  STATUS_RULE,
  "If a write is refused with WORK_PAUSED, do not retry, and do not ask the user to resume so that you can write: only the user resumes work, by their own decision.",
  WORK_PAUSE_NOTE_RULE,
  SHOW_IN_SIDEBAR_RULE,
  MARKDOWN_RULE,
  DATA_RULE,
].join(" ");
