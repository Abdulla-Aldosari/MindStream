/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import { defineTool } from "./toolKit";
import { receiptCheck } from "./writeReceipt";

export const addCategory = defineTool({
  name: "add_category",
  title: "Add a category",
  description:
    "Creates a category, for example one for 'verify by hand' notes. Check list_types_and_categories first. Names are unique ignoring case; a name in use is refused with the id of the existing category, which you can use.",
  properties: { label: { type: "string", description: "The category's name, at most 80 characters." } },
  required: ["label"],
  kind: "write",
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const category = notes.addCategory(args.label, { checkReceipt: receiptCheck("add_category", folder, reply) });
    return { id: category.id, label: category.label };
  },
});

export const addType = defineTool({
  name: "add_type",
  title: "Add a type",
  description:
    "Creates a note type. Check list_types_and_categories first. Names are unique ignoring case; a name in use is refused with the id of the existing type, which you can use.",
  properties: {
    label: { type: "string", description: "The type's name, at most 80 characters." },
    icon: { type: "string", description: "A codicon name, such as bug." },
  },
  required: ["label"],
  kind: "write",
  replyBudget: "met",
  run: (args, { notes, folder }, reply) => {
    const type = notes.addType(args.label, args.icon, { checkReceipt: receiptCheck("add_type", folder, reply) });
    return { id: type.id, label: type.label, ...(type.icon ? { icon: type.icon } : {}) };
  },
});
