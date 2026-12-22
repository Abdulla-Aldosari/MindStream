/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { missingContractFacts, newestStableVscodeVersion, readContractSources } from "../../scripts/markdownLineBreakContract";

/**
 * Manual check, run with `npm run check:markdown-line-break-latest` (it is not part of `npm test`: it needs the network and the
 * release it reads keeps moving). Fails when the newest stable VS Code no longer keeps what the line-break preview
 * relies on, or when its source cannot be read.
 */
describe("Markdown line-break contract in the newest stable VS Code release (manual)", function () {
  this.timeout(60_000);

  it("holds", async () => {
    const version = await newestStableVscodeVersion();
    const missing = missingContractFacts(await readContractSources(version));
    assert.deepStrictEqual(
      missing,
      [],
      `VS Code ${version} no longer keeps what the line-break preview relies on:\n- ${missing.join("\n- ")}\nSee src/previewLineBreaks.ts; the preview falls back to markdown.preview.breaks.`
    );
    console.log(`      (VS Code ${version}: the contract holds)`);
  });
});
