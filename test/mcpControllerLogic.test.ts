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
  MIN_MCP_PORT,
  authHeaders,
  blockedMessage,
  configuredPortProblem,
  copilotServers,
  createShutdown,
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
  it("offers one server with the token as a bearer header, whatever the window's role", () => {
    const servers = copilotServers("tok", 18741);
    assert.deepStrictEqual(servers, [{ label: "MindStream", url: "http://127.0.0.1:18741/mcp", headers: { Authorization: "Bearer tok" } }]);
  });

  it("offers nothing until the token exists", () => {
    assert.deepStrictEqual(copilotServers(undefined, 18741), []);
    assert.deepStrictEqual(copilotServers("", 18741), []);
  });
});
