function needsAttention(c) {
  const bucket = stageOf(c).bucket;
  return (
    needsMe(c) ||
    bucket === "review" ||
    (bucket !== "done" && c.job === "error")
  );
}

function formatElapsed(ms) {
  if (ms == null) return "—";
  if (ms < 60000) return "< 1 min";
  if (ms < 3600000) return Math.floor(ms / 60000) + " min";
  const hours = Math.floor(ms / 3600000);
  if (hours < 24) return hours + " h";
  const days = Math.floor(hours / 24);
  return (
    days + " d" + (days < 7 && hours % 24 ? " " + (hours % 24) + " h" : "")
  );
}

function shortDate(at) {
  return new Date(at).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

function periodReport(cards, days, now = Date.now()) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - days + 1);
  const start = +day;
  const bins = [];
  const span = days === 7 ? 1 : 7;
  while (+day <= now) {
    const from = +day;
    day.setDate(
      day.getDate() + (bins.length === 0 && days % span ? days % span : span),
    );
    bins.push({ from, until: +day, opened: 0, closed: 0 });
  }
  const add = (at, field) => {
    if (at < start || at > now) return;
    const bin = bins.find((b) => at < b.until);
    if (bin) bin[field]++;
  };
  const durations = [];
  let created = 0,
    completed = 0;
  for (const c of cards) {
    if (c.created >= start && c.created <= now) {
      add(c.created, "opened");
      created++;
    }
    // Attribute each ticket to its last completion within this period, including reopened work.
    const finish = state.db.timelines[c.id]?.finishes.findLast(
      (f) => f.at >= start && f.at <= now,
    );
    if (!finish) continue;
    completed++;
    add(finish.at, "closed");
    if (finish.duration != null) durations.push(finish.duration);
  }
  durations.sort((a, b) => a - b);
  const mid = Math.floor(durations.length / 2);
  const median = durations.length
    ? (durations[mid] + durations[Math.floor((durations.length - 1) / 2)]) / 2
    : null;
  return { bins, created, completed, median, sample: durations.length };
}

function hubMatches(c, slice) {
  if (!slice) return true;
  if (slice.type === "stage")
    return c.group === slice.group && c.stage === slice.stage;
  if (slice.type === "pending") return needsAttention(c);
  return (stageOf(c).bucket === "done") === (slice.type === "done");
}

function hubActions() {
  return `<div class="hub-actions">${ib("manage-groups", "layers", "Gerenciar grupos", state.project)}${ib("group-form", "plusGroup", "Adicionar grupo", "", state.project)}${ib("project-form", "settings", "Configurar projeto", state.project)}${ib("archive-item","archive","Arquivar projeto",state.project,"projects")}${taskActions()}</div>`;
}

function stat(label, value, note, symbol, tone, slice) {
  const inner = `<span class="stat-head"><i class="stat-symbol ${tone}">${icon(symbol, 15)}</i>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small>`;
  return slice
    ? btn("hub-slice", inner, "hub-stat", slice)
    : `<div class="hub-stat" title="Mediana entre a primeira entrada registrada em andamento e a conclusão, no ciclo mais recente concluído no período.">${inner}</div>`;
}

function ticketChart(report) {
  const max = Math.max(1, ...report.bins.flatMap((b) => [b.opened, b.closed]));
  const qty = (n, label) => n + " " + label + (n === 1 ? "" : "s");
  const bars = report.bins
    .map((b, i) => {
      const from = shortDate(b.from),
        to = shortDate(b.until - 1);
      const caption = from === to ? from : from + " a " + to;
      const description =
        caption +
        " · " +
        qty(b.opened, "criado") +
        " · " +
        qty(b.closed, "concluído");
      const showLabel =
        report.bins.length < 10 || i % 2 === 0 || i === report.bins.length - 1;
      return `<div class="chart-column" tabindex="0" aria-label="${esc(description)}" data-tip="${esc(description)}"><div class="chart-pair"><i style="height:${(100 * b.opened) / max}%"></i><i style="height:${(100 * b.closed) / max}%"></i></div><small>${showLabel ? from : ""}</small></div>`;
    })
    .join("");
  return `<section class="hub-panel throughput"><div class="panel-title"><h2>Fluxo de tickets</h2><label class="period-control">${icon("clock", 13)}<span class="sr-only">Período das métricas</span>${select(
    "hubDays",
    [
      [7, "7 dias"],
      [30, "30 dias"],
      [90, "90 dias"],
    ],
    state.hubDays,
  )}</label></div>
    <div class="chart-legend"><span><i></i>Criados <b>${report.created}</b></span><span><i></i>Concluídos <b>${report.completed}</b></span></div>
    ${report.created || report.completed ? `<div class="hub-chart"><div class="chart-scale" aria-hidden="true"><span>${max}</span><span>0</span></div><div class="chart-bars">${bars}</div></div>` : '<div class="hub-quiet">Nenhum ticket criado ou concluído no período.</div>'}</section>`;
}

