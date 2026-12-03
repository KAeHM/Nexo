function groupsPage() {
  const projects = state.db.projects.filter(
    (p) => !state.project || p.id === state.project,
  );
  const count = state.db.groups.filter((g) =>
    projects.some((p) => p.id === g.project),
  ).length;
  return `<div class="group-directory"><header class="directory-head"><div><div class="scope-line">${icon("layers", 14)} ${esc(state.project ? proj(state.project).name : "Workspace local")}</div><h1>Grupos de trabalho</h1><p>${esc(plural(count, "grupo", "grupos"))} em ${esc(plural(projects.length, "projeto", "projetos"))}</p></div>${ib("group-form", "plusGroup", "Adicionar grupo", "", state.project)}</header>
    ${projects
      .map((p) => {
        const groups = state.db.groups.filter((g) => g.project === p.id);
        return `<section class="directory-section"><h2 ${contextAttrs("project", p.id)}>${pIcon(p)}${esc(p.name)} <small>${groups.length}</small></h2><div class="directory-rows">${
          groups
            .map((g) => {
              const starts = g.stages.filter((s) => s.start).length;
              return `<div class="directory-row" ${contextAttrs("group", g.id)}><div class="directory-group"><button class="group-title" ${action("group-nav", g.id)}>${esc(g.name)} ${icon("chevron", 12)}</button><span>${esc(g.notes || "Sem instruções de grupo.")}</span></div><div class="flow-preview" title="${esc(g.stages.map((s) => s.name).join(" → "))}"><div>${g.stages
                .slice(0, 10)
                .map((s) => statusIcon(s.bucket))
                .join(
                  "",
                )}</div><small>${esc(plural(g.stages.length, "etapa", "etapas"))}</small></div>
        <div class="directory-mode">${icon(g.mode === "worktree" ? "branch" : g.mode === "project" ? "folder" : "search", 14)}${g.mode === "worktree" ? "Worktree Git" : g.mode === "project" ? "Permissões do Codex" : "Somente leitura"}<small>${starts ? plural(starts, "etapa inicia", "etapas iniciam") + " o Codex" : "Início manual"}</small></div>${ib("group-form", "settings", "Configurar " + g.name, g.id)}</div>`;
            })
            .join("") ||
          ib(
            "group-form",
            "plusGroup",
            "Adicionar primeiro grupo em " + p.name,
            "",
            p.id,
          )
        }</div></section>`;
      })
      .join("")}</div>`;
}
function initGroupDraft(d) {
  if (d.stages) return;
  const g = d.id ? grp(d.id) : null;
  d.project =
    g?.project || d.project || state.project || state.db.projects[0]?.id;
  d.stages = structuredClone(g?.stages || state.db.templates.general);
  if (!d.stages.some(s => s.id === d.selectedStage)) d.selectedStage = d.stages[0]?.id;
  d.expectedUpdated = g?.updated ?? 0;
}

