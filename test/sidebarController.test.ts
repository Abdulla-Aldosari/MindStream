/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { createEmptyData } from "../src/storage";
import { ArchivedNoteError, ItemsStore } from "../src/itemsStore";
import { TypesRegistry } from "../src/typesRegistry";
import { CategoriesRegistry } from "../src/categoriesRegistry";
import { SidebarController, SidebarUi } from "../src/sidebarController";
import { DEFAULT_EMOJI_PALETTE, EmojiMemento, EmojiRegistry } from "../src/emojiRegistry";
import { DEFAULT_DESCRIPTION_HEIGHT, UiPrefsRegistry } from "../src/uiPrefs";
import { DEFAULT_PRIORITY } from "../src/priority";
import { WorkPauseStore } from "../src/workPauseStore";
import { LinkTracker } from "../src/linkTracker";
import { NotesService } from "../src/notesService";
import { DomainError } from "../src/domainError";
import { BLOCKED, FakeFiles, InMemoryStorage, UNKNOWN_ID } from "./helpers";
import { StorageError } from "../src/storage";
import { GENERAL_CATEGORY_ID } from "../src/models";

class FakeEmojiMemento implements EmojiMemento {
  private store = new Map<string, unknown>();
  get<T>(key: string, defaultValue: T): T {
    return (this.store.has(key) ? this.store.get(key) : defaultValue) as T;
  }
  async update(key: string, value: unknown): Promise<void> {
    this.store.set(key, value);
  }
}

class FakeUi implements SidebarUi {
  confirmDeleteNoteResult = true;
  confirmDeleteCategoryResult = true;
  confirmDeleteTypeResult = true;
  confirmRestoreEmojiPaletteResult = true;
  pickTypeResult: string | undefined = undefined;
  infos: string[] = [];
  confirmedNotes: string[] = [];
  confirmedCategories: { label: string; count: number }[] = [];
  confirmedTypes: string[] = [];
  restoreConfirmations = 0;
  pickedTypes: { id: string; label: string; icon?: string }[] = [];

  async confirmDeleteNote(title: string): Promise<boolean> {
    this.confirmedNotes.push(title);
    return this.confirmDeleteNoteResult;
  }

  async confirmDeleteCategory(label: string, count: number): Promise<boolean> {
    this.confirmedCategories.push({ label, count });
    return this.confirmDeleteCategoryResult;
  }

  async confirmDeleteType(label: string): Promise<boolean> {
    this.confirmedTypes.push(label);
    return this.confirmDeleteTypeResult;
  }

  async confirmRestoreEmojiPalette(): Promise<boolean> {
    this.restoreConfirmations += 1;
    return this.confirmRestoreEmojiPaletteResult;
  }

  confirmDiscardWorkPauseDraftResult = true;
  discardConfirmations = 0;
  discardAnswers: boolean[] = [];

  async confirmDiscardWorkPauseDraft(): Promise<boolean> {
    this.discardConfirmations += 1;
    return this.confirmDiscardWorkPauseDraftResult;
  }

  answerWorkPauseDiscard(discard: boolean): void {
    this.discardAnswers.push(discard);
  }

  workPauseSaveAnswers: boolean[] = [];

  answerWorkPauseSave(ok: boolean): void {
    this.workPauseSaveAnswers.push(ok);
  }

  copiedWorkPause: string[] = [];
  openedWorkPause: string[] = [];
  confirmDeleteWorkPauseResult = true;
  deleteWorkPauseQuestions = 0;

  async copyWorkPauseNote(text: string): Promise<void> {
    this.copiedWorkPause.push(text);
  }

  async openWorkPauseNoteInEditor(text: string): Promise<void> {
    this.openedWorkPause.push(text);
  }

  async confirmDeleteWorkPauseNote(): Promise<boolean> {
    this.deleteWorkPauseQuestions += 1;
    return this.confirmDeleteWorkPauseResult;
  }

  closeFormChoice: "save" | "discard" | "cancel" = "cancel";
  closeFormQuestions = 0;
  closeFormAnswers: ("save" | "discard" | "cancel")[] = [];

  async confirmCloseNoteForm(): Promise<"save" | "discard" | "cancel"> {
    this.closeFormQuestions += 1;
    return this.closeFormChoice;
  }

  answerCloseNoteForm(choice: "save" | "discard" | "cancel"): void {
    this.closeFormAnswers.push(choice);
  }

  async pickType(types: { id: string; label: string; icon?: string }[]): Promise<string | undefined> {
    this.pickedTypes = types;
    return this.pickTypeResult;
  }

  showInfo(message: string): void {
    this.infos.push(message);
  }

  saveAnswers: { saveId: number | undefined; ok: boolean; itemId?: string }[] = [];

  answerNoteSave(saveId: number | undefined, ok: boolean, itemId?: string): void {
    // The key only when sent, so a refusal is recorded without an id.
    this.saveAnswers.push(itemId === undefined ? { saveId, ok } : { saveId, ok, itemId });
  }

  descriptionOpens: { title: string; text: string; preview: boolean }[] = [];
  descriptionCloses = 0;
  notePreviews: { id: string; title: string }[] = [];

  async openDescriptionEditor(title: string, text: string, preview: boolean): Promise<void> {
    this.descriptionOpens.push({ title, text, preview });
  }

  async closeDescriptionEditor(): Promise<void> {
    this.descriptionCloses += 1;
  }

  async openNotePreview(id: string, title: string): Promise<void> {
    this.notePreviews.push({ id, title });
  }
}

function setup(priorityEnabled = true) {
  const storage = new InMemoryStorage(createEmptyData());
  const items = new ItemsStore(storage);
  const types = new TypesRegistry(storage);
  const categories = new CategoriesRegistry(storage);
  const emoji = new EmojiRegistry(new FakeEmojiMemento());
  const uiPrefs = new UiPrefsRegistry(new FakeEmojiMemento());
  const ui = new FakeUi();
  const workPause = new WorkPauseStore(storage);
  const files = new FakeFiles();
  const links = new LinkTracker(items, files);
  const notes = new NotesService({ storage, items, types, categories, workPause, links, files, priorityEnabled: () => priorityEnabled });
  const controller = new SidebarController(items, types, categories, emoji, uiPrefs, workPause, notes, ui, () => priorityEnabled);
  const typeId = storage.getData().types[0].id;
  return { storage, items, types, categories, emoji, uiPrefs, workPause, ui, controller, typeId, files, notes };
}

