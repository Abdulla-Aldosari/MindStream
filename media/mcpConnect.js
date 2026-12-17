/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

// The connect page (src/mcpConnectPanel.ts): a list of the clients and a page
// for each. It draws what the host sends and nothing else: it never holds the
// token. A copy button sends the id of a value and the host copies it; the eye
// button asks the host for the header, and the page hides it again after the
// time the host names. Every text is written with textContent, never as HTML.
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

/** What a block's copy button is called, by what it copies. */
function blockLabel(copyId) {
  const names = { command: "the command", entry: "the entry", file: "the whole file", prompt: "the prompt" };
  return names[copyId] || "the text";
}

/** The class of the status strip for a state sent by the host; the running look for any unknown state. */
function stripClass(state) {
  return state === "blocked" || state === "checking" || state === "starting" || state === "disabled" ? `strip-${state}` : "strip-running";
}

/** The icon classes of the strip: a spinner while the port is being checked, a dot otherwise. */
function stripIcon(state) {
  return state === "checking" ? "codicon codicon-loading codicon-modifier-spin guide-strip-dot" : "codicon codicon-circle-filled guide-strip-dot";
}

/** Whether a copy button needs the server to be ready: every one does, except the ones that copy no secret. */
function needsToken(copyId) {
  return copyId === "header" || copyId === "command" || copyId === "entry" || copyId === "file";
}

/** The reason a disabled button gives, for the tooltip; empty when it is not disabled. `state` is the strip's state. */
function disabledReason(ready, copyId, state) {
  if (ready || !needsToken(copyId)) {
    return "";
  }
  return state === "disabled" ? "The MCP server is turned off: turn on mindstream.mcp.enabled to copy this" : "MindStream is not ready yet: nothing to copy until it starts";
}

/** Why a typed reply budget is not sent, or an empty text when it is a whole number from `min` to `max`. The host checks it again. */
function budgetInputProblem(text, min, max) {
  const value = Number(String(text).trim());
  if (String(text).trim() === "" || !Number.isInteger(value) || value < min || value > max) {
    return `Enter a whole number from ${min} to ${max}.`;
  }
  return "";
}