function groupHeader(d, groupName) {
  const p = proj(d.project);
  if (d.pane === "flow") {
    const crumb = `<button type="button" class="scope-chip" title="Voltar à configuração do grupo" aria-label="Voltar à configuração do grupo" ${action("group-pane", "general")}>${icon("left", 12)}${pIcon(p, true)}<span>${esc(p.name)} / ${esc(groupName || "Novo grupo")}</span></button>`;
    const toggle = `<button type="button" class="property-chip stage-panel-toggle" aria-expanded="${!!d.stagePanelOpen}" aria-controls="stage-panel" ${contextAttrs("draft-flow", d.id || "")} ${action("stage-panel")}>${icon("panelRight", 14)}Etapas do fluxo <small>${d.stages.length}</small></button>`;
    return composerHeader(crumb, "Editar etapa", "instruction", toggle);
  }
  const scope = d.id
    ? `<span class="scope-chip">${pIcon(p, true)}<span>${esc(p.name)}</span></span>`
    : propertyChip(
        "Projeto",
        pIcon(p, true),
        select(
          "project",
          state.db.projects.map((p) => [p.id, p.name]),
          d.project,
        ),
      );
  return composerHeader(scope, d.id ? "Editar grupo" : "Novo grupo", "notes");
}
function stageRows(d) {
  return d.stages
    .map((stage) => {
      const name = stage.name || "Nova etapa";
      const active = stage.id === d.selectedStage;
      const category = `Categoria nas métricas · ${bucketNames[stage.bucket]}`;
      return `<div class="stage-row${active ? " active" : ""}" data-stage="${esc(stage.id)}" ${contextAttrs("draft-stage", stage.id)}>
      <button type="button" draggable="true" class="stage-nav${active ? " active" : ""}" aria-pressed="${active}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="Arraste para reordenar ou use Alt + ↑ / ↓" ${action("select-stage", stage.id)}>${icon("grip", 12)}<span class="stage-label">${esc(name)}</span>${stage.start ? icon("bolt", 12) : ""}</button>
      <label class="stage-category" title="${esc(category)}">${statusIcon(stage.bucket)}<span class="sr-only">Categoria de ${esc(name)} nas métricas</span>${select("bucket", Object.entries(bucketNames), stage.bucket)}</label>
      ${ib("remove-stage", "trash", "Excluir etapa " + name, stage.id)}</div>`;
    })
    .join("");
}
function stageEditor(d) {
  const s = d.stages.find((s) => s.id === d.selectedStage);
  return `<div class="compose-editor stage-writing">${composerTitle("stageName", s.name, "Nome da etapa", 70)}
    ${writingField("instruction", s.instruction, "Instruções desta etapa", "Descreva o que o Codex deve fazer nesta etapa…", 3000)}</div>
    <aside class="stage-panel" id="stage-panel" aria-label="Etapas do fluxo" ${d.stagePanelOpen ? "" : "inert"}>
      <nav class="flow-nav" aria-label="Etapas">${stageRows(d)}</nav>
      ${btn("add-stage-row", icon("plus", 13) + "Adicionar etapa", "add-stage-control")}
    </aside>`;
}
function groupForm(d) {
  initGroupDraft(d);
  const g = d.id ? grp(d.id) : null;
  if (!proj(d.project))
    return (
      dialogHead("Novo grupo") +
      empty("Crie um projeto primeiro") +
      btn("project-form", "Criar projeto", "btn primary")
    );
  const mode = select(
    "mode",
    [
      ["read", "Somente leitura"],
      ["project", "Pasta do projeto · permissões do Codex"],
      ["worktree", "Worktree Git isolada"],
    ],
    g?.mode || "read",
  );
  const model = g
    ? ""
    : propertyChip(
        "Modelo de fluxo",
        icon("layers", 13),
        select(
          "template",
          [
            ["general", "Geral"],
            ["development", "Desenvolvimento"],
            ["investigation", "Investigação"],
          ],
          "general",
        ),
      );
  const stage = d.stages.find((s) => s.id === d.selectedStage);
  const start = `<label class="more-switch automation-option"><input type="checkbox" role="switch" name="start" ${stage.start ? "checked" : ""}><span class="switch-track" aria-hidden="true"></span>Iniciar o Codex ao entrar</label>`;
  return `<form data-form="group" class="composer workflow-composer" novalidate>
    ${groupHeader(d, g?.name)}
    <section id="group-general" class="compose-editor" ${d.pane === "flow" ? "hidden" : ""}>
      ${composerTitle("name", g?.name, "Nome do grupo", 150, true)}
      ${writingField("notes", g?.notes, "Instruções para o Codex", "Descreva como o Codex deve conduzir as tarefas deste grupo…")}
      <div class="compose-props">${propertyChip("Ambiente de execução", icon("terminal", 13), mode)}${model}
        <button type="button" class="property-chip flow-link" ${contextAttrs("draft-flow", d.id || "")} ${action("group-pane", "flow")}>${icon("board", 13)}Fluxo de etapas <small>${d.stages.length}</small>${icon("chevron", 12)}</button>
      </div>
    </section>
    <section id="group-flow" class="stage-layout${d.stagePanelOpen ? " panel-open" : ""}" ${d.pane === "flow" ? "" : "hidden"}>${stageEditor(d)}</section>
    ${composerFooter(g ? "Salvar alterações" : "Criar grupo", start)}
  </form>`;
}
function readCurrentStage() {
  const form = overlay.querySelector('[data-form="group"]');
  const d = state.dialog,
    s = d?.stages?.find((s) => s.id === d.selectedStage);
  if (!s || !form) return;
  s.name = form.elements.stageName.value;
  s.instruction = form.elements.instruction.value;
  s.start = form.elements.start.checked;
}
function showStageEditor(d) {
  const { elements } = overlay.querySelector('[data-form="group"]');
  const stage = d.stages.find((s) => s.id === d.selectedStage);
  if (elements.stageName.value !== stage.name)
    elements.stageName.value = stage.name;
  if (elements.instruction.value !== stage.instruction)
    elements.instruction.value = stage.instruction;
  elements.start.checked = stage.start;
  overlay.querySelector(".flow-nav").innerHTML = stageRows(d);
  overlay
    .querySelectorAll(".flow-link small, .stage-panel-toggle small")
    .forEach((count) => (count.textContent = d.stages.length));
}
function toggleStagePanel() {
  const d = state.dialog;
  d.stagePanelOpen = !d.stagePanelOpen;
  overlay
    .querySelector("#group-flow")
    .classList.toggle("panel-open", d.stagePanelOpen);
  overlay.querySelector("#stage-panel").inert = !d.stagePanelOpen;
  const toggle = overlay.querySelector(".stage-panel-toggle");
  toggle.setAttribute("aria-expanded", String(d.stagePanelOpen));
  if (d.stagePanelOpen)
    overlay
      .querySelector(".stage-nav.active")
      .scrollIntoView({ block: "nearest" });
  else toggle.focus();
}
function switchGroupPane(key) {
  const d = state.dialog;
  readCurrentStage();
  d.pane = key;
  overlay.querySelector("#group-general").hidden = key !== "general";
  overlay.querySelector("#group-flow").hidden = key !== "flow";
  overlay.querySelector(".compose-top").outerHTML = groupHeader(
    d,
    overlay.querySelector("[name=name]").value,
  );
  overlay
    .querySelector('[role="dialog"]')
    .setAttribute("aria-label", key === "flow" ? "Editar etapa" : "Grupo");
  overlay
    .querySelector(key === "general" ? "[name=name]" : "[name=stageName]")
    .focus();
}
function changeStages(op, id) {
  const d = state.dialog;
  readCurrentStage();
  const idx = d.stages.findIndex((s) => s.id === id);
  if (op !== "add-stage-row" && idx < 0) return;
  if (op === "select-stage") d.selectedStage = id;
  else if (op === "add-stage-row") {
    if (d.stages.length >= 24)
      return toast("O limite do grupo é de 24 etapas.");
    const s = {
      id: "s-" + crypto.randomUUID().slice(0, 8),
      name: "Nova etapa",
      bucket: "active",
      instruction: "",
      start: false,
    };
    d.stages.push(s);
    d.selectedStage = s.id;
  } else if (op === "remove-stage") {
    if (d.stages.length === 1)
      return toast("O grupo precisa de pelo menos uma etapa.");
    if (state.db.cards.some((c) => c.group === d.id && c.stage === id))
      return toast("Mova as tarefas desta etapa antes de removê-la.");
    d.stages.splice(idx, 1);
    if (d.selectedStage === id)
      d.selectedStage = d.stages[Math.min(idx, d.stages.length - 1)].id;
  }
  showStageEditor(d);
  const title = overlay.querySelector("[name=stageName]");
  if (op === "add-stage-row") {
    overlay
      .querySelector(".stage-nav.active")
      .scrollIntoView({ block: "nearest" });
    title.select();
  } else if (op === "remove-stage")
    overlay.querySelector(".stage-nav.active").focus();
  else title.focus();
}

