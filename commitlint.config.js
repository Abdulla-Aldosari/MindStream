// @ts-check
"use strict";

// 1. Defining the Project's Core Scopes
// Each entry is a triple: [name, description, files].
// [description, files] (Used by AI tools to determine the correct scope).
// - name:        the exact scope string allowed in commit headers.
// - description: what the scope covers.
// - files:       repo-relative file paths or directory prefixes (trailing "/", means all the files in this directory)
//                that deterministically map a changed file to this scope.
//                An empty array means the scope has no single home file.
const baseScopes = [
  // Extension runtime
  [
    "extension",
    "activate()/deactivate(), command registration, wiring all services together, the one function that picks the workspace folder",
    ["src/extension.ts", "src/workspaceFolder.ts"],
  ],
  [
    "commands",
    "the command handlers and their dialog flow: the steps of Export Markdown and Export JSON, the Import JSON dialog, the weekly report command, and the open-a-folder prompt",
    ["src/commands.ts"],
  ],
  [
    "sidebar",
    "sidebar webview host: message handling, data mutations, confirm dialogs, view provider rendering, state posting, activity-bar badge, and the close-with-changes settings of the note form and the description tab",
    ["src/sidebarController.ts", "src/sidebarProvider.ts", "src/noteFormSettings.ts"],
  ],
  [
    "description-tab",
    "editing a note's description in a VS Code editor tab: the draft rules and the virtual mindstream-desc file that only feeds the note form",
    ["src/descriptionDraft.ts", "src/descriptionEditor.ts"],
  ],
  [
    "preview",
    "a note in the Markdown preview: the read-only virtual mindstream-preview files, opening and reusing the tab, reloading it when the note changes, and the markdown-it plugin that shows every line break of a note (the markdownPreview.lineBreaks setting)",
    ["src/notePreview.ts", "src/notePreviewEditor.ts", "src/previewLineBreaks.ts"],
  ],
  [
    "webview",
    "sidebar webview UI scripts and styles: note cards, modals, custom dropdowns, tooltips, emoji picker, view options, icon classes (the MCP connect page under media/mcpConnect.* belongs to mcp)",
    ["media/"],
  ],

  // Data and domain logic
  [
    "storage",
    "safe JSON read/write, default data creation, normalization, the storage gate that refuses stored data over a limit or in the wrong form (load, import, every save), workspace file binding, coalesced delayed saves, the lock rules for a data file that is newer or not valid",
    ["src/storage.ts", "src/dataValidator.ts", "src/workspaceStorage.ts", "src/saveScheduler.ts", "src/dataFileLock.ts"],
  ],
  [
    "notes",
    "note CRUD, statuses, archiving, deletion, the user-defined note types and categories registries, and NotesService: the single write entry point with input checks, refusal codes, and conflict rules, and the open multi-part description uploads with their input checks",
    [
      "src/itemsStore.ts",
      "src/typesRegistry.ts",
      "src/categoriesRegistry.ts",
      "src/tasks.ts",
      "src/notesService.ts",
      "src/noteInput.ts",
      "src/domainError.ts",
      "src/uploadStore.ts",
      "src/descriptionInput.ts",
    ],
  ],
  [
    "links",
    "note-to-code links: building, re-finding, shifting, renaming, validating, tracking edits, and the vscode listeners wiring",
    ["src/linkResolver.ts", "src/linkTracker.ts", "src/linkIntegration.ts"],
  ],
  [
    "models",
    "core data types, status enum, shared constants, id/timestamp helpers, the shared expiry clock, and the note revision token (rev) rules",
    ["src/models.ts", "src/util.ts", "src/ids.ts", "src/revision.ts", "src/clock.ts"],
  ],
  [
    "export",
    "what the exported files contain: the Markdown notes file and its spacing, the choice of which notes to export, the weekly report text, and the check that a file to import is MindStream data",
    ["src/export.ts", "src/exportSelection.ts"],
  ],
  [
    "import",
    "Import JSON data rules: the merge plan (matching types and categories by name, keeping the newer note) and the backup written before an import",
    ["src/importMerge.ts", "src/importBackup.ts"],
  ],
  ["report", "the weekly report numbers: notes created, completed, in progress, and archived this week", ["src/report.ts"]],
  [
    "markdown-check",
    "the read-only check of text a Markdown preview hides or changes, and its warnings when a preview opens and before Export Markdown (the markdownCheck.warn setting)",
    ["src/markdownCheck.ts", "src/markdownWarning.ts"],
  ],
  ["priority", "note priority levels and the priority.style setting", ["src/priority.ts"]],
  ["emoji", "global emoji palette and recent-emoji tracking", ["src/emojiRegistry.ts"]],
  ["uiPrefs", "global per-user UI preferences such as note-editor description height", ["src/uiPrefs.ts"]],
  [
    "workPause",
    "Work Pause note: the single hand-off note stored in the data file, its lock rules, the lock guard, its store, and its read-only editor tab (the webview parts live under media/)",
    ["src/workPause.ts", "src/workPauseStore.ts", "src/workPauseDocument.ts"],
  ],

  [
    "mcp",
    "MCP server for AI agents: read layer, tools, prompts, workspace router, HTTP transport and its security checks, client configuration, the extension controller, and the connect panel (its host class and its page under media/mcpConnect.*)",
    ["src/mcp/", "src/mcpConnectPanel.ts", "media/mcpConnect.js", "media/mcpConnect.css"],
  ],

  // Tests, docs, and assets
  ["tests", "unit tests, shared test fakes, and the Playwright end-to-end tests that drive a real VS Code window", ["test/", "e2e/"]],
  ["docs", "architecture and user documentation (settings reference, FAQ), the contributing guide, screenshots, GIFs, and extension icons", ["docs/", "icons/", "CONTRIBUTING.md"]],
  ["readme", "text and content of README.md", ["README.md"]],
  ["license", "the LICENSE file", ["LICENSE"]],

  // Tooling and infrastructure
  [
    "tooling",
    "build, lint, format, TypeScript, test-runner, packaging-ignore, and editor/debugger configuration, and the maintenance scripts under scripts/ (for example the generator of the agent rules file)",
    [
      "esbuild.js",
      "scripts/",
      "eslint.config.js",
      "tsconfig.json",
      "playwright.config.ts",
      "playwright.min.config.ts",
      ".mocharc.json",
      ".prettierrc",
      ".prettierignore",
      ".gitignore",
      ".vscodeignore",
      ".vscode/",
    ],
  ],
  ["ci", "GitHub Actions pipelines for lint, test, audit, and CodeQL, and the Dependabot update schedule", [".github/workflows/", ".github/dependabot.yml"]],
  ["husky", "git hook scripts that run on commit and push", [".husky/"]],
  ["commitlint", "commit type and scope rules for this project", ["commitlint.config.js"]],
  ["config", "adding, removing, or bumping dependencies and package metadata or scripts", ["package.json", "package-lock.json"]],
  ["changelog", "CHANGELOG.md content and git-cliff changelog-generation configuration", ["CHANGELOG.md", "cliff.toml"]],
  ["release", "release commits: initial releases and version bumps", []],
];