describe("SidebarController.handleMessage", () => {
  it("addItem creates a note with a trimmed title", async () => {
    const { items, controller, typeId } = setup();
    await controller.handleMessage({ type: "addItem", title: "  Idea  ", typeId });
    assert.strictEqual(items.list().length, 1);
    assert.strictEqual(items.list()[0].title, "Idea");
  });

  it("addItem refuses a blank title with a reason and answers not ok", async () => {
    const { items, ui, controller, typeId } = setup();
    await assert.rejects(
      controller.handleMessage({ type: "addItem", title: "   ", typeId, saveId: 1 }),
      (err: unknown) => err instanceof DomainError && err.code === "INVALID_INPUT"
    );
    assert.strictEqual(items.list().length, 0);
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 1, ok: false }]);
  });

  describe("code link", () => {
    const link = { filePath: "src/a.ts", lineStart: 3, state: "ok" as const };

    it("addItem attaches the host's pending link only when the form was linked", async () => {
      const { items, controller, typeId } = setup();
      controller.setPendingLink(link);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true });
      assert.deepStrictEqual(items.list()[0].link, link);
    });

    it("addItem ignores a pending link when the webview did not flag the form as linked", async () => {
      const { items, controller, typeId } = setup();
      controller.setPendingLink(link);
      await controller.handleMessage({ type: "addItem", title: "A", typeId });
      assert.strictEqual(items.list()[0].link, undefined);
    });

    it("an offered link becomes the pending link only once the webview opened the new form", async () => {
      const { items, controller, typeId } = setup();
      controller.offerLink(link);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true });
      assert.strictEqual(items.list()[0].link, undefined);

      controller.offerLink(link);
      await controller.handleMessage({ type: "newNoteFormOpened", linked: true });
      await controller.handleMessage({ type: "addItem", title: "B", typeId, linked: true });
      assert.deepStrictEqual(items.list()[1].link, link);
    });

    it("a new form opened without a link clears any earlier link", async () => {
      const { items, controller, typeId } = setup();
      controller.setPendingLink(link);
      controller.offerLink(undefined);
      await controller.handleMessage({ type: "newNoteFormOpened", linked: false });
      await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true });
      assert.strictEqual(items.list()[0].link, undefined);
    });

    it("a cancelled new-note request leaves the pending link of the open form alone", async () => {
      const { items, controller, typeId } = setup();
      controller.setPendingLink(link);
      controller.offerLink(undefined);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true });
      assert.deepStrictEqual(items.list()[0].link, link);
    });

    it("addItem never trusts a link sent by the webview", async () => {
      const { items, controller, typeId } = setup();
      const forged = { type: "addItem", title: "A", typeId, linked: true, link: { filePath: "../x", lineStart: 1 } };
      await controller.handleMessage(forged as never);
      assert.strictEqual(items.list()[0].link, undefined);
    });

    it("the pending link is consumed by one addItem", async () => {
      const { items, controller, typeId } = setup();
      controller.setPendingLink(link);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true });
      await controller.handleMessage({ type: "addItem", title: "B", typeId, linked: true });
      assert.strictEqual(items.list()[1].link, undefined);
    });

    it("updateItem cannot change or remove an existing link", async () => {
      const { items, controller, typeId } = setup();
      const note = items.create({ typeId, title: "A", link });
      const forged = { type: "updateItem", id: note.id, title: "B", link: { filePath: "other.ts", lineStart: 9, state: "ok" } };
      await controller.handleMessage(forged as never);
      assert.strictEqual(items.get(note.id)?.title, "B");
      assert.deepStrictEqual(items.get(note.id)?.link, link);
    });

    it("updateItem cannot add a link to a plain note", async () => {
      const { items, controller, typeId } = setup();
      const note = items.create({ typeId, title: "A" });
      await controller.handleMessage({ type: "updateItem", id: note.id, linked: true, title: "B" });
      assert.strictEqual(items.get(note.id)?.link, undefined);
    });
  });

  describe("priority", () => {
    it("addItem stores the chosen priority while enabled", async () => {
      const { items, controller, typeId } = setup(true);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, priority: "critical" });
      assert.strictEqual(items.list()[0].priority, "critical");
    });

    it("addItem writes DEFAULT_PRIORITY when enabled and none (or an invalid one) is sent", async () => {
      const { items, controller, typeId } = setup(true);
      await controller.handleMessage({ type: "addItem", title: "A", typeId });
      await controller.handleMessage({ type: "addItem", title: "B", typeId, priority: "urgent" });
      assert.deepStrictEqual(
        items.list().map((it) => it.priority),
        [DEFAULT_PRIORITY, DEFAULT_PRIORITY]
      );
    });

    it("addItem never writes a priority key while disabled", async () => {
      const { items, controller, typeId } = setup(false);
      await controller.handleMessage({ type: "addItem", title: "A", typeId, priority: "high" });
      assert.strictEqual("priority" in items.list()[0], false);
    });

    it("updateItem stores an explicit choice and never adds one implicitly", async () => {
      const { items, controller, typeId } = setup(true);
      const item = items.create({ typeId, title: "Old note" });
      await controller.handleMessage({ type: "updateItem", id: item.id, title: "Renamed" });
      assert.strictEqual("priority" in items.get(item.id)!, false);
      await controller.handleMessage({ type: "updateItem", id: item.id, priority: "medium" });
      assert.strictEqual(items.get(item.id)!.priority, "medium");
    });

    it("updateItem keeps the stored priority while disabled", async () => {
      const { items, controller, typeId } = setup(false);
      const item = items.create({ typeId, title: "A", priority: "high" });
      await controller.handleMessage({ type: "updateItem", id: item.id, title: "B", priority: "low" });
      assert.strictEqual(items.get(item.id)!.priority, "high");
    });
  });

  it("updateItem patches the provided fields", async () => {
    const { items, controller, typeId } = setup();
    const item = items.create({ typeId, title: "A" });
    await controller.handleMessage({ type: "updateItem", id: item.id, title: "B" });
    assert.strictEqual(items.get(item.id)!.title, "B");
  });

  it("deleteItem confirms before deleting", async () => {
    const { items, ui, controller, typeId } = setup();
    const item = items.create({ typeId, title: "Task" });
    await controller.handleMessage({ type: "deleteItem", id: item.id });
    assert.deepStrictEqual(ui.confirmedNotes, ["Task"]);
    assert.strictEqual(items.get(item.id), undefined);
  });

  it("deleteItem keeps the note when the user cancels", async () => {
    const { items, ui, controller, typeId } = setup();
    const item = items.create({ typeId, title: "Keep" });
    ui.confirmDeleteNoteResult = false;
    await controller.handleMessage({ type: "deleteItem", id: item.id });
    assert.ok(items.get(item.id));
  });

  it("deleteItem refuses an unknown id (NOT_FOUND) without prompting, with the I6 text the error popup shows", async () => {
    const { ui, controller } = setup();
    await assert.rejects(
      controller.handleMessage({ type: "deleteItem", id: UNKNOWN_ID }),
      (err: unknown) =>
        err instanceof DomainError &&
        err.code === "NOT_FOUND" &&
        err.message === `Not saved: no note has the ID "${UNKNOWN_ID}". Nothing was changed. Check the ID again and make sure it's the one you mean.`
    );
    assert.strictEqual(ui.confirmedNotes.length, 0);
  });

  it("deleteItem refuses before asking while saving is off, so the user is never asked for nothing", async () => {
    const { items, ui, storage, controller, typeId } = setup();
    const item = items.create({ typeId, title: "Kept" });
    storage.problem = BLOCKED;
    await assert.rejects(controller.handleMessage({ type: "deleteItem", id: item.id }), StorageError);
    assert.strictEqual(ui.confirmedNotes.length, 0);
    assert.ok(items.get(item.id));
  });

  it("changeStatus updates the status", async () => {
    const { items, controller, typeId } = setup();
    const item = items.create({ typeId, title: "A" });
    await controller.handleMessage({ type: "changeStatus", id: item.id, status: "completed" });
    assert.strictEqual(items.get(item.id)!.status, "completed");
  });

  it("changeStatus moves a note to canceled and back", async () => {
    const { items, controller, typeId } = setup();
    const item = items.create({ typeId, title: "A" });
    await controller.handleMessage({ type: "changeStatus", id: item.id, status: "canceled" });
    assert.strictEqual(items.get(item.id)!.status, "canceled");
    assert.ok(items.get(item.id)!.canceledAt);
    await controller.handleMessage({ type: "changeStatus", id: item.id, status: "pending" });
    assert.strictEqual(items.get(item.id)!.status, "pending");
    assert.ok(!("canceledAt" in items.get(item.id)!));
  });

  it("changeStatus refuses an unknown status from the webview, changing nothing", async () => {
    const { items, storage, controller, typeId } = setup();
    const item = items.create({ typeId, title: "A" });
    const before = JSON.stringify(storage.getData());
    await assert.rejects(controller.handleMessage({ type: "changeStatus", id: item.id, status: "rejected" as never }), /is not a note status/);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
  });

  it("toggleArchive archives the note", async () => {
    const { items, controller, typeId } = setup();
    const item = items.create({ typeId, title: "A" });
    await controller.handleMessage({ type: "toggleArchive", id: item.id, archived: true });
    assert.strictEqual(items.get(item.id)!.archived, true);
  });

  describe("toggleArchive with a code link", () => {
    const SOURCE = ["a", "function f() {", "  return 1;", "}", "b"];

    function linked() {
      const ctx = setup();
      const note = ctx.items.create({
        typeId: ctx.typeId,
        title: "Linked",
        link: { filePath: "src/a.ts", lineStart: 3, state: "ok", anchor: { text: ["return 1;"], before: "function f() {", after: "}" } },
      });
      ctx.files.files.set("src/a.ts", ["new", "new", ...SOURCE]);
      return { ...ctx, note };
    }

    it("unarchiving re-finds the code that moved while the note was archived", async () => {
      const { items, files, controller, note } = linked();
      items.setArchived(note.id, true);
      await controller.handleMessage({ type: "toggleArchive", id: note.id, archived: false });
      assert.strictEqual(items.get(note.id)!.archived, false);
      assert.deepStrictEqual(files.reads, ["src/a.ts"]);
      assert.strictEqual(items.get(note.id)!.link?.lineStart, 5);
    });

    it("archiving does not read the linked file", async () => {
      const { items, files, controller, note } = linked();
      await controller.handleMessage({ type: "toggleArchive", id: note.id, archived: true });
      assert.strictEqual(items.get(note.id)!.archived, true);
      assert.deepStrictEqual(files.reads, []);
    });

    it("unarchiving a note that is not archived reads nothing", async () => {
      const { items, files, controller, note } = linked();
      await controller.handleMessage({ type: "toggleArchive", id: note.id, archived: false });
      assert.deepStrictEqual(files.reads, []);
      assert.strictEqual(items.get(note.id)!.link?.lineStart, 3);
    });

    it("a refused unarchive changes nothing and does not re-check the link", async () => {
      const { storage, items, files, controller, note } = linked();
      items.setArchived(note.id, true);
      const before = JSON.stringify(storage.getData());
      storage.problem = BLOCKED;
      await assert.rejects(controller.handleMessage({ type: "toggleArchive", id: note.id, archived: false }), StorageError);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(items.get(note.id)!.archived, true);
      assert.deepStrictEqual(files.reads, []);
    });
  });

  it("addCategory adds a trimmed label", async () => {
    const { categories, controller } = setup();
    await controller.handleMessage({ type: "addCategory", label: "  Before Release  " });
    assert.ok(categories.list().some((c) => c.label === "Before Release"));
  });

  it("renameCategory renames the category", async () => {
    const { categories, controller } = setup();
    const cat = categories.add("Temp");
    await controller.handleMessage({ type: "renameCategory", id: cat.id, label: "Pre-Launch" });
    assert.strictEqual(categories.label(cat.id), "Pre-Launch");
  });

  it("setCategoryDefaultType saves the picked type", async () => {
    const { types, categories, ui, controller } = setup();
    const cat = categories.add("Fixes");
    const fix = types.list().find((t) => t.label === "Issue")!;
    ui.pickTypeResult = fix.id;
    await controller.handleMessage({ type: "setCategoryDefaultType", id: cat.id });
    assert.strictEqual(categories.get(cat.id)!.defaultTypeId, fix.id);
    assert.strictEqual(ui.pickedTypes.length, types.list().length);
  });

  it("setCategoryDefaultType does nothing when the picker is cancelled", async () => {
    const { categories, ui, controller } = setup();
    const cat = categories.add("Fixes");
    ui.pickTypeResult = undefined;
    await controller.handleMessage({ type: "setCategoryDefaultType", id: cat.id });
    assert.strictEqual(categories.get(cat.id)!.defaultTypeId, undefined);
  });

  it("setCategoryDefaultType refuses an unknown category (NOT_FOUND) without prompting", async () => {
    const { ui, controller } = setup();
    ui.pickTypeResult = "anything";
    await assert.rejects(controller.handleMessage({ type: "setCategoryDefaultType", id: UNKNOWN_ID }), (err: unknown) => err instanceof DomainError && err.code === "NOT_FOUND");
    assert.strictEqual(ui.pickedTypes.length, 0);
  });

  it("addCategory and renameCategory refuse a name already in use (DUPLICATE), ignoring case", async () => {
    const { categories, storage, controller } = setup();
    const cat = categories.add("Release");
    const other = categories.add("Backlog");
    const before = JSON.stringify(storage.getData());
    await assert.rejects(controller.handleMessage({ type: "addCategory", label: " release " }), (err: unknown) => err instanceof DomainError && err.code === "DUPLICATE");
    await assert.rejects(
      controller.handleMessage({ type: "renameCategory", id: other.id, label: "RELEASE" }),
      (err: unknown) => err instanceof DomainError && err.code === "DUPLICATE"
    );
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    // Renaming a category to its own name in another case is allowed.
    await controller.handleMessage({ type: "renameCategory", id: cat.id, label: "RELEASE" });
    assert.strictEqual(categories.label(cat.id), "RELEASE");
  });

  it("deleteCategory refuses the built-in category with a reason, before asking", async () => {
    const { ui, controller } = setup();
    await assert.rejects(controller.handleMessage({ type: "deleteCategory", id: GENERAL_CATEGORY_ID }), /cannot be deleted/);
    assert.strictEqual(ui.confirmedCategories.length, 0);
  });

  it("deleteCategory confirms with the item count and removes both", async () => {
    const { items, categories, ui, controller, typeId } = setup();
    const cat = categories.add("C");
    items.create({ typeId, title: "X", categoryId: cat.id });
    await controller.handleMessage({ type: "deleteCategory", id: cat.id });
    assert.deepStrictEqual(ui.confirmedCategories, [{ label: "C", count: 1 }]);
    assert.strictEqual(categories.get(cat.id), undefined);
    assert.strictEqual(items.list(true).length, 0);
  });

  it("deleteCategory keeps the category when the user cancels", async () => {
    const { categories, ui, controller } = setup();
    const cat = categories.add("C");
    ui.confirmDeleteCategoryResult = false;
    await controller.handleMessage({ type: "deleteCategory", id: cat.id });
    assert.ok(categories.get(cat.id));
  });

  it("addType adds a type with an icon", async () => {
    const { types, controller } = setup();
    await controller.handleMessage({ type: "addType", label: "Bug", icon: "bug" });
    assert.ok(types.list().some((t) => t.label === "Bug" && t.icon === "bug"));
  });

  it("renameType renames the type", async () => {
    const { types, controller } = setup();
    const def = types.add("Fix");
    await controller.handleMessage({ type: "renameType", id: def.id, label: "Patch" });
    assert.strictEqual(types.label(def.id), "Patch");
  });

  it("setTypeIcon updates the icon", async () => {
    const { types, controller } = setup();
    const def = types.add("Fix");
    await controller.handleMessage({ type: "setTypeIcon", id: def.id, icon: "wrench" });
    assert.strictEqual(types.get(def.id)!.icon, "wrench");
  });

  it("deleteType blocks deletion and shows info when the type is in use", async () => {
    const { items, types, ui, controller } = setup();
    const def = types.add("Fix");
    items.create({ typeId: def.id, title: "X" });
    await controller.handleMessage({ type: "deleteType", id: def.id });
    assert.ok(types.get(def.id));
    assert.strictEqual(ui.confirmedTypes.length, 0);
    assert.strictEqual(ui.infos.length, 1);
  });

  it("deleteType confirms and removes an unused type", async () => {
    const { types, ui, controller } = setup();
    const def = types.add("Fix");
    await controller.handleMessage({ type: "deleteType", id: def.id });
    assert.deepStrictEqual(ui.confirmedTypes, ["Fix"]);
    assert.strictEqual(types.get(def.id), undefined);
  });

  it("deleteType keeps the type when the user cancels", async () => {
    const { types, ui, controller } = setup();
    const def = types.add("Fix");
    ui.confirmDeleteTypeResult = false;
    await controller.handleMessage({ type: "deleteType", id: def.id });
    assert.ok(types.get(def.id));
  });

  it("recordEmojiUse records the emoji as the most recent", async () => {
    const { emoji, controller } = setup();
    await controller.handleMessage({ type: "recordEmojiUse", emoji: "📌" });
    await controller.handleMessage({ type: "recordEmojiUse", emoji: "✅" });
    assert.deepStrictEqual(emoji.recents(), ["✅", "📌"]);
  });

  it("updateEmojiPalette replaces and dedupes the palette", async () => {
    const { emoji, controller } = setup();
    await controller.handleMessage({ type: "updateEmojiPalette", palette: ["✅", "📌", "✅"] });
    assert.deepStrictEqual(emoji.palette(), ["✅", "📌"]);
  });

  it("restoreEmojiPalette restores DEFAULT_EMOJI_PALETTE when confirmed", async () => {
    const { emoji, ui, controller } = setup();
    await emoji.setPalette(["✅"]);
    await controller.handleMessage({ type: "restoreEmojiPalette" });
    assert.strictEqual(ui.restoreConfirmations, 1);
    assert.deepStrictEqual(emoji.palette(), DEFAULT_EMOJI_PALETTE);
  });

  it("restoreEmojiPalette keeps the palette when cancelled", async () => {
    const { emoji, ui, controller } = setup();
    await emoji.setPalette(["✅"]);
    ui.confirmRestoreEmojiPaletteResult = false;
    await controller.handleMessage({ type: "restoreEmojiPalette" });
    assert.deepStrictEqual(emoji.palette(), ["✅"]);
  });

  it("setDescriptionHeight persists the clamped height", async () => {
    const { uiPrefs, controller } = setup();
    await controller.handleMessage({ type: "setDescriptionHeight", height: 320 });
    assert.strictEqual(uiPrefs.descriptionHeight(), 320);
  });

  it("setDescriptionHeight ignores a non-numeric height", async () => {
    const { uiPrefs, controller } = setup();
    await controller.handleMessage({ type: "setDescriptionHeight", height: undefined });
    assert.strictEqual(uiPrefs.descriptionHeight(), DEFAULT_DESCRIPTION_HEIGHT);
  });
});

