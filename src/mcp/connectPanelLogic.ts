/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { CLIENTS, ClientId, clientUrl } from "./clientList";
import { ClientGuide, GuideInput, buildGuide, copyTextFor, headerText } from "./clientGuides";
import { budgetValueProblem } from "./mcpControllerLogic";
import { PortRole } from "./portHolder";
import { BudgetSetting, MAX_REPLY_BYTES, MIN_REPLY_BYTES, PROFILE_REPLY_BYTES, REPLY_BUDGET_SETTING, profileOfClient } from "./replyBudget";

/**
 * The decisions of the connect panel as pure functions (no `vscode` import), so
 * the message whitelist, the status strip, and the copy rules are unit-tested.
 * The page never holds the token: it asks for a copy by id, and the host
 * answers from the values it reads at that moment.
 */

/** What the host sends to the page. `notices` are the values of `mindstream.mcp.replyBudget` that are ignored, one line each. */
export type HostMessage =
  | { type: "list"; clients: { id: ClientId; label: string; description: string }[]; notices: string[] }
  | { type: "client"; guide: ClientGuide; budget: BudgetView; notices: string[] }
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
  | { type: "openSettings" }
  | { type: "setBudget"; client: ClientId; value: number }
  | { type: "resetBudget"; client: ClientId };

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
    case "setBudget": {
      const client = parseClientId(m.client);
      return client && budgetValueProblem(m.value) === undefined ? { type: "setBudget", client, value: m.value as number } : undefined;
    }
    case "resetBudget": {
      const client = parseClientId(m.client);
      return client ? { type: "resetBudget", client } : undefined;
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

/** What the panel knows of `mindstream.mcp.replyBudget`: the checked setting, and the keys the panel's scope holds (what a reset can remove). */
export interface PanelBudget {
  setting: BudgetSetting;
  userKeys: string[];
}

/** No user value: every client on its own budget. */
export const NO_PANEL_BUDGET: PanelBudget = { setting: { overrides: {}, problems: [] }, userKeys: [] };

/** What the host gives the panel at a redraw: the values of `Current` and what the strip needs. */
export interface PanelInput extends Current {
  role: PortRole | undefined;
  port: number;
  enabled: boolean;
  blockedConfirmed: boolean;
  budget: PanelBudget;
}

/** What an open panel shows, reduced to what decides a message: the strip, whether copying works, the address the pages are built with, and the budgets. */
export interface PanelState {
  strip: StatusStrip;
  ready: boolean;
  url: string;
  /** The budgets as drawn, in one comparable text. */
  budget: string;
}

export function panelState(input: PanelInput): PanelState {
  const { setting, userKeys } = input.budget;
  return {
    strip: statusStrip(input.role, input.token, input.url, input.port, input.enabled, input.blockedConfirmed),
    ready: input.token !== "",
    url: input.url,
    budget: JSON.stringify([setting.overrides, setting.problems.map((p) => p.message), userKeys]),
  };
}

/** The reply-budget part of a client's page. */
export interface BudgetView {
  /** The budget in force for the client. */
  bytes: number;
  /** The client's own budget, measured. */
  own: number;
  min: number;
  max: number;
  /** True when the panel's scope holds a value for this client, so Reset has something to remove. */
  set: boolean;
  text: string;
}

/** The reply-budget part of a client's page, from the checked setting. */
export function budgetView(client: ClientId, budget: PanelBudget): BudgetView {
  const profile = profileOfClient(client);
  const own = PROFILE_REPLY_BYTES[profile];
  const user = budget.setting.overrides[profile];
  const bytes = user ?? own;
  let text = `One reply of a MindStream tool may take up to ${bytes} bytes for this client`;
  if (user === undefined) {
    text = `${text}: its own budget.`;
  } else {
    text = `${text}: your value in ${REPLY_BUDGET_SETTING} (its own budget is ${own}).`;
    if (user > own) {
      text = `${text} This is above what the client was measured to take whole: its replies may be cut or saved to a file.`;
    }
  }
  return { bytes, own, min: MIN_REPLY_BYTES, max: MAX_REPLY_BYTES, set: budget.userKeys.includes(client), text };
}

/** The lines of the ignored values, for the top of every page. */
function noticesOf(budget: PanelBudget): string[] {
  return budget.setting.problems.map((problem) => problem.message);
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
  return { status, content: last.url !== next.url || last.budget !== next.budget };
}

/** The list the page draws: the id, the label, and the short description of each client, with the ignored budget values. */
export function listMessage(budget: PanelBudget = NO_PANEL_BUDGET): HostMessage {
  return { type: "list", clients: CLIENTS.map((c) => ({ id: c.id, label: c.label, description: c.description })), notices: noticesOf(budget) };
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
export function clientMessage(client: ClientId, current: Current, budget: PanelBudget = NO_PANEL_BUDGET): HostMessage {
  return { type: "client", guide: buildGuide(client, forDrawing(forClient(client, current))), budget: budgetView(client, budget), notices: noticesOf(budget) };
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
