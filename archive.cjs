const retention = 30 * 24 * 60 * 60 * 1000;
const tables = {
  projects: "active_projects",
  groups: "active_groups",
  cards: "active_cards",
};

function prepareArchive(db) {
  db.exec(`
    CREATE TEMP VIEW active_projects AS SELECT id,data,rowid AS ordinal FROM records
      WHERE kind='projects' AND json_extract(data,'$.archivedAt') IS NULL;
    CREATE TEMP VIEW active_groups AS SELECT r.id,r.data,r.rowid AS ordinal FROM records r
      JOIN active_projects p ON p.id=json_extract(r.data,'$.project') WHERE r.kind='groups'
      AND json_extract(r.data,'$.archivedAt') IS NULL;
    CREATE TEMP VIEW active_cards AS SELECT r.id,r.data,r.rowid AS ordinal FROM records r
      JOIN active_groups g ON g.id=json_extract(r.data,'$.group') WHERE r.kind='cards'
      AND json_extract(r.data,'$.archivedAt') IS NULL;
    CREATE INDEX IF NOT EXISTS archive_expiry ON records(json_extract(data,'$.archivedAt'))
      WHERE json_extract(data,'$.archivedAt') IS NOT NULL;
    CREATE TABLE IF NOT EXISTS card_sequences(prefix TEXT PRIMARY KEY, n INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS remember_card_number AFTER INSERT ON records
      WHEN NEW.kind='cards' BEGIN
        INSERT INTO card_sequences VALUES(substr(NEW.id,1,instr(NEW.id,'-')-1),
          CAST(substr(NEW.id,instr(NEW.id,'-')+1) AS INTEGER))
        ON CONFLICT(prefix) DO UPDATE SET n=max(n,excluded.n);
      END;
  `);
}

