/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { CLIENTS, ClientId, clientUrl } from "./clientList";
import { ClientGuide, GuideInput, buildGuide, copyTextFor, headerText } from "./clientGuides";
import { PortRole } from "./portHolder";

/**
 * The decisions of the connect panel as pure functions (no `vscode` import), so
 * the message whitelist, the status strip, and the copy rules are unit-tested.
 * The page never holds the token: it asks for a copy by id, and the host
 * answers from the values it reads at that moment.
 */

/** What the host sends to the page. */
export type HostMessage =
  | { type: "list"; clients: { id: ClientId; label: string; description: string }[] }
  | { type: "client"; guide: ClientGuide }
  | { type: "status"; status: StatusStrip; ready: boolean }
  | { type: "copied"; id: string }
  | { type: "revealed"; header: string; ms: number };

/** What the page may send. Anything else is ignored. */
export type PageMessage =
  | { type: "ready" }
  | { type: "open"; client: ClientId }
  | { type: "back" }
  | { type: "copy"; client: ClientId; id: string }
  | { type: "reveal"; client: ClientId }
  | { type: "copyRules" }
  | { type: "regenerate" }
  | { type: "openSettings" };

/** The five states of the strip at the top of the list. */
export type StatusStrip =
  | { state: "running"; message: string }
  | { state: "checking"; message: string }
  | { state: "starting"; message: string }
  | { state: "blocked"; message: string }
  | { state: "disabled"; message: string };

/** How long the shown header stays visible before the page hides it again. */
export const REVEAL_MS = 15_000;

/** The client id of a value that came from outside (a command argument, a page message), or `undefined`. */
export function parseClientId(value: unknown): ClientId | undefined {
  return typeof value === "string" ? CLIENTS.find((c) => c.id === value)?.id : undefined;
}

/** A page message, or `undefined` for anything that is not exactly one the page may send. */
export function parsePageMessage(value: unknown): PageMessage | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const m = value as Record<string, unknown>;
  switch (m.type) {
    case "ready":
    case "back":
    case "copyRules":
    case "regenerate":
    case "openSettings":
      return { type: m.type };
    case "open": {
      const client = parseClientId(m.client);
      return client ? { type: "open", client } : undefined;
    }
    case "reveal": {
      const client = parseClientId(m.client);
      return client ? { type: "reveal", client } : undefined;
    }
    case "copy": {
      const client = parseClientId(m.client);
      return client && typeof m.id === "string" ? { type: "copy", client, id: m.id } : undefined;
    }
    default:
      return undefined;
  }
}

/** The sentence of the strip while `mindstream.mcp.enabled` is off. */
export const DISABLED_STRIP_MESSAGE = "The MCP server is turned off (mindstream.mcp.enabled).";

/**
 * The state of the strip. It only reads the setting, the role, the token, and the
 * port; its sentences have one source here. A server that is turned off has no
 * role and no token, so it is checked first. `blockedConfirmed` is false while a
 * `blocked` role may still be a MindStream window that is creating the token: the
 * strip then says the port is being checked, never that another program holds it.
 */
export function statusStrip(role: PortRole | undefined, token: string, url: string, port: number, enabled = true, blockedConfirmed = true): StatusStrip {
  if (!enabled) {
    return { state: "disabled", message: DISABLED_STRIP_MESSAGE };
  }
  if (role === "blocked" && blockedConfirmed) {
    return { state: "blocked", message: `Port ${port} is used by another program. Set mindstream.mcp.port to a free port.` };
  }
  if (role === undefined || role === "blocked") {
    return { state: "checking", message: `Checking port ${port}...` };
  }
  if (!token) {
    return { state: "starting", message: "Starting... the copy buttons work in a few seconds." };
  }
  return { state: "running", message: `Running on ${url}` };
}

/** What the host gives the panel at a redraw: the values of `Current` and what the strip needs. */
export interface PanelInput extends Current {
  role: PortRole | undefined;
  port: number;
  enabled: boolean;
  blockedConfirmed: boolean;
}

/** What an open panel shows, reduced to what decides a message: the strip, whether copying works, and the address the pages are built with. */
export interface PanelState {
  strip: StatusStrip;
  ready: boolean;
  url: string;
}

export function panelState(input: PanelInput): PanelState {
  return {
    strip: statusStrip(input.role, input.token, input.url, input.port, input.enabled, input.blockedConfirmed),
    ready: input.token !== "",
    url: input.url,
  };
}

/**
 * Which messages a refresh sends, given what the page was last sent. The strip
 * and the copy buttons are updated in place by a `status` message; the page is
 * drawn again only when what it shows changes (the address), because a redraw
 * clears the user's selection and moves the focus. `last` is `undefined` when the
 * page has been sent nothing yet: then both are sent.
 */
export function panelChanges(last: PanelState | undefined, next: PanelState): { status: boolean; content: boolean } {
  if (!last) {
    return { status: true, content: true };
  }
  const status = last.ready !== next.ready || last.strip.state !== next.strip.state || last.strip.message !== next.strip.message;
  return { status, content: last.url !== next.url };
}

/** The list the page draws: the id, the label, and the short description of each client. */
export function listMessage(): HostMessage {
  return { type: "list", clients: CLIENTS.map((c) => ({ id: c.id, label: c.label, description: c.description })) };
}

/** What the host knows at this moment. A copy reads it every time, so a regenerated token is never copied stale. */
export interface Current {
  /** The plain address (`/mcp`); each client's page and copies use its own address (`clientUrl`). */
  url: string;
  token: string;
  serverName: string;
}

/** The values of one client's page and copies: the same, with the client's own address. */
function forClient(client: ClientId, current: Current): Current {
  return { ...current, url: clientUrl(current.url, client) };
}

/** The page of a client for the values now. With no token the page is built with a placeholder, and its copy buttons stay disabled. */
export function clientMessage(client: ClientId, current: Current): HostMessage {
  return { type: "client", guide: buildGuide(client, forDrawing(forClient(client, current))) };
}

/** A token that is never real, so a page built before the token exists still draws a mask. */
const NO_TOKEN_STAND_IN = "no-token-yet";

function forDrawing(current: Current): GuideInput {
  return { url: current.url, token: current.token || NO_TOKEN_STAND_IN, serverName: current.serverName };
}

/** What a copy button puts on the clipboard, or `undefined` when there is no token or the id is not one of the page. */
export function copyFor(client: ClientId, id: unknown, current: Current): string | undefined {
  if (!current.token) {
    return undefined;
  }
  return copyTextFor(client, id, forClient(client, current));
}

/** The header the eye button shows, or `undefined` when there is no token. */
export function revealFor(client: ClientId, current: Current): string | undefined {
  if (!current.token || !CLIENTS.some((c) => c.id === client)) {
    return undefined;
  }
  return headerText(current.token);
}
