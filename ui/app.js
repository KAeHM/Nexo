"use strict";
const api = window.nexo,
  root = document.querySelector("#root"),
  overlay = document.querySelector("#overlays");
const state = {
  db: null,
  view: "all",
  project: "",
  group: "",
  layout: "board",
  hubSlice: null,
  hubDays: 30,
  expanded: new Set(["demo"]),
  query: "",
  priority: "",
  hideDemo: false,
  dialog: null,
  issue: "",
  issueEvents: [],
  issueOrder: [],
  activityError: "",
  activitySource: { workspace: "all", issue: "all" },
  detailTab: "summary",
  status: null,
  dragging: false,
  nav: false,
};
const bucketNames = {
  backlog: "Backlog",
  active: "Em andamento",
  review: "Em revisão",
  done: "Concluído",
};
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const sanitizeColor = (c) =>
  ["purple", "teal", "blue", "amber", "rose"].includes(c) ? c : "purple";
const proj = (id) => state.db.projects.find((p) => p.id === id),
  grp = (id) => state.db.groups.find((g) => g.id === id),
  card = (id) => state.db.cards.find((c) => c.id === id);
const stageOf = (c) => grp(c.group).stages.find((s) => s.id === c.stage);
const projectOf = (c) => proj(grp(c.group).project);
const needsMe = (c) => c.needsUserAction === true;
const pendingText = (c) => c.pendingAction || (c.chatState?.phase === "question" && c.chatState.detail) || "Ação ainda sem descrição.";
const contextAttrs = (kind, id, stage = "") =>
  `data-context="${kind}" data-context-id="${esc(id)}"${stage ? ' data-context-stage="' + esc(stage) + '"' : ""}`;
const actionContexts = { detail: "card", "group-nav": "group", "project-nav": "project", "hub-stage": "stage" };
const action = (fn, id = "", v = "") =>
  'data-do="' +
  esc(fn) +
  '" data-id="' +
  esc(id) +
  '" data-val="' +
  esc(v) +
  '"' + (actionContexts[fn] ? " " + contextAttrs(actionContexts[fn], id, v) : "");
const btn = (fn, text, style = "", id = "", v = "") =>
  '<button type="button" class="' +
  style +
  '" ' +
  action(fn, id, v) +
  ">" +
  text +
  "</button>";
const ib = (fn, ic, label, id = "", v = "") =>
  '<button type="button" class="icon-btn" title="' +
  esc(label) +
  '" aria-label="' +
  esc(label) +
  '" ' +
  action(fn, id, v) +
  ">" +
  icon(ic) +
  "</button>";
const key = (x) => "<kbd>" + x + "</kbd>";
const pIcon = (p, small = false) =>
  '<span class="picon ' +
  sanitizeColor(p.color) +
  (small ? " small" : "") +
  '">' +
  icon(p.icon, small ? 13 : 15) +
  "</span>";
const statusIcon = (b) =>
  '<span class="stage-icon ' +
  b +
  '">' +
  (b === "done" ? icon("check", 10) : "") +
  "</span>";
const empty = (title, body = "") =>
  '<div class="empty">' +
  icon("inbox", 25) +
  "<strong>" +
  esc(title) +
  "</strong><span>" +
  esc(body) +
  "</span></div>";
const titles = {
  all: "Todas as tarefas",
  review: "Precisa de mim",
  activity: "Atividade",
  groups: "Grupos",
  archive: "Arquivados",
};
const title = () =>
  state.view === "groups"
    ? "Grupos"
    : state.group
      ? grp(state.group)?.name
      : state.project
        ? proj(state.project)?.name
        : titles[state.view];
