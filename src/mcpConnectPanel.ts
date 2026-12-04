/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { ClientId } from "./mcp/clientList";
import { Current, REVEAL_MS, clientMessage, copyFor, listMessage, parsePageMessage, revealFor, statusStrip } from "./mcp/connectPanelLogic";
import { MCP_ENABLED_SETTING } from "./mcp/mcpControllerLogic";
import { PortRole } from "./mcp/portHolder";

/**
 * The connect panel, in an editor tab of its own: one tab, a list of the
 * clients and a page for each. The page never holds the token. A copy button
 * sends the id of a value, and this class puts the value on the clipboard,
 * reading the token at that moment (so a regenerated token is never copied
 * stale). The eye button is answered for 15 seconds only. Nothing is written to
 * any file, and the tab is not restored after a reload.
 */

/** What the controller gives the panel: the values now, and the two actions of the footer. */
export interface ConnectPanelHost {
  current(): Current & { role: PortRole | undefined; port: number; enabled: boolean };
  copyRules(): Promise<void>;
  regenerateToken(): Promise<void>;
}

/** What the page shows now: the list, or the page of a client. */
type View = { kind: "list" } | { kind: "client"; client: ClientId };

export class McpConnectPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private view: View = { kind: "list" };

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly host: ConnectPanelHost
  ) {}

  /** Opens the panel, or moves the open one, to the list or to the page of a client. */
  show(client: ClientId | undefined): void {
    this.view = client ? { kind: "client", client } : { kind: "list" };
    if (this.panel) {
      this.panel.reveal(undefined, false);
      this.sendView();
      return;
    }
    const panel = vscode.window.createWebviewPanel("mindstream.mcpConnect", "Connect an AI agent", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "media")],
      retainContextWhenHidden: false,
    });
    this.panel = panel;
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((message: unknown) => void this.onMessage(message));
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.view = { kind: "list" };
    });
  }

  /** Tells an open panel that the role or the token changed, so the strip and the pages follow. */
  refresh(): void {
    if (this.panel) {
      this.sendStatus();
      this.sendView();
    }
  }

  private post(message: unknown): void {
    void this.panel?.webview.postMessage(message);
  }

  private sendStatus(): void {
    const now = this.host.current();
    this.post({ type: "status", status: statusStrip(now.role, now.token, now.url, now.port, now.enabled), ready: now.token !== "" });
  }

  private sendView(): void {
    const now = this.host.current();
    this.post(this.view.kind === "client" ? clientMessage(this.view.client, now) : listMessage());
  }

  private async onMessage(message: unknown): Promise<void> {
    const parsed = parsePageMessage(message);
    if (!this.panel || !parsed) {
      return;
    }
    switch (parsed.type) {
      case "ready":
        this.sendStatus();
        this.sendView();
        return;
      case "open":
        this.view = { kind: "client", client: parsed.client };
        this.sendView();
        return;
      case "back":
        this.view = { kind: "list" };
        this.sendView();
        return;
      case "copy": {
        const text = copyFor(parsed.client, parsed.id, this.host.current());
        if (text === undefined) {
          return;
        }
        await vscode.env.clipboard.writeText(text);
        this.post({ type: "copied", id: parsed.id });
        return;
      }
      case "reveal": {
        const header = revealFor(parsed.client, this.host.current());
        if (header !== undefined) {
          this.post({ type: "revealed", header, ms: REVEAL_MS });
        }
        return;
      }
      case "copyRules":
        await this.host.copyRules();
        this.post({ type: "copied", id: "rules" });
        return;
      case "regenerate":
        await this.host.regenerateToken();
        this.refresh();
        return;
      case "openSettings":
        await vscode.commands.executeCommand("workbench.action.openSettings", MCP_ENABLED_SETTING);
        return;
    }
  }

  private html(webview: vscode.Webview): string {
    const media = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", file));
    const nonce = randomBytes(16).toString("hex");
    return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${media("codicon.css")}" rel="stylesheet">
  <link href="${media("mcpConnect.css")}" rel="stylesheet">
  <title>Connect an AI agent</title>
</head>
<body>
  <main id="guide" class="guide" aria-live="polite"></main>
  <script nonce="${nonce}" src="${media("tooltip.js")}"></script>
  <script nonce="${nonce}" src="${media("mcpConnect.js")}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
  }
}