if (typeof document !== "undefined") {
  const vscode = acquireVsCodeApi();
  const root = document.getElementById("guide");
  const COPIED_MS = 1400;
  const EYE_LABEL = "Show the header for 15 seconds";

  /** What the page shows now: the list or a client, the selected tab, the strip, and the reveal timer. */
  const view = { screen: "list", guide: null, tab: 0, status: null, ready: false, revealTimer: 0 };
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

  /** A text button of the footer or the back button: a visible word, not only an icon. */
  function textButton(icon, label, onClick) {
    const button = el("button", "guide-text-btn");
    button.type = "button";
    button.appendChild(el("span", `codicon codicon-${icon}`));
    button.appendChild(el("span", "", label));
    button.addEventListener("click", onClick);
    return button;
  }

  /** The state of the strip the host sent last, or an empty text before the first one. */
  function stripState() {
    return view.status ? view.status.state : "";
  }

  /** Puts a button in the state the readiness says: enabled with its label, or disabled with the reason as its tooltip. */
  function applyReason(button, reason, label) {
    button.disabled = reason !== "";
    button.dataset.tooltip = reason || label;
    button.setAttribute("aria-label", reason || label);
  }

  function copyButton(clientId, copyId, label) {
    const button = iconButton("copy", copyLabel(label), () => vscode.postMessage({ type: "copy", client: clientId, id: copyId }));
    button.dataset.copyId = copyId;
    button.dataset.label = copyLabel(label);
    applyReason(button, disabledReason(view.ready, copyId, stripState()), button.dataset.label);
    return button;
  }

  /** Moves the keyboard focus to the title of the page that was just drawn. */
  function focusTitle() {
    const title = root.querySelector(".guide-title");
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
  }

  function buildStrip() {
    const strip = el("p", `guide-strip ${stripClass(stripState())}`);
    strip.setAttribute("role", "status");
    strip.appendChild(el("span", stripIcon(stripState())));
    strip.appendChild(el("span", "guide-strip-text", view.status ? view.status.message : ""));
    if (stripState() === "disabled") {
      const open = textButton("settings-gear", "Open setting", () => vscode.postMessage({ type: "openSettings" }));
      open.classList.add("guide-strip-action");
      open.dataset.action = "open-setting";
      strip.appendChild(open);
    }
    return strip;
  }

  function buildFooter() {
    const footer = el("div", "guide-footer-buttons");
    const rules = textButton("copy", "Copy agent rules", () => vscode.postMessage({ type: "copyRules" }));
    rules.dataset.copyId = "rules";
    footer.appendChild(rules);
    footer.appendChild(textButton("refresh", "Regenerate MCP token", () => vscode.postMessage({ type: "regenerate" })));
    return footer;
  }

  /** The values of mindstream.mcp.replyBudget that are ignored, one line each; nothing when there are none. */
  function buildNotices(notices) {
    const box = el("div", "guide-notices");
    box.setAttribute("role", "status");
    (Array.isArray(notices) ? notices : []).forEach((notice) => {
      const line = el("p", "guide-notice");
      line.appendChild(el("span", "codicon codicon-warning"));
      line.appendChild(el("span", "", String(notice)));
      box.appendChild(line);
    });
    return box;
  }

  /** The reply budget of the client: what applies, a field to change it (above the client's own only after the host's confirmation), and a reset of this client's key. */
  function buildBudget(budget, clientId) {
    const section = el("section", "guide-budget");
    const titleId = `budget-title-${clientId}`;
    const title = el("h2", "guide-budget-title", "Reply budget");
    title.id = titleId;
    section.setAttribute("aria-labelledby", titleId);
    section.appendChild(title);
    section.appendChild(el("p", "guide-budget-text", budget.text));
    const row = el("div", "guide-budget-row");
    const input = el("input", "guide-budget-input");
    input.type = "number";
    input.min = String(budget.min);
    input.max = String(budget.max);
    input.step = "1";
    input.value = String(budget.bytes);
    input.setAttribute("aria-label", `Reply budget in bytes, from ${budget.min} to ${budget.max}`);
    const error = el("p", "guide-budget-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const save = textButton("save", "Save budget", () => {
      const problem = budgetInputProblem(input.value, budget.min, budget.max);
      error.textContent = problem;
      error.hidden = problem === "";
      if (problem === "") {
        vscode.postMessage({ type: "setBudget", client: clientId, value: Number(input.value.trim()) });
      }
    });
    save.dataset.action = "save-budget";
    const reset = textButton("discard", "Use its own budget", () => vscode.postMessage({ type: "resetBudget", client: clientId }));
    reset.dataset.action = "reset-budget";
    reset.disabled = budget.set !== true;
    row.appendChild(input);
    row.appendChild(save);
    row.appendChild(reset);
    section.appendChild(row);
    section.appendChild(error);
    return section;
  }

  function renderList(clients, notices) {
    secretNodes.length = 0;
    root.replaceChildren();
    root.appendChild(el("h1", "guide-title", "Connect an AI agent"));
    root.appendChild(el("p", "guide-intro", "Pick the agent you use. MindStream shows how to set it up and gives you the values to copy."));
    root.appendChild(buildStrip());
    root.appendChild(buildNotices(notices));
    const list = el("ul", "guide-clients");
    clients.forEach((client) => {
      const item = el("li");
      const row = el("button", "guide-client");
      row.type = "button";
      row.dataset.client = client.id;
      row.appendChild(el("span", "guide-client-name", client.label));
      row.appendChild(el("span", "guide-client-note", client.description));
      row.appendChild(el("span", "codicon codicon-chevron-right"));
      row.addEventListener("click", () => vscode.postMessage({ type: "open", client: client.id }));
      item.appendChild(row);
      list.appendChild(item);
    });
    root.appendChild(list);
    root.appendChild(buildFooter());
    focusTitle();
  }

  function buildField(field, clientId) {
    const row = el("div", "guide-field");
    row.appendChild(el("span", "guide-field-label", field.label));
    const value = el("span", "guide-field-value", field.shown);
    row.appendChild(value);
    const actions = el("span", "guide-field-actions");
    if (field.secret) {
      secretNodes.push({ node: value, masked: field.shown });
      const eye = iconButton("eye", EYE_LABEL, () => vscode.postMessage({ type: "reveal", client: clientId }));
      eye.dataset.reveal = "header";
      eye.dataset.label = EYE_LABEL;
      applyReason(eye, disabledReason(view.ready, "header", stripState()), EYE_LABEL);
      actions.appendChild(eye);
    }
    if (field.copy) {
      actions.appendChild(copyButton(clientId, field.copy, field.label));
    }
    row.appendChild(actions);
    return row;
  }

  function buildBlock(block, clientId) {
    const wrap = el("div", "guide-block");
    const code = el("pre", "guide-block-code", block.shown);
    code.setAttribute("tabindex", "0");
    wrap.appendChild(code);
    const actions = el("div", "guide-block-actions");
    actions.appendChild(copyButton(clientId, block.copy, blockLabel(block.copy)));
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

  function buildMethod(method, index, clientId) {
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
      method.fields.forEach((field) => fields.appendChild(buildField(field, clientId)));
      panel.appendChild(fields);
    }
    if (method.block) {
      panel.appendChild(buildBlock(method.block, clientId));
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

  function renderClient(guide, budget, notices) {
    secretNodes.length = 0;
    window.clearTimeout(view.revealTimer);
    root.replaceChildren();
    const bar = el("div", "guide-bar");
    bar.appendChild(textButton("arrow-left", "Back", () => vscode.postMessage({ type: "back" })));
    root.appendChild(bar);
    root.appendChild(el("h1", "guide-title", guide.label));
    root.appendChild(buildNotices(notices));
    // Tabs only when the client has more than one way.
    if (guide.methods.length > 1) {
      root.appendChild(buildTabs(guide.methods));
    }
    guide.methods.forEach((method, index) => root.appendChild(buildMethod(method, index, guide.id)));
    if (budget) {
      root.appendChild(buildBudget(budget, guide.id));
    }
    root.appendChild(
      el(
        "p",
        "guide-footer",
        "The token is a password for the notes of this computer. MindStream shows it hidden and never writes it into a file of your project. A VS Code window with your project folder must stay open."
      )
    );
    selectTab(Math.min(view.tab, guide.methods.length - 1));
    focusTitle();
  }

  /** Draws the screen the host named, keeping the tab only while the same client stays open. */
  function render(screen, message) {
    if (screen === "client") {
      const guide = message.guide;
      view.tab = view.guide && view.guide.id === guide.id ? view.tab : 0;
      view.guide = guide;
      view.screen = "client";
      renderClient(guide, message.budget, message.notices);
    } else {
      view.guide = null;
      view.screen = "list";
      renderList(message.clients, message.notices);
    }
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

  /**
   * Shows a new status without drawing the page again, so a selection, the
   * focus, the selected tab, and a shown header all stay: the strip is replaced
   * (it is the only thing that changed), and the buttons that copy a secret are
   * enabled or disabled where they are.
   */
  function applyStatus() {
    const strip = root.querySelector(".guide-strip");
    if (strip) {
      strip.replaceWith(buildStrip());
    }
    root.querySelectorAll("[data-copy-id], [data-reveal]").forEach((button) => {
      if (!button.dataset.label) {
        return;
      }
      applyReason(button, disabledReason(view.ready, button.dataset.copyId || button.dataset.reveal, stripState()), button.dataset.label);
    });
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || typeof message.type !== "string") {
      return;
    }
    if (message.type === "status" && message.status) {
      view.status = message.status;
      view.ready = message.ready === true;
      applyStatus();
    } else if (message.type === "list" && Array.isArray(message.clients)) {
      render("list", message);
    } else if (message.type === "client" && message.guide) {
      render("client", message);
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
  module.exports = { tabAfterKey, copyLabel, blockLabel, stripClass, stripIcon, needsToken, disabledReason, budgetInputProblem };
}
