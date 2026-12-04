/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The length counter next to a text field (rules live in media/fieldLimit.js).
// A field carries its limit in `data-max-length` and has no `maxlength`, so
// pasted text is never cut. Typing updates the counter by itself (the `input`
// event); code that sets `.value` calls `refreshLimit()`, because that fires no
// event. A field over its limit is `aria-invalid`, and the form refuses Save.

import { $ } from "./core.js";

const entries = new Map();

function render(entry) {
  const shown = FieldLimit.describe(entry.field.value, entry.max);
  entry.counter.hidden = !shown.visible;
  // The text is written only while visible, so a screen reader hears nothing for a hidden counter.
  entry.counter.textContent = shown.visible ? shown.text : "";
  entry.counter.classList.toggle("over", shown.over);
  entry.field.setAttribute("aria-invalid", String(shown.over));
}

// Starts counting the field `fieldId` into the element `counterId`.
export function bindLimitCounter(fieldId, counterId) {
  const field = $(fieldId);
  const entry = { field, counter: $(counterId), max: FieldLimit.parseMax(field.dataset.maxLength) };
  entries.set(fieldId, entry);
  field.addEventListener("input", () => render(entry));
  render(entry);
}

// Redraws the counter after the field's value was set by code.
export function refreshLimit(fieldId) {
  const entry = entries.get(fieldId);
  if (entry) {
    render(entry);
  }
}

// True when the field's text is longer than its limit.
export function isOverLimit(fieldId) {
  const entry = entries.get(fieldId);
  return !!entry && FieldLimit.isOver(entry.field.value, entry.max);
}
