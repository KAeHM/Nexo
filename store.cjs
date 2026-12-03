const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { seeds, templates } = require("./seed.cjs");
const { readTimelines } = require("./timelines.cjs");
const { tables, prepareArchive, archiveActions } = require("./archive.cjs");
const { createMedia,projectImages } = require("./media.cjs");

const buckets = ["backlog", "active", "review", "done"];
const colors = ["purple", "teal", "blue", "amber", "rose"];
const priorities = ["Baixa", "Média", "Alta"];
function labels(values) {
  if (!Array.isArray(values)) throw Error("Informe uma lista de etiquetas.");
  const result = new Map();
  for (const raw of values) {
    if (typeof raw !== "string" || raw.trim().length > 45)
      throw Error("Use até 45 caracteres em cada etiqueta.");
    const name = raw.trim().normalize("NFC"),
      key = name.toLocaleLowerCase("pt-BR");
    if (name && !result.has(key)) result.set(key, name);
  }
  return [...result.values()];
}
function decode(kind, json) {
  const data = JSON.parse(json);
  if (kind === "cards") {
    data.tags ??= data.tag ? [data.tag] : [];
    data.needsUserAction ??= false;
  }
  return data;
}
function string(v, max = 8000) {
  return String(v ?? "")
    .trim()
    .slice(0, max);
}
function required(v, label, max = 150) {
  const value = string(v, max);
  if (!value) throw Error("Informe " + label + ".");
  return value;
}
function slug(v) {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
function checkPick(v, choices) {
  if (!choices.includes(v)) throw Error("Opção inválida.");
  return v;
}
function defaultFile() {
  return (
    process.env.NEXO_DB ||
    path.join(
      process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support")
        : process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"),
      "Nexo",
      "workspace.sqlite",
    )
  );
}
function openStore(file = defaultFile()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=8000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS records(kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(kind,id));
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, card TEXT, project TEXT, text TEXT);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE IF NOT EXISTS activity_sources(card TEXT, source TEXT, PRIMARY KEY(card,source));
    CREATE TABLE IF NOT EXISTS labels(key TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS requests(key TEXT PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL);`);
  const rawAll = (kind) =>
    db
      .prepare("SELECT data FROM records WHERE kind=? ORDER BY rowid")
      .all(kind)
      .map((r) => decode(kind, r.data));
  const rawGet = (kind, id) => {
    const row = db
      .prepare("SELECT data FROM records WHERE kind=? AND id=?")
      .get(kind, id);
    if (!row) throw Error("Registro não encontrado.");
    return decode(kind, row.data);
  };
  prepareArchive(db);
  const media = createMedia(db);
  const all = kind => db.prepare("SELECT data FROM " + tables[kind] + " ORDER BY ordinal")
    .all().map(r => decode(kind,r.data));
  const get = (kind,id) => {
    const row = db.prepare("SELECT data FROM " + tables[kind] + " WHERE id=?").get(id);
    if (!row) throw Error("Registro arquivado ou não encontrado.");
    return decode(kind,row.data);
  };
  const put = (kind, obj) =>
    db
      .prepare(
        "INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data",
      )
      .run(kind, obj.id, JSON.stringify(obj));
  const event = (
    message,
    project = "",
    card = "",
    motion = null,
    at = Date.now(),
    groupId = "",
  ) =>
    db
      .prepare(
        "INSERT INTO events(at,card,project,text,motion,group_id) VALUES(?,?,?,?,?,?)",
      )
      .run(at, card, project, message, motion && JSON.stringify(motion),groupId);
  const position = (stage) => ({ stage: stage.id, bucket: stage.bucket });
  const txn = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const ret = fn();
      db.exec("COMMIT");
      return ret;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  txn(() => {
    if (!db.prepare("PRAGMA table_info(events)").all().some(c => c.name === "group_id")) {
      db.exec("ALTER TABLE events ADD COLUMN group_id TEXT NOT NULL DEFAULT ''");
      const assign = db.prepare("UPDATE events SET group_id=? WHERE project=? AND card='' AND text IN (?,?)");
      for (const g of rawAll("groups")) assign.run(g.id,g.project,"Grupo criado: " + g.name,"Grupo atualizado: " + g.name);
    }
    if (
      !db
        .prepare("PRAGMA table_info(events)")
        .all()
        .some((column) => column.name === "kind")
    ) {
      db.exec(
        "ALTER TABLE events ADD COLUMN kind TEXT NOT NULL DEFAULT 'event'",
      );
    }
    db.exec("CREATE INDEX IF NOT EXISTS events_by_card ON events(card,seq)");
    if (
      !db
        .prepare("PRAGMA table_info(events)")
        .all()
        .some((column) => column.name === "motion")
    ) {
      db.exec("ALTER TABLE events ADD COLUMN motion TEXT");
      readTimelines(db, rawAll("cards"), rawAll("groups"), true);
    }
    if (db.prepare("SELECT value FROM meta WHERE key='schema'").get()) return;
    const initial = seeds();
    for (const [kind, items] of Object.entries(initial))
      for (const item of items) put(kind, item);
    const examples = [];
    for (const c of initial.cards) {
      const g = initial.groups.find((group) => c.group === group.id);
      const target = g.stages.find((s) => s.id === c.stage);
      const first = g.stages[0];
      const steps = [first];
      if (["review", "done"].includes(target.bucket))
        steps.push(g.stages.find((s) => s.bucket === "active"));
      if (target.id !== first.id) steps.push(target);
      steps.forEach((s, i) =>
        examples.push({
          at:
            i === 0
              ? c.created
              : c.created +
                Math.round(((c.updated - c.created) * i) / (steps.length - 1)),
          message: i ? "Movida para " + s.name + "." : "Tarefa criada.",
          project: g.project,
          card: c.id,
          motion: position(s),
        }),
      );
    }
    for (const e of examples.sort((a, b) => a.at - b.at))
      event(e.message, e.project, e.card, e.motion, e.at);
    event("Workspace criado com tarefas de exemplo.");
    db.prepare("INSERT INTO meta VALUES(?,?)").run("schema", "1");
  });
  txn(() => {
    if (db.prepare("SELECT 1 FROM meta WHERE key='label_catalog'").get())
      return;
    const add = db.prepare("INSERT OR IGNORE INTO labels VALUES(?,?)");
    for (const c of all("cards"))
      for (const name of c.tags) add.run(name.toLocaleLowerCase("pt-BR"), name);
    db.prepare("INSERT INTO meta VALUES('label_catalog','1')").run();
  });
  const version = () => db.prepare("SELECT MAX(seq) AS n FROM events").get().n;
  const archive = archiveActions({ db, rawGet, rawAll, put, txn, event });
  txn(() => {
    if (db.prepare("SELECT 1 FROM meta WHERE key='card_sequences_initialized'").get()) return;
    const remember = db.prepare("INSERT INTO card_sequences VALUES(?,?) ON CONFLICT(prefix) DO UPDATE SET n=MAX(n,excluded.n)");
    for (const c of rawAll("cards")) {
      const parts = /^([A-Z][A-Z0-9]*)-(\d+)$/.exec(c.id);
      if (parts) remember.run(parts[1],Number(parts[2]));
    }
    db.prepare("INSERT INTO meta VALUES('card_sequences_initialized','1')").run();
  });
  archive.purge();
  const issueEvents = (id) => {
    get("cards", id);
    return db
      .prepare(
        `SELECT e.seq,at,text,kind,markdown,images FROM events e LEFT JOIN event_content ec ON ec.seq=e.seq
          WHERE card=? ORDER BY at DESC,e.seq DESC`,
      )
      .all(id).map(e => ({...e,images:JSON.parse(e.images || "[]")}));
  };
  function snapshot() {
    db.exec("BEGIN");
    try {
      const state = {
        projects: all("projects"),
        groups: all("groups"),
        cards: all("cards"),
        archived: archive.list(),
        events: db
          .prepare(`SELECT * FROM events e WHERE (e.card='' OR EXISTS(SELECT 1 FROM active_cards c WHERE c.id=e.card))
            AND (e.project='' OR EXISTS(SELECT 1 FROM active_projects p WHERE p.id=e.project))
            AND (e.group_id='' OR EXISTS(SELECT 1 FROM active_groups g WHERE g.id=e.group_id))
            ORDER BY at DESC,seq DESC LIMIT 150`)
          .all(),
        version: version(),
        templates,
        labels: db
          .prepare("SELECT name FROM labels ORDER BY name")
          .all()
          .map((r) => r.name),
      };
      state.timelines = readTimelines(db, state.cards, state.groups);
      db.exec("COMMIT");
      return state;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function context(id) {
    const c = get("cards", id),
      g = get("groups", c.group),
      p = get("projects", g.project),
      s = g.stages.find((v) => v.id === c.stage);
    return {
      board: "Nexo",
      project: p.name,
      folder: c.worktree || p.folder,
      projectInstructions: p.notes,
      group: g.name,
      groupInstructions: g.notes,
      stage: s.name,
      stageId: s.id,
      stages: g.stages.map(({id,name,bucket,start,manualEntry}) => ({id,name,bucket,start,manualEntry:!!manualEntry})),
      stageInstructions: s.instruction,
      ...(s.suggestedLabels?.length ? { stageLabelOptions: s.suggestedLabels } : {}),
      ...(s.manualEntry ? { manualApproval: c.manualApproval?.stage === s.id ? c.manualApproval : null } : {}),
      card: c.id,
      title: c.title,
      description: c.body,
      images: c.images || [],
      acceptance: c.accept,
      labels: c.tags,
      needsUserAction: c.needsUserAction,
      pendingAction: c.needsUserAction ? c.pendingAction || "" : "",
      branch: c.branch,
      thread: c.thread,
    };
  }
  function mutate(action, payload = {}, source = "") {
    return txn(() => {
      const result = change(action, payload, source);
      if (action === "release-note" && payload.integratedStage) {
        const origin = get("cards", payload.card);
        const stage = get("groups", origin.group).stages.find(s => s.id === payload.integratedStage);
        if (!stage || stage.manualEntry || stage.start || stage.bucket !== "review") throw Error("Etapa de integração inválida.");
        if (origin.stage !== stage.id && get("groups", origin.group).stages.find(s => s.id === origin.stage)?.bucket !== "done")
          change("move", {id: origin.id, stage: stage.id}, "release-merge");
      }
      return result;
    });
  }
  function change(action, payload, source) {
      const a = payload;
      let obj;
      if (a.requestKey) {
        const prior = db
          .prepare("SELECT kind,id FROM requests WHERE key=?")
          .get(action + ":" + string(a.requestKey, 300));
        if (prior) return get(prior.kind, prior.id);
      }
      function finish(kind, record, msg, pid, cid = "", motion = null) {
        if (kind === "cards" && record.tags)
          for (const name of record.tags)
            db.prepare("INSERT OR IGNORE INTO labels VALUES(?,?)").run(
              name.toLocaleLowerCase("pt-BR"),
              name,
            );
        put(kind, record);
        event(msg, pid, cid, motion,Date.now(),kind === "groups" ? record.id : "");
        if (a.requestKey)
          db.prepare("INSERT INTO requests VALUES(?,?,?)").run(
            action + ":" + string(a.requestKey, 300),
            kind,
            record.id,
          );
        return record;
      }
      if (action === "project") {
        const p = a.id
          ? get("projects", a.id)
          : { id: randomUUID(), icon: "layers" };
        p.name = required(a.name, "o nome");
        p.prefix = required(a.prefix, "a sigla", 8).toUpperCase();
        if (!/^[A-Z][A-Z0-9]{0,7}$/.test(p.prefix))
          throw Error(
            "Use uma sigla de até 8 letras ou números, começando com letra.",
          );
        if (
          rawAll("projects").some(
            (x) =>
              x.id !== p.id &&
              (x.prefix === p.prefix ||
                x.name.toLocaleLowerCase() === p.name.toLocaleLowerCase()),
          )
        )
          throw Error("Este nome ou sigla já está em uso.");
        p.folder = string(a.folder, 1600);
        if (p.folder && !path.isAbsolute(p.folder))
          throw Error("Selecione uma pasta com caminho absoluto.");
        p.notes = string(a.notes);
        p.color = checkPick(a.color || "purple", colors);
        return finish(
          "projects",
          p,
          (a.id ? "Projeto atualizado: " : "Projeto criado: ") + p.name,
          p.id,
        );
      }
      if (action === "group") {
        const p = get("projects", required(a.project, "o projeto"));
        const g = a.id
          ? get("groups", a.id)
          : { id: randomUUID(), project: p.id };
        if (g.project !== p.id)
          throw Error("O grupo pertence a outro projeto.");
        if (a.expectedUpdated != null && a.expectedUpdated !== (g.updated ?? 0))
          throw Error(
            "Outro chat atualizou este grupo. Reabra as configurações para editar a versão atual.",
          );
        g.name = required(a.name, "o nome do grupo");
        if (
          rawAll("groups").some(
            (x) =>
              x.id !== g.id &&
              x.project === p.id &&
              x.name.toLocaleLowerCase() === g.name.toLocaleLowerCase(),
          )
        )
          throw Error("Já existe um grupo com este nome.");
        g.notes = string(a.notes);
        g.mode = checkPick(a.mode || g.mode || "read", ["read", "project", "worktree"]);
        const source = a.stages || templates[a.template || "general"];
        if (!Array.isArray(source) || !source.length || source.length > 24)
          throw Error("Defina de 1 a 24 etapas.");
        const stages = source.map((s) => ({
          id: required(s.id, "o ID da etapa", 70),
          name: required(s.name, "o nome da etapa", 70),
          bucket: checkPick(s.bucket, buckets),
          instruction: string(s.instruction, 3000),
          start: !!s.start,
          ...(s.manualEntry ? { manualEntry: true } : {}),
          ...(s.suggestedLabels?.length ? { suggestedLabels: labels(s.suggestedLabels) } : {}),
        }));
        if (stages.every(s => s.manualEntry))
          throw Error("Escolha pelo menos uma etapa em que seja possível criar tarefas.");
        if (new Set(stages.map((s) => s.id)).size !== stages.length)
          throw Error("Cada etapa precisa de um ID diferente.");
        if (
          rawAll("cards").some(
            (c) => c.group === g.id && !stages.some((s) => s.id === c.stage),
          )
        )
          throw Error("Uma das etapas removidas ainda contém tarefas ativas ou arquivadas.");
        if (a.id) {
          for (const c of rawAll("cards").filter((card) => card.group === g.id)) {
            const before = g.stages.find((s) => s.id === c.stage);
            const after = stages.find((s) => s.id === c.stage);
            if (before.bucket !== after.bucket)
              event("Categoria da etapa atualizada.", p.id, c.id, {
                ...position(after),
                reclassified: true,
              });
          }
        }
        g.stages = stages;
        g.updated = Date.now();
        return finish(
          "groups",
          g,
          (a.id ? "Grupo atualizado: " : "Grupo criado: ") + g.name,
          p.id,
        );
      }
      if (action === "release-note") {
        const origin = get("cards", a.card), target = get("groups", a.group);
        const stage = target.stages.find(s => s.id === a.stage);
        if (get("groups", origin.group).project !== target.project || !stage || stage.bucket !== "backlog" || stage.start || stage.manualEntry)
          throw Error("Selecione o backlog de Releases no mesmo projeto.");
        if (!Number.isSafeInteger(a.pr) || a.pr < 1 || !/^[0-9a-f]{40}$/.test(a.sha))
          throw Error("Informe a PR e o SHA completo do merge.");
        const note = required(a.note, "a nota de changelog", 1000).replace(/\s+/g, " ");
        const channels = labels(a.channels).sort();
        const key = origin.id + "/pr-" + a.pr;
        const entry = { card: origin.id, pr: a.pr, sha: a.sha, channels, note };
        const cards = all("cards").filter(c => c.group === target.id);
        const owner = cards.find(c => Object.hasOwn(c.releaseNotes || {}, key));
        if (owner && JSON.stringify(owner.releaseNotes[key]) === JSON.stringify(entry)) return owner;
        if (owner && owner.stage !== stage.id) throw Error("A nota já pertence a um lote fechado para edição. Revise o corte.");
        const drafts = cards.filter(c => c.stage === stage.id && c.tags.includes("Release de versão"));
        if (drafts.length > 1) throw Error("Há dois rascunhos de release abertos. Consolide o lote antes de continuar.");
        const draft = owner || drafts[0] || change("card", { group: target.id, stage: stage.id,
          title: "Próxima release de " + get("projects", target.project).name, body: "", tags: ["Release de versão"] }, source);
        const entries = { ...draft.releaseNotes, [key]: entry };
        const marker = "## Changelog do lote";
        const section = Object.values(entries).map(e => "- " + e.card + " · PR #" + e.pr + " · " + e.channels.join(", ") + " · " + e.sha + "\n  " + e.note).join("\n");
        const start = "<!-- nexo-notas-inicio -->", end = "<!-- nexo-notas-fim -->";
        const block = start + "\n" + marker + "\n\n" + section + "\n" + end;
        const before = draft.body || "";
        const first = before.indexOf(start), last = before.indexOf(end);
        if ((first >= 0 || last >= 0) && (first < 0 || last < first)) throw Error("A seção de notas do lote foi editada. Restaure os marcadores.");
        draft.body = first >= 0 ? before.slice(0, first) + block + before.slice(last + end.length) : [before, block].filter(Boolean).join("\n\n");
        if (draft.body.length > 8000) throw Error("O rascunho atingiu o limite de descrição. Feche o corte antes de abrir outro lote.");
        draft.releaseNotes = entries;
        draft.updated = Date.now();
        return finish("cards", draft, "Changelog atualizado com " + origin.id + " e PR #" + a.pr + ".", target.project, draft.id);
      }
      const old = a.id ? get("cards", a.id) : null;
      const reason = string(a.pendingAction ?? old?.pendingAction, 600);
      if (a.needsUserAction === true && !reason && (source === "mcp" || source === "interface") &&
          (source === "mcp" || !old?.needsUserAction || a.pendingAction !== undefined))
        throw Error(source === "mcp" ? "Informe pendingAction com a ação concreta que depende do usuário." : "Descreva o que precisa de você para salvar a pendência.");
      const flagText = a.needsUserAction
        ? "Marcada como pendência para mim." + (reason ? " " + reason : "")
        : "Marcação de pendência para mim removida.";
      if (
        a.needsUserAction !== undefined &&
        typeof a.needsUserAction !== "boolean"
      )
        throw Error("A marcação de pendência deve ser verdadeira ou falsa.");
      if (action === "card") {
        const g = get("groups", old?.group || required(a.group, "o grupo"));
        const p = get("projects", g.project);
        if (
          old &&
          a.expectedUpdated != null &&
          a.expectedUpdated !== old.updated
        )
          throw Error(
            "O card mudou em outra sessão. Reabra-o para editar a versão atual.",
          );
        let id = old?.id;
        if (!id) {
          const { n } = db.prepare(`INSERT INTO card_sequences VALUES(?,1)
            ON CONFLICT(prefix) DO UPDATE SET n=n+1 RETURNING n`).get(p.prefix);
          id = p.prefix + "-" + String(n).padStart(3,"0");
        }
        obj = old || {
          id,
          group: g.id,
          stage: a.stage || g.stages.find(s => !s.manualEntry).id,
          created: Date.now(),
          thread: "",
          job: "",
          worktree: "",
          branch: "",
          messages: [],
          demo: false,
        };
        if (!g.stages.some((s) => s.id === obj.stage))
          throw Error("Etapa inválida.");
        if (!old && g.stages.find(s => s.id === obj.stage).manualEntry)
          throw Error("Esta etapa exige que o usuário mova uma tarefa existente pelo Nexo.");
        const previousPriority = old?.priority;
        const previousFlag = old?.needsUserAction ?? false;
        const previousReason = old?.pendingAction || "";
        obj.needsUserAction = a.needsUserAction ?? previousFlag;
        obj.pendingAction = obj.needsUserAction ? reason : "";
        const nextLabels = labels(
          a.tags ?? (a.tag !== undefined ? [a.tag] : old?.tags || []),
        );
        const onlyPriorityChanged =
          old &&
          old.title === a.title &&
          old.body === a.body &&
          old.accept === a.accept &&
          JSON.stringify(old.tags) === JSON.stringify(nextLabels) &&
          previousPriority !== a.priority;
        const contentChanged = !old || old.body !== a.body || old.accept !== a.accept;
        obj.title = required(a.title, "um título", 200);
        obj.body = string(a.body);
        obj.accept = string(a.accept);
        if (a.images !== undefined || contentChanged) {
          const uploads = projectImages(a.images ?? obj.images ?? [],contentChanged ? obj.body + "\n\n" + obj.accept : "",[obj.worktree,p.folder]);
          obj.images = media.replace(id,"card",uploads);
        }
        obj.tags = nextLabels;
        obj.tag = obj.tags[0] || "";
        obj.priority = checkPick(a.priority || "Média", priorities);
        if (!old && g.stages.find((s) => s.id === obj.stage).start) {
          obj.job = "queued";
          obj.prompt = "Comece o trabalho previsto para esta etapa.";
        }
        obj.updated = Date.now();
        const saved = finish(
          "cards",
          obj,
          old
            ? onlyPriorityChanged
              ? "Prioridade alterada de " +
                previousPriority +
                " para " +
                obj.priority +
                "."
              : "Tarefa editada."
            : "Tarefa criada.",
          p.id,
          id,
          old ? null : position(g.stages.find((s) => s.id === obj.stage)),
        );
        if (previousFlag !== obj.needsUserAction) event(flagText, p.id, id);
        else if (obj.needsUserAction && previousReason !== reason) event("Pendência atualizada. " + reason, p.id, id);
        return saved;
      }
      if (!old) throw Error("Informe o card.");
      const g = get("groups", old.group);
      if (action === "transfer") {
        const target = get("groups", a.group), stage = target.stages.find(s => s.id === a.stage);
        if (g.project !== target.project || !stage || stage.manualEntry || stage.start || stage.bucket !== "backlog")
          throw Error("Escolha uma etapa de backlog sem execução automática no mesmo projeto.");
        if (g.id === target.id && old.stage === stage.id) return old;
        if (["queued","running"].includes(old.job)) throw Error("Aguarde a execução da tarefa antes de transferi-la.");
        old.group = target.id;
        old.stage = stage.id;
        delete old.manualApproval;
        old.updated = Date.now();
        return finish("cards", old, "Transferida de " + g.name + " para " + target.name + " · " + stage.name + ".", target.project, old.id, position(stage));
      }
      if (action === "flag") {
        if (typeof a.needsUserAction !== "boolean")
          throw Error("Informe a marcação de pendência.");
        if (a.expectedUpdated != null && a.expectedUpdated !== old.updated)
          throw Error("O card mudou. Reabra a pendência para editar.");
        if (old.needsUserAction === a.needsUserAction && (!a.needsUserAction || reason === old.pendingAction)) return old;
        old.needsUserAction = a.needsUserAction;
        old.pendingAction = a.needsUserAction ? reason : "";
        old.updated = Date.now();
        return finish("cards", old, flagText, g.project, old.id);
      }
      if (action === "label") {
        const [name] = labels([required(a.name, "a etiqueta", 45)]);
        const key = name.toLocaleLowerCase("pt-BR");
        const previous = old.tags;
        old.tags = a.remove
          ? previous.filter((v) => v.toLocaleLowerCase("pt-BR") !== key)
          : labels([...previous, name]);
        if (previous.length === old.tags.length) return old;
        old.tag = old.tags[0] || "";
        old.updated = Date.now();
        return finish(
          "cards",
          old,
          (a.remove ? "Etiqueta removida: " : "Etiqueta adicionada: ") +
            name +
            ".",
          g.project,
          old.id,
        );
      }
      if (action === "comment") {
        const note = required(a.text, "um comentário", 8000);
        db.prepare(
          "INSERT INTO events(at,card,project,text,kind) VALUES(?,?,?,?,'comment')",
        ).run(Date.now(), old.id, g.project, note);
        return old;
      }
      if (action === "move") {
        const s = g.stages.find((x) => x.id === a.stage);
        if (!s) throw Error("Etapa inválida para este grupo.");
        if (old.stage === s.id) return old;
        if (s.manualEntry && source !== "interface")
          throw Error("A entrada nesta etapa exige aprovação manual pelo Nexo.");
        const finishing = old.job === "running" && (s.bucket === "done" || source === "release-merge") && !s.start && !s.manualEntry && old.chatState?.phase !== "queued";
        if (["queued", "running"].includes(old.job) && !finishing)
          throw Error(
            "Aguarde o Codex terminar ou interrompa a execução antes de mover a tarefa.",
          );
        if (s.manualEntry)
          old.manualApproval = { stage: s.id, from: old.stage, at: Date.now(), source: "interface" };
        else delete old.manualApproval;
        old.stage = s.id;
        old.updated = Date.now();
        if (s.start && !old.demo) {
          delete old.desktopDispatch;
          delete old.chatState;
          old.job = "queued";
          old.prompt =
            "Trabalhe na etapa " + s.name + " conforme o contexto atualizado.";
        }
        return finish(
          "cards",
          old,
          (s.manualEntry ? "Entrada aprovada manualmente em " : "Movida para ") + s.name + ".",
          g.project,
          old.id,
          position(s),
        );
      }
      if (action === "message") {
        if (["queued", "running"].includes(old.job))
          throw Error("O Codex já está trabalhando nesta tarefa.");
        if (old.demo)
          throw Error("Crie uma tarefa real para iniciar uma sessão do Codex.");
        old.prompt = required(a.text, "uma mensagem", 12000);
        delete old.desktopDispatch;
        delete old.chatState;
        old.job = "queued";
        old.updated = Date.now();
        return finish(
          "cards",
          old,
          "Mensagem na fila do Codex.",
          g.project,
          old.id,
        );
      }
      throw Error("Ação desconhecida.");
  }
  function jobUpdate(id, fn, msg) {
    return txn(() => {
      const c = get("cards", id);
      if (fn(c) === false) return c;
      c.updated = Date.now();
      put("cards", c);
      event(msg, get("groups", c.group).project, c.id);
      return c;
    });
  }
  function recordActivity(id, source, text, at = Date.now(), rich = null) {
    return txn(() => {
      const c = get("cards", id),
        group = get("groups", c.group);
      const note = required(text, "um resumo", 2400);
      const inserted = db
        .prepare(
          "INSERT OR IGNORE INTO activity_sources(card,source) VALUES(?,?)",
        )
        .run(id, source);
      let seq;
      if (inserted.changes) {
        seq = db.prepare(
          "INSERT INTO events(at,card,project,text,kind) VALUES(?,?,?,?,'codex')",
        ).run(at, id, group.project, note).lastInsertRowid;
      } else if (rich && !db.prepare("SELECT 1 FROM event_content ec JOIN events e ON ec.seq=e.seq WHERE e.card=? AND ec.source=?").get(id,source)) {
        // Rows created before rich activities had only a source key and a timestamp.
        seq = db.prepare(`SELECT e.seq FROM events e WHERE e.card=? AND e.at=? AND e.kind='codex' AND e.text=?
          AND NOT EXISTS(SELECT 1 FROM event_content ec WHERE ec.seq=e.seq) ORDER BY e.seq LIMIT 1`).get(id,at,note)?.seq;
      }
      if (seq && rich) {
        const items = source.startsWith("mcp/") ? projectImages(rich.images || [],rich.markdown,[c.worktree,get("projects",group.project).folder]) : rich.images || [];
        const images = media.replace(id,"event/" + seq,items);
        db.prepare("INSERT INTO event_content VALUES(?,?,?,?)").run(seq,source,string(rich.markdown,160000),JSON.stringify(images));
      }
      return { card: id, registered: !!inserted.changes };
    });
  }
  function correctInterruptedActivity(id, startedAt, completedAt, summary) {
    const previous = db.prepare(
      "SELECT MIN(seq) AS seq FROM events WHERE card=? AND at=? AND kind='codex' AND text='Rodada interrompida.' HAVING COUNT(*)=1",
    ).get(id, startedAt);
    if (!previous) return false;
    return txn(() => {
      get("cards", id);
      const removed = db.prepare("DELETE FROM events WHERE seq=? RETURNING project").get(previous.seq);
      if (!removed) return false;
      db.prepare(
        "INSERT INTO events(at,card,project,text,kind) VALUES(?,?,?,?,'codex')",
      ).run(completedAt, id, removed.project, summary);
      return true;
    });
  }
  return {
    file,
    db,
    archive,
    readImage: (id,image) => { get("cards",id); return media.read(id,image); },
    imageInputs: (id,images) => images.map(image => {
      const row = media.read(id,image.id);
      if (!row) throw Error("Anexo da tarefa indisponível.");
      return {type:"input_image",image_url:"data:" + row.mime + ";base64," + Buffer.from(row.data).toString("base64")};
    }),
    all,
    get,
    context,
    issueEvents,
    mutate,
    snapshot,
    version,
    jobUpdate,
    rememberThreadFlag: (id, thread, value, images) =>
      txn(() => {
        const c = get("cards", id);
        if (c.thread === thread) {
          c.threadNeedsUserAction = value;
          if (images !== undefined) c.threadImageIds = images;
          put("cards", c);
        }
      }),
    recordActivity,
    correctInterruptedActivity,
    hasActivity: (id, source) =>
      !!db
        .prepare("SELECT 1 FROM activity_sources WHERE card=? AND source=?")
        .get(id, source),
    markActivityScan: (id,source) => txn(() => {
      get("cards",id);
      db.prepare("INSERT OR IGNORE INTO activity_sources VALUES(?,?)").run(id,source);
    }),
    close: () => db.close(),
  };
}
module.exports = { openStore, defaultFile, slug };
