function preferredStage(group, value) {
  const choices = group.stages.filter(s => !s.manualEntry);
  return (
    choices.find((s) => s.id === value) ||
    choices.find((s) => s.bucket === value) ||
    choices[0]
  );
}

function propertyChip(label, symbol, control) {
  return `<label class="property-chip" title="${esc(label)}">${symbol}<span class="sr-only">${esc(label)}</span>${control}</label>`;
}

function cardForm(d) {
  const c = d.id ? card(d.id) : null;
  d.images ??= [...(c?.images || [])];
  const g =
    grp(c?.group || d.group || state.group) ||
    state.db.groups.find(
      (group) => !state.project || group.project === state.project,
    );
  if (!g)
    return (
      dialogHead("Nova tarefa") +
      empty("Crie um grupo neste projeto para receber tarefas.") +
      ib("group-form", "plusGroup", "Adicionar grupo", "", state.project)
    );
  const groupOptions = state.db.groups.map((group) => [
    group.id,
    proj(group.project).name + " / " + group.name,
  ]);
  const s = preferredStage(g, d.stage);
  const groupControl = c
    ? `<span class="compose-group">${pIcon(proj(g.project), true)}${esc(proj(g.project).name)} / ${esc(g.name)}</span>`
    : propertyChip(
        "Projeto e grupo",
        pIcon(proj(g.project), true),
        select("group", groupOptions, g.id),
      );
  return `<form data-form="card" class="composer">
    ${composerHeader(groupControl, c ? c.id : "Nova tarefa", "body")}
    <div class="compose-editor">${composerTitle("title", c?.title, "Título da tarefa", 200, true)}
    ${taskEditorField("body", c?.body, "Descrição", "Escreva uma descrição ou digite / para inserir…")}
    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-image-files multiple hidden>
    <div class="draft-gallery"></div>
    <details class="criteria" ${c?.accept ? "open" : ""}><summary>${icon("check", 14)} Critérios de aceite ${icon("down", 11)}</summary>
    ${taskEditorField("accept", c?.accept, "Critérios de aceite", "Descreva os critérios ou digite / para inserir…")}</details>
    <div class="compose-props">${
      c
        ? ""
        : propertyChip(
            "Etapa",
            statusIcon(s.bucket),
            select(
              "stage",
              g.stages.filter(s => !s.manualEntry).map((s) => [s.id, s.name]),
              s.id,
            ),
          )
    }
    ${propertyChip("Prioridade", priority({ priority: c?.priority || d.priority || "Média" }), select("priority", ["Baixa", "Média", "Alta"], c?.priority || d.priority || "Média"))}
    ${labelField(c?.tags || [])}<label class="flag-control compose-flag"><input type="checkbox" name="needsUserAction" ${c?.needsUserAction ? "checked" : ""}>${icon("flag", 13)} Pendência para mim</label></div><div class="compose-pending">${pendingField(c)}</div></div>
    ${composerFooter(c ? "Salvar alterações" : "Criar tarefa", c ? "" : `<label class="more-switch"><input role="switch" type="checkbox" name="createMore" ${d.more ? "checked" : ""}><span class="switch-track" aria-hidden="true"></span> Criar outra</label>`)}
    </form>`;
}
async function loadIssueEvents(id) {
  const [events, error] = await Promise.all([
    api.issueEvents(id),
    api.activityStatus(id),
  ]);
  if (state.issue === id) {
    state.issueEvents = events;
    state.activityError = error;
  }
}
async function openIssue(id, keepOrder = false, tab = "summary") {
  if (!card(id)) return;
  if (!keepOrder) {
    const order = visible().map((c) => c.id);
    state.issueOrder = order.includes(id) ? order : [id];
  }
  state.dialog = null;
  state.issue = id;
  state.detailTab = tab;
  state.activitySource.issue = "all";
  state.issueEvents = [];
  await loadIssueEvents(id);
  if (state.issue === id) render();
}
function backFromIssue() {
  state.issue = "";
  state.issueEvents = [];
  state.dialog = null;
  render();
}
function timeline(c) {
  const events = [...state.issueEvents];
  if (!events.some((e) => e.kind === "event" && e.text === "Tarefa criada.")) {
    events.push({
      at: c.created,
      text: c.demo
        ? "Tarefa de exemplo adicionada ao workspace."
        : "Tarefa criada.",
      kind: "event",
    });
    events.sort((a, b) => b.at - a.at || (b.seq ?? 0) - (a.seq ?? 0));
  }
  return `<section class="issue-activity read-only">${activityFeed(events, c)}${state.activityError ? `<p class="sync-note">Última sincronização pendente. ${esc(state.activityError)}</p>` : ""}</section>`;
}
function contextBody(c, g, p, s) {
  const fields = [
    ["Projeto · " + p.name, p.notes],
    ["Grupo · " + g.name, g.notes],
    ["Etapa · " + s.name, s.instruction],
    ["Tarefa · " + c.id, c.title + "\n" + c.body],
    ["Critérios de aceite", c.accept],
    ["Pendência para mim", c.needsUserAction ? pendingText(c) : ""],
    ["Pasta de trabalho", c.worktree || p.folder],
    ["Branch", c.branch],
  ];
  return btn("copy-prompt", icon("copy", 14) + " Copiar prompt", "btn subtle", c.id) + fields
    .filter(([, value]) => value)
    .map(
      ([label, value]) =>
        `<div class="context-part"><h3>${esc(label)}</h3><p>${esc(value)}</p></div>`,
    )
    .join("");
}
function issueTabContent(c) {
  if (state.detailTab === "activity") return timeline(c);
  if (state.detailTab === "context") return contextBody(c, grp(c.group), projectOf(c), stageOf(c));
  return taskSummary(c);
}

