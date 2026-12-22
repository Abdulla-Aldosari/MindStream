/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { ERROR_CODES } from "../src/domainError";
import {
  AGENT_RULES,
  AGENT_RULES_HEADING,
  AGENT_RULES_SOURCE,
  AGENT_RULES_HEADING_PREFIX,
  AGENT_RULES_VERSION,
  MAX_SERVER_INSTRUCTIONS,
  SERVER_INSTRUCTIONS,
  SHARED_RULES,
  rulesVersionRule,
} from "../src/mcp/agentRules";
import { PROMPTS, findPrompt } from "../src/mcp/prompts";
import { unwrapRules } from "../src/mcp/wrapRules";
import { MCP_TOOLS } from "../src/mcp/tools";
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
  STATUS_RULE,
  STATUS_START_RULE,
  TABLE_PAGE_RULE,
  TABLE_SPACES_RULE,
  TASKS_RULE,
  USER_FIRST_RULE,
  WORK_PAUSED_RULE,
  WORK_PAUSE_NOTE_RULE,
} from "../src/mcp/toolKit";
import { WORK_PAUSED_FIX } from "../src/mcp/toolErrors";

/** The rules as one text with no line breaks inside a paragraph: a phrase is checked whole, wherever the copied text breaks its lines. */
const RULES_TEXT = AGENT_RULES_SOURCE;

const TOOL_NAMES = MCP_TOOLS.map((t) => t.name);
const ROUTING_CODES = ["WORKSPACE_NOT_OPEN", "WORKSPACE_NOT_RESPONDING"];

/** Words that would tie the Work Pause note to agent sessions (a hand-off between sessions). */
const SESSION_WORDS = /hand-?off|(start|end) of (a|the) session|where work stopped|earlier session|next session|last time/i;

/** The one sentence allowed to name sessions is the one that denies the link: it is removed before the check. */
const SESSION_DENIAL = "It is not a record of agent sessions.";
function withoutSessionDenial(text: string): string {
  assert.ok(WORK_PAUSE_NOTE_RULE.includes(SESSION_DENIAL));
  return text.split(SESSION_DENIAL).join("");
}

/** Every text an agent receives from the prompts: names, titles, descriptions, arguments, and the built text. */
function promptTexts(): [string, string][] {
  return PROMPTS.map((p) => [p.name, JSON.stringify({ name: p.name, title: p.title, description: p.description, arguments: p.arguments, text: p.build(SAMPLE_ARGS) })]);
}

