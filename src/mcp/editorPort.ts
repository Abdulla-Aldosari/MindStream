/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * The port of each editor, chosen with no setting. Two editors on one machine
 * (VS Code and Cursor) each run their own MindStream with their own token, so
 * they must not fight over one port: the holder check would take the second
 * editor's window for "another program" and block it. The editor is named by
 * `vscode.env.uriScheme`, which is stable and unique per editor (the
 * application name changes with the language and the fork). Pure, no `vscode`
 * import.
 */

/** The first port of the range: VS Code's, the one the documentation shows. */
export const PORT_RANGE_START = 18741;
/** The last port of the range. */
export const PORT_RANGE_END = 18798;

/** Known editors, one port each, in the first ports of the range. VS Code keeps the first. */
const KNOWN_EDITOR_PORTS: Readonly<Record<string, number>> = {
  vscode: 18741,
  cursor: 18742,
  vscodium: 18743,
  "vscode-insiders": 18744,
  windsurf: 18745,
  devin: 18745,
  antigravity: 18746,
  trae: 18747,
  kiro: 18748,
};

/** The first port the unknown editors share: just after the known ones. */
const UNKNOWN_START = 18749;

/** A small, stable hash of a text (FNV-1a, 32 bits): the same text gives the same number on every machine. */
export function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The port of an editor, from its URI scheme. A known editor has its own; an
 * unknown one gets a stable port in the rest of the range; an empty or missing
 * scheme is treated as VS Code. Always inside `PORT_RANGE_START` and `PORT_RANGE_END`.
 */
export function portForEditor(uriScheme: unknown): number {
  const scheme = typeof uriScheme === "string" ? uriScheme.trim().toLowerCase() : "";
  if (!scheme) {
    return KNOWN_EDITOR_PORTS.vscode;
  }
  if (Object.prototype.hasOwnProperty.call(KNOWN_EDITOR_PORTS, scheme)) {
    return KNOWN_EDITOR_PORTS[scheme];
  }
  return UNKNOWN_START + (stableHash(scheme) % (PORT_RANGE_END - UNKNOWN_START + 1));
}