async function selectIssueTab(tab) {
  if (state.detailTab === tab) return;
  const id = state.issue;
  state.detailTab = tab;
  if (tab === "activity") {
    await loadIssueEvents(id);
    if (state.issue !== id || state.detailTab !== tab) return;
  }
  const grid = root.querySelector(".issue-grid");
  if (!grid) return;
  const active = tab === "activity";
  grid.classList.toggle("activity-layout", active);
  grid.querySelector(".issue-side").inert = active;
  for (const button of grid.querySelectorAll(".issue-tab")) {
    button.classList.toggle("active", button.dataset.id === tab);
    button.setAttribute("aria-pressed", String(button.dataset.id === tab));
  }
  const pane = grid.closest(".issue-scroll");
  if (active) pane.dataset.feedScroll = id;
  else delete pane.dataset.feedScroll;
  const body = grid.querySelector(".issue-tab-body");
  body.innerHTML = issueTabContent(card(id));
  pane.scrollTop = 0;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    body.animate([{opacity: 0, transform: "translateY(5px)"}, {opacity: 1, transform: "none"}], {duration: 190, easing: "ease-out"});
}

function issuePage(c) {
  const g = grp(c.group),
    p = proj(g.project),
    s = stageOf(c);
  const tabs = [
    ["summary", "Tarefa", "cards"],
    ["context", "Contexto", "layers"],
    ["activity", "Atividade", "pulse"],
  ]
    .map(([k, name, ic]) =>
      `<button type="button" class="issue-tab ${state.detailTab === k ? "active" : ""}" ${action("detail-tab", k)} aria-pressed="${state.detailTab === k}">${icon(ic,14)}${name}</button>`,
    )
    .join("");
  const activity = state.detailTab === "activity";
  const badge = chatBadge(c,true);
  const message = c.job === "error" ? c.error : c.chatState?.detail;
  const chatStatus = badge ? `<div class="chat-status" role="status">${badge}${message ? "<p>" + esc(message) + "</p>" : ""}</div>` : "";
  return `<div class="issue-scroll" ${activity ? `data-feed-scroll="${esc(c.id)}"` : ""}><div class="issue-grid${activity ? " activity-layout" : ""}"><article class="issue-article" ${contextAttrs("card", c.id)}><div class="issue-head"><div class="issue-id">${esc(c.id)} ${c.demo ? "<small>Exemplo</small>" : ""}</div><div class="issue-actions">${c.job === "queued" || c.chatState?.phase === "queued" ? btn("cancel-job", "Cancelar envio", "btn subtle", c.id) : ""}<button type="button" class="icon-btn codex-link" title="Abrir no Codex" aria-label="Abrir no Codex" ${action("open-thread", c.id)}><img src="./codex-mark.png" width="20" height="20" alt=""></button>${ib("card-form", "edit", "Editar título e descrição", c.id)}${ib("archive-item","archive","Arquivar tarefa",c.id,"cards")}</div></div>
    <h1>${esc(c.title)}</h1>${c.needsUserAction ? `<div class="pending-detail"><div><strong>${icon("flag",14)} Pendência para mim</strong><p>${esc(pendingText(c))}</p></div>${ib("pending-form","edit","Editar pendência",c.id)}</div>` : ""}${chatStatus}<div class="issue-tabs">${tabs}</div><div class="issue-tab-body">${issueTabContent(c)}</div></article>
    <aside class="issue-side" ${activity ? "inert" : ""}><h3>Propriedades</h3>
    <div class="issue-prop"><span>Etapa</span>${propertyChip(
      "Etapa da tarefa",
      statusIcon(s.bucket),
      select(
        "detailStage",
        g.stages.map((x) => [x.id, x.name]),
        c.stage,
      ),
    )}</div>
    <div class="issue-prop"><span>Prioridade</span>${propertyChip("Prioridade da tarefa", priority(c), select("detailPriority", ["Baixa", "Média", "Alta"], c.priority))}</div>
    <div class="issue-prop"><span>Etiquetas</span>${labelField(c.tags, c.id)}</div>
    <div class="issue-prop">${flagButton(c)}</div>
    <hr><h3>Organização</h3><div class="issue-prop"><span>Projeto</span>${btn("project-nav", pIcon(p, true) + esc(p.name), "prop-link", p.id)}</div>
    <div class="issue-prop"><span>Grupo</span>${btn("group-nav", icon("layers", 14) + esc(g.name), "prop-link", g.id)}${ib("group-form", "settings", "Configurar " + g.name, g.id)}</div>
    ${c.demo ? "<hr>" + btn("duplicate", icon("copy", 13) + "Duplicar como tarefa real", "side-config", c.id) : ""}</aside></div></div>`;
}
