/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import {
  DEFAULT_MCP_PORT,
  MCP_ENABLED_SETTING,
  MIN_MCP_PORT,
  authHeaders,
  blockedMessage,
  configuredPortProblem,
  copilotServers,
  createServingSwitch,
  createShutdown,
  isBlockedConfirmed,
  isMcpEnabled,
  nextToken,
  servingAction,
  userPortSetting,
  endpointUrl,
  generateToken,
  REGENERATE_CONFIRMATION,
  REGENERATED_MESSAGE,
  portProblem,
  resolvePort,
  shouldCreateToken,
  statusView,
} from "../src/mcp/mcpControllerLogic";

describe("the token a window keeps after a read", () => {
  const TOKEN = "Zk3-test_token-not-a-real-secret-0123456789";

  it("tells nothing when the stored token is the one the window has: a repeated read fires no Copilot update and no panel message", () => {
    assert.strictEqual(nextToken(TOKEN, TOKEN, true), undefined);
    assert.strictEqual(nextToken("", undefined, true), undefined);
    assert.strictEqual(nextToken("", "", true), undefined);
  });

  it("keeps a new or regenerated token", () => {
    assert.strictEqual(nextToken("", TOKEN, true), TOKEN);
    assert.strictEqual(nextToken(TOKEN, "A-new-token", true), "A-new-token");
  });

  it("forgets the token when the secret is removed", () => {
    assert.strictEqual(nextToken(TOKEN, undefined, true), "");
  });

  it("keeps no token while the server is off, and tells only when that is a change", () => {
    assert.strictEqual(nextToken("", TOKEN, false), undefined);
    assert.strictEqual(nextToken(TOKEN, TOKEN, false), "");
  });
});

describe("whether a blocked port is certain", () => {
  it("is certain at once when the check that found it had a token", () => {
    assert.strictEqual(isBlockedConfirmed("blocked", true, false), true);
  });

  it("is not certain without a token until the wait is over: the holder may be a MindStream window creating the token", () => {
    assert.strictEqual(isBlockedConfirmed("blocked", false, false), false);
    assert.strictEqual(isBlockedConfirmed("blocked", false, true), true);
  });

  it("is never certain for another role", () => {
    for (const role of ["router", "follower", undefined] as const) {
      assert.strictEqual(isBlockedConfirmed(role, true, true), false, String(role));
    }
  });
});

describe("mcp port setting", () => {
  it("accepts a whole number from 1024 to 65535", () => {
    for (const value of [1024, 18741, 65535]) {
      assert.strictEqual(portProblem(value), undefined, String(value));
      assert.strictEqual(resolvePort(value), value);
    }
  });

  it("refuses anything else and falls back to the default", () => {
    for (const value of [0, 80, 1023, 65536, -1, 1.5, "18741", undefined, null, NaN]) {
      assert.ok(portProblem(value), String(value));
      assert.strictEqual(resolvePort(value), DEFAULT_MCP_PORT, String(value));
    }
  });

  it("defaults to 18741", () => {
    assert.strictEqual(DEFAULT_MCP_PORT, 18741);
  });

  it("falls back to the port of the editor, not to a fixed one, when the setting is not a valid port", () => {
    assert.strictEqual(resolvePort(undefined, 18742), 18742);
    assert.strictEqual(resolvePort(null, 18742), 18742);
    assert.strictEqual(resolvePort(80, 18742), 18742);
  });

  it("prefers a valid setting to the port of the editor, even a port outside the editors' range", () => {
    assert.strictEqual(resolvePort(18741, 18742), 18741);
    assert.strictEqual(resolvePort(30000, 18742), 30000);
  });

  it("does not call a setting that is not set a problem, but still refuses a wrong one", () => {
    assert.strictEqual(configuredPortProblem(undefined), undefined);
    assert.strictEqual(configuredPortProblem(null), undefined);
    assert.strictEqual(configuredPortProblem(18742), undefined);
    for (const value of [0, 80, 65536, 1.5, "18741", NaN]) {
      assert.ok(configuredPortProblem(value), String(value));
    }
  });
});

