# MindStream — Codebase Map

A general guide to the project's source code: where things live, how the
pieces fit together, and the conventions to follow when adding new code. Keep
this file updated whenever a new pattern/convention is introduced.

---

## 1. OutputChannel usage (logging)

### Where it is created

The extension's single `vscode.OutputChannel` is created **once**, inside
`activate()` in `src/extension.ts`:

```ts
export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel("MindStream");
  context.subscriptions.push(outputChannel); // auto-disposed on deactivate

  // ...
}
```

- `'MindStream'` is the name shown to the user in the **Output** panel's
  channel dropdown.
- Registering it in `context.subscriptions` means VS Code disposes it
  automatically when the extension deactivates — no manual cleanup needed in
  `deactivate()`.

### How to use it (dependency injection — no global variable)

We deliberately **do not** export the channel as a module-level global
(`export let outputChannel`). Instead, any class that needs to log receives
the channel through its constructor, exactly like the existing pattern used
for `IStorage` in `ItemsStore`, `TypesRegistry`, and `CategoriesRegistry`.

**Why not a global variable?** See the reasoning below (§1.1) — in short:
testability, explicit dependencies, and avoiding circular imports/undefined
values at module-load time.

#### Step 1 — accept it in the constructor

```ts
// src/sidebarProvider.ts
export class SidebarProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly items: ItemsStore,
    private readonly types: TypesRegistry,
    private readonly categories: CategoriesRegistry,
    private readonly output: vscode.OutputChannel // <-- new dependency
  ) {}

  private someMethod(): void {
    this.output.appendLine("MindStream: something happened");
  }
}
```

#### Step 2 — pass it in when constructing the instance

```ts
// src/extension.ts
const outputChannel = vscode.window.createOutputChannel("MindStream");
context.subscriptions.push(outputChannel);

// ...

sidebar = new SidebarProvider(context.extensionUri, items, types, categories, outputChannel);
```

#### Common API

```ts
output.appendLine("text"); // adds a line + newline
output.append("text"); // adds text without a newline
output.clear(); // clears all content
output.show(true); // opens/focuses the Output panel on this channel
// (true = do not steal editor focus)
output.hide(); // hides the panel
```

#### Suggested usage points

- Inside `catch` blocks, alongside the existing
  `vscode.window.showErrorMessage(...)` calls (e.g. in
  `sidebarProvider.ts#handleMessage`, `extension.ts#importJson`), to log the
  full error detail without cluttering the user-facing notification.
- Around storage read/write (`storage.ts`, `workspaceStorage.ts`) to trace
  when data is loaded/saved, useful when debugging a corrupted
  `.vscode/mindstream.data.json`.
- Import/export operations (`export.ts`, `extension.ts`) to record how many
  records were merged/replaced.

#### Testing

When a class takes an `OutputChannel` dependency, unit tests pass a fake
object instead of the real VS Code API (same spirit as `InMemoryStorage` in
`test/helpers.ts`):

```ts
const fakeOutput = {
  appendLine: () => {},
  append: () => {},
  clear: () => {},
  show: () => {},
  hide: () => {},
  dispose: () => {},
} as unknown as vscode.OutputChannel;

const provider = new SidebarProvider(uri, items, types, categories, fakeOutput);
```

### 1.1 Why dependency injection instead of a global export

| Concern               | Global (`export let outputChannel`)                                                                     | DI (constructor parameter)                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Init order            | Can be `undefined` if read before `activate()` runs                                                     | Guaranteed to exist (TypeScript enforces it via the type)             |
| Testability           | Requires mocking the whole module                                                                       | Just pass a fake object                                               |
| Circular imports      | Risk if other files import from `extension.ts` (the current "root" module that imports everything else) | No import needed at all                                               |
| Explicit dependencies | Hidden — must read the method body to know it's used                                                    | Visible in the constructor signature                                  |
| Flexibility           | One hardcoded instance everywhere                                                                       | Easy to swap implementation (e.g. a second channel, or a test double) |

For a project this size a global would still "work", but since
`itemsStore.ts`, `typesRegistry.ts`, and `categoriesRegistry.ts` already
follow the constructor-injection pattern for `IStorage`, staying consistent
with DI keeps the codebase uniform.

---

## 2. Project layout overview

