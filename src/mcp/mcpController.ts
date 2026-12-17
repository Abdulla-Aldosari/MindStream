/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { IncomingMessage, ServerResponse } from "http";
import { NotesService } from "../notesService";
import { NotesQuery } from "./notesQuery";
import { ViewPort } from "./viewPort";
import { InnerServer } from "./innerServer";
import { McpHttpServer } from "./mcpHttpServer";
import { createDispatcher } from "./mcpRouter";
import { createMindStreamMcpHandler, createNodeMcpHandler } from "./mcpServerCore";
import { PortHold, PortRole, holdFixedPort } from "./portHolder";
import { RouterRegistry, processExists } from "./routerRegistry";
import { CLIENTS, ClientId } from "./clientList";
import { PanelInput } from "./connectPanelLogic";
import { BudgetSetting, PROFILE_REPLY_BYTES, REPLY_BUDGET_SETTING, profileOfClient } from "./replyBudget";
import { runConnect, SERVER_NAME } from "./mcpConnectFlow";
import { AGENT_RULES, AGENT_RULES_COPIED_MESSAGE } from "./agentRules";
import { currentPlatform } from "./workspaceMatch";
import { portForEditor } from "./editorPort";
import {
  BLOCKED_WARNING_DELAY_MS,
  BUDGET_SAVE_BUTTON,
  CONNECT_NOW_BUTTON,
  OLD_TOKEN_MESSAGE,
  REGENERATE_CONFIRMATION,
  REGENERATED_MESSAGE,
  MCP_ENABLED_SETTING,
  PORT_RETRY_MS,
  ServingSwitch,
  TOKEN_SECRET_KEY,
  authHeaders,
  blockedMessage,
  budgetConfirmation,
  budgetValueProblem,
  nextBudgetStep,
  withBudget,
  copilotServers,
  endpointUrl,
  generateToken,
  configuredPortProblem,
  createServingSwitch,
  createShutdown,
  isBlockedConfirmed,
  isMcpEnabled,
  nextToken,
  resolvePort,
  userPortSetting,
  shouldCreateToken,
  statusView,
} from "./mcpControllerLogic";

export interface McpControllerDeps {
  context: vscode.ExtensionContext;
  /** The folder this window serves (the one `resolveWorkspaceFolder` picked). */
  folder: vscode.WorkspaceFolder;
  notes: NotesService;
  query: NotesQuery;
  /** The only way a tool changes what the open sidebar shows. */
  view: ViewPort;
  /** The existing "MindStream" output channel. */
  output: vscode.OutputChannel;
  /** The connect panel: one tab with the list of the clients and a page for each. */
  panel: { show(client: ClientId | undefined): void; refresh(): void };
}

/** The Node handler of the SDK takes structural request types; this adapts it to `http` without a cast. */
function asHttpHandler(handler: ReturnType<typeof createNodeMcpHandler>): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return (req, res) => handler(req, res);
}

/**
 * The only file of `src/mcp/` that imports `vscode`. While `mindstream.mcp.enabled`
 * is not `false` (the default), it starts, in every window with a workspace folder
 * and with no user action: this window's inner server and its registry entry, the
 * attempt to hold the fixed port (the window that holds it is the router), the one
 * token of the user, the status bar item, and the Copilot registration. Turning
 * the setting off stops all of that at once and turning it on starts it again,
 * without reloading the window; the commands stay registered either way. Every
 * decision it makes is a function of `mcpControllerLogic.ts`, tested without VS Code.
 */