// 2. Append a negative variant of every base scope prefixed with "-" (e.g. "-sidebar").
// Negative scopes are reserved for small internal feat/fix/perf commits that must be
// excluded from the auto-generated CHANGELOG by git-cliff. The skip rule that performs
// the exclusion lives in "cliff.toml" -> commit_parsers, in the project root.
const allowedScopes = [...baseScopes.map(([name]) => name), ...baseScopes.map(([name]) => `-${name}`)];

// 3. Custom rule: a negative scope (e.g. "-sidebar") is reserved for small
// internal commits and may only be used with feat, fix, or perf.
/** @type {import('@commitlint/types').Plugin} */
const negativeScopeTypesPlugin = {
  rules: {
    "negative-scope-types": (parsed) => {
      const type = parsed && parsed.type ? parsed.type : "";
      const scope = parsed && parsed.scope ? parsed.scope : "";

      if (scope.startsWith("-") && !["feat", "fix", "perf"].includes(type)) {
        return [false, `negative scope "${scope}" is only allowed with types feat, fix, or perf`];
      }

      return [true];
    },
  },
};

/** @type {import('@commitlint/types').UserConfig} */
module.exports = {
  baseScopes,
  extends: ["@commitlint/config-conventional"],
  plugins: [negativeScopeTypesPlugin],
  rules: {
    // `2` means "error" (refuse to commit).
    // `never` means the scope is never allowed to be empty (required).
    "scope-empty": [2, "never"],

    // Header (type + scope + subject) must not exceed 72 characters.
    "header-max-length": [2, "always", 72],

    // Each line in the commit body must not exceed 72 characters.
    "body-max-line-length": [2, "always", 72],

    // Allowed commit types (fixed, do not change).
    "type-enum": [2, "always", ["feat", "fix", "perf", "style", "refactor", "docs", "test", "chore", "build", "ci", "revert"]],

    // MindStream project scopes using the dynamically generated list.
    "scope-enum": [2, "always", allowedScopes],

    // Negative scopes are reserved for small internal feat/fix/perf commits.
    "negative-scope-types": [2, "always"],
  },
};
