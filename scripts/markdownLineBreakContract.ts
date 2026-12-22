/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * What the line-break preview (`src/previewLineBreaks.ts`) relies on in VS Code's built-in Markdown extension,
 * and the version helpers shared by the contract test and the minimum-version end-to-end run.
 *
 * `env.currentDocument` is not documented, so `tsc` cannot notice when VS Code drops it. The contract test
 * (`test/markdownLineBreakContract.test.ts`) reads the real VS Code source of the minimum supported release and fails
 * when one of these facts is gone. The same check on the newest stable release is manual
 * (`npm run check:markdown-line-break-latest`): it depends on the network and on a release that keeps moving.
 */

import * as assert from "assert";

/** The VS Code source files that carry the contract, relative to `extensions/markdown-language-features/src/`. */
export const CONTRACT_FILES = {
  engine: "markdownEngine.ts",
  extensions: "markdownExtensions.ts",
  refresh: "commands/refreshPreview.ts",
} as const;

export type ContractSources = Record<keyof typeof CONTRACT_FILES, string>;

/** The lowest VS Code version an `engines.vscode` range allows (`^1.101.0` gives `1.101.0`). */
export function minVscodeVersion(range: string): string {
  const match = /^[\^~>=\s]*(\d+\.\d+\.\d+)\s*$/.exec(range);
  if (!match) {
    throw new Error(`Cannot read a minimum VS Code version from the engines range "${range}".`);
  }
  return match[1];
}

/** Where a file of the Markdown extension lives on GitHub for one VS Code release tag. */
export function contractFileUrl(version: string, file: string): string {
  return `https://raw.githubusercontent.com/microsoft/vscode/${version}/extensions/markdown-language-features/src/${file}`;
}

/** Each fact the preview depends on, with a pattern that finds it in the VS Code source. */
const CONTRACT_CHECKS: ReadonlyArray<{ file: keyof ContractSources; pattern: RegExp; fact: string }> = [
  {
    file: "engine",
    pattern: /currentDocument:\s*typeof input === 'string'\s*\?\s*undefined\s*:\s*input\.uri/,
    fact: "the render environment carries the URI of the rendered document (env.currentDocument)",
  },
  {
    file: "engine",
    pattern: /renderer\.render\(\s*tokens,\s*\{[\s\S]*?\},\s*env\s*\)/,
    fact: "that environment is handed to the markdown-it renderer",
  },
  {
    file: "extensions",
    pattern: /contributes\['markdown\.markdownItPlugins'\]/,
    fact: "an extension is read as a markdown-it plugin through the markdown.markdownItPlugins contribution",
  },
  {
    file: "extensions",
    pattern: /exports\??\.extendMarkdownIt/,
    fact: "the plugin is the extendMarkdownIt function the extension exports",
  },
  {
    file: "refresh",
    pattern: /id\s*=\s*'markdown\.preview\.refresh'/,
    fact: "the markdown.preview.refresh command exists",
  },
];

/** The facts missing from the given VS Code sources; empty when the contract still holds. */
export function missingContractFacts(sources: ContractSources): string[] {
  return CONTRACT_CHECKS.filter((check) => !check.pattern.test(sources[check.file])).map((check) => check.fact);
}

/** Downloads a text file; a 404 fails the check (the file moved or the release tag changed), another error is thrown. */
export async function downloadText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) {
    assert.fail(`${url} does not exist any more: the file moved or the release tag changed.`);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

/** The three VS Code source files of one release. */
export async function readContractSources(version: string): Promise<ContractSources> {
  const [engine, extensions, refresh] = await Promise.all(
    [CONTRACT_FILES.engine, CONTRACT_FILES.extensions, CONTRACT_FILES.refresh].map((file) => downloadText(contractFileUrl(version, file)))
  );
  return { engine, extensions, refresh };
}

/** The version number of the newest stable VS Code release. */
export async function newestStableVscodeVersion(): Promise<string> {
  const releases = JSON.parse(await downloadText("https://update.code.visualstudio.com/api/releases/stable")) as string[];
  assert.match(releases[0], /^\d+\.\d+\.\d+$/);
  return releases[0];
}
