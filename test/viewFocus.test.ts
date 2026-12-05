/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { PendingAnswers } from "../src/mcp/pendingAnswers";
import { VIEW_FOCUS_REASONS, VIEW_NOT_SHOWN_MESSAGES, ViewFocus, ViewFocusAnswer, ViewFocusDeps, parseFocusAnswer } from "../src/mcp/viewPort";

function setup(overrides: Partial<ViewFocusDeps> = {}) {
  const asked: unknown[] = [];
  const deps: ViewFocusDeps = {
    isVisible: () => true,
    isPaused: () => false,
    isLocked: () => false,
    isBusy: () => false,
    ask: async (request) => {
      asked.push(request);
      return { ok: true, noteRevealed: true };
    },
    ...overrides,
  };
  return { focus: new ViewFocus(deps), asked };
}

const REQUEST = { categoryId: "plan", noteId: "n1" };

describe("ViewFocus", () => {
  it("asks the page and reports the category as shown when every condition holds", async () => {
    const { focus, asked } = setup();
    const outcome = await focus.focus(REQUEST);
    assert.strictEqual(outcome.shown, true);
    assert.strictEqual(outcome.noteRevealed, true);
    assert.deepStrictEqual(asked, [REQUEST]);
  });

  it("leaves the sidebar alone, and never asks the page, in each blocked state", async () => {
    const cases: [keyof typeof VIEW_NOT_SHOWN_MESSAGES, Partial<ViewFocusDeps>][] = [
      ["sidebar-not-visible", { isVisible: () => false }],
      ["data-file-locked", { isLocked: () => true }],
      ["work-paused", { isPaused: () => true }],
      ["busy", { isBusy: () => true }],
    ];
    for (const [reason, overrides] of cases) {
      const { focus, asked } = setup(overrides);
      const outcome = await focus.focus(REQUEST);
      assert.strictEqual(outcome.shown, false, reason);
      assert.strictEqual(outcome.reason, reason);
      assert.strictEqual(outcome.message, VIEW_NOT_SHOWN_MESSAGES[reason]);
      assert.deepStrictEqual(asked, [], reason);
    }
  });

  it("checks that the sidebar is visible before anything else, so a hidden sidebar is never reported as paused or busy", async () => {
    const { focus } = setup({ isVisible: () => false, isPaused: () => true, isLocked: () => true, isBusy: () => true });
    assert.strictEqual((await focus.focus(REQUEST)).reason, "sidebar-not-visible");
  });

  it("treats a view that throws while it is checked as not visible", async () => {
    const { focus, asked } = setup({
      isVisible: () => {
        throw new Error("disposed");
      },
    });
    assert.strictEqual((await focus.focus(REQUEST)).reason, "sidebar-not-visible");
    assert.deepStrictEqual(asked, []);
  });

  it("passes on the reason the page gives, and treats a page that fails or sends nothing known as not responding", async () => {
    const reasoned = setup({ ask: async () => ({ ok: false, reason: "busy" }) });
    assert.strictEqual((await reasoned.focus.focus(REQUEST)).reason, "busy");
    const unknown = setup({ ask: async () => ({ ok: false }) });
    assert.strictEqual((await unknown.focus.focus(REQUEST)).reason, "not-responding");
    const failing = setup({
      ask: async () => {
        throw new Error("lost");
      },
    });
    const outcome = await failing.focus.focus(REQUEST);
    assert.strictEqual(outcome.shown, false);
    assert.strictEqual(outcome.reason, "not-responding");
  });

  it("has a complete sentence for every reason, which says the sidebar was left as it is", () => {
    for (const reason of VIEW_FOCUS_REASONS) {
      assert.ok(VIEW_NOT_SHOWN_MESSAGES[reason].includes("The sidebar was left as it is. Do not retry."), reason);
    }
  });
});

describe("parseFocusAnswer", () => {
  it("keeps only the fields it knows, and only with the right type", () => {
    assert.deepStrictEqual(parseFocusAnswer({ ok: true, noteRevealed: true }), { ok: true, noteRevealed: true });
    assert.deepStrictEqual(parseFocusAnswer({ ok: true, noteRevealed: "yes" }), { ok: true });
    assert.deepStrictEqual(parseFocusAnswer({ ok: false, reason: "busy" }), { ok: false, reason: "busy" });
  });

  it("never lets the page choose a reason of its own, and never reads a truthy value as ok", () => {
    assert.deepStrictEqual(parseFocusAnswer({ ok: false, reason: "<script>" }), { ok: false, reason: "not-responding" });
    assert.deepStrictEqual(parseFocusAnswer({ ok: 1 }), { ok: false, reason: "not-responding" });
    assert.deepStrictEqual(parseFocusAnswer({}), { ok: false, reason: "not-responding" });
  });
});

