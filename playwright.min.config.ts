/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "node:fs";
import * as path from "node:path";
import { minVscodeVersion } from "./scripts/markdownLineBreakContract";
import config from "./playwright.config";

// The same end-to-end suite as `playwright.config.ts`, on the oldest VS Code that `engines.vscode` allows.
// Only the VS Code version differs: every other setting is the one of `playwright.config.ts`, imported as is.
// `npm run test:e2e:min` uses this file, and so can the Playwright Test for VS Code extension (the gear icon of
// its panel lists every `*playwright*.config.ts`). `e2e/profile.ts` reads the variable and downloads that version.
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")) as { engines: { vscode: string } };
process.env.MINDSTREAM_E2E_VSCODE_VERSION = minVscodeVersion(pkg.engines.vscode);

export default config;