describe("SidebarController Work Pause", () => {
  it("saveWorkPauseNote stores the text without pausing by default", async () => {
    const { workPause, controller } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Stopped at line 84" });
    assert.strictEqual(workPause.get().text, "Stopped at line 84");
    assert.strictEqual(workPause.isPaused(), false);
  });

  it("saveWorkPauseNote with pause true locks once the text is saved", async () => {
    const { workPause, controller } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Go home", pause: true });
    assert.strictEqual(workPause.isPaused(), true);
  });

  it("saveWorkPauseNote refuses blank or non-string text, never pauses, and answers not ok", async () => {
    const { workPause, controller, storage, ui } = setup();
    await assert.rejects(controller.handleMessage({ type: "saveWorkPauseNote", text: "   ", pause: true }), /the note text is empty/);
    await assert.rejects(controller.handleMessage({ type: "saveWorkPauseNote", text: undefined, pause: true }), /the note text is empty/);
    assert.strictEqual(workPause.isPaused(), false);
    assert.strictEqual(storage.saved.length, 0);
    assert.deepStrictEqual(ui.workPauseSaveAnswers, [false, false]);
  });

  it("saveWorkPauseNote answers ok once stored", async () => {
    const { controller, ui } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Stopped here" });
    assert.deepStrictEqual(ui.workPauseSaveAnswers, [true]);
  });

  it("saveWorkPauseNote refuses (CONFLICT) when the note changed after editing started, keeping the newer text", async () => {
    const { workPause, controller, ui } = setup();
    workPause.save("First version");
    // The panel started editing "First version"; meanwhile the text changed elsewhere.
    workPause.save("Written elsewhere");
    await assert.rejects(
      controller.handleMessage({ type: "saveWorkPauseNote", text: "Mine", base: "First version" }),
      (err: unknown) => err instanceof DomainError && err.code === "CONFLICT"
    );
    assert.strictEqual(workPause.get().text, "Written elsewhere");
    assert.deepStrictEqual(ui.workPauseSaveAnswers, [false]);
  });

  it("confirmDiscardWorkPauseDraft asks the host and relays the answer, either way", async () => {
    const { controller, ui } = setup();
    await controller.handleMessage({ type: "confirmDiscardWorkPauseDraft" });
    ui.confirmDiscardWorkPauseDraftResult = false;
    await controller.handleMessage({ type: "confirmDiscardWorkPauseDraft" });
    assert.strictEqual(ui.discardConfirmations, 2);
    assert.deepStrictEqual(ui.discardAnswers, [true, false]);
  });

  it("the discard question still works while work is paused", async () => {
    const { controller, ui } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
    await controller.handleMessage({ type: "confirmDiscardWorkPauseDraft" });
    assert.deepStrictEqual(ui.discardAnswers, [true]);
  });

  it("only a literal true pauses", async () => {
    const { workPause, controller } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "x", pause: "yes" as unknown as boolean });
    assert.strictEqual(workPause.isPaused(), false);
  });

  describe("while work is paused", () => {
    async function locked() {
      const ctx = setup();
      await ctx.controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
      ctx.storage.saved.length = 0;
      return ctx;
    }

    it("ignores every note, category, type, emoji and preference mutation", async () => {
      const { controller, storage, items, typeId } = await locked();
      const id = items.create({ typeId, title: "keep" }).id;
      storage.saved.length = 0;
      const messages = [
        { type: "addItem", title: "New", typeId },
        { type: "updateItem", id, title: "Changed" },
        { type: "deleteItem", id },
        { type: "changeStatus", id, status: "completed" },
        { type: "toggleArchive", id, archived: true },
        { type: "addCategory", label: "C" },
        { type: "addType", label: "T" },
        { type: "recordEmojiUse", emoji: "✅" },
        { type: "setDescriptionHeight", height: 300 },
        { type: "setTaskCompleted", id, index: 0, title: "x", completed: true },
      ] as const;
      for (const m of messages) {
        await controller.handleMessage(m);
      }
      assert.strictEqual(storage.saved.length, 0);
      assert.strictEqual(items.get(id)?.title, "keep");
      assert.strictEqual(items.list().length, 1);
    });

    it("still lets the note itself be edited", async () => {
      const { controller, workPause } = await locked();
      await controller.handleMessage({ type: "saveWorkPauseNote", text: "Updated", base: "Locked" });
      assert.strictEqual(workPause.get().text, "Updated");
      assert.strictEqual(workPause.isPaused(), true);
    });

    it("resumes normal handling once work is resumed", async () => {
      const { controller, workPause, items, typeId } = await locked();
      workPause.resume();
      await controller.handleMessage({ type: "addItem", title: "After", typeId });
      assert.strictEqual(items.list().length, 1);
    });

    it("copy and open in editor use the stored text, not text from the webview", async () => {
      const { controller, ui, storage } = await locked();
      await controller.handleMessage({ type: "copyWorkPauseNote", text: "forged" });
      await controller.handleMessage({ type: "openWorkPauseNoteInEditor", text: "forged" });
      assert.deepStrictEqual(ui.copiedWorkPause, ["Locked"]);
      assert.deepStrictEqual(ui.openedWorkPause, ["Locked"]);
      assert.strictEqual(storage.saved.length, 0);
    });

    it("Resume work on the card resumes and keeps the note", async () => {
      const { controller, workPause } = await locked();
      await controller.handleMessage({ type: "resumeWork" });
      assert.strictEqual(workPause.isPaused(), false);
      assert.strictEqual(workPause.get().text, "Locked");
    });

    it("Delete & resume asks first, then deletes the note, which resumes work", async () => {
      const { controller, workPause, ui, storage } = await locked();
      await controller.handleMessage({ type: "deleteWorkPauseNote", base: "Locked" });
      assert.strictEqual(ui.deleteWorkPauseQuestions, 1);
      assert.strictEqual(workPause.isPaused(), false);
      assert.strictEqual(workPause.get().text, "");
      assert.ok(!("workPauseNote" in storage.getData()));
    });

    it("Delete & resume does nothing when the user cancels", async () => {
      const { controller, workPause, ui, storage } = await locked();
      ui.confirmDeleteWorkPauseResult = false;
      await controller.handleMessage({ type: "deleteWorkPauseNote", base: "Locked" });
      assert.strictEqual(workPause.isPaused(), true);
      assert.strictEqual(workPause.get().text, "Locked");
      assert.strictEqual(storage.saved.length, 0);
    });

    it("Delete & resume refuses (CONFLICT) before asking when the note changed since it was shown", async () => {
      const { controller, workPause, ui } = await locked();
      await assert.rejects(
        controller.handleMessage({ type: "deleteWorkPauseNote", base: "An older text" }),
        (err: unknown) => err instanceof DomainError && err.code === "CONFLICT"
      );
      assert.strictEqual(ui.deleteWorkPauseQuestions, 0);
      assert.strictEqual(workPause.get().text, "Locked");
      assert.strictEqual(workPause.isPaused(), true);
    });

    it("Delete & resume refuses before asking while saving is off, and the data is unchanged", async () => {
      const { controller, workPause, ui, storage } = await locked();
      const before = JSON.stringify(storage.getData());
      storage.problem = BLOCKED;
      await assert.rejects(controller.handleMessage({ type: "deleteWorkPauseNote", base: "Locked" }), (err: unknown) => err instanceof StorageError);
      assert.strictEqual(ui.deleteWorkPauseQuestions, 0);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
      assert.strictEqual(workPause.isPaused(), true);
      assert.strictEqual(storage.saved.length, 0);
    });
  });
});