function reorderStage(id, targetId, after) {
  const d = state.dialog;
  const from = d.stages.findIndex((s) => s.id === id),
    to = d.stages.findIndex((s) => s.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const dest = to + Number(after) - Number(from < to);
  if (from === dest) return;
  readCurrentStage();
  const [stage] = d.stages.splice(from, 1);
  d.stages.splice(dest, 0, stage);
  showStageEditor(d);
  [...overlay.querySelectorAll(".stage-nav")]
    .find((b) => b.dataset.id === id)
    ?.focus();
}
let stageDrag;
function clearStageDrag() {
  stageDrag = null;
  overlay.querySelectorAll(".is-dragging,[data-insert]").forEach((row) => {
    row.classList.remove("is-dragging");
    delete row.dataset.insert;
  });
}
overlay.addEventListener("dragstart", (e) => {
  const row = e.target.closest(".stage-nav");
  if (!row) return;
  stageDrag = { dialog: state.dialog, id: row.dataset.id };
  row.classList.add("is-dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", row.dataset.id);
});
function stageDropTarget(e) {
  if (!stageDrag || stageDrag.dialog !== state.dialog) return null;
  const item = e.target.closest(".stage-row");
  const row = item?.querySelector(".stage-nav");
  if (!row || row.dataset.id === stageDrag.id) return null;
  const bounds = item.getBoundingClientRect();
  return { row, after: e.clientY >= bounds.top + bounds.height / 2 };
}
overlay.addEventListener("dragover", (e) => {
  if (!stageDrag) return;
  const dest = stageDropTarget(e);
  for (const row of overlay.querySelectorAll("[data-insert]"))
    if (row !== dest?.row) delete row.dataset.insert;
  if (!dest) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  dest.row.dataset.insert = dest.after ? "after" : "before";
});
overlay.addEventListener("drop", (e) => {
  const dest = stageDropTarget(e);
  if (dest) {
    e.preventDefault();
    reorderStage(stageDrag.id, dest.row.dataset.id, dest.after);
  }
  clearStageDrag();
});
overlay.addEventListener("dragend", clearStageDrag);
overlay.addEventListener("keydown", (e) => {
  const row = e.target.closest(".stage-nav");
  if (!row || !e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  const list = state.dialog.stages,
    down = e.key === "ArrowDown";
  const next =
    list[list.findIndex((s) => s.id === row.dataset.id) + (down ? 1 : -1)];
  if (next) reorderStage(row.dataset.id, next.id, down);
});
