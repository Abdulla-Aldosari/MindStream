/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Line breaks in the Markdown preview of a note (no `vscode`). In Markdown a single line break inside a
 * paragraph is a space, so lines written one under the other run together. VS Code's Markdown extension
 * loads this plugin into its markdown-it engine (`markdown.markdownItPlugins` in package.json, and the
 * `extendMarkdownIt` that `activate()` returns), and it renders such a break as `<br>` only in the
 * preview of a MindStream note: the virtual files of a stored note and of the description tab. Every
 * other Markdown file keeps VS Code's own rule (`markdown.preview.breaks`). The note text is never
 * changed: only the HTML of the preview is.
 */

import { DESCRIPTION_SCHEME } from "./descriptionDraft";
import { NOTE_PREVIEW_SCHEME } from "./notePreview";

/** The setting, under `mindstream.` */
export const PREVIEW_LINE_BREAKS_SETTING = "markdownPreview.lineBreaks";

/** The URI schemes whose preview shows each line break. */
export const NOTE_PREVIEW_SCHEMES: readonly string[] = [NOTE_PREVIEW_SCHEME, DESCRIPTION_SCHEME];

/** On unless the setting is explicitly `false`: an odd value never turns it off by accident. */
export function isPreviewLineBreaksOn(value: unknown): boolean {
  return value !== false;
}

/** A markdown-it render rule, as far as this plugin uses it. */
export type RenderRule = (tokens: unknown[], idx: number, options: { xhtmlOut?: boolean }, env: unknown, self: unknown) => string;

/** The part of a markdown-it instance the plugin touches. */
export interface MarkdownItLike {
  renderer: { rules: Record<string, RenderRule | undefined> };
}

/** Whether the document being rendered is a MindStream note (VS Code passes it as `env.currentDocument`). */
export function rendersNote(env: unknown): boolean {
  if (typeof env !== "object" || env === null) {
    return false;
  }
  const document = (env as { currentDocument?: unknown }).currentDocument;
  if (typeof document !== "object" || document === null) {
    return false;
  }
  const scheme = (document as { scheme?: unknown }).scheme;
  return typeof scheme === "string" && NOTE_PREVIEW_SCHEMES.includes(scheme);
}

/**
 * Makes every line break of a note's preview a visible one while `enabled()` is true. Anywhere else, or
 * with the setting off, the rule that was there before runs unchanged. `enabled` is read at each render,
 * so a change of the setting shows as soon as the preview redraws. Returns `md`, as VS Code expects.
 */
export function addNoteLineBreaks<T extends MarkdownItLike>(md: T, enabled: () => boolean): T {
  const original = md.renderer.rules.softbreak;
  md.renderer.rules.softbreak = (tokens, idx, options, env, self) => {
    if (enabled() && rendersNote(env)) {
      return options.xhtmlOut ? "<br />\n" : "<br>\n";
    }
    return original ? original(tokens, idx, options, env, self) : "\n";
  };
  return md;
}