describe("SidebarController tasks", () => {
  it("addItem stores the sanitized task list", async () => {
    const { items, controller, typeId } = setup();
    await controller.handleMessage({ type: "addItem", title: "G", typeId, tasks: [{ title: " A ", completed: true }, { title: "" }, "junk"] });
    assert.deepStrictEqual(items.list()[0].tasks, [{ title: "A", completed: true }]);
  });

  it("addItem writes no key without tasks", async () => {
    const { items, controller, typeId } = setup();
    await controller.handleMessage({ type: "addItem", title: "Plain", typeId, tasks: [{ title: "  " }] });
    assert.ok(!("tasks" in items.list()[0]));
  });

  it("updateItem replaces the list, clears it when empty, and keeps it when absent", async () => {
    const { items, controller, typeId } = setup();
    const id = items.create({ typeId, title: "G", tasks: [{ title: "A", completed: false }] }).id;
    await controller.handleMessage({ type: "updateItem", id, title: "G" });
    assert.deepStrictEqual(items.get(id)?.tasks, [{ title: "A", completed: false }]);
    await controller.handleMessage({ type: "updateItem", id, title: "G", tasks: [{ title: "B", completed: true }, { title: "A" }] });
    assert.deepStrictEqual(items.get(id)?.tasks, [
      { title: "B", completed: true },
      { title: "A", completed: false },
    ]);
    await controller.handleMessage({ type: "updateItem", id, title: "G", tasks: [{ title: " " }] });
    assert.ok(!("tasks" in (items.get(id) ?? {})));
  });

  it("setTaskCompleted stores a valid request", async () => {
    const { items, controller, typeId } = setup();
    const id = items.create({ typeId, title: "G", tasks: [{ title: "A", completed: false }] }).id;
    await controller.handleMessage({ type: "setTaskCompleted", id, index: 0, title: "A", completed: true });
    assert.strictEqual(items.get(id)?.tasks?.[0].completed, true);
    await controller.handleMessage({ type: "setTaskCompleted", id, index: 0, title: "A", completed: false });
    assert.strictEqual(items.get(id)?.tasks?.[0].completed, false);
  });

  it("setTaskCompleted refuses malformed or stale requests with a code, changing nothing", async () => {
    const { storage, items, controller, typeId } = setup();
    const id = items.create({ typeId, title: "G", tasks: [{ title: "A", completed: false }] }).id;
    const saves = storage.saved.length;
    const bad = [
      [{ type: "setTaskCompleted", index: 0, title: "A", completed: true }, "INVALID_INPUT"],
      [{ type: "setTaskCompleted", id: UNKNOWN_ID, index: 0, title: "A", completed: true }, "NOT_FOUND"],
      [{ type: "setTaskCompleted", id, index: 0.5, title: "A", completed: true }, "INVALID_INPUT"],
      [{ type: "setTaskCompleted", id, title: "A", completed: true }, "INVALID_INPUT"],
      [{ type: "setTaskCompleted", id, index: 0, completed: true }, "INVALID_INPUT"],
      [{ type: "setTaskCompleted", id, index: 0, title: "A" }, "INVALID_INPUT"],
      // The list changed since the viewer drew it.
      [{ type: "setTaskCompleted", id, index: 0, title: "Other", completed: true }, "CONFLICT"],
    ] as const;
    for (const [m, code] of bad) {
      await assert.rejects(controller.handleMessage(m), (err: unknown) => err instanceof DomainError && err.code === code);
    }
    assert.strictEqual(storage.saved.length, saves);
    assert.strictEqual(items.get(id)?.tasks?.[0].completed, false);
  });
});

