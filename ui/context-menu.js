const contextMenu = document.querySelector("#context-menu");
let menuSession;

function menuItem(op, label, symbol, id, value = "", options = {}) {
  const { disabled = false, danger = false, end = "", title = "" } = options;
  return `<button type="button" role="menuitem" tabindex="-1" ${action(op, id, value)}
    ${disabled ? "disabled" : ""} ${danger ? 'class="menu-danger"' : ""} ${title ? 'title="' + esc(title) + '"' : ""}>
    ${symbol}<span>${esc(label)}</span>${end}</button>`;
}

function contextContents(source, moving) {
  const { context: kind, contextId: id, contextStage: stage } = source.dataset;
  const separator = '<hr role="separator">';
  const row = (op, label, glyph, value = "", options) =>
    menuItem(op, label, icon(glyph, 15), id, value, options);
  if (kind === "project") {
    const p = proj(id);
    if (!p) return;
    const group = state.db.groups.find((g) => g.project === id);
    return [
      p.name,
      row("project-nav", "Abrir central", "grid") +
        (group
          ? menuItem(
              "new-group-card",
              "Nova tarefa…",
              icon("plus", 15),
              group.id,
            )
          : "") +
        menuItem(
          "group-form",
          "Adicionar grupo",
          icon("plusGroup", 15),
          "",
          id,
        ) +
        row("project-form", "Editar projeto", "settings") +
        separator +
        row("archive-item", "Arquivar projeto…", "archive", "projects"),
    ];
  }
  if (kind === "group" || kind === "stage") {
    const g = grp(id);
    if (!g) return;
    if (kind === "stage") {
      const s = g.stages.find((s) => s.id === stage);
      if (!s) return;
      return [
        s.name,
        (s.manualEntry ? "" : row("new-group-card", "Criar tarefa nesta etapa", "plus", s.id)) +
          row("edit-flow", "Editar etapa…", "settings", s.id),
      ];
    }
    return [
      g.name,
      row("group-nav", "Abrir grupo", "board") +
        row("new-group-card", "Nova tarefa…", "plus") +
        separator +
        row("group-form", "Configurar grupo…", "settings") +
        row("edit-flow", "Editar fluxo…", "layers") + separator +
        row("archive-item","Arquivar grupo…","archive","groups"),
    ];
  }
  if (kind === "draft-flow") {
    return [
      "Fluxo de etapas",
      row("show-draft-flow", "Editar etapas", "board") +
        row("show-draft-flow", "Adicionar etapa", "plus", "add"),
    ];
  }
  if (kind === "draft-stage") {
    const stages = state.dialog?.stages;
    const s = stages?.find((s) => s.id === id);
    if (!s) return;
    return [
      s.name || "Nova etapa",
      row("select-stage", "Editar etapa", "edit") +
        row("add-stage-row", "Adicionar etapa", "plus") +
        separator +
        row("remove-stage", "Excluir etapa", "trash", "", {
          danger: true,
          disabled: stages.length === 1,
        }),
    ];
  }
  if (kind === "archived") {
    const archived = state.db.archived.find(
      (item) => item.kind === stage && item.id === id,
    );
    if (!archived) return;
    return [
      archived.name,
      row("restore-item", "Restaurar", "restore", stage) +
        separator +
        row("delete-item", "Excluir permanentemente…", "trash", stage, {
          danger: true,
        }),
    ];
  }
  const c = card(id);
  if (kind !== "card" || !c) return;
  const g = grp(c.group);
  if (moving) {
    const stages = g.stages
      .map((s) => {
        const current = s.id === c.stage;
        const auto = s.start && !c.demo;
        const title = current
          ? "Etapa atual"
          : s.manualEntry
            ? "Mover para esta etapa registra a sua aprovação" + (auto ? " e inicia o Codex" : "")
          : auto
            ? "Inicia o Codex ao entrar"
            : "";
        return menuItem("move-card", s.name, statusIcon(s.bucket), id, s.id, {
          disabled: current,
          title,
          end: current ? icon("check", 14) : auto ? icon("bolt", 14) : "",
        });
      })
      .join("");
    return [c.id, row("menu-back", "Mover para", "left") + separator + stages];
  }
  const busy = ["queued", "running"].includes(c.job);
  return [
    c.id,
    row("detail", "Abrir tarefa", "cards") +
      row("card-form", "Editar tarefa…", "edit") +
      row("open-thread", "Abrir no Codex", "terminal") +
      separator +
      row("menu-stages", "Mover para", "board", "", {
        disabled: busy || g.stages.length < 2,
        end: icon("chevron", 13),
      }) +
      row(
        "set-flag",
        c.needsUserAction
          ? "Desmarcar pendência para mim"
          : "Marcar como pendência para mim",
        "flag",
        c.needsUserAction ? "off" : "on",
      ) +
      separator +
      row("archive-item", "Arquivar tarefa…", "archive", "cards", {
        disabled: busy,
      }),
  ];
}