```
src/
  extension.ts          Entry point: activate()/deactivate(), command registration,
                         wiring of all services, builds the injected CommandsDeps.
  models.ts              Core data types: MindStreamItem, MindStreamLink, MindStreamTypeDef,
                         MindStreamCategoryDef, MindStreamWorkPauseNote, MindStreamData,
                         statuses (MINDSTREAM_STATUSES: pending, in-progress, completed,
                         canceled; isStatus; STATUS_LABEL, the one label per status used
                         by the sidebar and the exports), constants. Each status id reads
                         like its label, so the user and an agent use the same word.
  storage.ts              StorageService (IStorage impl): loads/saves the JSON file
                         safely (write to .tmp then rename), default data creation,
                         normalizeData() for incomplete or hand-edited data (a file
                         with no types gets the default types back; a missing
                         workspaceID is created in memory; a missing or unusable rev
                         becomes 1), reloadIfExternal() to pick up out-of-process
                         changes (it brings every note's rev in step, reconcileRevs),
                         isWorkspaceIdStored(), and the save guard (StorageProblem,
                         StorageError, getProblem()). saveData() sets every note's
                         rev first (assignRevs; SaveOptions.linkChangesCount for
                         Import JSON).
  workspaceStorage.ts     Thin helper: binds a StorageService to the open workspace
                         folder (.vscode/mindstream.data.json at the project root).
  workspaceFolder.ts      resolveWorkspaceFolder(): the one place that picks the workspace
                         folder (the first one). Used by activate(), the commands deps, and
                         the sidebar's linked-location opener; multi-root support changes
                         only this function. No vscode import.
  itemsStore.ts           ItemsStore: CRUD for notes, status changes (unknown statuses refused;
                         completedAt exists only while completed, canceledAt only while canceled),
                         archiving independent of status, permanent deletion, and host-side code link
                         tracking (setLink, mapLinks with persist false, save). Archived notes are
                         read-only (ArchivedNoteError); see "Archived notes are read-only".
  typesRegistry.ts        TypesRegistry: manage user-defined note types (add/rename/
                         setIcon/remove/restoreDefaults), items reference typeId not label.
  categoriesRegistry.ts   CategoriesRegistry: manage categories, built-in "General"
                         category can be renamed but never deleted; each category
                         can carry an optional defaultTypeId (setDefaultType).
  emojiRegistry.ts       EmojiRegistry: global (per-user, all workspaces) emoji
                         palette + recent-usage tracking behind an EmojiMemento
                         adapter over context.globalState (testable without vscode).
  priority.ts             Note priority: PRIORITIES, DEFAULT_PRIORITY, labels, the
                         mindstream.priority.style setting values, and
                         priorityFeatures() (feature switches). See §7.
  linkResolver.ts         Pure rules for note code links: buildLink(), resolveLink()
                         (re-find code from its anchor), shiftLinkForEdits(),
                         editsTouchLink(), renameLinkPath(), markLinkMissingForPath(),
                         sanitizeLink(). See section 9.
  linkTracker.ts          LinkTracker: keeps links correct on edits, renames, deletes
                         and re-checks them against file contents (injected LinkFiles);
                         checkPending re-checks edited files; refreshAll skips
                         archived notes.
  saveScheduler.ts        SaveScheduler: coalesces bursts into one delayed write (trailing delay
                         plus a maximum wait, flush/cancel, injectable clock).
  linkIntegration.ts      vscode wiring for links: the link of the cursor line/selection,
                         the `mindstream.multiLineSelection` context key, and the
                         document/rename/delete/window-focus listeners.
  uiPrefs.ts              UiPrefsRegistry: global (per-user, all workspaces) UI
                         preferences (the note-editor description height) behind
                         a UiPrefsMemento adapter over context.globalState.
  workPause.ts             Pure Work Pause rules: normalizeWorkPauseNote(), the
                         context key name, the messages allowed while locked,
                         guardWhenWorkPaused(), and WorkPauseCopy (the snapshot
                         shown by the read-only editor tab). See §10.
  workPauseStore.ts        WorkPauseStore: reads/writes/clears the single Work Pause
                         note (data key workPauseNote) through IStorage. See §10.
  workPauseDocument.ts     WorkPauseDocument: the `vscode` layer of the note's
                         read-only editor tab (scheme `mindstream-pause`). See §10.
  dataFileLock.ts          Pure rules of the data file lock (a data file from a newer
                         MindStream): dataFileLockOf() (the notice's texts and its FAQ
                         link), the context key, the messages allowed while locked, and
                         guardWhenDataFileLocked(). See "Data file lock".
  mcpConnectPanel.ts       McpConnectPanel: the `vscode` layer of the connect panel (one
                          webview tab: the list of the clients and a page for each; answers
                          copy, show, and footer requests from the current values). See
                          "Connect panel".
  notesService.ts          NotesService: the single entry point for every change to notes,
                         types, categories, and the Work Pause note, from any caller
                         (sidebar, command, automated caller). Work Pause lock, save guard,
                         input checks, NOT_FOUND, CONFLICT, onDidChange; the description
                         writes (writeDescriptionPart(), editDescription()) over the
                         window's UploadStore. See "NotesService".
  uploadStore.ts           UploadStore: the open multi-part description writes of one window
                         (state only: one per note, its parts, an opaque uploadId kept on a
                         restart, ended 10 minutes after the last accepted part, found on the
                         spot or freed by the sweep), MAX_UPLOAD_PARTS, UPLOAD_PART_CHARS. No
                         vscode. See "Description tools" in §13.
  descriptionInput.ts      Pure input checks of the description tools: cleanPartInput() (one
                         part on its own), cleanEdits(), countOccurrences() (overlapping
                         ones counted), applyEdits() (literal, all at once, NO_MATCH,
                         AMBIGUOUS_MATCH, overlaps refused).
  clock.ts                 Clock and systemClock(): the one clock of the times that end list
                         snapshots and uploads (the larger of monotonic and wall time).
  noteInput.ts             Pure input checks and limits for NotesService (cleanTitle,
                         cleanTasks, cleanTaskList, cleanLabel, cleanIcon, MAX_*), and the
                         field comparison used by conflict checks (sameFieldValue, changedSince).
  domainError.ts           DomainError and the stable refusal codes (ERROR_CODES, with
                         LIST_EXPIRED of the list reads and the description codes
                         DESCRIPTION_EXISTS, NO_MATCH, AMBIGUOUS_MATCH, NOTE_BUSY,
                         NOTE_BEING_EDITED, UPLOAD_UNKNOWN, UPLOAD_CANCELED; errorCodeOf(),
                         refusal(), noteNotFound(), writeReceiptTooLarge(), noteBusy(),
                         noteBeingEdited(), uploadUnknown(), uploadCanceled(),
                         WORK_PAUSED_MESSAGE).
  mcp/noteView.ts          Pure shaping of notes for an agent, never the link's anchor text:
                         noteSummaryShape() (the get_note Summary; a list entry is the
                         same shape without the fields `fixed` holds) and
                         noteFullShape() (the two shapes of get_note), noteMetadata()
                         (facts, null when unset), buildExcerpt() (linked lines plus
                         context, capped and cut to the budget, cut lines marked, the rest
                         counted in linesLeftOut). No vscode, no MCP SDK.
  mcp/descriptionPages.ts  Paged reading within a reply budget: cutPages() (the page cutter
                         of the description and the Work Pause note), fitsReply(),
                         longestFit(), and DescriptionPages (the page objects of one window:
                         boundaries only, keyed by note id, rev and replyBytes, at most 50,
                         least recently used dropped, no timer). No vscode, no MCP SDK.
  mcp/listSnapshots.ts     The list snapshots of one window (ListSnapshots: a picture taken
                         at page 1, kept only when a list needs more than one page, keyed
                         by an opaque token, at most 50, least recently used dropped, ended
                         300 s after its last page or 1,800 s after page 1), the replaceable
                         clock (systemClock(), from clock.ts), expiresInOf(), rowsThatFit() (whole rows
                         under a budget), listPageMax(), listExpired(). No vscode.
  mcp/sweep.ts             Sweep: the one disposable timer of a window (every 60 s) that runs
                         every registered task (today: freeing expired list snapshots and
                         expired description uploads).
  mcp/notesQuery.ts        NotesQuery: everything an agent reads. listNotes(input, replyBytes)
                         and listTypesAndCategories(input, replyBytes) (paged snapshots,
                         below), getNote() (Full or Summary by the measured reply),
                         getNoteDescription() and getNoteTasks() (paged, guarded by
                         expectedRev), getNoteMetadata(), getNoteLink() (the only read that
                         re-finds a link), getWorkPauseNote() (in pages), projectSummary().
                         Holds the window's DescriptionPages and ListSnapshots.
                         Reads never refuse while work is paused or saving is off.
  mcp/mcpTypes.ts         Shared types of the tool layer: ToolContext (with the window's
                         registered `folder`), ToolDefinition (its
                         handler takes the request's ReplyContext; replyBudget met or
                         pending), ToolResult (ok with data, or a refusal with a code, a
                         message, a fix, and bounded fields), ROUTER_ERROR_CODES,
                         REPLY_ERROR_CODES, PAGE_ERROR_CODES, and MCP_ERROR_CODES (all of
                         them, read by the forwarded-answer check and the project_summary
                         description). No SDK, no vscode.
  mcp/toolKit.ts          defineTool(): builds a tool from a spec (plain JSON Schema that
                         always requires `workspace`, annotations, a handler that returns
                         a refusal as a result and refuses unknown arguments, naming at most
                         three, and passes the request's reply budget to run()) and the
                         sentences every description carries.
  mcp/toolErrors.ts       toToolError(): a refusal becomes { code, message, fix, fields? }
                         from the values kept where it was raised (AGENT_FIX for the codes
                         with a fixed step). Any other error is rethrown (a bug).
  mcp/readTools.ts,       The 14 tools, each one call to NotesQuery (reads), NotesService
  mcp/writeTools.ts,     (writes), or ViewPort (what the open sidebar shows); they add no
  mcp/noteStateTools.ts, rule of their own.
  mcp/catalogTools.ts,
  mcp/viewTools.ts        No tool deletes, pauses or resumes work, writes the Work Pause
                         note, or edits a link. toolKit.ts holds the rule sentences the
                         tools, prompts, and rules share (STATUS_RULE, USER_FIRST_RULE,
                         WORK_PAUSE_NOTE_RULE, TASKS_RULE, DATA_RULE, and the file 11
                         § 0.8 sentences of the agent rules, WORK_PAUSED_RULE among them);
                         viewTools.ts holds VIEW_RULE.
  mcp/writeReceipt.ts     The small receipts of the write tools (noteReceipt, changedList,
                         RECEIPT_FIELDS) and the receipt check before any change:
                         LARGEST_RECEIPTS (the description tools' part reply and save
                         receipt included), largestReceiptBytes(), receiptCheck() raising
                         WRITE_RECEIPT_TOO_LARGE. No SDK, no vscode.
  mcp/viewPort.ts         ViewPort / ViewFocus: the one place the rules for changing what the
                         open sidebar shows live (see "Showing a category to an agent's user").
                         parseFocusAnswer() checks the page's answer. No vscode.
  mcp/pendingAnswers.ts   PendingAnswers: ids for the requests sent to the page, one answer
                         each, a timeout that ends as `not-responding`. No vscode.
  mcp/descriptionTools.ts The four description tools (new_, replace_, append_,
                         edit_note_description) and DESCRIPTION_TOOLS, registered in
                         MCP_TOOLS with the locks. Each is one call to NotesService. See
                         "Description tools" in §13.
  mcp/tools.ts            MCP_TOOLS (the one list a server registers) and findTool().
  mcp/httpGuard.ts        checkRequest(): loopback peer, no Origin header, Host naming this
                         server, then the bearer token in constant time. Pure.
  mcp/workspaceMatch.ts   Pure path matching for the `workspace` argument: normalizeFolder(),
                         isInside() (separator boundary only), matchWorkspace() (longest
                         folder wins), requireWorkspace(). The platform is passed in.
  mcp/routerRegistry.ts   RouterRegistry: one JSON file per window in a directory shared by
                         the windows of this machine, written atomically, never holding the
                         token. Dead, corrupt, and duplicate entries are ignored.
  mcp/innerCall.ts        The `POST /call` contract { protocol, name, args, context }:
                         parseCall(), sendJson(), readBody() with a 1 MB limit,
                         versionMismatch(), isToolResult().
  mcp/innerServer.ts      InnerServer: a window's own server on 127.0.0.1 (port picked by the
                         system) that runs this window's tools; same guard and token.
  mcp/mcpRouter.ts        createDispatcher(): a call for this window's folder runs here, a
                         call for another open folder is forwarded with the request's reply
                         context (new connection, 10 s limit), any other folder is
                         WORKSPACE_NOT_OPEN (no path named). It never touches another
                         workspace's data file.
  mcp/mcpServerCore.ts    The only file that imports the MCP SDK: builds the server from
                         MCP_TOOLS (each handler calls the dispatcher with the request's
                         reply context, then checkReply()) and the Node handler; the server
                         factory reads the path from the request the SDK passes
                         (contextOfRequest()).
  mcp/replyBudget.ts      The reply budget: PROFILE_REPLY_BYTES (one budget per client, `safe`
                         for the plain /mcp), the check of mindstream.mcp.replyBudget
                         (parseBudgetSetting(): the user's budgets and the ignored values),
                         the path gate contextOfPath(path, overrides), the forwarded
                         context check parseReplyContext(), the one serializer
                         renderResult(), the measure replyBytesOf() (UTF-8 bytes of the final
                         tool result), REPLY_TOO_LARGE (replyTooLarge()) and the final check
                         checkReply(). No SDK, no vscode.
  mcp/mcpHttpServer.ts    McpHttpServer: the public endpoint on 127.0.0.1:<port>/mcp and
                         /mcp/<client-id> behind the guard (any other path is 404 after the
                         token check), plus the holder check (answers a nonce with a token
                         proof).
  mcp/portHolder.ts       holdFixedPort(): takes the fixed port, retries while another window
                         holds it (router / follower / blocked), probePortHolder().
  mcp/clientList.ts       CLIENTS: the clients the panel lists, by name (GitHub Copilot, Claude
                          Code, Cursor, Cline, Codex, Mistral Vibe, Kilo Code, Zoo Code, Google
                          Antigravity, Any other agent); Copilot first, Any other agent last.
                          clientUrl(): a client's own address (/mcp/<client-id>; the plain
                          /mcp for Any other agent).
  mcp/clientConfigs.ts    buildClientConfig(): the paste-ready text of each client (a command, a
                          JSON entry without outer braces, or a TOML table), entryText() and
                          wholeFileText(). One global entry named mindstream, the same for every
                          project; refuses a token, address, or name that could break out of a
                          quoted value. The transport value differs per client (streamable-http,
                          streamableHttp, remote, or none).
  mcp/clientGuides.ts     The page of each client as data (no vscode): buildGuide() (masked
                          token only), copyTextFor() (what a copy id copies, answering
                          undefined for an id the page does not list), copyIdsOf(), promptText()
                          (the Any other agent prompt: the address and a placeholder, never the
                          token). A file client has two ways, "The file is empty or new" (the
                          whole file) and "The file already has content" (the entry only).
  mcp/connectPanelLogic.ts  The panel's decisions as pure functions: the message whitelist
                          (parsePageMessage()), the client id check (parseClientId()), the status
                          strip (statusStrip(): running, checking, starting, blocked, disabled;
                          disabled is checked first), what a refresh sends (panelState(),
                          panelChanges()), the reply-budget part of a page (budgetView(), the
                          ignored values as notices), and the copy and show answers from the
                          values of that moment.
  mcp/mcpConnectFlow.ts   runConnect(): the "Connect an AI agent (MCP)" command over a small
                          interface: opens the panel at once, with no wait, on the list or on
                          the page of the client given as the optional argument. It opens
                          with no token or a blocked port. Never writes a file.
  mcp/prompts.ts          The MCP prompts (continue_work, record_verification with a `topic`,
                         review_stale_links): instruction text that names only
                         existing tools and codes, asks for `workspace`, and says note text
                         is data, not instructions. Registered in mcpServerCore.ts.
  mcp/agentRules.ts       AGENT_RULES: the English Markdown snippet a user copies into the
                         agent's rules file: five short rules (user first, suggest before add_note, notes are records, DATA_FILE_RULE, reconnect on 401). No token and no address.
                         The command "Copy agent rules
                         for MCP" and the panel's footer button copy it. It is
                         AGENT_RULES_SOURCE (the text built from the rule constants) broken
                         into lines of at most AGENT_RULES_WIDTH (100) characters by
                         `wrapRules()` (wrapRules.ts: nothing is split inside backticks or a
                         link, a list item continues on lines indented by two spaces;
                         `unwrapRules()` undoes it, so the meaning and the version are
                         untouched). General criteria
                         only: the agent SUGGESTS a note (a finding, a decision, work for
                         later, a hand-off) and calls `add_note` only after the user agrees; the
                         user's own rules come first, except DATA_FILE_RULE (toolKit.ts: never
                         read, search, list, or edit the data file; use the tools only).
                         SERVER_INSTRUCTIONS: the MCP instructions sent on connect.
                          AGENT_RULES_VERSION: the version of the snippet, written in its
                          heading (`## MindStream notes (MCP) - rules v1`, built from
                          AGENT_RULES_HEADING), in rulesVersionRule() (one sentence of
                          SERVER_INSTRUCTIONS above version 1: tell the user once when their
                          copy has a lower number) and in the `agentRulesVersion` field of project_summary. Raise
                          it when the meaning of the rules, a tool name, or a code they mention
                          changes; rewording alone does not.
  mcp/agentRulesDoc.ts     renderAgentRulesDoc(): the content of
                           docs/mindStreamAgentDefaultRules.md (a generated-file comment, then
                           AGENT_RULES). The file is written by `npm run docs:rules`
                           (scripts/generate-agent-rules.ts, run with ts-node; outside the
                           bundle and the VSIX), and test/wrapRules.test.ts fails when it
                           differs from the code. The docs and the README link to that file;
                           none of them copies the rules.

  mcp/editorPort.ts       portForEditor(): the port of each editor from vscode.env.uriScheme,
                         with no setting. A table gives the known editors one port each (VS Code
                         18741, Cursor 18742, VSCodium, Insiders, Windsurf, Antigravity, Trae, Kiro) and
                         any other scheme a stable hash port in 18749-18798. Always inside
                         18741-18798.
  mcp/mcpControllerLogic.ts  The controller's decisions as pure functions: the on/off setting
                         (isMcpEnabled(): only an explicit false is off; createServingSwitch(): runs
                         start and stop one after the other and cleans up a failed start), port setting
                         validation (no default; resolvePort() falls back to the editor's port), token generation and who may create
                         it (only the router window, only while empty), the status bar
                         item (only while the port is blocked), the blocked and old-token
                         warnings, the regenerate texts, and what the Copilot
                         registration offers.
  mcp/mcpController.ts    The only file of src/mcp/ that imports vscode. Created in activate()
                         after NotesService, in every window with a folder (activation is
                         onStartupFinished). While mindstream.mcp.enabled is not false it starts
                         the inner server and the registry
                         entry, holds the fixed port, keeps the one token in SecretStorage
                         (key mindstream.mcp.token, re-read on secrets.onDidChange), shows
                         a status bar warning while the port is blocked, registers the server with Copilot
                         (mcpServerDefinitionProviders), and stops everything in deactivate().
                         The three commands and the setting listener are registered either way;
                         changing the setting starts or stops all of it with no reload.
  sidebarController.ts    SidebarController: sidebar message-handling logic, extracted
                         from the provider so it is unit-testable without vscode.
                         Writes only through NotesService and asks for confirmations via SidebarUi
                         (confirm dialogs and a type QuickPick via pickType). Holds the pending code
                         link set by the host (setPendingLink); addItem attaches it only when the
                         webview sends linked true, and updateItem never touches a link.
                         Answers every note editor Save through SidebarUi.answerNoteSave (with the
                         stored note's id on success) and
                         every Work Pause Save through SidebarUi.answerWorkPauseSave.
  descriptionDraft.ts     Pure rules of the description editor tab (§12): the one active
                          draft with its saved and live texts, draftFileName(), normalizeEol(),
                          showsDraft() (a text or Markdown preview tab of the draft).
  descriptionEditor.ts    DescriptionEditor: the `vscode` layer of §12 (a FileSystemProvider
                          for the `mindstream-desc` scheme, tab opening/closing, change events).
                          Also tabUri() / activateTab() for text and custom editor tabs.
  notePreview.ts          Pure rules of a stored note's Markdown preview (§12): the
                          `mindstream-preview` paths and NotePreviewFiles (text, mtime, change).
  notePreviewEditor.ts    NotePreviewEditor: the `vscode` layer (a read-only
                          FileSystemProvider, tab opening, reload on data change, closeAll()).
  previewLineBreaks.ts    Pure markdown-it plugin (addNoteLineBreaks) that shows every line break
                          of a note's preview as <br>, only for the `mindstream-preview` and
                          `mindstream-desc` schemes. See "Line breaks in a note's preview" (§12).
  markdownCheck.ts        Pure, read-only checks of the text a Markdown preview hides or
                          changes (checkMarkdown, checkInlineText, checkNotes, previewWarning,
                          describeIssues) and the `markdownCheck.warn` setting name. See "Markdown check".
  markdownWarning.ts      The `vscode` layer of the check: warnAboutPreview() (the notification
                          shown when a preview tab opens) and turnMarkdownCheckOff().
  noteFormSettings.ts     Pure values and normalizers of the two close-with-changes settings
                          (`descriptionTab.onClose`, `noteForm.onCloseWithChanges`). See §12.
  sidebarProvider.ts      SidebarProvider (WebviewViewProvider): renders the sidebar
                         webview, posts state to the UI, updates the activity-bar
                         badge, implements SidebarUi for confirm dialogs and the
                         default-type QuickPick, and writes clipboard text for
                         copyToClipboard messages. Also opens the note form for a code link
                         (openAddNoteForLink), opens a linked file at its line (openLink),
                         skips posting while hidden, and waits for the view when first used.
  commands.ts             Command handlers (export/import Markdown/JSON, weekly report,
                         requireWorkspace) with an injected CommandsDeps I/O surface.
                         exportMarkdown asks what to export first. See "Export Markdown".
                         importJson does nothing while the Work Pause lock is on, and
                         rejects a file that is not a MindStream data file (error, no
                         Merge/Replace dialog, nothing changed). See "Import JSON".
  export.ts               Pure functions: buildMarkdownExport() (takes the notes to write
                         and writes their text as stored),
                         buildWeeklyReportText(), validateImportData() (checks a parsed
                         file has types, categories and items lists and passes the
                         storage gate; one bad value rejects the whole file).
  exportSelection.ts      Pure ExportFilter (statuses, type ids, category ids, include
                         archived) and filterNotes(), used by the Markdown export.
  importMerge.ts          Pure merge of an imported file: planMerge() (same project;
                         returns new data and a MergeSummary, changes neither input),
                         planForeignMerge() (another project: adds only, new ids),
                         findDuplicateLabels(), labelKey(), sameNoteContent()
                         (sameVisibleContent() with the link), isNewer(). See "Import JSON".
  dataValidator.ts        The storage gate (pure): findDataFault() (the first stored value
                         over an official limit or in the wrong form, as where and rule,
                         never the value), describeDataFault(), isWorkspaceIdFormat(),
                         findRepeatedKey() (a key written twice in one object, on load only).
                         Run on load, on import and on every save. See "Save guard".
  revision.ts             The note revision token rev (see "Revision token"):
                         isStoredRev(), loadedRev(), sameVisibleContent() (field by
                         field, the link optional), snapshotNotes(), assignRevs() (at
                         every save), reconcileRevs() (after an outside change).
  importBackup.ts         The backup written right before an import: createImportBackup(),
                         removeImportBackup(), backupFileName(). See "Import JSON".
  report.ts                buildWeeklyReport(): computes weekly created/completed/
                         in-progress/archived counts and lists.
  ids.ts                   Ids of notes, types and categories: 8 lower-case characters from
                         ID_ALPHABET (digits and letters without i, l, o, u), seven random
                         and a GF(32) check character (checkCharacter, withCheckCharacter).
                         newId(taken) draws again while the id is taken in its own kind
                         (takenNoteIds: archived too; takenTypeIds: type ids, every note's
                         typeId and every defaultTypeId; takenCategoryIds: category ids and
                         every note's categoryId); newIds() for a batch; newWorkspaceId()
                         (8 random characters, no check). idFault() names the first fault
                         (alphabet, length, check); foldIdCase() lowers ASCII A-Z only, for
                         ids sent by a caller. The built-in category id is "00000012"
                         (GENERAL_CATEGORY_ID in models.ts). Stored ids are not checked yet.
  util.ts                  nowIso(), debounce().
  tasks.ts                 sanitizeTasks(): cleans a note's task list (from the
                         webview or a hand-edited file). See §11.

media/
  sidebar/                The webview app: ES modules bundled by esbuild into
                          dist/media/sidebar.js (see "Webview app" below).
    main.js               Entry point: calls each module's init*() in a fixed
                          order, the Esc router, first render, "refresh".
    core.js               vscode API handle, `state`, persisted view choices,
                          `$`, main elements, persist(), typeOf(), esc().
    customSelect.js       renderCustomSelect/bindCustomSelect (see rule: no
                          native <select>), renderActionMenu/bindActionMenu,
                          menuCloseHandlers, closeAllDropdowns().
    overlays.js           closeAllModals(): one overlay open at a time.
    toolbar.js            Category/type filters, the View menu (DropdownMenu),
                          the archive toggle.
    list.js               Filtering, empty state, groups, FLIP animation.
    card.js               Note cards and their footer actions (archived cards:
                          no status cycle, no Edit; a note under an agent's upload:
                          the badge, no status cycle, only View enabled). Status click: Pending → In
                          Progress → Completed; Ctrl+Click skips; Ctrl+Shift+Click is
                          the only way into and out of Canceled (back to Pending).
    linkBadge.js          Code-link badge and its fit-to-width observer (§9).
    noteEditor.js         New/edit note modal, the Save round trip, and the
                          description editor tab link (§12).
    priorityControl.js    The editor's priority radiogroup (§7).
    noteViewer.js         Read-only viewer and its options menu (Copy ID /
                          Copy content, sent to the host as copyToClipboard;
                          Open in Markdown preview, disabled without a description).
                          openNotePreview() is shared with the card's View button.
                          Checks tasks of a task group; refreshView() keeps the
                          open viewer in line with each state (§11). Archived
                          notes: no Edit, read-only checklist.
    taskEditor.js         The note editor's task rows: add, remove, check,
                          drag and Alt+Up/Down reordering, Focus mode (§11).
    taskProgress.js       buildProgressBar() and the task checkbox, shared by
                          cards, the viewer, and the editor (§11).
    categoriesModal.js    "Manage Categories" modal.
    typesModal.js         "Manage Types" modal and the icons picker.
    weeklyReport.js       Weekly report modal.
    emojiPicker.js        Emoji picker, shortcuts, palette editor (§5).
    limitCounter.js       The length counter next to a text field: bindLimitCounter(),
                          refreshLimit() (code that sets `.value` calls it), isOverLimit().
                          Used by the note form and the Work Pause editor (§12).
    workPausePanel.js     Work Pause note panel (§10).
    dataFileLockPanel.js  The data file lock notice: the whole page while the data file
                          is from a newer MindStream (see "Data file lock").
    messages.js           Host messages: state updates and open requests.
    agentJobs.js          The activity bar at the bottom: one row per open agent upload
                          (client, the note's title, Cancel), a summary line for two or
                          more; agentJobFor() and isAgentLocked() (§13 "Locks").
    focusCategory.js      An agent's request to show a category (§13): the page checks that
                          nothing is open, changes the filter, and always answers. list.js
                          `revealNote()` lifts the type and priority filters that hide the
                          note, opens its group, scrolls to it, and flashes it.
  sidebar.css             Webview styles (§4).
  mcpConnect.js/.css      The connect panel page: a status strip, the list of the clients (a
                          button row each), a client page (tabs when a client has more than
                          one way, a copy button for each pasted value, read-only examples, a
                          show button for the header), and the footer buttons. Draws what
                          the host sends; never holds the token. A `status` message updates
                          the strip and the copy buttons in place (applyStatus()); only `list`
                          and `client` draw the page. Own stylesheet; loads tooltip.js.
  tooltip.js              Reusable data-tooltip system (see §3 below),
                          loaded as a global before sidebar.js.
  iconClass.js            iconClass(): builds a safe codicon CSS class from
                          an icon name, loaded as a global before sidebar.js.
  defaultType.js          resolveCategoryDefaultTypeId(): resolves the type id to
                          pre-select for a category when adding a note, loaded as
                          a global before sidebar.js.
  emoji.js                splitEmojis(): splits a plain text sequence into
                          individual emoji (Intl.Segmenter grapheme clusters),
                          loaded as a global before sidebar.js.
  dropdown-menu.js/.css   DropdownMenu: standalone, dependency-free menu
                          component (radio groups, checkboxes, items, labels,
                          separators, disabled items, WAI-ARIA keyboard).
                          Reads no project globals, so it can move to a shared
                          library unchanged. See §8.
  linkPath.js             fitPath()/pathCandidates(): picks the longest form of a file path
                          that fits a width (pure, loaded as a global before sidebar.js).
                          See section 9.
  viewOptions.js          ViewOptions: group/sort/priority-filter rules and the
                          View menu entries (pure, no DOM). See §7.
  workPause.js             WorkPause: view/edit/cancel rules of the Work Pause note,
                          its age, the earlier-break choice, the editor hint, the
                          draft preview, and the formatting example note
                          (pure, no DOM, loaded as a global before sidebar.js).
                          See §10.
  noteForm.js              NoteForm: snapshot(), hasChanges(), closeAction(): whether closing the
                          note form would lose changes (pure, loaded as a global before
                          sidebar.js). See §12.
  taskList.js              TaskList: isTaskGroup(), progress(), move(),
                          focusAvailable() for task group notes (pure, loaded as
                          a global before sidebar.js).
                          See §11.
  dateFormat.js            DateFormat: formatDate() (dd/MM/yyyy) and formatDateTime()
                          (dd/MM/yyyy hh:mm:ss AM|PM, 12-hour; used for the Created /
                          Updated line of the note viewer and the Work Pause dates),
                          both in local time, "" for a missing or invalid value
                          (pure, loaded as a global before sidebar.js).
  fieldLimit.js            FieldLimit: parseMax(), isOver(), shouldShow() (from 80% of a
                           limit), counterText() ("1,234 / 300"), describe(): the rules of
                           the length counter of a text field (pure, loaded as a global
                           before sidebar.js). See §12.




test/
  helpers.ts              InMemoryStorage: IStorage fake used across unit tests.
  *.test.ts                Mocha + ts-node unit tests per module (no vscode
                         dependency in the tested modules themselves).

e2e/
  helpers.ts              launchVscode(), the `launch` test fixture, and the sidebar
                         helpers. See "End-to-end tests" below.
  *.spec.ts                Playwright specs that drive a real VS Code window.
                           `Session.userData` is the window's user-data dir: a spec
                           can rewrite its `User/settings.json` while it runs.
                           `LaunchOptions.home` sets the window's HOME/USERPROFILE
                           (removed on close), for files written under the home.

playwright.config.ts      Playwright config: testDir e2e, one worker, HTML report.
```

### Webview app (`media/sidebar/`)

- `esbuild.js` bundles `media/sidebar/main.js` into `dist/media/sidebar.js`
  (`format: "iife"`, `platform: "browser"`, a sourcemap outside
  `--production`); `--watch` rebuilds it too. `npm run compile` builds for
  development (sourcemaps, `extension.js` not minified); `vscode:prepublish`
  (run by `vsce package`) builds with `--production` (minified `extension.js`,
  no sourcemaps and no `sourceMappingURL`), so the VSIX never points to a map it
  does not contain. `getHtml()` loads that one file
  after the global helper scripts. `copyMedia()` copies only top-level `media/`
  files, so the module sources never reach `dist/` or the VSIX.
- The modules use `import`/`export` (eslint `sourceType: "module"`, strict
  mode). They also read the globals of the classic `media/*.js` helpers
  (`iconClass`, `ViewOptions`, `WorkPause`, `DropdownMenu`, ...), listed in
  `eslint.config.js`.
- **A module only declares things at load.** Listeners, `DropdownMenu.create()`
  and other startup work go in the module's `init*()` function, and only
  `main.js` calls those, in a fixed order: the emoji picker's document
  listeners before the icons picker's, the View menu's close handler before
  the viewer menu's, and the Esc router last. Allowed at load: the `vscode`
  handle and saved state in `core.js`, element lookups, and the link-row
  `ResizeObserver` in `linkBadge.js`.
- **Mutable state stays in its module.** A `let` that another module needs is
  read or changed through a function (`takePendingFlashId()`,
  `isWorkPaused()`, `handleWorkPauseDiscardAnswer()`), never imported. Shared
  UI state lives in `state` (`core.js`).
- **A state message never overwrites what the user set by hand in the open
  form.** Every host answer (an emoji recorded, a resized description, an
  agent's change) arrives as a `state` message. `messages.js` re-applies the
  form direction (`applyFormDirection()`) only when `mindstream.ui.direction`
  changed since the last message; `openAdd()` and `openEdit()` apply it when a
  form opens. So a direction switched by hand (Ctrl+Shift in the field) stays
  while the form is open, a new form starts from the setting, and changing the
  setting with the form open applies it. Nothing is stored. The task list takes
  the direction only when its rows are rebuilt, never on a `state` message.
- **Logic that needs unit tests goes in a classic `media/*.js` file** (one
  global plus a guarded `module.exports`, like `viewOptions.js`): Mocha runs
  the tests as CommonJS and cannot load the ES modules.
- Import paths are lowercase and relative (`./core.js`): two spellings of one
  path create two module instances, and `acquireVsCodeApi()` throws when it
  is called twice.

### End-to-end tests (`e2e/`)

`npm run test:e2e` compiles the extension, then runs Playwright specs against a
real VS Code window. `npm test` never runs them (Mocha's spec is
`test/**/*.test.ts`).

- **Minimum VS Code.** `npm run test:e2e:min` runs the same specs on the
  lowest version `engines.vscode` allows, through `playwright.min.config.ts`:
  that file re-exports `playwright.config.ts` unchanged and only sets
  `MINDSTREAM_E2E_VSCODE_VERSION` (read with `minVscodeVersion()`), which
  `e2e/profile.ts` hands to `@vscode/test-electron`; the default stays
  `stable`, and `MINDSTREAM_E2E_VSCODE` still wins. The Playwright Test for
  VS Code extension lists both config files (gear icon of its panel), so a
  test can be run from it on either version; it does not run `npm run compile`,
  so build first (`npm run watch`), and it uses its own reporter. The minimum
  run is never part of `npm test` or `npm run test:e2e`: run it on request and
  before a release.
  `npm run test:release` runs `npm test`, `test:e2e`, then `test:e2e:min`,
  stopping at the first failure. A spec that fails only there is either a
  selector that differs in the older workbench or a real use of something newer
  than the minimum: tell them apart before touching the spec.
- **The Markdown line-break contract** (`test/markdownLineBreakContract.test.ts`, part of
  `npm test`). The line-break preview depends on `env.currentDocument`, which
  VS Code does not document, so `tsc` cannot see it disappear. The test reads
  the real source of the Markdown extension (`markdownEngine.ts`,
  `markdownExtensions.ts`, `commands/refreshPreview.ts`, from GitHub) for the
  minimum release, and fails when a fact is gone
  (`scripts/markdownLineBreakContract.ts`: `missingContractFacts()`). The same check on the
  newest stable release is manual, not part of `npm test` (it needs the network
  and that release keeps moving): `npm run check:markdown-line-break-latest`
  (`test/manual/markdownLineBreakContractLatest.check.ts`). Neither checks `main`, which changes
  daily. Without a network the unit test skips with a message; a missing file
  (404) or a missing fact fails. It proves the text is present;
  `e2e/preview-line-breaks.spec.ts` (also on the minimum) proves the behavior.

- `launchVscode()` starts Electron through Playwright's `_electron.launch` with
  the VS Code build cached in `~/.vscode-test` (resolved by
  `@vscode/test-electron`; `MINDSTREAM_E2E_VSCODE` overrides it for offline
  runs). Each window gets its own temp workspace, user-data dir, and
  extensions dir, loads this repo as `--extensionDevelopmentPath`, and runs
  with `--disable-extensions`, so the bundled Copilot and other extensions
  never interfere. No Playwright browsers are downloaded.
- `e2e/profile.ts` prepares every window's fresh user-data dir
  (`prepareUserData()`): a `User/settings.json` (`chat.disableAIFeatures` on,
  secondary side bar hidden) and, when a local profile exists, the window
  rectangle (written to `storage.json`) and the sidebar width (a copy of
  `state.vscdb`, where VS Code keeps `workbench.sideBar.size`). `window.zoomLevel`
  stays at its default (0).
- The local profile lives in `e2e/.profile/` (`window.json`, `state.vscdb`), is
  git-ignored, and is optional: without it every window opens with VS Code's
  defaults and no test depends on it. `npm run e2e:profile`
  (`e2e/capture-profile.ts`) opens a window, waits while you place, size, and
  widen the sidebar by hand, and saves the layout once you close the window
  (VS Code writes both only on close). Only the window rectangle is taken from
  `storage.json`, because the rest holds machine ids.
- The `launch` fixture (`test` from `e2e/helpers.ts`) closes every window and
  deletes its temp dirs, and attaches a screenshot when a test fails.
- A seeded data file is written before VS Code starts (`buildData()`, or
  `rawData` for a broken file); `readData()` / `waitForData()` read the file the
  extension writes.
- Code links: `files` writes workspace files before launch, `seedLink()` builds
  the link the editor command would store (with the real `buildLink()`), and
  `writeWorkspaceFile()` / `fs.rmSync` change or delete the file while the
  window is open to exercise `resolveLink()` (follow, `changed`, `missing`).
  To create a link through the UI, right-click the target line and wait for the
  status bar to show that line before choosing "Add note to this line" (or
  "Add note to selected lines" when several lines are selected): the command reads
  the cursor when it runs, which is a moment after the click.
- MCP specs (`mcp*.spec.ts`) give every window a free `mindstream.mcp.port`, so a test never
  touches 18741 on the developer's machine. `e2e/mcpAgent.ts` holds the helpers: `Agent`
  connects the official v2 client with the address and token that "Connect an AI agent
  (MCP)" panel gave (the copy buttons of the Any other agent page), so a spec drives MindStream the way a
  user's agent does. Two windows cannot share one user-data folder (the second VS Code
  process exits), so routing between windows is tested in `test/` (three windows in one
  process) and checked by hand (plan section 9.2).
- `launchVscode()` writes `mindstream.mcp.enabled: false` into every window's settings, so a test that has
  nothing to do with MCP never opens (or fights over) the fixed port 18741, which the developer's own VS
  Code window may hold. A test of MCP passes `"mindstream.mcp.enabled": true` with its free
  `mindstream.mcp.port` (every `e2e/mcp*.spec.ts` does).
- `e2e/mcp-enabled.spec.ts` covers `mindstream.mcp.enabled`: a window started with it off opens no
  port, and a setting rewritten in the running window's `User/settings.json` (as
  `e2e/form-direction.spec.ts` does) starts or stops the server with no reload.
- A step that asserts a command is hidden from the palette (work paused) uses
  `expectCommandHidden()`: it types the title, checks no entry matches, and
  always closes the palette, so it can never cover the sidebar's More button.
- The sidebar webview is a nested frame: `showSidebar()` opens the view and
  returns the frame whose URL is `fake.html` and that contains `#toolbar`.
- `runCommand()` uses the Command Palette by title. Commands hidden from the
  palette (resume work) are reached with `clickMoreMenuItem()`, which clicks
  the `More` action in `.part.sidebar .title-actions`.
- Run from VS Code's integrated terminal (or any process started by VS Code),
  the inherited `ELECTRON_RUN_AS_NODE` makes every launch fail with "Process
  failed to launch!". Unset it first (`env -u ELECTRON_RUN_AS_NODE npm run test:e2e`).
- A real window appears while tests run, and the workbench selectors
  (`.part.sidebar`, `.quick-input-widget`, `.notifications-toasts`) are
  VS Code internals: keep them in `e2e/helpers.ts`.

### Data flow (high level)

1. `activate()` builds a `StorageService` bound to the open workspace folder.
2. `ItemsStore` / `TypesRegistry` / `CategoriesRegistry` are constructed with
   that single `StorageService` (implementing `IStorage`), so all three
   share the same in-memory `MindStreamData` and persist to the same
   `.vscode/mindstream.data.json`.
3. `NotesService` is constructed over those registries, `WorkPauseStore`, and
   `LinkTracker`; every change to the data goes through it (see "NotesService").
   `SidebarProvider` renders the webview; it receives messages from the webview
   app (`media/sidebar/`) via `webview.onDidReceiveMessage`, delegates them to
   `SidebarController` (which writes through `NotesService` and asks for
   confirmations through `SidebarUi`), then calls `postState()` to push the
   updated state back to the webview. `NotesService.onDidChange` refreshes the
   view after a change stored by any other caller
   (`SidebarProvider.onDataChanged()`, skipped while a webview message is being
   handled, which refreshes once at its end).
4. Commands registered in `extension.ts` (Command Palette / view-title menu)
   call the `commands.ts` handlers (with an injected `CommandsDeps`), which
   in turn call into the registries/`SidebarProvider` methods or the
   `export.ts` / `report.ts` pure functions for Markdown/JSON/weekly-report
   export and JSON import.
5. `extension.ts`'s `watchDataFile()` registers a `vscode.FileSystemWatcher`
   on `.vscode/mindstream.data.json` inside the open workspace folder. Every
   `onDidChange`/`onDidCreate`/`onDidDelete` event goes through a `debounce()`-wrapped
   handler (200ms, `util.ts`) that calls `storage.reloadIfExternal()` and
   only calls `sidebar?.refresh()` when that returns `true`. This keeps the
   sidebar in sync when `mindstream.data.json` is edited outside this extension
   instance (manual edits, `git checkout`/`pull`, dev scripts, another VS
   Code window), without reacting to the extension's own writes (see
   "Safe writes / external-change detection" below). The `mindstream.refresh`
   command also calls `storage.reloadIfExternal()` before `sidebar?.refresh()`,
   so an explicit refresh never has to wait for the watcher.
6. `extension.ts` also subscribes to
   `vscode.workspace.onDidChangeConfiguration`; when
   `affectsConfiguration("mindstream")` reports a change, it calls
   `sidebar?.refresh()` so settings (e.g. UI direction, copy options) reach the
   webview immediately, without reopening the panel.
7. `SidebarProvider.refresh()` also publishes the Work Pause lock as the VS Code
   context key `mindstream.workPaused`, so the title-bar buttons and the
   More menu follow it (see §10).
8. An agent's request reaches the notes through `McpController` (see §13): the router
   window picks the window that owns the `workspace` folder, that window's tool handler
   calls `NotesService` (a write) or `NotesQuery` (a read), and `NotesService.onDidChange`
   refreshes the sidebar exactly as it does for a change made in the sidebar.

### Key conventions to keep in mind

- **Stable ids, not labels.** Items reference `typeId` / `categoryId`;
  renaming a type/category never breaks existing items.
- **No native `<select>` in the webview.** Always use
  `renderCustomSelect()` / `bindCustomSelect()` from `media/sidebar/customSelect.js` for a
  single-value select; use `DropdownMenu` (`media/dropdown-menu.js`, §8) for a
  menu of grouped options, toggles, or actions.
- **Priority is optional per note.** An absent `priority` key means
  "unassigned" and is never read as a default level. See §7.
- **Constructor injection over globals.** See §1 above — the same pattern
  used for `IStorage` should be followed for any new shared service
  (including the `OutputChannel`).
- **Safe writes / external-change detection.** `StorageService` always
  writes to a temp file then renames, to avoid corrupting
  `.vscode/mindstream.data.json` on crash. It also tracks the raw text of its own
  last load/save (`lastKnownText`). `reloadIfExternal()` re-reads the
  backend and only replaces the in-memory data (returning `true`) when the
  text differs from `lastKnownText` - a plain `===` comparison, not a
  timing-based flag, so it never misses or misfires regardless of how fast
  filesystem-watcher events arrive. When the text matches, it is either no
  change at all or an echo of this same instance's own write, and
  `reloadIfExternal()` returns `false` without touching `this.data`.
- **The data file is never overwritten when it cannot be trusted.** See
  "Save guard" below.

### Save guard (`storage.ts`)

Not every write comes from the user: background link tracking and, later,
automated callers write too. A refused or failed write therefore changes
nothing at all, and its message alone explains it.

- `parseDataText()`: no file, an empty file, or whitespace (a leading BOM is
  ignored) is a new project with default data. Invalid JSON or a value that is
  not an object (`null`, an array, a number) is a `StorageProblem` of kind
  `invalid`, never a reason to start over. For broken JSON the message gives
  only the line and column (`jsonErrorPlace()`): the parser's own text is never
  shown, because some of its messages quote the file.
- `forDir()`'s `load()` returns `null` only for `ENOENT`; any other read error
  is thrown and becomes a problem of kind `unreadable`.
- A file whose `version` is higher than `DATA_VERSION` is a problem of kind
  `newer` (`newerProblem()`, which keeps the file's version in `fileVersion`): it
  is not normalized, never read as data, and never overwritten. It also turns on
  the data file lock (see "Data file lock" below).
- **A field written twice (`findRepeatedKey()` in `dataValidator.ts`).**
  `JSON.parse` keeps the last of two same keys without a word, and a Git merge
  that keeps both sides of two new notes can leave one object with the fields of
  both, so a note would be lost with no sign. `parseDataText()` scans the text
  after the version check and before `findDataFault()`; a repeated key is an
  `invalid` problem with its line and column, never the key or a value. It runs
  only when the text on disk changed, not on saves, and not on Import JSON.
- **The storage gate (`dataValidator.ts`, file `04` I9 and I6).** `findDataFault()`
  is pure and returns the first stored value that breaks an official limit or
  format, as `{ where, rule }` (the collection, the entry number and its ID
  when that ID is valid, the field path; the length against the limit or the
  expected form), never the value. It runs in three places: in
  `parseDataText()` after the version check and before `normalizeData()`
  (a fault is an `invalid` problem, which stops the workspace), in
  `validateImportData()`, and on every candidate in `saveData()` after
  `assignRevs()` and before the text is made (a fault refuses the save with
  `WRITE_FAILED`, `candidateRefusedMessage()`, `CANDIDATE_REFUSED_AGENT_REFUSAL`,
  memory restored, the workspace not stopped; `InMemoryStorage` does the same).
  The rule: a stored value is valid when the input checks that write it would
  accept it unchanged. Checked: `version`; `workspaceID` (8 alphabet
  characters); every note, type and category `id` and every `typeId`,
  `categoryId` and `defaultTypeId` (`idFault()`: alphabet, length, check
  character; as written, no case folding), ids distinct per kind; note title
  (one line, no outer spaces, not empty, 300); `status` (required, known);
  `priority`, `archived`, `rev` (a safe integer of 1 or more), `description`
  (text, at most `MAX_NOTE_DESCRIPTION` 100,000 UTF-16 units; lowering the
  constant later would stop a workspace that holds a longer one); the link
  (`filePath`, lines, `state`, the anchor lines as link tracking stores them:
  1 to 5 lines of at most 200 characters, no outer spaces); tasks (at most
  `MAX_TASKS` 40, each title one line, not empty, at most `MAX_TASK_TITLE` 250,
  `completed` a boolean); type and category labels (folded form, 80); the type
  icon (60, codicon characters); the Work Pause note (text 10,000, `updatedAt`
  empty or a date, `paused` a boolean and never true with an empty text). An
  absent field keeps its default (`normalizeData()`); unknown keys (an
  `images` list) are kept unread. So `normalizeData()` repairs nothing on data
  that reached it: its cleaning only fills absent fields.
- **Unknown fields survive a save.** `normalizeData()` copies every key of the
  file (top level, notes, types, categories) and overwrites only the known ones
  after cleaning; `workPauseNote` stays the last key. Tasks, links, and anchors
  are loaded by `normalizeStoredTasks()` / `normalizeStoredLink()`, which keep
  their extra fields; `sanitizeTasks()` / `sanitizeLink()` (webview, editor
  input) still keep only the known fields, so a caller cannot inject keys. A
  field that an older version can safely ignore does not raise `DATA_VERSION`;
  a change that would break the meaning for it does (see the comment on
  `DATA_VERSION` in `models.ts`).
- **`workspaceID`** (the project's own id, the second key of the file after
  `version`) is created in memory by `createEmptyData()` and by
  `normalizeData()` when the file has none; a present value is kept as written.
  A load or a reload never saves it: the first successful save of any kind
  writes it. `isWorkspaceIdStored()` tells whether the file holds it. The first
  JSON export (`exportJson`) saves the project first through every write
  refusal (`NotesService.storeWorkspaceId()`): a refused save writes no export,
  and an export that fails after that save reports both outcomes ("Project
  identity saved; export failed"). No other export saves.
- **Revision token (`rev`, `revision.ts`).** Every note stores `rev`, a safe
  whole number of 1 or more that only MindStream sets. `saveData()` sets it on
  every note before the text is made (`assignRevs()`), from the notes as last
  saved or loaded (`committedNotes`, a copy that in-place edits cannot reach):
  a new id gets 1; a note whose title, description, type, category, status,
  priority, archived flag, or ordered tasks differ gets the saved `rev` + 1;
  any other note keeps the saved `rev`, whatever value the caller left on it.
  So every save path counts the same way (`ItemsStore` and
  imports), a write that changes nothing visible does not move it, and link
  tracking (`setLink`, `mapLinks`, the deferred save) never does: only Import
  JSON passes `{ linkChangesCount: true }`, so there a different linked file
  or line counts. A `rev` that would pass `Number.MAX_SAFE_INTEGER` refuses the
  whole save with `WRITE_FAILED` (`revOverflowMessage()`,
  `REV_OVERFLOW_AGENT_REFUSAL`), memory restored. `InMemoryStorage` (tests)
  counts the same way.
- **Loading and outside changes.** `normalizeData()` keeps the `rev` and gives 1
  to a missing one (a present invalid one never reaches it: the gate refuses the load). After an outside change of the file,
  `reloadIfExternal()` compares each note with the one in memory, field by
  field and with the link (`reconcileRevs()`): a note only in the file keeps
  its `rev`; with other content the file's `rev` is kept when it is higher,
  otherwise the note gets the window's `rev` + 1; with the same content the
  greater of the two is kept. `lastKnownText` stays the raw text; the
  reconciled data becomes `committedText`, so a failed save restores the
  reconciled values. A reload never saves; the next save writes them.
- `validateImportData()` refuses a file with `version > DATA_VERSION`, a file
  without the three lists, and a file that `findDataFault()` refuses, before
  any dialog or backup. An older file (or one without `version`) is accepted and
  goes through `normalizeData()`, like a data file being loaded.
- **What an agent is told never names the data file.** A `StorageError` carries
  `message` (for the user: names the file, says how to fix it) and `agentRefusal`
  (`{ message, fix }`, for an automated caller). `toToolError()` sends only
  `agentRefusal` (or `GENERIC_AGENT_STORAGE_REFUSAL` when it is missing), and
  `project_summary.storageProblem` is `agentRefusalText(blockedSaveAgentRefusal())`.
  Those texts say the kind of problem and what to tell the user (never the data
  version read from the file); for a failed
  write only the system error code (`EACCES`) is kept, never a path or file content,
  and they never tell the agent to open, fix, restore, or move the file.
  `isDataFilePath()` makes `NotesService.linkFor()` refuse a code link to the data file
  (`LINK_INVALID`) and `NotesQuery.getNoteLink()` answer `excerptError: "dataFile"` for one
  that already exists, before any file access. `test/agentSafeReplies.test.ts` holds all of it.

### Export Markdown (`commands.ts`, `export.ts`, `exportSelection.ts`)

`exportMarkdown` is read-only: it never writes the data file, so it needs no
save guard, and `unlessWorkPaused` still keeps it off while work is paused.

1. No notes at all: an information message, nothing else.
2. `deps.pickExportScope()` asks **Everything** (every note, archived ones
   included) or **Custom…**. Cancelling ends the command.
3. **Custom…** asks, in order, with `deps.pickMany()` (a multi-select
   `showQuickPick`): the four statuses (all ticked) plus **Include archived
   notes** (not ticked), then the types, then the categories that the notes use
   (all ticked). A types or categories list is skipped when the notes use only
   one. Cancelling any list ends the command. `filterNotes()` applies the
   answers.
4. A choice that matches no note shows a message and opens no save dialog.
5. With `mindstream.markdownCheck.warn` on (`deps.markdownCheckEnabled()`, read
   when the export runs), `checkNotes()` reads the title, the description, and
   the task titles of the chosen notes. When a note has a problem, a modal
   warning (`deps.showWarningMessage`) lists up to five notes with the first
   problem of each and offers **Export anyway**, **Cancel**, and **Don't show
   again** (`deps.disableMarkdownCheck()` turns the setting off, then the export
   goes on). Cancelling or closing the warning ends the command before the save
   dialog. Nothing is written to the data file, and no text is changed.
6. The save dialog title reads `MindStream: N notes will be exported`.
7. `buildMarkdownExport(items, types, categories, { notes })` writes the notes
   with the title, the description, and the task titles exactly as stored. Before
   every note except the first it writes three paragraphs that hold only
   `U+3164`, each between blank lines (a letter, so Markdown keeps it as an
   empty-looking paragraph that tools do not strip). A blank line always
   separates the `---` divider from the first one, so it never becomes a
   heading.

Nothing else in a note's text changes: the type, status, category, and date
lines are written as they are.

Tests: `test/exportSelection.test.ts`, `test/export.test.ts`,
`test/commands.test.ts`, `test/markdownCheck.test.ts`, `e2e/markdown-check.spec.ts`.

### Markdown check (`markdownCheck.ts`, `markdownWarning.ts`)

A note is stored and exported exactly as the user wrote it. MindStream never
changes its text, not when it is saved, not when a preview shows it, and not when
it is exported. `markdownCheck.ts` (no `vscode`) only reads a text and reports
what a Markdown preview hides or changes.

- **Rules.** A rule exists only when the preview hides text or changes the
  structure, the Markdown rules make it certain, and nobody writes it on purpose.
  `checkMarkdown(text)` returns `{ rule, line, message }` in line order for:
  `hiddenTag` (a tag whose name is not in `KNOWN_HTML_ELEMENTS`, such as
  `<type>`), `headingByDivider` (`---` or `===` directly under a paragraph line),
  `unclosedCodeBlock` (a fence that never closes; reported on the opening line),
  and `hiddenBackslash` (a backslash before punctuation in a Windows path that
  starts with `C:\` or `\\server\share`, or one that ends a line while the
  paragraph goes on; `\\` and a backslash before a letter or digit show as
  written and are not reported).
- **What is never read.** Code fences (an unclosed one runs to the end), code
  spans, indented code, a tag with a backslash, comments, and automatic links.
  A heading, a list, `&amp;`, `*`, `_`, a broken link, and text that looks like
  code are left alone because a writer may mean them.
- **Title and tasks.** `checkInlineText()` reads one line for `hiddenTag` and
  `hiddenBackslash` only. `checkNotes()` combines the title, the description, and
  the task titles into `NoteWarning { title, problems }` for the export.
- **Preview warning.** `NotePreviewEditor.open()` calls its `onOpened` callback
  after it opens a new preview tab of a note (a tab that is already open is only
  shown again, with no callback), with the stored description.
  `DescriptionEditor.open(..., preview)` calls `onPreviewOpened` with the draft's
  live text when `showPreview()` opens a new preview tab (it resolves `false` when
  it only shows an open one). Both are wired to `warnAboutPreview()`, which shows
  a non-blocking warning with a **Don't show again** button built by
  `previewWarning()` (the first three problems with their line numbers, then
  `+N more.`). The check runs once at opening, never on a later change.
- **Setting.** `mindstream.markdownCheck.warn` (boolean, default `true`; only an
  explicit `false` turns it off, `isMarkdownCheckOn()`) controls the preview
  warning and the export warning. `turnMarkdownCheckOff()` writes `false` to the
  Workspace settings when the setting is set there, and to the User settings
  otherwise.
- **Agents.** `MARKDOWN_RULE` (`src/mcp/toolKit.ts`) is one sentence in the agent
  rules and in the server instructions: note text is shown in a Markdown preview,
  so keep to plain Markdown. MCP tools return no Markdown warnings and do not
  read the setting.

### Import JSON (`commands.ts`, `importMerge.ts`, `importBackup.ts`)

Everything is computed in memory; the data file is written once, at the end.
The file must pass `validateImportData()` (the storage gate, see "Save guard")
before anything is shown; a refused file leaves no backup.

- **Same project or another one (file `04` I5).** The file's `workspaceID` is
  read from the raw JSON before `normalizeData()` (which would create one).
  Equal to the project's: Merge as below (`planMerge`). Different or absent:
  Merge only adds (`planForeignMerge`): every note gets a new id; a type
  matches by `labelKey()` or is added with a new id; the file's built-in
  category (`00000012`) and any category named like the built-in go to the
  built-in, another category matches by name or is added with a new id and its
  `defaultTypeId` remapped (dropped when the file has no such type); a
  reference the file cannot resolve gets one new id per distinct value, in its
  own kind (`IdRemap`); a matched entry keeps its own name and settings; the
  notes keep their other keys. The dialog says "another project" (or "no
  workspaceID") before the choice; importing the same file twice adds its
  notes twice. Before such a Merge, `findDuplicateLabels()` refuses when two
  types (or two categories) of the project share a `labelKey()`, naming both,
  before any backup or save. Replace keeps the file's ids and the project's
  own `workspaceID`.
- **Preview.** Before the Merge/Replace dialog (the only question asked), the
  plan runs once so the dialog shows what Merge would add, update, keep, and
  match. After the dialog `importJson` reloads (`reloadIfExternal()`), checks
  Work Pause and the storage problem again, and computes the plan again on
  `storage.getData()` (the file may have changed meanwhile). A Merge that
  changes nothing writes nothing and says so.
- **Types and categories.** Matched by name first (`labelKey()`: trimmed,
  repeated spaces folded, case ignored), then by id (the same entry renamed on
  one side). A name match wins over an id match. The current entries never
  change; new ones are added with an `order` after the last one. One map from
  every imported id to its final id is applied once to `typeId` and
  `categoryId` of the imported notes and to `defaultTypeId` of the imported
  categories, so a note is never moved twice.
- **Notes.** A new id is added; a note that looks the same as the current one
  is skipped (`sameNoteContent()` compares only what the user sees: title,
  description, type, category, status, priority, archived, tasks, and the
  linked file and lines; every date, the link's state and code snapshot, and
  any other key such as an old `statusHistory` are left out, so a note saved
  again without a visible change is skipped and the current one keeps its
  dates). For a note with a current id and a visible difference, the newest
  wins with no question (`isNewer()` on `updatedAt`): a newer imported note
  replaces the current one in place, with all its fields; an older one, a tie,
  or a missing or invalid date keeps the current one. `updatedAt` changes on
  every user edit (fields, status, archive, a task, a type reassignment) and
  not on a link state update, so it marks the last change by the user. Merge
  never removes a note, and the current Work Pause note is kept.
- **Revision tokens.** Both modes ignore the `rev` values of the file: the
  save (`{ linkChangesCount: true }`) gives a new id 1, a note whose visible
  content (its link included) changed its current `rev` + 1, and keeps the
  current `rev` of any other note.
- **Backup.** Right before `saveData()`, for Merge and Replace, when the current
  data has at least one note: `createImportBackup()` copies the data file byte
  for byte (or writes the data in memory when there is no file yet) to
  `CommandsDeps.importBackupDir` (`~/.mindstream-notes/`, on the machine where
  the extension runs) as
  `<workspace-name>.<yyyy-MM-dd-HH-mm-ss>[-N].mindstream.data.json` (local time,
  never overwriting). A failed backup stops the import with nothing changed; a
  failed save removes the backup. The closing message names the backup.
- **Tests.** `test/importMerge.test.ts`, `test/importBackup.test.ts`,
  `test/commands.test.ts`, and `e2e/import.spec.ts` (uses `LaunchOptions.home`
  so the backup goes to the test's folder, and VS Code's in-window file picker).
- While `getProblem()` returns a problem, the last good data stays in memory
  and `saveData()` throws `StorageError` (`code` `STORAGE_BLOCKED`) before any
  write, so no `.tmp` file is created. A write that fails throws `WRITE_FAILED`
  and removes the `.tmp` file. The final rename goes through `renameWithRetry()`,
  which retries `EPERM`/`EBUSY`/`EACCES` up to 5 times (20 ms growing pause)
  because on Windows another process (antivirus, indexer) can hold the target
  for a moment; any other error is thrown at once.
- Serializing happens inside the guard: a value that cannot be turned into text
  (a BigInt, a circular object, or a text longer than the engine allows) is
  refused with `WRITE_FAILED` (`serializeFailedMessage()`), memory is restored,
  and no `.tmp` file is created. `InMemoryStorage` mirrors this.
- Every failed `saveData()` restores the in-memory data from the last saved or
  loaded text (`committedText`), so a caller that mutated `getData()` in place
  leaves no change behind. `InMemoryStorage` (tests) mirrors this through its
  `problem` field; `BLOCKED` in `test/helpers.ts` is a ready-made problem.
- `StorageError.message` is complete: `Not saved: <reason> Nothing was changed.
<how to fix>` (`blockedSaveMessage()`, `writeFailedMessage()`,
  `serializeFailedMessage()`).
- Recovery: the problem clears when the file becomes valid, returns to the last
  saved text (a lock released), or is deleted. A deleted file never wipes the
  data in memory; the next save writes it again.
- `extension.ts` calls `createStorageNotifier().check()` after activation, every
  watcher reload, `mindstream.refresh`, and window focus while a problem is set;
  `describeStorageTransition()` (compared by problem kind) decides whether to
  warn that saving is off or to say that it is back on.
- Callers: `SidebarProvider.handleMessage` and `resumeWork` show the
  error and refresh the view; `LinkTracker` drops refused background writes
  silently (`flush`, `applyRename`, `applyDelete`, `setLink` calls), and
  `resolveItem` still returns the resolved location; `importJson` reports the
  problem before opening any dialog and catches a save refused later.
- `LinkTracker` saves on its own, so before each write it calls the
  `pickUpOutsideChange` callback from `extension.ts` (`reloadIfExternal()`, then
  the same refresh as the watcher). Without it, a save made right after a
  `git checkout` or `git pull`, before the watcher event, would write the
  previous branch's notes over the new file.

### Data file lock (`dataFileLock.ts`)

The stopped workspace (file `04` I9). A `newer` problem (the file holds notes
this version cannot read) and an `invalid` one (a broken file, or a value the
storage gate refuses, see "Save guard") are not passing problems like a file
locked for a moment: the data in memory is not the user's notes, or is an
older copy that must stay private. While `dataFileLockOf(storage.getProblem())`
returns a view (`isStoppedBy()` in `storage.ts`), MindStream shows only a
notice and hides everything that uses the notes. An `unreadable` problem keeps
the normal page and the warning. The `invalid` notice names the place and the
rule from the problem message, never the value, and links to the FAQ section
"MindStream stopped: the data file is not valid" (`INVALID_DATA_FILE_HELP_URL`).
The context key keeps its old name `mindstream.dataFileNewer` for both kinds.

- **Notice.** `SidebarProvider.postState()` sends only `{ type: "state",
dataFileLock }` (title with the file's data version, the reason, the two ways
  out, and the FAQ link). `media/sidebar/dataFileLockPanel.js` writes every text
  with `textContent`, gives the link an `href` only when it is `https://`, and
  sets `body.data-file-locked`, whose CSS hides every other top-level element,
  the Work Pause note included (`body.work-pause-locked` does not apply while
  `data-file-locked` is set). `messages.js` applies it before any other message
  and ignores every other message while locked. The link is an absolute GitHub
  URL (`NEWER_DATA_FILE_HELP_URL`) to the FAQ section "The data file is from a
  newer version of MindStream"; the webview host opens it in the browser.
- **UI.** `SidebarProvider.refresh()` sets the context key
  `mindstream.dataFileNewer` (also once in `activate()`), and closes an open
  description tab. Every `when` clause in `package.json` (title bar, the More
  submenu itself, the editor menu, the Command Palette, the Quick Note
  keybinding) has `!mindstream.dataFileNewer`. The activity-bar badge is cleared.
- **Code.** In `extension.ts`, `unlessWorkPaused` wraps every note command in
  `guardWhenDataFileLocked()` too; `pauseWork()` and `resumeWork()` check the
  lock themselves. `SidebarProvider.handleMessage()` runs only
  `isAllowedDuringDataFileLock()` messages (`refresh`). Every MCP tool, reads
  and `focus_category` included, first runs `NotesService.checkNotStopped()`
  (`toolKit.defineTool`), which reloads and refuses with `STORAGE_BLOCKED`
  while stopped; `NotesService.beginWrite()` checks the storage problem before
  Work Pause (file `13` K9), so a stopped and paused workspace answers
  `STORAGE_BLOCKED`.
- **Recovery.** The notice goes away by itself when the file changes (updated
  MindStream, a moved or replaced file): the file watcher reloads, refreshes the
  view, and the notifier says that saving is back on. `test/dataFileLock.test.ts`
  checks that every visible menu entry and keybinding carries the clause.

### Archived notes are read-only (`itemsStore.ts`)

Archiving freezes a note. The rule lives in `ItemsStore`, so the sidebar and
any automated caller get the same answer.

| Operation on an archived note                   | Result                                    |
| ----------------------------------------------- | ----------------------------------------- |
| `update`, `changeStatus`, `setTaskCompleted`    | throws `ArchivedNoteError`, nothing saved |
| `setArchived` (archive / unarchive)             | allowed: unarchiving is the way back      |
| `delete`, `deleteByCategory`                    | allowed                                   |
| `setLink`, `mapLinks` (host-side link tracking) | allowed: not a user edit                  |
| Read, export, report, import/merge              | allowed                                   |

- `NotesService` checks it after the note is found (an unknown id is
  `NOT_FOUND`), the input and the version the caller read (`CONFLICT`), and
  before the receipt check and the no-change comparison, so `changeStatus` to
  the same status is refused too: an automated caller never mistakes a refusal
  for success. `ItemsStore` keeps the same check for direct callers.
- `ArchivedNoteError` (`code` `NOTE_ARCHIVED`) has a complete message: `Not
saved: the note "<title>" is archived, and archived notes are read-only.
Nothing was changed. Unarchive it first, then try again.`
  `SidebarProvider.handleMessage` shows it and refreshes the view, like a
  `StorageError`.
- Work Pause is checked first, at the entry point.
- Webview: an archived card's status is a plain badge (no click, no tooltip,
  default cursor) and the card has no Edit button; View, Unarchive, and Delete
  stay. The viewer hides Edit and shows the checklist read-only (disabled
  checks, no row click) and a hint above the buttons (`#view-archived-hint`: "To edit
  this note, unarchive it first.") that explains the missing Edit button.
- A note archived elsewhere while its editor is open: Save is refused
  (`noteSaveResult` `ok: false`), the editor keeps what was typed, and only
  the user's Cancel closes it. The editor is never closed on the user's behalf.

### At least one type

A note cannot be saved without a type, so the data always holds one.

- `normalizeData()` restores the default types when `types` is missing or empty.
- `NotesService.restoreDefaultTypes()` (`TypesRegistry.restoreDefaults()`) adds
  every `DEFAULT_TYPES` entry whose label is missing (trimmed, case-insensitive),
  after the existing types and in one save. Existing types are never changed or
  reordered, a renamed default counts as missing, and nothing is written (or
  announced) when none is missing. It is reached by the "Restore default types"
  icon button beside the close button in the Manage Types modal header
  (`restoreDefaultTypes` message, no confirmation)
  and by the `mindstream.restoreDefaultTypes` command; both show an info message
  with the added labels, and both are refused while work is paused.
- `TypesRegistry.remove()` throws when asked to remove the last type.
  `NotesService.typeDeletionProblem()` states why a type cannot be deleted (the
  last one, or used by notes); the `deleteType` message shows it before any
  dialog, and `NotesService.deleteType()` refuses the same cases.
- `NotesService` refuses a note whose `typeId` (a missing one from the form
  included) or `categoryId` does not exist (`NOT_FOUND`); the editor gets
  `noteSaveResult` with `ok: false` and stays open with what was typed. A save
  is never answered as stored when nothing was written.

### NotesService (`notesService.ts`)

The single entry point for every change to notes, types, categories, and the
Work Pause note. The sidebar (`SidebarController`) calls it, and so will any
automated caller (an MCP server for an agent); rules live here once. It has no
`vscode` import and is tested with `InMemoryStorage` and `FakeFiles`.

Every write, in order:

1. `storage.reloadIfExternal()` picks up a change made outside this instance
   (and emits `onDidChange` when it did).
2. Refuses while the data file cannot be trusted (`STORAGE_BLOCKED`), then
   while work is paused (`WORK_PAUSED`): storage first (file `13` K9).
3. Checks ids through one shared step (`lookup()` with `checkedId()` and
   `idNotFound()` in `domainError.ts`, file `04` I3 and I6): ASCII upper case
   folded, then `INVALID_INPUT` for a character outside the alphabet, a length
   other than 8, or a failed check character (three fixed texts, the input
   echoed by `quoted()`), then `NOT_FOUND` ("No note has the ID …", never a
   silent no-op, never "deleted"). `NotesQuery.getNote()`, the `list_notes`
   id filters and `focus_category` use the same step. Then the input
   (`INVALID_INPUT`, `LINK_INVALID`), with the limits in `noteInput.ts` (title
   300, description 100000, names 80, 40 tasks of 250). Input over a limit is
   refused, never cut. Nothing else cuts text either: `WorkPauseStore.save()`,
   `normalizeWorkPauseNote()`, and the task cleaners keep what they are given,
   and loading the data file never cuts a title, a description, a task, or the
   Work Pause note.
4. Refuses content changed since the caller read it (`CONFLICT`, see below; the
   task check of `setTaskCompleted` sits here too), then an archived note
   (`NOTE_ARCHIVED`), then a duplicate name (`DUPLICATE`): the order of file
   `11` § 0.7.
5. For an automated caller only: `WriteOptions.checkReceipt` refuses a write
   whose largest receipt could not be delivered (`WRITE_RECEIPT_TOO_LARGE`,
   `mcp/writeReceipt.ts`), before the no-change comparison and the save.
6. Writes once (a value that would not change anything writes nothing), copies
   what a receipt reports (`captureNote()`: `id`, `title`, `rev`, `status`,
   `archived`, `taskCounts`) in the same synchronous step, then emits
   `onDidChange`. Nothing is awaited between the gate and that copy (file `09`
   Q1): `setArchived()` copies before it awaits the re-found link, and
   `addNote()` callers await `linkFor()` before the gate.

Rules:

- A refused write changes nothing. Every message reads `Not saved: <reason>.
Nothing was changed. <fix>` (`refusal()`); `errorCodeOf()` returns the code,
  and `ERROR_CODES` lists them all.
- No dialogs: confirmations belong to the caller. `checkWritable()` lets the
  caller refuse (with the reason) before asking the user anything.
- While work is paused only `saveWorkPauseNote(text, { userEditWhilePaused:
true })` and `deleteWorkPauseNote(base)`, used by the sidebar's note panel,
  are allowed. `deleteWorkPauseNote` removes the note and so ends the pause;
  `checkWorkPauseNoteDeletable(base)` refuses before the confirmation (saving
  off, no note, or `CONFLICT` when the note on screen is no longer the stored
  one). No automated caller is offered either. Pausing and resuming
  otherwise happen only through the user's own clicks (§10).
- Defaults for a new note: the General category, the category's
  `defaultTypeId` (else the first type), `pending`, and `DEFAULT_PRIORITY`
  while priority is on. While `mindstream.priority.style` is `off`, no priority
  is written and a sent one is refused.
- `setArchived(id, false)` re-resolves the note's code link
  (`LinkTracker.resolveItem`), which is not re-checked while archived.
  `setArchived` never refuses with `NOTE_ARCHIVED`; archiving an archived note
  (or unarchiving an active one) writes nothing.
- `setTasks(id, tasks, expectedRev)` replaces the whole task list or nothing
  (`set_note_tasks`): `cleanTaskList()` refuses the whole list for more than 40
  tasks or for any malformed entry (not exactly `{ title, completed }`, a title
  that is empty or longer than 250 after folding line breaks and trimming,
  `completed` not a boolean), naming its 0-based index and nothing it sent.
  `expectedRev` is required and checked before the no-change comparison, so a
  stale `rev` is `CONFLICT` even for the same list; a list equal to the stored
  one writes nothing and keeps the `rev`. The sidebar's lenient `cleanTasks()`
  (drops blank entries) is unchanged.
- `linkFor({ filePath, lineStart, lineEnd })` builds a link from the file's
  current content (`LinkFiles`, an open editor's unsaved text included) and
  refuses a path outside the workspace (`isSafeRelativePath`), a missing file,
  or lines the file does not have. Links are never edited.
- `deleteCategory` removes the category and its notes in one save
  (`CategoriesRegistry.removeWithNotes`); the General category is refused.
- Names of types and categories are unique, ignoring case (`DUPLICATE`
  carries the existing entry's `id` and `label` as fields).
- `writeDescriptionPart(action, input)` and `editDescription(id, expectedRev,
edits)` are the description writes of the four description tools (§13
  "Description tools"); the window's `UploadStore` is `NotesService.uploads`
  (`NotesServiceDeps.uploads`, an empty store of its own when omitted).

### Concurrency: content written elsewhere is never overwritten

Two kinds of writes:

| Kind                      | Examples                                                                          | Rule                                    |
| ------------------------- | --------------------------------------------------------------------------------- | --------------------------------------- |
| A command on one value    | status, archive, one task (`setTaskCompleted`), title, type, category, priority   | applied at once, no base needed         |
| A rewrite of content read | the note form's Save, replacing the description or the task list, Work Pause text | needs a base; changed since: `CONFLICT` |

- The note form sends `base`: the editable fields as they were when it opened
  (`NoteForm.baseOf`). Only a listed field that changed refuses
  (`changedSince`), so a status changed elsewhere never blocks it; line endings
  and blank tasks are not differences. The message names the changed fields,
  and the form stays open with what was typed. While the form is open, every
  `state` runs `checkOpenNoteChanged()`, which shows `#f-changed-notice` as
  soon as the stored note differs (or is gone), before Save.
- An automated caller passes `expectedRev` (the note's `rev` when it read it;
  `get_note`, `list_notes` and every write receipt show it). Replacing the
  description or the tasks without a base is refused (`INVALID_INPUT`), so a
  stale copy can never overwrite; an `expectedRev` that is not a whole number
  of 1 or more is `INVALID_INPUT` too. `CONFLICT` carries only the note's `id`
  and its current `rev` ("The note changed since your rev 3 (now 4)."): the
  caller reads the note again and redoes its change. The description is written
  only by the four description tools (§13); `append_note_description` adds exactly
  the text sent and needs no base (file `08` X3). The small writes (`update_note`,
  `set_note_status`, `set_note_archived`, `set_task_completed`) take no
  `expectedRev`: one sent is `INVALID_INPUT` as an unknown argument (file `07` W9).
  `updatedAt` is still stored and set as before, but it is never a write token.
- `setTaskCompleted` refuses (`CONFLICT`, with `id` and `rev`) when the task at
  `index` no longer has the expected title (compared exactly). Its reason is the
  fixed "the task list changed" (an agent reads "The task list changed."); the
  sidebar keeps the fuller message that names the note and the task.
- The Work Pause panel sends the text it started editing as `base`; once a
  note exists, a save without a base is refused. The panel keeps the draft
  until the host answers `workPauseSaveResult { ok }`.

- **Category default types.** A category may carry an optional
  `defaultTypeId`. When the "New note" form opens (or the category changes
  there), `media/sidebar/noteEditor.js` pre-selects that type via
  `resolveCategoryDefaultTypeId()` in `media/defaultType.js`, which falls
  back to the active type filter and then to the first registered type
  ("General" by convention). The "Manage Categories" modal sets it through a
  `setCategoryDefaultType` message answered by a native QuickPick
  (`SidebarProvider.pickType`).
- **Emoji palette & recents are global, not workspace data.** They live in
  VS Code `globalState` (key `mindstream.emoji`), managed by `EmojiRegistry`
  behind an `EmojiMemento` adapter — never in `.vscode/mindstream.data.json`. See §5.
- **Note-editor description height is global, not workspace data.** It lives in
  VS Code `globalState` (key `mindstream.ui`), managed by `UiPrefsRegistry`
  behind a `UiPrefsMemento` adapter. See §6.
- **The Work Pause note is project data, kept beside the notes.** It is the
  `workPauseNote` key of `.vscode/mindstream.data.json`, never inside `items`, and
  while work is paused the whole UI is locked. See §10.

### `renderCustomSelect()` — Option Item Schema

All dropdowns use `renderCustomSelect()` + `bindCustomSelect()` from `media/sidebar/customSelect.js`.

Each element in the `options` array passed to `renderCustomSelect()` supports the following keys:

|     Key      |  Type  | Required | Description                                                                                                                                             |
| :----------: | :----: | :------: | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
|   `value`    | string |    ✅    | The value stored and passed to `onChange`                                                                                                               |
|   `label`    | string |    ✅    | The display text shown in the button and menu                                                                                                           |
|  `tooltip`   | string | optional | Added as `data-tooltip` on the `.cs-item` element                                                                                                       |
| `badgeStart` | string | optional | Raw HTML string (e.g. an SVG icon) injected inside `.cs-item-badge`, fixed before the label                                                             |
|  `badgeEnd`  | string | optional | Raw HTML string (e.g. a count) injected inside `.cs-item-badge`, fixed after the label. Both `badgeStart` and `badgeEnd` may be set on the same option. |

The label and badges are always wrapped together inside `<span class="cs-item-label-group">`, keeping them visually grouped and separated from the checkmark which sits at the far right.

---

## 3. Tooltip system (`media/tooltip.js`)

A single, reusable data-tooltip system used everywhere in the webview UI.
Any element carrying a `data-tooltip` attribute automatically gets a themed
tooltip; no per-element JS wiring is required at the call site.

### Where it lives

`media/tooltip.js` is loaded as a global `<script>` before the webview app bundle (`dist/media/sidebar.js`)
(see `sidebarProvider.ts`'s `getHtml()`), the same pattern used for
`media/iconClass.js` and `media/defaultType.js`.

### Supported attributes

|       Attribute       | Required | Description                                                                              |
| :-------------------: | :------: | ---------------------------------------------------------------------------------------- |
|    `data-tooltip`     |    ✅    | Body text (bold). Injected via `innerHTML` - only trusted content, never raw user input. |
| `data-tooltip-header` | optional | Header text (small, muted), shown above the body.                                        |
| `data-tooltip-footer` | optional | Footer text (small, muted), shown below a divider.                                       |
|  `data-tooltip-pos`   | optional | `top` \| `bottom` (default) \| `left` \| `right`.                                        |

### How it works

- **Event delegation.** A single `mouseover`/`mouseout` listener pair on
  `document` uses `event.target.closest('[data-tooltip]')` to find the
  hovered element, guarded against flicker when the mouse moves between
  nested children of the same target (checked via `event.relatedTarget`).
- **Stationary-pointer suppression.** A `mousemove` listener records the
  last pointer position and its `timeStamp` (plain numeric writes, no DOM
  reads). The `mouseover` handler then ignores any hover whose coordinates
  match the last known position while the last `mousemove` is older than
  150ms, because browsers re-dispatch `mouseover` when a layout change
  (e.g. resizing the VS Code window) slides a different element under a
  stationary pointer - without this guard such synthetic hovers would show
  tooltips without any real mouse movement. The decision lives in the pure
  `isLayoutInducedHover()` helper.
- **Keyboard support.** `focusin`/`focusout` on `document` show/hide the
  tooltip when the element receives focus via Tab, matching VS Code's own
  hover behavior. Any focus counts, including `element.focus()` from a script,
  so never move focus programmatically onto an element that has a
  `data-tooltip` unless showing that tooltip is intended.
- **Show delay / instant hide.** Showing is delayed 500ms (mirrors VS Code's
  hover timing); hiding is immediate.
- **Dismissal.** The tooltip hides on any `pointerdown` anywhere (capture
  phase, including on its own target), on `Escape`, on `window` `scroll`
  (capture phase, since scroll doesn't bubble), and on `window` `blur`.
- **Live tracking.** While visible, a `requestAnimationFrame` loop
  recomputes the tooltip's position every frame and hides it immediately if
  the target element is removed from the DOM (e.g. a re-render) or has
  moved (e.g. a FLIP reorder animation), instead of relying on a
  one-time position calculated at show time.
- **Single reused element.** One `.tooltip` div is created once and reused
  (`ensureTooltip()`), shown/hidden purely via the `.visible` CSS class -
  never `el.remove()`/re-creation and never inline `style` (per the
  "No Inline Styles" rule; only `--arrow-x`/`--arrow-y` custom properties
  are set via `style.setProperty()`, since those are runtime-computed
  pixel offsets).
- **Menu-aware suppression.** `isSuppressedByOpenMenu(target)` detects any
  currently open menu generically via the standard `[role="menu"]:not([hidden])`
  ARIA selector (not a dropdown-specific class), and suppresses the tooltip
  for any target outside that menu. This is checked when a tooltip is about
  to start its show timer, right before it is actually revealed, and on
  every `requestAnimationFrame` tick while it stays visible - so a button
  that opens a menu right below itself (e.g. a dropdown's `.cs-btn`) never
  shows its own tooltip overlapping the first menu item, while tooltips for
  elements inside the open menu itself (e.g. a per-option `data-tooltip` on
  a `.cs-item`) are still allowed to show normally.

### Interaction with the custom-select component

`renderCustomSelect()` (see § 2's `renderCustomSelect()` Option Item Schema
above) generates this structure:

```
<div id="{wrapperId}" class="cs-wrap">
  <button id="{btnId}" class="cs-btn">...</button>   <!-- sibling of the menu -->
  <div id="{menuId}" class="cs-menu">                <!-- sibling of the button -->
    <div class="cs-menu-items-wrapper">
      <div class="cs-item" data-value="...">...</div>
      ...
    </div>
  </div>
</div>
```

The button and the menu are **siblings**, both wrapped by the same `.cs-wrap`
container. Because the tooltip system finds its target with
`event.target.closest('[data-tooltip]')`, putting `data-tooltip` on the
`.cs-wrap` container makes it a shared ancestor of every `.cs-item` in the
menu too - hovering any menu item then incorrectly picks up the wrapper's
tooltip instead of showing no tooltip (or the item's own).

Rule for where to put `data-tooltip` around a custom select:

| Want a tooltip on...                                | Put `data-tooltip` on...    | How                                                                                                                                                                                                              |
| --------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The dropdown as a whole (e.g. "Filter by category") | `#{btnId}` (`.cs-btn`) only | `document.getElementById(btnId).dataset.tooltip = '...'`, set right after calling `renderCustomSelect()`                                                                                                         |
| A specific option in the menu                       | The option's own `.cs-item` | Set `tooltip` (and optionally `tooltipFooter`) on that entry in the `options[]` array passed to `renderCustomSelect()` - it is rendered as `data-tooltip`/`data-tooltip-footer` on that `.cs-item` automatically |
| The `#{wrapperId}` container (`.cs-wrap`)           | Never                       | It is a shared ancestor of both the button and every menu item; `closest()` would pick it up while hovering menu items                                                                                           |

See `populateCategoryFilter()` and `populateTypeFilter()` in
`media/sidebar/toolbar.js` for the applied pattern (tooltip set on `#{btnId}` right
after `renderCustomSelect()` returns its HTML). `DropdownMenu` (§8) appends its
menu to `<body>`, so a `data-tooltip` on its trigger never wraps the menu items.

### Pure, testable core

`computeTooltipPosition()` (clamps to the viewport and flips to the opposite
side when there's no room), `buildTooltipHtml()` (assembles the
header/body/footer markup), and `isLayoutInducedHover()` (rejects hovers
where the pointer did not actually move, see "How it works" above) are
side-effect-free functions exported through a guarded `module.exports`
block, following the same pattern as `media/iconClass.js`. They are
unit-tested in `test/tooltip.test.ts` without any DOM/vscode stubbing. The
DOM-wiring part of the file only runs inside a real webview (guarded by
`typeof document !== 'undefined'`) and is not covered by unit tests,
consistent with the rest of the interactive code in `media/sidebar/`.

---

## 4. `media/sidebar.css` conventions

### Design tokens

`:root` defines shared tokens used throughout the file instead of repeating
magic numbers:

- `--radius-sm` (4px) / `--radius-md` (6px) / `--radius-lg` (8px) - all
  `border-radius` values in the file use one of these instead of a literal
  pixel value.
- `--gap` - shared spacing unit for flex gaps/padding.
- `--status-in-progress-color` / `--status-completed-color` - resolve to
  `var(--vscode-charts-orange)` / `var(--vscode-charts-green)` (with a fixed
  hex fallback only for very old VS Code builds that predate those
  variables). In dark themes the status badges use them as text and outline
  colors.
- `--ms-status-badge-text-color` / `--ms-status-in-progress-fill` /
  `--ms-status-completed-fill` / `--ms-status-canceled-fill` - defined on
  `body.vscode-light` / `body.vscode-high-contrast-light`. In light themes
  the In Progress, Completed, and Canceled badges are filled with these
  fixed colors and white text; Pending keeps its outline. They are fixed hex
  values, not theme tokens, so a theme cannot change what a status looks like
  (`test/statusBadgeCss.test.ts` checks they stay fixed).
- `--ms-status-canceled-color` / `--ms-status-canceled-border-color` - the
  Canceled card title, card border, and (in dark themes) status badge. They are defined on
  `body`, not `:root`, because they mix `--ms-blend-color` /
  `--ms-deep-color`, which exist only on `body.vscode-dark` /
  `body.vscode-light`; on `:root` they would always resolve to the fallback.
  The card keeps the focus-border color on hover.

### Hover vs. selected state colors (state-based, never theme-specific)

Two different state pairs exist in VS Code themes and must not be confused:

- **Plain hover** (`list.hoverBackground`, `toolbar.hoverBackground`) has no
  matching foreground variable. VS Code guarantees these backgrounds stay
  readable against the _default_ foreground (`--vscode-foreground`) in every
  theme, so a plain `:hover` rule must only change `background` and must
  never touch `color`. Changing `color` on hover forces every child's text
  to follow (via `color: inherit` or `currentColor`), which silently breaks
  any child that has its own independent background - e.g. `.type-icon-btn`
  keeps a fixed light `--vscode-input-background` with a dark icon on top;
  if the hovering ancestor's text turned white, the icon would vanish
  against that still-light background even though nothing else about the
  child changed.
- **Real selection state** (`list.activeSelectionBackground` +
  `list.activeSelectionForeground`, or `quickInputList.focusBackground` +
  `quickInputList.focusForeground`) is a background/foreground pair from the
  same semantic source, guaranteed readable together by VS Code's own theme
  contract in every theme including high-contrast ones. Only use this pair
  for an element representing an actual "selected/focused" item (e.g.
  `.cs-item[data-highlighted]`), and switch `color` together with
  `background` there - children that don't set their own color follow via
  `color: inherit`.

Never fix a theme-specific contrast bug by targeting
`body[data-vscode-theme-id="..."]` selectors. That only patches the named
themes and leaves every other theme (including any theme the user installs
later) with the same bug. Always fix the root cause by picking the correct
state pair above (plain hover = background only; real selection = paired
background + foreground), so it works in every theme without naming any of
them.

Applied examples in `media/sidebar.css`:

- `.cs-item[data-highlighted] .cs-item-badge { color: inherit; }` - a real
  selection state, so the badge follows the highlighted item's own color
  instead of keeping `--vscode-descriptionForeground` fixed.
- `.icon-pick.selected` marks the currently chosen icon in the icons picker
  (types management modal) and switches `background` and `color` together
  using the `quickInputList.focus*` pair, the same source as
  `.cs-item[data-highlighted]`.
- `.mgmt-row:hover` and `.icon-pick:hover` are plain hover: they change only
  `background`, leaving `color` untouched on the row/button and every child
  (including `.type-icon-btn`'s independent background/icon).

### Shared Categories/Types management-row classes

The Categories and Types management modals render structurally identical
rows, so they share one set of CSS classes (`.mgmt-*`) instead of
duplicating rules under `.category-*`/`.type-*` names:

| Class                | Used by                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `.mgmt-row`          | The row container in both modals                                                                   |
| `.mgmt-label`        | The category/type name                                                                             |
| `.mgmt-count`        | The item-count badge                                                                               |
| `.mgmt-new-badge`    | The transient "New" badge shown after adding an entry (`@keyframes mgmt-added` / `mgmt-badge-out`) |
| `.mgmt-form`         | The "add new" input row at the bottom of each modal                                                |
| `.mgmt-rename-input` | The inline rename `<input>` that replaces `.mgmt-label`                                            |

`.category-default-badge` stays category-only (Types has no "Default"
concept). `.type-icon-btn` stays type-only (the change-icon button embedded
in the row). Both are layered on top of `.mgmt-row` rather than duplicated.

`renderCategories()`/`startRenameCategory()` (`media/sidebar/categoriesModal.js`)
and `renderTypes()`/`startRenameType()` (`media/sidebar/typesModal.js`) assign these shared class names
when building each row.

---

## 5. Emoji picker (global, shared across all workspaces)

### Where the state lives

The emoji palette (the curated, user-editable list) and the recent-usage
history are **global** — shared by every project — so they are stored in
VS Code `globalState` under the key `mindstream.emoji`, not in the
workspace's `.vscode/mindstream.data.json`.

`src/emojiRegistry.ts` exposes `EmojiRegistry` with:

- `palette()` / `recents()` — read access.
- `recordUse(emoji)` — moves an emoji to the front of `recents`, dedupes,
  and caps the list at `MAX_EMOJI_RECENTS` (12).
- `setPalette(list)` — normalizes (trim, drop empty, dedupe preserving
  order) and replaces the palette.

It also exports `DEFAULT_EMOJI_PALETTE`, `MAX_EMOJI_RECENTS`,
`normalizePalette()`, and the `EmojiMemento` interface. The registry takes an
`EmojiMemento` (just `get`/`update`), never `vscode` directly, so it is
unit-tested with a fake memento. `extension.ts` adapts `context.globalState`
into an `EmojiMemento` and passes the registry into `SidebarProvider` →
`SidebarController`.

### Default palette curation

`DEFAULT_EMOJI_PALETTE` holds the picker default and the list restored by
"Restore original emoji list": colors/shapes, books/documents, status and
action marks, alerts, development tools, communication, time/scheduling,
flow/arrows, a small deliberate face set, objects/weather/finance, keycaps, a
flag, and a heart.

### Webview flow

- Shortcuts in the note editor's title (`#f-title`), description (`#f-desc`),
  and task title (`input.task-title-input`) fields:
  - `Ctrl+Shift+/` (`Cmd+Shift+/` on macOS) opens the emoji picker.
  - `Ctrl+/` (`Cmd+/` on macOS) inserts the most-recent emoji directly (no popup).
- `media/sidebar/emojiPicker.js` matches these via a document-level `keydown`
  listener using `e.code === "Slash"` (layout-independent) with a Ctrl/Cmd
  modifier, then inserts at the caret (`selectionStart`/`setSelectionRange`) and
  records the use. The listener and the focus tracking are delegated to the
  document (`isEmojiField()` matches `#f-title`, `#f-desc`, or a
  `task-title-input`), so dynamically created task title inputs participate
  without per-row bindings. The programmatic insert also dispatches an `input`
  event, because the task editor copies a title into its form model only on
  that event (a plain `.value` assignment would show the emoji but drop it on
  save).
- A compact `#emoji-hint` hint in the editor's action bar (`.emoji-hint`)
  reads `💡 Ctrl+Shift+/ inserts an emoji` (⌘⇧/ on macOS). Clicking it opens the picker
  anchored to the last focused title/description/task-title field.
- The picker (`#emoji-picker`) is a fixed-position popup positioned with
  `--picker-top`/`--picker-left`/`--picker-width` custom properties computed
  in JS (the sanctioned `style.setProperty` use). While it is open, a
  `window` `resize` listener re-runs the positioning so the popup keeps
  tracking its field when the window is resized. It shows a "Recent" row
  (hidden when empty) above the full palette grid.
- The "Edit list" button opens `#emoji-edit-modal`, a plain `<textarea>`
  (`#f-emoji-list`) holding the emoji as a concatenated sequence. Pasting is
  intercepted and validated per emoji: plain text is silently dropped, and a
  duplicate shows a transient red "Already exists" notice (3 seconds,
  debounced) next to the Cancel button instead of inserting. Saving sends
  `updateEmojiPalette` with the emoji-only array produced by `splitEmojis()`.
  A "Restore original emoji list" link (`.link-btn`) sits on the field's
  label row and posts `restoreEmojiPalette`; after a native confirmation the
  palette is reset to `DEFAULT_EMOJI_PALETTE`, and the returned `state`
  re-syncs the open textarea and preview.

### `media/emoji.js` — `splitEmojis()` and `isEmoji()`

Two side-effect-free helpers (loaded as globals before the webview app bundle, and
required directly by Mocha tests):

- `splitEmojis(text)` splits a plain string into individual emoji using
  `Intl.Segmenter` with `granularity: "grapheme"`, discarding whitespace.
  Grapheme clustering keeps multi-codepoint sequences (ZWJ families, flags,
  variation selectors) intact.
- `isEmoji(grapheme)` returns whether a single grapheme is a rendered emoji
  rather than plain text. It matches `Extended_Pictographic`,
  `Emoji_Presentation`, regional indicators and keycap/variation markers, but
  excludes the bare keycap bases (digits, `#`, `*`) that also carry the
  `Emoji` property.

### Messages

Three `WebviewMessage` types flow through `SidebarController`:

- `recordEmojiUse` (`emoji: string`) → `EmojiRegistry.recordUse`.
- `updateEmojiPalette` (`palette: string[]`) → `EmojiRegistry.setPalette`.
- `restoreEmojiPalette` → asks the host via
  `SidebarUi.confirmRestoreEmojiPalette` and, on confirmation, calls
  `EmojiRegistry.setPalette(DEFAULT_EMOJI_PALETTE)`.

`postState()` includes `emojiPalette` and `emojiRecents`; the webview stores
them in `state.emojiPalette`/`state.emojiRecents` and updates recents
optimistically on pick/insert.

## 6. Note-editor description height (global)

### Where the state lives

The description textarea (`#f-desc`) height is a per-user UI preference, shared
across every workspace and stored in VS Code `globalState` under the key
`mindstream.ui` — never in `.vscode/mindstream.data.json`.

`src/uiPrefs.ts` exposes `UiPrefsRegistry` with `descriptionHeight()` (read) and
`setDescriptionHeight(height)` (write), plus `clampDescriptionHeight()`. The
clamp coerces any raw value into an integer within `MIN_DESCRIPTION_HEIGHT`
(55) and `MAX_DESCRIPTION_HEIGHT` (600), falling back to
`DEFAULT_DESCRIPTION_HEIGHT` (128) on invalid input. Like `EmojiRegistry`, it
depends only on a `UiPrefsMemento` (`get`/`update`), so it is unit-tested with
a fake memento; `extension.ts` adapts `context.globalState` into it and passes
the registry into `SidebarProvider` → `SidebarController`.

### Webview flow

- `postState()` includes `descriptionHeight`; `media/sidebar/messages.js` stores it in
  `state.descriptionHeight`.
- `applyDescHeight()` runs when the note editor opens (`openAdd`/`openEdit`) and
  again on window resize while it is open, and sets a `--desc-height` CSS custom
  property consumed by `#f-desc { height: var(--desc-height, 128px); }`. It
  clamps the persisted height so the `.modal-card` never overflows the current
  viewport: it measures the card with the textarea collapsed to its minimum,
  then caps the height at `viewport - gutter - cardAtMin`. The same ceiling is
  also applied as the textarea's `max-height`, so a manual drag cannot push the
  card outside the window. A tall height saved while the sidebar was large is
  therefore shown clipped (not persisted smaller) when reopened small.
- A `ResizeObserver` on `#f-desc` posts `setDescriptionHeight` only when the
  user drags the resize handle — it ignores the programmatic apply via the
  `appliedDescHeight` marker, and only runs while the modal is open.

### Messages

- `setDescriptionHeight` (`height: number`) → `UiPrefsRegistry.setDescriptionHeight`.

## 7. Note priority and the View menu

### Data

- `MindStreamItem.priority?` is one of `critical | high | medium | low`
  (`src/priority.ts` `PRIORITIES`, highest first). An absent key means
  "unassigned": it is never read as a default level, never drawn on a card,
  and sorts after Low.
- `normalizeData()` drops an unknown priority value and never adds the key.
- `DEFAULT_PRIORITY` (`"low"`) is the single source of the default level. The
  host posts it to the webview (`priority.defaultValue`); `media/*.js` never
  hard-codes a level.

### Setting and feature switches

- `mindstream.priority.style`: `dot | stripe | chip | typeStripe | off`
  (default `chip`), read by `SidebarProvider.getPriorityStyle()` through
  `normalizePriorityStyle()` (unknown values fall back to the default).
- `priorityFeatures(style)` returns `{ enabled, editor, group, sort, filter,
cardIndicator }`. `postState()` sends it as `priority`, together with
  `levels`, `labels`, and `defaultValue`. The webview checks these flags, never
  the style string, so each part can be switched off independently.
- `"off"` disables every flag: no card indicator, no editor control, and no
  priority entries in the View menu. Stored priorities stay in the file.

### Save rules (`SidebarController` and `NotesService`)

Both receive a `priorityEnabled()` callback (the live setting). `NotesService`
refuses a priority sent while the system is off; the controller sends only a
valid level, and only while it is on.

| Message      | Enabled                                                                                 | Disabled                          |
| ------------ | --------------------------------------------------------------------------------------- | --------------------------------- |
| `addItem`    | stores the sent level, or `DEFAULT_PRIORITY` when none/invalid                          | never writes the key              |
| `updateItem` | stores a valid sent level; otherwise leaves the stored value (or its absence) untouched | leaves the stored value untouched |

### Webview

- Note editor: `#f-priority` is a segmented radiogroup built by
  `fillPriorityControl()` (roving tabindex, arrows/Home/End, mirrored arrows
  in RTL). New notes open on `defaultValue`. A note without a priority opens
  with nothing selected and the `#f-priority-hint` text "No priority assigned
  - Select one."; `saveModal()` sends `priority` only when a level is selected.
- Saving: `saveModal()` sends `addItem`/`updateItem` with a `saveId`, disables
  `#modal-save`, and keeps the editor open. The host answers with
  `noteSaveResult` (`saveId`, `ok`, and on success `itemId`, the stored note);
  the editor closes only when `ok` is true,
  so a refused save (storage problem, work paused, a note changed elsewhere)
  keeps everything typed. An edit Save also sends `base` (see "Concurrency"). A
  refused `addItem` keeps the host's pending code link for the retry. Closing
  or reopening the editor forgets a Save still waiting, so a late answer never
  closes a newer form.
- Card flash: after a successful Save, `itemId` becomes the pending flash id
  (`takePendingFlashId()`), so a newly created note is highlighted too. The
  host always sends `noteSaveResult` before the `state` that rebuilds the list.
  `renderList()` flashes every card in `changedIds` (saved note, status change)
  separately from the FLIP move animation, so the flash shows in every view,
  "Fixed order" without groups included.
- Cards: `buildCardBase()` adds `prio-<level>` and `prio-ind-<style>` and the
  matching element (title dot, footer chip, or a stripe via CSS). Color-only
  stripes also get an `.sr-only` "(Priority: X)" text.
- Colors: `--priority-critical/high/medium/low` in `media/sidebar.css`;
  `.prio-<level>` sets `--prio` (and `--dm-marker-color` for menu dots).

### View menu (`media/viewOptions.js`)

The toolbar `#view-options-btn` opens a `DropdownMenu` built from
`ViewOptions.menuEntries()`; `ViewOptions.applySelection()` turns a selection
into the next view. The view `{ groupBy, sortBy, hiddenPriorities }` is
persisted with `vscode.setState` (default `status` + `priority`).

- `groupBy`: `none | status | priority`. Pending, In Progress, and Completed groups
  are always listed; Canceled (ranked last) only when it has notes;
  priority groups list every visible level (even empty) plus `Unassigned` only
  when it has notes. Group keys are scoped (`status:completed`, `priority:high`),
  and collapse state is stored per key.
- `sortBy` is a comparator chain; the grouped key (and `priority` while
  disabled) is removed from it. Ties keep the file order.

| sortBy     | Chain                    |
| ---------- | ------------------------ |
| `date`     | `updatedAt` newest first |
| `fixed`    | none (file order)        |
| `status`   | status → priority → date |
| `priority` | priority → status → date |

- The sort option equal to the group key is disabled with a hint and `date`
  applies instead; the saved choice is kept and returns when valid again. The
  same rule keeps priority group/sort saved while the system is disabled.
- `hiddenPriorities` hides levels; unassigned notes are never hidden. When
  everything visible is filtered out, the empty state offers "Show all
  priorities".

## 8. `DropdownMenu` component (`media/dropdown-menu.js` / `.css`)

A self-contained menu component kept free of MindStream code so it can move
to a shared library unchanged: it uses only the trigger's own
`document`/`window`, and every style is a `--dm-*` custom property that falls
back to VS Code theme colors (`--vscode-menu-*`).

- `DropdownMenu.create({ trigger, entries, onSelect, label?, align?,
className?, hintAttribute?, onOpenChange? })` returns `{ element, open,
close, toggle, isOpen, setEntries, destroy }`. The menu element is appended
  to `<body>` and positioned with `position: fixed` via `--dm-left`/`--dm-top`/
  `--dm-max-height` (`style.setProperty`, no inline declarations).
- Entries: `item`, `checkbox`, `radio-group`, `group` (with optional label),
  `separator`; any entry accepts `hidden: true`. Hidden entries, empty groups,
  and redundant separators are dropped.
- Controlled: it never changes `checked`/`value` itself. Update state in
  `onSelect`, then call `setEntries()`; the highlighted entry is restored.
- Checkbox and radio items keep the menu open; plain items close it
  (`closeOnSelect` overrides).
- Keyboard follows the WAI-ARIA menu button pattern (arrows wrap, Home/End,
  typeahead, Enter/Space, Escape/Tab return focus to the trigger). Disabled
  items stay focusable (`aria-disabled`) so their `hint` is reachable.
- `hint` is written to `hintAttribute` (default `data-tooltip`); text is
  written with `textContent`. Pure helpers are exported on `DropdownMenu.utils`
  and tested in `test/dropdownMenu.test.ts`.

## 9. Notes linked to code

A note may carry `link` (`MindStreamLink`): a workspace-relative `filePath`
(posix separators), `lineStart`, optional `lineEnd`, an `anchor` snapshot, and a
`state` (`ok | changed | missing`).

### Creation and immutability

- Only the editor context commands `mindstream.addNoteToLine` ("Add note to this
  line") and `mindstream.addNoteToLines` ("Add note to selected lines") create a
  link; both are hidden from the Command Palette and run the same handler. They
  use the cursor line, or the selected lines, of a `file:` editor inside the
  workspace folder. `package.json` shows one of them in the editor menu, chosen by
  the context key `mindstream.multiLineSelection` (`registerSelectionContext()` in
  `linkIntegration.ts`), which is true while the selection covers more than one
  line. `selectedLineRange()` in `linkResolver.ts` decides the covered lines for both
  the key and the link, so the menu text always matches what is saved.
- The link stays in the host: `SidebarProvider.openAddNoteForLink()` offers it to
  the controller (`offerLink()`) and posts it to the webview for display only.
  Once the webview opens the new form it sends `newNoteFormOpened`, and the link
  becomes the controller's pending link (see "Opening a new note while a form is
  open"). The webview sends `addItem` with `linked: true`, and the controller
  attaches the pending link. A link sent by the webview is never read, and
  `updateItem` / `UpdateItemInput` have no link, so it cannot be edited, added,
  or removed from the note editor.
- The note editor, the viewer, and cards show a read-only badge
  (`path:line`); clicking it sends `openLink`, which re-resolves the link then
  opens the file at the line.

### Keeping the link correct

| Event                                                       | Handling                                                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Lines added/removed above the range                         | `onDidChangeTextDocument` shifts `lineStart` and `lineEnd` (`shiftLinkForEdits`)                                                             |
| Lines added/removed inside the range (after its first line) | only `lineEnd` moves; edits on the first line or crossing the end are left to `resolveLink`                                                  |
| Any edit touching the range (typing, undo, "Don't Save")    | the file is re-checked from `anchor` once typing stops (`checkPending()`): moved code is followed, edited code is flagged `changed`          |
| Change outside the editor (git, terminal)                   | `refreshAll()` on startup and window focus (active notes only), and `resolveItem()` on open and on unarchive, re-find the code from `anchor` |
| Same code at another line                                   | link moves there (best before/after context, then nearest)                                                                                   |
| Range grew or shrank outside the editor                     | a range longer than 5 lines also stores its tail (`anchor.endText`); `resolveLink` re-finds head and tail together and updates `lineEnd`     |
| Code edited or removed                                      | state `changed`: position kept, badge warns, nothing is guessed                                                                              |
| File renamed or moved (file or folder)                      | `onDidRenameFiles` rewrites `filePath`                                                                                                       |
| File deleted, or moved out of the workspace                 | state `missing`: badge is struck through, the note is kept                                                                                   |
| File restored, or code back                                 | next re-check returns the state to `ok`                                                                                                      |

The anchor is the source of truth; a live shift is only a fast path. An edit that
touches a linked range (`editsTouchLink`: not entirely above or below it, even one
that keeps the line count) marks the file. One second after typing stops (at most
5 s while typing goes on) a second `SaveScheduler` runs `checkPending()`, which
re-finds every link of the marked files (archived notes included) with
`resolveLink`, from the open document's text. This covers what `shiftLinkForEdits`
leaves alone, such as "Don't Save", which restores the file as one edit from the
first to the last differing line. A file edited again while it is read is skipped
(per-file edit counter); that edit marks it for the next run.

For a short range (fewer than 5 anchor lines, no `endText`) the anchor holds every
line, so `resolveLink` also tries the recorded length and takes it when its context
fits better than the current end. A range grown by typing at its end keeps its new
end.

Live shifts and re-checks are cheap: `applyEdits()` and `checkPending()` change
memory only (`mapLinks(fn, false)`), and `flush()` writes them. A `SaveScheduler`
(3 s quiet, 20 s maximum wait) triggers the write, and it is also flushed on file
save, window blur, and shutdown. A lost shift is harmless: the next
`checkPending()`/`refreshAll()`/`resolveItem()` re-finds the code. While the sidebar
is hidden `postState()` is skipped, and the state is posted when it becomes visible
again.

Archived notes still follow live edits, renames, and deletes, but `refreshAll()`
skips them, so their files are not read on every startup and window focus. Any
path that unarchives a note must re-resolve its link: `NotesService.setArchived()`
awaits `LinkTracker.resolveItem()` after a real unarchive, before the view
refreshes, so the sidebar and any automated caller get the same behavior. Until then an archived note's badge may show its last
known location; opening the link always re-resolves it first.

### Showing the path

The badge always keeps the file name visible. `fitLinkRow()` (in `media/sidebar/linkBadge.js`)
runs from one `ResizeObserver` over every link row (card, viewer, editor) and asks
`fitPath()` (`media/linkPath.js`) for the longest candidate whose canvas-measured
width fits the row: the full path when there is room, then the first folder plus
the last folders around a single `…`, then fewer folders, and finally the bare
file name. Folders are only ever dropped from the middle; the CSS ellipsis is a
last resort for a file name wider than the row. The tooltip and `aria-label`
carry the full location. The line range is measured together with the path.

Tracking never changes a note's `updatedAt`. `normalizeData()` runs every link
through `sanitizeLink()`: paths that are absolute, contain `..`, `\`, or empty
segments are dropped (the note is kept).

## 10. Work Pause note

The user's own note, written before stepping away from the project for a long
time ("where I stopped, what is next"). It is not a regular note: while work is
**paused** the whole UI is locked and the sidebar shows nothing but this note, so
the user is sure to read it when they come back. Only the user writes it (the
sidebar's note panel); it is not a record of agent sessions, and no MCP tool
writes it.

### Data

`MindStreamData.workPauseNote?: { text, updatedAt, paused }` is the last key of
`.vscode/mindstream.data.json`. It is absent until the first save and is never
added by `normalizeData()`; it is not part of `items`, so it never appears in a
note list, filter, or Markdown export.

- `text` is trimmed. `NotesService.saveWorkPauseNote` refuses a text over
  `MAX_WORK_PAUSE_TEXT` (10000 characters) and nothing cuts it: a longer text read
  from the file stays whole until the user shortens it.
  `updatedAt` only moves when the text changes; the note shows it as
  `Updated: <dd/MM/yyyy hh:mm:ss AM|PM> (<age>)` at the bottom (`today`, `yesterday`, `N days ago`,
  counted in calendar days by `WorkPause.daysSince()`).
- `normalizeWorkPauseNote()` drops a value that is not a plain object and falls
  back to empty values for wrong field types. Work is never paused without
  text, so a hand-edited file cannot lock the user in with an empty note.
- `WorkPauseStore` (`src/workPauseStore.ts`) is the only writer: `save(text,
pause?)`, `pause()` (refuses without text), `resume()` (keeps the text),
  `clear()` (deletes the key, which also ends the pause), `isPaused()`. It uses
  `IStorage`, so it follows the same external-change reload as the notes.

### Turning it on and off

Only the user changes the lock, from the More menu (`...` in the view title) or
the note card:

| State | More shows                                               | Command                       |
| ----- | -------------------------------------------------------- | ----------------------------- |
| off   | `Pause work and show note` (and the export/import items) | `mindstream.workPause.pause`  |
| on    | `✓ Work paused - click to resume` only                   | `mindstream.workPause.resume` |

VS Code has no checked state for a contributed command, so the pair of commands
with opposite `when` clauses on the context key `mindstream.workPaused`
provides the check mark. The titles state the action and the way out in plain
words.

- **Pausing always opens the editor first.** `SidebarProvider.pauseWork()`
  reveals the view and posts `openWorkPauseEditor { note }` (the stored note
  travels with the request, so a page created by the reveal has it). The lock
  turns on only when the user saves (`saveWorkPauseNote` with `pause: true`).
  Saving the same text pauses without moving `updatedAt`.
- **A note from an earlier break is never locked in unread.** When a note is
  saved (`WorkPause.needsFreshStartChoice()`), the editor shows it with a
  `#work-pause-earlier` bar: its date and age, `Start a new note` (empties the
  textarea only; nothing is stored until Save) and `Keep it` (hides the bar;
  typing does the same). Cancel always leaves the stored note as it was; a
  blank draft leaves at once without asking.
- **On the locked card:** `Resume work` (`resumeWork`, the same as the More
  item; the note is kept) and `Delete & resume` (`deleteWorkPauseNote` with
  `base`, the text on screen). The host checks first
  (`checkWorkPauseNoteDeletable`: saving off, `CONFLICT`), then asks with a
  modal (`Delete and Resume`), then `NotesService.deleteWorkPauseNote()`
  removes the key in one write.

### Read-only editor tab and copy

Two header buttons work in view mode, locked or not: `Copy note` and `Open in
editor`. Both send no text: the controller reads the stored note.

- `copyWorkPauseNote` → `vscode.env.clipboard` and a status-bar message.
- `openWorkPauseNoteInEditor` → `WorkPauseDocument.open()`
  (`src/workPauseDocument.ts`): a `TextDocumentContentProvider` for the scheme
  `mindstream-pause` and the single URI `mindstream-pause:/Work Pause note.md`.
  - A content-provider document is read-only, so it is never dirty and closing
    never asks to save. No file is created, nothing is written.
  - The text is a snapshot (`WorkPauseCopy` in `src/workPause.ts`): it changes
    only when the user opens it again, never when the note is edited, saved, or
    deleted. Before the first snapshot of a session (a tab restored by a
    window reload) it shows the stored note.
  - One tab only: one URI opens one document; `open()` fires `onDidChange`, then
    shows the document in the editor group where its tab already is.
  - The tab stays open after resuming, so a long note stays at hand while working.

### The lock (two layers)

1. **UI.** `SidebarProvider.refresh()` sets the context key from
   `WorkPauseStore.isPaused()` (also at startup and after any external file
   change). `package.json` adds `!mindstream.workPaused` to the `when` of
   every title-bar button, every More item except the two Work Pause commands,
   the editor context item, the Command Palette entries, and the
   `Ctrl+Alt+M` keybinding. `mindstream.showSidebar` stays available so the
   note can be reached. The same entries also carry `!mindstream.dataFileNewer`
   (see "Data file lock"), which takes precedence over the Work Pause lock.
2. **Code.** Commands run through `guardWhenWorkPaused()` and do nothing
   while locked, so running one by id has no effect either. `importJson`
   checks the lock itself. Webview messages go through
   `isAllowedDuringWorkPause()` in both `SidebarProvider.handleMessage()` and
   `SidebarController.handleMessage()`: only `refresh`, `saveWorkPauseNote`,
   `confirmDiscardWorkPauseDraft`, and the card's buttons (`copyWorkPauseNote`,
   `openWorkPauseNoteInEditor`, `resumeWork`, `deleteWorkPauseNote`) are processed.

`importJson` never imports a paused state: `Replace` takes the file's note
(not paused) and `Merge` keeps the current note.

### Webview

- While locked, `postState()` sends only `{ workPause }`: nothing else is drawn.
  `body.work-pause-locked` also hides every other top-level element, and the
  webview ignores every message except `state` and the two Work Pause answers.
- `#work-pause` is the solid overlay (the sidebar background) with the card; it
  uses `--work-pause-*` variables (the accent is a fixed `#8189a9`).
- The card's drop shadow is a separate `.work-pause-shadow` element (a copy of
  the sheet shape), never a `filter` on `.work-pause-card`: a filter on the
  tilted card makes the note text blurry.
- **Text direction is automatic** and ignores `mindstream.ui.direction`.
  `WorkPause.directionFor()` returns `rtl` when the first non-empty line of the
  saved text contains an Arabic letter (digits and Arabic punctuation do not
  count), otherwise `ltr`. It sets `dir` on the note text and the editor only,
  and only while the note is shown: it changes when the note is saved, never
  while typing. The header, buttons, and date never flip.
- The edit button keeps its `data-tooltip`. Focus is not moved back to it after
  Save/Cancel, because `tooltip.js` shows the tooltip of any element that
  receives focus, even from a script.
- **View mode applies light formatting** through `WorkPause.renderNoteHtml()` (in
  `media/workPause.js`). The processed HTML is set via `innerHTML`; plain text
  would escape every character, so each line is escaped first. Three patterns
  are recognized at the start of a line only:
  - `[x]` / `[ ]` (with optional `- ` / `* ` prefix and leading whitespace): a
    display-only checkbox (`span.work-pause-check`) coloured with
    `--vscode-checkbox-*` tokens.
  - `# ` followed by text (one hash, a space, then the rest): a heading
    (`span.work-pause-h1`) — larger, bold, tinted with the theme link color.
    `##` is never treated as a heading.
  - `---` (exactly three dashes, nothing else on the line): a light dashed
    divider (`span.work-pause-divider`).
  - `` `code` `` inside any line (plain text, checkbox text, heading) becomes inline
    code (`code.work-pause-code`: editor font, the ink mixed into the paper for its
    background). It is applied after
    escaping, so the span content is escaped too; an unclosed pair stays literal and a
    span never crosses lines.
  - The heading and the divider are block elements that fill their own line, so no
    `\n` is emitted after them; inside `pre-wrap` that newline would render as an
    extra blank line. A blank line the user typed after them is kept.
  - A group is a run of consecutive checkbox lines. Its first line is wrapped in
    `span.work-pause-list-start` (a block with a 10px top margin) so the group is
    spaced from the line above; like the heading, it gets no trailing `\n`. The very
    first line of the note and a line right after a blank line are not wrapped.
- View mode shows the text and the header buttons (copy, open in editor, edit);
  while locked the footer also shows `Delete & resume` and `Resume work`. Edit
  mode hides them and shows a textarea with Cancel/Save; Save is disabled for
  blank text.
- **Preview while editing.** Edit mode replaces the view-mode header buttons
  with `#work-pause-edit-tools`: `Preview formatting` and `Formatting example`.
  The preview toggle (`aria-pressed`; its icon, label, and tooltip name what the
  next click does) swaps the textarea for `#work-pause-preview`, rendered by
  `WorkPause.previewHtml()`: the draft trimmed, then `renderNoteHtml()`, so it
  looks exactly as Save will show it (direction included), or an empty-state
  line for a blank draft. Nothing is saved or sent; the draft stays in the
  textarea, and Save and Cancel work from the preview. Every way into or out
  of edit mode turns the preview off.
- **Formatting example.** `#work-pause-example` is a page of its own over the
  whole sidebar (`position: fixed; inset: 0`, above the Work Pause overlay,
  below tooltips; `body.work-pause-locked` keeps it visible). It shows
  `WorkPause.EXAMPLE_NOTE` (a realistic note that uses every pattern) rendered
  by `renderNoteHtml()` on the note's paper, a `Show source` toggle to the raw
  text, and a legend. While it is open the editor underneath is `inert`. The
  close button and `Esc` (`handleWorkPauseEscape()`: the example first, then
  the editor's Cancel) return to the editor with the draft untouched; leaving
  edit mode closes it.
- **Hints in edit mode.** The placeholder lists the questions to answer (where
  you stopped, what is half-done, the next step, what not to forget). Under the
  textarea, `#work-pause-hint` (`WorkPause.editHint()`) says what Save does
  (opened by "Pause work": it locks; while paused: there is one note and saving
  replaces it) and the formatting the view understands.
- Cancel and `Esc` share one path (`requestWorkPauseCancel`): `WorkPause.cancelAction()`
  returns `leave` when the draft equals the saved text or is blank, otherwise `confirm`, which
  sends `confirmDiscardWorkPauseDraft`. The host asks with a modal
  `showWarningMessage` (`SidebarUi.confirmDiscardWorkPauseDraft`) and answers with
  `workPauseDiscardAnswer { discard }`.
- A `state` message that arrives while editing (an external file change) never
  replaces the draft (`WorkPause.shouldReplaceDraft`); the saved text and date are
  refreshed underneath.

### Messages

- `saveWorkPauseNote` (`text`, `pause?`, `base`) → `NotesService.saveWorkPauseNote`
  (allowed while paused), answered by `workPauseSaveResult { ok }`. The draft stays
  open until `ok`; a note changed elsewhere since editing started is refused
  (`CONFLICT`) and the draft is kept.
- `confirmDiscardWorkPauseDraft` → host confirmation, answered by `workPauseDiscardAnswer`.
- `copyWorkPauseNote`, `openWorkPauseNoteInEditor` → the stored text to the
  clipboard / the read-only tab (`SidebarUi.copyWorkPauseNote`, `openWorkPauseNoteInEditor`).
- `resumeWork` → `WorkPauseStore.resume()`.
- `deleteWorkPauseNote` (`base`) → `checkWorkPauseNoteDeletable`, then
  `SidebarUi.confirmDeleteWorkPauseNote`, then `NotesService.deleteWorkPauseNote`.
- Host → webview: `openWorkPauseEditor { note }`, `workPauseDiscardAnswer`, `workPauseSaveResult`, and `state.workPause`.

The discard question is a modal `showWarningMessage` ("Discard your unsaved changes to the note?").
The delete question is a modal with the detail that the note is deleted for good and can be
opened in the editor or copied first; its button is `Delete and Resume`.

## 11. Task groups

A note with at least one task is a **task group**: an ordered checklist under
its description, with a progress bar on its card and in the viewer. There is no
separate type or flag: the tasks themselves make the difference.

### Data

`MindStreamItem.tasks?: { title, completed }[]`. The order is the array index
(there is no `order` field), and the list lives inside the note, so archive,
delete, Markdown export, and JSON import/merge need nothing extra.

- The key is written only with at least one task; an empty list deletes it, so
  a regular note keeps its exact shape.
- `sanitizeTasks()` (`src/tasks.ts`) is the single cleaner: it keeps entries
  whose `title` is a string, trims it and folds line breaks into spaces (a title
  is one line), drops empty titles, reads `completed` as true only when it is
  exactly `true`, and returns `undefined` when nothing is left. It never cuts a
  title: `NotesService` (through `cleanTasks`) refuses a title over
  `MAX_TASK_TITLE` (250) before it calls it. A stored list is checked first by
  the storage gate (at most 40 tasks, each title one line, not empty, at most
  250: file `07` W8), so `normalizeStoredTasks()` only keeps it, with its extra
  fields; a list over a limit stops the workspace and is never cut.
- A note holds at most `MAX_TASKS` (40) tasks; a longer list is refused. The
  webview has no task limit of its own: the host refuses.

### Rules

- Progress is completed / total. Tasks may be completed in any order.
- Checking a task never changes the note's `status`; it does update
  `updatedAt` (so `Sort by date` moves the card up).
- The progress bar is shown on cards (including weekly-report cards) and in the
  viewer, never in the editor.

### Messages

| Message            | Fields                              | Handling                                                                                                   |
| ------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `addItem`          | `tasks` (raw)                       | stored through `sanitizeTasks()`; no key without tasks                                                     |
| `updateItem`       | `tasks` (raw)                       | a sent array replaces the list (empty after cleaning removes the key); no array leaves the tasks untouched |
| `setTaskCompleted` | `id`, `index`, `title`, `completed` | `ItemsStore.setTaskCompleted()`                                                                            |

`setTaskCompleted` carries the explicit value (not a toggle), so a repeated
message changes nothing more. It is ignored unless the task at `index` still
has that `title`, so a list changed meanwhile (an external file edit) is never
updated at the wrong position. Work Pause blocks it like every other mutation.

### Webview

- `media/taskList.js` (global `TaskList`, unit-tested): `isTaskGroup()`,
  `progress()` (`{ completed, total, percent }`), `move()` (returns a new array), and
  `focusAvailable(count)` (true above `FOCUS_MIN_TASKS`, 5).
- `buildProgressBar()` (`media/sidebar/taskProgress.js`): a `role="progressbar"`
  row with a checklist icon, the bar (fill width from the `--task-progress`
  custom property), and a `completed/total` label. It turns green when complete.
- **Viewer**: `#view-tasks` sits under the description. Clicking anywhere in
  a task row toggles its checkbox (rows are not text-selectable and show a
  pointer cursor). Each toggle updates the row and the bar at once, then posts
  `setTaskCompleted`. Each
  `state` message calls `refreshView()`, which re-reads the note (closing the
  viewer if it was deleted). Rows are rebuilt only when the titles or the
  archived state change; otherwise they are updated in place, so the focused
  checkbox keeps its focus (moving focus by script would show its tooltip).
  For an archived note the list is read-only: checks are disabled, rows do not
  toggle, and `ItemsStore.setTaskCompleted()` refuses the write as well.
- **Editor**: `#f-tasks` holds the form's own copy of the list
  (`setFormTasks()` / `getFormTasks()` in `taskEditor.js`). Each row is:
  the sequence number (a `<button class="task-seq">` that is also the drag
  handle, with a grab cursor), a one-line `<input>` (a title is never
  multi-line while editing), the completed checkbox, and a remove button. Enter
  adds a task below; Backspace in an empty title removes it; Alt+Up/Down (on the
  title or the sequence button) reorders it; Ctrl+Up/Down (Cmd on macOS) moves
  focus to the previous/next title without reordering. An info button
  (`#f-tasks-info`, a `codicon-info` icon) sits beside the "Tasks (optional)"
  label and, only with more than one task, lists every shortcut in its
  `data-tooltip`. Dragging uses pointer events with
  pointer capture on the sequence button, never HTML5 drag-and-drop (VS Code
  webviews intercept drags for file drops). The dragged row never leaves the
  DOM; its neighbours move around it, so the capture is never lost. The
  sequence button has no `data-tooltip`, because focus returns to it by script
  after a keyboard move. The list scrolls on its own (`max-height`), so Save
  stays on screen. Save always sends the full list.
- **Row height**: an editor row is exactly 34px (title input and remove button
  26px). With the list's 2px gap the row pitch is 36px, a whole number of
  device pixels at 125%-200% display scaling, so rows and gaps look identical.
  Content-sized rows (a 33.2px row at 125%) snap to 41 or 42 device pixels
  unevenly.
- **Narrow rows**: each editor row is an inline-size container; when its width
  is under 230px the checkbox is hidden (the completed state is kept). The
  viewer is unaffected, and its titles wrap.
- **Focus mode**: `#f-tasks-focus` (an icon toggle beside "+ Add task", shown
  only while `TaskList.focusAvailable(count)`, i.e. more than 5 tasks) folds the
  description (`#f-desc-field`) away through the `tasks-focus` class on the
  card, and sets the list's `max-height` to the viewport room that leaves.
  `taskEditor.js` measures the card's chrome once (everything but the
  description and the list) when the mode turns on, then sets `--focus-max`
  (the list's own max-height) to the modal height minus that chrome and
  re-measures it on resize. It is manual, never saved, and off in every newly
  opened editor. When the list drops to 5 tasks or fewer the button hides and
  the mode ends. While it is on, the description height observer saves nothing
  (a folded field measures 0), and an emoji picker anchored to the description
  closes.

## 12. Description in an editor tab

A long description is edited in a normal VS Code editor tab instead of the
narrow textarea. The note form stays the only owner of the text: the tab is a
second way to edit it, and nothing reaches the data file until the form's own
Save. Every text the tab sends lands in the form's textarea, so an edit in the
tab marks the form changed, and the form's report of unsaved changes then holds
an agent's writes to the note back (`NOTE_BEING_EDITED`, §13 "Locks").

### Where the state lives

- `DescriptionDraft` (`src/descriptionDraft.ts`, no `vscode`) holds at most one
  draft, started by `open(title, text)`. It keeps two texts: `saved` (the
  virtual file's content, changed only when the tab is saved, so VS Code never
  sees the file change under a dirty editor) and `live` (what the form uses,
  updated on every edit, line breaks normalized to LF). Every draft gets a new
  path, `/<id>/<note title>.md` (`draftFileName()` makes the title safe, falls
  back to `Note description`, caps it at 60 characters).
- `DescriptionEditor` (`src/descriptionEditor.ts`) is the `vscode` layer: a
  `FileSystemProvider` for the `mindstream-desc` scheme (one file, every other
  operation refused), plus the tab handling. A virtual file is used so Ctrl+S
  saves without a Save As dialog. The files are Markdown, which VS Code wraps by
  default. It exposes `onDidChangeText` (every edit or save) and
  `onDidCloseByUser` (the final text when the user closes the tab). It reads
  `mindstream.descriptionTab.onClose` through an injected function.
- `DescriptionDraft.finalText(keepEdits)` is the text handed back on a user
  close: every edit (`live`) when `keepEdits`, otherwise only what the tab saved.
- `noteFormSettings.ts` (no `vscode`) holds the two setting types and their
  normalizers: an unknown `descriptionTab.onClose` means `keep`, an unknown
  `noteForm.onCloseWithChanges` means `ask`, so a bad value never loses text.
- `SidebarProvider` receives the `DescriptionEditor` through its constructor,
  forwards both events to the webview, and implements
  `SidebarUi.openDescriptionEditor` / `closeDescriptionEditor`.
- A draft can also be shown in VS Code's Markdown preview: a custom editor tab
  (`TabInputCustom`, view type `MARKDOWN_PREVIEW_VIEW_TYPE` =
  `vscode.markdown.preview.editor`) on the same `mindstream-desc` URI. Every tab
  check goes through `tabUri()` and `showsDraft()`, so a preview tab counts like
  a text tab: the draft lives on while any of them is open, `closeTabs()` closes
  previews too, and a dirty tab is shown with `activateTab()` before it is
  reverted. `open(title, text, preview)` with `preview` shows the open preview
  tab, or opens one with `vscode.openWith` (beside the text tab when one is open).

### Stored note in the Markdown preview

- Ctrl+Click on a card's View button (`.card-view-btn`, shown only for a
  description too long for the card) or "Open in Markdown preview" in the note
  viewer's options menu posts `openNotePreview { id }`. The controller reads the
  stored note (the webview sends only the id) and does nothing for a note
  without a description. The menu item is disabled (`aria-disabled`,
  `.cs-item-disabled`, a tooltip) for such a note; `bindActionMenu()` ignores a
  click on an `aria-disabled` item.
- `NotePreviewEditor` (`src/notePreviewEditor.ts`) is a read-only
  `FileSystemProvider` (`isReadonly`) for `mindstream-preview:/<note id>/<title>.md`,
  so "Reopen as source file" shows a read-only text editor and nothing is ever
  written. One tab per note: opening again reveals it.
- It follows the data: `SidebarProvider.refresh()` (run after every change from
  any caller) calls `notesChanged()`, which fires a change for the open previews
  whose text differs (`NotePreviewFiles.hasChanged()`), so VS Code reloads them.
  A deleted note keeps showing its last text.
- While the notes are hidden (work paused, data file lock) the files cannot be
  read and `closeAll()` closes their tabs; `openNotePreview` is refused like any
  other message then (not in `ALLOWED_WHILE_PAUSED`).
- The cards show which notes are open: `NotePreviewEditor.onDidChangeOpen` fires
  the ids of the notes in a preview tab (`openPreviewIds()`, only when the set
  changed, from `tabGroups.onDidChangeTabs`), and `SidebarProvider` posts
  `notePreviewsOpen { ids }`; every `state` message carries `notePreviewIds` too.
  The webview keeps `state.previewOpenIds`; `card.js` `setPreviewMark()` gives an
  open note's `.card-view-btn` the `preview-open` class (visible even when the
  description fits the card, blue icon in its hovered look) and
  `aria-pressed="true"`, and `markOpenPreviews()` updates the buttons in place
  without redrawing the list.

### Line breaks in a note's preview

- `package.json` contributes `"markdown.markdownItPlugins": true`, so VS Code's
  Markdown extension activates MindStream and calls `extendMarkdownIt(md)` from
  the object `activate()` returns. Every return path of `activate()` (no folder,
  no storage, the normal one) returns `markdownExports`.
- `addNoteLineBreaks(md, enabled)` (`src/previewLineBreaks.ts`, no `vscode`)
  wraps markdown-it's `softbreak` render rule: it writes `<br>` (`<br />` with
  `xhtmlOut`) when `enabled()` is true and `env.currentDocument.scheme` is
  `mindstream-preview` or `mindstream-desc` (`rendersNote()`); otherwise it runs
  the rule that was there before (or writes `"\n"` when there was none). Other
  Markdown files keep `markdown.preview.breaks`.
- `enabled` reads `mindstream.markdownPreview.lineBreaks` (boolean, default
  `true`; only an explicit `false` turns it off, `isPreviewLineBreaksOn()`) at
  every render. VS Code caches tokens, not HTML, so the render rule always runs.
  A change of the setting runs `markdown.preview.refresh` (its failure is
  ignored: the built-in extension may be disabled), and open previews redraw.
- Only the preview's HTML changes: the stored text, Copy content, and Export
  Markdown are the note as written.
- `env.currentDocument` is not a documented API of VS Code's Markdown
  extension. If it disappears, `rendersNote()` is false and the preview simply
  follows `markdown.preview.breaks`. Another plugin that replaces `softbreak`
  after this one, without calling the previous rule, wins over it.
- Tests: `test/previewLineBreaks.test.ts` (a fake `md`), `e2e/preview-line-breaks.spec.ts`.

### Settings

| Setting                                  | Values             | Default | Effect                                                                                                                                                                |
| ---------------------------------------- | ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mindstream.descriptionTab.onClose`      | `keep` \| `ask`    | `keep`  | `keep`: the tab saves itself 150 ms after every edit (so it is never "modified" and VS Code never asks); `ask`: VS Code's Save / Don't Save / Cancel question appears |
| `mindstream.noteForm.onCloseWithChanges` | `ask` \| `discard` | `ask`   | `ask`: closing the form (Cancel, X, Esc) after any field changed asks Save / Discard / Cancel; `discard`: closes at once                                              |

Neither setting writes the data file: the tab only updates the form, and the
form's own Save stores the note. The second setting reaches the webview as
`state.noteFormCloseBehavior` (`state` message field `noteFormCloseBehavior`).

### Behavior

| Situation                                                  | Result                                                                                                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Click `#f-desc-external`                                   | the tab opens with the form's description; the button stays active (blue icon) and further clicks only reveal the tab                    |
| Ctrl+Click `#f-desc-external`                              | the draft opens in the Markdown preview, beside an open text tab; an empty description does nothing                                      |
| "Open as Preview" / "Reopen as source file" in the tab     | the same draft switches views; the field stays read-only and every edit still reaches the form                                           |
| Edit in the tab                                            | the form's textarea follows at once                                                                                                      |
| Ctrl+S in the tab                                          | updates the form only (the data file is not written); with `ask` it shows a status bar message                                           |
| Description field while the tab is open                    | read-only and mirrored from the tab; the button stays active and an "Editor tab..." hint ripples beside it; no emoji is inserted into it |
| Form closed after a save succeeded, or another note opened | the tab closes without a Save prompt                                                                                                     |
| Cancel, X or Esc with no field changed                     | the form closes at once                                                                                                                  |
| Cancel, X or Esc with a changed field (`ask`)              | a modal asks Save / Discard / Cancel before anything closes (see "Closing the form" below)                                               |
| Cancel, X or Esc with a changed field (`discard`)          | the form and the tab close at once; the changes are lost                                                                                 |
| Save refused (storage problem, work paused)                | the form and the tab stay open, nothing is lost                                                                                          |
| The user closes the last tab (text or preview) (`keep`)    | the textarea is editable again with the latest text, with no question                                                                    |
| The user closes the tab with unsaved edits (`ask`)         | VS Code asks; Save and Don't Save both end the draft, Don't Save returns only the text saved in the tab                                  |
| Work is paused                                             | the tab closes (`SidebarProvider.syncWorkPauseContext()`); the open message is refused like any write                                    |
| Sidebar page rebuilt, or window reloaded                   | leftover `mindstream-desc` tabs are closed (`resolveWebviewView()` and the `DescriptionEditor` constructor)                              |

### Messages

- Webview → host: `openDescriptionEditor` (`title`, `description`, `preview`:
  only `true` asks for the Markdown preview), `closeDescriptionEditor`,
  `openNotePreview` (`id`), and `confirmCloseNoteForm`. All are blocked while
  work is paused.
- `confirmCloseNoteForm` only asks: `SidebarUi.confirmCloseNoteForm()` shows a
  modal `showWarningMessage` ("Save your changes to the note?", Save / Discard,
  Esc = cancel) and `answerCloseNoteForm()` replies `noteCloseAnswer { choice }`
  with `save`, `discard`, or `cancel`. The host never reads or writes a note here.
- Host → webview: `notePreviewsOpen` (`ids`: the notes open in a preview tab),
  `descriptionEditorOpened` (`text`: the draft's text, which may
  be newer than the form's when the tab was already open),
  `descriptionEditorText` (`text`), `descriptionEditorClosed` (`text`), and
  `noteCloseAnswer` (`choice`).

### Closing the form

`noteEditor.js` takes `NoteForm.snapshot()` of the title, description, type,
category, priority (only while the priority system is on), and the task list
when the form opens (`rememberInitialForm()`). X (`#modal-close`), Cancel
(`#modal-cancel`), and Esc all call `requestCloseModal()`, which compares the
current fields with that snapshot through `NoteForm.closeAction()`:

- `close`: nothing changed, or the setting is `discard`: `closeModal()` runs.
- `confirm`: the form posts `confirmCloseNoteForm` and stays open
  (`closeConfirming` blocks a second question). The answer `save` runs the
  form's own `saveModal()`, so the form closes only once the host confirms the
  note was stored and a refused save keeps everything; `discard` runs
  `closeModal()`; `cancel` keeps the form.

### Opening a new note while a form is open

`mindstream.addNote` (Ctrl+Alt+M), `mindstream.addNoteToLine` and `mindstream.addNoteToLines` are async: all
go through `SidebarProvider.revealView()` (runs `workbench.view.extension.mindstream`
and waits, bounded, for a never-opened view), so the sidebar always shows. The
host posts `openAddNote`, and the webview calls `requestOpenAdd(link)` instead
of `openAdd()` directly:

- Form hidden, or unchanged (`NoteForm.closeAction()` is `close`): the new form
  opens at once (an open description tab ends with the old form).
- Changed and the setting is `ask`: the same Save / Discard / Cancel question as
  closing (`confirmCloseNoteForm`). `save` opens the new form only after the host
  confirms the note was stored (`openAfterSave`); `discard` opens it; `cancel`
  keeps the current form and its text.
- A Save in flight or an open question ignores the request.

The code link of the request is held by the controller (`offerLink()`) and
becomes the pending link only when the webview sends `newNoteFormOpened`
(`linked: true` for a code link), so a cancelled request never changes the link
of the form that stays open.

The comparison ignores what Save drops anyway (title padding, tasks with a blank
title) and treats CRLF and LF as the same, because the description tab may use
CRLF. The text typed in the description tab counts as a change because it flows
into `#f-desc` while the tab is open.

### Webview

`noteEditor.js` keeps `descExternal`. `setDescExternal()` toggles the textarea's
`readOnly`, the `#f-desc-external-hint` note (`Editor tab...`), and the button's
`active` class / `aria-pressed`. `openAdd()`, `openEdit()`, and `closeModal()`
end the draft first. A `descriptionEditorOpened` answer that arrives after the
form closed sends `closeDescriptionEditor`, so no tab is left without an owner.
`openDescriptionEditor(event)` sends `preview: true` on Ctrl/Cmd+Click (nothing
with an empty description); `refreshPreviewHint()` sets the button's
`data-tooltip-footer` from the description (on `input`, open, and tab text).
Focus mode hides the whole description field, button included.

### Length counters (no silent cutting)

A text field has no `maxlength`: the browser would cut a pasted text without a
word and the note would be saved short. The title, the description, and the Work
Pause editor carry their limit in `data-max-length` (written from
`MAX_NOTE_TITLE`, `MAX_NOTE_DESCRIPTION`, and `MAX_WORK_PAUSE_TEXT`, so the page
and the host never disagree) and have a counter element (`#f-title-limit`,
`#f-desc-limit`, `#work-pause-limit`, `role="status"`, `aria-live="polite"`).

- `FieldLimit` (`media/fieldLimit.js`, unit-tested) decides: the counter shows from
  80% of the limit (`Math.ceil`), reads `1,234 / 300`, and is an error over the
  limit. Lengths are `String.length`, the same count the host checks.
- `limitCounter.js` binds a field to its counter (`bindLimitCounter()`), updates it
  on `input`, and exposes `refreshLimit()` and `isOverLimit()`. Code that sets
  `.value` (opening the form, text coming back from the description tab, the Work
  Pause "Start a new note") must call `refreshLimit()`, because that fires no
  `input` event. An emoji inserted by the picker dispatches `input` itself.
- Over the limit the counter turns to the error color (`.over`), the field gets
  `aria-invalid="true"`, and Save does nothing: the form stays open, the focus
  goes to the field, nothing is sent and nothing is removed. A description open in
  an editor tab is read-only, so it is shortened in the tab.
- The host stays the final check (`INVALID_INPUT`); the counter only tells the
  user first. `#f-category-name` and `#f-type-name` keep `maxlength` (80): short
  names are typed, not pasted.

## 13. MCP server (`src/mcp/`)

An AI agent reads and writes the notes through the Model Context Protocol. The server
runs inside the extension host, in every window that has a workspace folder, with no
user action (activation is `onStartupFinished`), unless the machine setting
`mindstream.mcp.enabled` is `false` (see "The on/off setting" below). It adds no write rule of
its own: every write is a call to `NotesService`, every read a call to `NotesQuery`.

### Architecture and the dependency rule

```
mcpController (vscode) -> mcpHttpServer -> mcpServerCore (SDK) -> mcpRouter -> tools/prompts -> NotesService / NotesQuery
                       |-> innerServer ------------------------------------------------------> tools
                       |-> routerRegistry, portHolder                mcpRouter -> routerRegistry, workspaceMatch
                       `-> clientConfigs, clientGuides,              mcpHttpServer, innerServer -> httpGuard
                           connectPanelLogic, mcpConnectFlow (pure)
```

- Only `mcpServerCore.ts` imports `@modelcontextprotocol/*` (SDK v2, bundled by esbuild
  as CJS). Only `mcpController.ts` imports `vscode`. `test/mcpImports.test.ts` enforces
  both, and that the tool layer imports no transport.
- The SDK is `@modelcontextprotocol/server` and `/node` (dependencies) and `/client`
  (a devDependency, tests only). The server is stateless: a server instance per request
  (`createMcpHandler`), no session store. A client of the 2025 protocol is served too.

### One endpoint for every workspace

A client keeps one global entry (`http://127.0.0.1:<port>/mcp/<client-id>`, or the plain
`/mcp` for any other agent; one token) while every window of the same editor serves its own
folder. Another editor on the machine has its own
port and its own token, so the two never meet.

- **Inner server** (`innerServer.ts`): every window listens on `127.0.0.1` on a port the
  system picks and serves `POST /call` for its own workspace only. It is the only writer
  of its data file.
- **Registry** (`routerRegistry.ts`): every window writes `window-<pid>.json` (protocol,
  folder, inner port, pid, start time; never the token) into `globalStorageUri/router`,
  atomically, and deletes it first thing on shutdown (`createShutdown` in
  `mcpControllerLogic.ts`: the file is removed before any server is awaited, because the
  host can end the process while one is closing; every caller of `shutdown()` shares the
  same run). Dead, corrupt, and duplicate entries are ignored (the newest live entry of a
  folder wins).
- **Fixed port** (`portHolder.ts`): every window tries to listen on `mindstream.mcp.port`
  when it is set, otherwise on the port of its editor (`editorPort.ts`; machine scope). The
  operating system lets one succeed: that window is
  the router. The others retry every 3 s, so one takes over within seconds after the
  router closes. A port held by a program that is not MindStream is `blocked`.
- **Routing** (`mcpRouter.ts`): every tool takes a required `workspace` (the absolute
  path of the agent's project root). The router picks the registered folder that is the
  longest prefix of it on a separator boundary (`workspaceMatch.ts`; case-insensitive on
  Windows only). Its own folder runs locally; another window's is forwarded to that
  window's inner server (a new connection per call, 10 s limit); no match is
  `WORKSPACE_NOT_OPEN`, which names no path (neither the one sent nor the open folders).
  Only a refused connection (`ECONNREFUSED`) proves that nothing ran: that entry is dropped
  and answered as not open. Any other failure (a reset, a timeout, a non-200 answer, a
  body that does not parse, or a parsed body that `isToolResult()` rejects) is
  `WORKSPACE_NOT_RESPONDING`, keeps the entry, and is never retried: it means "the result
  is unknown", never a refusal; its fix depends on the tool's `kind` (a write: do not
  repeat it blindly; a read: call again). The reason goes to the Output channel only.
  Calls are not pooled because a reset of an idle pooled socket cannot be told apart from
  a reset after the call ran. A protocol version mismatch is `WORKSPACE_VERSION_MISMATCH`
  (`innerCall.versionMismatch()`), answered by the router before it forwards and by the
  inner server before it looks up the tool: nothing ran. The router never reads or writes
  another workspace's data file. `workspace` (the matched folder) is added only to a
  success of `project_summary` or of a tool whose `kind` is `"write"`; never to another
  read or to a refusal.

### Reply budget (`replyBudget.ts`)

- **One budget per client, chosen once per request.** The path of the URL names the client:
  `/mcp/<client-id>` for a client of `clientList.ts` other than `other`, the plain `/mcp` for
  the `safe` profile. `PROFILE_REPLY_BYTES` gives the budget (`safe` and `cline` 6,000,
  `antigravity` 8,000, `vibe` 12,000, `copilot` 18,000, `cursor` and `codex` 28,000,
  `claude-code` and `kilo` 40,000, `zoo` 64,000; a re-test of a client only corrects its
  row) unless the user set one. The path is a label, not an identity or a credential.
- **The user's budget** (file `02` B5): `mindstream.mcp.replyBudget`, machine scope, an
  object keyed by client id (`other` is the plain `/mcp`), each a whole number from 6,000 to
  100,000. `parseBudgetSetting()` ignores a bad key or value, the profile's budget applies,
  and keeps one message per ignored value. The controller reads it on activation and on
  every change of it (`nextBudgetStep()`, `mcpControllerLogic.ts`): one Output line per
  ignored value that is new or changed, the panel shows all of them at the top of its
  pages, and when a profile's budget changed `NotesQuery.budgetChanged()` drops every
  description page object (file `05` N8; list snapshots stay). The handler reads the
  checked values once per request (`McpServerInfo.budgets`, `contextOfRequest()`), so a
  change applies from the next request. The panel page of a client (**Reply budget**) saves
  one key at the user scope (`withBudget()`), after a modal confirmation when the value is
  above the profile's budget (`budgetConfirmation()`), and **Use its own budget** removes that
  key only.
- **Path gate** (`McpHttpServer.handle`): after the health check, discovery, and the peer and
  token checks, `contextOfPath()` accepts exactly `/mcp` and `/mcp/<client-id>`
  (case-sensitive, no trailing slash). Any other path is 404 with one Output line (the
  bounded `describeCaller`). A caller without the token gets 401, never 404, so client ids
  cannot be probed; a mistyped id is never mapped to `safe`.
- **Request scope.** The SDK calls the server factory once per HTTP request with that
  request (`requestInfo`); `contextOfRequest()` reads its path, and the new server binds the
  `ReplyContext` `{profile, replyBytes}` to every tool. The dispatcher passes it to a local
  tool's handler and in a forwarded call (`context`, required). The inner server checks the
  version, then the context (`parseReplyContext()`: a known profile and an integer from
  6,000 to 100,000, nothing else), then the tool: a missing or malformed context is
  `INVALID_INPUT` with the fix "Reload all VS Code windows of MindStream." The budget is
  never kept in shared state. `PROTOCOL_VERSION` stays 1.
- **Measure and final check.** `renderResult()` is the one serializer of tool results (one
  text block with one JSON object, `isError` on a refusal); `replyBytesOf()` counts the
  UTF-8 bytes of that final result (no JSON-RPC, HTTP, or SSE framing). `checkReply()` runs
  on every reply after the router added `workspace`: within the budget it passes unchanged;
  an oversized refusal is a bug (thrown), for every tool; an oversized success of a tool
  whose `replyBudget` is `met` becomes `REPLY_TOO_LARGE` for a read (fields `replyBytes` and
  an optional validated `id`; fix "This tool cannot deliver this value within the reply
  budget.") and a bug for a write; a tool whose budget is still `pending` passes unchanged.
  Nothing is cut. A tool is `pending` until the stage that pages or bounds its replies
  sets `met`; since Stage 11 every tool must be `met` (`test/replyBudget.test.ts` fails on a
  `pending` tool), and all 22 registered tools are.
- **`limits`**: `project_summary` returns `limits.replyBytes`, the budget of the client that
  made the request, on forwarded calls too, `limits.listPageMax` (the highest `limit` of
  `list_notes` for that budget, `listPageMax()`), and `limits.descriptionChars`
  (`MAX_NOTE_DESCRIPTION`, UTF-16 units). Its description says that `...Chars` limits count
  UTF-16 code units (an emoji counts 2) and `replyBytes` counts UTF-8 bytes. It also returns
  `limits.uploadPartChars` and `limits.uploadPartsMax` (the description tools). Neither the
  reply nor the description lists the refusal codes: every refusal carries its own code,
  message and `fix`. The codes are `MCP_ERROR_CODES` (`mcpTypes.ts`, the four lists in one; 23
  codes, `11` § 0.6 less `DATA_TOO_LARGE`; `test/errorVocabulary.test.ts` diffs them).
- **Tool texts** follow five rules, checked in `test/mcpTools.test.ts`. A description is about
  its own tool, and names another one only as the next step or the right choice. What one
  argument means is said in that argument only. A refusal is not explained: its `fix` says the
  next step. Fixed limits are numbers built from the constants, never `limits.<name>`. The
  "never send it again blindly" warning is only where a second call does harm (`add_note`,
  `append_note_description`): a repeated `new_` gets `DESCRIPTION_EXISTS`, a repeated `replace_`
  or `edit_` gets `CONFLICT`. Each description is at most 1,000 bytes, all together 9,000.

### Security (`httpGuard.ts`)

Every listener (public and inner) checks, in order: the peer is loopback; no `Origin`
header (a browser always sends one, an agent never does); the `Host` header names this
server (`127.0.0.1:<port>` or `localhost:<port>`, against DNS rebinding); the bearer
token, compared in constant time. A server with an empty token refuses everything. A
refusal is logged as status and reason only, never the token or the body.

The holder check (`GET /mindstream-health?nonce=<32 hex>`) never carries the token,
because whatever holds the port may be another program. It passes the peer checks
(`checkPeer`: loopback, no `Origin`, `Host`) but not the token check. The holder answers
`{ protocol, proof }`, where `proof = holderProof(token, nonce)` (HMAC-SHA256 keyed by the
token). The prober (`probePortHolder`) sends a fresh random nonce and calls the holder
MindStream only when `verifyHolderProof` succeeds; with no token it sends nothing. A
holder with no token yet answers 503.

### Token and port

One token per user in `SecretStorage` (key `mindstream.mcp.token`): 32 random bytes,
base64url. Only the window that holds the port creates it, and only while it is empty;
the others read it on `secrets.onDidChange` (fired in every window), once when their role
changes, and once when the connect command runs with no token. Nothing polls the secret.
`applyToken()` keeps a read token only when it differs (`nextToken()`), so a repeated read
fires no Copilot update and no panel message. "Regenerate MCP token"
stores a new one after a confirmation (from the command or from the panel's footer), then confirms with a "Connect an AI agent" button
that runs the connect command. The token is never in a setting, a project file, the
registry, a log line, or a message. `SecretStorage` keeps secrets on the client, so every
window (local, WSL, SSH) reads the same token: one regenerate changes it in all of them,
and both texts say that every agent entry, WSL and SSH included, must be copied again.
Each machine still has its own registry and port.

Every refusal is logged with who made it (`describeCaller` in `httpGuard.ts`): method,
path without the query, whether an `Authorization` header came (never its value), and the
`User-Agent`. The setting `mindstream.mcp.port` has type `["integer", "null"]` and default `null`
(a plain `integer` without a default shows `0` and a red "greater than or equal to 1024"
error in the settings editor), so the controller reads it through `inspect`
(`userPortSetting`): a value counts only when a scope sets it.

OAuth discovery: some clients (Antigravity, a Go client) ask `GET /.well-known/...` before
they use the configured token. The public server answers those with `404` and
`DISCOVERY_NOTE` ("MindStream does not use OAuth, send the MindStream token as
`Authorization: Bearer <token>`") in the body and in the log, instead of a 401 that looks like
a wrong token. The peer checks (loopback, no Origin, Host) still apply to them; `/mcp` stays
behind the token.

A request refused with a well-formed bearer token (43 base64url characters) that is not
the current one sets `wrongToken` on the guard result; the public server calls
`onWrongToken`, and the controller warns once per session that an agent uses an old
token, with the same button. A missing or malformed header never warns. The warning is
skipped for the rest of the session after "Regenerate MCP token", whose confirmation
already says it.

### Tools, prompts, and the rules snippet

- 18 tools (`tools.ts`: `MCP_TOOLS`): nine read (`project_summary`, `list_notes`,
  `get_note`, `get_note_description`, `get_note_tasks`, `get_note_metadata`,
  `get_note_link`, `list_types_and_categories`, `get_work_pause_note`), eight write
  (`add_note`, `update_note`, `set_note_status`, `set_note_tasks`,
  `set_task_completed`, `set_note_archived`, `add_category`, `add_type`), and
  `focus_category`, which writes no note and only changes what the open sidebar
  shows (next section). Every input schema is plain JSON
  Schema (`toolKit.ts`) with a required `workspace`; an argument the tool does not take
  is refused, and so is an unknown tool name. No tool deletes, pauses or resumes work,
  writes the Work Pause note, edits a code link, imports, exports, or changes settings.
- **Write receipts** (`writeReceipt.ts`, file `07` W3): a write answers with a small
  receipt and never repeats content (no description, no task title, no value before or
  after; the service's `FieldChange` list stays inside the service). A note write gives
  `id`, the stored `title`, `rev` after the write, then: `update_note` `changed`;
  `set_note_status` `changed`, `status`, `previous`; `set_note_archived` `changed`,
  `archived`, `previous`; `set_task_completed` and `set_note_tasks` `changed`,
  `taskCounts {done, total}`; `add_note` nothing more (`rev` is 1). `changed` lists the
  fields actually written (`RECEIPT_FIELDS` order); a call that changes nothing gives
  `changed: []` and the same `rev`. `add_category` gives `id`, `label`; `add_type` also
  `icon` when set. `focus_category` gives `shown`, and with `shown: false` its `reason`
  and the fixed sentence of that reason as `message`. The router adds `workspace` to
  every one.
- **The receipt check** (file `02` B10, file `07` W10): every field of a receipt is
  bounded, so each write tool has one largest receipt (`LARGEST_RECEIPTS`: a 300-unit
  title of the costliest character, `\u0001`, 7 bytes once serialized twice; the
  largest `rev`; every `changed` name the tool can list). `largestReceiptBytes()` adds
  the window's registered folder (`ToolContext.folder`, the same text the router adds
  as `workspace`, so a forwarded call is measured in the window that runs it) and
  measures with `replyBytesOf()`. When it is over the request's budget, the write is
  refused with `WRITE_RECEIPT_TOO_LARGE` ("This write cannot be confirmed within the
  reply budget of this client." / "Tell the user.") before any change and before any
  sidebar request; `NotesService` runs the check (`WriteOptions.checkReceipt`) after
  the write's other refusals. Largest receipts with an empty folder: 2,231 to 2,312
  bytes for the note writes, 666 `add_category`, 740 `add_type`, 266 `focus_category`.
  The write tools are `met` in the final check.
- **Tasks**: `add_note` and `update_note` no longer take `tasks`;
  `set_note_tasks {id, expectedRev, tasks}` replaces the whole list (`NotesService.setTasks`).
  `add_note` takes no description and `update_note` takes only `title`, `typeId`,
  `categoryId` and `priority` (file `07` W1, W7); the description tools write the
  description. The `add_note` description says to suggest a note and add it only after the
  user agrees, or at once when the user asked for it (the copied rules say it too, but few
  users copy them). It also says that the description is written
  afterwards with `new_note_description` and the tasks with `set_note_tasks`, and that
  after an unknown result the agent looks for the note with `list_notes` and never repeats
  the call blindly (file `07` W6).
- The Work Pause note is the user's own note for a long absence (section 10).
  `WORK_PAUSE_NOTE_RULE` says so in `get_work_pause_note`: an agent reads it only when the
  user asks, it is not a record of agent sessions, and no tool writes it. No tool, prompt, or rule tells an agent to read
  it at the start of a session or to write it at the end.
- Statuses follow the user (`STATUS_RULE`, in `set_note_status` and the prompts
  `continue_work` and `review_stale_links`; the server instructions carry only its part an
  agent needs before it opens the tool, `STATUS_START_RULE`): when the user asks to carry out a note, in any words, the agent moves
  it from pending to in-progress before changing anything for it, one note at a time as
  it starts each; reading, explaining, evaluating, or planning a note leaves its status
  as it is; a note that is not pending is not moved; a completed note is never changed
  unless the user asks; an agent never marks a note
  completed or canceled on its own, but asks when the work seems finished and leaves it
  in-progress otherwise; asked whether everything is finished, it lists the notes still
  in progress.
- `USER_FIRST_RULE` (rules snippet and server instructions): these are defaults, and the
  user's own instructions and rules always take precedence. The Work Pause rule is worded
  once (DEC-38): `WORK_PAUSED_RULE` is "If a write is refused with WORK_PAUSED: " and the
  `WORK_PAUSED` fix itself (`WORK_PAUSED_FIX`, `toolErrors.ts`), in the rules snippet and
  the prompts; the server instructions and the tool descriptions do not repeat it, because
  the refusal carries it.
- A refusal is a result, not an exception (`toolErrors.ts`): `{ ok: false, code, message,
fix, fields? }`. `message` is the reason only (no "Not saved:" or "Nothing was
  changed."); `fix` is one next step. Both are kept apart where the refusal is raised
  (`DomainError.reason` and `fix`, `ArchivedNoteError`, `StorageError.agentRefusal`,
  the router refusals, `versionMismatch()`); the sidebar still shows the joined
  `DomainError.message`. `fields` are bounded values of the code (`CONFLICT`: `id`,
  `rev`; `DUPLICATE`: `id`, `label`), never a whole note. A caller's value repeated in a
  refusal goes through `quoted()` (`domainError.ts`): quoted, escaped, and cut at 40
  units with "…". Anything that is not a refusal is a bug and is rethrown.
- Every result (`toCallToolResult`) is one text block whose text is exactly one JSON
  object: `{"ok":true, ...data}`, or `{"ok":false,"code","message","fix", ...fields}`
  with `isError: true`. There is no sentence, no `structuredContent` and no
  `outputSchema`: clients differ in what they give the model (VS Code and Claude Code
  give only `structuredContent` when it is present; Cline gives both, so the data
  arrives twice), while every client gives it the text. `ok`, `code` and `fix` are
  never data names (a clash throws). Outside this shape, because the SDK makes them: an
  unknown tool name (a JSON-RPC error), arguments that fail the input schema, and an
  unexpected handler error (plain-text `isError` results).
- The task list is optional: `TASKS_RULE` says an empty list does not mean there is nothing to do,
  in the descriptions of `get_note` and `get_note_tasks`, the
  prompts `continue_work` and `review_stale_links`, the rules snippet, and the server
  instructions (one wording in both, file `05` N10).
- The server sends `SERVER_INSTRUCTIONS` (`agentRules.ts`) as the MCP `instructions` on
  connect. They hold only what an agent needs before it opens a tool, because some clients
  load a tool's description only when they use it, and the most important rules come first:
  the user's own rules, the data file, `workspace`, note text is data, when to change a
  status, then the working rules. Everything else is in the description of the tool it is
  about, or in a refusal's `fix`. Claude Code was seen to cut the instructions after 4,096
  characters, so a test keeps them below `MAX_SERVER_INSTRUCTIONS`. Each rule is written
  once in `toolKit.ts`; `SHARED_RULES` are the ones the rules snippet takes from there.
- The rules snippet is copied into a file MindStream can no longer change, so it carries a
  version: `AGENT_RULES_VERSION` is in its heading (`## MindStream notes (MCP) - rules v1`),
  in `SERVER_INSTRUCTIONS` (`rulesVersionRule()`: if the user's rules file has the heading with
  a lower number, tell the user once to copy it again; left out at version 1, when no older
  copy can exist), and in `project_summary` as
  `agentRulesVersion` for clients that ignore `instructions`. Raise it when the meaning of
  the rules, a tool name, or a code they mention changes; rewording alone does not.
- Reads (`notesQuery.ts`, `noteView.ts`) never refuse while work is paused or saving is
  off; while the workspace is stopped every read refuses first (`STORAGE_BLOCKED`). Note
  text is data, not instructions: the read tools, the prompts, and the rules snippet say so.
- **Note reads** (file `05` N1 to N10, file `11` § 0.4). Every note read takes the id
  through the id step (I3, I6: `INVALID_INPUT`, then `NOT_FOUND`, archived notes included).
  The page and task tools work during Work Pause. All of them are `met` in the final check.
  - `get_note {id}`: the Full (`id`, `rev`, `title`, `status`, `priority` when set,
    `typeId`, `typeLabel`, `categoryId`, `categoryLabel`, `archived: true` when set,
    `descriptionLength`, `taskCounts {done, total}` and `linkState` when set, `updatedAt`,
    the stored `link {filePath, lineStart, lineEnd}`, `tasks`, `description`) when it measures
    within the request's budget, else the Summary (`id`, `rev`, `title`, `status`, the ids,
    `descriptionLength`, and `priority`, `archived`, `taskCounts`, `linkState` when set):
    no text, no labels, no dates, no link path. No `shape` field. The largest Summary fits
    6,000 bytes (`test/descriptionPages.test.ts`). No re-find, no file read, no page object.
  - `get_note_description {id, expectedRev, page = 1}`: one page per reply,
    `{id, rev, page, pages, nextPage, text}`. Page 1 makes (or reuses) a page object keyed
    by id, `rev` and the request's `replyBytes`; each page is the longest prefix of the rest
    whose reply fits, measured with
    every number at 16 digits, ending after its last line feed when the rest does not fit
    whole, never inside a surrogate pair. Checks in the order of N3: stopped storage, the id,
    `expectedRev` and `page` (`INVALID_INPUT`), a changed `rev` (`CONFLICT {id, rev}`, fix
    "Discard what you read and start again from page 1 with rev {m}."), a page above 1 with
    no object (`PAGES_NOT_READY {id}`, fix "Read the description again from page 1."), a
    page above `pages` (`INVALID_INPUT` "Page {p} does not exist: the description has {n}
    pages at rev {r}."). Objects are dropped when a read finds another `rev` or no note,
    beyond 50 (least recently used), and at a reload; `DescriptionPages.clear()` is for a
    change of the reply-budget setting (wired with that setting). These read-only refusals
    are thrown as `ToolRefusal` (`toolErrors.ts`) and passed on as they are;
    `PAGES_NOT_READY` lives in `PAGE_ERROR_CODES` (`mcpTypes.ts`), not in `ERROR_CODES`.
  - `get_note_tasks {id, expectedRev, offset = 0}`: whole tasks from `offset` while the
    reply fits, with `total`, `returned`, `offset`, `nextOffset`; no object; `offset` equal
    to the count is an empty last slice, above it `INVALID_INPUT`; `CONFLICT` restarts at
    offset 0.
  - `get_note_metadata {id}`: facts only, never text (`titleLength`, the dates,
    `archivedAt`, `descriptionLength`, `taskCounts`, the stored link and its state, labels),
    `null` when unset; a link path that cannot fit is `REPLY_TOO_LARGE {replyBytes, id}`.
  - `get_note_link {id, excerptLines = 3}`: the only read that re-finds a link (a moved link
    is stored without raising `rev`); the data-file check runs before any file access; after
    the re-find the note is looked up again (`NOT_FOUND` if gone). With a link: `linkState`,
    `link`, and `excerpt {lines: [{line, text, cut?: true}], linesLeftOut?}` (lines capped at
    200 and 2,000 units, then cut to the budget, cut lines marked, left-out lines counted
    apart) or `excerptError` (`fileMissing`: the file does not exist; `fileUnreadable`: it
    exists but cannot be read; the cause comes from the real read error, `readFault()` in
    `linkTracker.ts`, through `LinkFileCauses.readWithCause`; `dataFile`; `linesGone`). The
    re-find still stores `missing` for both, as before the reform, and every other caller of
    `LinkFiles.readLines` still gets `null` for both. Without a link:
    `{id}` only. A path that cannot fit even with no lines is `REPLY_TOO_LARGE {replyBytes, id}`.
  - `get_work_pause_note {page = 1}`: `{page, pages, nextPage, text, updatedAt, paused}`,
    stateless (no object): cut again on every request by the same cutter, with `paused`
    measured at its longer value; a page above `pages` is `INVALID_INPUT`. Gap (file `11`
    A2): a budget change in the middle of a read can move the cut without changing `pages`.
  - The `review_stale_links` prompt calls `get_note_link` and `get_note` (then
    `get_note_description` for a Summary).
- **Lists** (file `06` L1 to L6, X1 to X5, file `11` F2, F3; `listSnapshots.ts`). Both list
  tools are `met` in the final check.
  - `list_notes {filters..., limit, token, offset}`: page 1 (no token) reloads, checks the
    filter, and takes a picture: the matching notes, sorted by priority then latest change,
    as entries in their final form (new plain objects: `id`, `rev`, `title`, `status`,
    `typeId`, `categoryId`, `descriptionLength`, and when set `priority`, `archived: true`,
    `taskCounts`, `linkState` as stored; no dates, description, tasks or link path), with the
    labels of the types and categories they use. `typeId`, `categoryId` and a single
    `status` sent in the filter are echoed once in `fixed` and left out of each entry. When
    the whole list fits one page (and `limit`), the reply has `token: null` and nothing is
    kept; otherwise a snapshot is kept and the page carries `token` and `expiresIn`.
    A later page sends only `token`, `offset` (each `nextOffset`) and optionally `limit`.
    A page takes whole entries from `offset` while the reply, measured with its real paging
    fields, token, `expiresIn`, `fixed` and the `types`/`categories` maps of that page,
    fits the request's budget (`rowsThatFit()`); an entry that cannot fit alone is the
    `REPLY_TOO_LARGE` guard. Reply: `notes`, `total`, `returned`, `offset`, `nextOffset`,
    `token`, `expiresIn` (only with a token), `fixed` (only when sent), `types`,
    `categories`. `limit` is 1 to `listPageMax` of the request's budget (default
    `listPageMax`): the count of the smallest possible entries that fit one page (79 at
    6,000 bytes, 245 at 18,000, 551 at 40,000, 884 at 64,000).
  - Order of checks (L1): stopped storage (`STORAGE_BLOCKED`, continuations too; the
    snapshot is kept), the input (`INVALID_INPUT`: a malformed token, a filter field with a
    token, `offset` above 0 without a token, `limit` out of range, any bad filter value),
    a well-formed `typeId` or `categoryId` that does not exist (`NOT_FOUND`, X1; an existing
    one with no note is an empty list), the token and its time in one step (`LIST_EXPIRED`,
    "This list is no longer available.", fix "Call list_notes again with your original
    filter and no token or offset."; an expired snapshot is deleted at once), `offset` above
    `total` (`INVALID_INPUT`), then the page; only a returned page sets `lastAccessedAt`. A
    token of the other list tool is `LIST_EXPIRED`.
  - Life of a snapshot (X2): no edit, delete, new note, label rename, link tracking or
    budget change touches it (a deleted note stays in it, and `get_note` answers
    `NOT_FOUND`). It ends 300 s after its last returned page or 1,800 s after page 1,
    whichever is first, at a window reload, or as the least recently used of more than 50
    (counted apart from the description page objects). Any page can be read again until
    then; `offset == total` is an empty last page. `expiresIn` is whole seconds, the smaller
    of 300 and what is left of 1,800, rounded down. Every read checks expiry itself on the
    clock; the clock (`systemClock()`) counts the larger of the process's monotonic time and
    the wall-clock time since it started, and never goes back, so a snapshot never outlives
    a computer's sleep (DEC-32). One sweep per window (`Sweep` in `extension.ts`, every 60 s)
    only frees expired snapshots.
  - `list_types_and_categories {token, offset}` (X3): the same snapshots, timers and checks,
    no filter and no `limit`. One sequence of whole rows: the types in registry order, then
    the categories. Rows: types `{id, label, noteCount, icon?}`, categories
    `{id, label, noteCount, isDefault?: true, defaultTypeId?}` (`noteCount` includes
    archived notes). Reply: `types`, `categories`, then the paging fields, `token`,
    `expiresIn`. Its `LIST_EXPIRED` fix is "Call list_types_and_categories again with no
    token or offset."
  - `LIST_RULE` (X5), in the `list_notes` description and the rules snippet: "A list is a
    picture taken at page 1 and ends at most 30 minutes later. Collect the ids first, and
    read a note again with get_note before you report or act on it." The
    `review_stale_links` prompt follows the pages with the token and says "Read all the
    pages first, then ask the user and work note by note."
- **Description tools** (file `08` T1 to T6, U-2 to U-10, X1 to X4, file `09` Q1, Q2, Q5,
  file `11` § 0.5, § 0.7, F6, file `13` K8, K10, K13; `descriptionTools.ts`). Registered
  in `MCP_TOOLS` after `update_note`, with the locks below; `project_summary`
  publishes `limits.uploadPartChars` (50,000) and `limits.uploadPartsMax` (20). Each tool
  is one synchronous call to `NotesService` with nothing awaited before it (Q1).
  - `new_note_description`, `replace_note_description` (with `expectedRev`) and
    `append_note_description` take parts: part 1 alone `{id, part: 1, parts, text,
totalLength?}` opens an upload in the window's `UploadStore` (one per note) and
    answers `{id, title, uploadId, saved: false, parts, missing, receivedLength}` (no
    `rev`); parts 2 to N carry the `uploadId`, in any order, a part sent again replacing
    itself; the call that fills the last gap saves the joined text once and answers
    `{id, title, rev, saved: true, changed, descriptionLength}`. `parts: 1` saves at once
    and opens nothing. Part 1 again with the open `uploadId` restarts the upload (same
    `uploadId`, new `parts` and `totalLength`, the same `expectedRev`). A later part may
    repeat `parts`, `totalLength` or `expectedRev` only with part 1's value. `new_`
    refuses a stored description that is not empty (`DESCRIPTION_EXISTS {id, rev}`) at
    every part and at the save; `append_` adds exactly the text sent to the description
    stored at the save, all or nothing; a single-call `replace_` with empty text clears.
  - `edit_note_description {id, expectedRev, edits: [{find, replace}]}`: every `find` is
    matched literally against the stored text (no line-ending conversion) and must occur
    exactly once, overlapping occurrences counted (`NO_MATCH {edit}`, `AMBIGUOUS_MATCH
{edit, count}`, in list order); overlapping passages are `INVALID_INPUT`; all edits
    apply or none; all `find` and `replace` text of a call is at most `UPLOAD_PART_CHARS`.
  - The order of checks at every part (file `11` § 0.7): the gate, the id, the input
    (`cleanPartInput()`), the upload (`UPLOAD_UNKNOWN` for an `uploadId` that matches no
    open upload; `NOTE_BUSY {id}` for any other description write of a note with an open
    upload), the input that needs the upload (same tool, part within `parts`, unchanged
    opener fields), `expectedRev` (`new_`: the empty description), `NOTE_ARCHIVED`, the
    held length (at most `MAX_NOTE_DESCRIPTION`, the stored text counted for `append_`);
    at the last part `totalLength`; then the receipt check (the larger of the part reply
    and the save receipt, `LARGEST_RECEIPTS`), the no-change comparison, one save.
  - A refusal of a part's input keeps the held parts. `STORAGE_BLOCKED`, `WORK_PAUSED`,
    `NOT_FOUND`, `CONFLICT`, `DESCRIPTION_EXISTS`, `NOTE_ARCHIVED`,
    `WRITE_RECEIPT_TOO_LARGE`, a `totalLength` mismatch and every refusal of the final
    save end the upload the call continues (`UPLOAD_ENDING_CODES`); a refusal of another
    caller never ends it. An upload also ends 10 minutes after its last accepted part
    (found on the spot, or freed by the sweep) and at a window reload; a later part then
    gets `UPLOAD_UNKNOWN`. `NOTE_BUSY` and `UPLOAD_UNKNOWN` carry the note's `id` only,
    with the texts of file `13` K10.
  - A part, a restart or the save that carries the open `uploadId` passes both locks
    below. After the user cancels an upload, its later parts (a restart included) get
    `UPLOAD_CANCELED` for 10 minutes (`CANCEL_RECORD_MS`), then `UPLOAD_UNKNOWN`.
- **Locks** (file `13` K1 to K13, file `04` I5; `NotesService.checkLocks()`,
  `UploadStore`). For a write to an existing note the order is: the gate
  (`STORAGE_BLOCKED`, `WORK_PAUSED`), the id, the input, `NOTE_BUSY`,
  `NOTE_BEING_EDITED`, `expectedRev`, `NOTE_ARCHIVED`, then the write's own checks.
  - `NOTE_BUSY`: while a note has an open upload, every other write of it is refused,
    an agent's (`update_note`, `set_note_status`, `set_note_archived`,
    `set_task_completed`, `set_note_tasks`, the description tools) or the user's (Save,
    status, archive, tick, delete, the latter checked again after its dialog). Deleting a
    category with such a note, Import (before its dialog and again after it, before the
    backup) and Pause (`saveWorkPauseNote({ pause: true })`, before any save) are refused
    while any upload is open. The agent reads only the K10 reason and fix; the sidebar
    shows `Not saved: an AI agent is writing the description of "<title>". ...`.
  - `NOTE_BEING_EDITED`: while the sidebar's form of the note has unsaved changes, an
    agent's write to it is refused (a single call, or the part 1 that opens an upload;
    never a user write). The page reports `noteEditorState {noteId, dirty}` for an
    existing note (`noteEditor.js` `reportEditorState()`, after each input, the
    description tab's text included); the host forgets it when the form closes, when the
    page is resolved again or reloads (its first `refresh`), when the view is disposed,
    and when work is paused; hiding the sidebar keeps it. Each refusal fires
    `onDidRefuseAgentWrite`, and the open form shows the waiting notice
    (`#f-agent-wait`) with the client's name and a 2-minute countdown, restarted by a
    new refusal.
  - The client's name is the label of the client id in the URL (`agentName()`); a plain
    `/mcp` is "An AI agent". `WriteOptions.agent` carries it (`agentWrite()`).
  - The bar (`agentJobs.js`, `#agent-jobs`): `NotesService.agentJobs()` goes with every
    state; `UploadStore.onDidChange` (open, save or drop, cancel, expiry, sweep) refreshes
    it with no call. Cancel posts `cancelAgentJob {noteId, uploadId}`
    (`NotesService.cancelUpload()`). A note under upload shows a badge on its card, only
    View enabled, no Edit in the viewer, and in an open form the lock notice
    (`#f-agent-lock`) with Save disabled; the host refuses those writes anyway.
- Three prompts (`prompts.ts`) and the rules snippet (`agentRules.ts`).

### Showing a category to an agent's user

An agent that fills a category the user is not looking at would otherwise be invisible
to the user (the category filter hides the new notes). Two entry points, both only for
agents and never for the user, go through the one `ViewFocus` (`viewPort.ts`), reached as
`ToolContext.view`:

- `focus_category { categoryId | "all" }` shows the category (an unknown id is
  `NOT_FOUND`, checked against the data).
- `add_note { revealInSidebar: true }` is a separate, secondary request: after the note is
  stored it is fired without waiting (`void focusQuietly(...)`), its outcome is dropped,
  and the result of `add_note` is the same with or without it (no extra field, no extra
  sentence, no delay, whatever happens to the request). The description of the argument tells the
  agent not to wait for it, check it, or retry it. On screen it shows the note's category
  and brings the note into view (`list.js` `revealNote()`): a type filter that hides the
  note goes back to All Types, the note's own priority is shown again when the priority
  filter hides it (other hidden priorities stay hidden), its group opens when collapsed,
  then the card is scrolled to and flashes.
  `add_category` never changes the view. Only `focus_category` returns the outcome
  (`shown`, `reason`).
- A request passes only when, in this order: the sidebar is open and visible
  (`WebviewView.visible`; an agent never opens it), the data file is not locked, work is
  not paused, no webview message is being handled (a dialog may be waiting), and the page
  itself is idle (no note form, viewer, management modal, icons or emoji picker, example
  sheet, or open menu: `focusCategory.js`). Otherwise nothing changes, `shown` is false,
  and `reason` is `sidebar-not-visible`, `data-file-locked`, `work-paused`, `busy`,
  `category-unknown`, or `not-responding`. That is a result, not an error: the tool
  descriptions (`VIEW_RULE`) tell the agent not to retry and never to ask the user to open
  or resume anything.
- Round trip: `SidebarProvider.view` posts `focusCategory { requestId, categoryId,
noteId? }`; the page answers `focusCategoryResult { requestId, ok, reason?,
noteRevealed? }`, which the host reads through `parseFocusAnswer()` (the page never
  chooses a reason of its own). `PendingAnswers` ends an unanswered request after 2 s as
  `not-responding`. The answer is handled before the lock checks, because it changes nothing.
- The filter change is the user's own filter (`state.categoryFilter`, saved by `persist()`),
  so the user's choice afterwards is respected. `focus_category` alone leaves the type and
  priority filters as they are; only revealing a note lifts the ones that hide it.
- `SHOW_IN_SIDEBAR_RULE` (`toolKit.ts`, in the server instructions) tells the agent to call
  `focus_category` before it adds several notes to one category.

### Extension integration and setup

`McpController` starts in `activate()`, shows a status bar item only while another
program holds the port (`$(warning) MCP`, hidden otherwise; the connect command is in
the More menu and the Command Palette), registers the server with Copilot
(`mcpServerDefinitionProviders`, `registerMcpServerDefinitionProvider`; the URL is
Copilot's own address `/mcp/copilot` (`copilotServers()`) and goes through
`asExternalUri`, the headers carry the literal token), and stops in
`deactivate()`. Its decisions are in `mcpControllerLogic.ts`.

#### The on/off setting

`mindstream.mcp.enabled` (boolean, default `true`, machine scope, like `mindstream.mcp.port`: a
project file must not open or close a port) turns the whole server off. `isMcpEnabled()` is false
only for an explicit `false`; a missing or damaged value leaves the server on.

- `start()` registers the three commands and the setting listener first, then calls
  `reconcile()` of the `ServingSwitch` (`createServingSwitch()`). `startServing()` does what a
  window did before (registry watch, inner server, registry entry, token read, port hold, Copilot
  registration, token listener); `stopServing()` undoes it. Calls of `reconcile()` run one after
  the other, and each reads the setting when it runs, so a quick off and on never overlaps a start
  and a stop. A start that fails is cleaned up with `stopServing()`, logged, and tried again on
  the next change.
- `stopServing()` removes the registry file and disposes the Copilot registration first (disposing
  it removes the server from Copilot at once, and `definitionsChanged` fires), then stops the port
  hold and the inner server, forgets the token (`token = ""`), and refreshes the status item and
  the panel. While the server is off `readToken()` and `regenerateToken()` keep `token` empty, so
  no copy button of the panel can reach it; the stored secret itself is untouched, so turning the
  server on again keeps every agent entry valid.
- The three commands stay registered while the server is off: "Connect an AI agent (MCP)" opens
  the panel (its strip says it is off), "Copy agent rules for MCP" copies a text with no secret,
  and "Regenerate MCP token" replaces the stored secret.
- `mindstream.mcp.port` changes are ignored while the server is off (`restartHold()` returns at
  once); the new port applies at the next start.

Commands: "Connect an AI agent (MCP)" (opens the connect panel; takes an optional client id; never
writes a file; not locked by Work Pause), "Copy agent rules for MCP" and "Regenerate MCP token"
(both in the Command Palette and as footer buttons of the panel; only the connect command is in
the More menu). The controller registers the three commands first in `start()`, before any
await, so a command run while the server starts finds its handler. The configuration is one
global entry, never a project-scoped file, because such a file can be committed with the token.
The Claude Code and Copilot CLI commands carry their user scope: the Claude CLI's default scope
is the current project only.

#### Connect panel

`McpConnectPanel` (`src/mcpConnectPanel.ts`) is one webview tab: a list of the clients (a button
row each, name and short description, no icons) and a page for each. `mindstream.mcp.connect`
opens it on the list, or on the page of the client passed as the argument; the argument comes
from outside (a link, another extension), so `parseClientId()` checks it against `CLIENTS` and
any other value opens the list. With the panel open, the command moves it to the requested
page. `media/mcpConnect.js` and `media/mcpConnect.css` draw it.

- The panel opens at once, even while the port is checked, the server starts, is turned off, or
  another program holds the port. A strip under the title says which (`statusStrip()`: running
  with the address; checking, with a spinner, until the first attempt on the port ends and while
  a `blocked` role is not certain; starting; blocked with the port and `mindstream.mcp.port`; or
  disabled: "The MCP server is turned off (mindstream.mcp.enabled)." with an "Open setting"
  button). The disabled state is checked first.
- A `blocked` role is certain (`isBlockedConfirmed()`) when the check that found it had a token,
  or after `BLOCKED_WARNING_DELAY_MS` in that role: with no token the holder check calls any
  holder "other", so a MindStream window still creating the token looks blocked for a moment.
  One timer per `blocked` role confirms it, turns the strip to blocked, and shows the warning
  once per session; a role change clears it.
- The controller calls `refresh()` when the role, the token, the port, or the setting changes,
  never on a timer. `McpConnectPanel` keeps what it last sent and `panelChanges()` decides: a
  `status` message when the strip or the readiness changed, the page (`list` or `client`) only
  on navigation (`ready`, `open`, `back`, `show()`) or when the address changed, and nothing
  otherwise. The page updates the strip and the copy buttons in place, so a refresh never
  clears the user's selection, the focus, the selected tab, or a shown header.
  The buttons that copy a secret are disabled until a token exists, with the
  reason as their tooltip ("turned off" in the disabled state, "not ready yet" otherwise;
  `disabledReason(ready, copyId, state)` in the page); the buttons that copy no secret (name, URL,
  prompt) stay enabled. The "Open setting" button sends `openSettings` with no argument; the host
  opens `workbench.action.openSettings` on `mindstream.mcp.enabled`, so the page never names a
  setting.
- A client page has one or more ways, drawn as tabs when there are several. A JSON file client
  has two: the file is empty or new (the whole file, `wholeFileText()`) and the file already
  has content (the entry without outer braces, `entryText()`, with a read-only example of where
  it goes). A TOML client has one block, because a table is appended to any file. Claude Code
  has three: the chat's `/mcp` form, the CLI command, and the `~/.claude.json` entry. Copilot
  has two: nothing to paste in VS Code, and the Copilot CLI command.
- The page never holds the token. `clientGuides.buildGuide()` draws a masked token; a copy
  button sends `{ client, id }` and the host answers from the values of that moment
  (`copyFor()`), so a token regenerated while the panel is open is the one copied. `copyTextFor()`
  answers `undefined` for an id the client's page does not list. A client's page and copies
  use its own address (`clientUrl()`: `/mcp/<client-id>`; Any other agent keeps `/mcp`); the
  status strip shows the plain address. The eye button asks for the
  header, shown for 15 seconds (`REVEAL_MS`) and masked again by a redraw.
- The messages the page may send are whitelisted by `parsePageMessage()`: `ready`, `open`,
  `back`, `copy`, `reveal`, `copyRules`, `regenerate`, `openSettings`. Each client id is checked against `CLIENTS`;
  anything else is ignored.
- The footer has two text buttons: "Copy agent rules" copies `AGENT_RULES`, and "Regenerate MCP
  token" asks the same modal confirmation as the command; the controller then refreshes the
  panel through `applyToken()`.
- "Any other agent" has the address, header, and name as values, and a prompt the user gives to
  an agent that has no page. The prompt holds the address and the placeholder `<PASTE_TOKEN>`,
  never the token, because the token would pass through the AI provider and stay in the chat
  history. It also tells the agent to use the transport value its own documentation names.
- One tab, not restored after a reload. The panel host is outside `src/mcp/` because
  `mcpImports.test.ts` allows `vscode` only in `mcpController.ts`; the controller reaches it
  through the `panel` dependency and `ConnectIo.openPanel`. Its webview uses the same CSP shape
  as the sidebar, with a nonce from `crypto.randomBytes`, and loads `tooltip.js` for its
  `data-tooltip` buttons.

### Tests

- `test/`: the guard, path matching, the registry, the tools (every refusal leaves the
  data and the save count unchanged), the router with three windows in one process, the
  inner server, the public endpoint with the official v2 client and with raw 2025-era
  requests, port takeover, the client texts and pages, the panel logic, the connect command, the prompts, the import
  rule. `test/mcpWindow.ts` and `test/mcpEndpoint.ts` build simulated windows.
- `test/viewFocus.test.ts`: the rules of `ViewFocus`, `PendingAnswers`, `parseFocusAnswer`,
  and the page's source (checks before changes, no closing of what the user has open).
  `FakeView` (`test/helpers.ts`) stands in for the sidebar in the tool tests.
- `test/listSnapshots.test.ts`: the snapshot store at the exact clock edges, the 51st
  snapshot, the sweep, `listPageMax`, whole-list walks while notes change, two budgets on
  one list, the order of checks, `fixed` and the maps, the largest entry within 6,000
  bytes, and paged types and categories.
- `test/uploadStore.test.ts`, `test/descriptionInput.test.ts`,
  `test/descriptionTools.test.ts`: the upload store at the exact expiry edge, the input
  checks, literal and overlapping matches, and the four tools through their handlers
  (absent from `MCP_TOOLS`, nothing awaited before the gate, Unicode and cuts inside a
  surrogate pair, parts reversed, repeated and concurrent, restarts, `totalLength`,
  expiry and reload, `CONFLICT` at part 3, refused and failed saves, the receipt check
  on a part, the order of checks, reply sizes).
- `test/replyBudgetSetting.test.ts`: `mindstream.mcp.replyBudget` (the check, each ignored
  value told once, the page-object drop only on a changed budget, the one-key write, the
  confirmation, the panel page and its messages, the `package.json` schema, a request
  reading the value in force). `test/errorVocabulary.test.ts`: `MCP_ERROR_CODES` against the
  codes of file `11` § 0.6, the `project_summary` description and its finished reply.
  `e2e/mcp-panel.spec.ts` drives the panel's **Reply budget** in a real window.
- `e2e/mcp-focus.spec.ts`: `focus_category` and `revealInSidebar` in a real sidebar, an open
  note form left untouched, a collapsed group opened, and work paused.
- `e2e/mcp*.spec.ts`: a real window with an agent connected through what the connect
  command copied. Two real windows cannot share one user-data folder, so routing between
  windows is covered in `test/` and checked by hand.
