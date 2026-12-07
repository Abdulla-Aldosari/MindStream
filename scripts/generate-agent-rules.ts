/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

/**
 * Writes `docs/mindStreamAgentDefaultRules.md` from the rules in the code (`src/mcp/agentRules.ts`), so the file
 * a user can read is always the text the extension copies. Run it with `npm run docs:rules` after changing the
 * rules; a unit test fails when the file is out of date.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { AGENT_RULES_DOC_PATH, renderAgentRulesDoc } from "../src/mcp/agentRulesDoc";

const target = path.join(__dirname, "..", ...AGENT_RULES_DOC_PATH.split("/"));
fs.writeFileSync(target, renderAgentRulesDoc(), "utf8");
console.log(`Wrote ${AGENT_RULES_DOC_PATH}`);