describe("userPortSetting", () => {
  const inspected = (extra: Record<string, unknown> = {}) => ({ key: "mindstream.mcp.port", defaultValue: undefined, ...extra });

  it("reads an integer setting nobody set as not set, although the host reports 0", () => {
    assert.strictEqual(userPortSetting(inspected(), 0), undefined);
    assert.strictEqual(configuredPortProblem(userPortSetting(inspected(), 0)), undefined);
    assert.strictEqual(resolvePort(userPortSetting(inspected(), 0), 18742), 18742);
  });

  it("keeps the value of every scope that sets it, a wrong one included", () => {
    for (const scope of ["globalValue", "workspaceValue", "workspaceFolderValue", "globalLocalValue", "globalRemoteValue"]) {
      assert.strictEqual(userPortSetting(inspected({ [scope]: 18800 }), 18800), 18800, scope);
    }
    assert.strictEqual(userPortSetting(inspected({ globalValue: 0 }), 0), 0);
    assert.ok(configuredPortProblem(userPortSetting(inspected({ globalValue: 0 }), 0)));
    assert.ok(configuredPortProblem(userPortSetting(inspected({ workspaceValue: 80 }), 80)));
  });

  it("does not take a default value for a value the user set", () => {
    assert.strictEqual(userPortSetting(inspected({ defaultValue: 0 }), 0), undefined);
  });

  it("falls back to the plain value when the host gives no inspection", () => {
    assert.strictEqual(userPortSetting(undefined, 18800), 18800);
  });

  it("reads the null default as not set", () => {
    assert.strictEqual(userPortSetting(inspected({ defaultValue: null }), null), undefined);
    assert.strictEqual(configuredPortProblem(null), undefined);
    assert.strictEqual(resolvePort(null, 18742), 18742);
  });
});

describe("mindstream.mcp.port manifest entry", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as {
    contributes: { configuration: { properties: Record<string, { type: unknown; default?: unknown; minimum?: number }> } };
  };
  const entry = manifest.contributes.configuration.properties["mindstream.mcp.port"];

  it("defaults to null so the settings editor shows no 'greater than or equal to 1024' error", () => {
    assert.deepStrictEqual(entry.type, ["integer", "null"]);
    assert.strictEqual(entry.default, null);
    assert.strictEqual(entry.minimum, MIN_MCP_PORT);
  });
});

describe("mindstream.mcp.enabled manifest entry", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as {
    contributes: { configuration: { properties: Record<string, { type: unknown; default?: unknown; scope?: string; markdownDescription?: string }> } };
  };
  const entry = manifest.contributes.configuration.properties["mindstream.mcp.enabled"];

  it("is a machine-scope boolean that is on by default, under the name the code reads", () => {
    assert.strictEqual(MCP_ENABLED_SETTING, "mindstream.mcp.enabled");
    assert.ok(entry, "the entry exists");
    assert.strictEqual(entry.type, "boolean");
    assert.strictEqual(entry.default, true);
    assert.strictEqual(entry.scope, "machine");
  });

  it("tells the user what turning it off does", () => {
    assert.ok(entry.markdownDescription?.includes("no port is opened"));
    assert.ok(entry.markdownDescription?.includes("GitHub Copilot"));
  });
});

describe("isMcpEnabled", () => {
  it("is off only for an explicit false", () => {
    assert.strictEqual(isMcpEnabled(false), false);
  });

  it("is on for true, for a missing value, and for a damaged one, so a bad value never stops the server silently", () => {
    for (const value of [true, undefined, null, 0, 1, "", "false", "off", {}, []]) {
      assert.strictEqual(isMcpEnabled(value), true, String(value));
    }
  });
});

describe("servingAction", () => {
  it("starts a window that should serve and does not, stops one that serves and should not, and leaves the rest", () => {
    assert.strictEqual(servingAction(true, false), "start");
    assert.strictEqual(servingAction(false, true), "stop");
    assert.strictEqual(servingAction(true, true), "none");
    assert.strictEqual(servingAction(false, false), "none");
  });
});