const plural = (n, s, p) => n + " " + (n === 1 ? s : p);
function toast(msg) {
  const box = document.querySelector("#toast");
  box.textContent = msg;
  box.classList.add("on");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => box.classList.remove("on"), 4400);
}
function visible() {
  return state.db.cards.filter(
    (c) =>
      hubMatches(c, state.hubSlice) &&
      (!state.group || c.group === state.group) &&
      (!state.project || projectOf(c).id === state.project) &&
      (state.view !== "review" || needsMe(c)) &&
      (!state.priority || c.priority === state.priority) &&
      (!state.hideDemo || !c.demo) &&
      (!state.query ||
        [c.title, c.id, c.body, ...c.tags, projectOf(c).name]
          .join(" ")
          .toLocaleLowerCase()
          .includes(state.query.toLocaleLowerCase())),
  );
}
function columns() {
  return grp(state.group).stages.map((s) => ({
    ...s,
    match: (c) => c.stage === s.id,
  }));
}
function navigate(view, project = "", group = "") {
  state.issue = "";
  state.hubSlice = null;
  state.view = view;
  state.project = project;
  state.group = group;
  state.nav = false;
  state.query = "";
  state.priority = "";
  if (project) state.expanded.add(project);
  state.dialog = null;
  render();
}
function navItem(view, ic, label, count = "") {
  return btn(
    "nav",
    icon(ic, 17) +
      "<span>" +
      label +
      "</span>" +
      (count !== "" ? "<small>" + count + "</small>" : ""),
    "nav-item " + (!state.project && view === state.view ? "selected" : ""),
    view,
  );
}
function side() {
  const d = state.db;
  return (
    '<aside class="sidebar ' +
    (state.nav ? "open" : "") +
    '"><div class="brand"><img src="./icon.png" alt=""><strong>Nexo</strong></div><div class="side-body"><div class="side-label">Workspace</div>' +
    navItem("all", "list", "Todas as tarefas") +
    navItem(
      "review",
      "inbox",
      "Precisa de mim",
      state.view === "review"
        ? visible().length
        : d.cards.filter((c) => needsMe(c) && (!state.hideDemo || !c.demo))
            .length,
    ) +
    navItem("activity", "pulse", "Atividade") +
    navItem("groups", "layers", "Grupos") +
    navItem("archive", "archive", "Arquivados") +
    '<div class="side-label projects-label">Projetos' +
    ib("project-form", "plus", "Criar projeto") +
    "</div>" +
    d.projects
      .map((p) => {
        const open = state.expanded.has(p.id);
        return (
          '<div class="project-line ' +
          (state.project === p.id && !state.group ? "chosen" : "") +
          '" ' + contextAttrs("project", p.id) + '>' +
          btn(
            "project-nav",
            pIcon(p) + "<span>" + esc(p.name) + "</span>",
            "project-nav",
            p.id,
          ) +
          btn("expand", icon(open ? "down" : "chevron", 13), "expand", p.id) +
          "</div>" +
          (open
            ? '<div class="groups">' +
              d.groups
                .filter((g) => g.project === p.id)
                .map(
                  (g) =>
                    '<div class="group-line" ' + contextAttrs("group", g.id) + '>' +
                    btn(
                      "group-nav",
                      "<i></i><span>" + esc(g.name) + "</span>",
                      "group-nav " + (state.group === g.id ? "chosen" : ""),
                      g.id,
                    ) +
                    ib("group-form", "settings", "Configurar " + g.name, g.id) +
                    "</div>",
                )
                .join("") +
              "</div>"
            : "")
        );
      })
      .join("") +
    '</div><div class="side-bottom">' +
    btn(
      "integration",
      '<span class="terminal">' +
        icon("terminal", 17) +
        '</span><span><strong>Codex</strong><small><i class="online ' +
        (state.status?.cli ? "yes" : "") +
        '"></i>' +
        (state.status === null
          ? "Verificando…"
          : state.status.cli
            ? "CLI disponível"
            : "Configurar conexão") +
        "</small></span>" +
        icon("settings", 15),
      "connection",
    ) +
    '<div class="local">' +
    icon("box", 13) +
    "Workspace local</div></div></aside>"
  );
}
function topBar() {
  if (state.issue) {
    const c = card(state.issue),
      p = projectOf(c),
      g = grp(c.group),
      i = state.issueOrder.indexOf(c.id);
    const step = (n, ic, label) =>
      state.issueOrder[n]
        ? ib("other-issue", ic, label, state.issueOrder[n])
        : '<button class="icon-btn" disabled aria-label="' +
          label +
          '">' +
          icon(ic, 14) +
          "</button>";
    return (
      '<header class="top"><div class="crumb">' +
      ib("nav-toggle", "menu", "Navegação") +
      btn("issue-back", icon("left", 14) + "Voltar", "btn-plain") +
      "<em>/</em>" +
      pIcon(p, true) +
      "<b>" +
      esc(p.name) +
      "</b><em>/</em><span>" +
      esc(g.name) +
      "</span><em>/</em><b>" +
      esc(c.id) +
      '</b></div><div class="top-right"><div class="issue-paging"><small>' +
      (i + 1) +
      " / " +
      state.issueOrder.length +
      "</small>" +
      step(i - 1, "left", "Tarefa anterior") +
      step(i + 1, "chevron", "Próxima tarefa") +
      "</div>" +
      topActions() +
      "</div></header>"
    );
  }
  return (
    '<header class="top"><div class="crumb">' +
    ib("nav-toggle", "menu", "Navegação") +
    icon("grid", 15) +
    "<span>Workspace</span><em>/</em><b>" +
    esc(state.group ? proj(state.project).name : title()) +
    "</b>" +
    (state.group ? "<em>/</em><b>" + esc(title()) + "</b>" : "") +
    '</div><div class="top-right">' +
    topActions() +
    "</div></header>"
  );
}
function topActions() {
  return (
    btn(
      "search",
      icon("search", 14) + "<span>Buscar</span>" + key("Ctrl K"),
      "search-launch",
    ) +
    '<div class="window-btns">' +
    ib("window", "minus", "Minimizar", "min") +
    ib("window", "square", "Maximizar ou restaurar", "max") +
    ib("window", "x", "Fechar", "close") +
    "</div>"
  );
}
function hero() {
  const count = state.db.cards.filter(
    (c) =>
      (!state.group || c.group === state.group) &&
      (!state.project || projectOf(c).id === state.project) &&
      (state.view !== "review" || needsMe(c)) &&
      (!state.hideDemo || !c.demo),
  );
  const groups = state.db.groups.filter(
    (g) => !state.project || g.project === state.project,
  );
  let meta =
    state.view === "review"
        ? "Tarefas que você marcou com a bandeira de pendência"
        : state.group
          ? grp(state.group).notes
          : "";
  const metric = (ic, text) => "<span>" + icon(ic, 14) + esc(text) + "</span>";
  return (
    '<section class="hero"><div class="hero-art" aria-hidden="true"><div class="art-grid"></div><img src="./ribbon.png" alt=""></div><div class="hero-copy"><div class="eyebrow"><i></i>' +
    esc(
      state.group
        ? "Grupo de trabalho"
        : state.project
          ? "Projeto"
          : "Visão do workspace",
    ) +
    "</div><h1 " + (state.group ? contextAttrs("group", state.group) : "") + ">" +
    esc(title()) +
    '</h1><div class="metrics">' +
    (meta
      ? '<span class="hero-note" title="' +
        esc(meta) +
        '">' +
        esc(meta) +
        "</span>"
      : metric("cards", plural(count.length, "tarefa", "tarefas")) +
        (!state.project
          ? metric(
              "layers",
              plural(state.db.projects.length, "projeto", "projetos"),
            )
          : "") +
        metric("grid", plural(groups.length, "grupo", "grupos"))) +
    "</div></div></section>"
  );
}
function taskActions() {
  const filtered = !!(state.priority || state.hideDemo || state.query);
  return (
    '<span class="filter-control' +
    (filtered ? " is-filtered" : "") +
    '">' +
    ib("filters", "filter", filtered ? "Filtros ativos" : "Filtrar tarefas") +
    "</span>" +
    btn("card-form", icon("plus", 16) + "Nova tarefa", "btn primary")
  );
}
function toolbar() {
  const tabs = state.group
    ? '<div class="tabs">' +
      btn(
        "layout",
        icon("board", 15) + "Quadro",
        "tab " + (state.layout === "board" ? "active" : ""),
        "board",
      ) +
      btn(
        "layout",
        icon("list", 15) + "Lista",
        "tab " + (state.layout === "list" ? "active" : ""),
        "list",
      ) +
      "</div>"
    : '<h2 class="list-label">Tarefas</h2>';
  const manage = state.group
    ? ib(
        "group-form",
        "settings",
        "Configurar " + grp(state.group).name,
        state.group,
      )
    : ib("manage-groups", "layers", "Gerenciar grupos");
  return (
    '<div class="toolbar">' +
    tabs +
    '<div class="tool-actions">' +
    manage +
    taskActions() +
    "</div></div>"
  );
}
function priority(c) {
  const level = { Baixa: 1, Média: 2, Alta: 3 }[c.priority];
  return (
    '<span class="bars level' +
    level +
    '" title="Prioridade ' +
    esc(c.priority) +
    '" aria-label="Prioridade ' +
    esc(c.priority) +
    '"><i></i><i></i><i></i></span>'
  );
}
function tag(c) {
  return c.tags.map(labelPill).join("");
}
function chatBadge(c, detail = false) {
  const phase = c.job === "queued" ? "preparing" : c.chatState?.phase ||
    ({running:"working",finished:"done",error:"error"})[c.job] || (detail && c.thread ? "idle" : "");
  const label = {preparing:"Preparando envio",queued:"Na fila do Codex",working:"Codex em execução",
    open:"Rodada em aberto",approval:"Aguardando aprovação",input:"Aguardando resposta",question:"Pergunta no chat",
    done:"Rodada concluída",blocked:"Ação sem aprovação",error:"Falha no Codex",stopped:"Interrompida",idle:"Chat vinculado"}[phase];
  if (!label) return "";
  return `<span class="chat-badge" data-phase="${esc(phase)}" title="${esc(c.chatState?.detail || c.error || label)}"><i aria-hidden="true"></i>${esc(label)}</span>`;
}
function flagButton(c, compact = false) {
  const hint = c.needsUserAction
    ? "Desmarcar pendência para mim"
    : "Marcar como pendência para mim";
  return (
    '<button type="button" class="flag-control ' +
    (compact ? "board-flag" : "issue-flag") +
    '" aria-label="Pendência para mim" aria-pressed="' +
    String(c.needsUserAction) +
    '" title="' +
    hint +
    '" ' +
    action("set-flag", c.id, c.needsUserAction ? "off" : "on") +
    ">" +
    icon("flag", 14) +
    (compact ? "" : "Pendência para mim") +
    "</button>"
  );
}
function tile(c) {
  return (
    '<article class="card" draggable="true" data-id="' +
    esc(c.id) +
    '" ' + contextAttrs("card", c.id) + '><button class="card-open" ' +
    action("detail", c.id) +
    '><span class="card-head"><span class="card-id">' +
    esc(c.id) +
    "</span>" +
    priority(c) +
    "</span><strong>" +
    esc(c.title) +
    "</strong>" +
    (needsMe(c) ? '<span class="pending-excerpt">' + icon("flag",12) + esc(pendingText(c)) + '</span>' : "") +
    '<span class="tags">' +
    tag(c) +
    chatBadge(c) +
    "</span></button>" +
    flagButton(c, true) +
    "</article>"
  );
}
function board(cards) {
  return (
    '<div class="board">' +
    columns()
      .map((col) => {
        const subset = cards.filter(col.match);
        return (
          '<section class="lane lane-' +
          col.bucket +
          '" data-drop="' +
          esc(col.id) +
          '" ' + contextAttrs("stage", state.group, col.id) + '><div class="lane-title">' +
          statusIcon(col.bucket) +
          (col.manualEntry ? '<b title="Mover uma tarefa para esta etapa registra a sua aprovação">' : "<b>") +
          esc(col.name) +
          "</b><small>" +
          subset.length +
          "</small>" +
          (col.manualEntry ? "" : ib("add-stage", "plus", "Criar tarefa nesta coluna", col.id)) +
          '</div><div class="lane-cards">' +
          subset.map(tile).join("") +
          (subset.length
            ? ""
            : '<div class="empty-drop">Nenhuma tarefa</div>') +
          "</div>" +
          (col.manualEntry ? "" : btn(
            "add-stage",
            icon("plus", 13) + "Adicionar tarefa",
            "add-task",
            col.id,
          )) +
          "</section>"
        );
      })
      .join("") +
    "</div>"
  );
}
function list(cards) {
  const showGroup = !!state.project && !state.group;
  return (
    '<div class="list-view"><div class="table-head"><span>Tarefa</span><span>' +
    (showGroup ? "Grupo" : "Projeto") +
    "</span><span>Etapa</span><span>Prioridade</span></div>" +
    cards
      .map(
        (c) =>
          '<button class="table-row" ' +
          action("detail", c.id) +
          "><span class=\"list-ticket\"><small>" +
          esc(c.id) +
          "</small><b>" +
          esc(c.title) +
          "</b>" +
          chatBadge(c) +
          (c.needsUserAction
            ? '<span class="flag-mark" role="img" aria-label="Pendência para mim" title="Pendência para mim">' +
              icon("flag", 13) +
              "</span>"
            : "") +
          (needsMe(c) ? '<span class="pending-list-reason">' + esc(pendingText(c)) + '</span>' : "") +
          "</span><span>" +
          (showGroup
            ? esc(grp(c.group).name)
            : pIcon(projectOf(c), true) + esc(projectOf(c).name)) +
          "</span><span>" +
          statusIcon(stageOf(c).bucket) +
          esc(stageOf(c).name) +
          "</span><span>" +
          priority(c) +
          esc(c.priority) +
          "</span></button>",
      )
      .join("") +
    (cards.length
      ? ""
      : state.view === "review" &&
          !state.query &&
          !state.priority &&
          !state.hideDemo
        ? empty(
            "Nenhuma pendência para você",
            "Marque a bandeira de uma tarefa para vê-la aqui.",
          )
        : empty("Nenhuma tarefa encontrada")) +
    "</div>"
  );
}
function appliedFilters() {
  const labels = [
    state.query,
    state.priority,
    state.hideDemo ? "Exemplos ocultos" : "",
  ].filter(Boolean);
  return labels.length
    ? '<div class="applied">' +
        esc(labels.join(" · ")) +
        ib("clear", "x", "Limpar filtros") +
        "</div>"
    : "";
}
function renderMain() {
  if (state.project && !state.group) return hubPage();
  const cards = visible();
  return (
    toolbar() +
    appliedFilters() +
    (state.group && state.layout === "board" ? board(cards) : list(cards))
  );
}
function render() {
  const position = feedPosition();
  const previousFeed = root.querySelector("[data-feed-scroll]")?.dataset.feedScroll;
  closePicker();
  root.innerHTML =
    '<div class="shell">' +
    side() +
    "<main>" +
    topBar() +
    '<div class="content' +
    (state.issue
      ? " issue-content"
      : ["groups","archive","activity"].includes(state.view)
        ? " directory-content"
        : state.project && !state.group
          ? " hub-content"
          : "") +
    '">' +
    (state.issue
      ? issuePage(card(state.issue))
      : state.view === "activity" ? activityPage()
      : state.view === "archive"
        ? archivePage()
      : state.view === "groups"
        ? groupsPage()
        : (state.project && !state.group ? "" : hero()) + renderMain()) +
    '</div><footer><span><i class="online yes"></i>Salvo neste dispositivo</span><span>' +
    (state.db.cards.some((c) => c.demo) && !state.hideDemo
      ? "Inclui tarefas de exemplo"
      : "SQLite local") +
    "</span></footer></main></div>";
  const feed = root.querySelector("[data-feed-scroll]");
  if (feed && previousFeed !== feed.dataset.feedScroll) feed.classList.add("feed-arrival");
  restoreFeedPosition(position);
  renderOverlay();
}
async function refresh(full = true) {
  state.db = await api.snapshot();
  if (state.project && !proj(state.project)) {
    state.project = state.group = "";
    state.hubSlice = null;
    state.view = "all";
  }
  if (state.group && !grp(state.group)) {
    state.group = "";
    state.hubSlice = null;
  }
  if (state.issue) {
    const ids = new Set(state.db.cards.map((c) => c.id));
    state.issueOrder = state.issueOrder.filter((id) => ids.has(id));
    if (ids.has(state.issue)) {
      await loadIssueEvents(state.issue);
    } else {
      state.issue = "";
      state.issueEvents = [];
      state.activityError = "";
    }
  }
  if (full) render();
}
async function loadStatus() {
  try {
    state.status = await api.status();
    if (!state.dialog) render();
    else if (state.dialog.type === "integration") renderOverlay();
  } catch (e) {
    toast(e.message);
  }
}
function modal(type, params = {}) {
  state.dialog = { type, ...params };
  if (type === "card-form" && params.id)
    state.dialog.originalUpdated = card(params.id).updated;
  renderOverlay();
  setTimeout(() => overlay.querySelector("[autofocus]")?.focus(), 20);
}
function closeOverlay() {
  if (state.dialog?.busy) return;
  state.dialog = null;
  renderOverlay();
}
function formField(label, content) {
  return (
    '<label class="field"><span>' + label + "</span>" + content + "</label>"
  );
}
function input(name, value = "", placeholder = "", required = false) {
  return (
    '<input name="' +
    name +
    '" value="' +
    esc(value) +
    '" placeholder="' +
    esc(placeholder) +
    '" ' +
    (required ? "required" : "") +
    ">"
  );
}
function writingField(name, value, label, placeholder, maxLength = 8000) {
  return `<textarea class="writing-input" id="writing-${name}" name="${name}" aria-label="${esc(label)}" rows="4" maxlength="${maxLength}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`;
}
function expandEditorButton(name) {
  const expanded = !!state.dialog?.expanded;
  const title = expanded ? "Recolher editor" : "Expandir editor";
  return `<button type="button" class="icon-btn" aria-expanded="${expanded}" aria-controls="writing-${name}" aria-label="${title}" title="${title}" ${action("expand-editor")}>${icon(expanded ? "collapseEditor" : "expandEditor", 15)}</button>`;
}

