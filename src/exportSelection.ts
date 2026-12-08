/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { MindStreamItem, MindStreamStatus } from "./models";

/**
 * What the user chose to export. `typeIds` and `categoryIds` left out mean "any";
 * `statuses` is always explicit, and an empty list matches no note.
 */
export interface ExportFilter {
  statuses: readonly MindStreamStatus[];
  typeIds?: readonly string[];
  categoryIds?: readonly string[];
  includeArchived: boolean;
}

/** The notes that match the filter, in their original order. */
export function filterNotes(notes: readonly MindStreamItem[], filter: ExportFilter): MindStreamItem[] {
  return notes.filter(
    (note) =>
      (filter.includeArchived || !note.archived) &&
      filter.statuses.includes(note.status) &&
      (!filter.typeIds || filter.typeIds.includes(note.typeId)) &&
      (!filter.categoryIds || filter.categoryIds.includes(note.categoryId))
  );
}
