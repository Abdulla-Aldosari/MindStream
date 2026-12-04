/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The length counter of a text field. A field has no `maxlength`: the browser
// would cut a pasted text without a word, and the text would be saved short.
// Instead the counter appears near the limit, turns to an error over it, and
// the form refuses Save until the text is shortened. Nothing is ever removed.
// Side-effect-free (no DOM, no acquireVsCodeApi), so it is loaded as a global
// before sidebar.js and required directly by Mocha tests.

const FieldLimit = (() => {
  /** The counter shows from this share of the limit (80%). */
  const SHOW_FROM = 0.8;

  /** The limit written in a `data-max-length` attribute, or 0 when it is missing or not a positive whole number. */
  function parseMax(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  /** The length that counts against the limit: the value as the host reads it (characters, not bytes). */
  function lengthOf(value) {
    return String(value == null ? "" : value).length;
  }

  /** True when `value` is longer than `max`. A missing limit (0) is never exceeded. */
  function isOver(value, max) {
    return max > 0 && lengthOf(value) > max;
  }

  /** True when the counter should be visible: from 80% of the limit, and always over it. */
  function shouldShow(value, max) {
    return max > 0 && lengthOf(value) >= Math.ceil(max * SHOW_FROM);
  }

  /** The counter text, such as `1,234 / 300`, with thousands separators. */
  function counterText(value, max) {
    return `${lengthOf(value).toLocaleString("en-US")} / ${max.toLocaleString("en-US")}`;
  }

  /**
   * What the counter of one field shows: `{ visible, text, over }`. `over` is
   * what makes the counter an error and the field invalid.
   */
  function describe(value, max) {
    return { visible: shouldShow(value, max), text: max > 0 ? counterText(value, max) : "", over: isOver(value, max) };
  }

  return { parseMax, lengthOf, isOver, shouldShow, counterText, describe };
})();

// Exposes the helpers to Node-based unit tests. This branch never runs in the
// real webview, where `module` is undefined.
if (typeof module !== "undefined" && module.exports) {
  module.exports = FieldLimit;
}
