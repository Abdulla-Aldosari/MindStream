/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// A plain `click()` is too fast for some VS Code versions, such as the oldest one
// that `engines.vscode` allows (the one `playwright.min.config.ts` runs): the menu
// item is highlighted, but the click is ignored and its command never runs. Slow
// the click down with `click({ delay: 100 })`, which waits 100 ms between pressing
// and releasing the mouse button (see `clickMoreMenuItem`).

import { _electron, expect, test as base, type ElectronApplication, type Frame, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { GENERAL_CATEGORY_ID, type MindStreamData, type MindStreamLink, type MindStreamPriority, type MindStreamStatus, type MindStreamTask } from "../src/models";
import { buildLink } from "../src/linkResolver";
import { withCheckCharacter } from "../src/ids";
import { createEmptyData } from "../src/storage";
import { prepareUserData, resolveVscodeExecutable, vscodeArgs } from "./profile";

/** The sidebar's data file, relative to the workspace folder. */
export const DATA_FILE = path.join(".vscode", "mindstream.data.json");

export interface SeedNote {
  title: string;
  description?: string;
  status?: MindStreamStatus;
  priority?: MindStreamPriority;
  /** A code link written straight into the data file (as the editor command would create it). */
  link?: MindStreamLink;
  /** Makes the note a task group. */
  tasks?: MindStreamTask[];
  /** Writes the note as already archived. */
  archived?: boolean;
}

/** The link the editor command stores for 1-based lines `lineStart`..`lineEnd` of `lines`. */
export function seedLink(filePath: string, lines: string[], lineStart: number, lineEnd = lineStart): MindStreamLink {
  const link = buildLink("/ws", `/ws/${filePath}`, lines, lineStart, lineEnd);
  if (!link) {
    throw new Error(`Cannot build a link for ${filePath}:${lineStart}-${lineEnd}`);
  }
  return link;
}

/** A valid fixture id: `prefix` (alphabet characters) and `n` padded to seven characters, then the check character. */
export function fixtureId(prefix: string, n: number): string {
  return withCheckCharacter(`${prefix}${String(n).padStart(7 - prefix.length, "0")}`);
}

/** The id `buildData` gives its `n`-th note (1-based). */
export function seedId(n: number): string {
  return fixtureId("seed", n);
}

/** Builds a data file with the default types and the given notes. */
export function buildData(notes: SeedNote[] = []): MindStreamData {
  const data = createEmptyData();
  const typeId = data.types[0].id;
  const at = "2026-11-01T10:00:00.000Z";
  notes.forEach((n, i) => {
    const status = n.status ?? "pending";
    data.items.push({
      id: seedId(i + 1),
      typeId,
      categoryId: GENERAL_CATEGORY_ID,
      title: n.title,
      description: n.description,
      status,
      ...(n.priority ? { priority: n.priority } : {}),
      ...(n.link ? { link: n.link } : {}),
      ...(n.tasks ? { tasks: n.tasks } : {}),
      ...(status === "completed" ? { completedAt: at } : {}),
      ...(status === "canceled" ? { canceledAt: at } : {}),
      archived: n.archived === true,
      ...(n.archived ? { archivedAt: at } : {}),
      createdAt: at,
      updatedAt: at,
      rev: 1,
    });
  });
  return data;
}

export interface LaunchOptions {
  /** Data written to the workspace's data file before VS Code starts. */
  data?: MindStreamData;
  /** Exact file text instead of `data` (to start from a broken file). */
  rawData?: string;
  /** Workspace files written before VS Code starts: relative path to the file's lines. */
  files?: Record<string, string[]>;
  /**
   * User settings written before VS Code starts (for example a MindStream setting). `mindstream.mcp.enabled` is
   * `false` unless this sets it: a test of MCP passes `"mindstream.mcp.enabled": true`.
   */
  settings?: Record<string, unknown>;
  /**
   * A home folder for the window (`HOME` and `USERPROFILE`), so files the
   * extension writes under the user's home (the import backups) stay in the
   * test's folder. It is deleted with the window's other folders.
   */
  home?: string;
}

export interface Session {
  app: ElectronApplication;
  page: Page;
  workspace: string;
  /** Absolute path of the workspace's data file. */
  dataFile: string;
  /** The window's user-data dir: its `User/settings.json` can be rewritten while the window runs. */
  userData: string;
  close(): Promise<void>;
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // A file still locked by the closing window is left to the OS temp cleanup.
  }
}

/** Writes a text file (LF line endings) into the workspace, creating its folders. */
export function writeWorkspaceFile(workspace: string, relPath: string, lines: string[]): void {
  const file = path.join(workspace, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join("\n"), "utf8");
}

/** Starts an isolated VS Code window with this extension loaded and a fresh workspace. */
export async function launchVscode(options: LaunchOptions = {}): Promise<Session> {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-ws-"));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-user-"));
  const extensions = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-e2e-ext-"));
  const dataFile = path.join(workspace, DATA_FILE);
  if (options.rawData !== undefined || options.data) {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, options.rawData ?? JSON.stringify(options.data, null, 2), "utf8");
  }
  for (const [relPath, lines] of Object.entries(options.files ?? {})) {
    writeWorkspaceFile(workspace, relPath, lines);
  }
  // The MCP server is off unless a test turns it on: it holds a fixed port (18741) that the developer's own
  // VS Code window may already use, and a window that is blocked shows a warning that has nothing to do with the test.
  prepareUserData(userData, { "mindstream.mcp.enabled": false, ...options.settings });

  const app = await _electron.launch({
    executablePath: await resolveVscodeExecutable(),
    args: vscodeArgs({ userData, extensions, workspace }),
    ...(options.home ? { env: { ...process.env, HOME: options.home, USERPROFILE: options.home } as Record<string, string> } : {}),
  });
  const page = await app.firstWindow();
  await page.waitForSelector(".monaco-workbench", { timeout: 60_000 });

  return {
    app,
    page,
    workspace,
    dataFile,
    userData,
    async close() {
      await app.close().catch(() => undefined);
      [workspace, userData, extensions, ...(options.home ? [options.home] : [])].forEach(removeDir);
    },
  };
}

