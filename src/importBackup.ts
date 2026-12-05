/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as fs from "fs";
import * as path from "path";
import { MindStreamData } from "./models";

/** Folder, under the user's home folder, that holds the backups made before an import. */
export const BACKUP_FOLDER_NAME = ".mindstream-notes";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local time as `yyyy-MM-dd-HH-mm-ss`, so the backups sort by date in a file list. */
export function backupStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/** The workspace folder's name made safe for a file name on every system. */
export function safeWorkspaceName(workspaceDir: string): string {
  // Characters Windows refuses in a file name, and control characters, become "_".
  const name = Array.from(path.basename(path.resolve(workspaceDir)), (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "_" : ch))
    .join("")
    .trim();
  return name === "" || /^\.+$/.test(name) ? "workspace" : name;
}

/** The backup file name: `<workspace-name>.<yyyy-MM-dd-HH-mm-ss>[-N].mindstream.data.json`. */
export function backupFileName(workspaceDir: string, date: Date, attempt = 1): string {
  const suffix = attempt > 1 ? `-${attempt}` : "";
  return `${safeWorkspaceName(workspaceDir)}.${backupStamp(date)}${suffix}.mindstream.data.json`;
}

export interface BackupRequest {
  /** Folder that receives the backup (created when missing). */
  backupDir: string;
  workspaceDir: string;
  /** The data file on disk; copied byte for byte when it exists. */
  dataFile: string;
  /** Written instead when the data file does not exist (the notes are only in memory). */
  data: MindStreamData;
  now?: Date;
}

/**
 * Saves a copy of the current data before an import writes over it, and
 * returns the backup's path. An existing file is never overwritten: a second
 * backup in the same second gets `-2`, `-3`, ... Any failure is thrown, so the
 * caller can stop before changing anything.
 */
export function createImportBackup(request: BackupRequest): string {
  const date = request.now ?? new Date();
  fs.mkdirSync(request.backupDir, { recursive: true });
  const copyFromDisk = fs.existsSync(request.dataFile);
  const text = copyFromDisk ? "" : JSON.stringify(request.data, null, 2);
  for (let attempt = 1; ; attempt++) {
    const target = path.join(request.backupDir, backupFileName(request.workspaceDir, date, attempt));
    try {
      if (copyFromDisk) {
        fs.copyFileSync(request.dataFile, target, fs.constants.COPYFILE_EXCL);
      } else {
        fs.writeFileSync(target, text, { encoding: "utf8", flag: "wx" });
      }
      return target;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 100) {
        throw err;
      }
    }
  }
}

/** Deletes a backup that is not needed (the import did not change anything). Never throws. */
export function removeImportBackup(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // A backup left behind is harmless; the import result is what matters.
  }
}
