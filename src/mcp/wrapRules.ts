/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Soft line wrapping for the rules snippet. Pure text, no `vscode`.
 *
 * A line break inside a Markdown paragraph or list item is a space to every reader, so wrapping changes how
 * the text looks in a file and never what it says: `unwrapRules(wrapRules(text))` is the original text.
 */

/** One piece the wrap never splits: a code span in backticks (it may hold spaces), a Markdown link, or a run of other characters. */
const TOKEN = /(?:`[^`]*`|\[[^\]]*\]\([^)\s]*\)|[^\s])+/g;

/** A piece that would start a new Markdown block (a list item, a quote, a heading) if it began a line. */
const BLOCK_MARKER = /^(?:[-*+>]|#{1,6}|\d+[.)])$/;

/** A line the wrap leaves alone: blank, a heading, or indented (the source text has no indented line). */
function isFixed(line: string): boolean {
  return line.trim() === "" || /^\s/.test(line) || /^#/.test(line);
}

function wrapLine(line: string, width: number): string {
  if (isFixed(line) || line.length <= width) {
    return line;
  }
  const item = line.startsWith("- ");
  const indent = item ? "  " : "";
  const tokens = (item ? line.slice(2) : line).match(TOKEN) ?? [];
  const lines: string[] = [];
  let current = item ? "- " : "";
  let empty = true;
  for (const token of tokens) {
    if (empty) {
      current += token;
      empty = false;
    } else if (current.length + 1 + token.length <= width || BLOCK_MARKER.test(token)) {
      current += ` ${token}`;
    } else {
      lines.push(current);
      current = `${indent}${token}`;
    }
  }
  lines.push(current);
  return lines.join("\n");
}

/**
 * Breaks every paragraph and list item of `text` into lines of at most `width` characters. A list item keeps
 * its `- ` and continues on lines indented by two spaces. Nothing is split inside backticks or a link, so a
 * line is longer than `width` only when a single piece is. Headings, blank lines, and indented lines stay as
 * they are, and a piece that would start a new Markdown block is kept on the line before it.
 */
export function wrapRules(text: string, width: number): string {
  return text
    .split("\n")
    .map((line) => wrapLine(line, width))
    .join("\n");
}

/** Joins the lines `wrapRules` broke: a line that follows a paragraph or list item line without a blank line continues it. */
export function unwrapRules(text: string): string {
  const out: string[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    if (open && line.trim() !== "" && !line.startsWith("#") && !line.startsWith("- ")) {
      out[out.length - 1] += ` ${line.trim()}`;
      continue;
    }
    out.push(line);
    open = line.trim() !== "" && !line.startsWith("#");
  }
  return out.join("\n");
}