/** `test` with a `launch` fixture: every window it opens is closed (and photographed on failure) afterwards. */
export const test = base.extend<{ launch: (options?: LaunchOptions) => Promise<Session> }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructuring pattern here
  launch: async ({}, use, testInfo) => {
    const sessions: Session[] = [];
    await use(async (options) => {
      const session = await launchVscode(options);
      sessions.push(session);
      return session;
    });
    for (const session of sessions) {
      if (testInfo.status !== testInfo.expectedStatus) {
        const body = await session.page.screenshot().catch(() => undefined);
        if (body) {
          await testInfo.attach("window", { body, contentType: "image/png" });
        }
      }
      await session.close();
    }
  },
});

export { expect };

/** Opens the MindStream view from the activity bar. */
export async function openSidebar(page: Page): Promise<void> {
  await page.locator('.activitybar .action-label[aria-label="MindStream"]').click();
}

/** The sidebar webview's frame, once its page has been built. */
export async function sidebarFrame(page: Page, timeoutMs = 30_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (!frame.url().includes("fake.html")) {
        continue;
      }
      if (
        (await frame
          .locator("#toolbar")
          .count()
          .catch(() => 0)) > 0
      ) {
        return frame;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error("The MindStream sidebar did not appear.");
}

/** The frame of the connect panel tab, once its page has been drawn. */
export async function guideFrame(page: Page, timeoutMs = 30_000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (
        (await frame
          .locator("#guide .guide-title")
          .count()
          .catch(() => 0)) > 0
      ) {
        return frame;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error("The connect panel did not appear.");
}

/** Opens the sidebar and returns its frame. */
export async function showSidebar(page: Page): Promise<Frame> {
  await openSidebar(page);
  return sidebarFrame(page);
}

/** Runs a command from the Command Palette by its title, e.g. "MindStream: Refresh". */
export async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press("F1");
  await page.locator(".quick-input-widget .quick-input-box input").fill(`>${title}`);
  await page.locator(".quick-input-list .quick-input-list-entry", { hasText: title }).first().waitFor();
  await page.keyboard.press("Enter");
}

/**
 * Asserts that the Command Palette does not offer a command (for example one
 * hidden while work is paused), then closes the palette so it cannot cover the
 * workbench for the next step.
 */
export async function expectCommandHidden(page: Page, title: string): Promise<void> {
  await page.keyboard.press("F1");
  try {
    await page.locator(".quick-input-widget .quick-input-box input").fill(`>${title}`);
    // The fuzzy search still lists similar commands, so the list is never empty: once an
    // entry shows, the filter has been applied to what was typed.
    const entries = page.locator(".quick-input-list .quick-input-list-entry");
    await expect(entries.first()).toBeVisible();
    await expect(entries.filter({ hasText: title })).toHaveCount(0);
  } finally {
    await page.keyboard.press("Escape");
    await expect(page.locator(".quick-input-widget")).toBeHidden();
  }
}

/**
 * Clicks an item of the sidebar's More (...) menu by its title. Commands hidden
 * from the Command Palette (such as resuming work) can only be reached here.
 */
export async function clickMoreMenuItem(page: Page, title: string): Promise<void> {
  await page.locator('.part.sidebar .title-actions .action-label[aria-label="More"]').first().click();
  await page.locator(".monaco-menu .action-item", { hasText: title }).first().click({ delay: 100 });
}

/** The in-window dialog (`window.dialogStyle` is "custom" in every test window). */
export function dialog(page: Page) {
  return page.locator(".monaco-dialog-box");
}

/** Clicks a button of the open dialog by its label. */
export async function answerDialog(page: Page, button: string): Promise<void> {
  const box = dialog(page);
  await expect(box).toBeVisible();
  await box.locator(".dialog-buttons .monaco-button", { hasText: button }).click();
  await expect(box).toBeHidden();
}

/** A VS Code notification (toast) containing the text. */
export function notification(page: Page, text: string | RegExp) {
  return page.locator(".notifications-toasts").getByText(text);
}

/**
 * Waits for the toast that `--disable-extensions` shows a moment after startup,
 * then clears it. While it appears it can close an open menu, so call this
 * before a step that opens the sidebar's More menu.
 */
export async function dismissExtensionsDisabledToast(page: Page): Promise<void> {
  const toast = page.locator(".notification-toast", { hasText: "All installed extensions are temporarily disabled." });
  await expect(toast).toBeVisible();
  await toast.hover();
  await toast.locator('.action-label[aria-label^="Clear Notification"]').click();
  await expect(toast).toBeHidden();
}

/** Reads the data file from disk. */
export function readData(session: Session): MindStreamData {
  return JSON.parse(fs.readFileSync(session.dataFile, "utf8")) as MindStreamData;
}

/** Waits until the data file satisfies the check (the extension writes it a moment after the click). */
export async function waitForData(session: Session, check: (data: MindStreamData) => boolean): Promise<void> {
  await expect
    .poll(() => {
      try {
        return check(readData(session));
      } catch {
        return false;
      }
    })
    .toBe(true);
}
