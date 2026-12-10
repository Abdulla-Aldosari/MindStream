/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Checks that the rules in the working tree are consistent with the rules in the last tag, so a
 * rules change is never released without raising `AGENT_RULES_VERSION` and a version bump is never
 * released without a rules change.
 *
 * The check compares the working tree with the last tag (`git describe --tags --abbrev=0 HEAD`):
 *
 *   - no last tag                     -> success
 *   - rules doc absent from the tag   -> success
 *   - text same    + version same     -> success
 *   - text changed + version higher   -> success
 *   - text same    + version differed -> failure
 *   - text changed + version same     -> failure
 *   - version lower than the tag      -> failure
 *
 * "Text" is `docs/mindStreamAgentDefaultRules.md` byte for byte. "Version" is `AGENT_RULES_VERSION`,
 * read from `src/mcp/agentRules.ts` (the source the doc is generated from). The script never writes
 * anything; it only reads the working tree and the tag and reports through an exit code. Run it from
 * the project root with the tags fetched: `npm run check:rules-release`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

const REPO_ROOT = path.join(__dirname, "..");
const RULES_DOC = "docs/mindStreamAgentDefaultRules.md";
const RULES_SOURCE = "src/mcp/agentRules.ts";
const VERSION_PATTERN = /export const AGENT_RULES_VERSION\s*=\s*(\d+)\s*;/;

/**
 * The inputs the decision needs. Kept separate from git and the file system so the rule table can be
 * unit-tested on its own.
 */
export interface RulesReleaseInput {
  hasTag: boolean;
  tagTextExists: boolean;
  textSame: boolean;
  currentVersion: number | null;
  tagVersion: number | null;
}

export interface RulesReleaseResult {
  ok: boolean;
  reason: string;
}

/**
 * Applies the rules-release rules. `currentVersion` or `tagVersion` is `null` when the version
 * cannot be read; any case that then needs a version fails with a clear reason.
 */
export function evaluate(input: RulesReleaseInput): RulesReleaseResult {
  if (!input.hasTag) {
    return { ok: true, reason: "No release tag exists yet: nothing to compare." };
  }
  if (!input.tagTextExists) {
    return { ok: true, reason: `${RULES_DOC} is not in the last tag: nothing to compare.` };
  }
  if (input.currentVersion === null) {
    return { ok: false, reason: `Cannot read AGENT_RULES_VERSION from ${RULES_SOURCE} in the working tree.` };
  }
  if (input.tagVersion === null) {
    return { ok: false, reason: `Cannot read AGENT_RULES_VERSION from ${RULES_SOURCE} in the last tag.` };
  }
  if (input.currentVersion < input.tagVersion) {
    return { ok: false, reason: `AGENT_RULES_VERSION went down: ${input.tagVersion} in the tag, ${input.currentVersion} now.` };
  }
  if (input.textSame) {
    if (input.currentVersion === input.tagVersion) {
      return { ok: true, reason: "The rules text and AGENT_RULES_VERSION both match the last tag." };
    }
    return {
      ok: false,
      reason: `The rules text is unchanged but AGENT_RULES_VERSION moved from ${input.tagVersion} to ${input.currentVersion}; raise it only when the meaning changes.`,
    };
  }
  if (input.currentVersion === input.tagVersion) {
    return {
      ok: false,
      reason: `The rules text changed but AGENT_RULES_VERSION stayed ${input.currentVersion}; raise it when the meaning changes.`,
    };
  }
  return { ok: true, reason: `The rules text changed and AGENT_RULES_VERSION moved from ${input.tagVersion} to ${input.currentVersion}.` };
}

/** Runs git in the repo root and returns its stdout as text; throws when git fails. */
function git(args: string[]): string {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

/** Runs git in the repo root and returns its stdout byte for byte; throws when git fails. */
function gitBytes(args: string[]): Buffer {
  return execFileSync("git", args, { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "ignore"] });
}

/** The last tag reachable from HEAD, or null when there is none. */
function latestTag(): string | null {
  try {
    return git(["describe", "--tags", "--abbrev=0", "HEAD"]).trim();
  } catch {
    return null;
  }
}

/** The rules doc byte for byte as stored in the tag, or null when it is not there. */
function tagDocBytes(tag: string): Buffer | null {
  try {
    return gitBytes(["show", `${tag}:${RULES_DOC}`]);
  } catch {
    return null;
  }
}

/** The rules source text as stored in the tag, or null when it is not there. */
function tagSourceText(tag: string): string | null {
  try {
    return git(["show", `${tag}:${RULES_SOURCE}`]);
  } catch {
    return null;
  }
}

/** `AGENT_RULES_VERSION` from a source file, or null when it cannot be read. */
function extractVersion(source: string): number | null {
  const match = source.match(VERSION_PATTERN);
  return match ? Number(match[1]) : null;
}

/** Reads the working tree and the last tag, then applies the rules-release rules. */
export function check(): RulesReleaseResult {
  const tag = latestTag();
  if (tag === null) {
    return evaluate({ hasTag: false, tagTextExists: false, textSame: false, currentVersion: null, tagVersion: null });
  }

  const currentDoc = fs.readFileSync(path.join(REPO_ROOT, RULES_DOC));
  const tagDoc = tagDocBytes(tag);
  if (tagDoc === null) {
    return evaluate({ hasTag: true, tagTextExists: false, textSame: false, currentVersion: null, tagVersion: null });
  }

  const currentSource = fs.readFileSync(path.join(REPO_ROOT, RULES_SOURCE), "utf8");
  const tagSource = tagSourceText(tag);
  const currentVersion = extractVersion(currentSource);
  const tagVersion = tagSource === null ? null : extractVersion(tagSource);

  return evaluate({
    hasTag: true,
    tagTextExists: true,
    textSame: currentDoc.equals(tagDoc),
    currentVersion,
    tagVersion,
  });
}

if (require.main === module) {
  const result = check();
  if (result.ok) {
    console.log(`OK: ${result.reason}`);
  } else {
    console.error(`Failed: ${result.reason}`);
    process.exitCode = 1;
  }
}