function composerHeader(scope, label, field, tools = "") {
  return `<header class="compose-top">${scope}${icon("chevron", 13)}<b>${esc(label)}</b><div class="compose-tools">${tools}${expandEditorButton(field)}${ib("close", "x", "Fechar editor")}</div></header>`;
}
function composerTitle(name, value, label, maxLength, autofocus = false) {
  return `<input class="compose-title" aria-label="${esc(label)}" name="${name}" required maxlength="${maxLength}" ${autofocus ? "autofocus" : ""} placeholder="${esc(label)}" value="${esc(value)}">`;
}
function composerFooter(label, controls = "") {
  return `<footer class="compose-footer">${controls}<button class="btn primary" type="submit" title="Ctrl + Enter">${esc(label)} ${icon("returnKey", 13)}</button></footer>`;
}
function colorSwatch(color) {
  return `<i class="color-swatch ${sanitizeColor(color)}" aria-hidden="true"></i>`;
}
function select(name, items, value) {
  return (
    '<select name="' +
    name +
    '">' +
    items
      .map((x) => {
        const [val, label] = Array.isArray(x) ? x : [x, x];
        return (
          '<option value="' +
          esc(val) +
          '" ' +
          (val === value ? "selected" : "") +
          ">" +
          esc(label) +
          "</option>"
        );
      })
      .join("") +
    "</select>"
  );
}
function dialogHead(title, kicker = "") {
  return (
    '<div class="dialog-head"><div>' +
    (kicker ? "<small>" + esc(kicker) + "</small>" : "") +
    "<h2>" +
    esc(title) +
    "</h2></div>" +
    ib("close", "x", "Fechar") +
    "</div>"
  );
}
function formFooter(label = "Salvar") {
  return (
    '<div class="form-actions">' +
    btn("close", "Cancelar", "btn subtle") +
    '<button class="btn primary" type="submit">' +
    label +
    "</button></div>"
  );
}

