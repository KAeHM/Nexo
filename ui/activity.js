const activitySources = {
  codex: { label: "Codex", icon: "terminal" },
  nexo: { label: "Nexo", icon: "layers" },
  comment: { label: "Comentário local", icon: "chat" },
};
const activityClock = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const activityDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long" });

function activityFeed(events, issue = null) {
  const filter = state.activitySource[issue ? "issue" : "workspace"];
  const days = [];
  const sources = new Set();
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  // Both store queries return time descending, with the sequence as tiebreaker.
  for (const event of events) {
    const source = event.kind === "codex" || event.kind === "comment" ? event.kind : "nexo";
    sources.add(source);
    if (filter !== "all" && filter !== source) continue;
    const date = new Date(Number(event.at));
    const dayKey = date.toDateString();
    let day = days.at(-1);
    if (day?.key !== dayKey) {
      const label = dayKey === today.toDateString() ? "Hoje" : dayKey === yesterday.toDateString() ? "Ontem" : activityDate.format(date);
      day = { key: dayKey, label, groups: [] };
      days.push(day);
    }
    const scope = issue?.id || event.card || event.group_id || event.project || "";
    let group = day.groups.at(-1);
    if (!group || group.source !== source || group.scope !== scope) {
      group = { source, scope, events: [] };
      day.groups.push(group);
    }
    group.events.push(event);
  }
  const options = [["all", "Todas"], ...Object.entries(activitySources).filter(([id]) => sources.has(id) || filter === id).map(([id, s]) => [id, s.label])];
  const filters = options.length > 2 || filter !== "all" ? '<div class="feed-filters" role="group" aria-label="Filtrar atividade por origem">' + options.map(([id, label]) =>
    `<button type="button" ${action("activity-source", id)} aria-pressed="${id === filter}">${label}</button>`
  ).join("") + "</div>" : "";
  return filters + (days.length ? days.map(day => `<section class="feed-day"><h2 class="feed-date">${esc(day.label)}</h2>${day.groups.map(g => activityGroup(g, issue)).join("")}</section>`).join("") :
    empty(filter === "all" ? "Nenhuma atividade registrada" : "Nenhuma atividade desta origem"));
}

function activityGroup(group, issue) {
  const { label, icon: symbol } = activitySources[group.source];
  const first = group.events[0];
  const task = !issue && first.card ? card(first.card) : null;
  let context = "";
  if (task) {
    context = btn("activity-entry", `<span>${esc(task.id)}</span> ${esc(task.title)}`, "feed-context", task.id, first.seq);
  } else if (!issue) {
    const name = grp(first.group_id)?.name || proj(first.project)?.name;
    if (name) context = `<span class="feed-context">${esc(name)}</span>`;
  }
  const rows = group.events.map(e => {
    const date = new Date(Number(e.at));
    const time = `<time datetime="${date.toISOString()}" title="${esc(date.toLocaleString("pt-BR"))}">${activityClock.format(date)}</time>`;
    const link = task ? `<button type="button" class="feed-time-link" ${action("activity-entry", task.id, e.seq)} aria-label="Abrir evento das ${activityClock.format(date)} em ${esc(task.id)}">${time}</button>` : time;
    const body = issue && group.source !== "nexo" ? richText(e.markdown || e.text, issue.id, e.images) : `<p class="feed-text">${esc(e.text)}</p>`;
    return `<li class="feed-entry" data-event="${esc(e.seq ?? "creation")}"><div class="feed-body">${body}</div>${link}</li>`;
  }).join("");
  return `<div class="feed-group from-${group.source}"><div class="feed-group-head"><span class="feed-source">${icon(symbol, 14)} ${label}</span>${context}</div><ol class="feed-items">${rows}</ol></div>`;
}

function activityPage() {
  return `<div class="workspace-activity" data-feed-scroll="workspace"><section class="workspace-feed"><h1>Atividade</h1>${activityFeed(state.db.events)}</section></div>`;
}

// Keep the same event in view when a live update inserts entries above it.
function feedPosition() {
  const pane = root.querySelector("[data-feed-scroll]");
  if (!pane || !pane.scrollTop) return null;
  const top = pane.getBoundingClientRect().top;
  const entry = Array.from(pane.querySelectorAll("[data-event]")).find(el => el.getBoundingClientRect().bottom > top);
  return { key: pane.dataset.feedScroll, scroll: pane.scrollTop, id: entry?.dataset.event,
    offset: entry ? entry.getBoundingClientRect().top - top : 0 };
}

function restoreFeedPosition(position) {
  const pane = root.querySelector("[data-feed-scroll]");
  if (!position || pane?.dataset.feedScroll !== position.key) return;
  const entry = position.id && pane.querySelector(`[data-event="${CSS.escape(position.id)}"]`);
  pane.scrollTop = entry ? entry.getBoundingClientRect().top - pane.getBoundingClientRect().top - position.offset : position.scroll;
}
