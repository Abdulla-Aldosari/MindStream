/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  DATA_FILE_LOCK_CONTEXT_KEY,
  INVALID_DATA_FILE_HELP_URL,
  NEWER_DATA_FILE_HELP_URL,
  dataFileLockOf,
  guardWhenDataFileLocked,
  isAllowedDuringDataFileLock,
} from "../src/dataFileLock";
import { DATA_VERSION } from "../src/models";
import { StorageService, newerProblem, parseDataText, unreadableProblem } from "../src/storage";
import { BLOCKED } from "./helpers";

const root = path.join(__dirname, "..");

describe("dataFileLockOf", () => {
  it("is set for a data file from a newer MindStream and for one that is not valid, never for one that cannot be read for a moment", () => {
    assert.ok(dataFileLockOf(newerProblem(DATA_VERSION + 1)));
    assert.ok(dataFileLockOf(BLOCKED), "an invalid file stops the workspace (file 04 I9)");
    assert.strictEqual(dataFileLockOf(undefined), undefined);
    assert.strictEqual(dataFileLockOf(unreadableProblem(new Error("locked"))), undefined);
  });

  it("an invalid file: names the place and the rule from the problem, says the file is kept safe, and offers fix or move away", () => {
    const parsed = parseDataText(
      JSON.stringify({ version: 1, types: [], categories: [], items: [{ id: "k7m2qx0m", typeId: "k7m2qx0m", categoryId: "00000012", title: "Secret title", status: "doing" }] })
    );
    assert.ok("problem" in parsed);
    const view = dataFileLockOf(parsed.problem)!;
    assert.ok(view.title.includes("not valid"));
    const all = [view.title, ...view.reason, ...view.options].join(" ");
    assert.ok(all.includes('note 1 in "items" (ID "k7m2qx0m"), field "status"'), all);
    assert.ok(!all.includes("doing") && !all.includes("Secret title"), "the notice never shows a stored value");
    assert.ok(view.reason.join(" ").includes("safe"));
    assert.strictEqual(view.options.length, 2);
    assert.ok(view.options[0].includes("reloads it by itself"));
    assert.ok(view.options[1].includes("move the file to a safe place"));
    assert.strictEqual(view.helpUrl, INVALID_DATA_FILE_HELP_URL);
  });

  it("a real invalid file stops, stays untouched, and the stop clears by itself once the file is fixed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-lock-test-"));
    try {
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const note = { id: "k7m2qx0m", typeId: "k7m2qx0m", categoryId: "00000012", title: "N", status: "pending", tasks: [{ title: "x".repeat(251), completed: false }] };
      const text = JSON.stringify({ version: 1, types: [], categories: [], items: [note] });
      fs.writeFileSync(file, text, "utf8");
      const storage = StorageService.forDir(dir);
      assert.ok(dataFileLockOf(storage.getProblem()));
      assert.throws(() => storage.saveData(storage.getData()), /STORAGE_BLOCKED|not valid/);
      assert.strictEqual(fs.readFileSync(file, "utf8"), text);

      fs.writeFileSync(file, JSON.stringify({ version: 1, types: [], categories: [], items: [{ ...note, tasks: [{ title: "x".repeat(250), completed: false }] }] }), "utf8");
      assert.strictEqual(storage.reloadIfExternal(), true);
      assert.strictEqual(dataFileLockOf(storage.getProblem()), undefined);
      assert.strictEqual(storage.getData().items[0].tasks?.[0].title.length, 250);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the file's data version and the one this MindStream reads, and that the file is kept safe", () => {
    const view = dataFileLockOf(newerProblem(DATA_VERSION + 1))!;
    assert.ok(view.title.includes(`v${DATA_VERSION + 1}`));
    const reason = view.reason.join(" ");
    assert.ok(reason.includes(`data version ${DATA_VERSION + 1}`));
    assert.ok(reason.includes(`reads up to data version ${DATA_VERSION}`));
    assert.ok(reason.includes("safe"));
  });

  it("offers the two ways out: update, or move the file away and start again", () => {
    const view = dataFileLockOf(newerProblem(DATA_VERSION + 3))!;
    assert.strictEqual(view.options.length, 2);
    assert.ok(view.options[0].includes("Update MindStream"));
    assert.ok(view.options[1].includes("move the file to a safe place"));
    assert.ok(view.options[1].includes("new file"));
  });

  it("links to the FAQ section with an absolute URL", () => {
    const view = dataFileLockOf(newerProblem(DATA_VERSION + 1))!;
    assert.strictEqual(view.helpUrl, NEWER_DATA_FILE_HELP_URL);
    assert.ok(NEWER_DATA_FILE_HELP_URL.startsWith("https://github.com/Abdulla-Aldosari/MindStream/blob/main/docs/faqs.md#"));
  });

  it("reads a real newer file as locked, leaves the file as it was, and unlocks once the file is moved away", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mindstream-lock-test-"));
    try {
      const file = path.join(dir, ".vscode", "mindstream.data.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const text = JSON.stringify({ version: DATA_VERSION + 1, types: [], categories: [], items: [{ id: "n" }] });
      fs.writeFileSync(file, text, "utf8");
      const storage = StorageService.forDir(dir);
      assert.ok(dataFileLockOf(storage.getProblem())?.title.includes(`v${DATA_VERSION + 1}`));
      assert.strictEqual(fs.readFileSync(file, "utf8"), text);

      fs.rmSync(file);
      storage.reloadIfExternal();
      assert.strictEqual(dataFileLockOf(storage.getProblem()), undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the FAQ section the notice links to", () => {
  for (const url of [NEWER_DATA_FILE_HELP_URL, INVALID_DATA_FILE_HELP_URL]) {
    it(`exists in docs/faqs.md under the anchor of the link (${url.split("#")[1]})`, () => {
      const faq = fs.readFileSync(path.join(root, "docs", "faqs.md"), "utf8");
      const anchor = url.split("#")[1];
      const anchors = faq
        .split("\n")
        .filter((line) => line.startsWith("#"))
        .map((line) =>
          line
            .replace(/^#+\s*/, "")
            .trim()
            .toLowerCase()
            .replace(/[^\w\s-]/g, "")
            .replace(/\s/g, "-")
        );
      assert.ok(anchors.includes(anchor), `no heading for #${anchor}`);
    });
  }
});

describe("isAllowedDuringDataFileLock", () => {
  it("lets only the page's own refresh through", () => {
    assert.strictEqual(isAllowedDuringDataFileLock("refresh"), true);
    for (const type of ["addItem", "updateItem", "deleteItem", "saveWorkPauseNote", "resumeWork", "deleteWorkPauseNote", "copyToClipboard", "openLink", "toggleArchiveView", ""]) {
      assert.strictEqual(isAllowedDuringDataFileLock(type), false, type);
    }
  });
});

describe("guardWhenDataFileLocked", () => {
  it("runs the command only while the data file is not locked", () => {
    let locked = true;
    let runs = 0;
    const command = guardWhenDataFileLocked(() => locked)(() => ++runs);
    assert.strictEqual(command(), undefined);
    assert.strictEqual(runs, 0);
    locked = false;
    assert.strictEqual(command(), 1);
  });
});

describe("package.json hides every action on the notes while the data file is locked", () => {
  type Entry = { command?: string; submenu?: string; when?: string };
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
    contributes: { menus: Record<string, Entry[]>; keybindings: Entry[] };
  };
  const lockClause = `!${DATA_FILE_LOCK_CONTEXT_KEY}`;

  it("in every menu: title bar, More, editor menu, and Command Palette", () => {
    for (const [menu, entries] of Object.entries(manifest.contributes.menus)) {
      for (const entry of entries.filter((e) => e.when !== "false")) {
        // The connect panel is about MCP, not the notes; it is inside More, which is hidden as a whole.
        if (menu === "mindstream.more" && entry.command === "mindstream.mcp.connect") {
          continue;
        }
        assert.ok(entry.when?.includes(lockClause), `${menu}: ${entry.command ?? entry.submenu} has no ${lockClause}`);
      }
    }
  });

  it("in the Quick Note keybinding", () => {
    for (const binding of manifest.contributes.keybindings) {
      assert.ok(binding.when?.includes(lockClause), String(binding.command));
    }
  });
});

describe("the data file lock notice in the webview", () => {
  const panel = fs.readFileSync(path.join(root, "media", "sidebar", "dataFileLockPanel.js"), "utf8");
  const messages = fs.readFileSync(path.join(root, "media", "sidebar", "messages.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "media", "sidebar.css"), "utf8");
  const provider = fs.readFileSync(path.join(root, "src", "sidebarProvider.ts"), "utf8");

  it("writes every text with textContent and never uses innerHTML, a style, or a title", () => {
    assert.ok(!panel.includes("innerHTML"));
    assert.ok(!/\.style\./.test(panel));
    assert.ok(!/setAttribute\(\s*["'](style|title)["']/.test(panel));
    assert.ok(panel.includes("textContent"));
  });

  it("gives the help link a GitHub address only", () => {
    assert.ok(panel.includes('startsWith("https://github.com/")'));
  });

  it("is applied before anything else, and drops every other message while locked", () => {
    const lockAt = messages.indexOf("applyDataFileLockState(msg)");
    assert.ok(lockAt > 0 && lockAt < messages.indexOf("workPauseDiscardAnswer"));
    assert.ok(/if \(isDataFileLocked\(\)\) \{\s*return;\s*\}/.test(messages));
  });

  it("hides every other top-level element, the Work Pause note included", () => {
    assert.ok(css.includes("body.data-file-locked > :not(.data-file-lock):not(script):not(.tooltip)"));
    assert.ok(css.includes("body.work-pause-locked:not(.data-file-locked) >"));
  });

  it("is in the page, hidden until the host sends it, with a link that has no title attribute", () => {
    assert.ok(/<section id="data-file-lock"[^>]*hidden>/.test(provider));
    assert.ok(/<a id="data-file-lock-help" class="data-file-lock-help"><\/a>/.test(provider));
  });
});
