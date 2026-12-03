function searchResults(term) {
  const q = term.trim().toLocaleLowerCase();
  const found = state.db.cards
    .filter(
      (c) =>
        (!state.hideDemo || !c.demo) &&
        [c.id, c.title, ...c.tags, projectOf(c).name, grp(c.group).name]
          .join(" ")
          .toLocaleLowerCase()
          .includes(q),
    )
    .slice(0, 35);
  return found.length
    ? found
        .map((c) =>
          btn(
            "detail",
            "<small>" +
              esc(c.id) +
              "</small><span>" +
              esc(c.title) +
              "</span>" +
              pIcon(projectOf(c), true),
            "search-item",
            c.id,
          ),
        )
        .join("")
    : empty("Nenhuma tarefa encontrada");
}
function pendingField(c, autofocus = false) {
  return formField("O que precisa de você?", `<textarea name="pendingAction" rows="2" maxlength="600" placeholder="Ex.: escolher se o teste deve rodar em local ou QA" ${autofocus ? "autofocus required" : ""}>${esc(c?.pendingAction || "")}</textarea>`);
}
function renderOverlay() {
  disposeTaskEditors();
  closeContextMenu();
  closePicker();
  const d = state.dialog;
  if (!d) {
    overlay.innerHTML = "";
    return;
  }
  let content,
    style = "";
  switch (d.type) {
    case "pending-form":
      content = dialogHead("Pendência para mim", d.id) + '<form data-form="pending">' + pendingField(card(d.id), true) + formFooter("Salvar pendência") + "</form>";
      break;
    case "archive-item":
    case "delete-item":
      content = archiveDialog(d);
      style = "archive-dialog";
      break;
    case "project-form":
      content = projectForm(d);
      style = "composer-dialog";
      break;
    case "group-form":
      content = groupForm(d);
      style = d.project ? "composer-dialog" : "";
      break;
    case "card-form":
      content = cardForm(d);
      style = "composer-dialog";
      break;
    case "search":
      content =
        dialogHead("Buscar tarefas") +
        '<div class="search-input">' +
        icon("search") +
        '<input autofocus id="quick-search" placeholder="Título, projeto ou ID da tarefa"></div><div id="search-results">' +
        searchResults("") +
        "</div>";
      break;
    case "filters":
      content =
        dialogHead("Filtros") +
        '<form data-form="filters">' +
        formField(
          "Texto",
          input("query", state.query, "Título, projeto ou etiqueta"),
        ) +
        formField(
          "Prioridade",
          select(
            "priority",
            [["", "Todas"], "Alta", "Média", "Baixa"],
            state.priority,
          ),
        ) +
        '<label class="checkline"><input type="checkbox" name="hideDemo" ' +
        (state.hideDemo ? "checked" : "") +
        ">Ocultar tarefas de exemplo</label>" +
        formFooter("Aplicar filtros") +
        "</form>";
      break;
    case "integration": {
      const s = state.status || {};
      content =
        dialogHead("Integração com o Codex", "Workspace local") +
        '<div class="integration-step"><span class="terminal">' +
        icon("terminal") +
        "</span><div><h3>Codex local</h3><p>" +
        esc(s.version || "CLI indisponível") +
        '</p></div></div><div class="integration-step"><span class="terminal">' +
        icon("link") +
        "</span><div><h3>Board no chat</h3><p>Registra o servidor MCP Nexo no seu Codex. Um chat pode consultar e criar projetos, grupos e tarefas neste workspace.</p>" +
        btn(
          "connect",
          s.registered
            ? icon("check", 14) + " MCP conectado"
            : "Conectar MCP ao Codex",
          "btn " + (s.registered ? "subtle" : "primary"),
        ) +
        '</div></div><div class="integration-step"><span class="terminal">' +
        icon("layers") +
        "</span><div><h3>Contexto ao iniciar</h3><p>Adiciona um hook de início de sessão para localizar o projeto e o card. O Codex pode pedir que você confie no hook ao abrir um novo chat.</p>" +
        btn(
          "hook",
          s.hook
            ? icon("check", 14) + " Hook configurado"
            : "Configurar contexto automático",
          "btn subtle",
        ) +
        "</div></div>";
      break;
    }
  }
  overlay.innerHTML =
    '<div class="shade ' +
    (style === "composer-dialog" ? "composition" : "") +
    '"><section class="dialog ' +
    style +
    (d.expanded ? " expanded-editor" : "") +
    '" role="dialog" aria-modal="true" aria-label="' +
    esc(
      {
        search: "Buscar",
        filters: "Filtros",
        integration: "Integração",
        "archive-item": "Arquivar item",
        "delete-item": "Excluir permanentemente",
        "card-form": "Tarefa",
        "project-form": "Projeto",
        "group-form": "Grupo",
      }[d.type] || "Nexo",
    ) +
    '">' +
    content +
    "</section></div>";
  if (d.type === "card-form") mountTaskEditors(overlay, d);
}
async function moveTo(c, dest) {
  if (
    !c ||
    c.stage === dest ||
    !grp(c.group)?.stages.some((s) => s.id === dest)
  )
    return;
  await api.save("move", { id: c.id, stage: dest });
  await refresh();
  toast("Etapa atualizada.");
}
function disabledWhile(button, fn) {
  button.disabled = true;
  return Promise.resolve()
    .then(fn)
    .catch((e) => toast(errorText(e)))
    .finally(() => (button.disabled = false));
}
function errorText(e) {
  return String(e.message || e).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );
}
async function doAction(el) {
  const { do: op, id, val } = el.dataset;
  switch (op) {
    case "new-group-card":
      return modal("card-form", { group: id, stage: val });
    case "edit-flow":
      modal("group-form", { id, project: grp(id).project, pane: "flow", selectedStage: val, stagePanelOpen: true });
      overlay.querySelector("[name=stageName]").focus();
      return;
    case "show-draft-flow":
      switchGroupPane("flow");
      if (!state.dialog.stagePanelOpen) toggleStagePanel();
      if (val === "add") changeStages("add-stage-row");
      return;
    case "move-card":
      return moveTo(card(id), val);
    case "archive-item":
    case "delete-item":
      return openArchiveDialog(op,val,id);
    case "confirm-archive":
      return commitArchive();
    case "restore-item": {
      const item = state.db.archived.find(r => r.kind === val && r.id === id);
      if (!item) return refresh();
      return disabledWhile(el, async () => {
        await api.archive("restore",val,id,item.archivedAt);
        await refresh();
        toast({cards:"Tarefa restaurada.",groups:"Grupo restaurado.",projects:"Projeto restaurado."}[val]);
      });
    }
    case "window":
      return api.window(id);
    case "nav-toggle":
      state.nav = !state.nav;
      return render();
    case "nav":
      return navigate(id);
    case "expand":
      if (state.expanded.has(id)) state.expanded.delete(id);
      else state.expanded.add(id);
      return render();
    case "hub-back":
      state.hubSlice = null;
      return render();
    case "hub-stage":
      state.hubSlice = { type: "stage", group: id, stage: val };
      return render();
    case "hub-slice":
      state.hubSlice = { type: id };
      return render();
    case "project-nav":
      return navigate("all", id);
    case "manage-groups":
      return navigate("groups", id);
    case "group-nav":
      return navigate("all", grp(id).project, id);
    case "layout":
      state.layout = id;
      localStorage.setItem("groupLayout", id);
      return render();
    case "search":
    case "filters":
      return modal(op);
    case "integration":
      modal("integration");
      return loadStatus();
    case "connect":
    case "hook":
      return disabledWhile(el, async () => {
        state.status = await api[op]();
        renderOverlay();
        toast(
          op === "hook"
            ? "Contexto configurado para novas sessões."
            : "MCP disponível nos novos chats do Codex.",
        );
      });
    case "project-form":
    case "group-form":
    case "card-form":
      return modal(op, { id, project: val || state.project });
    case "add-stage":
      return modal("card-form", { stage: id });
    case "detail":
      return openIssue(id);
    case "activity-entry":
      await openIssue(id,false,"activity");
      if (state.issue === id) {
        const entry = root.querySelector('[data-event="' + CSS.escape(val) + '"]');
        entry?.scrollIntoView({block:"center"});
        entry?.classList.add("feed-target");
      }
      return;
    case "activity-source": {
      state.activitySource[state.issue ? "issue" : "workspace"] = id;
      const pane = root.querySelector("[data-feed-scroll]");
      if (pane) pane.scrollTop = 0;
      render();
      root.querySelector(`[data-do="activity-source"][aria-pressed="true"]`)?.focus({preventScroll:true});
      return;
    }
    case "other-issue":
      return openIssue(id, true);
    case "issue-back":
      return backFromIssue();
    case "copy-prompt": {
      const c = card(id), g = grp(c.group), p = projectOf(c), stage = stageOf(c);
      const sections = [
        ["Projeto · " + p.name, p.notes], ["Grupo · " + g.name, g.notes],
        ["Etapa · " + stage.name, stage.instruction], ["Tarefa · " + c.id, c.title + "\n" + c.body],
        ["Critérios de aceite", c.accept], ["Pendência", c.needsUserAction && pendingText(c)],
      ];
      const context = sections.filter(([, value]) => value).map(([label, value]) => label + "\n" + value).join("\n\n");
      const instructions = "Use o contexto abaixo para trabalhar no pedido dentro das permissões desta empresa. Ao terminar, devolva um resumo do que fez, testes, evidências e pendências para eu registrar no Nexo.";
      await api.copyPrompt(instructions + "\n\n" + context);
      toast("Prompt copiado.");
      return;
    }
    case "detail-tab":
      return selectIssueTab(id);
    case "expand-editor": {
      const expanded = el
        .closest(".composer-dialog")
        .classList.toggle("expanded-editor");
      state.dialog.expanded = expanded;
      el.setAttribute("aria-expanded", String(expanded));
      el.title = expanded ? "Recolher editor" : "Expandir editor";
      el.setAttribute("aria-label", el.title);
      el.innerHTML = icon(expanded ? "collapseEditor" : "expandEditor", 15);
      return;
    }
    case "group-pane":
      return switchGroupPane(id);
    case "stage-panel":
      return toggleStagePanel();
    case "close":
      return closeOverlay();
    case "clear":
      state.hideDemo = false;
      localStorage.setItem("hideDemo", "false");
      state.query = "";
      state.priority = "";
      return render();
    case "folder": {
      const folder = await api.folder();
      if (folder) overlay.querySelector("[name=folder]").value = folder;
      break;
    }
    case "select-stage":
    case "remove-stage":
    case "add-stage-row":
      return changeStages(op, id);
    case "pending-form":
      return modal("pending-form", {id, originalUpdated:card(id).updated});
    case "set-flag":
      if (val === "on") return modal("pending-form", {id, originalUpdated:card(id).updated});
      return disabledWhile(el, async () => {
        const boardOffset = el.closest(".board")?.scrollLeft;
        const laneOffset = el.closest(".lane-cards")?.scrollTop;
        await api.save("flag", { id, needsUserAction: val === "on" });
        await refresh();
        const flag = [...root.querySelectorAll('[data-do="set-flag"]')].find(
          (button) => button.dataset.id === id,
        );
        if (flag) {
          if (boardOffset !== undefined)
            flag.closest(".board")?.scrollTo({ left: boardOffset });
          if (laneOffset !== undefined)
            flag.closest(".lane-cards")?.scrollTo({ top: laneOffset });
          flag.focus({ preventScroll: true });
        }
      });
    case "duplicate": {
      const c = card(id);
      const created = await api.save("card", {
        group: c.group,
        title: c.title,
        body: c.body,
        accept: c.accept,
        priority: c.priority,
        tags: c.tags,
      });
      await refresh(false);
      await openIssue(created.id);
      toast("Tarefa criada no backlog.");
      break;
    }
    case "open-thread":
      return disabledWhile(el, async () => {
        el.setAttribute("aria-busy", "true");
        el.title = "Abrindo o Codex…";
        try {
          await api.thread(id);
        } finally {
          await refresh();
        }
      });
    case "cancel-job":
      await api.cancel(id);
      return refresh();
  }
}
document.addEventListener("click", (event) => {
  if (event.target.classList.contains("shade")) {
    closeOverlay();
    return;
  }
  const el = event.target.closest("[data-do]");
  if (el) doAction(el).catch((e) => toast(errorText(e)));
});
document.addEventListener("input", (e) => {
  if (e.target.name === "stageName") {
    const name = e.target.value || "Nova etapa";
    const row = overlay.querySelector(".stage-row.active");
    row.querySelector(".stage-label").textContent = name;
    row.querySelector(".stage-category .sr-only").textContent =
      "Categoria de " + name + " nas métricas";
    const remove = row.querySelector('[data-do="remove-stage"]');
    remove.title = "Excluir etapa " + name;
    remove.setAttribute("aria-label", remove.title);
  }
  if (e.target.id === "quick-search")
    document.getElementById("search-results").innerHTML = searchResults(
      e.target.value,
    );
});
document.addEventListener("change", async (e) => {
  try {
    const name = e.target.name,
      d = state.dialog;
    if (name === "hubDays" && [7, 30, 90].includes(Number(e.target.value))) {
      state.hubDays = Number(e.target.value);
      render();
      document.querySelector('[name="hubDays"]')?.focus();
      return;
    }
    if (!d && state.issue && ["detailPriority", "detailStage"].includes(name)) {
      const c = card(state.issue);
      if (name === "detailStage")
        await api.save("move", { id: c.id, stage: e.target.value });
      else
        await api.save("card", {
          ...c,
          priority: e.target.value,
          expectedUpdated: c.updated,
        });
      await refresh();
      toast("Propriedade atualizada.");
      return;
    }
    if (!d) return;
    if (d.type === "group-form" && name === "project") {
      d.project = e.target.value;
      e.target.closest("label").querySelector(".picon").outerHTML = pIcon(
        proj(d.project),
        true,
      );
    }
    if (d.type === "project-form" && name === "color") {
      e.target.closest("label").querySelector(".color-swatch").outerHTML =
        colorSwatch(e.target.value);
    }
    if (d.type === "group-form" && name === "bucket") {
      const stage = d.stages.find(
        (s) => s.id === e.target.closest(".stage-row").dataset.stage,
      );
      stage.bucket = e.target.value;
      const label = e.target.closest("label");
      label.title = "Categoria nas métricas · " + bucketNames[stage.bucket];
      label.querySelector(".stage-icon").outerHTML = statusIcon(stage.bucket);
    }
    if (d.type === "group-form" && name === "start") {
      const row = overlay.querySelector(".stage-nav.active");
      row.querySelector(".stage-label + svg")?.remove();
      if (e.target.checked)
        row.insertAdjacentHTML("beforeend", icon("bolt", 12));
    }
    if (name === "group" && d.type === "card-form" && !d.id) {
      const g = grp(e.target.value);
      const existing = overlay.querySelector("select[name=stage]");
      existing.innerHTML = g.stages
        .filter(s => !s.manualEntry)
        .map(
          (s) =>
            '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>",
        )
        .join("");
      existing.value = preferredStage(g, d.stage).id;
      existing.closest("label").querySelector(".stage-icon").outerHTML =
        statusIcon(preferredStage(g, d.stage).bucket);
      e.target.closest("label").querySelector(".picon").outerHTML = pIcon(
        proj(g.project),
        true,
      );
    }
    if (name === "stage" && d.type === "card-form") {
      const g = grp(overlay.querySelector("[name=group]").value);
      e.target.closest("label").querySelector(".stage-icon").outerHTML =
        statusIcon(preferredStage(g, e.target.value).bucket);
    }
    if (name === "priority" && d.type === "card-form")
      e.target.closest("label").querySelector(".bars").outerHTML = priority({
        priority: e.target.value,
      });
    if (name === "template") {
      d.stages = structuredClone(state.db.templates[e.target.value]);
      d.selectedStage = d.stages[0].id;
      showStageEditor(d);
      overlay.querySelector("[name=mode]").value =
        e.target.value === "development" ? "worktree" : "read";
    }
  } catch (err) {
    toast(errorText(err));
    await refresh();
  }
});
document.addEventListener("submit", (e) => {
  const form = e.target.closest("[data-form]");
  if (!form) return;
  e.preventDefault();
  const submit =
    form.querySelector("[type=submit]") ||
    form.querySelector("button:last-child");
  disabledWhile(submit, async () => {
    const name = form.dataset.form,
      d = state.dialog,
      data = Object.fromEntries(new FormData(form));
    if (name === "pending") {
      await api.save("flag",{id:d.id, needsUserAction:true, pendingAction:data.pendingAction, expectedUpdated:d.originalUpdated});
      closeOverlay();
      await refresh();
      return;
    }
    if (name === "filters") {
      state.query = data.query;
      state.priority = data.priority;
      state.hideDemo = data.hideDemo === "on";
      localStorage.setItem("hideDemo", String(state.hideDemo));
      closeOverlay();
      render();
      return;
    }
    let args = { ...data };
    if (name === "card") {
      await d.imageQueue;
      if (state.dialog !== d) return;
      args.body = form.elements.body.value;
      args.accept = form.elements.accept.value;
      if (args.body.length > 8000 || args.accept.length > 8000)
        throw Error("A descrição e os critérios aceitam até 8.000 caracteres cada, incluindo a formatação.");
      args.images = taskImagesToSave(d);
      args.tags = JSON.parse(data.tags || "[]");
      args.needsUserAction = data.needsUserAction === "on";
    }
    if (d.id) args.id = d.id;
    if (name === "group") {
      readCurrentStage();
      args.project = d.id ? grp(d.id).project : data.project || d.project;
      args.stages = d.stages;
      if (d.id) args.expectedUpdated = d.expectedUpdated;
      if (!data.name.trim()) {
        switchGroupPane("general");
        form.querySelector("[name=name]").focus();
        throw Error("Informe o nome do grupo.");
      }
      const unnamed = d.stages.find((s) => !s.name.trim());
      if (unnamed) {
        switchGroupPane("flow");
        changeStages("select-stage", unnamed.id);
        form.querySelector("[name=stageName]").focus();
        throw Error("Informe o nome da etapa.");
      }
    }
    if (name === "card" && d.id)
      args.expectedUpdated = d.originalUpdated ?? card(d.id).updated;
    const saved = await api.save(name, args);
    await refresh(false);
    closeOverlay();
    if (name === "project") navigate("all", saved.id);
    else if (name === "group") {
      state.expanded.add(saved.project);
      render();
    } else {
      if (!d.id && data.createMore === "on") {
        render();
        modal("card-form", {
          group: saved.group,
          stage: saved.stage,
          priority: saved.priority,
          more: true,
        });
      } else await openIssue(saved.id);
    }
    toast(
      name === "card"
        ? "Tarefa salva."
        : name === "project"
          ? "Projeto salvo."
          : "Grupo salvo.",
    );
  });
});
document.addEventListener("keydown", (e) => {
  if (viewer.open) return;
  if (state.dialog?.busy) { e.preventDefault(); return; }
  const edit = e.target.matches("input,select,textarea,[contenteditable=true]");
  if (e.key === "Escape") {
    if (state.dialog?.pane === "flow" && state.dialog.stagePanelOpen)
      toggleStagePanel();
    else if (state.dialog) closeOverlay();
    else if (state.issue && !edit) backFromIssue();
    else if (state.nav) {
      state.nav = false;
      render();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    const form = e.target.closest("form");
    if (form) {
      e.preventDefault();
      form.requestSubmit();
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    modal("search");
    return;
  }
  if (state.dialog && e.key === "Tab") {
    const items = [
      ...overlay.querySelectorAll(
        "button:not(:disabled),input,select,textarea,[contenteditable=true]",
      ),
    ].filter((n) => n.offsetParent !== null && !n.closest("[inert]"));
    if (!items.length) return;
    if (e.shiftKey && document.activeElement === items[0]) {
      e.preventDefault();
      items.at(-1).focus();
    } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
      e.preventDefault();
      items[0].focus();
    }
    return;
  }
  if (edit || state.dialog || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.toLowerCase() === "c") modal("card-form");
});
let dragId = "";
root.addEventListener("dragstart", (e) => {
  const el = e.target.closest(".card");
  if (!el) return;
  dragId = el.dataset.id;
  state.dragging = true;
  e.dataTransfer.setData("text/plain", dragId);
  e.dataTransfer.effectAllowed = "move";
  el.classList.add("dragging");
});
root.addEventListener("dragover", (e) => {
  const lane = e.target.closest("[data-drop]");
  if (!lane || !dragId) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  document
    .querySelectorAll(".drag-over")
    .forEach((el) => el.classList.remove("drag-over"));
  lane.classList.add("drag-over");
});
root.addEventListener("drop", (e) => {
  const lane = e.target.closest("[data-drop]");
  if (!lane || !dragId) return;
  e.preventDefault();
  const dragged = card(dragId);
  if (dragged?.group === state.group)
    moveTo(dragged, lane.dataset.drop).catch((err) => toast(errorText(err)));
});
root.addEventListener("dragend", () => {
  dragId = "";
  state.dragging = false;
  document
    .querySelectorAll(".dragging,.drag-over")
    .forEach((n) => n.classList.remove("dragging", "drag-over"));
});
async function start() {
  state.layout =
    localStorage.getItem("groupLayout") === "list" ? "list" : "board";
  state.hideDemo = localStorage.getItem("hideDemo") === "true";
  await refresh();
  loadStatus();
  let lastMinute = Math.floor(Date.now() / 60000);
  setInterval(async () => {
    if (
      picker ||
      contextMenu.matches(":popover-open") ||
      state.dragging ||
      state.dialog ||
      document.activeElement?.matches(
        "textarea,input,select:not([name=hubDays])",
      )
    )
      return;
    try {
      const now = Date.now(),
        minute = Math.floor(now / 60000);
      if ((await api.version()) !== state.db.version) await refresh();
      else if (
        minute !== lastMinute &&
        document.querySelector(".project-hub")
      ) {
        if (
          new Date(now).toDateString() !==
          new Date(lastMinute * 60000).toDateString()
        )
          render();
        else
          for (const el of root.querySelectorAll("time[data-entered]"))
            el.textContent = formatElapsed(now - Number(el.dataset.entered));
      }
      lastMinute = minute;
    } catch (e) {
      toast(errorText(e));
    }
  }, 1600);
}
start().catch((e) => {
  root.textContent = "Não foi possível abrir o workspace. " + errorText(e);
});
