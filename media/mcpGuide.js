/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The Claude Code guide page (src/mcpGuidePanel.ts). It draws what the host
// sends and nothing else: it never holds the token. A copy button sends the id
// of a value and the host copies it; "show" asks the host for the header, and
// the page hides it again after the time the host names. Every text is written
// with textContent, never as HTML.
//
// The pure helpers at the top are exposed for Node-based unit tests; the part
// that touches the page runs only inside a real webview (guarded by
// `typeof document !== "undefined"`), like media/tooltip.js.

/** The tab to select after a key from tab `index` of `count`; the same index for any other key. */
function tabAfterKey(key, index, count) {
  if (count <= 0) {
    return -1;
  }
  if (key === "ArrowRight") {
    return (index + 1) % count;
  }
  if (key === "ArrowLeft") {
    return (index - 1 + count) % count;
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return count - 1;
  }
  return index;
}

/** The label a copy button reads aloud and shows as its tooltip. */
function copyLabel(label) {
  return label ? `Copy ${label.toLowerCase()}` : "Copy";
}

if (typeof document !== "undefined") {
  const vscode = acquireVsCodeApi();
  const root = document.getElementById("guide");
  const COPIED_MS = 1400;

  /** What the page shows now: the data, the selected tab, and the reveal timer. */
  const view = { data: null, tab: 0, revealTimer: 0 };
  /** The elements that hold the masked header, so a shown one can be put back. */
  const secretNodes = [];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function iconButton(icon, label, onClick) {
    const button = el("button", "guide-btn");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.dataset.tooltip = label;
    button.appendChild(el("span", `codicon codicon-${icon}`));
    button.addEventListener("click", onClick);
    return button;
  }

  function copyButton(id, label) {
    const button = iconButton("copy", copyLabel(label), () => vscode.postMessage({ type: "copy", id }));
    button.dataset.copyId = id;
    return button;
  }

  function buildField(field) {
    const row = el("div", "guide-field");
    row.appendChild(el("span", "guide-field-label", field.label));
    const value = el("span", "guide-field-value", field.shown);
    row.appendChild(value);
    const actions = el("span", "guide-field-actions");
    if (field.secret) {
      secretNodes.push({ node: value, masked: field.shown });
      actions.appendChild(iconButton("eye", "Show the header for 15 seconds", () => vscode.postMessage({ type: "reveal" })));
    }
    if (field.copy) {
      actions.appendChild(copyButton(field.copy, field.label));
    }
    row.appendChild(actions);
    return row;
  }

  function buildBlock(block) {
    const wrap = el("div", "guide-block");
    const code = el("pre", "guide-block-code", block.shown);
    code.setAttribute("tabindex", "0");
    wrap.appendChild(code);
    const actions = el("div", "guide-block-actions");
    actions.appendChild(copyButton(block.copy, block.copy === "json" ? "the JSON entry" : "the command"));
    wrap.appendChild(actions);
    return wrap;
  }

  /** A piece of code shown to explain, with no button: it is not meant to be copied. */
  function buildExample(example) {
    const wrap = el("div", "guide-example");
    if (example.label) {
      wrap.appendChild(el("p", "guide-example-label", example.label));
    }
    wrap.appendChild(el("pre", "guide-example-code", example.shown));
    return wrap;
  }

  function buildStep(step) {
    const item = el("li", "guide-step");
    const body = el("div", "guide-step-body");
    body.appendChild(el("span", "guide-step-text", step.text));
    if (step.example) {
      body.appendChild(buildExample(step.example));
    }
    item.appendChild(body);
    return item;
  }

  function buildMethod(method, index) {
    const panel = el("section", "guide-panel");
    panel.id = `guide-panel-${index}`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `guide-tab-${index}`);
    panel.hidden = index !== view.tab;
    panel.appendChild(el("p", "guide-summary", method.summary));
    const steps = el("ol", "guide-steps");
    method.steps.forEach((step) => steps.appendChild(buildStep(step)));
    panel.appendChild(steps);
    if (method.fields.length) {
      const fields = el("div", "guide-fields");
      method.fields.forEach((field) => fields.appendChild(buildField(field)));
      panel.appendChild(fields);
    }
    if (method.block) {
      panel.appendChild(buildBlock(method.block));
    }
    if (method.result) {
      panel.appendChild(buildExample(method.result));
    }
    if (method.note) {
      panel.appendChild(el("p", "guide-note", method.note));
    }
    return panel;
  }

  function selectTab(index) {
    view.tab = index;
    root.querySelectorAll(".guide-tab").forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    root.querySelectorAll(".guide-panel").forEach((panel, i) => {
      panel.hidden = i !== index;
    });
  }

  function buildTabs(methods) {
    const tabs = el("div", "guide-tabs");
    tabs.setAttribute("role", "tablist");
    methods.forEach((method, index) => {
      const tab = el("button", "guide-tab", method.title);
      tab.type = "button";
      tab.id = `guide-tab-${index}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", `guide-panel-${index}`);
      tab.addEventListener("click", () => selectTab(index));
      tab.addEventListener("keydown", (event) => {
        const next = tabAfterKey(event.key, index, methods.length);
        if (next !== index) {
          event.preventDefault();
          selectTab(next);
          root.querySelectorAll(".guide-tab")[next].focus();
        }
      });
      tabs.appendChild(tab);
    });
    return tabs;
  }

  function render(data) {
    view.data = data;
    secretNodes.length = 0;
    window.clearTimeout(view.revealTimer);
    root.replaceChildren();
    root.appendChild(el("h1", "guide-title", data.title));
    root.appendChild(el("p", "guide-intro", data.intro));
    root.appendChild(buildTabs(data.methods));
    data.methods.forEach((method, index) => root.appendChild(buildMethod(method, index)));
    root.appendChild(el("p", "guide-footer", data.footer));
    selectTab(Math.min(view.tab, data.methods.length - 1));
  }

  /** Puts the masked header back in every place that showed the real one. */
  function hideHeader() {
    secretNodes.forEach((entry) => {
      entry.node.textContent = entry.masked;
    });
  }

  function showHeader(header, ms) {
    secretNodes.forEach((entry) => {
      entry.node.textContent = header;
    });
    window.clearTimeout(view.revealTimer);
    view.revealTimer = window.setTimeout(hideHeader, ms);
  }

  /** A short check mark on the button that was pressed. */
  function flashCopied(id) {
    root.querySelectorAll(`[data-copy-id="${id}"]`).forEach((button) => {
      const icon = button.firstElementChild;
      button.classList.add("copied");
      icon.className = "codicon codicon-check";
      window.setTimeout(() => {
        button.classList.remove("copied");
        icon.className = "codicon codicon-copy";
      }, COPIED_MS);
    });
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || typeof message.type !== "string") {
      return;
    }
    if (message.type === "guide") {
      render(message.data);
    } else if (message.type === "copied" && typeof message.id === "string") {
      flashCopied(message.id);
    } else if (message.type === "revealed" && typeof message.header === "string") {
      showHeader(message.header, Number(message.ms) || 15000);
    }
  });

  vscode.postMessage({ type: "ready" });
}

// Exposes the pure helpers to Node-based unit tests. This branch never runs in
// a browser, where `module` is undefined.
if (typeof module !== "undefined" && module.exports) {
  module.exports = { tabAfterKey, copyLabel };
}