describe("PendingAnswers", () => {
  it("resolves a request with the answer that carries its id, and forgets it", async () => {
    const pending = new PendingAnswers(1000);
    let sentId = 0;
    const waiting = pending.ask((id) => {
      sentId = id;
      return true;
    });
    assert.strictEqual(pending.size, 1);
    pending.answer(sentId, { ok: true });
    assert.deepStrictEqual(await waiting, { ok: true });
    assert.strictEqual(pending.size, 0);
  });

  it("gives every request its own id, and an answer reaches only its own request", async () => {
    const pending = new PendingAnswers(1000);
    const ids: number[] = [];
    const first = pending.ask((id) => ids.push(id) > 0);
    const second = pending.ask((id) => ids.push(id) > 0);
    assert.notStrictEqual(ids[0], ids[1]);
    pending.answer(ids[1], { ok: false, reason: "busy" });
    pending.answer(ids[0], { ok: true });
    assert.deepStrictEqual(await first, { ok: true });
    assert.deepStrictEqual(await second, { ok: false, reason: "busy" });
  });

  it("ignores an unknown, repeated, or non-numeric id", async () => {
    const pending = new PendingAnswers(1000);
    let sentId = 0;
    const waiting = pending.ask((id) => {
      sentId = id;
      return true;
    });
    pending.answer("1", { ok: false });
    pending.answer(999, { ok: false });
    pending.answer(undefined, { ok: false });
    assert.strictEqual(pending.size, 1);
    pending.answer(sentId, { ok: true });
    pending.answer(sentId, { ok: false });
    assert.deepStrictEqual(await waiting, { ok: true });
  });

  it("ends as not-responding when nobody answers in time, and leaves nothing waiting", async () => {
    const pending = new PendingAnswers(20);
    const answer: ViewFocusAnswer = await pending.ask(() => true);
    assert.deepStrictEqual(answer, { ok: false, reason: "not-responding" });
    assert.strictEqual(pending.size, 0);
  });

  it("ends as not-responding at once when the request was not delivered or sending threw", async () => {
    const pending = new PendingAnswers(5000);
    assert.deepStrictEqual(await pending.ask(() => false), { ok: false, reason: "not-responding" });
    assert.deepStrictEqual(
      await pending.ask(() => {
        throw new Error("no view");
      }),
      { ok: false, reason: "not-responding" }
    );
    assert.deepStrictEqual(await pending.ask(() => Promise.reject(new Error("closed"))), { ok: false, reason: "not-responding" });
    assert.strictEqual(pending.size, 0);
  });
});

describe("the page side of focus_category", () => {
  const media = path.join(__dirname, "..", "media", "sidebar");
  const page = fs.readFileSync(path.join(media, "focusCategory.js"), "utf8");
  const messages = fs.readFileSync(path.join(media, "messages.js"), "utf8");
  const list = fs.readFileSync(path.join(media, "list.js"), "utf8");

  it("is wired into the host messages before the locks, because it answers by itself", () => {
    const at = messages.indexOf('msg.type === "focusCategory"');
    assert.ok(at > 0 && at < messages.indexOf("applyDataFileLockState(msg)"));
    assert.ok(messages.includes('import { handleFocusCategory } from "./focusCategory.js"'));
  });

  it("checks every window of the page before it changes anything", () => {
    for (const id of ["modal", "view-modal", "categories-modal", "report-modal", "types-modal", "icons-modal", "emoji-picker", "emoji-edit-modal", "work-pause-example"]) {
      assert.ok(page.includes(`"${id}"`), id);
    }
    assert.ok(page.includes(".cs-menu:not([hidden]), .dm-menu:not([hidden])"));
    assert.ok(page.includes("isDataFileLocked()") && page.includes("isWorkPaused()"));
  });

  it("answers every request, and changes the filter only after all checks passed", () => {
    assert.ok(page.includes('type: "focusCategoryResult"'));
    assert.ok(page.indexOf("blockedReason(categoryId)") < page.indexOf("state.categoryFilter = categoryId"));
    assert.ok(/if \(reason\) \{\s*answer\(msg\.requestId, \{ ok: false, reason \}\);\s*return;\s*\}/.test(page));
  });

  it("never closes or replaces what the user is working in", () => {
    assert.ok(!page.includes("closeAllModals"));
    assert.ok(!page.includes(".hidden = "));
  });

  it("reveals a note by opening its collapsed group, then scrolling and flashing it", () => {
    assert.ok(list.includes("export function revealNote(noteId)"));
    assert.ok(list.includes("delete state.collapsed[group.key]"));
    assert.ok(list.includes("scrollIntoView"));
    assert.ok(list.includes("flashCard(card)"));
  });

  it("lifts only the filters that hide the note: a different type filter goes back to All Types, and only the note's own priority is shown again", () => {
    assert.ok(list.includes('state.typeFilter !== "all" && state.typeFilter !== note.typeId'));
    assert.ok(list.includes('state.typeFilter = "all"'));
    assert.ok(list.includes("note.priority && state.view.hiddenPriorities.includes(note.priority)"));
    assert.ok(list.includes("hiddenPriorities.filter((level) => level !== note.priority)"));
    assert.ok(list.indexOf('state.typeFilter = "all"') < list.indexOf("const visible = visibleItems();\n  if (!visible.some((it) => it.id === noteId))"));
  });
});
