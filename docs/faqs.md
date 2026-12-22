# MindStream FAQ

Answers to common questions, and how to fix the problems you may meet.
[Back to README](../README.md) · [Settings reference](settings.md)

## Contents

- [General](#general)
- [Notes and organization](#notes-and-organization)
- [Code links](#code-links)
- [Work Pause](#work-pause)
- [Import and export](#import-and-export)
- [Data safety](#data-safety)
- [AI agents (MCP)](#ai-agents-mcp)
- [MCP troubleshooting](#mcp-troubleshooting)

## General

### Where are my notes stored?

In one file inside your project: `.vscode/mindstream.data.json`. It holds the
notes, the types, the categories, and the Work Pause note. Your emoji list,
the description field's height, and the **View** menu choices are kept by
VS Code instead (see
[Preferences that are not settings](settings.md#preferences-that-are-not-settings)).

### Should I commit the data file to Git?

Either choice works:

- **Commit it** to share notes with your team, keep their history, and get
  them back on another computer. Changes pulled from Git appear in the panel on
  their own.
- **Add it to `.gitignore`** to keep your notes to yourself. Do this before the
  first commit of the file: a file that is already in Git needs
  [more care](#which-git-operations-can-change-or-lose-my-notes).

A committed file follows your branches: a note committed on one branch is not on
another branch until you merge.

### Do my notes leave my computer?

No. MindStream has no account, no cloud, and no telemetry, and it sends nothing
to the internet. The only network it uses is its local MCP server on
`127.0.0.1`, for AI agents on the same machine. See
[Privacy & Security](../README.md#privacy--security).

### Why does MindStream ask me to open a folder?

Notes belong to a project and are stored inside its folder, so MindStream needs
an open folder. Choose **Open Folder** in its message, or **File → Open
Folder**.

### I use a multi-root workspace. Where do the notes go?

Into the **first** folder of the workspace:
`.vscode/mindstream.data.json` inside that folder. The other folders are not
used.

## Notes and organization

### How do I mark a note as canceled?

`Ctrl+Shift+Click` (`Cmd+Shift+Click` on macOS) its status badge. Do it again to
return it to **Pending**. Canceled is kept out of the normal click cycle so it is
never set by accident. See
[Statuses and Archive](../README.md#statuses-and-archive).

### Why can't I edit an archived note?

Archived notes are read-only, so a finished note stays as it was. You can still
view, unarchive, or delete it. Unarchive it (the archive icon on its card) to
change it again.

### What happens when I delete a type or a category?

- **A category:** after you confirm, the category **and every note in it** are
  deleted. The built-in **General** category cannot be deleted, only renamed.
- **A type:** it can be deleted only when no note uses it and it is not the last
  type. Move those notes to another type first. **Restore Default Types** adds
  back any built-in type you removed.

### Where did the priority go?

[Priority style](settings.md#priority-style) is set to `off`. Choose a style
again; the saved priorities were kept. If you see priorities but some notes are
missing, check the **View** menu: a priority level may be hidden.

### How do I write notes in Arabic?

Set [Text direction](settings.md#text-direction) to `rtl` so titles and
descriptions read right-to-left. The Work Pause note picks its direction by
itself.

### How do I add emoji to a note, and how do I change the list?

The title, the description, and each task title take emoji. Open the picker with
`Ctrl+Shift+/` (`Cmd+Shift+/` on macOS) or with the **💡** hint at the bottom of
the form; `Ctrl+/` (`Cmd+/`) inserts the last emoji you used, with no popup.

The picker has three parts:

- **Recent:** the last 12 emoji you used. It fills by itself and cannot be edited.
- **Symbols:** a fixed row of plain symbols (`❖ ★ ◆ ▶ ✔ ☑` and others). It is part
  of MindStream: no edit can remove or change it, and it is never in your list.
- **The list:** the emoji you choose from. This is the part you manage.

To change the list, click **Edit list** in the picker. The list opens as plain
text, with a preview below it:

- **Delete** an emoji with the keyboard, as you delete any text.
- **Add** emoji by typing or pasting them. Text that is not an emoji is left
  out, and an emoji that is already in the list is refused with a red
  **Already exists** notice.
- **Save** keeps your changes; **Cancel** drops them.

![Managing the emoji list: the picker, Edit list, deleting emoji, pasting new
ones, the Already exists notice, and the saved list in the picker](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/emoji-manage.gif)

The list is yours, not the project's: it is kept by VS Code for your user and is
the same in every project. It is not in the data file, so it never reaches Git
and a teammate's list is their own. Changing it does not touch emoji already
written in your notes.

### How do I get the original emoji list back?

In **Edit list**, click **Restore original emoji list** and confirm.

![The question before the list is restored: it resets the current list and any
emoji you added will be lost](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/emoji-restore-confirm.png)

> [!WARNING]
> **Restore** replaces the list at once, and every emoji you added is lost.
> Only the list is reset: the **Recent** row and the fixed **Symbols** are not
> touched.

### How long can a note be?

A title can have up to 300 characters, a description up to 100,000, and a note
up to 40 tasks of 250 characters each. Type and category names can have up to
80 characters. Text over a limit is refused, never cut: the title, the
description, and the Work Pause note show a counter (such as `1,234 / 100,000`)
once you are close to the limit, turn it red over it, and **Save** waits until
you shorten the text. What you pasted stays in the field.

### Why is the description still read-only after I switched its tab to the preview?

While the description is open in a VS Code tab, the form only mirrors it, so the
text has one source. **Open as Preview** keeps the same description in that tab,
so the form stays locked; **Reopen as source file** brings the editable view
back. Close the tab (every view of it) to edit the description in the form again.
A preview opened from a card or from the note viewer shows the stored note: it is
read-only and follows every saved change. Without VS Code's built-in Markdown
extension enabled, no preview can open.

## Code links

### How do I link a note to code?

Right-click a line, or select several lines, in the editor and choose **Add
note to this line**. The file must be inside the project folder. See
[Notes Linked to Code](../README.md#notes-linked-to-code).

### What do "changed" and "missing" mean on a link badge?

<!-- asset: link-badge-states.png -->

![A code link badge in its changed and missing states](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/link-badge-states.png)

- **Changed:** the linked code was edited or removed, so MindStream could not
  find it again. The badge keeps the last known position and warns you.

  ![A code link badge in its changed status](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/link-badge-status-changed.png)

- **Missing:** the file was deleted or moved out of the project, or cannot be
  read. The badge is struck through.

  ![A code link badge in its missing status](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/link-badge-status-missing.png)

In both cases the note is kept. When the file or the code comes back, the badge
returns to normal at the next check (when VS Code regains focus, or when you
open the link).

### Can I change a note's link?

No. A link is created only from the editor and cannot be edited, added, or
removed afterward. To point at different code, add a new note there.

### Do links survive a `git pull` or a branch switch?

Yes. When code moves outside the editor, MindStream finds it again from a
snapshot of the linked lines, on startup and whenever the window regains focus.

## Work Pause

### What is the Work Pause note?

A note you write to yourself before a long break from a project: where you
stopped, what is half-done, and what comes next. While work is paused, the
panel shows only that note, so it is the first thing you read when you come
back. See [Work Pause Note](../README.md#work-pause-note).

### How do I get out of Work Pause?

<!-- asset: work-pause-locked.png -->

![The locked panel showing the Work Pause note with its Resume work button](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/work-pause-locked.png)

Use one of these:

- **Resume work** on the note card (the note is kept).
- **Delete & resume** on the note card (the note is deleted after you confirm).
- `✓ Work paused - click to resume` in the **More** (`...`) menu.

### Why are the commands and buttons gone?

While work is paused, every action that changes notes is hidden and refused, an
AI agent's included, so nothing changes until you come back.
**Open MindStream Panel** and the **More** menu stay available, so you can
always reach the note and resume.

### Can an AI agent pause or resume work?

No. An agent can read the Work Pause note when you ask it to, but it can never
write it, pause, or resume. Only you resume work.

While work is paused an agent can still read your notes: a whole note, a long
description or Work Pause note page by page, a note's tasks, its dates, and the
code it is linked to. Every change it asks for is refused.

## Import and export

### What is the difference between Merge and Replace?

- **Merge** adds the notes, types, and categories from the file that you do not
  already have, takes the newer version of a note changed in both places, and
  keeps your Work Pause note. It never removes anything.
- **Replace** swaps all your notes, types, categories, and Work Pause note for
  the file's. Your project keeps its own identity (its `workspaceID`).

A file exported from **another project** (another `workspaceID`), or a file
without one, is never matched to your notes: **Merge** only adds, and every
note it brings gets a new ID. The dialog says so before you choose. Importing
the same file twice adds its notes twice; the dialog shows the counts.

Before you choose, MindStream shows how many notes, types, and categories each
side has, and what Merge would add.

<!-- asset: import-merge-replace-dialog.png -->

![The Import JSON question: the counts of both sides, what Merge would do, and where the backup goes](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/import-merge-replace-dialog.png)

After you choose, a message tells what was done and where the backup is.

<!-- asset: import-merge-result.png -->

![The message after Merge: what was added and updated, which note was kept, and the path of the backup](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/import-merge-result.png)

> [!WARNING]
> **Replace** removes every current note, type, and category. MindStream backs
> them up first (see below).

### How does Merge handle types, categories, and notes that are already here?

Notes are matched only with a file of **this project** (the same
`workspaceID`). A file from another project only adds notes, with new IDs; its
types and categories are still matched by name, and its "General" category goes
to yours. If two of your types (or two of your categories) have the same name,
**Merge** of such a file stops and names both, so that nothing goes to the wrong
one: rename one of them first.

- **Types and categories** are matched by name, ignoring upper and lower case
  and extra spaces, so `Bug` in the file is your `bug`. They are never added
  twice, yours keep their icon, color, and order, and the imported notes move to
  your matching type and category.
- **A note that is the same as yours** is skipped. Only what you see counts:
  title, description, type, category, status, priority, archived, tasks, and
  the linked file and lines. Dates do not count, so a note saved again without a
  visible change is the same note.
- **A note with the same id as yours but a visible difference** (it was changed
  in one of the two places): the one changed last stays. If the file's version
  is newer, it replaces yours; if yours is newer, or both were changed at the
  same time, yours stays. Before you choose **Merge**, the dialog says how many
  notes it will update and how many of yours it keeps.

If the same note was changed in both places, only the newer version is kept.
The backup made before the import (see below) still has yours.

If the file holds nothing new, Merge changes nothing.

### Where is the backup made before an import?

Right before **Merge** or **Replace** writes, MindStream copies your data file,
as it is, to the folder `.mindstream-notes` in your home folder (for example
`C:\Users\<your name>\.mindstream-notes\` on Windows, `~/.mindstream-notes/` on
macOS and Linux). The file is named after the project and the time, for example
`my-project.2026-12-05-14-30-00.mindstream.data.json`. When MindStream runs in
WSL or over SSH, the folder is in your home folder on that machine.

- There is no backup when the project has no notes yet.
- If the backup cannot be saved, the import stops and nothing is changed.
- The message after the import shows where the backup is.

To go back, run **Import JSON**, pick the backup file, and choose **Replace**.

### Can I import a file from an older or newer version?

- **An older version:** yes. MindStream reads it like its own data file.
- **A newer version:** no. **Import JSON** refuses it and nothing is changed,
  because this version cannot read everything it may hold. Update MindStream
  first.

### Can an import lock me out with Work Pause?

No. An imported Work Pause note is never imported as paused.

### Why was my file refused?

**Import JSON** accepts only MindStream data, such as a file made by **Export
JSON**. Any other JSON file is refused with the reason, and nothing is changed.
The file must also follow every rule of the data file (see
[MindStream stopped: the data file is not valid](#mindstream-stopped-the-data-file-is-not-valid)):
one value over a limit, or one ID in the wrong form, refuses the whole file
before any backup is made.

### What is in the Markdown export?

**Export Markdown** first asks what to export:

- **Everything:** every note, archived ones included.
- **Custom…:** you tick the statuses (and **Include archived notes**, which is
  not ticked at first), then the types, then the categories. A list is skipped
  when your notes use only one type or one category.

The title of the save dialog tells how many notes will be exported. If your
choice matches no note, nothing is exported. Closing any of the steps exports
nothing.

The notes are written exactly as you stored them: MindStream never changes the
text of a note, in the file or anywhere else. If a note has text that a Markdown
preview would hide or change, a warning lists those notes before the save
dialog (see [the warning](#why-does-a-warning-say-my-note-has-markdown-a-preview-hides)),
and you choose **Export anyway** or **Cancel**.

Each note has its type, title, status, category, dates, description, and tasks.
The Work Pause note is not exported. Between one note and the next there is some
empty space, so the notes are easy to tell apart in a Markdown preview.

### Why does a warning say my note has Markdown a preview hides?

When you open a note in the Markdown preview (a card's View button with
**Ctrl+Click**, the viewer's options, or the note form's description editor), or
before **Export Markdown**, MindStream looks for text that a Markdown preview
hides or changes. It warns only when it is certain:

- **A tag that is not an HTML element**, such as `<type>`: the preview hides it,
  so `<type>: <subject>` shows as `:`. Put it between backticks.
- **`---` or `===` right under a line of text:** that line becomes a heading.
  Leave a blank line before it.
- **A code block that is never closed:** everything after it shows as code.
- **A backslash in a Windows path**, as in `C:\Users\(old) folder\`: the
  backslashes before a bracket or other punctuation disappear. Put the path
  between backticks.

MindStream does not change your note, and the warning is only about the text:
you decide whether to fix it. Text between backticks and inside a code block is
never flagged. The notification shows once each time a preview tab opens and has
a **Don't show again** button; to turn the warning off for good, set
[`mindstream.markdownCheck.warn`](settings.md#markdown-check) to `false`.

### Why do the lines of a description run together in the Markdown preview?

In Markdown, one line break inside a paragraph is read as a space, so lines you
wrote one under the other join into a single line. The preview of a note keeps
each line on its own line by default; if yours run together, the setting
[`mindstream.markdownPreview.lineBreaks`](settings.md#preview-line-breaks) is
`false`. It only changes how the preview of a note draws it: your note is not
changed, and other Markdown files keep VS Code's own rule.

An exported or copied note is your text as written, so in another Markdown
reader those lines still join. To keep a line break everywhere, end the line
with two spaces or leave a blank line between the lines.

## Data safety

### A message says "Not saved: … Nothing was changed." What happened?

MindStream refused to save because it could not do so safely. Nothing was
written, and the message ends with how to fix it:

- **"cannot read its data file":** another program (an antivirus, a sync tool)
  is locking the file. Close it, then return to VS Code or run **MindStream:
  Refresh**.
- **"is not valid":** the file was damaged, for example by a broken merge.
  Fix it, or restore it from Git. MindStream reloads it as soon as it changes.
- **"has an unknown status":** a note in the file has a status that MindStream
  does not know, for example after a hand edit. The message names the note and
  the value. Change it to `pending`, `in-progress`, `completed`, or `canceled`.
- **"could not write":** check that the folder is writable and the disk has
  free space, then try again.

While the problem lasts, saving stays off so the file is never overwritten.
When it is fixed, MindStream says "Saving is back on".

### The data file is from a newer version of MindStream

![The data file is from a newer version of MindStream](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/data-file-lock-newer-version.png)

The data file (`.vscode/mindstream.data.json`) says it was written by a newer
MindStream than the one you have, for example because a teammate (or you, on
another machine) saved the shared file with a newer version. Its `version`
field is higher than the data version this MindStream reads.

**What MindStream does.** It stops working in that project, to keep the file
safe:

- It does not read the file: a newer file may hold notes or fields this version
  does not understand, and reading it partly could show wrong notes.
- It never writes the file: saving it again would drop what this version does
  not know.
- The MindStream sidebar shows only a notice with the data version of the file,
  the two ways out, and a link to this answer. The buttons, the menus, the
  filters, the Quick Note shortcut, and the editor menu entries are hidden until
  the file can be used again. AI agents connected through MCP cannot change the
  notes either.
- VS Code also shows a warning that saving is turned off.

**What you can do.** Pick one:

1. **Update MindStream** to the latest version (Extensions view, then
   **Update**). The new version reads the file, and nothing is lost.
2. **Start over without the file.** Move `.vscode/mindstream.data.json` to a
   safe place outside the project (do not delete it: a newer MindStream can
   still read it). MindStream works again at once, and creates a new file when
   you save your next note.

When the file can be used again (MindStream was updated, or the file was moved
away or replaced), the sidebar comes back by itself; no reload is needed.

**Import JSON** refuses a file exported by a newer version for the same reason.

### MindStream stopped: the data file is not valid

The data file (`.vscode/mindstream.data.json`) holds a value that breaks one of
its rules, for example after a hand edit or a bad merge in Git: a value over a
limit (a title over 300 characters, a description over 100,000, more than 40
tasks in a note, a task over 250 characters, a name over 80, a Work Pause note
over 10,000), an ID that is not in MindStream's form, or a field of the wrong
kind. The file may also not be valid JSON at all.

If the file holds Git conflict marks (`<<<<<<<`), see
[how to keep both sides](#git-reports-a-conflict-in-the-data-file-how-do-i-keep-both-sides).

A Git merge can also join two notes into one. When two branches each add a note
and the conflict is resolved with **Accept Both Changes**, one entry can end up
with the fields of both notes. MindStream then says that the same field is
written twice, with the line where the second note starts. To get both notes
back, remove the comma at the end of the line above it, then add a line with
`},` and a line with `{` between the two.

**What MindStream does.** It stops in that project, the same way as for a file
from a newer version: it shows no notes, never repairs, cuts or drops anything,
and never writes the file. The sidebar shows only the notice, with the place of
the first problem (the list, the entry, and the field) and the rule it breaks.
The value itself is never shown. AI agents connected through MCP get a refusal
for every call, reads included. Other projects are not affected.

**What you can do.** Fix the file at the place the notice names, or restore it
(for example from Git). MindStream reloads it by itself as soon as it changes,
and the sidebar comes back; no reload of the window is needed. You can also
move the file to a safe place and start over: a new file is created with your
next note.

### Which Git operations can change or lose my notes?

To Git, the data file is a text file like any other. MindStream shows whatever
file Git leaves in the project.

**Notes you can lose for good.** Git has no copy in these cases:

- **Discarding uncommitted changes:** `git restore`, `git reset --hard`, or
  **Discard Changes** also discards every note you wrote since the last commit
  of the data file. Commit the file first.
- **Switching to a branch or an old commit that still tracks the file, while
  your current branch ignores it:** Git replaces your ignored file without
  asking, and removes it when you switch back. Copy the file, or run
  **Export JSON**, before you switch.
- **`git clean -fdx`:** it deletes ignored files, your notes included.

**Notes you can get back from Git:**

- **Resolving a conflict with one side only** (**Accept Current Change** or
  **Accept Incoming Change**) drops the notes that the other side added there.
  See [how to keep both sides](#git-reports-a-conflict-in-the-data-file-how-do-i-keep-both-sides).
- **Reverting a commit that holds both code and notes** removes its notes too.
  Commit the data file on its own.
- **Pulling after someone stopped tracking the file**
  (`git rm --cached`) deletes it from your project too.

To get a committed version back, find its commit with
`git log -- .vscode/mindstream.data.json`, then run
`git restore --source=<commit> -- .vscode/mindstream.data.json`. This replaces
the current file, so copy that one first.

**Changes you may not expect:**

- **Uncommitted notes can follow you to another branch.** When the file is the
  same on both branches, Git keeps your changes as you switch. When it differs,
  Git refuses the switch.
- **On a branch that does not have the file,** the panel keeps showing the notes
  it had, and the next save writes them on that branch.
- **The file can show as modified when you did nothing.** When linked code is on
  other lines or missing on the branch, MindStream saves the new state of the
  link.
- **A merge with no conflict can leave a note without a category,** when one
  branch deleted the category and the other added a note to it. The note is
  still under **All**: edit it and choose a category.
- **Work Pause travels with the file.** If a teammate commits the file while
  work is paused, everyone who pulls it is paused too. Resume before you commit.

### Git reports a conflict in the data file. How do I keep both sides?

Two branches that each add a note always conflict, because both write at the end
of the same list. While the conflict marks are in the file, MindStream is
stopped and does not write to it. Do not join the two sides by hand. Let
**Import JSON** do it:

1. Take the whole file of the other side:
   `git checkout --theirs .vscode/mindstream.data.json`
2. Copy that file to a folder outside the project.
3. Take the whole file of your side:
   `git checkout --ours .vscode/mindstream.data.json`
4. In MindStream, run **Import JSON**, pick the copy, and choose **Merge**.
5. Finish the merge: `git add .vscode/mindstream.data.json`, then commit.

Every note of both sides is kept, and of a note changed on both sides the newer
version stays. A note, type, or category deleted on one side only comes back, so
delete it again.

If the dialog says the copy comes from another project, the two files have
different `workspaceID` values, and **Merge** would add the notes that both sides
already had a second time. Choose **Cancel**, give the copy the `workspaceID` of
your file, and import it again.

### The form says the note was changed elsewhere. What now?

<!-- asset: note-changed-elsewhere.png -->

![The note form with the notice that the note was changed elsewhere, and the title typed so far still in its field](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/note-changed-elsewhere.png)

Someone else changed the note after you opened it: another window, a
`git pull`, or an AI agent. To avoid overwriting their change, **Save** is
refused, and the form keeps what you typed. Copy what you need, cancel, open the
note again, and apply your changes to the new version.

An AI agent does not change a note while its form has unsaved changes: its
write is refused, and the form shows that the agent is waiting, with a
two-minute countdown. Save or cancel your edit, and the agent can send its
write again.

### An AI agent is writing a note's description. Can I stop it?

Yes. While an agent writes a description in parts, a bar at the bottom of the
sidebar shows `AI agent: <agent> is writing "<note title>"` with a **Cancel**
button (with two or more jobs, a summary line opens the list). Until the job
ends, the note's card shows a badge, only View works, and an open form of the
note cannot be saved. While any job runs, Import and pausing work are refused,
and so is deleting the category of a note being written.
**Cancel** ends the job at once and keeps the description as it was; the agent
is told that you canceled it and not to start again unless you ask.

### Can a crash corrupt my notes?

No. MindStream writes to a temporary file first and then swaps it in, so the
data file is never left half-written.

## AI agents (MCP)

### Which agents work with MindStream?

GitHub Copilot, Claude Code, Cursor, Cline, Codex, Mistral Vibe, Kilo Code, Zoo
Code, and Google Antigravity have their own page in the connect panel, and any
other MCP client that supports Streamable HTTP can use the **Any other agent**
page. Run **MindStream: Connect an AI agent (MCP)** and click your agent. See
[Use MindStream with AI Agents (MCP)](../README.md#use-mindstream-with-ai-agents-mcp).

<!-- asset: mcp-connect-panel.png -->

![The connect panel: the status strip, the list of the agents, and the two footer buttons](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-connect-panel.png)

### How do I connect my agent?

1. Run **MindStream: Connect an AI agent (MCP)** from the Command Palette or the
   **More** menu.
2. Click your agent in the list.
3. Follow its page: the numbered steps, then the copy buttons. Use **Back** to
   return to the list.

The token stays hidden on the page until you press the eye button, which shows
it for 15 seconds. Nothing is written to a file for you: you paste what the page
gives you into the agent's own configuration.

Each agent's page gives its own address, `http://127.0.0.1:<port>/mcp/<agent>`:
the part after `/mcp` sets how large MindStream's replies to that agent can be.
The **Any other agent** page gives the plain `/mcp`, which gets the smallest
replies. An entry you copied before the addresses had the agent's name still
works, with the smallest replies: copy it again from the agent's page.

<!-- asset: mcp-client-page.png -->

![A client page: the steps, a field with a copy button, and the entry block](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-client-page.png)

### What does a client page show?

The steps for that agent, numbered. When the agent has more than one way, the
ways are tabs. The values you paste have a copy button, and a gray block with a
dashed border is an example to read, such as where a file is or how it looks
after you add the entry. An agent that keeps its settings in a JSON file has two
ways: one for a file that is empty or new (the whole text) and one for a file
that already has content (only the entry, with no outer braces, so it fits
between the braces already in the file). At the end, **Reply budget** shows how
many bytes one reply to that agent may take, and lets you change it (see
[the reply budget](#an-agents-replies-are-cut-or-saved-to-a-file)).

### Why is the token hidden in the panel?

The token is the password to the notes of your computer. The page draws a mask,
and each copy button asks MindStream to copy the real value at that moment, so
the token is never stored in the page. After **Regenerate MCP token**, the next
copy is the new token.

<!-- asset: mcp-token-eye.gif -->

![The Headers row masked, shown after the eye button, and hidden again after 15 seconds](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-token-eye.gif)

### What if the panel says the server is starting or the port is used?

The panel opens at once. A strip at the top says which: a spinner while
MindStream checks the port, Starting... while it gets ready (the buttons that
copy the token wait), or that another program uses the port, with the setting
to change. See
[The status bar shows $(warning) MCP](#the-status-bar-shows-warning-mcp).

### How do I connect a client that is not in the list?

Click **Any other agent**. It gives you the address, the header
Authorization: Bearer <token>, and the entry name mindstream, each with a
copy button, and a prompt you can give to the agent so it sets itself up from its
own documentation. The prompt holds a placeholder instead of the token: paste the
real token yourself, so it does not pass through the agent's AI provider. An
agent can still be wrong, so check the file or screen it names.

### Can I use two editors, such as VS Code and Cursor?

Yes. Each editor has its own MindStream, its own token, and its own port, so they
never fight over one: VS Code uses 18741, Cursor 18742, and so on up to
18798 for other editors. The panel of each editor shows its own address. Add an
agent once for each editor you want it to reach, with that editor's address.

The panel lists agents, not editors. "Cursor" in the list is a Cursor window (the
agent or the Cursor IDE) that reaches the MindStream of the editor showing the
panel. If MindStream is also installed inside the Cursor IDE, open the panel
there to see that editor's own address.

### What are the MindStream default rules?

They are the text that **MindStream: Copy agent rules for MCP** copies, for you
to paste into your agent's rules file (for example `AGENTS.md`, `CLAUDE.md`, or
`.cursor/rules`). They tell the agent how to work with your notes: it suggests a
note when something is worth keeping, and you decide.

- **They are defaults.** Change them, or add your own instructions, to fit how
  you work. Your instructions come first, and the rules say so, except the rule that keeps the agent away from the stored notes file: it must use the MindStream tools only.
- **The number in the heading** (`rules v1`) is their version. MindStream cannot
  change the copy in your file, so when the meaning of the rules changes the
  number goes up, and your agent tells you once to copy them again.
- **Read them in full:** [mindStreamAgentDefaultRules.md](mindStreamAgentDefaultRules.md).
  It is the same text the command copies.

### Does MindStream call an AI model?

No. It makes no model call and needs no API key. The intelligence is whatever
model your agent already uses.

### Can an agent delete my notes?

No. No tool deletes anything. An agent can add and edit notes, change a status,
tick a task, archive, and add a type or category. A note you are editing is
never overwritten by an agent's change.

### Do I need to configure each project?

No. One entry in your agent serves every project you have open in the same
editor. The agent passes the project folder with each call.

## MCP troubleshooting

### The agent says "Not connected" (or 401 / Unauthorized)

Its entry holds an old token, usually after **Regenerate MCP token**. Run
**MindStream: Connect an AI agent (MCP)**, click the agent, copy its entry again,
and paste it over the old one, then reconnect the server in the agent. Do it for
every agent: an agent inside WSL keeps its own entry (for Cline, its own
`cline_mcp_settings.json`). VS Code also warns once when an agent sends an old
token, with a button that opens the panel.

### How do I connect Claude Code if `claude` is not recognized?

The Claude Code extension for VS Code keeps its own private copy of the CLI and
does not add `claude` to your PATH, so a terminal does not know the command.
Run **MindStream: Connect an AI agent (MCP)** and click **Claude Code**: its page
has three tabs. The first needs no terminal: type `/mcp` in the Claude Code chat,
choose to add a server, copy the name, the address, and the header
`Authorization: Bearer <token>` from the page, and pick transport `HTTP` and
scope `User` in the form. The second is the command, which works once you
install the standalone Claude Code CLI. The third is an entry to paste inside the
`mcpServers` object of `~/.claude.json`. All three save to the same Claude Code
configuration.

<!-- asset: mcp-claude-code-page.png -->

![The Claude Code page with its three tabs, on the /mcp form tab](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-claude-code-page.png)

### The status bar shows `$(warning) MCP`

Another program uses the port of your editor. Set [MCP port](settings.md#mcp-port)
to a free port, then copy each agent's entry again. The panel shows the same
warning in its strip at the top.

### A call answers `WORKSPACE_NOT_OPEN`

Open the project folder in VS Code. MindStream serves a folder only while its
window is open.

### A call answers `WORKSPACE_NOT_RESPONDING`

The window of that folder did not answer in time. The call may have been
applied anyway, so read the note again before you retry.

### An agent's replies are cut, or saved to a file

Each agent gets replies of a size it was measured to take whole: its reply
budget. A long description or a long list then comes in pages, and the agent
reads them one after another. If an agent still cuts a reply, or saves it to a
file instead of reading it, lower its budget on its page of the connect panel
(**Reply budget**), or in the setting
[`mindstream.mcp.replyBudget`](settings.md#mcp-reply-budget). A value above the
agent's own budget is saved only after you confirm it, because above it the
agent's replies may be cut or saved to a file. **Use its own budget** goes back
to the measured value. The change applies from the agent's next call.

An agent whose entry uses the plain address `/mcp` (copied before each agent
got its own address, or the **Any other agent** page) gets the smallest budget,
6000 bytes: copy its entry again from its own page, or set `other` in the
setting.

A wrong value in the setting is ignored, and the connect panel names it at the
top of its pages.

### An agent on Windows cannot reach my WSL project

MindStream runs on the machine of each window, and each machine has its own
port. Run the agent on the same machine as the project: inside WSL for a WSL
project. See [Remote development](../README.md#remote-development).

---

Still stuck? Open an issue on
[GitHub](https://github.com/Abdulla-Aldosari/MindStream/issues).