describe("SidebarController note editor save answer", () => {
  it("answers ok with the save id and the stored note's id", async () => {
    const { controller, ui, typeId, items } = setup();
    await controller.handleMessage({ type: "addItem", title: "A", typeId, saveId: 7 });
    const id = items.list()[0].id;
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 7, ok: true, itemId: id }]);
    await controller.handleMessage({ type: "updateItem", id, title: "B", saveId: 8 });
    assert.deepStrictEqual(ui.saveAnswers[1], { saveId: 8, ok: true, itemId: id });
  });

  it("answers an edit that changes nothing with the note's id", async () => {
    const { controller, ui, typeId, items } = setup();
    const note = items.create({ typeId, title: "Same" });
    await controller.handleMessage({ type: "updateItem", id: note.id, title: "Same", saveId: 4 });
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 4, ok: true, itemId: note.id }]);
  });

  it("names the new note, not another one, when several notes exist", async () => {
    const { controller, ui, typeId, items } = setup();
    const old = items.create({ typeId, title: "Old" });
    await controller.handleMessage({ type: "addItem", title: "New", typeId, saveId: 2 });
    const created = items.list().find((n) => n.title === "New");
    assert.ok(created);
    assert.notStrictEqual(created.id, old.id);
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 2, ok: true, itemId: created.id }]);
  });

  it("answers not ok and re-throws when the storage refuses, changing nothing", async () => {
    const { controller, ui, typeId, items, storage } = setup();
    const note = items.create({ typeId, title: "Kept" });
    storage.problem = BLOCKED;
    await assert.rejects(controller.handleMessage({ type: "addItem", title: "New", typeId, saveId: 1 }), StorageError);
    await assert.rejects(controller.handleMessage({ type: "updateItem", id: note.id, title: "Changed", saveId: 2 }), StorageError);
    assert.deepStrictEqual(ui.saveAnswers, [
      { saveId: 1, ok: false },
      { saveId: 2, ok: false },
    ]);
    assert.strictEqual(items.list().length, 1);
    assert.strictEqual(items.get(note.id)?.title, "Kept");
  });

  it("keeps the pending code link when the save is refused, so the retry still links", async () => {
    const { controller, typeId, items, storage } = setup();
    const link = { filePath: "src/a.ts", lineStart: 3, state: "ok" as const };
    controller.setPendingLink(link);
    storage.problem = BLOCKED;
    await assert.rejects(controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true, saveId: 1 }));
    storage.problem = undefined;
    await controller.handleMessage({ type: "addItem", title: "A", typeId, linked: true, saveId: 2 });
    assert.deepStrictEqual(items.list()[0].link, link);
  });

  it("refuses a note with a missing or unknown type and answers not ok", async () => {
    const { controller, ui, items, typeId } = setup();
    await assert.rejects(controller.handleMessage({ type: "addItem", title: "A", saveId: 1 }), /the type ID must be text/);
    await assert.rejects(controller.handleMessage({ type: "addItem", title: "A", typeId: UNKNOWN_ID, saveId: 2 }), /no type has the ID/);
    await assert.rejects(controller.handleMessage({ type: "addItem", title: "A", typeId, categoryId: UNKNOWN_ID, saveId: 3 }), /no category has the ID/);
    assert.strictEqual(items.list().length, 0);
    assert.deepStrictEqual(ui.saveAnswers, [
      { saveId: 1, ok: false },
      { saveId: 2, ok: false },
      { saveId: 3, ok: false },
    ]);
  });

  it("refuses to save a note that was archived while its editor was open, keeping the editor open", async () => {
    const { controller, ui, typeId, items, storage } = setup();
    const note = items.create({ typeId, title: "Kept" });
    // Archived from elsewhere (another window, a hand edit) while the editor is open.
    items.setArchived(note.id, true);
    const before = JSON.stringify(storage.getData());
    const saves = storage.saved.length;
    await assert.rejects(controller.handleMessage({ type: "updateItem", id: note.id, title: "Typed text", saveId: 5 }), ArchivedNoteError);
    // Not ok: the editor stays open with what was typed; only the user's Cancel closes it.
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 5, ok: false }]);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    assert.strictEqual(storage.saved.length, saves);
  });

  it("refuses status and task changes on an archived note, changing nothing", async () => {
    const { controller, items, storage, typeId } = setup();
    const note = items.create({ typeId, title: "Frozen", tasks: [{ title: "One", completed: false }] });
    items.setArchived(note.id, true);
    const before = JSON.stringify(storage.getData());
    await assert.rejects(controller.handleMessage({ type: "changeStatus", id: note.id, status: "completed" }), ArchivedNoteError);
    await assert.rejects(controller.handleMessage({ type: "setTaskCompleted", id: note.id, index: 0, title: "One", completed: true }), ArchivedNoteError);
    assert.strictEqual(JSON.stringify(storage.getData()), before);
    // Unarchiving is the way back, and makes the note editable again.
    await controller.handleMessage({ type: "toggleArchive", id: note.id, archived: false });
    await controller.handleMessage({ type: "changeStatus", id: note.id, status: "completed" });
    assert.strictEqual(items.get(note.id)?.status, "completed");
  });

  describe("a note changed elsewhere while its form was open", () => {
    function opened() {
      const ctx = setup();
      const note = ctx.items.create({ typeId: ctx.typeId, title: "Fix save", description: "Line 40", tasks: [{ title: "Repro", completed: false }] });
      // What the form showed when it opened (the webview sends this as `base`).
      const base = {
        title: "Fix save",
        description: "Line 40",
        typeId: ctx.typeId,
        categoryId: GENERAL_CATEGORY_ID,
        priority: null,
        tasks: [{ title: "Repro", completed: false }],
      };
      return { ...ctx, note, base };
    }

    it("refuses the Save (CONFLICT) naming the changed fields, keeps the other writer's text, and answers not ok", async () => {
      const { controller, ui, items, storage, note, base, typeId } = opened();
      // An automated caller appended to the description and checked a task meanwhile.
      items.update(note.id, { description: "Line 40\n\nCause: the file is locked." });
      items.setTaskCompleted(note.id, 0, "Repro", true);
      const before = JSON.stringify(storage.getData());
      await assert.rejects(
        controller.handleMessage({
          type: "updateItem",
          id: note.id,
          saveId: 9,
          base,
          title: "Fix the save",
          description: "Line 40",
          typeId,
          categoryId: GENERAL_CATEGORY_ID,
          tasks: base.tasks,
        }),
        (err: unknown) =>
          err instanceof DomainError &&
          err.code === "CONFLICT" &&
          /changed elsewhere after you opened it \(description, tasks\)/.test(err.message) &&
          err.message.includes("Nothing was changed.")
      );
      assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 9, ok: false }]);
      assert.strictEqual(JSON.stringify(storage.getData()), before);
    });

    it("a status change made elsewhere is no conflict: the form never edits the status", async () => {
      const { controller, items, note, base, typeId } = opened();
      items.changeStatus(note.id, "in-progress");
      await controller.handleMessage({
        type: "updateItem",
        id: note.id,
        saveId: 1,
        base,
        title: "Fix the save",
        description: "Line 40",
        typeId,
        categoryId: GENERAL_CATEGORY_ID,
        tasks: base.tasks,
      });
      const stored = items.get(note.id)!;
      assert.strictEqual(stored.title, "Fix the save");
      assert.strictEqual(stored.status, "in-progress");
    });

    it("line endings and title spaces in the base are not differences", async () => {
      const { controller, items, note, base, typeId } = opened();
      await controller.handleMessage({
        type: "updateItem",
        id: note.id,
        saveId: 1,
        base: { ...base, title: " Fix save ", description: "Line 40" },
        title: "Renamed",
        typeId,
        categoryId: GENERAL_CATEGORY_ID,
      });
      assert.strictEqual(items.get(note.id)!.title, "Renamed");
    });

    it("refuses a Save for a note deleted elsewhere (NOT_FOUND), never answering it as stored", async () => {
      const { controller, ui, items, note, base } = opened();
      items.delete(note.id);
      await assert.rejects(
        controller.handleMessage({ type: "updateItem", id: note.id, saveId: 3, base, title: "Typed" }),
        (err: unknown) => err instanceof DomainError && err.code === "NOT_FOUND"
      );
      assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 3, ok: false }]);
      assert.strictEqual(items.list(true).length, 0);
    });
  });

  it("refuses to move a note to an unknown type", async () => {
    const { controller, items, typeId } = setup();
    const note = items.create({ typeId, title: "Kept" });
    await assert.rejects(controller.handleMessage({ type: "updateItem", id: note.id, title: "Kept", typeId: UNKNOWN_ID, saveId: 1 }), /no type has the ID/);
    assert.strictEqual(items.get(note.id)?.typeId, typeId);
  });

  it("a save over the task limits (40 tasks, 250 characters) is refused with the whole message the sidebar shows, and nothing changes", async () => {
    const { controller, items, ui, typeId } = setup();
    const note = items.create({ typeId, title: "Checklist" });
    const tasks = Array.from({ length: 41 }, (_, i) => ({ title: `Step ${i + 1}`, completed: false }));
    await assert.rejects(controller.handleMessage({ type: "updateItem", id: note.id, title: "Checklist", tasks, saveId: 1 }), (err: unknown) => {
      assert.ok(err instanceof DomainError && err.code === "INVALID_INPUT");
      assert.strictEqual(err.message, "Not saved: a note can hold at most 40 tasks. Nothing was changed. Split the work into several notes.");
      return true;
    });
    const long = [{ title: "x".repeat(251), completed: false }];
    await assert.rejects(controller.handleMessage({ type: "updateItem", id: note.id, title: "Checklist", tasks: long, saveId: 2 }), (err: unknown) => {
      assert.strictEqual((err as Error).message, "Not saved: a task title is longer than 250 characters. Nothing was changed. Shorten the task title.");
      return true;
    });
    assert.deepStrictEqual(ui.saveAnswers, [
      { saveId: 1, ok: false },
      { saveId: 2, ok: false },
    ]);
    assert.strictEqual(items.get(note.id)?.tasks, undefined);
  });

  it("deleteType keeps the last type and says why", async () => {
    const { types, ui, controller } = setup();
    for (const t of types.list().slice(1)) {
      types.remove(t.id);
    }
    const last = types.list()[0];
    await controller.handleMessage({ type: "deleteType", id: last.id });
    assert.ok(types.get(last.id));
    assert.strictEqual(ui.confirmedTypes.length, 0);
    assert.ok(ui.infos.some((m) => m.includes("last type")));
  });

  it("restoreDefaultTypes adds the missing default types and reports them", async () => {
    const { types, ui, controller } = setup();
    const gone = types.list()[4].label;
    types.remove(types.list()[4].id);
    await controller.handleMessage({ type: "restoreDefaultTypes" });
    assert.strictEqual(types.list().length, 11);
    assert.ok(types.list().some((t) => t.label === gone));
    assert.ok(ui.infos.some((m) => m.includes("Restored 1") && m.includes(gone)));
  });

  it("restoreDefaultTypes says so when nothing is missing, and writes nothing", async () => {
    const { storage, ui, controller } = setup();
    const saves = storage.saved.length;
    await controller.handleMessage({ type: "restoreDefaultTypes" });
    assert.strictEqual(storage.saved.length, saves);
    assert.ok(ui.infos.some((m) => m.includes("All default types already exist")));
  });

  it("restoreDefaultTypes is refused while work is paused", async () => {
    const { types, workPause, controller } = setup();
    types.remove(types.list()[4].id);
    workPause.save("Away", true);
    await controller.handleMessage({ type: "restoreDefaultTypes" });
    assert.strictEqual(types.list().length, 10);
  });

  it("answers not ok while work is paused, so the editor keeps its text", async () => {
    const { controller, ui, typeId, items } = setup();
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
    await controller.handleMessage({ type: "addItem", title: "A", typeId, saveId: 3 });
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 3, ok: false }]);
    assert.strictEqual(items.list().length, 0);
  });

  it("refuseNoteSave answers only note editor saves", () => {
    const { controller, ui } = setup();
    controller.refuseNoteSave({ type: "changeStatus", id: "x" });
    assert.strictEqual(ui.saveAnswers.length, 0);
    controller.refuseNoteSave({ type: "updateItem", id: "x", saveId: 4 });
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 4, ok: false }]);
  });

  describe("closing the note form with changes", () => {
    for (const choice of ["save", "discard", "cancel"] as const) {
      it(`confirmCloseNoteForm relays the "${choice}" answer and changes nothing`, async () => {
        const { controller, ui, storage, items } = setup();
        ui.closeFormChoice = choice;
        await controller.handleMessage({ type: "confirmCloseNoteForm" });
        assert.strictEqual(ui.closeFormQuestions, 1);
        assert.deepStrictEqual(ui.closeFormAnswers, [choice]);
        assert.strictEqual(storage.saved.length, 0);
        assert.strictEqual(items.list().length, 0);
      });
    }

    it("the question is refused while work is paused, so the form never asks", async () => {
      const { controller, ui, workPause } = setup();
      workPause.save("Back soon.", true);
      await controller.handleMessage({ type: "confirmCloseNoteForm" });
      assert.strictEqual(ui.closeFormQuestions, 0);
    });
  });

  describe("description editor tab", () => {
    it("openDescriptionEditor passes the title and text to the host and stores nothing", async () => {
      const { controller, ui, storage, items } = setup();
      await controller.handleMessage({ type: "openDescriptionEditor", title: "Idea", description: "Long text" });
      assert.deepStrictEqual(ui.descriptionOpens, [{ title: "Idea", text: "Long text", preview: false }]);
      assert.strictEqual(storage.saved.length, 0);
      assert.strictEqual(items.list().length, 0);
    });

    it("openDescriptionEditor treats a missing title or text as empty", async () => {
      const { controller, ui } = setup();
      await controller.handleMessage({ type: "openDescriptionEditor", title: 5 as unknown as string, description: undefined });
      assert.deepStrictEqual(ui.descriptionOpens, [{ title: "", text: "", preview: false }]);
    });

    it("openDescriptionEditor asks for the Markdown preview only when preview is exactly true", async () => {
      const { controller, ui, storage } = setup();
      await controller.handleMessage({ type: "openDescriptionEditor", title: "Idea", description: "x", preview: true });
      await controller.handleMessage({ type: "openDescriptionEditor", title: "Idea", description: "x", preview: "yes" as unknown as boolean });
      assert.deepStrictEqual(
        ui.descriptionOpens.map((o) => o.preview),
        [true, false]
      );
      assert.strictEqual(storage.saved.length, 0);
    });

    it("closeDescriptionEditor asks the host to close the tab", async () => {
      const { controller, ui } = setup();
      await controller.handleMessage({ type: "closeDescriptionEditor" });
      assert.strictEqual(ui.descriptionCloses, 1);
    });

    it("is refused while work is paused, and the data stays unchanged", async () => {
      const { controller, ui, storage } = setup();
      await controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
      const saves = storage.saved.length;
      await controller.handleMessage({ type: "openDescriptionEditor", title: "Idea", description: "x" });
      assert.strictEqual(ui.descriptionOpens.length, 0);
      assert.strictEqual(storage.saved.length, saves);
    });

    it("a Markdown preview request is refused while work is paused", async () => {
      const { controller, ui } = setup();
      await controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
      await controller.handleMessage({ type: "openDescriptionEditor", title: "Idea", description: "x", preview: true });
      assert.strictEqual(ui.descriptionOpens.length, 0);
    });

    it("a refused note save leaves the data untouched while the description came from the tab", async () => {
      const { controller, items, storage, typeId } = setup();
      storage.problem = BLOCKED;
      await assert.rejects(controller.handleMessage({ type: "addItem", title: "A", description: "from the tab", typeId, saveId: 1 }), StorageError);
      assert.strictEqual(items.list().length, 0);
      assert.strictEqual(storage.saved.length, 0);
    });
  });

  describe("note preview", () => {
    it("openNotePreview opens the stored note by id, with its stored title, and writes nothing", async () => {
      const { controller, ui, storage, items, typeId } = setup();
      const note = items.create({ title: "Plan", description: "# Big plan", typeId });
      const saves = storage.saved.length;
      await controller.handleMessage({ type: "openNotePreview", id: note.id, title: "Forged title" });
      assert.deepStrictEqual(ui.notePreviews, [{ id: note.id, title: "Plan" }]);
      assert.strictEqual(storage.saved.length, saves);
    });

    it("openNotePreview does nothing for a note without a description, an unknown id, or no id", async () => {
      const { controller, ui, items, typeId } = setup();
      const empty = items.create({ title: "Empty", typeId });
      await controller.handleMessage({ type: "openNotePreview", id: empty.id });
      await controller.handleMessage({ type: "openNotePreview", id: UNKNOWN_ID });
      await controller.handleMessage({ type: "openNotePreview" });
      assert.deepStrictEqual(ui.notePreviews, []);
    });

    it("openNotePreview is refused while work is paused", async () => {
      const { controller, ui, items, typeId } = setup();
      const note = items.create({ title: "Plan", description: "text", typeId });
      await controller.handleMessage({ type: "saveWorkPauseNote", text: "Locked", pause: true });
      await controller.handleMessage({ type: "openNotePreview", id: note.id });
      assert.deepStrictEqual(ui.notePreviews, []);
    });
  });
});

