const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const readline = require("node:readline");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { slug } = require("./store.cjs");
const { enqueueStage } = require("./desktop-turn.cjs");
const { chatPermissions } = require("./chat-permissions.cjs");
const boardGuide = require("./board-guide.cjs");
const opts = { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 };
let executable;
let gitExecutable;
async function findGit() {
  if (gitExecutable) return gitExecutable;
  try {
    const found = await exec(
      process.platform === "win32" ? "where.exe" : "which",
      ["git"],
      opts,
    );
    gitExecutable = found.stdout.trim().split(/\r?\n/)[0];
  } catch {}
  if (!gitExecutable && process.platform === "win32") {
    const lookup =
      "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies/native/git/cmd/git.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1";
    try {
      gitExecutable = (
        await exec(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", lookup],
          opts,
        )
      ).stdout.trim();
    } catch {}
  }
  if (!gitExecutable || !fs.existsSync(gitExecutable))
    throw Error(
      "Git não encontrado. Instale o Git ou selecione execução somente leitura no grupo.",
    );
  return gitExecutable;
}
async function findCodex() {
  if (executable) return executable;
  const windows = process.platform === "win32";
  async function useCli(file) {
    try {
      const { stdout } = await exec(file, ["--version"], opts);
      if (/^codex-cli\s+\d/m.test(stdout)) executable = file;
    } catch {}
    return executable;
  }
  let paths = [];
  let appAlias;
  try {
    const found = await exec(windows ? "where.exe" : "which", [windows ? "codex.exe" : "codex"], opts);
    paths = found.stdout.trim().split(/\r?\n/).filter(Boolean);
  } catch {}
  if (process.platform === "darwin") {
    paths.push(
      "/Applications/Codex.app/Contents/Resources/codex",
      path.join(os.homedir(), "Applications", "Codex.app", "Contents", "Resources", "codex"),
      "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
    );
  }
  for (let file of paths) {
    if (windows) {
      const folder = path.dirname(file);
      // The desktop launcher shares the CLI's name and ships the CLI under resources.
      if (fs.existsSync(path.join(folder, "resources", "app.asar"))) {
        file = path.join(folder, "resources", "codex.exe");
      } else if (folder.toLowerCase() === path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WindowsApps").toLowerCase()) {
        appAlias = file;
        continue;
      }
    }
    if (await useCli(file)) return executable;
  }
  if (windows) {
    try {
      const result = await exec(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation",
        ],
        opts,
      );
      const folder = result.stdout.trim();
      if (folder && await useCli(path.join(folder, "app", "resources", "codex.exe"))) return executable;
    } catch {}
    if (appAlias && await useCli(appAlias)) return executable;
  }
  throw Error("Codex CLI não encontrado neste computador.");
}
function appServerEnv() {
  const env = { ...process.env };
  // This is an independent App Server. A parent desktop session's broker
  // registration belongs to that process. Keep the requested Codex sandbox.
  delete env.CODEX_WINDOWS_REGISTERED_CORE;
  if (gitExecutable) {
    const key =
      Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
    env[key] = path.dirname(gitExecutable) + path.delimiter + (env[key] || "");
  }
  return env;
}
let sandboxArgs;
async function chooseSandbox(file, cwd) {
  if (sandboxArgs) return sandboxArgs;
  sandboxArgs = [];
  if (process.platform === "win32") {
    try {
      const override = ["-c", "windows.sandbox=mxc"];
      const probe = await exec(
        file,
        [
          ...override,
          "sandbox",
          "--include-managed-config",
          "--permission-profile",
          ":workspace",
          "--",
          "cmd.exe",
          "/d",
          "/c",
          "echo NEXO_MXC",
        ],
        { ...opts, timeout: 8000, cwd, env: appServerEnv() },
      );
      if (probe.stdout.trim() === "NEXO_MXC") sandboxArgs = override;
    } catch {
      /* The installed CLI can use its configured sandbox on other hosts. */
    }
  }
  return sandboxArgs;
}
class Client {
  constructor(file, cwd, notify, args = []) {
    const env = appServerEnv();
    this.proc = spawn(file, [...args, "app-server"], {
      cwd,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.pending = new Map();
    this.n = 0;
    this.log = "";
    this.proc.stderr.on("data", (c) => {
      this.log = (this.log + c.toString()).slice(-1000);
    });
    this.proc.stdin.on("error", () => {});
    this.closed = new Promise((resolve) => {
      this.proc.once("exit", resolve);
      this.proc.once("error", resolve);
    });
    this.closed.then(() => {
      for (const p of this.pending.values())
        p.reject(Error("A conexão com o Codex foi encerrada."));
      this.pending.clear();
    });
    readline.createInterface({ input: this.proc.stdout }).on("line", (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.method && m.id != null) {
        this.send({
          id: m.id,
          error: {
            code: -32601,
            message: "Esta operação interativa requer o aplicativo Codex.",
          },
        });
        return;
      }
      if (m.id != null) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) {
          const error = Object.assign(Error(m.error.message), { code: m.error.code });
          p.reject(error);
        } else p.resolve(m.result);
        return;
      }
      if (m.method) notify(m.method, m.params || {});
    });
  }
  send(data) {
    if (!this.proc.stdin.destroyed)
      this.proc.stdin.write(JSON.stringify(data) + "\n");
  }
  request(method, params) {
    const id = ++this.n;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error("O Codex demorou a responder a " + method + "."));
      }, 45000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.send({ id, method, params });
    });
  }
  async initialize() {
    await this.request("initialize", {
      clientInfo: {
        name: "nexo",
        title: "Nexo",
        version: require("./package.json").version,
      },
      capabilities: { experimentalApi: true },
    });
    this.send({ method: "initialized", params: {} });
  }
  close() {
    this.proc.stdin.end();
    if (this.proc.exitCode === null) this.proc.kill();
  }
}
function folderKey(folder) {
  const resolved = path.resolve(folder);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function deleteLinkedChats(store, threads) {
  if (!threads.length) return;
  const file = await findCodex();
  const client = new Client(file,path.dirname(store.file),() => {});
  try {
    await client.initialize();
    for (const threadId of threads) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(threadId))
        throw Error("Identificador de chat inválido.");
      try {
        await client.request("thread/delete", { threadId });
      } catch (error) {
        // A retry after Codex committed but before SQLite committed is safe.
        if (error.code !== -32600 || error.message !== "no rollout found for thread id " + threadId)
          throw error;
      }
      store.archive.forgetDeletedChat(threadId);
    }
  } finally {
    client.close();
  }
}