function pendingPanel(cards, now) {
  const byAge = (c) => state.db.timelines[c.id]?.entered ?? Infinity;
  const pending = cards
    .slice()
    .sort((a, b) => byAge(a) - byAge(b) || a.id.localeCompare(b.id));
  const rows = pending
    .slice(0, 3)
    .map((c) => {
      const age = byAge(c);
      const label = c.needsUserAction
        ? pendingText(c)
        : c.job === "error"
          ? "Falha na execução do Codex"
          : stageOf(c).name;
      return btn(
        "detail",
        `<span class="queue-copy"><strong>${esc(c.title)}</strong><small>${esc(c.id)} <i>·</i> ${esc(grp(c.group).name)} <i>·</i> ${esc(label)}</small></span>${Number.isFinite(age) ? '<span class="queue-age" title="Tempo na etapa">' + icon("clock", 12) + '<time data-entered="' + age + '">' + esc(formatElapsed(now - age)) + "</time></span>" : ""}${icon("chevron", 13)}`,
        "queue-task",
        c.id,
      );
    })
    .join("");
  return `<section class="hub-panel"><div class="panel-title"><h2>Pendências do projeto <small>${cards.length}</small></h2>${ib("hub-slice", "arrow", "Ver todas as pendências do projeto", "pending")}</div>${rows || '<div class="hub-quiet">' + icon("check", 18) + "<span>Nenhuma tarefa aguarda revisão ou atenção.</span></div>"}</section>`;
}

function groupOverview(groups, cards) {
  const rows = groups
    .map((g) => {
      const items = cards.filter((c) => c.group === g.id);
      const chips = g.stages
        .map((s) => {
          const count = items.filter((c) => c.stage === s.id).length;
          return btn(
            "hub-stage",
            statusIcon(s.bucket) + esc(s.name) + " <b>" + count + "</b>",
            "stage-chip" + (count ? "" : " unoccupied"),
            g.id,
            s.id,
          );
        })
        .join("");
      return `<div class="hub-group" ${contextAttrs("group", g.id)}><div class="hub-group-head">${btn("group-nav", esc(g.name) + icon("chevron", 13), "group-title", g.id)}<small>${esc(plural(items.length, "ticket", "tickets"))}</small>${ib("group-form", "settings", "Configurar " + g.name, g.id)}</div><div class="stage-summary">${chips}</div></div>`;
    })
    .join("");
  return `<section class="hub-panel hub-groups"><div class="panel-title"><h2>Grupos <small>${groups.length}</small></h2></div>${rows || '<div class="hub-quiet">Adicione o primeiro grupo para organizar os tickets deste projeto.</div>'}</section>`;
}

function hubPage() {
  const p = proj(state.project);
  const cards = visible();
  const groups = state.db.groups.filter((g) => g.project === p.id);
  const slice = state.hubSlice;
  const header = `<header class="hub-head"><div ${contextAttrs("project", p.id)}><div class="scope-line">${pIcon(p, true)} Central do projeto</div><h1>${esc(p.name)}</h1></div>${hubActions()}</header>`;
  const filter = appliedFilters();
  if (slice) {
    const group = slice.type === "stage" && grp(slice.group);
    const name = group
      ? group.name +
        " / " +
        (group.stages.find((s) => s.id === slice.stage)?.name || "Etapa")
      : {
          pending: "Pendências do projeto",
          open: "Tickets em aberto",
          done: "Tickets concluídos",
        }[slice.type];
    return `<div class="project-hub hub-drill">${header}${filter}${btn("hub-back", icon("left", 13) + "Voltar à central", "btn-plain")}<h2>${esc(name)} <small>${cards.length}</small></h2>${list(cards)}</div>`;
  }
  const now = Date.now();
  const report = periodReport(cards, state.hubDays, now);
  const pending = cards.filter(needsAttention);
  const done = cards.filter((c) => stageOf(c).bucket === "done").length;
  const metrics =
    stat(
      "Pendências do projeto",
      pending.length,
      "Marcadas, em revisão ou com falha",
      "inbox",
      "amber",
      "pending",
    ) +
    stat(
      "Em aberto",
      cards.length - done,
      "Tickets abertos agora",
      "cards",
      "violet",
      "open",
    ) +
    stat(
      "Concluídos",
      done,
      "Tickets concluídos agora",
      "check",
      "mint",
      "done",
    ) +
    stat(
      "Tempo de realização",
      formatElapsed(report.median),
      report.sample
        ? "Mediana · " +
            plural(report.sample, "ticket", "tickets") +
            " em " +
            state.hubDays +
            " dias"
        : "Sem ciclos medidos em " + state.hubDays + " dias",
      "clock",
      "blue",
    );
  return `<div class="project-hub">${header}${filter}<div class="hub-stats">${metrics}</div><div class="hub-middle">${pendingPanel(pending, now)}${ticketChart(report)}</div>${groupOverview(groups, cards)}</div>`;
}