describe("SidebarController: the note locks of an agent's upload (file `13` K1, K2, K9, K12)", () => {
  const busy = (err: unknown) => err instanceof DomainError && err.code === "NOTE_BUSY";

  /** A note with an open two-part upload of its description, opened by Cursor. */
  function locked(title = "Plan") {
    const env = setup();
    const note = env.items.create({ typeId: env.typeId, title, description: "Old", tasks: [{ title: "T", completed: false }] });
    const opened = env.notes.writeDescriptionPart("replace", { id: note.id, part: 1, parts: 2, text: "New ", expectedRev: 1 }, { agent: "Cursor" });
    assert.strictEqual(opened.saved, false);
    const uploadId = opened.saved ? "" : opened.uploadId;
    return { ...env, note, uploadId };
  }

  it("the user's Save of a locked note is refused with NOTE_BUSY and the form keeps its text; after the agent's save the next Save gets CONFLICT", async () => {
    const { controller, ui, items, notes, note, uploadId } = locked();
    const base = { title: "Plan", description: "Old", typeId: note.typeId, categoryId: note.categoryId, tasks: [{ title: "T", completed: false }] };
    const save = { type: "updateItem" as const, id: note.id, saveId: 7, title: "Mine", description: "Typed", typeId: note.typeId, categoryId: note.categoryId, base };
    await assert.rejects(
      controller.handleMessage(save),
      (err: Error) =>
        busy(err) &&
        err.message ===
          'Not saved: an AI agent is writing the description of "Plan". Nothing was changed. Wait for it to finish, or cancel it from the bar at the bottom of the sidebar.'
    );
    assert.deepStrictEqual(ui.saveAnswers, [{ saveId: 7, ok: false }], "the form stays open with its text");
    notes.writeDescriptionPart("replace", { id: note.id, uploadId, part: 2, text: "text" }, { agent: "Cursor" });
    assert.strictEqual(items.get(note.id)!.description, "New text");
    await assert.rejects(controller.handleMessage({ ...save, saveId: 8 }), (err: Error) => err instanceof DomainError && err.code === "CONFLICT");
    assert.deepStrictEqual(ui.saveAnswers[1], { saveId: 8, ok: false });
    assert.strictEqual(items.get(note.id)!.title, "Plan");
  });

  it("status, archive, tick and delete of a locked note are refused; delete before its question", async () => {
    const { controller, ui, items, note } = locked();
    await assert.rejects(controller.handleMessage({ type: "changeStatus", id: note.id, status: "completed" }), busy);
    await assert.rejects(controller.handleMessage({ type: "toggleArchive", id: note.id, archived: true }), busy);
    await assert.rejects(controller.handleMessage({ type: "setTaskCompleted", id: note.id, index: 0, title: "T", completed: true }), busy);
    await assert.rejects(controller.handleMessage({ type: "deleteItem", id: note.id }), busy);
    assert.deepStrictEqual(ui.confirmedNotes, [], "the user is not asked for nothing");
    const stored = items.get(note.id)!;
    assert.strictEqual(stored.status, "pending");
    assert.strictEqual(stored.archived, false);
    assert.strictEqual(stored.tasks![0].completed, false);
  });

  it("an upload opened while the delete question is open is refused after it (the gate runs again)", async () => {
    const env = setup();
    const note = env.items.create({ typeId: env.typeId, title: "Plan" });
    env.ui.confirmDeleteNote = async () => {
      env.notes.writeDescriptionPart("new", { id: note.id, part: 1, parts: 2, text: "a" }, { agent: "Cursor" });
      return true;
    };
    await assert.rejects(env.controller.handleMessage({ type: "deleteItem", id: note.id }), busy);
    assert.ok(env.items.get(note.id));
  });

  it("deleting the category of a locked note is refused before the question and after it; another category is free", async () => {
    const env = setup();
    const category = env.categories.add("Plans");
    const other = env.categories.add("Other");
    const note = env.items.create({ typeId: env.typeId, title: "Plan", categoryId: category.id });
    env.notes.writeDescriptionPart("new", { id: note.id, part: 1, parts: 2, text: "a" }, { agent: "Cursor" });
    await assert.rejects(env.controller.handleMessage({ type: "deleteCategory", id: category.id }), busy);
    assert.deepStrictEqual(env.ui.confirmedCategories, []);
    await env.controller.handleMessage({ type: "deleteCategory", id: other.id });
    assert.ok(!env.categories.get(other.id));

    const late = setup();
    const lateCategory = late.categories.add("Plans");
    const lateNote = late.items.create({ typeId: late.typeId, title: "Plan", categoryId: lateCategory.id });
    late.ui.confirmDeleteCategory = async () => {
      late.notes.writeDescriptionPart("new", { id: lateNote.id, part: 1, parts: 2, text: "a" }, { agent: "Cursor" });
      return true;
    };
    await assert.rejects(late.controller.handleMessage({ type: "deleteCategory", id: lateCategory.id }), busy);
    assert.ok(late.items.get(lateNote.id));
  });

  it("Pause work is refused while an upload is open: neither the text nor the pause is saved (K2)", async () => {
    const { controller, ui, workPause, storage } = locked();
    const saves = storage.saved.length;
    await assert.rejects(controller.handleMessage({ type: "saveWorkPauseNote", text: "Away", pause: true }), busy);
    assert.deepStrictEqual(ui.workPauseSaveAnswers, [false]);
    assert.deepStrictEqual(workPause.get(), { text: "", updatedAt: "", paused: false });
    assert.strictEqual(storage.saved.length, saves);
    // Saving the text without pausing changes no note, so it is not locked.
    await controller.handleMessage({ type: "saveWorkPauseNote", text: "Away" });
    assert.strictEqual(workPause.get().text, "Away");
    assert.strictEqual(workPause.get().paused, false);
  });

  it("the bar's cancel ends only the upload it names and frees the note at once (K3)", async () => {
    const { controller, notes, note, uploadId } = locked();
    await controller.handleMessage({ type: "cancelAgentJob", noteId: note.id, uploadId: "not-this-one" });
    assert.strictEqual(notes.agentJobs().length, 1);
    await controller.handleMessage({ type: "cancelAgentJob", noteId: note.id, uploadId });
    assert.deepStrictEqual(notes.agentJobs(), []);
    await controller.handleMessage({ type: "changeStatus", id: note.id, status: "completed" });
  });

  it("noteEditorState sets the state the gate reads; anything but a note id with dirty true is clean (K12)", async () => {
    const { controller, notes, note } = locked();
    await controller.handleMessage({ type: "noteEditorState", noteId: note.id, dirty: true });
    assert.strictEqual(notes.editedNote, note.id);
    for (const [noteId, dirty] of [
      [note.id, false],
      [null, false],
      [note.id, "yes"],
      [42, true],
    ] as const) {
      await controller.handleMessage({ type: "noteEditorState", noteId: note.id, dirty: true });
      await controller.handleMessage({ type: "noteEditorState", noteId, dirty });
      assert.strictEqual(notes.editedNote, undefined, JSON.stringify([noteId, dirty]));
    }
  });

  it("the user's own writes never meet NOTE_BEING_EDITED: the form with unsaved changes is the user's", async () => {
    const env = setup();
    const note = env.items.create({ typeId: env.typeId, title: "Mine" });
    await env.controller.handleMessage({ type: "noteEditorState", noteId: note.id, dirty: true });
    await env.controller.handleMessage({ type: "changeStatus", id: note.id, status: "in-progress" });
    assert.strictEqual(env.items.get(note.id)!.status, "in-progress");
  });
});