async function linkedCodexProject(client, project) {
  const folder = folderKey(project.folder);
  const matches = [];
  let cursor;
  do {
    let page;
    try {
      page = await client.request("project/list", { limit: 100, cursor });
    } catch (error) {
      if (error.code === -32601) return undefined;
      throw error;
    }
    for (const p of page.data) {
      if (p.roots.some((root) => folderKey(root.path) === folder)) matches.push(p);
    }
    cursor = page.nextCursor;
  } while (cursor);
  if (matches.length) {
    const named = matches.filter(
      (p) => p.name.toLowerCase() === project.name.toLowerCase(),
    );
    const candidates = named.length ? named : matches;
    const primary = candidates.filter((p) => folderKey(p.roots[0].path) === folder);
    const choices = primary.length ? primary : candidates;
    if (choices.length === 1) return choices[0].id;
    throw Error(
      "Mais de um projeto do Codex usa esta pasta. Use no Nexo o nome do projeto desejado.",
    );
  }
  // The desktop registers a new project when the user adds its folder.
  // Creating another record here would duplicate that project at first use.
  return undefined;
}

function createRunner(store, openCodexThread, wakeCodexThread) {
  const showAfterRun = new Set(), preparing = new Map();
  const resumeDelivery = new Set(store.all("cards").filter(c =>
    c.job === "running" && c.desktopDispatch?.submission).map(c => c.id));
  let dispatching = "", stopping = false;
  async function workingFolder(c) {
    const id = c.id;
    const g = store.get("groups", c.group),
      p = store.get("projects", g.project);
    if (c.demo || (!p.folder && g.mode === "read")) {
      const folder = path.join(path.dirname(store.file), "tickets", c.id);
      fs.mkdirSync(folder, { recursive: true });
      return folder;
    }
    if (!p.folder || !fs.existsSync(p.folder))
      throw Error(
        "Vincule uma pasta existente ao projeto antes de iniciar o Codex.",
      );
    let cwd = p.folder;
    if (g.mode === "worktree") {
      const git = await findGit();
      if (c.worktree) {
        if (!fs.existsSync(c.worktree))
          throw Error(
            "A worktree vinculada não está disponível. Restaure a pasta antes de retomar.",
          );
        cwd = c.worktree;
      } else {
        const branch =
          (/corrigir|corrig|falha|bug/i.test(c.title) ? "fix/" : "feat/") +
          slug(c.id + "-" + c.title).slice(0, 75);
        const { stdout: checkout } = await exec(
          git, ["-C", cwd, "rev-parse", "--show-toplevel", "--show-prefix"], opts,
        );
        const [repo, subdirectory] = checkout.split(/\r?\n/);
        const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
        const slot = createHash("sha256")
          .update(JSON.stringify([folderKey(store.file), p.id, c.id]))
          .digest("hex").slice(0, 16);
        // Desktop resolves a managed Git worktree back to its project using the common Git directory.
        const folder = path.join(codexHome, "worktrees", slot, path.basename(repo) || "checkout");
        fs.mkdirSync(path.dirname(folder), { recursive: true });
        if (fs.existsSync(folder)) {
          const existing = await exec(
            git,
            ["-C", folder, "branch", "--show-current"],
            opts,
          );
          if (existing.stdout.trim() !== branch)
            throw Error(
              "A pasta de worktree já existe e está vinculada a outra branch.",
            );
        } else
          await exec(
            git,
            ["-C", cwd, "worktree", "add", "-b", branch, folder, "HEAD"],
            { ...opts, timeout: 120000 },
          );
        cwd = path.join(folder, subdirectory || "");
        if (!fs.existsSync(cwd))
          throw Error("A pasta vinculada ao projeto não existe na revisão da worktree.");
        store.jobUpdate(
          id,
          (x) => {
            x.worktree = cwd;
            x.branch = branch;
          },
          "Worktree isolada criada.",
        );
      }
    }

    return cwd;
  }
  async function ensureThread(id) {
    if (preparing.has(id)) return preparing.get(id);
    const c = store.get("cards", id);
    if (c.thread) return c.thread;
    const pending = createThread(c).finally(() => preparing.delete(id));
    preparing.set(id, pending);
    return pending;
  }
  async function checkProject(id, threadId) {
    const c = store.get("cards",id);
    const project = store.get("projects",store.get("groups",c.group).project);
    if (c.demo || !project.folder || !fs.existsSync(project.folder)) return;
    const client = new Client(await findCodex(),path.dirname(store.file),()=>{});
    try {
      await client.initialize();
      const {thread} = await client.request("thread/read",{threadId,includeTurns:false});
      if (thread.projectId !== null || folderKey(thread.cwd) !== folderKey(c.worktree || project.folder)) return;
      const projectId = await linkedCodexProject(client,project);
      if (projectId) await client.request("thread/metadata/update",{threadId,projectId});
    } finally {client.close();}
  }
  async function createThread(c) {
    const cwd = await workingFolder(c),
      file = await findCodex(),
      g = store.get("groups", c.group);
    const client = new Client(
      file,
      cwd,
      () => {},
      await chooseSandbox(file, cwd),
    );
    try {
      await client.initialize();
      const project = store.get("projects", g.project);
      const projectId =
        !c.demo && project.folder
          ? await linkedCodexProject(client, project)
          : undefined;
      const { thread } = await client.request("thread/start", {
        cwd,
        projectId,
        ephemeral: false,
        ...chatPermissions(g.mode, c.demo),
      });
      store.jobUpdate(c.id, x => { x.thread = thread.id; }, "Chat do Codex vinculado.");
      const context = store.context(c.id);
      const text =
        boardGuide + "\n\n" +
        "Contexto inicial do ticket " +
        c.id +
        " no Nexo. Aguarde o pedido do usuário. Ao retomar, consulte card_context para ler a versão atual do card, a pendência e os anexos. Abra imagens atualizadas com read_card_image. Registre os marcos com record_activity.\n" +
        JSON.stringify(
          { ...context, folder: cwd, projectFolder: project.folder, thread: thread.id, example: !!c.demo },
          null,
          2,
        );
      await client.request("thread/inject_items", {
        threadId: thread.id,
        items: [
          {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text }, ...store.imageInputs(c.id,context.images)],
          },
        ],
      });
      await client.request("thread/name/set", {
        threadId: thread.id,
        name: c.id + " · " + c.title,
      });
      store.jobUpdate(
        c.id,
        (x) => {
          x.thread = thread.id;
          x.threadNeedsUserAction = context.needsUserAction;
          x.threadImageIds = context.images.map(i=>i.id);
        },
        "Contexto inicial do card enviado ao chat.",
      );
      return thread.id;
    } finally {
      client.close();
      await client.closed;
    }
  }
  async function tick() {
    if (dispatching || stopping) return;
    const recovery = resumeDelivery.values().next().value;
    if (recovery) {
      resumeDelivery.delete(recovery);
      const c = store.get("cards", recovery);
      if (c.job === "running" && c.desktopDispatch?.submission && c.thread) {
        dispatching = c.id;
        try { await wakeCodexThread(c.thread); }
        catch (e) { store.recordActivity(c.id, "wake/" + c.desktopDispatch.key, "Abra o chat para retomar a fila. " + e.message); }
        finally { dispatching = ""; }
      }
      return;
    }
    const c = store.all("cards").find(c => c.job === "queued");
    if (!c) return;
    dispatching = c.id;
    const reveal = showAfterRun.delete(c.id);
    let client;
    try {
      const thread = await ensureThread(c.id);
      if (stopping) return;
      const current = store.get("cards",c.id);
      if (current.job !== "queued") return;
      client = new Client(await findCodex(),current.worktree || path.dirname(store.file),()=>{});
      await client.initialize();
      await enqueueStage(store,client,current,thread);
      client.close();
      await client.closed;
      client = null;
      if (stopping) return;
      await wakeCodexThread(thread);
      if (reveal) {
        try { await openCodexThread(thread); }
        catch { store.recordActivity(c.id, "open/" + thread, "A etapa foi enviada. Use o ícone no card para abrir o chat."); }
      }
    } catch (err) {
      if (!stopping) store.jobUpdate(c.id, x => {
        x.job = "error";
        x.error = err.message || String(err);
        x.chatState = {phase:"error",detail:x.error,turn:"",dispatchFailedAt:Date.now()};
      }, "Falha ao encaminhar a etapa ao Codex. " + err.message);
    } finally {
      client?.close();
      dispatching = "";
    }
  }
  async function cancel(id) {
    if (dispatching === id) throw Error("Aguarde o envio da etapa terminar.");
    const c = store.get("cards",id);
    if (c.job === "queued" && !c.desktopDispatch?.attempted) {
      store.jobUpdate(id, x => {x.job=""; x.prompt=""; delete x.desktopDispatch; delete x.chatState;}, "Envio cancelado.");
      return;
    }
    if (!c.desktopDispatch?.submission)
      throw Error("Use o chat do Codex para interromper a rodada em andamento.");
    const client = new Client(await findCodex(),path.dirname(store.file),()=>{});
    try {
      await client.initialize();
      const {deleted} = await client.request("thread/queue/delete", {threadId:c.thread,queuedSubmissionId:c.desktopDispatch.submission});
      if (!deleted) throw Error("A etapa já saiu da fila. Abra o chat no Codex.");
      store.jobUpdate(id, x => {
        if(x.desktopDispatch?.key!==c.desktopDispatch.key) return false;
        x.job="finished"; x.error=""; x.chatState={phase:"stopped",detail:"Envio cancelado.",turn:"",ignoreTurn:c.desktopDispatch.baseline}; delete x.desktopDispatch;
      },"Envio cancelado.");
    } finally {client.close();}
  }
  return {tick, ensureThread, checkProject, cancel, isPreparing:id=>preparing.has(id)||dispatching===id,
    showAfterRun:id=>showAfterRun.add(id), stop:()=>{stopping=true;}};
}
module.exports = { findCodex, Client, createRunner, deleteLinkedChats };
