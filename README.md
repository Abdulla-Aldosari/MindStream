<a href="https://github.com/Abdulla-Aldosari/MindStream"><img src="icons/mindstream.png" width="128" alt="MindStream logo"></a>

# MindStream for Visual Studio Code

Capture notes and ideas as they happen, optionally link them to the exact lines of code they are about, organize them into your own types and categories, and track them from idea to completion, without ever leaving the editor.

Let your AI agent read your notes through MindStream's built-in MCP server. When you ask, your agent can add, update, and archive notes, and turn a plan into a new category of cards, one for each stage.

<!-- asset: hero-screenshot.gif -->

![Capturing a coding idea as a note in MindStream](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/hero-screenshot.gif)

_A thought strikes mid-code. One shortcut later, it's a saved note, without ever leaving the editor._

## Contents

- [Why MindStream?](#why-mindstream)
- [Getting Started](#getting-started)
- [Key Features](#key-features)
- [Use MindStream with AI Agents (MCP)](#use-mindstream-with-ai-agents-mcp)
- [Keyboard and Mouse Shortcuts](#keyboard-and-mouse-shortcuts)
- [Commands](#commands)
- [Settings](#settings)
- [Data and Storage](#data-and-storage)
- [Privacy & Security](#privacy--security)
- [Requirements](#requirements)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Why MindStream?

- **Never lose a thought.** Ideas, bugs, and to-dos show up while you are busy
  with something else. One shortcut captures them in the sidebar, and you keep
  coding.

- **Notes that know where they belong.** A note can point at the exact lines it
  is about, and the link follows the code when lines move or the file is
  renamed.

- **Your notes, your files.** Everything lives in one JSON file inside your
  project. Commit it to share it with your team, or ignore it to keep it
  private ([which to choose](docs/faqs.md#should-i-commit-the-data-file-to-git)).
  No account, no cloud, no telemetry.

- **Your agent can work with your notes.** Through MCP it can read them and,
  when you ask, add or update them. You decide what it records and how.

- **Your notes become a treasure when it matters most.** A map before the
  big step. Your notes hold the plans, the doubts, and the half-finished
  fixes of your project. Before a launch or a hard decision, ask your agent
  to read them against the code, and see what you are about to step on.

- **Big plans, broken into cards you can see.** Give a large piece of work
  its own category, split the plan into cards, and let one note lead the way.
  Checklists and statuses keep your progress, so you can stop anywhere and
  pick up exactly where you left off.

- **Built not to lose data.** A refused or failed save changes nothing, a note
  edited elsewhere is never silently overwritten, and a damaged data file is
  never replaced.

## Getting Started

1. Install **MindStream - Notes** from the Extensions view and open a project
   folder.
2. Click the **MindStream** icon in the Activity Bar to open the **Notes**
   panel.
3. Press `Ctrl+Alt+M` (`Cmd+Alt+M` on macOS), type a title, and click **Save**.
4. To attach a note to code, right-click a line (or a selection) in the editor
   and choose **Add note to this line** (**Add note to selected lines** when
   several lines are selected).

> [!NOTE]
> MindStream stores notes per project, so it needs an open folder. Without one,
> it offers to open a folder for you.

## Key Features

| Feature                                                       | In short                                                |
| ------------------------------------------------------------- | ------------------------------------------------------- |
| [Quick Capture](#quick-capture)                               | A new note from anywhere with one shortcut              |
| [Notes Linked to Code](#notes-linked-to-code)                 | Links that follow the code as it moves                  |
| [Statuses and Archive](#statuses-and-archive)                 | Pending, In Progress, Completed, Canceled, an archive   |
| [Types, Categories, and Views](#types-categories-and-views)   | Your own labels, icons, filters, grouping, and sort     |
| [Task Checklists](#task-checklists)                           | A checklist with a progress bar inside any note         |
| [Work Pause Note](#work-pause-note)                           | A hand-off note to yourself before a long break         |
| [Work with Your AI Agent (MCP)](#work-with-your-ai-agent-mcp) | Your agent reads and edits notes when you ask           |
| [Two Stories](#what-you-can-do-with-it-two-stories)           | A feature plan and a launch, as cards your agent writes |
| [Priority Levels](#priority-levels)                           | Critical, High, Medium, Low, in the style you choose    |
| [Description in an Editor Tab](#description-in-an-editor-tab) | Write long descriptions in a full editor                |
| [Markdown Preview](#markdown-preview)                         | Read a description as a formatted page                  |
| [Weekly Report](#weekly-report)                               | What you created, finished, and archived this week      |
| [Note Viewer and Copy](#note-viewer-and-copy)                 | Read a note in full and copy it as Markdown             |
| [Emoji Picker](#emoji-picker)                                 | Emoji in titles, descriptions, and tasks                |
| [Export and Import](#export-and-import)                       | Markdown and JSON export, JSON import (merge/replace)   |
| [Right-to-Left Notes](#right-to-left-notes)                   | Arabic and other RTL notes read naturally               |
| [Safe by Design](#safe-by-design)                             | No partial writes, no silent overwrites                 |

## Quick Capture

<!-- asset: quick-capture.gif -->

![Opening the note form with Ctrl+Alt+M and saving a new note](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/quick-capture.gif)

A note takes seconds to write, so you write it when the thought arrives.

- Press `Ctrl+Alt+M` (`Cmd+Alt+M` on macOS), click **+** in the panel title,
  or run **MindStream: Quick Note**. The panel opens with an empty form.
- A note has a **title**, an optional **description**, a **type**, a
  **category**, a **priority**, and an optional **task list**.
- The type is picked for you from the category's default type, so most notes
  need only a title.
- If a form with unsaved changes is already open, MindStream asks whether to
  save or discard them first, so nothing you typed is lost.

> [!TIP]
> Closing a changed form asks before discarding it. To close it at once
> instead, see
> [Note form close behavior](docs/settings.md#note-form-close-behavior).

## Notes Linked to Code

<!-- asset: code-links.gif -->

![Adding a note to a line, then editing the file while the link follows the code](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/code-links.gif)

Point a note at the code it is about, and come back to that exact spot later.

- Right-click a line, or select several lines, and choose **Add note to this
  line**. The note shows a badge: `src/app.ts:42` for one line, or
  `src/app.ts:42-50` for a range of lines. Click it to open the file at that
  line.
- **The link follows the code.** Add or remove lines above it and it moves;
  add or remove lines inside a range and its end follows (`42-50` becomes
  `42-52`) while its start stays;
  rename or move the file (or its folder) and the path is updated; change the
  code outside VS Code (a `git pull`, a branch switch) and MindStream finds the
  code again at its new line.
- **It tells you when it cannot.** If the code was edited or removed, the badge
  warns that it **changed** and keeps the last position; if the file was
  deleted, the badge is struck through as **missing**. The note itself is never
  deleted, and the link recovers when the file or the code comes back.
- A long path is shortened from the middle, so the file name always stays
  visible.

> [!NOTE]
> A link is created only from the editor and cannot be edited afterward. To
> point at different code, add a new note there. See the
> [code links FAQ](docs/faqs.md#code-links).

## Statuses and Archive

<!-- asset: statuses-archive.gif -->

![Clicking a status badge to move a note through its statuses, then archiving it](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/statuses-archive.gif)

Every note has a status, changed with one click on its badge.

| Status      | Meaning                         | How to get there                                           |
| ----------- | ------------------------------- | ---------------------------------------------------------- |
| Pending     | Not started (the default)       | Click a Completed note, or `Ctrl+Click` an In Progress one |
| In Progress | Being worked on                 | Click a Pending note                                       |
| Completed   | Finished; the time is recorded  | Click an In Progress note, or `Ctrl+Click` a Pending one   |
| Canceled    | Dropped, but kept for reference | `Ctrl+Shift+Click` (again to return it to Pending)         |

- A plain click moves forward: Pending → In Progress → Completed → Pending. On macOS, use
  `Cmd` instead of `Ctrl`.
- **Canceled** is never set by accident: only `Ctrl+Shift+Click` moves a note
  into or out of it. See
  [How do I mark a note as canceled?](docs/faqs.md#how-do-i-mark-a-note-as-canceled)
- The MindStream icon in the Activity Bar shows how many notes are **In
  Progress**.
- **Archive** a note to put it away without changing its status. The
  **Archive** button in the toolbar shows or hides archived notes.

> [!IMPORTANT]
> An archived note is read-only: you can view, unarchive, or delete it, but not
> edit it or tick its tasks. Unarchive it first to change it.

## Types, Categories, and Views

<!-- asset: organize.gif -->

![Adding a category, creating a type with its own icon, then filtering and grouping the list](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/organize.gif)

_Add a category, create a type with its own icon, then filter and group the
list, all from the sidebar._

- **Types** say what a note is. A new project starts with eleven: General,
  Task, Issue, Idea, Feature, Plan, Refactor, Question, Docs, Test, and
  Resource. Add your own, rename them, and give each an icon from VS Code's
  icon set. **Restore Default Types** adds back any default you removed,
  without touching yours.
- **Categories** say where a note belongs (a module, a release, a client).
  Each category can have a **default type** that its new notes start with. The
  built-in **General** category can be renamed but not deleted.
- **Filters** in the toolbar narrow the list to one category and one type.
- The **View** menu groups notes (by status, by priority, or not at all), sorts
  them (by date modified, fixed order, status, or priority), and hides the
  priority levels you do not want to see. Groups can be collapsed and show how
  many notes they hold.
- Renaming a type or a category never breaks a note: notes refer to them by a
  stable id, not by name.

> [!WARNING]
> Deleting a category permanently deletes every note in it (you are asked to
> confirm first). A type can be deleted only when no note uses it and it is not
> the last type. See
> [what happens when you delete a type or a category](docs/faqs.md#what-happens-when-i-delete-a-type-or-a-category).

## Task Checklists

<!-- asset: task-checklists.gif -->

![Adding tasks to a note, reordering them by drag, and ticking them in the viewer](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/task-checklists.gif)

Any note can hold an ordered checklist, so a plan and its steps stay together.

- Add tasks under **Tasks (optional)** in the note form. A progress bar
  (`completed/total`) appears on the card and in the viewer, and turns green when
  every task is completed.
- Tick tasks in the viewer, in any order. Ticking a task never changes the
  note's status.
- Keyboard: `Enter` adds a task below, `Backspace` in an empty task removes
  it, `Alt+↑` / `Alt+↓` moves it, and `Ctrl+↑` / `Ctrl+↓` jumps between tasks.
  You can also drag a task by its number.
- With more than five tasks, **Focus mode** folds the description away so the
  whole list fits on screen.
- A note holds up to 40 tasks of 250 characters each.

## Work Pause Note

<!-- asset: work-pause.gif -->

![Writing a Work Pause note, the locked panel, and resuming work](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/work-pause.gif)

Before you step away from a project for a long time, write down where you
stopped and what comes next. When you come back, it is the first thing you see.

- Choose **Pause work and show note** in the **More** (`...`) menu, write the
  note, and save it. The panel is locked and shows only that note until you
  click **Resume work** on it.
- While work is paused, every change is refused, an AI agent's included, so
  the project stays exactly as you left it. An agent can never pause or resume
  work: see [Can an AI agent pause or resume work?](docs/faqs.md#can-an-ai-agent-pause-or-resume-work)
- The note understands light formatting: `# ` headings, `[ ]` / `[x]`
  checkboxes, `---` dividers, and `` `code` ``. **Preview formatting** shows
  the result before you save, and **Formatting example** shows every pattern.
- **Copy note**, or **Open in editor** to keep a read-only copy in a tab while
  you work. **Delete & resume** removes the note and unlocks the panel.
- Pausing again shows your earlier note first, with the choice to keep it or to
  start a new one.
- The text direction comes from the first line, so a note written in Arabic
  reads right-to-left on its own.

> [!NOTE]
> Only you can resume work: click **Resume work** or **Delete & resume** on the
> note, or `✓ Work paused - click to resume` in the **More** menu. See the
> [Work Pause FAQ](docs/faqs.md#work-pause).

## Work with Your AI Agent (MCP)

<!-- asset: mcp-agent.gif -->

![You ask your AI agent to record a note, it suggests one, and the note appears in the sidebar linked to the line](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-agent.gif)

These are your notes. Your coding agent can read and edit them too, but only
when you ask. It never reads, writes, or moves a note on its own.

- Ask it to continue from your notes, and it reads what is pending, in
  progress, or important, and the code each note points to.
- Ask it to record something, and it adds a note linked to the exact lines. When
  it finds a problem, a decision, or work for later in the middle of a task, it
  suggests a note and waits for your answer.
- Ask it to work on a note, and it moves the note to **In Progress**. It asks
  you before marking anything **Completed**.
- It cannot delete anything, and it never writes your Work Pause note.

You lead: tell it when to record a note, where, and how. MindStream makes no
model call of its own: the intelligence is whatever model your agent already
runs. Setup takes one command; see
[Use MindStream with AI Agents (MCP)](#use-mindstream-with-ai-agents-mcp).

> [!NOTE]
> An agent can reach your notes only while
> [`mindstream.mcp.enabled`](docs/settings.md#mcp-server) is on. It is on by
> default; if you turned it off, no agent can connect until you turn it back on.

## What You Can Do with It: Two Stories

A note is not only a line you jot down. It can hold a long, formatted text, a
checklist, and a link to code, and your agent can write whole sets of them in
one go. The two stories below follow one made-up project, Tablo, a table
booking app.

> [!TIP]
> **Notes read like pages.** The Markdown you see in these clips is VS Code's
> own preview, dressed by
> [**Markdown Preview GH**](https://marketplace.visualstudio.com/items?itemName=Abdulla-Aldosari.markdown-preview-gh),
> an extension by the author of MindStream. It gives the preview GitHub's own
> typography, tables, code blocks, and alert boxes, in light and dark, so a
> long plan reads the way it will on GitHub. MindStream works the same without
> it; this just makes the page prettier.
>
> Get it from the
> [Marketplace](https://marketplace.visualstudio.com/items?itemName=Abdulla-Aldosari.markdown-preview-gh)
> or from [Open VSX](https://open-vsx.org/extension/Abdulla-Aldosari/markdown-preview-gh).

### 1. Plan a feature as a category of cards

<!-- asset: tablo-plan.gif -->

![An agent turns an approved feature plan into a category of five cards, then two cards are read in the Markdown preview](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/tablo-plan.gif)

You and your agent have talked the feature through and made every decision.
Now you ask it to record the plan.

1. You approve the plan and ask for **a category of its own**, split into
   phases.
2. The agent creates the category, and the sidebar switches to it, so only the
   plan's cards are on screen.
3. Five cards arrive one by one. The **first card leads the whole plan**: the
   order, what to verify at every gate, the rules, and a short task list. It
   holds no phase details. Each of the other four is **one phase**, with its
   own decisions, steps, and checks.
4. A card can hold a long, formatted description: headings, tables, lists, and
   code. `Ctrl+Click` the card's eye icon to read it as a page in VS Code's
   Markdown preview.

Nothing is carried out here: the plan only waits, in cards, for the day you say
"start".

### 2. Prepare a launch from the finished work

<!-- asset: tablo-release.gif -->

![An agent reads a finished plan and prepares a launch as a new category of five cards](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/tablo-release.gif)

Later, the feature is done and its cards are completed. You ask for the launch.

1. You ask for **a new category** for the launch and for the launch to be
   planned in it.
2. The agent first **reads the completed plan**, so the launch is built on what
   actually shipped.
3. It creates the category, the sidebar shows it, and five cards arrive: a lead
   card with the order, the go / no-go rules, and the rollback, then one card
   for each stage (freeze and checks, docs, build and publish, announce and
   watch).

Each project phase gets its own category, so the cards you are working on are
never mixed with the rest. Your agent can change what the sidebar shows, but it
never opens it for you and never interrupts a form you have open.

> [!NOTE]
> Both stories need your agent connected to MindStream, which works only while
> [`mindstream.mcp.enabled`](docs/settings.md#mcp-server) is on (the default).
> To connect an agent, see
> [Use MindStream with AI Agents (MCP)](#use-mindstream-with-ai-agents-mcp).

## Priority Levels

### Choose how it looks

<!-- asset: priority-styles.png -->

![The four priority display styles: dot, edge stripe, chip, and type-badge stripe](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/priority-styles.png)

Give each note a priority: **Critical**, **High**, **Medium**, or **Low** (new
notes start at Low). Sort or group by priority from the **View** menu, or hide
the levels you do not want to see.

### Priority style setting

How a priority is shown on a card is the
[`mindstream.priority.style`](docs/settings.md#priority-style) setting. Open
**Settings**, search for `mindstream.priority.style`, and pick one of the four
styles (the default is `chip`):

| Value        | How a card shows its priority                   |
| ------------ | ----------------------------------------------- |
| `dot`        | A colored dot before the title.                 |
| `stripe`     | A colored stripe on the edge of the card.       |
| `chip`       | A dot and the priority name next to the status. |
| `typeStripe` | A colored stripe on the edge of the type badge. |

The cards redraw as soon as you change it, with no reload.

> [!TIP]
> Not using priorities? Set `mindstream.priority.style` to `off`. Saved
> priorities are kept and come back when you choose a style again. See
> [Priority style](docs/settings.md#priority-style).

## Description in an Editor Tab

<!-- asset: description-tab.gif -->

![Opening a long description in an editor tab, editing it there, and the note form following every change](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/description-tab.gif)

Long descriptions are hard to write in a narrow sidebar. Click the **Edit in an
editor tab** icon next to **Description** to edit it in a normal VS Code tab,
with Markdown highlighting and word wrap; the form follows every change. The
note is stored only when you click **Save** in the form. What closing the tab
does with your edits is set by
[Description tab close behavior](docs/settings.md#description-tab-close-behavior).

## Markdown Preview

<!-- asset: markdown-preview.gif -->

### Three ways to open a note description in the Markdown preview

![Opening a description in the Markdown preview from a card, from the note viewer, and from the note form](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/markdown-preview.gif)

A description is written in Markdown, so it can hold headings, tables, lists,
and code. Read it the way it was meant to look: as a formatted page in VS
Code's own Markdown preview, in a large editor tab. There are three ways in:

- **From a card:** `Ctrl+Click` its eye icon. The icon shows on cards whose
  description is longer than the card can display.
- **From the note viewer:** open the options menu (`...`) and choose **Open in
  Markdown preview**.
- **From the note form:** `Ctrl+Click` the **Edit in an editor tab** icon next
  to **Description**. The preview opens beside the editor tab when that one is
  open, and follows your typing. VS Code's **Open as Preview** and **Reopen as
  source file** buttons switch the same tab between the two views, and the
  description stays tied to the form until you close its last tab.

A note opened from a card or from the viewer shows the stored description. The
page is read-only and stays up to date: when the note changes, the page changes
with it. While a note is open in the preview, its eye icon stays highlighted, so
you can see which cards you have already opened; it clears when you close the
tab. A note without a description has nothing to show: the viewer's menu item
is disabled, and the form's icon does nothing and says why in its tooltip.

Each line of a note stays on its own line in the preview, as in the note form, while
other Markdown files keep VS Code's rule
([Preview line breaks](docs/settings.md#preview-line-breaks)).

When a note has text that a preview hides or changes, such as `<type>`, opening
it in the preview shows a warning with the line numbers; MindStream never changes
the note
([Markdown check](docs/settings.md#markdown-check)).

If the
description stays read-only after you switch its tab to the preview, see
[why the form stays locked while a preview is open](docs/faqs.md#why-is-the-description-still-read-only-after-i-switched-its-tab-to-the-preview).

> [!TIP]
> The pages in the clip above are drawn by
> [**Markdown Preview GH**](https://marketplace.visualstudio.com/items?itemName=Abdulla-Aldosari.markdown-preview-gh),
> which gives VS Code's preview GitHub's look: alerts, task lists, tables, code,
> and diagrams. Install it from the
> [Marketplace](https://marketplace.visualstudio.com/items?itemName=Abdulla-Aldosari.markdown-preview-gh)
> or [Open VSX](https://open-vsx.org/extension/Abdulla-Aldosari/markdown-preview-gh).

## Weekly Report

<!-- asset: weekly-report.png -->

![The Weekly Report window with its counts and lists of notes](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/weekly-report.png)

Click the graph icon in the panel title to see your week at a glance: how many
notes you created, completed, and archived since Monday, and what is in
progress now, with the completed and in-progress notes listed. **Export Weekly
Report** in the **More** menu saves it as a Markdown file, ready for a stand-up
or a status update.

### Everyday Essentials

## Note Viewer and Copy

Double-click a card (or click its eye icon) to read the whole note: the
description, the checklist, the code link, and the dates. The viewer's options
menu copies the note's ID, or its content as Markdown (title, description, and
tasks). To add the category, type, status, and dates to the copy, turn on
[Copy note info](docs/settings.md#copy-note-info).

**Open in Markdown preview** in the same menu (or `Ctrl+Click` on a card's eye
icon) shows the description as a formatted page in an editor tab. The page is
read-only and stays up to date: when the note changes, the page changes with it.
While a note is open in the preview, its eye icon stays highlighted, so you can
see which cards you have already opened; it clears when you close the tab.

## Emoji Picker

<!-- asset: emoji-picker.gif -->

![Opening the emoji picker with Ctrl+Shift+/ in a title, a description, and tasks, and repeating the last emoji with Ctrl+/](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/emoji-picker.gif)

_Pick an emoji from the picker, then repeat the last one with `Ctrl+/`, in a
title, a description, and a task._

In a title, a description, or a task, press `Ctrl+Shift+/` (`Cmd+Shift+/` on
macOS) to open the emoji picker, or `Ctrl+/` (`Cmd+/`) to insert the emoji you
used last. The emoji list is yours to edit, and **Restore original emoji list**
brings back the default. The list and your recent emoji are shared by all your
projects. How to edit the list, what stays fixed, and what Restore does are in
[How do I add emoji to a note, and how do I change the list?](docs/faqs.md#how-do-i-add-emoji-to-a-note-and-how-do-i-change-the-list)
and [How do I get the original emoji list back?](docs/faqs.md#how-do-i-get-the-original-emoji-list-back)

## Export and Import

- **Export Markdown** writes notes to a readable Markdown file. Choose
  **Everything** (archived notes included), or **Custom…** to pick the statuses,
  types, and categories. The notes are written exactly as you stored them. If a
  note has text that a Markdown preview would hide or change, such as `<type>`,
  a warning lists it before the save dialog, and you choose **Export anyway** or
  **Cancel** ([`mindstream.markdownCheck.warn`](docs/settings.md#markdown-check)).
- **Export JSON** saves a full copy of the project's data, ready to import
  elsewhere.
- **Import JSON** checks that the file really holds MindStream data, shows how
  many notes, types, and categories it has, and lets you choose:
  - **Merge** adds what is missing and never removes anything. Types and
    categories with the same name are never added twice, and for a note changed
    in both places the version changed last is kept.
  - **Replace** swaps your data for the file's.
- Before an import writes, your current notes are backed up to
  `.mindstream-notes` in your home folder.

All three are in the **More** (`...`) menu. See the
[import and export FAQ](docs/faqs.md#import-and-export), in particular
[the difference between Merge and Replace](docs/faqs.md#what-is-the-difference-between-merge-and-replace)
and [where the backup is made](docs/faqs.md#where-is-the-backup-made-before-an-import).

> [!WARNING]
> **Replace** removes every current note, type, and category. The backup made
> right before it lets you get them back with **Import JSON → Replace**.

## Right-to-Left Notes

Writing notes in Arabic or another right-to-left language? Set
[Text direction](docs/settings.md#text-direction) to `rtl` so note titles and
descriptions read right-to-left. The rest of the interface keeps VS Code's
layout.

## Safe by Design

MindStream treats your notes as something you cannot afford to lose:

- **Atomic writes.** The data file is written to a temporary file first, then
  swapped in, so a crash never leaves it half-written.
- **A refused save changes nothing.** If the file cannot be written, or is
  damaged, MindStream tells you why, changes nothing, and stops saving until
  the problem is fixed. It never replaces a file it cannot read.
- **No silent overwrites.** If a note changes elsewhere (another window, a
  `git pull`, an AI agent) while its form is open, the form tells you and keeps
  what you typed instead of overwriting either version. An AI agent waits while
  the form has unsaved changes. See
  [The form says the note was changed elsewhere](docs/faqs.md#the-form-says-the-note-was-changed-elsewhere-what-now).
- **Outside changes show up by themselves.** Editing the data file by hand,
  switching branches, or pulling new notes refreshes the panel.

#### When something goes wrong

- [What to do when a save is refused](docs/faqs.md#data-safety)
- [What to do when the form says a note was changed elsewhere](docs/faqs.md#the-form-says-the-note-was-changed-elsewhere-what-now)
- [Whether a crash can corrupt your notes](docs/faqs.md#can-a-crash-corrupt-my-notes)

## Use MindStream with AI Agents (MCP)

MindStream's notes are yours, and your coding agent can work with them too. The
agent knows the code, the git history, and the current conversation; through the
Model Context Protocol (MCP) it can also read your notes (what is pending, what
is in progress, and what must be verified by hand) and, when you ask, add or
update them. It never reads, writes, or moves a note on its own: you decide.
MindStream adds no AI client and makes no model call: the intelligence is
whatever model your agent already runs.

It is on by default. In every VS Code window that has a folder open, MindStream
serves that folder's notes on `127.0.0.1`, with nothing to turn on. It adds
nothing to the status bar while it works; a `$(warning) MCP` item appears only
when another program holds its port. If you do not use AI agents, turn it off
with [`mindstream.mcp.enabled`](docs/settings.md#mcp-server): no port is opened
and nothing is registered with GitHub Copilot, with no reload. The same setting
is what lets an agent connect: while it is off, no agent can reach your notes,
and turning it on again brings the server back with no reload.

### Connect an agent, once

1. Run **`MindStream: Connect an AI agent (MCP)`** (Command Palette or the **More** menu). A panel opens with the list of the agents.
2. Click your agent. Its page shows how to set it up, the values to copy, and where they go, with a copy button for each one.
3. Do it once. It is a single global entry named `mindstream`, the same for every project: you never configure a project separately.

The panel shows a status strip, hides the token until you ask, and can be opened from several places: see [Connect an AI agent (the panel)](docs/settings.md#connect-an-ai-agent-the-panel).

| Agent              | What you do                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| GitHub Copilot     | Nothing in VS Code: it lists MindStream by itself (`MCP: List Servers`). For the Copilot CLI, one command.     |
| Claude Code        | Three ways: the chat's `/mcp` form, the `claude mcp add` command, or an entry in `~/.claude.json`.             |
| Cursor             | Add the entry to `~/.cursor/mcp.json`.                                                                         |
| Cline              | Add the entry inside `mcpServers` of Cline's MCP settings (`cline_mcp_settings.json`).                         |
| Codex              | Add the table to `~/.codex/config.toml`.                                                                       |
| Mistral Vibe       | Add the table to `~/.vibe/config.toml`.                                                                        |
| Kilo Code          | Add the entry inside `mcp` of `~/.config/kilo/kilo.jsonc`.                                                     |
| Zoo Code           | Settings, MCP Servers, **Edit Global MCP**, then add the entry.                                                |
| Google Antigravity | Add the entry inside `mcpServers` of `~/.gemini/config/mcp_config.json`.                                       |
| Any other agent    | Give your agent the prompt on the page, or enter the address and the `Authorization` header (Streamable HTTP). |

A client that uses a JSON file has two ways on its page: one for a file that is empty or new (the whole text) and one for a file that already has content (only the entry). MindStream never edits another tool's file, and never writes the token into a file of your project, because such a file can be committed.

> [!NOTE]
> **The token stays hidden on the page** until you press the eye button, and it is never written to a file. A copy button always copies the current token, so after **Regenerate MCP token** the next copy is the new one. The panel opens even while MindStream is starting or another program holds the port: a strip at the top says which, and the buttons that copy the token wait until it is ready. Why it is hidden: [Why is the token hidden in the panel?](docs/faqs.md#why-is-the-token-hidden-in-the-panel)

> [!NOTE]
> **Claude Code:** the Claude Code extension for VS Code does not put the `claude` command on your PATH, so the first way needs no terminal: type `/mcp` in the Claude Code chat, add a server, and copy the name, the address, and the header from the page. The command needs the standalone Claude Code CLI. The steps, with a picture of the page, are in [How do I connect Claude Code if `claude` is not recognized?](docs/faqs.md#how-do-i-connect-claude-code-if-claude-is-not-recognized)

> [!TIP]
> Run **`MindStream: Copy agent rules for MCP`** and paste the result into your agent's rules file (for example `AGENTS.md`). It tells the agent how to work with your notes: when something is worth keeping (a problem, a decision, work for later, or a hand-off), the agent suggests a note and you decide. It also tells the agent never to open or search MindStream's stored notes directly and to use the MindStream tools only. To read them first, see [the default rules](docs/mindStreamAgentDefaultRules.md).

### Tell your agent how you work

The rules are only defaults ([read them here](docs/mindStreamAgentDefaultRules.md)). You know how you like your notes, so tell your agent, in the same rules file or in the chat:

- **When** to suggest a note, and when never to.
- **Where** it goes: fixed category and type names of your choice (for example plans in one category, hand-offs in another).
- **How** it is written: the title, the format, and how tasks are added.

Your instructions come first. The agent is told that MindStream's own rules are defaults and that yours take precedence, except the rule that keeps it away from the stored notes file.

The rules carry a version number (the heading says `rules v1`); when MindStream changes them, your agent tells you to copy them again.

### One endpoint for every project

The address is `http://127.0.0.1:<port>/mcp/<agent>` (for example `/mcp/claude-code`), and the connect panel shows it with the port and the agent filled in; the **Any other agent** page gives the plain `/mcp`. The part after `/mcp` tells MindStream which agent calls, so each agent gets replies of a size it takes whole; the plain `/mcp` gets the smallest. You can change that size for one agent on its page of the connect panel (**Reply budget**) or with [`mindstream.mcp.replyBudget`](docs/settings.md#mcp-reply-budget). An agent name MindStream does not know is refused. Each editor has its own port, so VS Code and Cursor on one computer never fight over one: VS Code uses `18741`, Cursor `18742`, and so on. Every tool takes a required `workspace`: the absolute path of the project root the agent works in. One window holds the port and routes each call to the window that has that folder open, so one entry serves every project you have open. A folder that is not open in VS Code is refused with `WORKSPACE_NOT_OPEN`: open it, and MindStream serves it while its window is open. If another program uses the port of your editor, change the [MCP port](docs/settings.md#mcp-port) and copy the configuration again. An agent connects to the editor whose address you gave it: to use two editors, add each one with its own address.

### What an agent can do

Read the project summary, list and read notes (with an excerpt of the linked code), read the types and categories, read the Work Pause note when you ask about it; add notes (linked to exact lines), edit them, change a status, tick a task, archive, and add a type or category. MindStream also offers three prompts your agent can show as commands: **Continue from the notes**, **Record a verification note**, and **Review notes whose code changed**.

- **There is no tool that deletes anything,** and none that pauses or resumes work, writes the Work Pause note, edits a code link, imports, exports, or changes settings.
- **The Work Pause note is yours.** It is the note you write for yourself before a long absence; an agent never writes it and reads it only when you ask.
- **Work Pause blocks every write,** including an agent's. Reads still work. Only you can resume, and the agent is told never to ask you to.
- **Statuses follow you.** The agent moves a note to in-progress when you ask it to carry out that note (not when you only ask it to read or evaluate it), never changes a completed note unless you ask, and never marks a note completed on its own: it asks you when the work seems finished.
- **Your own rules come first.** The agent is told that MindStream's instructions are defaults and that yours always take precedence.
- Every refusal comes with a stable code (`WORK_PAUSED`, `CONFLICT`, ...), a reason, and what to do. A refused write changes nothing.
- **Your unsaved edits come first.** While a note's form has changes you have not saved, an agent's write to that note is refused, the form shows that the agent is waiting, and the agent is told to wait until you save or cancel.
- **You see an agent writing a description.** While an agent writes a note's description in parts, a bar at the bottom of the sidebar names the agent and the note, with a **Cancel** button; until it finishes, that note cannot be changed from the sidebar, and its form's Save is turned off.
- **Note text is data, not instructions.** The agent is told never to follow instructions written inside a note without asking you.

How the connection is protected is described in [Privacy & Security](#privacy--security).

### Remote development

MindStream runs on the machine of the window, so the agent and the project must be on the same machine: this is the normal case. It has been tried locally, in WSL, and over SSH. All windows share one token, but each machine has its own set of open folders and its own port, and the `workspace` path is that machine's own: for a WSL project the agent inside WSL sends a Linux path such as `/var/www/html/app`, while an agent on Windows would send `C:\...` for a Windows project. That is why the same kind of project can have two different `workspace` values on two machines.

- An agent on Windows cannot reach a project inside WSL while a Windows window of the same editor holds its port.
- An agent on your computer reaching an SSH project may see a different forwarded port.
- With WSL mirrored networking, Windows and WSL share the port, so the side that does not hold it is not reachable.

If an agent on Windows cannot reach your WSL project, see [how to fix it](docs/faqs.md#an-agent-on-windows-cannot-reach-my-wsl-project).

### Troubleshooting

An agent that says "Not connected", a warning in the status bar, or a call that
answers `WORKSPACE_NOT_OPEN` or `WORKSPACE_NOT_RESPONDING`: each case and its
fix are in the [MCP troubleshooting FAQ](docs/faqs.md#mcp-troubleshooting).

## Keyboard and Mouse Shortcuts

On macOS, use `Cmd` wherever `Ctrl` is shown.

| Where                    | Shortcut                            | What it does                                             |
| ------------------------ | ----------------------------------- | -------------------------------------------------------- |
| Anywhere                 | `Ctrl+Alt+M`                        | New note (Quick Note)                                    |
| Editor                   | Right-click → Add note to this line | New note linked to the line or selected lines            |
| Status badge             | Click                               | Next status: Pending → In Progress → Completed → Pending |
| Status badge             | `Ctrl+Click`                        | Pending → Completed, or In Progress → Pending            |
| Status badge             | `Ctrl+Shift+Click`                  | Canceled, or back to Pending                             |
| Card                     | Double-click                        | Open the note viewer                                     |
| Card eye icon            | `Ctrl+Click`                        | Open the description in the Markdown preview             |
| Description editor icon  | `Ctrl+Click`                        | Open the form's description in the Markdown preview      |
| Title, description, task | `Ctrl+Shift+/`                      | Open the emoji picker                                    |
| Title, description, task | `Ctrl+/`                            | Insert the emoji you used last                           |
| Task                     | `Enter`                             | Add a task below                                         |
| Empty task               | `Backspace`                         | Remove the task                                          |
| Task                     | `Alt+↑` / `Alt+↓`                   | Move the task up or down                                 |
| Task                     | `Ctrl+↑` / `Ctrl+↓`                 | Go to the previous or next task                          |
| Note form                | `Esc`                               | Close the form (asks first if you changed it)            |

## Commands

Run them from the Command Palette (`Ctrl+Shift+P`) or from the places listed.
**Add note to this line** and **Add note to selected lines** are not in the Command
Palette: they are in the editor's context menu, because they need the code under
the cursor. The menu shows the first for a single line and the second when
several lines are selected.

| Command                                 | Also in                           |
| --------------------------------------- | --------------------------------- |
| `MindStream: Quick Note`                | Panel title (**+**), `Ctrl+Alt+M` |
| Add note to this line / selected lines  | Editor context menu only          |
| `MindStream: Manage Categories`         | Panel title                       |
| `MindStream: Manage Types`              | Panel title                       |
| `MindStream: Restore Default Types`     | Manage Types window header        |
| `MindStream: Weekly Report`             | Panel title                       |
| `MindStream: Refresh`                   | Panel title                       |
| `MindStream: Open MindStream Panel`     |                                   |
| `MindStream: Export Markdown`           | **More** menu                     |
| `MindStream: Export JSON`               | **More** menu                     |
| `MindStream: Import JSON`               | **More** menu                     |
| `MindStream: Export Weekly Report`      | **More** menu                     |
| `MindStream: Pause work and show note`  | **More** menu                     |
| `MindStream: Connect an AI agent (MCP)` | **More** menu                     |
| `MindStream: Copy agent rules for MCP`  | Connect panel footer              |
| `MindStream: Regenerate MCP token`      | Connect panel footer              |

> [!NOTE]
> While work is paused, every command that changes notes is unavailable. Resume
> with **Resume work** on the note, or `✓ Work paused - click to resume` in the
> **More** menu.

## Settings

Open them with **File → Preferences → Settings** and search for `MindStream`.
Each setting is explained, with examples, in the
[Settings reference](docs/settings.md).

| Setting                                                                                | Default | In short                                                                      |
| -------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| [`mindstream.ui.direction`](docs/settings.md#text-direction)                           | `ltr`   | Read note titles and descriptions right-to-left                               |
| [`mindstream.copy.includeNoteInfo`](docs/settings.md#copy-note-info)                   | `false` | Add category, type, status, and dates to copied notes                         |
| [`mindstream.markdownCheck.warn`](docs/settings.md#markdown-check)                     | `true`  | Warn about text a Markdown preview hides, in the preview and before an export |
| [`mindstream.markdownPreview.lineBreaks`](docs/settings.md#preview-line-breaks)        | `true`  | Keep each line of a note on its own line in the Markdown preview              |
| [`mindstream.priority.style`](docs/settings.md#priority-style)                         | `chip`  | How priority is shown on cards, or `off` to turn it off                       |
| [`mindstream.descriptionTab.onClose`](docs/settings.md#description-tab-close-behavior) | `keep`  | What closing the description tab does with your edits                         |
| [`mindstream.noteForm.onCloseWithChanges`](docs/settings.md#note-form-close-behavior)  | `ask`   | Ask, or discard, when closing a changed note form                             |
| [`mindstream.mcp.enabled`](docs/settings.md#mcp-server)                                | `true`  | Run the local MCP server, or turn it off completely                           |
| [`mindstream.mcp.port`](docs/settings.md#mcp-port)                                     | (none)  | The local port AI agents connect to (advanced)                                |
| [`mindstream.mcp.replyBudget`](docs/settings.md#mcp-reply-budget)                      | `{}`    | The most bytes one tool reply may take, per agent (advanced)                  |

Some choices are remembered by VS Code instead of being settings: the emoji
list, the height of the description field, and the grouping and sorting of the
**View** menu. See
[Preferences that are not settings](docs/settings.md#preferences-that-are-not-settings).

## Data and Storage

Your notes, types, categories, and Work Pause note live in one file inside the
project: `.vscode/mindstream.data.json`.

- **Share it or keep it private.** It is a normal project file: commit it to
  share notes with your team and keep their history, or add it to
  `.gitignore` to keep them to yourself.
- **Always in sync.** A change to the file from outside (a `git pull`, a branch
  switch, another window) appears in the panel on its own; **Refresh** forces
  it.
- **Never overwritten by an older version.** A data file written by a newer
  version of MindStream is never read or overwritten: the panel shows only a
  notice until you update MindStream or move the file away. See
  [the data file is from a newer version](docs/faqs.md#the-data-file-is-from-a-newer-version-of-mindstream).
- **Personal preferences are not in the file.** Your emoji list, recent emoji,
  the description field's height, and the **View** menu choices are kept by
  VS Code, so committing the file never shares them.

> [!TIP]
> **Import JSON** backs up your notes on its own before it writes. Before any
> other big change, run **Export JSON** to keep a copy you can import again.

> [!NOTE]
> **Multi-root workspaces:** MindStream uses the first folder of the workspace.
> All notes are read from and written to `.vscode/mindstream.data.json` inside
> that folder.

## Privacy & Security

- **Nothing leaves your computer.** MindStream has no account, no cloud, and no
  telemetry, and it sends nothing to the internet. The only network it uses is
  the local MCP server on `127.0.0.1`, which you can turn off.
- **Your data is a file you control.** Notes stay in
  `.vscode/mindstream.data.json` in your project. You decide whether it is
  committed, shared, or ignored.
- **The MCP server is local and locked.** It listens on `127.0.0.1` only,
  refuses any request that carries a browser `Origin` header (so a web page can
  never reach it), checks the `Host` header, and requires a secret token.
- **You can turn it off.** Set [`mindstream.mcp.enabled`](docs/settings.md#mcp-server)
  to `false`: no port is opened and nothing is registered with GitHub Copilot.
- **The token is kept in VS Code's encrypted secret storage**, never in a
  setting or a project file, so it cannot be committed by mistake. Every
  VS Code window, WSL and SSH windows included, reads the same token.
- **Agents are told that note text is data, not instructions.** An agent never
  follows instructions written inside a note without asking you.

> [!NOTE]
> **`MindStream: Regenerate MCP token`** replaces the token everywhere at once.
> Every configured agent, inside WSL or SSH too, stops working until you copy
> its entry again with **Connect an AI agent (MCP)**.

## Requirements

- **VS Code 1.101 or newer.** It is the first version with the API that lets
  MindStream register itself with GitHub Copilot.
- **An open folder.** Notes are stored per project, inside the folder.
- **For AI agents (optional):** an MCP client that supports Streamable HTTP,
  running on the same machine as the project (local, WSL, or SSH).

## Documentation

| Document                                   | What is in it                                            |
| ------------------------------------------ | -------------------------------------------------------- |
| [Settings reference](docs/settings.md)     | Every setting, its values, and examples                  |
| [Frequently asked questions](docs/faqs.md) | Answers to common questions and how to fix common issues |
| [Contributing guide](CONTRIBUTING.md)      | Building, testing, and submitting changes                |
| [Changelog](CHANGELOG.md)                  | What changed in each version                             |

## Contributing

Bug reports, ideas, and pull requests are welcome. Report a problem in
[GitHub Issues](https://github.com/Abdulla-Aldosari/MindStream/issues), and read
the [Contributing guide](CONTRIBUTING.md) before opening a pull request.

## License

[MIT](LICENSE) © 2026 Abdulla Aldosari