export class McpController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  /** What exists only while the server runs: the Copilot registration and the token listener. */
  private servingDisposables: vscode.Disposable[] = [];
  private readonly serving: ServingSwitch;
  private readonly registry: RouterRegistry;
  private readonly inner: InnerServer;
  private readonly server: McpHttpServer;
  private readonly status: vscode.StatusBarItem;
  private readonly definitionsChanged = new vscode.EventEmitter<void>();
  private hold: PortHold | undefined;
  private role: PortRole | undefined;
  private token = "";
  private readonly version: string;
  private blockedShown = false;
  private oldTokenShown = false;
  /** Whether the check that found the `blocked` role had a token, so the role is certain at once. */
  private blockedCheckedWithToken = false;
  /** Whether the role has stayed `blocked` for `BLOCKED_WARNING_DELAY_MS`, so it is certain without a token. */
  private blockedWaitedOut = false;
  /** The one timer of a `blocked` role: it confirms the role once. Nothing in this class polls. */
  private blockedTimer: NodeJS.Timeout | undefined;
  private disposed = false;
  /** `mindstream.mcp.replyBudget` after the check, read on activation and at every change of it; each request reads it once. */
  private budget: BudgetSetting = { overrides: {}, problems: [] };

  constructor(private readonly deps: McpControllerDeps) {
    const { context, folder, notes, query, view } = deps;
    this.registry = new RouterRegistry({
      dir: vscode.Uri.joinPath(context.globalStorageUri, "router").fsPath,
      platform: currentPlatform(),
      isAlive: processExists,
    });
    const tokenOf = () => this.token;
    // The same text is registered (`register` in `startServing`) and added by the router to a write's receipt.
    const ownFolder = folder.uri.fsPath;
    const ctx = { notes, query, view, folder: ownFolder };
    this.inner = new InnerServer({ ctx, token: tokenOf, log: (line) => this.log(line) });
    const dispatch = createDispatcher({
      ownFolder,
      ctx,
      registry: this.registry,
      platform: currentPlatform(),
      token: tokenOf,
      log: (line) => this.log(line),
    });
    const version = String((context.extension.packageJSON as { version?: unknown }).version ?? "0.0.0");
    const handler = createNodeMcpHandler(
      createMindStreamMcpHandler(dispatch, { version, budgets: () => this.budget.overrides }, (err) => this.log(`MCP error: ${err.message}`)),
      (err) => this.log(`MCP error: ${err.message}`)
    );
    this.server = new McpHttpServer({
      handler: asHttpHandler(handler),
      token: tokenOf,
      onWrongToken: () => this.warnOldToken(),
      log: (line) => this.log(line),
    });
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1);
    this.status.command = "mindstream.mcp.connect";
    this.version = version;
    this.disposables.push(this.status, this.definitionsChanged);
    this.serving = createServingSwitch({
      isEnabled: () => this.enabled,
      isClosed: () => this.disposed,
      start: () => this.startServing(),
      stop: () => this.stopServing(),
    });
  }

  /** The user's value of `mindstream.mcp.enabled`: only an explicit `false` turns the server off. */
  get enabled(): boolean {
    return isMcpEnabled(vscode.workspace.getConfiguration("mindstream").get<unknown>("mcp.enabled"));
  }

  private log(line: string): void {
    this.deps.output.appendLine(`[mcp] ${line}`);
  }

  /** The fixed port: the setting's value, the same in every window; the default when it is not a valid port. */
  get port(): number {
    return resolvePort(this.configuredPort(), portForEditor(vscode.env.uriScheme));
  }

  /** The user's value of `mindstream.mcp.port`, or `undefined` when no scope sets it (the host reports `0` for an unset integer). */
  private configuredPort(): unknown {
    const configuration = vscode.workspace.getConfiguration("mindstream");
    return userPortSetting(configuration.inspect<unknown>("mcp.port"), configuration.get<unknown>("mcp.port"));
  }

  /** The token, or an empty text until the window that holds the port has created it. */
  get currentToken(): string {
    return this.token;
  }

  /** The URL of every client's entry. */
  get url(): string {
    return endpointUrl(this.port);
  }

  /** The authorization header of the current token, for the connection setup. */
  get headers(): Record<string, string> {
    return authHeaders(this.token);
  }

  /** Shows the status bar item while another program holds the port, and hides it otherwise. */
  private refreshStatus(): void {
    const view = statusView(this.role, this.port);
    if (!view) {
      this.status.hide();
      return;
    }
    this.status.text = view.text;
    this.status.tooltip = view.tooltip;
    this.status.show();
  }

  /**
   * Registers the commands and the setting listener, then starts everything unless
   * the setting is off: the inner server, the registry entry, the token, the port,
   * and the Copilot registration.
   */
  async start(): Promise<void> {
    // The commands are registered first, before any await: a command run while the server is still starting must find a handler. The panel opens at once and its strip says "checking", "starting", or "turned off".
    this.disposables.push(
      vscode.commands.registerCommand("mindstream.mcp.regenerateToken", () => this.regenerateToken()),
      vscode.commands.registerCommand("mindstream.mcp.connect", (client?: unknown) => this.connect(client)),
      vscode.commands.registerCommand("mindstream.mcp.copyRules", () => this.copyAgentRules()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(MCP_ENABLED_SETTING)) {
          this.applySetting();
        } else if (event.affectsConfiguration("mindstream.mcp.port")) {
          void this.restartHold();
        }
        if (event.affectsConfiguration(REPLY_BUDGET_SETTING)) {
          this.readBudget(false);
        }
      })
    );
    this.readBudget(true);
    await this.serving.reconcile();
  }

  /**
   * Reads and checks `mindstream.mcp.replyBudget` (file `02` B5): each ignored value
   * that is new or changed gets one Output line, and the panel shows every ignored
   * one. When a client's budget changed, every page object is dropped (file `05`
   * N8); list snapshots stay.
   */
  private readBudget(activation: boolean): void {
    const step = nextBudgetStep(activation ? undefined : this.budget, vscode.workspace.getConfiguration("mindstream").get<unknown>("mcp.replyBudget"));
    this.budget = step.setting;
    for (const notice of step.notices) {
      this.log(notice);
    }
    if (step.dropPages) {
      this.deps.query.budgetChanged();
    }
    this.deps.panel.refresh();
  }

  /** The keys of `mindstream.mcp.replyBudget` at the scope the panel edits (the user's settings: the setting is `machine`). */
  private budgetUserValue(): unknown {
    return vscode.workspace.getConfiguration("mindstream").inspect<unknown>("mcp.replyBudget")?.globalValue;
  }

  /** Saves one client's budget from the panel; a value above the client's own is saved only after a confirmation. */
  async setBudget(client: ClientId, value: number): Promise<void> {
    if (budgetValueProblem(value) !== undefined) {
      return;
    }
    const own = PROFILE_REPLY_BYTES[profileOfClient(client)];
    if (value > own) {
      const label = CLIENTS.find((c) => c.id === client)?.label ?? client;
      const choice = await vscode.window.showWarningMessage(budgetConfirmation(label, value, own), { modal: true }, BUDGET_SAVE_BUTTON);
      if (choice !== BUDGET_SAVE_BUTTON) {
        return;
      }
    }
    await this.writeBudget(client, value);
  }

  /** Removes one client's budget from the panel's scope, leaving every other key. */
  async resetBudget(client: ClientId): Promise<void> {
    await this.writeBudget(client, undefined);
  }

  private async writeBudget(client: ClientId, value: number | undefined): Promise<void> {
    const next = withBudget(this.budgetUserValue(), client, value);
    await vscode.workspace.getConfiguration("mindstream").update("mcp.replyBudget", next, vscode.ConfigurationTarget.Global);
  }

  /** Makes the window serve as the setting says now; a failure is logged and the next change tries again. */
  private applySetting(): void {
    this.serving.reconcile().catch((err: unknown) => this.log(`could not apply ${MCP_ENABLED_SETTING}: ${err instanceof Error ? err.message : String(err)}`));
  }

  private async startServing(): Promise<void> {
    const { context, folder } = this.deps;
    this.registry.watch();
    const innerPort = await this.inner.start();
    this.registry.register(folder.uri.fsPath, innerPort);
    this.log(`serving ${folder.uri.fsPath} (inner port ${innerPort})`);
    this.token = (await context.secrets.get(TOKEN_SECRET_KEY)) ?? "";
    this.beginHold();
    this.servingDisposables.push(
      vscode.lm.registerMcpServerDefinitionProvider("mindstream.mcp", {
        onDidChangeMcpServerDefinitions: this.definitionsChanged.event,
        provideMcpServerDefinitions: () => this.copilotDefinitions(),
      }),
      context.secrets.onDidChange((event) => {
        if (event.key === TOKEN_SECRET_KEY) {
          void this.readToken();
        }
      })
    );
    this.refreshStatus();
    this.deps.panel.refresh();
  }

  /**
   * Undoes `startServing()` and leaves the window ready to start again: the
   * registry entry and the Copilot registration go first (so nothing new reaches
   * this window), then the port and the inner server close, and the token is
   * forgotten, so the panel can no longer copy it. Safe after a start that failed half way.
   */
  private async stopServing(): Promise<void> {
    this.resetBlocked();
    this.registry.unregister();
    for (const disposable of this.servingDisposables.splice(0)) {
      disposable.dispose();
    }
    this.log("stopping the MCP server");
    try {
      await this.hold?.stop();
    } finally {
      await this.inner.stop();
    }
    this.hold = undefined;
    this.role = undefined;
    this.token = "";
    this.blockedShown = false;
    this.definitionsChanged.fire();
    this.refreshStatus();
    this.deps.panel.refresh();
  }

  private beginHold(): void {
    const problem = configuredPortProblem(this.configuredPort());
    if (problem) {
      this.log(`${problem}; using ${this.port}`);
    }
    this.hold = holdFixedPort(this.server, this.port, {
      retryMs: PORT_RETRY_MS,
      token: () => this.token,
      onRoleChange: (role, port) => this.onRole(role, port),
      log: (line) => this.log(line),
    });
  }

  private async restartHold(): Promise<void> {
    if (!this.serving.serving) {
      return;
    }
    await this.hold?.stop();
    this.role = undefined;
    this.blockedShown = false;
    this.resetBlocked();
    this.beginHold();
    this.refreshStatus();
    this.definitionsChanged.fire();
    this.deps.panel.refresh();
  }

  /**
   * Called only when the role changes (`holdFixedPort` reports changes, not
   * attempts). A window that is not the router reads the token once here, in case
   * `secrets.onDidChange` did not reach it; after that it waits for that event.
   */
  private onRole(role: PortRole, port: number): void {
    this.role = role;
    if (role === "blocked") {
      this.blockedCheckedWithToken = this.token !== "";
      this.confirmBlockedLater(port);
    } else {
      this.resetBlocked();
    }
    if (role === "router") {
      void this.ensureToken();
    } else if (!this.token) {
      void this.readToken();
    }
    this.refreshStatus();
    this.deps.panel.refresh();
  }

  /** Forgets that the port was found blocked: the role changed, the port changed, or the server stopped. */
  private resetBlocked(): void {
    if (this.blockedTimer) {
      clearTimeout(this.blockedTimer);
      this.blockedTimer = undefined;
    }
    this.blockedCheckedWithToken = false;
    this.blockedWaitedOut = false;
  }

  /** Keeps the token read from the secret; tells Copilot and the panel only when it is a different one. */
  private applyToken(stored: string | undefined): void {
    const next = nextToken(this.token, stored, this.serving.serving);
    if (next === undefined) {
      return;
    }
    this.token = next;
    this.definitionsChanged.fire();
    this.deps.panel.refresh();
  }

  /** Creates the token when this is the router window and none exists; otherwise reads the stored one. */
  private async ensureToken(): Promise<void> {
    const stored = await this.deps.context.secrets.get(TOKEN_SECRET_KEY);
    if (shouldCreateToken(this.role, stored)) {
      const created = generateToken();
      await this.deps.context.secrets.store(TOKEN_SECRET_KEY, created);
      this.log("created the MCP token");
      this.applyToken(created);
    } else {
      this.applyToken(stored);
    }
  }

  private async readToken(): Promise<void> {
    this.applyToken(await this.deps.context.secrets.get(TOKEN_SECRET_KEY));
  }

  /** What the connect panel reads at every copy and every redraw: the values now, never a snapshot. */
  currentValues(): PanelInput {
    const user = this.budgetUserValue();
    return {
      budget: { setting: this.budget, userKeys: typeof user === "object" && user !== null && !Array.isArray(user) ? Object.keys(user) : [] },
      url: this.url,
      token: this.token,
      serverName: SERVER_NAME,
      role: this.role,
      port: this.port,
      enabled: this.enabled,
      blockedConfirmed: isBlockedConfirmed(this.role, this.blockedCheckedWithToken, this.blockedWaitedOut),
    };
  }

  /**
   * "Connect an AI agent (MCP)": opens the panel at once, on the list or on the page
   * of a client; its strip follows the server as it gets ready. It never writes a
   * file, and a read does not need work to be running.
   */
  private connect(client?: unknown): void {
    if (this.serving.serving && !this.token) {
      // One read, in case the token was created in another window and its change event was missed. The panel opens without waiting for it.
      void this.readToken();
    }
    runConnect({ openPanel: (id) => this.deps.panel.show(id) }, client);
  }

  /** Copies the rules snippet for the agent's rules file. It carries no token and no address, so it is the same for every project. */
  async copyAgentRules(): Promise<void> {
    await vscode.env.clipboard.writeText(AGENT_RULES);
    void vscode.window.showInformationMessage(AGENT_RULES_COPIED_MESSAGE);
  }

  /** Replaces the token; every configured client then gets 401 until its entry is updated. */
  async regenerateToken(): Promise<void> {
    const choice = await vscode.window.showWarningMessage(REGENERATE_CONFIRMATION, { modal: true }, "Regenerate");
    if (choice !== "Regenerate") {
      return;
    }
    const created = generateToken();
    await this.deps.context.secrets.store(TOKEN_SECRET_KEY, created);
    this.log("regenerated the MCP token");
    this.applyToken(created);
    // The agents still sending the old token are expected now: no extra warning for them.
    this.oldTokenShown = true;
    void vscode.window.showInformationMessage(REGENERATED_MESSAGE, CONNECT_NOW_BUTTON).then((choice) => {
      if (choice === CONNECT_NOW_BUTTON) {
        void this.connect();
      }
    });
  }

  /** Once per session: an agent sends a token that is not the current one, so it is refused until its entry is copied again. */
  private warnOldToken(): void {
    if (this.oldTokenShown || this.disposed) {
      return;
    }
    this.oldTokenShown = true;
    void vscode.window.showWarningMessage(OLD_TOKEN_MESSAGE, CONNECT_NOW_BUTTON).then((choice) => {
      if (choice === CONNECT_NOW_BUTTON) {
        void this.connect();
      }
    });
  }

  /**
   * One timer per `blocked` role, cleared when the role changes. It waits a few
   * seconds first: while the router window is still creating the token, a probe
   * can be refused for a moment, which is not another program holding the port.
   * When it fires, the panel's strip turns from "checking" to "blocked", and the
   * warning is shown once per session.
   */
  private confirmBlockedLater(port: number): void {
    if (this.blockedTimer) {
      clearTimeout(this.blockedTimer);
    }
    this.blockedTimer = setTimeout(() => {
      this.blockedTimer = undefined;
      if (this.role !== "blocked" || this.disposed) {
        return;
      }
      this.blockedWaitedOut = true;
      this.deps.panel.refresh();
      if (this.blockedShown) {
        return;
      }
      this.blockedShown = true;
      void vscode.window.showWarningMessage(blockedMessage(port), "Open Settings", "Show Output").then((choice) => {
        if (choice === "Open Settings") {
          void vscode.commands.executeCommand("workbench.action.openSettings", "mindstream.mcp.port");
        } else if (choice === "Show Output") {
          this.deps.output.show();
        }
      });
    }, BLOCKED_WARNING_DELAY_MS);
  }

  /** Copilot sees the server through the registration API; the headers carry the literal token (a `${input:}` one is not forwarded to Copilot). */
  private async copilotDefinitions(): Promise<vscode.McpHttpServerDefinition[]> {
    const servers = copilotServers(this.token || undefined, this.port);
    return Promise.all(servers.map(async (s) => new vscode.McpHttpServerDefinition(s.label, await vscode.env.asExternalUri(vscode.Uri.parse(s.url)), s.headers, this.version)));
  }

  /** Removes this window's registry entry, then stops both servers. Safe to call twice: every caller waits for the same work. */
  shutdown(): Promise<void> {
    return this.runShutdown();
  }

  private readonly runShutdown = createShutdown({
    markStopped: () => {
      this.disposed = true;
      this.resetBlocked();
    },
    unregister: () => this.registry.unregister(),
    stopHold: async () => {
      await this.hold?.stop();
    },
    stopInner: () => this.inner.stop(),
    log: (line) => this.log(line),
  });

  dispose(): void {
    void this.shutdown();
    for (const disposable of [...this.servingDisposables.splice(0), ...this.disposables.splice(0)]) {
      disposable.dispose();
    }
  }
}