function closeContextMenu(restore = false) {
  if (!contextMenu.matches(":popover-open")) return;
  const anchor = menuSession?.anchor;
  contextMenu.hidePopover();
  menuSession = null;
  if (restore && anchor?.isConnected) anchor.focus({ preventScroll: true });
}

function showContextPage(moving = false) {
  const { source, x, y } = menuSession;
  const content = contextContents(source, moving);
  if (!content) return closeContextMenu();
  const [label, items] = content;
  menuSession.moving = moving;
  contextMenu.setAttribute(
    "aria-label",
    moving ? "Mover " + label + " para" : "Ações de " + label,
  );
  contextMenu.innerHTML =
    '<div class="menu-caption">' + esc(label) + "</div>" + items;
  contextMenu.showPopover();
  const gap = 6;
  contextMenu.style.left =
    Math.max(gap, Math.min(x, innerWidth - contextMenu.offsetWidth - gap)) +
    "px";
  contextMenu.style.top =
    Math.max(gap, Math.min(y, innerHeight - contextMenu.offsetHeight - gap)) +
    "px";
  contextMenu.scrollTop = 0;
  const focus = moving
    ? '[data-do="move-card"]:enabled'
    : '[role="menuitem"]:enabled';
  contextMenu.querySelector(focus)?.focus({ preventScroll: true });
}

function openContextMenu(event, keyboard) {
  const target = event.target;
  if (
    target.closest(
      "input, textarea, select, [contenteditable=true], #context-menu",
    )
  )
    return;
  const source = target.closest("[data-context]");
  if (!source || state.dragging || stageDrag) return;
  if (
    state.dialog &&
    (!overlay.contains(source) ||
      !["group-form", "search"].includes(state.dialog.type))
  )
    return;
  if (
    state.dialog?.type === "group-form" &&
    !["draft-stage", "draft-flow"].includes(source.dataset.context)
  )
    return;
  const anchor =
    target.closest("button") ||
    source.querySelector("button") ||
    document.activeElement;
  const bounds = source.getBoundingClientRect();
  event.preventDefault();
  event.stopPropagation();
  closePicker();
  menuSession = {
    source,
    anchor,
    x: keyboard ? bounds.left : event.clientX,
    y: keyboard ? bounds.bottom : event.clientY,
  };
  showContextPage();
}

document.addEventListener("contextmenu", (e) =>
  openContextMenu(e, !e.button && !e.clientX && !e.clientY),
);
contextMenu.addEventListener("click", (e) => {
  const button = e.target.closest("[data-do]");
  if (!button || button.disabled) return;
  e.stopPropagation();
  if (button.dataset.do === "menu-stages") return showContextPage(true);
  if (button.dataset.do === "menu-back") {
    showContextPage();
    contextMenu.querySelector('[data-do="menu-stages"]')?.focus();
    return;
  }
  closeContextMenu();
  doAction(button).catch((err) => toast(errorText(err)));
});
document.addEventListener(
  "keydown",
  (e) => {
    if (!contextMenu.matches(":popover-open")) {
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))
        openContextMenu(e, true);
      return;
    }
    e.stopPropagation();
    const buttons = [
      ...contextMenu.querySelectorAll('[role="menuitem"]:enabled'),
    ];
    const index = buttons.indexOf(document.activeElement);
    switch (e.key) {
      case "Tab":
        closeContextMenu(true);
        return;
      case "Escape":
        closeContextMenu(true);
        break;
      case "ArrowLeft":
        if (menuSession.moving)
          contextMenu.querySelector('[data-do="menu-back"]').click();
        break;
      case "ArrowRight":
        if (buttons[index]?.dataset.do === "menu-stages")
          buttons[index].click();
        break;
      case "ArrowDown":
        buttons[(index + 1) % buttons.length]?.focus();
        break;
      case "ArrowUp":
        buttons[(index + buttons.length - 1) % buttons.length]?.focus();
        break;
      case "Home":
        buttons[0]?.focus();
        break;
      case "End":
        buttons.at(-1)?.focus();
        break;
      case "Enter":
      case " ":
        buttons[index]?.click();
        break;
      default:
        return;
    }
    e.preventDefault();
  },
  true,
);
window.addEventListener("resize", () => closeContextMenu());
window.addEventListener("blur", () => closeContextMenu());
window.addEventListener(
  "scroll",
  (e) => {
    if (!(e.target instanceof Node) || !contextMenu.contains(e.target))
      closeContextMenu();
  },
  true,
);
