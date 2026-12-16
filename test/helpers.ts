/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamData, MindStreamItem } from "../src/models";
import { assignRevs, loadedRev, snapshotNotes } from "../src/revision";
import { describeDataFault, findDataFault } from "../src/dataValidator";
import { withCheckCharacter } from "../src/ids";
import {
  IStorage,
  CANDIDATE_REFUSED_AGENT_REFUSAL,
  REV_OVERFLOW_AGENT_REFUSAL,
  candidateRefusedMessage,
  SERIALIZE_FAILED_AGENT_REFUSAL,
  SaveOptions,
  StorageError,
  StorageProblem,
  blockedSaveAgentRefusal,
  blockedSaveMessage,
  revOverflowMessage,
  serializeFailedMessage,
} from "../src/storage";
import { LinkFileCauses, LinkFileRead, LinkFiles, linesOf, readFault } from "../src/linkTracker";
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

/**
 * Workspace files for link tests: relative path to lines; records every read. A path in `unreadable`
 * exists but cannot be read (its read fails with a permission error); any other path not in `files`
 * does not exist (`FileNotFound`). Both reads go through `readFault` and `linesOf`, as in VS Code.
 */
export class FakeFiles implements LinkFiles, LinkFileCauses {
  files = new Map<string, string[]>();
  unreadable = new Set<string>();
  reads: string[] = [];
  async readWithCause(relPath: string): Promise<LinkFileRead> {
    this.reads.push(relPath);
    if (this.unreadable.has(relPath)) {
      return { fault: readFault({ code: "NoPermissions" }) };
    }
    const lines = this.files.get(relPath);
    return lines ? { lines } : { fault: readFault({ code: "FileNotFound" }) };
  }
  async readLines(relPath: string): Promise<string[] | null> {
    return linesOf(await this.readWithCause(relPath));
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

  /** The notes as last saved, by id: what `rev` is counted from, as in `StorageService`. */
  private committedNotes: Map<string, MindStreamItem>;

  constructor(data: MindStreamData) {
    // As loading does: a note without a usable `rev` starts at 1.
    for (const item of data.items) {
      item.rev = loadedRev(item.rev);
    }
    this.data = data;
    this.committed = JSON.stringify(data);
    this.committedNotes = snapshotNotes(data.items);
    this.workspaceIdStored = data.workspaceID !== undefined;
  }

  isWorkspaceIdStored(): boolean {
    return this.workspaceIdStored;
  }

  getData(): MindStreamData {
    return this.data;
  }

  saveData(data: MindStreamData, options: SaveOptions = {}): void {
    if (this.problem) {
      this.data = JSON.parse(this.committed);
      throw new StorageError("STORAGE_BLOCKED", blockedSaveMessage(this.problem), blockedSaveAgentRefusal(this.problem));
    }
    const stuck = assignRevs(this.committedNotes, data.items, options.linkChangesCount === true);
    if (stuck) {
      this.data = JSON.parse(this.committed);
      throw new StorageError("WRITE_FAILED", revOverflowMessage(stuck.title), REV_OVERFLOW_AGENT_REFUSAL);
    }
    // As `StorageService`: a candidate that breaks a load rule is never saved.
    const fault = findDataFault(data as unknown as Record<string, unknown>);
    if (fault) {
      this.data = JSON.parse(this.committed);
      throw new StorageError("WRITE_FAILED", candidateRefusedMessage(describeDataFault(fault)), CANDIDATE_REFUSED_AGENT_REFUSAL);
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
    this.committedNotes = snapshotNotes(data.items);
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

/** A well-formed id (alphabet, length and check character all right) that no test data holds: a lookup of it answers NOT_FOUND. */
export const UNKNOWN_ID = withCheckCharacter("zzzzzzz");

/** The folder a test's tool context is registered with: the `workspace` a write's receipt is measured with. */
export const TEST_FOLDER = "/work/project";
