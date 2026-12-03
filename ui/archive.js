function archivePage() {
  const sections = [
    ["projects", "Projetos", "layers"],
    ["groups", "Grupos", "board"],
    ["cards", "Tarefas", "cards"],
  ];
  const rows = state.db.archived;
  const date = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
  function row(item, symbol) {
    const detail =
      item.kind !== "cards"
        ? [item.detail, plural(item.cardCount, "tarefa", "tarefas")]
        : [item.id, item.detail];
    return `<article class="archive-row" ${contextAttrs("archived", item.id, item.kind)}><span class="archive-symbol">${icon(symbol, 16)}</span>
      <div class="archive-name"><strong>${esc(item.name)}</strong><small>${esc(detail.join(" · "))}</small></div>
      <time datetime="${new Date(item.expiresAt).toISOString()}">Expira em ${date.format(item.expiresAt)}</time>
      <div class="archive-actions">${btn("restore-item", icon("restore", 14) + "Restaurar", "btn subtle", item.id, item.kind)}
      ${ib("delete-item", "trash", "Excluir permanentemente", item.id, item.kind)}</div></article>`;
  }
  return `<section class="archive-page"><header><h1>Arquivados</h1>
    <p>Projetos, grupos e tarefas ficam disponíveis para restauração por 30 dias.</p></header>
    ${
      rows.length
        ? sections
            .map(([kind, title, symbol]) => {
              const items = rows.filter((item) => item.kind === kind);
              if (!items.length) return "";
              return `<section class="archive-section"><h2>${title} <span>${items.length}</span></h2>
        ${items.map((i) => row(i, symbol)).join("")}</section>`;
            })
            .join("")
        : empty(
            "Nenhum item arquivado",
            "Os itens que você arquivar aparecerão aqui.",
          )
    }</section>`;
}

function openArchiveDialog(type, kind, id) {
  const project = kind === "projects";
  let item;
  if (type === "delete-item") {
    item = state.db.archived.find((i) => i.kind === kind && i.id === id);
  } else {
    const record = project ? proj(id) : kind === "groups" ? grp(id) : card(id);
    if (record)
      item = {
        kind,
        id,
        name: record.name ?? record.title,
        cardCount: project
          ? state.db.cards.filter((c) => projectOf(c).id === id).length
          : kind === "groups" ? state.db.cards.filter(c => c.group === id).length : 1,
      };
  }
  if (item) {
    modal(type, { item });
    overlay.querySelector(".form-actions [data-do=close]")?.focus();
  }
}

function archiveDialog(d) {
  const { item } = d,
    project = item.kind === "projects",
    deleting = d.type === "delete-item";
  const noun = { projects:"projeto", groups:"grupo", cards:"tarefa" }[item.kind];
  const title = deleting
    ? "Excluir " + noun + " permanentemente?"
    : "Arquivar " + noun + "?";
  const count = plural(item.cardCount, "tarefa", "tarefas");
  let body;
  if (deleting)
    body = project
      ? `O Nexo excluirá os grupos, o histórico e ${count} deste projeto. Esta ação é irreversível.`
      : "A tarefa e seu histórico serão excluídos do Nexo. Esta ação é irreversível.";
  else
    body = project
      ? `O Nexo arquivará os grupos e ${count} deste projeto. Você pode restaurar o projeto em Arquivados por 30 dias.`
      : "A tarefa sairá do board. Você pode restaurá-la em Arquivados por 30 dias.";
  if (item.kind === "groups")
    body = deleting ? `O Nexo excluirá o fluxo, o histórico das tarefas e ${count} deste grupo. Esta ação é irreversível.` :
      `O fluxo e ${count} sairão do board. Você pode restaurar o grupo por 30 dias enquanto o projeto estiver ativo.`;
  const switchText = item.kind !== "cards"
    ? "Excluir também os chats vinculados no Codex (" + item.threadCount + ")"
    : "Excluir também o chat vinculado no Codex";
  const switchRow =
    deleting && item.threadCount
      ? `<label class="more-switch cleanup-switch"><input type="checkbox" role="switch" name="deleteChats"><span class="switch-track" aria-hidden="true"></span>${esc(switchText)}</label><small class="cleanup-note">A exclusão no Codex também alcança as conversas anexadas a esses chats.</small>`
      : "";
  return (
    dialogHead(title) +
    `<div class="archive-copy"><strong>${esc(item.kind !== "cards" ? item.name : item.id + " · " + item.name)}</strong>
    <p>${esc(body)}</p>${switchRow}<p class="archive-error" role="alert" hidden></p></div>
    <div class="form-actions">${btn("close", "Cancelar", "btn subtle")}
    ${btn("confirm-archive", deleting ? "Excluir permanentemente" : "Arquivar " + noun, "btn " + (deleting ? "danger-btn" : "primary"))}</div>`
  );
}

async function commitArchive() {
  const d = state.dialog;
  if (!d?.item || d.busy) return;
  const { item } = d;
  const deleting = d.type === "delete-item";
  const controls = [...overlay.querySelectorAll("button,input")];
  const includeChats =
    overlay.querySelector("[name=deleteChats]")?.checked === true;
  d.busy = true;
  controls.forEach((control) => {
    control.disabled = true;
  });
  try {
    await api.archive(
      deleting ? "delete" : "archive",
      item.kind,
      item.id,
      item.archivedAt,
      includeChats,
    );
    state.dialog = null;
    await refresh();
    toast(
      deleting
        ? "Exclusão concluída."
        : item.kind === "projects"
          ? "Projeto arquivado."
          : item.kind === "groups" ? "Grupo arquivado." : "Tarefa arquivada.",
    );
  } catch (error) {
    d.busy = false;
    controls.forEach((control) => {
      control.disabled = false;
    });
    const message = overlay.querySelector(".archive-error");
    if (message) {
      message.hidden = false;
      message.textContent = errorText(error);
    } else toast(errorText(error));
  }
}