describe("createServingSwitch", () => {
  function setup(options: { enabled?: boolean; failStarts?: number } = {}) {
    const calls: string[] = [];
    const state = { enabled: options.enabled ?? true, closed: false, failStarts: options.failStarts ?? 0, active: 0, maxActive: 0 };
    const hold = { promise: undefined as Promise<void> | undefined };
    const enter = () => {
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
    };
    const serving = createServingSwitch({
      isEnabled: () => state.enabled,
      isClosed: () => state.closed,
      start: async () => {
        enter();
        try {
          calls.push("start");
          if (hold.promise) {
            await hold.promise;
          }
          if (state.failStarts > 0) {
            state.failStarts--;
            throw new Error("could not start");
          }
        } finally {
          state.active--;
        }
      },
      stop: async () => {
        enter();
        calls.push("stop");
        state.active--;
      },
    });
    return { serving, calls, state, hold };
  }

  /** Lets the queued work of `reconcile()` run up to the point where it waits for something. */
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  it("starts once when the setting is on, and not again while it stays on", async () => {
    const { serving, calls } = setup();
    await serving.reconcile();
    await serving.reconcile();
    assert.deepStrictEqual(calls, ["start"]);
    assert.strictEqual(serving.serving, true);
  });

  it("starts nothing when the setting is off at the start", async () => {
    const { serving, calls } = setup({ enabled: false });
    await serving.reconcile();
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(serving.serving, false);
  });

  it("stops when the setting turns off and starts again when it turns on, in that order", async () => {
    const { serving, calls, state } = setup();
    await serving.reconcile();
    state.enabled = false;
    await serving.reconcile();
    assert.strictEqual(serving.serving, false);
    state.enabled = true;
    await serving.reconcile();
    assert.deepStrictEqual(calls, ["start", "stop", "start"]);
    assert.strictEqual(serving.serving, true);
  });

  it("waits for a start in progress before it stops, when the setting turns off meanwhile", async () => {
    const { serving, calls, state, hold } = setup();
    let release: () => void = () => undefined;
    hold.promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = serving.reconcile();
    await settle();
    assert.deepStrictEqual(calls, ["start"], "the start is running");
    state.enabled = false;
    const second = serving.reconcile();
    await settle();
    assert.deepStrictEqual(calls, ["start"], "the stop waits for the start");
    release();
    await Promise.all([first, second]);
    assert.deepStrictEqual(calls, ["start", "stop"]);
    assert.strictEqual(serving.serving, false);
    assert.strictEqual(state.maxActive, 1, "a start and a stop never ran at the same time");
  });

  it("follows the setting as it is when each queued call runs, so a quick off and on ends serving with one start", async () => {
    const { serving, calls, state, hold } = setup();
    let release: () => void = () => undefined;
    hold.promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = serving.reconcile();
    await settle();
    state.enabled = false;
    const second = serving.reconcile();
    state.enabled = true;
    const third = serving.reconcile();
    release();
    await Promise.all([first, second, third]);
    assert.deepStrictEqual(calls, ["start"]);
    assert.strictEqual(serving.serving, true);
    assert.strictEqual(state.maxActive, 1);
  });

  it("cleans up a start that failed, reports the failure, and lets the next call try again", async () => {
    const { serving, calls } = setup({ failStarts: 1 });
    await assert.rejects(serving.reconcile(), /could not start/);
    assert.deepStrictEqual(calls, ["start", "stop"]);
    assert.strictEqual(serving.serving, false);
    await serving.reconcile();
    assert.deepStrictEqual(calls, ["start", "stop", "start"]);
    assert.strictEqual(serving.serving, true);
  });

  it("does nothing once the window is closing", async () => {
    const { serving, calls, state } = setup();
    state.closed = true;
    await serving.reconcile();
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(serving.serving, false);
  });
});

