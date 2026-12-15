/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamData } from "../src/models";
import { IStorage, StorageError, StorageProblem, SERIALIZE_FAILED_AGENT_REFUSAL, blockedSaveAgentRefusal, blockedSaveMessage, serializeFailedMessage } from "../src/storage";
import { LinkFiles } from "../src/linkTracker";
import { ViewFocusOutcome, ViewFocusRequest, ViewPort } from "../src/mcp/viewPort";

/** A sidebar for tool tests: records every request and answers with `outcome`. */
export class FakeView implements ViewPort {
  requests: ViewFocusRequest[] = [];
  outcome: ViewFocusOutcome = { shown: true, message: "The sidebar now shows this category.", noteRevealed: true };
  failWith: Error | undefined;
  async focus(request: ViewFocusRequest): Promise<ViewFocusOutcome> {
    this.requests.push(request);
    if (this.failWith) {
      throw this.failWith;
    }
    return this.outcome;
  }
}

/** Workspace files for link tests: relative path to lines; records every read. */
export class FakeFiles implements LinkFiles {
  files = new Map<string, string[]>();
  reads: string[] = [];
  async readLines(relPath: string): Promise<string[] | null> {
    this.reads.push(relPath);
    return this.files.get(relPath) ?? null;
  }
}

/**
 * In-memory storage for tests (tracks the last saved state). Set `problem` to
 * make every save fail exactly like a blocked `StorageService`: the save throws
 * and the in-memory data goes back to the last saved state. Data that cannot be
 * turned into text (a BigInt, a circular object) is refused the same way, with
 * `WRITE_FAILED`.
 */
export class InMemoryStorage implements IStorage {
  data: MindStreamData;
  saved: MindStreamData[] = [];
  problem: StorageProblem | undefined;
  /** Whether the "file" holds `workspaceID`: true when the starting data has one, and after every save. */
  workspaceIdStored: boolean;
  private committed: string;

  constructor(data: MindStreamData) {
    this.data = data;
    this.committed = JSON.stringify(data);
    this.workspaceIdStored = data.workspaceID !== undefined;
  }

  isWorkspaceIdStored(): boolean {
    return this.workspaceIdStored;
  }

  getData(): MindStreamData {
    return this.data;
  }

  saveData(data: MindStreamData): void {
    if (this.problem) {
      this.data = JSON.parse(this.committed);
      throw new StorageError("STORAGE_BLOCKED", blockedSaveMessage(this.problem), blockedSaveAgentRefusal(this.problem));
    }
    let text: string;
    try {
      text = JSON.stringify(data);
    } catch (err) {
      this.data = JSON.parse(this.committed);
      throw new StorageError("WRITE_FAILED", serializeFailedMessage(err), SERIALIZE_FAILED_AGENT_REFUSAL);
    }
    this.data = data;
    this.committed = text;
    this.workspaceIdStored = data.workspaceID !== undefined;
    this.saved.push(JSON.parse(text));
  }

  /** No real external backend to diff against in-memory; never reports an external change. */
  reloadIfExternal(): boolean {
    return false;
  }

  getProblem(): StorageProblem | undefined {
    return this.problem;
  }
}

/** A problem that blocks every save, for tests. */
export const BLOCKED: StorageProblem = {
  kind: "invalid",
  message: "The data file is not valid.",
  howToFix: "Fix the file.",
};
