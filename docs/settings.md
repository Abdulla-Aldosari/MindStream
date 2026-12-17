# MindStream Settings Reference

Every MindStream setting, what each value does, and an example.
[Back to README](../README.md)

## How to change a setting

- **Settings editor:** open **File → Preferences → Settings** (`Ctrl+,`, or
  `Cmd+,` on macOS) and search for `MindStream`.
- **settings.json:** run **Preferences: Open User Settings (JSON)** from the
  Command Palette and add the keys shown in the examples below.

Most settings can be set for you (**User**) or for one project
(**Workspace**); a Workspace value wins in that project. The
[MCP server](#mcp-server) and [MCP port](#mcp-port) settings are the exception:
they apply to the whole machine.

Changes take effect at once; the panel does not need to be reopened.

## Contents

| Setting                                                                | Default | Scope              |
| ---------------------------------------------------------------------- | ------- | ------------------ |
| [`mindstream.ui.direction`](#text-direction)                           | `ltr`   | User and Workspace |
| [`mindstream.copy.includeNoteInfo`](#copy-note-info)                   | `false` | User and Workspace |
| [`mindstream.markdownCheck.warn`](#markdown-check)                     | `true`  | User and Workspace |
| [`mindstream.markdownPreview.lineBreaks`](#preview-line-breaks)        | `true`  | User and Workspace |
| [`mindstream.priority.style`](#priority-style)                         | `chip`  | User and Workspace |
| [`mindstream.descriptionTab.onClose`](#description-tab-close-behavior) | `keep`  | User and Workspace |
| [`mindstream.noteForm.onCloseWithChanges`](#note-form-close-behavior)  | `ask`   | User and Workspace |
| [`mindstream.mcp.enabled`](#mcp-server)                                | `true`  | Machine            |
| [`mindstream.mcp.port`](#mcp-port)                                     | (none)  | Machine            |
| [`mindstream.mcp.replyBudget`](#mcp-reply-budget)                      | `{}`    | Machine            |

Also see [Preferences that are not settings](#preferences-that-are-not-settings).

The MCP connection panel is not a setting: see
[Connect an AI agent](#connect-an-ai-agent-the-panel).

## Text direction

`mindstream.ui.direction` · `"ltr"` | `"rtl"` · default `"ltr"`

The reading direction of note titles and descriptions.

| Value | Effect                                                               |
| ----- | -------------------------------------------------------------------- |
| `ltr` | Left-to-right, for English and most languages.                       |
| `rtl` | Right-to-left, for Arabic, Hebrew, Persian, and other RTL languages. |

- Only the note text changes direction. The interface keeps VS Code's layout,
  and its labels stay in English.
- The [Work Pause note](../README.md#work-pause-note) ignores this setting: it
  picks its own direction from its first line.

```json
{
  "mindstream.ui.direction": "rtl"
}
```

## Copy note info

`mindstream.copy.includeNoteInfo` · `boolean` · default `false`

What **Copy content**, in the note viewer's options menu, puts on the
clipboard.

| Value   | The copy contains                                                                                         |
| ------- | --------------------------------------------------------------------------------------------------------- |
| `false` | The title, the description, and the task list, as Markdown.                                               |
| `true`  | The same, followed by a **Note info** section: category, type, status, and the created and updated dates. |

```json
{
  "mindstream.copy.includeNoteInfo": true
}
```

## Markdown check

`mindstream.markdownCheck.warn` · `boolean` · default `true`

Whether MindStream warns about text that a Markdown preview hides or changes. A
note is stored exactly as you write it, and MindStream never changes it: the
warning only tells you where the problem is, and you decide what to do.

| Value   | MindStream                                                                                 |
| ------- | ------------------------------------------------------------------------------------------ |
| `true`  | Warns when you open a note in the Markdown preview, and before **Export Markdown** writes. |
| `false` | Never warns. Notes open in the preview and export as they are.                             |

What it looks for (each one is certain, so a note you wrote on purpose is not
flagged):

- **A tag that is not an HTML element**, such as `<type>`. A preview takes it
  for an HTML tag it does not know and hides it. Put it between backticks:
  `` `<type>` ``.
- **`---` or `===` right under a line of text.** That line becomes a heading.
  Leave a blank line before it.
- **A code block that is never closed.** Everything after it shows as code.
- **A backslash in a Windows path.** `C:\Users\(old) folder\` loses the
  backslashes before the bracket, and a path such as `\\server\share` loses one.
  Put the path between backticks.

Text between backticks and inside a code block is never flagged.

Where the warning shows:

- **A notification** when a note opens in the Markdown preview: from a card's
  View button (**Ctrl+Click**), from the viewer's options, and from the note
  form's description editor. It is shown once for each time a preview tab opens,
  not on every change. It names the first three problems with their line
  numbers, and has a **Don't show again** button.

  <!-- asset: markdown-check.png -->

  ![The warning of a note that has an unknown tag, a line above ---, and a backslash in a path](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/markdown-check.png)

- **A dialog before Export Markdown** (after you choose the notes, before the
  save dialog) that lists the notes with a problem and the first problem of each.
  **Export anyway** writes the notes as they are, **Cancel** exports nothing, and
  **Don't show again** turns this setting off and exports.

**Don't show again** sets `mindstream.markdownCheck.warn` to `false`, in the
Workspace settings when the setting is set there, and otherwise in your User
settings.

```json
{
  "mindstream.markdownCheck.warn": false
}
```

## Preview line breaks

`mindstream.markdownPreview.lineBreaks` · `boolean` · default `true`

How the Markdown preview of a note shows lines written one under the other. In
Markdown, a single line break inside a paragraph is read as a space, so those
lines run together.

| Value   | In the Markdown preview of a note                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `true`  | Every line stays on its own line, as in the note form.                                                                   |
| `false` | The lines run together, as in any Markdown file (VS Code's `markdown.preview.breaks` decides, and it is off by default). |

<!-- asset: preview-line-breaks.gif -->

![The Markdown preview of a note with every line on its own line, then with the lines run together](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/preview-line-breaks.gif)

- It applies to the preview of a note only: from a card's View button
  (**Ctrl+Click**), from the viewer's options, and from the note form's
  description editor. Every other Markdown file keeps VS Code's own rule.
- It changes how the preview draws the note, never the note: the stored text,
  **Copy content**, and **Export Markdown** are exactly what you wrote. In
  another Markdown reader those lines still run together; end a line with two
  spaces, or leave a blank line, to keep it apart there too.
- A preview that is open redraws as soon as the setting changes.

```json
{
  "mindstream.markdownPreview.lineBreaks": false
}
```

## Priority style

`mindstream.priority.style` · `"dot"` | `"stripe"` | `"chip"` | `"typeStripe"` | `"off"` · default `"chip"`

How a note's priority is shown on its card, or `off` to turn priorities off.

<!-- asset: priority-styles.png -->

![The four priority display styles side by side](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/priority-styles.png)

| Value        | Effect                                              |
| ------------ | --------------------------------------------------- |
| `dot`        | A small colored dot before the title.               |
| `stripe`     | A colored stripe on the start edge of the card.     |
| `chip`       | A dot and the priority name next to the status.     |
| `typeStripe` | A colored stripe on the end edge of the type badge. |
| `off`        | Turns the priority system off (see below).          |

With `off`, priority disappears from the cards, from the note form, and from
the **View** menu (grouping, sorting, and hiding by priority), and new notes
get no priority.

> [!NOTE]
> `off` deletes nothing. Priorities already saved stay in the data file and
> come back when you choose a style again.

```json
{
  "mindstream.priority.style": "stripe"
}
```

## Description tab close behavior

`mindstream.descriptionTab.onClose` · `"keep"` | `"ask"` · default `"keep"`

What closing the
[description editor tab](../README.md#description-in-an-editor-tab) does with
edits you did not save there with `Ctrl+S`.

| Value  | Effect                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------- |
| `keep` | Everything you typed goes back to the note form, with no question. The tab is never marked as modified. |
| `ask`  | VS Code asks **Save** or **Don't Save**. **Don't Save** returns only the text last saved in the tab.    |

> [!IMPORTANT]
> Either way, the tab only updates the open note form. The note is stored when
> you click **Save** in the form.

```json
{
  "mindstream.descriptionTab.onClose": "ask"
}
```

## Note form close behavior

`mindstream.noteForm.onCloseWithChanges` · `"ask"` | `"discard"` · default `"ask"`

What closing the note form (**Cancel**, **X**, or `Esc`) does after you changed
a field, the description and the task list included.

| Value     | Effect                                                                     |
| --------- | -------------------------------------------------------------------------- |
| `ask`     | Asks **Save** or **Discard**. Dismissing the question keeps the form open. |
| `discard` | Closes at once and loses the changes.                                      |

The same question appears when you start a new note while a changed form is
open. A form you did not change always closes at once.

> [!WARNING]
> With `discard`, an accidental `Esc` loses what you typed. Keep `ask` unless
> you are sure.

```json
{
  "mindstream.noteForm.onCloseWithChanges": "discard"
}
```

## MCP server

`mindstream.mcp.enabled` · `true` | `false` · default `true` · Machine

Runs the local MCP server that lets AI agents read and update your notes. See
[Use MindStream with AI Agents (MCP)](../README.md#use-mindstream-with-ai-agents-mcp).

- **On (default):** every VS Code window with a folder open serves that folder's
  notes on `127.0.0.1`, as described in the README.
- **Off:** no port is opened, nothing is written to the router folder, and
  MindStream is not registered with GitHub Copilot. Agents that were connected
  can no longer reach MindStream until you turn it on again.
- **No reload needed.** Turning it off or on applies at once in every window of
  the same editor. Turning it on again keeps your token, so the agent entries you
  already copied stay valid.
- **The connect panel still opens** while the server is off. Its status strip says
  `The MCP server is turned off (mindstream.mcp.enabled).` and has an
  **Open setting** button. The buttons that copy the token are disabled; **Copy
  agent rules** and **Regenerate MCP token** keep working, because neither needs
  the server.
- Only an explicit `false` turns it off. An empty or damaged value leaves it on.
- It is a machine setting: a project cannot open or close a port for you. A
  remote machine (WSL, SSH) has its own value.

```json
{
  "mindstream.mcp.enabled": false
}
```

## MCP port

`mindstream.mcp.port` · `integer` from 1024 to 65535, or empty · no default · Machine

Advanced. The local port that AI agents connect to,
`http://127.0.0.1:<port>/mcp/<agent>` (the plain `/mcp` for any other agent). See
[Use MindStream with AI Agents (MCP)](../README.md#use-mindstream-with-ai-agents-mcp).

<!-- asset: mcp-port-address.png -->

![A client page showing the address with its port, beside the settings editor on mindstream.mcp.port](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-port-address.png)

- Leave it empty. Each editor then uses its own port, so two editors on one
  computer (for example VS Code and Cursor) never share one: VS Code `18741`,
  Cursor `18742`, VSCodium `18743`, VS Code Insiders `18744`, Windsurf `18745`,
  Antigravity `18746`, Trae `18747`, Kiro `18748`, and any other editor a stable
  port from `18749` to `18798`.
- Set it only when another program already uses the port of your editor;
  MindStream then shows `$(warning) MCP` in the status bar. A port you set is
  used as it is, even outside that range.
- It is a machine setting: one value for every window of the same editor on the
  computer, so all its windows agree on the same port. A remote machine (WSL,
  SSH) has its own value.

> [!IMPORTANT]
> After changing the port, open **MindStream: Connect an AI agent (MCP)** and
> copy the entry again for every agent: their entries still hold the old port.

```json
{
  "mindstream.mcp.port": 18800
}
```

## MCP reply budget

`mindstream.mcp.replyBudget` · `object` of agent ids and whole numbers from
6000 to 100000 · default `{}` · Machine

Advanced. The most bytes one reply of a MindStream tool may take, per agent. A
key is the agent's id in its address (`/mcp/<agent>`: `copilot`,
`claude-code`, `cursor`, `cline`, `codex`, `vibe`, `kilo`, `zoo`,
`antigravity`), and `other` is the plain `/mcp`. An agent with no key uses its
own budget, the one MindStream measured for it; long descriptions and long
lists then come in pages that fit.

- **Above an agent's own budget,** its replies may be cut or saved to a file
  by the agent instead of reaching the model whole. The connect panel asks
  before it saves such a value; an edit in Settings or in `settings.json` does
  not ask, so check the number.
- **A wrong value is ignored:** a key that is not an agent id, a value that is
  not a whole number, or one outside the range. The agent then uses its own
  budget, and the value is named once in the MindStream Output channel and at
  the top of the connect panel.
- **A change applies from the next request,** without a reload. A description
  that an agent was reading page by page must be read again from page 1; a
  list it was reading keeps its pages.
- It is a machine setting, like the port: one value for every window on the
  computer. A remote machine (WSL, SSH) has its own value.
- The agent's page of the connect panel shows the budget in use and changes it
  for that agent only; **Use its own budget** removes that agent's key and
  leaves the others.

```json
{
  "mindstream.mcp.replyBudget": { "cline": 8000, "other": 12000 }
}
```

## Connect an AI agent (the panel)

No setting key of its own. The panel shows how to connect each agent to
MindStream; the only thing it stores is a reply budget you change on an agent's
page, in [`mindstream.mcp.replyBudget`](#mcp-reply-budget).

<!-- asset: mcp-connect-panel.png -->

![The connect panel: the status strip, the list of the agents, and the two footer buttons](https://raw.githubusercontent.com/Abdulla-Aldosari/repo-assets/refs/heads/main/MindStream/mcp-connect-panel.png)

- **Where it opens from:** the **More** menu, the Command Palette
  (**MindStream: Connect an AI agent (MCP)**), the `$(warning) MCP` status bar
  item, and the buttons of the old-token warning and of the regenerate
  confirmation. Another command or a link can open the page of one agent by
  passing its id, such as `claude-code` or `cursor`; an id MindStream does not
  know opens the list.
- **The status strip** at the top of the list has five states: running (with
  the address), checking (a spinner while MindStream checks the port), starting
  (the buttons that copy the token wait), blocked (another program uses the
  port, with the setting to change), and turned off (with a button that opens
  [`mindstream.mcp.enabled`](#mcp-server)). The panel opens at once in every
  state, and the strip changes in place: what you selected on the page stays
  selected.
- **A page** has the numbered steps for that agent, the values to copy, and
  read-only examples. An agent that keeps its settings in a JSON file has a tab
  for a file that is empty or new (the whole text) and one for a file that
  already has content (only the entry).
- **The token** is masked on the page. The eye button shows it for 15 seconds,
  and every copy button copies the current token.
- **Reply budget** at the end of a page: the budget that agent's replies use,
  a field to change it ([`mindstream.mcp.replyBudget`](#mcp-reply-budget)),
  and **Use its own budget**. A value above the agent's own budget is saved
  only after you confirm it.
- **The footer** has **Copy agent rules**, which copies the rules snippet for
  your agent's rules file, and **Regenerate MCP token**, which asks the same
  confirmation as the command. Both are also commands in the Command Palette.

## Preferences that are not settings

Some choices are remembered by VS Code instead of being settings. They are
never written to the project's data file, so committing it never shares them.

| Preference                                    | How you change it                                                       | Applies to    |
| --------------------------------------------- | ----------------------------------------------------------------------- | ------------- |
| Emoji list and recent emoji                   | Emoji picker → **Edit list**; **Restore original emoji list** resets it | Every project |
| Description field height                      | Drag the resize handle of the description field in the note form        | Every project |
| Grouping, sorting, and hidden priority levels | The **View** menu in the panel toolbar                                  | This project  |

---

More questions? See the [FAQ](faqs.md).