describe("createShutdown", () => {
  function steps(order: string[], stopHold: () => Promise<void> = async () => undefined, stopInner: () => Promise<void> = async () => undefined) {
    return {
      markStopped: () => order.push("marked"),
      unregister: () => order.push("unregistered"),
      stopHold: async () => {
        order.push("hold");
        await stopHold();
      },
      stopInner: async () => {
        order.push("inner");
        await stopInner();
      },
      log: (line: string) => order.push(`log:${line}`),
    };
  }

  it("removes the registry file before anything is awaited", async () => {
    const order: string[] = [];
    const pending = createShutdown(steps(order, () => new Promise<void>(() => undefined)))();
    assert.deepStrictEqual(order.slice(0, 3), ["marked", "unregistered", "log:shutdown started"]);
    void pending;
  });

  it("stops the inner server even when the port holder fails", async () => {
    const order: string[] = [];
    const shutdown = createShutdown(
      steps(order, async () => {
        throw new Error("hold failed");
      })
    );
    await assert.rejects(shutdown(), /hold failed/);
    assert.ok(order.includes("inner"));
    assert.ok(order.indexOf("unregistered") < order.indexOf("hold"));
  });

  it("runs once for any number of callers, and every caller waits for the same work", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const shutdown = createShutdown(steps(order, () => new Promise<void>((resolve) => (release = resolve))));
    const first = shutdown();
    const second = shutdown();
    assert.strictEqual(first, second);
    release();
    await Promise.all([first, second]);
    assert.strictEqual(order.filter((line) => line === "unregistered").length, 1);
    assert.strictEqual(order[order.length - 1], "log:stopped");
  });
});

describe("mcp token", () => {
  it("is 32 random bytes as base64url, different every time", () => {
    const a = generateToken();
    const b = generateToken();
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.notStrictEqual(a, b);
  });

  it("asks the random source for exactly 32 bytes", () => {
    let asked = 0;
    generateToken((size) => {
      asked = size;
      return Buffer.alloc(size, 1);
    });
    assert.strictEqual(asked, 32);
  });

  it("is created only by the router window, and only while it is empty", () => {
    assert.strictEqual(shouldCreateToken("router", undefined), true);
    assert.strictEqual(shouldCreateToken("router", ""), true);
    assert.strictEqual(shouldCreateToken("router", "existing"), false);
    for (const role of ["follower", "blocked", undefined] as const) {
      assert.strictEqual(shouldCreateToken(role, undefined), false, String(role));
    }
  });

  it("goes into the Authorization header as a bearer credential", () => {
    assert.deepStrictEqual(authHeaders("abc"), { Authorization: "Bearer abc" });
  });
});

describe("mcp endpoint url", () => {
  it("is the loopback address, the port, and /mcp: the same in every window", () => {
    assert.strictEqual(endpointUrl(18741), "http://127.0.0.1:18741/mcp");
    assert.strictEqual(endpointUrl(30000), "http://127.0.0.1:30000/mcp");
  });
});

describe("mcp status bar", () => {
  it("is hidden while agents can reach MindStream: a router, a follower, or before the first attempt", () => {
    for (const role of ["router", "follower", undefined] as const) {
      assert.strictEqual(statusView(role, 18741), undefined, String(role));
    }
  });

  it("shows a warning when another program holds the port, with the port and the setting to change", () => {
    const view = statusView("blocked", 18741);
    assert.strictEqual(view?.text, "$(warning) MCP");
    assert.ok(view?.tooltip.includes("port 18741 is used by another program"));
    assert.ok(view?.tooltip.includes("mindstream.mcp.port"));
  });

  it("gives the blocked notification the port, the setting to change, and that the agent entry must be updated", () => {
    const message = blockedMessage(18741);
    assert.ok(message.includes("port 18741"));
    assert.ok(message.includes("Set mindstream.mcp.port to a free port"));
    assert.ok(message.includes("update your agent's MindStream entry"));
  });
});

describe("mcp token regeneration texts", () => {
  it("say that the token is shared by every window, WSL and SSH included, and name no token", () => {
    for (const text of [REGENERATE_CONFIRMATION, REGENERATED_MESSAGE]) {
      assert.ok(text.includes("WSL"), text);
      assert.ok(text.includes("SSH"), text);
      assert.ok(!/Bearer|[A-Za-z0-9_-]{43}/.test(text), text);
    }
    assert.ok(REGENERATE_CONFIRMATION.includes("shared by all your VS Code windows"));
  });
});

describe("copilot registration", () => {
  it("offers one server at Copilot's own address (its reply budget) with the token as a bearer header, whatever the window's role", () => {
    const servers = copilotServers("tok", 18741);
    assert.deepStrictEqual(servers, [{ label: "MindStream", url: "http://127.0.0.1:18741/mcp/copilot", headers: { Authorization: "Bearer tok" } }]);
  });

  it("offers nothing until the token exists", () => {
    assert.deepStrictEqual(copilotServers(undefined, 18741), []);
    assert.deepStrictEqual(copilotServers("", 18741), []);
  });
});
