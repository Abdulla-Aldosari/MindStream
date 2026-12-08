/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Finds the text a Markdown preview hides or changes without the user meaning it. It only
 * reads: nothing here returns a changed text, because a note is kept as the user wrote it.
 * Pure, no `vscode`.
 *
 * A rule is here only when all three hold: the preview hides text or changes the structure, the
 * rule can be sure of it from the Markdown rules (no guessing), and nobody writes it on purpose.
 * Anything a writer may mean (a `#` or a `-` at the start of a line, `&amp;`, `*`, a link with a
 * missing bracket, text that looks like code) is left alone. A line in doubt is not reported.
 */

/** The setting (under `mindstream.`) that turns every Markdown warning, in a preview and in an export, on or off. */
export const MARKDOWN_CHECK_SETTING = "markdownCheck.warn";

/** The button of a warning that turns the setting off. */
export const DONT_SHOW_AGAIN = "Don't show again";

/** The warning is on unless the setting is explicitly `false`: an odd value never turns it off by accident. */
export function isMarkdownCheckOn(value: unknown): boolean {
  return value !== false;
}

export type MarkdownRule = "hiddenTag" | "headingByDivider" | "unclosedCodeBlock" | "hiddenBackslash";

export interface MarkdownIssue {
  rule: MarkdownRule;
  /** The 1-based line the problem is on. */
  line: number;
  /** A few words: what the preview does, with the hidden text when it is short. */
  message: string;
}

/** The HTML elements a Markdown preview understands: a tag with one of these names is not hidden. */
const KNOWN_HTML_ELEMENTS: ReadonlySet<string> = new Set(
  "a abbr acronym address applet area article aside audio b base basefont bdi bdo big blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noframes noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search section select slot small source span strike strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr".split(
    " "
  )
);

/** `<name>`, `</name>`, `<name attributes>`, or `<name/>`, not after `](` (a link address in angle brackets). A backslash before it is captured. */
const HTML_TAG = /(?<!\]\()(\\?)<(\/?)([A-Za-z][A-Za-z0-9-]*)(\s[^<>]*)?(\/)?>/g;

/** Setext underline: a line of three or more `-` or `=` (the line above it becomes a heading). */
const DIVIDER = /^ {0,3}(-{3,}|={3,})[ \t]*$/;

/** A thematic break such as `***` or `- - -`: it ends a paragraph and is never a heading underline. */
const THEMATIC_BREAK = /^ {0,3}([-*_])( *\1){2,} *$/;

/** The characters a backslash escapes in Markdown: the backslash disappears and the character stays. */
const ASCII_PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

/** `C:\` not inside a word. */
const DRIVE_PATH = /(?<![A-Za-z0-9])[A-Za-z]:\\/;

/** `\\server\share`: a network path. Markdown reads the leading `\\` as one backslash. */
const NETWORK_PATH = /(?<![\\A-Za-z0-9])\\\\[A-Za-z0-9._$-]+\\[^\s\\]/;

type LineKind = "blank" | "plain" | "container" | "indented" | "block";

interface Fence {
  char: string;
  length: number;
  line: number;
}

/** A code fence opens a line with three or more backticks or tildes (a backtick fence has no backtick after it). */
function openingFence(raw: string): { char: string; length: number } | undefined {
  const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(raw);
  if (!match || (match[1][0] === "`" && match[2].includes("`"))) {
    return undefined;
  }
  return { char: match[1][0], length: match[1].length };
}

/** A fence closes with a line of only its own character, at least as long as the opening, and nothing else. */
function closesFence(raw: string, fence: { char: string; length: number }): boolean {
  const text = raw.trim();
  return text.length >= fence.length && [...text].every((c) => c === fence.char);
}

function lineKind(raw: string): LineKind {
  if (raw.trim() === "") {
    return "blank";
  }
  if (openingFence(raw)) {
    return "block";
  }
  if (/^( {4,}|\t)/.test(raw)) {
    return "indented";
  }
  // A heading, a break, an HTML block, or a table row: each one ends the paragraph before it.
  if (/^ {0,3}#{1,6}(\s|$)/.test(raw) || THEMATIC_BREAK.test(raw) || /^ {0,3}</.test(raw) || raw.includes("|")) {
    return "block";
  }
  if (/^ {0,3}(>|[-*+](\s|$)|\d{1,9}[.)](\s|$))/.test(raw)) {
    return "container";
  }
  return "plain";
}

/** The line with every code span replaced by spaces: what is between backticks shows as written. */
function maskCodeSpans(line: string): string {
  return line.replace(/(`+)(.+?)\1(?!`)/g, (span) => " ".repeat(span.length));
}

function shorten(text: string): string {
  return text.length > 24 ? `${text.slice(0, 21)}...` : text;
}

/**
 * Whether a Windows path on the line loses a backslash. From `C:\` (or `\\server\share`) to the
 * end of the line, a backslash before a punctuation mark is an escape, so it disappears, and so
 * does one that ends a line when the paragraph goes on (a line break). A backslash before a
 * letter or a digit stays, and `\\` shows one backslash on purpose, so neither is reported.
 * A network path always loses one: its leading `\\` shows as a single backslash.
 */