function projectForm(d) {
  const p = d.id ? proj(d.id) : {};
  const scope = `<span class="scope-chip">${icon("grid", 13)} Workspace</span>`;
  const color = select(
    "color",
    [
      ["purple", "Violeta"],
      ["teal", "Verde"],
      ["blue", "Azul"],
      ["amber", "Âmbar"],
      ["rose", "Rosa"],
    ],
    p.color || "purple",
  );
  return `<form data-form="project" class="composer">
    ${composerHeader(scope, d.id ? "Editar projeto" : "Novo projeto", "notes")}
    <div class="compose-editor">
      ${composerTitle("name", p.name, "Nome do projeto", 150, true)}
      ${writingField("notes", p.notes, "Instruções do projeto", "Escreva as instruções que acompanham as tarefas deste projeto…")}
      <div class="compose-props project-props">
        <label class="property-chip prefix-chip" title="Sigla dos cards"><span>Sigla</span><input aria-label="Sigla dos cards" name="prefix" maxlength="8" required placeholder="PRJ" value="${esc(p.prefix)}"></label>
        ${propertyChip("Cor do projeto", colorSwatch(p.color), color)}
        <div class="property-chip folder-chip"><label for="project-folder" class="sr-only">Pasta vinculada</label><input id="project-folder" name="folder" placeholder="Pasta do projeto" maxlength="1600" value="${esc(p.folder)}">${ib("folder", "folder", "Escolher pasta do projeto")}</div>
      </div>
    </div>
    ${composerFooter(d.id ? "Salvar projeto" : "Criar projeto")}
  </form>`;
}
