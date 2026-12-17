/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { randomBytes } from "crypto";
import { PortRole } from "./portHolder";
import { ClientId, clientUrl } from "./clientList";
import { BudgetSetting, MAX_REPLY_BYTES, MIN_REPLY_BYTES, newBudgetProblems, parseBudgetSetting, sameOverrides } from "./replyBudget";

/**
 * The decisions of the MCP controller, as pure functions (no `vscode`), so they
 * are unit-tested directly. The controller only applies them.
 */

/** The key under which the one token of the user is kept in `SecretStorage`. */
export const TOKEN_SECRET_KEY = "mindstream.mcp.token";
/** The port agents connect to unless the user sets `mindstream.mcp.port`. */
export const DEFAULT_MCP_PORT = 18741;
export const MIN_MCP_PORT = 1024;
export const MAX_MCP_PORT = 65535;
/** Pause between attempts of a window to take over the fixed port. */
export const PORT_RETRY_MS = 3000;
/** How long a window without a token waits before it says another program holds the port (until then the holder may be a MindStream window creating the token). */
export const BLOCKED_WARNING_DELAY_MS = 5000;

/** The setting that turns the whole MCP server off. */
export const MCP_ENABLED_SETTING = "mindstream.mcp.enabled";

/**
 * Whether the MCP server runs. Only an explicit `false` turns it off: a missing
 * or damaged value never stops the server silently.
 */
export function isMcpEnabled(raw: unknown): boolean {
  return raw !== false;
}

/** What a window does so that it serves as the setting says. */
export type ServingAction = "start" | "stop" | "none";

export function servingAction(enabled: boolean, serving: boolean): ServingAction {
  if (enabled === serving) {
    return "none";
  }
  return enabled ? "start" : "stop";
}

export interface ServingSteps {
  /** The setting now. */
  isEnabled(): boolean;
  /** True once the window is closing: nothing starts after that. */
  isClosed(): boolean;
  /** Starts the servers, the registry entry, the port, and the Copilot registration. */
  start(): Promise<void>;
  /** Undoes `start()`. Safe when `start()` stopped half way, and safe to call twice. */
  stop(): Promise<void>;
}

export interface ServingSwitch {
  /** True from the moment a start begins until a stop begins. */
  readonly serving: boolean;
  /**
   * Makes the window serve as the setting says now. Calls run one after the
   * other, so a quick off and on never overlaps two starts. A start that fails
   * is cleaned up, leaves the window not serving, and rejects; the next call
   * tries again.
   */
  reconcile(): Promise<void>;
}

export function createServingSwitch(steps: ServingSteps): ServingSwitch {
  let serving = false;
  let queue: Promise<void> = Promise.resolve();
  const apply = async (): Promise<void> => {
    if (steps.isClosed()) {
      return;
    }
    const action = servingAction(steps.isEnabled(), serving);
    if (action === "start") {
      serving = true;
      try {
        await steps.start();
      } catch (err) {
        serving = false;
        await steps.stop().catch(() => undefined);
        throw err;
      }
    } else if (action === "stop") {
      serving = false;
      await steps.stop();
    }
  };
  return {
    get serving() {
      return serving;
    },
    reconcile(): Promise<void> {
      const run = queue.then(apply);
      queue = run.catch(() => undefined);
      return run;
    },
  };
}

/** Why a configured port is not used, or `undefined` when it is a valid port. */
export function portProblem(value: unknown): string | undefined {
  if (!Number.isInteger(value) || (value as number) < MIN_MCP_PORT || (value as number) > MAX_MCP_PORT) {
    return `mindstream.mcp.port must be a whole number from ${MIN_MCP_PORT} to ${MAX_MCP_PORT}`;
  }
  return undefined;
}

/**
 * The port in use: the setting when the user set a valid one, otherwise the
 * `fallback` (the port of this editor, from `portForEditor`). The setting has no
 * default value, so "not set" is told apart from "set to 18741 on purpose".
 */
export function resolvePort(value: unknown, fallback: number = DEFAULT_MCP_PORT): number {
  return portProblem(value) === undefined ? (value as number) : fallback;
}