function archiveActions({ db, rawGet, rawAll, put, txn, event }) {
  function members(kind, id) {
    if (kind === "cards") return { groups: [], cards: [rawGet(kind, id)] };
    const groups = kind === "groups" ? [rawGet("groups",id)] : rawAll("groups").filter((g) => g.project === id);
    const ids = new Set(groups.map((g) => g.id));
    return { groups, cards: rawAll("cards").filter((c) => ids.has(c.group)) };
  }
  function list() {
    const projects = new Map(rawAll("projects").map((p) => [p.id, p]));
    const groups = rawAll("groups");
    const byGroup = new Map(groups.map((g) => [g.id, g]));
    const cards = rawAll("cards");
    const byProject = Map.groupBy(cards, (c) => byGroup.get(c.group)?.project);
    const result = [];
    function add(kind, record, name, detail, children) {
      result.push({
        kind,
        id: record.id,
        name,
        detail,
        archivedAt: record.archivedAt,
        expiresAt: record.archivedAt + retention,
        cardCount: children.length,
        threadCount: new Set(children.map((c) => c.thread).filter(Boolean))
          .size,
      });
    }
    for (const p of projects.values()) {
      if (p.archivedAt != null)
        add("projects", p, p.name, p.prefix, byProject.get(p.id) || []);
    }
    for (const g of groups) {
      const p = projects.get(g.project);
      if (p && p.archivedAt == null && g.archivedAt != null)
        add("groups",g,g.name,p.name,cards.filter(c => c.group === g.id));
    }
    for (const c of cards) {
      if (c.archivedAt == null) continue;
      const g = byGroup.get(c.group),
        p = projects.get(g?.project);
      if (p && p.archivedAt == null && g.archivedAt == null)
        add("cards", c, c.title, p.name + " / " + g.name, [c]);
    }
    return result.sort(
      (a, b) => b.archivedAt - a.archivedAt || a.id.localeCompare(b.id),
    );
  }
  function validate(kind, id, expected) {
    if (!["cards", "groups", "projects"].includes(kind))
      throw Error("Item de arquivo inválido.");
    const record = rawGet(kind, id);
    if (expected !== undefined && record.archivedAt !== expected)
      throw Error("O arquivo mudou. Reabra a confirmação para continuar.");
    return record;
  }
  function verifyParent(kind, record) {
    if (kind === "projects") return;
    const group = kind === "groups" ? record : rawGet("groups",record.group);
    if (rawGet("projects", group.project).archivedAt != null)
      throw Error("Restaure o projeto primeiro.");
    if (kind === "cards" && group.archivedAt != null)
      throw Error("Restaure o grupo antes de alterar esta tarefa.");
  }
  function change(action, kind, id, expected, preparing = () => false) {
    return txn(() => {
      const record = validate(kind, id, expected);
      verifyParent(kind, record);
      const project =
        kind === "projects" ? id : kind === "groups" ? record.project : rawGet("groups", record.group).project;
      if (action === "archive") {
        if (record.archivedAt != null) return;
        if (
          members(kind, id).cards.some(
            (c) => preparing(c.id) || ["queued", "running"].includes(c.job),
          )
        )
          throw Error(
            "Aguarde o Codex terminar ou interrompa a execução antes de arquivar.",
          );
        record.archivedAt = Date.now();
      } else if (action === "restore") {
        if (record.archivedAt == null) throw Error("Este item já está ativo.");
        if (record.archivedAt + retention <= Date.now())
          throw Error("O prazo para restaurar este item terminou.");
        delete record.archivedAt;
      } else throw Error("Ação de arquivo inválida.");
      put(kind, record);
      const message =
        action === "archive"
          ? { cards: "Tarefa arquivada.", groups: "Grupo arquivado.", projects: "Projeto arquivado." }
          : { cards: "Tarefa restaurada.", groups: "Grupo restaurado.", projects: "Projeto restaurado." };
      event(message[kind], project, kind === "cards" ? id : "",null,Date.now(),kind === "groups" ? id : "");
    });
  }
  function removeRows(kind, id) {
    const { groups, cards } = members(kind, id);
    const drop = (type, key) => {
      db.prepare("DELETE FROM requests WHERE kind=? AND id=?").run(type, key);
      db.prepare("DELETE FROM records WHERE kind=? AND id=?").run(type, key);
    };
    for (const c of cards) {
      db.prepare("DELETE FROM events WHERE card=?").run(c.id);
      db.prepare("DELETE FROM activity_sources WHERE card=?").run(c.id);
      drop("cards", c.id);
    }
    for (const g of groups) {
      db.prepare("DELETE FROM events WHERE group_id=?").run(g.id);
      drop("groups",g.id);
    }
    if (kind === "projects") {
      db.prepare("DELETE FROM events WHERE project=?").run(id);
      drop(kind, id);
    }
    event(
      kind === "projects"
        ? "Projeto excluído do arquivo."
        : kind === "groups" ? "Grupo excluído do arquivo." : "Tarefa excluída do arquivo.",
    );
  }
  function archived(kind, id, expected) {
    const record = validate(kind, id, expected);
    if (record.archivedAt == null)
      throw Error("Arquive o item antes de excluir.");
    verifyParent(kind, record);
    return record;
  }
  function remove(kind, id, expected, alreadyValidated = false) {
    return txn(() => {
      // Another MCP process may have purged an expired record while Codex was responding.
      if (alreadyValidated && !db.prepare("SELECT 1 FROM records WHERE kind=? AND id=?").get(kind,id)) return;
      archived(kind, id, expected);
      removeRows(kind, id);
    });
  }
  function linkedChats(kind, id, expected) {
    archived(kind, id, expected);
    const selected = members(kind, id).cards;
    const ids = new Set(selected.map((c) => c.id));
    const threads = new Set(selected.map((c) => c.thread).filter(Boolean));
    if (rawAll("cards").some((c) => !ids.has(c.id) && threads.has(c.thread)))
      throw Error(
        "Um dos chats também está vinculado a outra tarefa. Desative a exclusão de chats para continuar.",
      );
    return [...threads];
  }
  function forgetDeletedChat(thread) {
    txn(() => {
      for (const c of rawAll("cards").filter((c) => c.thread === thread)) {
        c.thread = "";
        delete c.threadNeedsUserAction;
        put("cards", c);
        event(
          "Chat vinculado excluído do Codex.",
          rawGet("groups", c.group).project,
          c.id,
        );
      }
    });
  }
  const expired =
    db.prepare(`SELECT kind,id FROM records WHERE kind IN ('cards','groups','projects')
    AND json_extract(data,'$.archivedAt') <= ? ORDER BY kind`);
  function purge(now = Date.now()) {
    const cutoff = now - retention;
    if (!expired.get(cutoff)) return;
    txn(() => {
      for (const r of expired.all(cutoff)) removeRows(r.kind, r.id);
    });
  }
  return { list, change, remove, linkedChats, forgetDeletedChat, purge };
}
module.exports = { tables, prepareArchive, archiveActions };
