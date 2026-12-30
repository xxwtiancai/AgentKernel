/** @import { DeskTask, DeskView, DeskTransport, DeskSnapshot, DeskAction } from "../agentkernel/workbench.js" */

/** @param {string} tag @param {string} [style] @param {string} [text] */
function node(tag, style, text) {
  const item = document.createElement(tag);
  if (style) item.className = style;
  if (text !== undefined) item.textContent = text;
  return item;
}

const actions = { approve: "Approve", reject: "Request changes", handoff: "Hand off",
  run: "Run task", retry: "Retry", cancel: "Cancel" };

/** @param {string} title @param {string} style @param {() => void} run */
function button(title, style, run) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = style;
  item.textContent = title;
  item.addEventListener("click", run);
  return item;
}

/** @param {DeskTask} task */
function badge(task) {
  const value = task.actions.includes("approve") ? "Review" : task.status.replaceAll("_", " ");
  const tone = task.actions.includes("approve") ? "review" :
    ["done", "succeeded", "completed"].includes(task.status) ? "success" :
    ["failed", "cancelled"].includes(task.status) ? "error" : "wait";
  return node("span", "status " + tone, value);
}

/** @param {string} diff */
function changes(diff) {
  const panel = node("section", "patch");
  const cap = node("div", "patch-title");
  const lines = diff.trimEnd().split("\n");
  const body = node("pre");
  let added = 0, deleted = 0;
  for (const line of lines) {
    const addition = line.startsWith("+") && !line.startsWith("+++");
    const removal = line.startsWith("-") && !line.startsWith("---");
    if (addition) added++;
    if (removal) deleted++;
    body.append(node("span", addition ? "add" : removal ? "remove" : "", line || " "));
  }
  cap.append(node("span", "", "Proposed changes"), node("span", "numbers", "+" + added + "  −" + deleted));
  panel.append(cap, body);
  return panel;
}

/** @param {string} label @param {string} style @param {readonly (readonly [string,string])[]} items
 * @param {string} selected @param {(name:string) => void} change */
function picker(label, style, items, selected, change) {
  const control = document.createElement("select");
  control.className = style;
  control.setAttribute("aria-label", label);
  for (const [key, text] of items) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = text;
    control.append(option);
  }
  control.value = selected;
  control.addEventListener("change", () => change(control.value));
  return control;
}

/** @param {DeskTask} task */
function group(task) {
  if (task.actions.includes("approve")) return "review";
  if (["succeeded", "completed", "done"].includes(task.status)) return "done";
  if (["failed", "cancelled"].includes(task.status)) return "stopped";
  return task.status;
}