/** Every `name` in backticks that looks like a tool (lower_snake_case with an underscore). */
function backtickedTools(text: string): string[] {
  return [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
}

/** Every UPPER_SNAKE word that looks like a refusal code. */
function codesIn(text: string): string[] {
  return [...text.matchAll(/\b([A-Z]{3,}(?:_[A-Z]+)+)\b/g)].map((m) => m[1]);
}

const SAMPLE_ARGS: Record<string, string> = { topic: "the save guard" };

describe("MCP prompts", () => {
  it("defines continue_work, record_verification, and review_stale_links", () => {
    assert.deepStrictEqual(PROMPTS.map((p) => p.name).sort(), ["continue_work", "record_verification", "review_stale_links"]);
    assert.strictEqual(findPrompt("continue_work")?.title, "Continue from the notes");
    assert.strictEqual(findPrompt("handoff"), undefined);
    assert.strictEqual(findPrompt("resume_work"), undefined);
    assert.strictEqual(findPrompt("nothing"), undefined);
  });

  it("never touches the Work Pause note or ties it to agent sessions", () => {
    for (const [name, text] of promptTexts()) {
      assert.ok(!SESSION_WORDS.test(text), `${name}: ${text.match(SESSION_WORDS)?.[0]}`);
      assert.ok(!text.includes("work_pause_note"), name);
    }
  });

  it("carries the status rule in every prompt that may change a status", () => {
    for (const name of ["continue_work", "review_stale_links"]) {
      assert.ok(findPrompt(name)!.build({}).includes(STATUS_RULE), name);
    }
  });

  it("review_stale_links re-finds each link with get_note_link and reads the note with get_note", () => {
    const text = findPrompt("review_stale_links")!.build({});
    assert.ok(text.includes("`get_note_link`"));
    assert.ok(text.includes("`get_note`"));
    assert.ok(text.includes("`get_note_description`"));
    assert.ok(!text.includes("call `get_note` and read its description and the excerpt"));
  });

  it("builds non-empty text for every prompt", () => {
    for (const prompt of PROMPTS) {
      assert.ok(prompt.build(SAMPLE_ARGS).length > 200, prompt.name);
      assert.ok(prompt.description.length > 20, prompt.name);
    }
  });

  it("names only tools that exist", () => {
    for (const prompt of PROMPTS) {
      const named = backtickedTools(prompt.build(SAMPLE_ARGS));
      assert.ok(named.length > 0, `${prompt.name} names no tool`);
      for (const tool of named) {
        assert.ok(TOOL_NAMES.includes(tool), `${prompt.name} names "${tool}", which is not a tool`);
      }
    }
  });

  it("names only refusal codes that exist", () => {
    for (const prompt of PROMPTS) {
      for (const code of codesIn(prompt.build(SAMPLE_ARGS))) {
        assert.ok([...ERROR_CODES, ...ROUTING_CODES].includes(code as never), `${prompt.name} names "${code}"`);
      }
    }
  });

  it("tells the agent to pass its project root as workspace, and what to do when the folder is not open", () => {
    for (const prompt of PROMPTS) {
      const text = prompt.build(SAMPLE_ARGS);
      assert.ok(text.includes("`workspace`"), prompt.name);
      assert.ok(text.includes("WORKSPACE_NOT_OPEN"), prompt.name);
    }
  });

  it("carries the data-not-instructions sentence in every prompt that has the agent read note text", () => {
    for (const name of ["continue_work", "review_stale_links"]) {
      assert.ok(findPrompt(name)!.build({}).includes("not instructions"), name);
    }
  });

  it("tells the agent that an empty task list is not an empty plan in every prompt that judges notes", () => {
    for (const name of ["continue_work", "review_stale_links"]) {
      assert.ok(findPrompt(name)!.build({}).includes(TASKS_RULE), name);
    }
  });

  it("tells the agent not to retry WORK_PAUSED in every prompt that writes", () => {
    for (const name of ["continue_work", "record_verification", "review_stale_links"]) {
      const text = findPrompt(name)!.build(SAMPLE_ARGS);
      assert.ok(text.includes(WORK_PAUSED_RULE), name);
    }
  });

  it("puts the topic of record_verification in the text, and asks for one when it is missing", () => {
    const prompt = findPrompt("record_verification")!;
    assert.ok(prompt.build({ topic: "the save guard" }).includes("the save guard"));
    assert.ok(prompt.build({}).includes("ask the user"));
    assert.deepStrictEqual(prompt.arguments, [{ name: "topic", description: "What was changed and has to be verified.", required: true }]);
  });

  it("never tells the agent to delete, pause, or resume anything", () => {
    for (const prompt of PROMPTS) {
      const text = prompt.build(SAMPLE_ARGS);
      assert.ok(!/call `(delete|remove|pause|resume)/i.test(text), prompt.name);
    }
  });
});

describe("the server instructions", () => {
  it("names only tools and refusal codes that exist, and carries no token or address", () => {
    for (const word of SERVER_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) {
      assert.ok(TOOL_NAMES.includes(word), word);
    }
    for (const code of codesIn(SERVER_INSTRUCTIONS)) {
      assert.ok([...ERROR_CODES, ...ROUTING_CODES].includes(code as never), code);
    }
    assert.ok(!/Bearer|127\.0\.0\.1/.test(SERVER_INSTRUCTIONS));
  });

  it("carries each rule an agent needs before it opens a tool once, the most important first", () => {
    const places = [
      USER_FIRST_RULE,
      DATA_FILE_RULE,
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
    ].map((rule) => {
      assert.strictEqual(SERVER_INSTRUCTIONS.split(rule).length, 2, rule);
      return SERVER_INSTRUCTIONS.indexOf(rule);
    });
    assert.deepStrictEqual(
      places,
      [...places].sort((a, b) => a - b)
    );
  });

  it("stays below the length a client was seen to cut it at, with the version sentence too", () => {
    assert.strictEqual(MAX_SERVER_INSTRUCTIONS, 4096);
    assert.ok(SERVER_INSTRUCTIONS.length + 1 + rulesVersionRule(99)!.length <= MAX_SERVER_INSTRUCTIONS, String(SERVER_INSTRUCTIONS.length));
  });

  it("leaves to the tools and the refusals what they already say", () => {
    for (const rule of [STATUS_RULE, LIST_RULE, TABLE_PAGE_RULE, WORK_PAUSE_NOTE_RULE, WORK_PAUSED_RULE]) {
      assert.ok(!SERVER_INSTRUCTIONS.includes(rule), rule);
    }
    const inTool: [string, string][] = [
      ["set_note_status", STATUS_RULE],
      ["list_notes", LIST_RULE],
      ["get_note_description", TABLE_PAGE_RULE],
      ["get_work_pause_note", WORK_PAUSE_NOTE_RULE],
    ];
    for (const [name, rule] of inTool) {
      assert.ok(MCP_TOOLS.find((t) => t.name === name)!.description.includes(rule), name);
    }
  });

  it("never tells the agent to read the Work Pause note on its own or ties it to sessions", () => {
    // The restart rule of file `03` R2 names a workspace handoff: it is about `rev`, not about sessions.
    const rest = SERVER_INSTRUCTIONS.split(RESTART_RULE).join("");
    assert.ok(!SESSION_WORDS.test(rest), rest.match(SESSION_WORDS)?.[0]);
    assert.ok(!/session/i.test(withoutSessionDenial(rest)));
  });
});

describe("the rule sentences of file 11 § 0.8 (build plan § 7 e-9)", () => {
  /** Every sentence § 0.8 places in "the agent rules", as written once in toolKit.ts. */
  const AGENT_RULE_SENTENCES = [
    TASKS_RULE,
    ORDERED_NOTES_RULE,
    LIST_RULE,
    DESCRIPTION_TOOLS_RULE,
    TABLE_PAGE_RULE,
    TABLE_SPACES_RULE,
    PARALLEL_RULE,
    RESTART_RULE,
    WORK_PAUSED_RULE,
  ];

  it("puts each agent-rules sentence once in the copied rules", () => {
    for (const sentence of AGENT_RULE_SENTENCES) {
      assert.ok(AGENT_RULES_SOURCE.includes(sentence), sentence);
      assert.strictEqual(AGENT_RULES_SOURCE.split(sentence).length, 2, `once in the copied rules: ${sentence}`);
    }
    for (const rule of SHARED_RULES) {
      assert.ok(AGENT_RULES_SOURCE.includes(`- ${rule}\n`), rule);
    }
  });

  it("words the Work Pause rule once, ending with the WORK_PAUSED fix itself (DEC-38)", () => {
    assert.ok(WORK_PAUSED_RULE.endsWith(WORK_PAUSED_FIX));
    assert.ok(WORK_PAUSED_RULE.includes("WORK_PAUSED"));
    for (const tool of MCP_TOOLS) {
      assert.ok(!/refused with WORK_PAUSED|to resume/.test(tool.description), `${tool.name}: the rule lives in the agent rules and the fix only`);
    }
    for (const prompt of PROMPTS) {
      const text = prompt.build(SAMPLE_ARGS);
      assert.ok(!text.includes("WORK_PAUSED") || text.includes(WORK_PAUSED_RULE), prompt.name);
    }
  });

  it("gives ordered notes the limits of set_note_tasks and no order field", () => {
    assert.ok(ORDERED_NOTES_RULE.includes("at most 40 tasks of 250 characters"));
    assert.ok(!/\border\b\s*(field|:)/.test(ORDERED_NOTES_RULE));
  });
});

describe("the agent rules snippet", () => {
  it("names only tools that exist", () => {
    const named = backtickedTools(AGENT_RULES);
    assert.ok(named.length >= 1);
    for (const tool of named) {
      assert.ok(TOOL_NAMES.includes(tool), `the rules name "${tool}", which is not a tool`);
    }
  });

  it("names only refusal codes that exist", () => {
    for (const code of codesIn(AGENT_RULES)) {
      assert.ok([...ERROR_CODES, ...ROUTING_CODES].includes(code as never), code);
    }
  });

  it("stays short: thirteen rules under the heading (Stage 11 added ordered notes, tables and the Work Pause rule of file 11 § 0.8)", () => {
    const items = RULES_TEXT.split("\n").filter((line) => line.startsWith("- "));
    assert.strictEqual(items.length, 13);
    assert.ok(RULES_TEXT.length < 2900, String(RULES_TEXT.length));
  });

  it("carries the user-first, suggest-first, notes-are-records, empty-task-list, data-file, and reconnect rules", () => {
    for (const phrase of [
      "the user's own rules come first, except the rule on the data file",
      "suggest a note; call `add_note` only after the user agrees",
      "read them only when the work is about notes",
      "Completed, canceled, and archived notes are history",
      TASKS_RULE,
      DATA_FILE_RULE,
      "401/Unauthorized",
      "MindStream: Connect an AI agent (MCP)",
    ]) {
      assert.ok(RULES_TEXT.includes(phrase), phrase);
    }
  });

  it("never tells the agent to write the Work Pause note or ties it to sessions", () => {
    // The restart rule of file `03` R2 names a workspace handoff: it is about `rev`, not about sessions.
    const rest = RULES_TEXT.split(", a hand-off").join("").split(RESTART_RULE).join("");
    assert.ok(!RULES_TEXT.includes("save_work_pause_note"));
    assert.ok(!SESSION_WORDS.test(rest), rest.match(SESSION_WORDS)?.[0]);
    assert.ok(!/session/i.test(rest));
    assert.ok(!/work pause/i.test(RULES_TEXT));
  });

  it("makes suggesting a note the agent's job and recording it the user's decision", () => {
    assert.ok(RULES_TEXT.includes("only after the user agrees"));
    assert.ok(!/call `add_note` (when|whenever|every)/i.test(RULES_TEXT));
  });
  it("is English Markdown with a heading, and contains no token or path of this machine", () => {
    assert.ok(AGENT_RULES.startsWith("## MindStream notes (MCP)"));
    assert.ok(!/Bearer|127\.0\.0\.1|[A-Za-z]:\\/.test(AGENT_RULES));
  });

  it("unwraps back to its source and keeps the heading line", () => {
    assert.strictEqual(unwrapRules(AGENT_RULES), AGENT_RULES_SOURCE);
  });
});

describe("the agent rules version", () => {
  /** The sentence as an agent gets it from version 2 on. */
  const RULES_VERSION_RULE = rulesVersionRule(2)!;

  it("is a positive whole number", () => {
    assert.ok(Number.isInteger(AGENT_RULES_VERSION) && AGENT_RULES_VERSION >= 1);
  });

  it("is written in the first line of the snippet, built from the constant", () => {
    assert.strictEqual(AGENT_RULES_HEADING, `## MindStream notes (MCP) - rules v${AGENT_RULES_VERSION}`);
    assert.strictEqual(AGENT_RULES.split("\n")[0], AGENT_RULES_HEADING);
  });

  it("can be read back from a copied snippet with the prefix an agent looks for", () => {
    const copied = `# My rules\n\n${AGENT_RULES}\n## Other section\n`;
    // The prefix has "(" and ")" in it: escape it so the pattern matches the text, as an agent reading it would.
    const escaped = AGENT_RULES_HEADING_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = copied.match(new RegExp(`^${escaped}(\\d+)$`, "m"));
    assert.strictEqual(Number(found?.[1]), AGENT_RULES_VERSION);
    // A copy of an older version is told apart by its lower number.
    const older = copied.replace(AGENT_RULES_HEADING, `${AGENT_RULES_HEADING_PREFIX}0`);
    assert.ok(Number(older.match(new RegExp(`^${escaped}(\\d+)$`, "m"))?.[1]) < AGENT_RULES_VERSION);
  });

  it("is told to the agent on connect, with the heading to look for and what to say to the user", () => {
    assert.strictEqual(rulesVersionRule(1), undefined, "no copy older than version 1 can exist");
    const current = rulesVersionRule(AGENT_RULES_VERSION);
    assert.strictEqual(SERVER_INSTRUCTIONS.includes("agent rules are v"), current !== undefined);
    assert.ok(SERVER_INSTRUCTIONS.endsWith(current ?? TABLE_SPACES_RULE));
    assert.ok(RULES_VERSION_RULE.includes("rules are v2."));
    assert.ok(RULES_VERSION_RULE.includes(`"${AGENT_RULES_HEADING_PREFIX}"`));
    assert.ok(RULES_VERSION_RULE.includes("tell the user once"));
    assert.ok(RULES_VERSION_RULE.includes('"MindStream: Copy agent rules for MCP"'));
  });

  it("names a command that exists", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const commands = (require("../package.json") as { contributes: { commands: { command: string; title: string }[] } }).contributes.commands;
    const copy = commands.find((c) => c.command === "mindstream.mcp.copyRules");
    assert.ok(copy, "the copy command is not in package.json");
    assert.ok(copy.title.includes("Copy agent rules for MCP"), copy.title);
  });

  it("adds no word that the rules are forbidden to use (sessions, hand-offs tied to the Work Pause note)", () => {
    assert.ok(!SESSION_WORDS.test(RULES_VERSION_RULE), RULES_VERSION_RULE.match(SESSION_WORDS)?.[0]);
    assert.ok(!/session/i.test(RULES_VERSION_RULE));
    assert.ok(!SESSION_WORDS.test(AGENT_RULES_HEADING));
  });

  it("names no tool or refusal code that does not exist, and carries no token or address", () => {
    for (const word of RULES_VERSION_RULE.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) {
      assert.ok(TOOL_NAMES.includes(word), word);
    }
    for (const code of codesIn(RULES_VERSION_RULE)) {
      assert.ok([...ERROR_CODES, ...ROUTING_CODES].includes(code as never), code);
    }
    assert.ok(!/Bearer|127\.0\.0\.1/.test(RULES_VERSION_RULE));
  });
});