function hasHiddenBackslash(masked: string, continues: boolean): boolean {
  if (NETWORK_PATH.test(masked)) {
    return true;
  }
  const drive = DRIVE_PATH.exec(masked);
  if (!drive) {
    return false;
  }
  for (let i = drive.index + 2; i < masked.length; i += 1) {
    if (masked[i] !== "\\") {
      continue;
    }
    const next = masked[i + 1];
    if (next === undefined) {
      return continues;
    }
    if (next === "\\") {
      i += 1;
    } else if (ASCII_PUNCTUATION.includes(next)) {
      return true;
    }
  }
  return false;
}

/** Reports the first hidden tag and the first hidden backslash of one line (code spans already masked). */
function scanLine(masked: string, line: number, continues: boolean, issues: MarkdownIssue[]): void {
  for (const match of masked.matchAll(HTML_TAG)) {
    if (match[1] === "" && !KNOWN_HTML_ELEMENTS.has(match[3].toLowerCase())) {
      issues.push({ rule: "hiddenTag", line, message: `${shorten(match[0])} is hidden` });
      break;
    }
  }
  if (hasHiddenBackslash(masked, continues)) {
    issues.push({ rule: "hiddenBackslash", line, message: "a backslash in a path is hidden" });
  }
}

/**
 * The problems of a Markdown text, in line order: a tag that is not an HTML element (`<type>`),
 * `---` or `===` right under a line of text (that line becomes a heading), a code fence that is
 * never closed, and a backslash that disappears inside a Windows path. Code fences, code spans,
 * and indented code are never read.
 */
export function checkMarkdown(text: string): MarkdownIssue[] {
  const lines = text.split(/\r\n|\n/);
  const issues: MarkdownIssue[] = [];
  let fence: Fence | undefined;
  // What the paragraph in progress started as: plain text, or a list item or quote (never a heading underline).
  let paragraph: "plain" | "other" | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (fence) {
      if (closesFence(raw, fence)) {
        fence = undefined;
      }
      continue;
    }
    const opening = openingFence(raw);
    if (opening) {
      fence = { ...opening, line: i + 1 };
      paragraph = undefined;
      continue;
    }
    const divider = DIVIDER.exec(raw);
    if (divider) {
      if (paragraph === "plain") {
        const mark = divider[1][0] === "-" ? "---" : "===";
        issues.push({ rule: "headingByDivider", line: i + 1, message: `the text above ${mark} becomes a heading` });
      }
      paragraph = undefined;
      continue;
    }
    const kind = lineKind(raw);
    // Indented text that starts no paragraph is code; inside a paragraph it is a continuation.
    const isCode = kind === "indented" && paragraph === undefined;
    if (kind === "blank" || kind === "block") {
      paragraph = undefined;
    } else if (kind === "container") {
      paragraph = "other";
    } else if (kind === "plain" && paragraph === undefined) {
      paragraph = "plain";
    }
    if (kind !== "blank" && !isCode) {
      const next = i + 1 < lines.length ? lineKind(lines[i + 1]) : "blank";
      scanLine(maskCodeSpans(raw), i + 1, paragraph !== undefined && (next === "plain" || next === "indented"), issues);
    }
  }
  if (fence) {
    issues.push({ rule: "unclosedCodeBlock", line: fence.line, message: "a code block opened here is never closed" });
  }
  return issues.sort((a, b) => a.line - b.line);
}

/** The problems of a one-line text such as a title or a task title: hidden tags and hidden backslashes only. */
export function checkInlineText(text: string): MarkdownIssue[] {
  const issues: MarkdownIssue[] = [];
  scanLine(maskCodeSpans(text.replace(/\r?\n/g, " ")), 1, false, issues);
  return issues;
}

/** `Line 4: <type> is hidden. Line 9: ... +2 more.` for the first `max` problems. */
export function describeIssues(issues: readonly MarkdownIssue[], max = 3): string {
  const parts = issues.slice(0, max).map((issue) => `Line ${issue.line}: ${issue.message}.`);
  if (issues.length > max) {
    parts.push(`+${issues.length - max} more.`);
  }
  return parts.join(" ");
}

/**
 * The warning shown when a note opens in a Markdown preview: what is wrong and where, for the first
 * three problems. `undefined` when the text has none.
 */
export function previewWarning(text: string): string | undefined {
  const issues = checkMarkdown(text);
  if (issues.length === 0) {
    return undefined;
  }
  return `This note has Markdown that a preview hides or changes. ${describeIssues(issues)}`;
}

/** What the export checks read of a note. */
export interface CheckableNote {
  title: string;
  description?: string;
  tasks?: readonly { title: string }[];
}

/** A note with problems: its title and one short line for each problem, in the order the export writes them. */
export interface NoteWarning {
  title: string;
  problems: string[];
}

/** The notes that have at least one problem in their title, description, or task titles. */
export function checkNotes(notes: readonly CheckableNote[]): NoteWarning[] {
  const warnings: NoteWarning[] = [];
  for (const note of notes) {
    const problems: string[] = [];
    for (const issue of checkInlineText(note.title)) {
      problems.push(`title: ${issue.message}`);
    }
    for (const issue of note.description ? checkMarkdown(note.description) : []) {
      problems.push(`description, line ${issue.line}: ${issue.message}`);
    }
    (note.tasks ?? []).forEach((task, index) => {
      for (const issue of checkInlineText(task.title)) {
        problems.push(`task ${index + 1}: ${issue.message}`);
      }
    });
    if (problems.length > 0) {
      warnings.push({ title: note.title, problems });
    }
  }
  return warnings;
}
