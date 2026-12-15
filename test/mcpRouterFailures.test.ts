/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { PROTOCOL_VERSION } from "../src/mcp/routerRegistry";
import { TestWindow, makeRegistryDir, refused } from "./mcpWindow";

/** A window that answers every `/call` with status 200 and this body; resolves its port. */
async function answering(body: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      res.end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

const UNKNOWN_WRITE_FIX =
  "Do not repeat the write blindly: check the affected data first, or follow the tool's documented retry procedure if it has one; if the result still cannot be established, tell the user.";

describe("workspace router: a window that is gone, silent, or of another version", () => {
  let registry: ReturnType<typeof makeRegistryDir>;
  let a: TestWindow;
  let b: TestWindow;

  beforeEach(async () => {
    registry = makeRegistryDir();
    const alive = new Set<number>();
    a = await new TestWindow("/work/a", 101, registry.dir, alive).open();
    b = await new TestWindow("/work/b", 102, registry.dir, alive).open();
  });

  afterEach(async () => {
    await Promise.all([a.close(), b.close()]);
    registry.remove();
  });

  it("drops the entry of a window that is gone and answers WORKSPACE_NOT_OPEN: nothing ran", async () => {
    await b.crash();
    const failure = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "Lost" }), "WORKSPACE_NOT_OPEN");
    assert.strictEqual(b.storage.getData().items.length, 0);
    assert.strictEqual(fs.existsSync(path.join(registry.dir, "window-102.json")), false);
    assert.ok(!JSON.stringify(failure).includes("/work"), "no open folder is listed");
  });

  it("answers WORKSPACE_NOT_RESPONDING when a window does not answer in time, saying it may have run", async () => {
    const silent = http.createServer(() => {
      /* never answers */
    });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    await b.inner.stop();
    b.registry.register("/work/b", (silent.address() as { port: number }).port);
    try {
      const failure = refused(await a.dispatcher(150)("add_note", { workspace: "/work/b", title: "Slow" }), "WORKSPACE_NOT_RESPONDING");
      assert.ok(failure.message.includes("may have run"), failure.message);
      assert.strictEqual(failure.fix, UNKNOWN_WRITE_FIX);
      assert.ok(!JSON.stringify(failure).includes("/work"));
    } finally {
      silent.closeAllConnections();
      await new Promise<void>((resolve) => silent.close(() => resolve()));
    }
  });

  it("keeps the entry of a live window whose connection is reset, and says the call may have run", async () => {
    const resetting = http.createServer((req) => req.socket.destroy());
    await new Promise<void>((resolve) => resetting.listen(0, "127.0.0.1", resolve));
    await b.inner.stop();
    b.registry.register("/work/b", (resetting.address() as { port: number }).port);
    try {
      const failure = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "Reset" }), "WORKSPACE_NOT_RESPONDING");
      assert.ok(failure.message.includes("may have run"), failure.message);
      assert.strictEqual(fs.existsSync(path.join(registry.dir, "window-102.json")), true);
    } finally {
      await new Promise<void>((resolve) => resetting.close(() => resolve()));
    }
  });

  it("the router answers WORKSPACE_VERSION_MISMATCH for a window of another protocol version, without calling it", async () => {
    const entry = { protocol: PROTOCOL_VERSION + 1, folder: "/work/b", port: b.port, pid: 102, startedAt: 5000 };
    fs.writeFileSync(path.join(registry.dir, "window-102.json"), JSON.stringify(entry), "utf8");
    const failure = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "Skew" }), "WORKSPACE_VERSION_MISMATCH");
    assert.strictEqual(failure.fix, "Ask the user to reload the VS Code windows of MindStream, then make the call again.");
    assert.ok(failure.message.includes("was not run"), failure.message);
    assert.strictEqual(b.storage.getData().items.length, 0);
  });

  it("answers WORKSPACE_NOT_RESPONDING when the window refuses the token, and logs the status for the user only", async () => {
    b.token = "another-token";
    const logs: string[] = [];
    const failure = refused(await a.dispatcher(2000, (line) => logs.push(line))("add_note", { workspace: "/work/b", title: "Token" }), "WORKSPACE_NOT_RESPONDING");
    assert.ok(!failure.message.includes("401"), failure.message);
    assert.ok(
      logs.some((line) => line.includes("status 401")),
      logs.join("\n")
    );
    assert.strictEqual(b.storage.getData().items.length, 0);
  });

  for (const [what, body] of [
    ["a body that is not JSON", "<html>oops</html>"],
    ["an object without a boolean ok", JSON.stringify({ code: "WORK_PAUSED", message: "x", fix: "y" })],
    ["a refusal with an unknown code", JSON.stringify({ ok: false, code: "MADE_UP", message: "x", fix: "y" })],
    ["a refusal without a fix", JSON.stringify({ ok: false, code: "WORK_PAUSED", message: "x" })],
    ["a success whose data is not an object", JSON.stringify({ ok: true, data: [1, 2] })],
  ] as const) {
    it(`treats ${what} from a forwarded window as an unknown result, never as a refusal`, async () => {
      const server = await answering(body);
      await b.inner.stop();
      b.registry.register("/work/b", (server.address() as { port: number }).port);
      try {
        const write = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "X" }), "WORKSPACE_NOT_RESPONDING");
        assert.strictEqual(write.fix, UNKNOWN_WRITE_FIX);
        const read = refused(await a.dispatcher()("list_notes", { workspace: "/work/b" }), "WORKSPACE_NOT_RESPONDING");
        assert.strictEqual(read.fix, "Call again if you still need the result.");
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  }

  it("passes on a confirmed refusal of a forwarded window as that refusal", async () => {
    const body = JSON.stringify({ ok: false, code: "WORK_PAUSED", message: "Work is paused.", fix: "Tell the user." });
    const server = await answering(body);
    await b.inner.stop();
    b.registry.register("/work/b", (server.address() as { port: number }).port);
    try {
      const failure = refused(await a.dispatcher()("add_note", { workspace: "/work/b", title: "X" }), "WORK_PAUSED");
      assert.deepStrictEqual(failure, JSON.parse(body));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
