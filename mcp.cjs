const readline = require("node:readline");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { openStore } = require("./store.cjs");
const store = openStore();
const boardGuide = require("./board-guide.cjs");
const str = { type: "string" };
const images = {type:"array",maxItems:8,items:{type:"object",properties:{id:str,name:str,dataUrl:str,path:str},
  description:"Envie path de uma imagem na pasta do projeto ou worktree, ou name e dataUrl (PNG, JPEG, WebP ou GIF). Para manter um anexo da tarefa use o id existente."}};
const def = (name, description, properties, required = []) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  },
});
const stages = {
  type: "array",
  items: {
    type: "object",
    properties: {
      id: str,
      name: str,
      bucket: { enum: ["backlog", "active", "review", "done"] },
      instruction: str,
      start: { type: "boolean" },
      manualEntry: { type: "boolean", description: "Somente o usuário pode mover um card para esta etapa pela interface. A entrada registra uma aprovação no contexto." },
      suggestedLabels: { type: "array", items: str, description: "Etiquetas oferecidas primeiro no seletor desta etapa." },
    },
    required: ["id", "name", "bucket"],
  },
};
const tools = [
  def(
    "workspace",
    "Consulte projetos e grupos do board Nexo, IDs e etapas.",
    {},
  ),
  def("find_cards", "Busque cards no board. Por padrão exclui os exemplos.", {
    query: str,
    project: str,
    group: str,
    includeExamples: { type: "boolean" },
    needsUserAction: {
      type: "boolean",
      description:
        "Filtre pela marcação explícita de pendência para o usuário.",
    },
  }),
  def(
    "card_context",
    "Leia a tarefa, as instruções do projeto, do grupo e da etapa e a pasta de trabalho.",
    { id: str },
    ["id"],
  ),
  def(
    "save_project",
    "Crie ou edite um projeto no board. folder vincula uma pasta local existente. id apenas para edição.",
    {
      id: str,
      name: str,
      prefix: str,
      folder: str,
      notes: str,
      color: { enum: ["purple", "teal", "blue", "amber", "rose"] },
      requestKey: str,
    },
    ["name", "prefix"],
  ),
  def(
    "save_group",
    "Crie ou edite um grupo do projeto. Use um modelo de etapas ou informe stages. Dados de edição substituem os campos enviados ao formulário.",
    {
      id: str,
      project: str,
      name: str,
      notes: str,
      mode: { enum: ["read", "project", "worktree"], description: "read usa somente leitura, project usa a pasta do projeto com as permissões do Codex e worktree usa uma worktree Git." },
      template: { enum: ["general", "development", "investigation"] },
      stages,
      requestKey: str,
    },
    ["project", "name"],
  ),
  def(
    "read_card_image",
    "Visualize uma imagem da tarefa pelo identificador retornado em card_context.",
    {id:str,imageId:str},["id","imageId"],
  ),
  def(
    "save_card",
    "Crie uma tarefa no backlog ou atualize sua descrição. Para editar, leia o card antes e preserve os demais campos. Use requestKey estável para demanda externa.",
    {
      id: str,
      group: str,
      title: str,
      body: str,
      images,
      accept: str,
      priority: { enum: ["Baixa", "Média", "Alta"] },
      tag: str,
      needsUserAction: {
        type: "boolean",
        description: "Indica que o usuário tem uma ação pendente neste ticket.",
      },
      pendingAction: {type:"string",maxLength:600,description:"Quando marcar uma pendência, descreva a ação concreta que cabe ao usuário."},
      tags: { type: "array", items: str },
      requestKey: str,
      expectedUpdated: { type: "number" },
    },
    ["group", "title"],
  ),
  def(
    "record_activity",
    "Registre no histórico do ticket um marco concreto, teste, decisão ou bloqueio do chat. Escreva um resumo curto. Repita a mesma requestKey ao reenviar o mesmo marco.",
    { id: str, summary: str, requestKey: str, markdown:str, images },
    ["id", "summary", "requestKey"],
  ),
  def("upsert_release_note", "Após o merge, crie ou atualize atomicamente a nota do card no rascunho aberto. Envie card, grupo e etapa de backlog de Releases, número da PR, SHA do merge, canais e nota de produto.",
    {card:str,group:str,stage:str,pr:{type:"integer",minimum:1},sha:str,integratedStage:str,channels:{type:"array",items:str},note:str}, ["card","group","stage","pr","sha","channels","note"]),
  def("transfer_card", "Transfira o card existente para o backlog de outro grupo do mesmo projeto, preservando histórico e anexos.",
    {id:str,group:str,stage:str}, ["id","group","stage"]),
  def(
    "move_card",
    "Mova a tarefa para uma etapa do seu grupo. Uma etapa com start=true agenda trabalho local quando o Nexo estiver aberto.",
    { id: str, stage: str },
    ["id", "stage"],
  ),
];
function info() {
  return { projects: store.all("projects"), groups: store.all("groups") };
}
function call(name, a) {
  store.archive.purge();
  if (name === "record_activity") {
    if (!String(a.requestKey || "").trim())
      throw Error("Informe uma chave para este registro.");
    return store.recordActivity(
      a.id,
      "mcp/" + String(a.requestKey).slice(0, 300),
      a.summary,
      Date.now(),
      {markdown:a.markdown || a.summary,images:a.images || []},
    );
  }
  if (name === "workspace") return info();
  if (name === "read_card_image") {
    const image = store.readImage(a.id,a.imageId);
    if (!image) throw Error("Imagem não encontrada na tarefa.");
    return {type:"image",mimeType:image.mime,data:Buffer.from(image.data).toString("base64")};
  }
  if (name === "find_cards") {
    const groups = store.all("groups");
    const q = String(a.query || "").toLocaleLowerCase();
    return store
      .all("cards")
      .filter(
        (c) =>
          (a.includeExamples || !c.demo) &&
          (a.needsUserAction === undefined ||
            c.needsUserAction === a.needsUserAction) &&
          (!a.group || c.group === a.group) &&
          (!a.project ||
            groups.find((g) => g.id === c.group)?.project === a.project) &&
          [c.id, c.title, c.body, ...c.tags]
            .join(" ")
            .toLocaleLowerCase()
            .includes(q),
      )
      .slice(0, 100)
      .map(({ messages, ...c }) => c);
  }
  if (name === "card_context") return store.context(a.id);
  if (name === "upsert_release_note") return store.mutate("release-note", a, "mcp");
  if (name === "transfer_card") return store.mutate("transfer", a, "mcp");
  const action = {
    save_project: "project",
    save_group: "group",
    save_card: "card",
    move_card: "move",
  }[name];
  if (!action) throw Error("Ferramenta desconhecida.");
  if (name === "save_card" && a.tag !== undefined && a.tags === undefined)
    a = { ...a, tags: a.tag ? [a.tag] : [] };
  if (a.id && action !== "move") {
    const current = store.get(
      { project: "projects", group: "groups", card: "cards" }[action],
      a.id,
    );
    if (action === "card") {
      delete current.needsUserAction;
      delete current.pendingAction;
    }
    a = { ...current, ...a };
  }
  return store.mutate(action, a, "mcp");
}
function hook(input) {
  const normalized = (f) => {
    const resolved = path.resolve(f);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const cwd = input.cwd || process.cwd();
  const cards = store.all("cards"),
    groups = store.all("groups"),
    projects = store.all("projects");
  const within = (dir, root) => dir === root || dir.startsWith(root + path.sep);
  const matchesFolder = (f) => f && within(normalized(cwd), normalized(f));
  const card =
    cards.find((c) => c.thread === input.session_id) ||
    cards.find((c) => matchesFolder(c.worktree));
  let project = card
    ? projects.find(
        (p) => p.id === groups.find((g) => g.id === card.group)?.project,
      )
    : projects
        .filter((p) => matchesFolder(p.folder))
        .sort((a, b) => b.folder.length - a.folder.length)[0];
  if (!project) {
    try {
      const common = execFileSync(
        "git",
        ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"],
        {
          encoding: "utf8",
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 2000,
        },
      ).trim();
      project = projects.find(
        (p) =>
          p.folder &&
          normalized(path.join(p.folder, ".git")) === normalized(common),
      );
    } catch {}
  }
  const context = card
    ? "O chat está vinculado ao card " +
      card.id +
      (card.needsUserAction
        ? ". Este ticket está marcado como pendência para o usuário"
        : ". Este ticket está sem a marcação de pendência para o usuário") +
      ". Consulte card_context no MCP nexo para o contexto vigente e use record_activity para registrar marcos, testes e bloqueios relevantes."
    : project ? "Consulte workspace no MCP nexo para as instruções e os grupos do projeto " +
      project.id +
      ". Use find_cards para localizar uma tarefa existente." : "";
  return {
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: [boardGuide, context].filter(Boolean).join("\n"),
    },
  };
}
if (process.argv.includes("--session-start")) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    try {
      console.log(JSON.stringify(hook(JSON.parse(input))));
    } finally {
      store.close();
    }
  });
} else {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("close", () => store.close());
  rl.on("line", (line) => {
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      return;
    }
    if (req.id == null) return;
    const send = (fields) =>
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: req.id, ...fields }) + "\n",
      );
    if (req.method === "initialize") {
      const supported = [
        "2025-11-25",
        "2025-06-18",
        "2025-03-26",
        "2024-11-05",
      ];
      const v = req.params?.protocolVersion;
      return send({
        result: {
          protocolVersion: supported.includes(v) ? v : supported[0],
          capabilities: { tools: {} },
          serverInfo: {
            name: "nexo",
            version: require("./package.json").version,
          },
          instructions: boardGuide,
        },
      });
    }
    if (req.method === "ping") return send({ result: {} });
    if (req.method === "tools/list") return send({ result: { tools } });
    if (req.method !== "tools/call")
      return send({ error: { code: -32601, message: "Method not found" } });
    try {
      const value = call(req.params.name, req.params.arguments || {});
      if (req.params.name === "read_card_image") return send({result:{content:[value]}});
      send({
        result: { content: [{ type: "text", text: JSON.stringify(value) }] },
      });
    } catch (e) {
      send({
        result: { isError: true, content: [{ type: "text", text: e.message }] },
      });
    }
  });
}
