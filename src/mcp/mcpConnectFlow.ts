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
 * so it is unit-tested with fakes. It opens the connect panel at once, and never
 * writes any file. It never waits: while the port is being checked, the server
 * is starting, or another program holds the port, the panel's status strip says
 * so and follows the server; only the copy buttons need a token.
 */

/** The server name of every client's entry. */
export const SERVER_NAME = "mindstream";

export interface ConnectIo {
  /** Opens the panel (or moves the open one) on the list, or on the page of this client. */
  openPanel(client: ClientId | undefined): void;
}

/**
 * Runs the command. `client` is the optional argument of `executeCommand`: it
 * can come from a link or another extension, so it is checked against the list
 * and anything else opens the list.
 */
export function runConnect(io: ConnectIo, client?: unknown): void {
  io.openPanel(parseClientId(client));
}
