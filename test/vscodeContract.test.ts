/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { CONTRACT_FILES, ContractSources, contractFileUrl, minVscodeVersion, missingContractFacts } from "../scripts/vscodeContract";

const GOOD: ContractSources = {
  engine: `
    const env: RenderEnv = {
      containingImages: new Set<string>(),
      currentDocument: typeof input === 'string' ? undefined : input.uri,
      resourceProvider,
    };
    const html = engine.renderer.render(tokens, {
      ...engine.options,
      ...config
    }, env);`,
  extensions: `
    if (contributes['markdown.markdownItPlugins']) {
      if (extension.exports?.extendMarkdownIt) { return (md) => extension.exports.extendMarkdownIt(md); }
    }`,
  refresh: `public readonly id = 'markdown.preview.refresh';`,
};

describe("minVscodeVersion", () => {
  it("reads the lowest version of a caret range", () => {
    assert.strictEqual(minVscodeVersion("^1.101.0"), "1.101.0");
  });

  it("reads a plain version and other range prefixes", () => {
    assert.strictEqual(minVscodeVersion("1.101.2"), "1.101.2");
    assert.strictEqual(minVscodeVersion(">=1.90.0"), "1.90.0");
  });

  it("refuses a range it cannot read", () => {
    assert.throws(() => minVscodeVersion("*"), /Cannot read a minimum VS Code version/);
    assert.throws(() => minVscodeVersion("^1.101.0 || ^2.0.0"), /Cannot read a minimum VS Code version/);
  });

  it("reads the range this extension declares", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { engines: { vscode: string } };
    assert.match(minVscodeVersion(pkg.engines.vscode), /^\d+\.\d+\.\d+$/);
  });
});

describe("missingContractFacts", () => {
  it("accepts the VS Code source shape the preview relies on", () => {
    assert.deepStrictEqual(missingContractFacts(GOOD), []);
  });

  it("accepts the older plugin loading shape without optional chaining", () => {
    const old = { ...GOOD, extensions: `if (contributes['markdown.markdownItPlugins']) { if (extension.exports && extension.exports.extendMarkdownIt) {} }` };
    assert.deepStrictEqual(missingContractFacts(old), []);
  });

  it("reports a render environment that no longer carries the document", () => {
    const broken = { ...GOOD, engine: GOOD.engine.replace("currentDocument: typeof input === 'string' ? undefined : input.uri", "currentDocument: undefined") };
    const missing = missingContractFacts(broken);
    assert.strictEqual(missing.length, 1);
    assert.match(missing[0], /env\.currentDocument/);
  });

  it("reports an environment that is not handed to the renderer", () => {
    const broken = { ...GOOD, engine: GOOD.engine.replace("}, env);", "});") };
    assert.ok(missingContractFacts(broken).some((fact) => /handed to the markdown-it renderer/.test(fact)));
  });

  it("reports a removed plugin contribution and a removed refresh command", () => {
    const missing = missingContractFacts({ engine: GOOD.engine, extensions: "", refresh: "" });
    assert.strictEqual(missing.length, 3);
  });
});

/**
 * Reads the real VS Code source of the minimum supported release and of the newest stable release. Without a
 * network the check is skipped (a skip says nothing about VS Code); a changed contract fails the test.
 */
describe("VS Code Markdown contract (reads the VS Code source)", function () {
  this.timeout(60_000);

  async function download(url: string): Promise<string> {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (response.status === 404) {
      assert.fail(`${url} does not exist any more: the file moved or the release tag changed.`);
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.text();
  }

  async function readSources(version: string): Promise<ContractSources> {
    const [engine, extensions, refresh] = await Promise.all(
      [CONTRACT_FILES.engine, CONTRACT_FILES.extensions, CONTRACT_FILES.refresh].map((file) => download(contractFileUrl(version, file)))
    );
    return { engine, extensions, refresh };
  }

  async function check(context: Mocha.Context, version: string): Promise<void> {
    let sources: ContractSources;
    try {
      sources = await readSources(version);
    } catch (err) {
      if (err instanceof assert.AssertionError) {
        throw err;
      }
      console.warn(`      (skipped: VS Code ${version} source not reachable: ${(err as Error).message})`);
      context.skip();
      return;
    }
    const missing = missingContractFacts(sources);
    assert.deepStrictEqual(
      missing,
      [],
      `VS Code ${version} no longer keeps what the line-break preview relies on:\n- ${missing.join("\n- ")}\nSee src/previewLineBreaks.ts; the preview falls back to markdown.preview.breaks.`
    );
  }

  it("holds in the minimum supported VS Code release", async function () {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { engines: { vscode: string } };
    await check(this, minVscodeVersion(pkg.engines.vscode));
  });

  it("holds in the newest stable VS Code release", async function () {
    let latest: string;
    try {
      const releases = JSON.parse(await download("https://update.code.visualstudio.com/api/releases/stable")) as string[];
      latest = releases[0];
      assert.match(latest, /^\d+\.\d+\.\d+$/);
    } catch (err) {
      if (err instanceof assert.AssertionError) {
        throw err;
      }
      console.warn(`      (skipped: the newest VS Code version is not reachable: ${(err as Error).message})`);
      this.skip();
      return;
    }
    await check(this, latest);
  });
});