/**
 * Why a configured port is not used, or `undefined`: nothing is wrong when the
 * setting is not set (the editor's own port applies) or is a valid port.
 */
export function configuredPortProblem(value: unknown): string | undefined {
  return value === undefined || value === null ? undefined : portProblem(value);
}

/**
 * What the user set for `mindstream.mcp.port`, or `undefined` when nothing set it.
 * The setting has no default value, and the host fills an unset `integer` setting
 * with `0`, so `get` alone cannot tell "not set" from a wrong value. `inspected`
 * is the result of `inspect`: when no scope holds a value, the setting is unset.
 */
export function userPortSetting(inspected: object | undefined, effective: unknown): unknown {
  if (!inspected) {
    return effective;
  }
  const isSet = Object.entries(inspected).some(([key, value]) => key !== "defaultValue" && key.endsWith("Value") && value !== undefined);
  return isSet ? effective : undefined;
}

export interface ShutdownSteps {
  /** Synchronous: stops the timers and marks the window as closing. */
  markStopped(): void;
  /** Synchronous: removes this window's registry file. */
  unregister(): void;
  stopHold(): Promise<void>;
  stopInner(): Promise<void>;
  log(line: string): void;
}

/**
 * The shutdown of a window, run once however many callers ask (the host calls
 * `dispose` and `deactivate`; the second caller waits for the first one's work
 * instead of returning at once). The registry file is removed before anything
 * is awaited, because the host may end the process while a server is closing.
 */
export function createShutdown(steps: ShutdownSteps): () => Promise<void> {
  let running: Promise<void> | undefined;
  const run = async (): Promise<void> => {
    steps.markStopped();
    steps.unregister();
    steps.log("shutdown started");
    try {
      await steps.stopHold();
    } finally {
      await steps.stopInner();
    }
    steps.log("stopped");
  };
  return () => (running ??= run());
}

/** A new token: 32 random bytes, base64url (43 characters, URL and header safe). */
export function generateToken(random: (size: number) => Buffer = randomBytes): string {
  return random(32).toString("base64url");
}

/**
 * Whether this window creates the token now: only the window that holds the
 * fixed port, and only while the secret is empty. Every other window only reads
 * it, so two windows never write two different tokens.
 */
export function shouldCreateToken(role: PortRole | undefined, current: string | undefined): boolean {
  return role === "router" && !current;
}

/**
 * The token this window keeps after reading `stored`, or `undefined` when it is the
 * one it already has, so nothing is told (no Copilot update, no panel message).
 * While the server is off the token is not kept in memory.
 */
export function nextToken(current: string, stored: string | undefined, serving: boolean): string | undefined {
  const next = serving ? (stored ?? "") : "";
  return next === current ? undefined : next;
}

/**
 * Whether a `blocked` role is certain. With no token the holder check sends
 * nothing and calls any holder "other", so a MindStream window that is still
 * creating the token looks like another program: the role is certain only when
 * the check that found it had a token, or once `BLOCKED_WARNING_DELAY_MS` has
 * passed in that role.
 */
export function isBlockedConfirmed(role: PortRole | undefined, checkedWithToken: boolean, waitedOut: boolean): boolean {
  return role === "blocked" && (checkedWithToken || waitedOut);
}

/** The plain address (the `safe` budget); the same in every window. Each known client's entry adds its id (`clientUrl`). */
export function endpointUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`;
}

/** The headers a client sends: the token as a bearer credential. */
export function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export interface StatusView {
  text: string;
  tooltip: string;
}

/**
 * The status bar item, shown only when there is something to act on: another
 * program holds the port, so no agent can reach MindStream. Otherwise
 * `undefined`: the item is hidden (the connect command is in the More menu).
 */
export function statusView(role: PortRole | undefined, port: number): StatusView | undefined {
  if (role !== "blocked") {
    return undefined;
  }
  return {
    text: "$(warning) MCP",
    tooltip: `MindStream MCP: port ${port} is used by another program, so agents cannot reach MindStream. Set mindstream.mcp.port to a free port, then update your agent's MindStream entry.`,
  };
}

