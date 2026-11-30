/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { ClientId } from "./clientList";
import { parseClientId } from "./connectPanelLogic";

/**
 * The connection command as a flow over a small interface (no `vscode` import),
 * so it is unit-tested with fakes. It opens the connect panel, and never writes
 * any file. The panel opens even while the server is starting or another
 * program holds the port: its status strip says so, and only the copy buttons
 * need a token.
 */

/** The server name of every client's entry. */
export const SERVER_NAME = "mindstream";

export interface ConnectIo {
  /** The token of this window, read now. */
  token(): string;
  /** Waits briefly and re-reads: the router window may not have created the token yet. */
  waitForToken(): Promise<string>;
  /** Opens the panel (or moves the open one) on the list, or on the page of this client. */
  openPanel(client: ClientId | undefined): void;
}

/**
 * Runs the command. `client` is the optional argument of `executeCommand`: it
 * can come from a link or another extension, so it is checked against the list
 * and anything else opens the list.
 */
export async function runConnect(io: ConnectIo, client?: unknown): Promise<void> {
  if (!io.token()) {
    // Waits briefly so the strip does not flash "starting" when the token appears a moment later.
    await io.waitForToken();
  }
  io.openPanel(parseClientId(client));
}