/** @param {HTMLElement} element @param {DeskTransport} transport @returns {DeskView} */
export function mountWorkbench(element, transport) {
  const root = element.attachShadow({ mode: "open" });
  const styles = document.createElement("link");
  styles.href = new URL("./styles.css", import.meta.url).href;
  styles.rel = "stylesheet";
  const app = node("main");
  const alert = node("div", "notice");
  alert.setAttribute("role", "status");
  root.append(styles, app, alert);
  let closed = false, pending = false, online = false, history = false, serial = 0;
  let focused = "";
  const workspaces = [...(transport.workspaces ?? [])];
  if (new Set(workspaces).size !== workspaces.length || workspaces.some(name => !name.trim())) {
    throw new TypeError("Expected distinct workspace names");
  }
  let workspace = workspaces[0], filter = "all";
  /** @type {Map<string,number>} */
  const latest = new Map();
  /** @param {string} name */
  function switchTo(name) {
    if (closed || pending || !workspaces.includes(name) || workspace === name) return;
    workspace = name;
    focused = "";
    history = online = false;
    filter = "all";
    current = undefined;
    alert.textContent = "";
    delete app.dataset.workspace;
    delete app.dataset.revision;
    render();
    void refresh();
  }

  function workspacePicker() {
    const select = picker("Workspace", "workspace", workspaces.map(name => [name, name]), workspace, switchTo);
    select.disabled = pending;
    return select;
  }

  /** @type {DeskSnapshot | undefined} */
  let current;
  /** @param {string} id */
  function focus(id) {
    if (closed || pending || !current?.tasks.some(t => t.id === id)) return;
    if (filter !== "all" && !current.tasks.some(t => t.id === id && group(t) === filter)) filter = "all";
    focused = id;
    history = false;
    render();
  }
  /** @param {DeskAction} action @param {DeskSnapshot} view @param {string} task */
  async function send(action, view, task) {
    if (current !== view || focused !== task || pending || closed || !online) return;
    const command = { key: crypto.randomUUID(), revision: current.revision, id: focused, action };
    pending = true;
    alert.textContent = "";
    render();
    let trouble = false;
    try {
      await transport.act(command, view.workspace);
    } catch {
      trouble = true;
    } finally {
      pending = false;
      await refresh();
    }
    if (trouble && online) alert.textContent = "Action unconfirmed. Check the updated activity before trying again.";
  }
  async function refresh() {
    if (closed || pending) return;
    const check = ++serial;
    try {
      const snapshot = await transport.read(workspace);
      if (closed || pending || check !== serial) return;
      if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
          (workspace !== undefined && snapshot.workspace !== workspace) ||
          snapshot.revision < (latest.get(snapshot.workspace) ?? 0) ||
          (current && current.workspace !== snapshot.workspace)) {
        throw new Error("Outdated board");
      }
      current = snapshot;
      latest.set(snapshot.workspace, snapshot.revision);
      online = true;
      alert.textContent = "";
    } catch {
      if (closed || pending || check !== serial) return;
      online = false;
      alert.textContent = "Offline. Actions are paused until the workspace is current.";
    }
    render();
  }

  function render() {
    if (closed) return;
    const board = current;
    const nav = node("nav");
    const brand = node("div", "brand");
    brand.append(node("span", "mark", "Λ"), node("strong", "", "AgentKernel"), node("span", "title", "Workbench"));
    const state = node("div", "sync");
    state.append(node("span", online ? "connected" : "", online ? "Connected" : "Offline"),
      button("Refresh", "link", refresh));
    nav.append(brand, state);
    app.replaceChildren(nav);
    if (!board) {
      if (workspaces.length > 1) app.append(workspacePicker());
      return;
    }
    app.dataset.workspace = board.workspace;
    app.dataset.revision = String(board.revision);
    const header = node("header");
    const heading = node("div");
    heading.append(workspaces.length > 1 ? workspacePicker() : node("div", "breadcrumb", board.workspace), node("h1", "", "Release review"));
    const done = board.tasks.filter(t => ["succeeded", "completed", "done"].includes(t.status)).length;
    const progress = node("div", "progress");
    const meter = document.createElement("progress");
    meter.max = Math.max(1, board.tasks.length);
    meter.value = done;
    meter.setAttribute("aria-label", "Completed tasks");
    progress.append(node("div", "", done + " of " + board.tasks.length + " complete"), meter);
    header.append(heading, progress);
    app.append(header);
    const selected = board.tasks.find(t => t.id === focused) ??
      board.tasks.find(t => t.actions.includes("approve")) ?? board.tasks[0];
    if (!selected) {
      app.append(node("p", "empty", "No tasks in this workspace."));
      return;
    }
    focused = selected.id;
    const grid = node("div", "columns");
    const list = node("section", "card tasks");
    const caption = node("div", "section-title");
    const groups = [["all", "All tasks"], ["ready", "Ready"], ["review", "For review"],
      ["blocked", "Blocked"], ["waiting", "Waiting"], ["done", "Completed"], ["stopped", "Stopped"]];
    /** @returns {DeskTask[]} */
    const visible = () => board.tasks.filter(t => filter === "all" || group(t) === filter);
    if (filter !== "all" && filter !== group(selected)) filter = "all";
    const filters = picker("Filter tasks", "filter", groups.flatMap(([key, text]) => {
      const count = board.tasks.filter(t => key === "all" || key === group(t)).length;
      return count ? [/** @type {[string, string]} */ ([key, text + " (" + count + ")"])] : [];
    }), filter, value => {
      if (closed || current !== board || pending) return;
      filter = value;
      const matching = visible();
      if (!matching.some(t => t.id === focused) && matching.length) focus(matching[0].id);
      else render();
    });
    filters.disabled = pending;
    caption.append(node("h2", "", "Tasks"), filters);
    list.append(caption);
    for (const [index, task] of board.tasks.entries()) {
      if (filter !== "all" && group(task) !== filter) continue;
      const card = button("", "task", () => focus(task.id));
      card.dataset.task = task.id;
      card.setAttribute("aria-pressed", String(task.id === focused));
      const body = node("span", "description");
      body.append(node("strong", "", task.title), node("span", "muted", task.owner));
      card.append(node("span", "index", String(index + 1).padStart(2, "0")), body, badge(task));
      list.append(card);
    }
    const detail = node("section", "card detail");
    const controls = node("div", "section-title");
    const tabs = node("div", "tabs");
    for (const [name, value] of /** @type {const} */ ([["Overview", false], ["Activity", true]])) {
      const tab = button(name, "", () => { history = value; render(); });
      tab.setAttribute("aria-pressed", String(value === history));
      tabs.append(tab);
    }
    controls.append(tabs, node("span", "revision", "Rev " + board.revision));
    const body = node("div", "content");
    const title = node("h2", "heading", selected.title);
    body.append(title);
    if (history) {
      const items = board.history.filter(item => item.task === selected.id);
      const trail = node("ol", "trail");
      for (const entry of items) trail.append(node("li", "", entry.text));
      body.append(items.length ? trail : node("p", "muted", "No activity for this task yet."));
    } else {
      body.append(node("p", "note", selected.detail));
      const dependencies = node("div", "after");
      for (const id of selected.after) {
        const prior = board.tasks.find(t => t.id === id);
        if (prior) dependencies.append(button(prior.title, "link", () => { filter = "all"; focus(id); }));
      }
      if (dependencies.childElementCount) {
        dependencies.prepend(node("span", "muted", "Depends on"));
        body.append(dependencies);
      }
      if (selected.diff) body.append(changes(selected.diff));
    }
    const bar = node("div", "actions");
    for (const action of selected.actions) {
      if (!Object.hasOwn(actions, action)) continue;
      const item = button(actions[action], ["approve", "retry", "run"].includes(action) ? "primary" : "secondary",
        () => send(action, board, selected.id));
      item.disabled = pending || !online;
      item.dataset.action = action;
      bar.append(item);
    }
    detail.append(controls, body);
    if (bar.childElementCount) detail.append(bar);
    grid.append(list, detail);
    app.append(grid);
  }
  void refresh();
  return { refresh, focus, close() { closed = true; root.replaceChildren(); } };
}