/** The warning shown once per session when another program holds the port. */
export function blockedMessage(port: number): string {
  return `MindStream MCP: port ${port} is used by another program, so agents cannot reach MindStream. Set mindstream.mcp.port to a free port, then update your agent's MindStream entry.`;
}

/** The one-per-session warning when a request carries a token that is not the current one. Names no token. */
export const OLD_TOKEN_MESSAGE =
  'MindStream MCP: an AI agent is using an old token, so its calls are refused. Run "Connect an AI agent (MCP)" and paste the copied entry over the agent\'s MindStream entry.';

/** The buttons of the old-token warning and of the regenerate confirmation. */
export const CONNECT_NOW_BUTTON = "Connect an AI agent";

/**
 * The question before the token is replaced. The token is shared by every
 * window of this VS Code (local, WSL, SSH), so every agent entry stops working.
 */
export const REGENERATE_CONFIRMATION =
  "Regenerate the MindStream MCP token? It is shared by all your VS Code windows (local, WSL, and SSH), so every agent you configured, on every machine, stops working until you copy its entry again.";

/** The confirmation after the token was replaced. */
export const REGENERATED_MESSAGE =
  "MindStream MCP token regenerated in all your VS Code windows. Copy each agent's entry again, including agents inside WSL or SSH; agents that still use the old token are refused.";

/** What a new read of `mindstream.mcp.replyBudget` changes (file `02` B5, file `05` N8). */
export interface BudgetStep {
  setting: BudgetSetting;
  /** One line per ignored value that is new or changed since the last read (all of them on the first read): logged once. */
  notices: string[];
  /** True when the budget of a profile changed: every page object is dropped (N8); list snapshots stay. */
  dropPages: boolean;
}

/** The setting after a read: checked, the new problems told once, the page objects dropped when a budget changed. `previous` is `undefined` on activation. */
export function nextBudgetStep(previous: BudgetSetting | undefined, raw: unknown): BudgetStep {
  const setting = parseBudgetSetting(raw);
  return {
    setting,
    notices: newBudgetProblems(previous?.problems ?? [], setting.problems).map((problem) => problem.message),
    dropPages: previous !== undefined && !sameOverrides(previous.overrides, setting.overrides),
  };
}

/** Why a budget typed in the panel is not saved, or `undefined` when it is a whole number in the range. */
export function budgetValueProblem(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_REPLY_BYTES || value > MAX_REPLY_BYTES) {
    return `Enter a whole number from ${MIN_REPLY_BYTES} to ${MAX_REPLY_BYTES}.`;
  }
  return undefined;
}

/** The button of the confirmation before a budget above the client's own is saved. */
export const BUDGET_SAVE_BUTTON = "Save";

/** The question before the panel saves a budget above the client's own (file `02` B5). */
export function budgetConfirmation(label: string, value: number, own: number): string {
  return `Set the reply budget of ${label} to ${value} bytes? That is above the ${own} bytes it was measured to take whole: its replies may be cut or saved to a file.`;
}

/**
 * The object the panel writes back at the scope it edits: that scope's object with
 * one key set (`value`) or removed (`undefined`), every other key left as it was.
 * `undefined` when nothing is left, so no empty object stays in the settings.
 */
export function withBudget(current: unknown, client: ClientId, value: number | undefined): Record<string, unknown> | undefined {
  const next: Record<string, unknown> = typeof current === "object" && current !== null && !Array.isArray(current) ? { ...(current as Record<string, unknown>) } : {};
  if (value === undefined) {
    delete next[client];
  } else {
    next[client] = value;
  }
  return Object.keys(next).length ? next : undefined;
}

/** What the Copilot registration offers: one server at Copilot's own address once the token exists, otherwise none. */
export function copilotServers(token: string | undefined, port: number): { label: string; url: string; headers: Record<string, string> }[] {
  return token ? [{ label: "MindStream", url: clientUrl(endpointUrl(port), "copilot"), headers: authHeaders(token) }] : [];
}
