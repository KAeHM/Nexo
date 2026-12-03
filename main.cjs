const {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  dialog,
  shell,
  Menu,
  protocol,
} = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { openStore } = require("./store.cjs");
const { createRunner, deleteLinkedChats } = require("./runner.cjs");
const { createActivitySync } = require("./codex-activity.cjs");
const integration = require("./integration.cjs");
app.setName("Nexo");
protocol.registerSchemesAsPrivileged([{scheme:"nexo-image",privileges:{standard:true,secure:true}}]);
if (process.platform === "win32") app.setAppUserModelId("local.nexo.workspace");
const smoke = process.env.NEXO_QA === "1";
if (smoke && process.env.NEXO_QA_PROFILE)
  app.setPath("userData", process.env.NEXO_QA_PROFILE);
let win, runner, timer, activityTimer, archiveTimer, activitySync, store;
let deleting = false;
const entry = path.join(__dirname, "ui", "index.html");
async function openCodexThread(thread, wake = false) {
  if (!/^[0-9a-f-]{36}$/i.test(thread)) throw Error("Chat indisponível.");
  await shell.openExternal("codex://threads/" + (wake ? "wake/" : "") + thread);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    store = openStore();
    protocol.handle("nexo-image", req => {
      const url = new URL(req.url);
      const parts = url.pathname.split("/");
      if (url.hostname === "local" && parts.length === 3 && /^[a-f0-9]{64}$/.test(parts[2])) {
        try {
          const image = store.readImage(decodeURIComponent(parts[1]),parts[2]);
          if (image) return new Response(image.data,{headers:{"Content-Type":image.mime,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
        } catch {}
      }
      return new Response(null,{status:404});
    });
    runner = createRunner(store, openCodexThread, id => openCodexThread(id, true));
    activitySync = createActivitySync(store);
    if (process.platform === "darwin") {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]));
    } else {
      Menu.setApplicationMenu(null);
    }
    const handle = (name, fn) =>
      ipcMain.handle("nexo:" + name, async (event, ...args) => {
        if (event.senderFrame?.url !== pathToFileURL(entry).href)
          throw Error("Origem inválida.");
        return fn(...args);
      });
    handle("snapshot", () => store.snapshot());
    handle("version", () => store.version());
    handle("copyPrompt", (text) => {
      if (typeof text !== "string") throw Error("Texto inválido.");
      return clipboard.writeText(text);
    });
    handle("context", (id) => store.context(id));
    handle("issueEvents", (id) => store.issueEvents(id));
    handle("archive", async (action, kind, id, archivedAt, includeChats = false) => {
      if (deleting) throw Error("Aguarde a exclusão em andamento.");
      if (action === "archive")
        return store.archive.change(action, kind, id, undefined, runner.isPreparing);
      if (!Number.isSafeInteger(archivedAt)) throw Error("Reabra o item em Arquivados.");
      if (action === "restore") return store.archive.change(action, kind, id, archivedAt);
      if (action !== "delete") throw Error("Ação de arquivo inválida.");
      if (includeChats === true) {
        const threads = store.archive.linkedChats(kind,id,archivedAt);
        deleting = true;
        try {
          await deleteLinkedChats(store,threads);
        } catch (error) {
          throw Error("O Codex não concluiu a exclusão dos chats. " + error.message);
        } finally { deleting = false; }
      }
      store.archive.remove(kind,id,archivedAt,includeChats === true);
    });
    handle("save", (action, a) => {
      if (
        !["card", "label", "flag", "project", "group", "move"].includes(action)
      )
        throw Error("Ação indisponível na interface.");
      const result = store.mutate(action, a, "interface");
      if (action === "move" && result.job === "queued" && !result.thread)
        runner.showAfterRun(result.id);
      setImmediate(runner.tick);
      return result;
    });
    handle("cancel", (id) => runner.cancel(id));
    handle("status", integration.status);
    handle("connect", integration.connect);
    handle("hook", async () => {
      const state = await integration.status();
      if (!state.registered) throw Error("Conecte o MCP primeiro.");
      integration.installHook();
      return integration.status();
    });
    handle("folder", async () => {
      const r = await dialog.showOpenDialog(win, {
        properties: ["openDirectory"],
      });
      return r.canceled ? "" : r.filePaths[0];
    });
    handle("thread", async (id) => {
      const thread = await runner.ensureThread(id);
      const card = store.get("cards",id);
      if (card.desktopDispatch?.submission) await openCodexThread(thread,true);
      await openCodexThread(thread);
      await runner.checkProject(id,thread);
    });
    handle("activityStatus", (id) => activitySync.error(id));
    handle("openLink", href => {
      const url = new URL(href);
      if (!["https:","http:"].includes(url.protocol)) throw Error("Endereço inválido.");
      return shell.openExternal(url.href);
    });
    handle("window", (action) => {
      if (action === "min") win.minimize();
      if (action === "max") {
        if (win.isMaximized()) win.unmaximize();
        else win.maximize();
      }
      if (action === "close") win.close();
    });
    win = new BrowserWindow({
      title: "Nexo",
      width: 1460,
      height: 930,
      minWidth: 840,
      minHeight: 610,
      show: false,
      backgroundColor: "#121318",
      frame: false,
      icon: path.join(__dirname, "ui", "icon.png"),
      webPreferences: {
        backgroundThrottling: false,
        offscreen: smoke && process.env.NEXO_SHOW_QA !== "1",
        preload: path.join(__dirname, "preload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        devTools: smoke,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e, url) => {
      if (url !== pathToFileURL(entry).href) e.preventDefault();
    });
    win.webContents.session.setPermissionRequestHandler((_c, _p, cb) =>
      cb(false),
    );
    win.once("ready-to-show", () => {
      if (!smoke || process.env.NEXO_SHOW_QA === "1") win.show();
    });
    await win.loadFile(entry);
    timer = setInterval(runner.tick, 1500);
    activityTimer = setInterval(() => activitySync.tick(), 4500);
    archiveTimer = setInterval(() => { if (!deleting) store.archive.purge(); }, 60000);
    activitySync.tick();
    runner.tick();
  });
  app.on("before-quit", () => {
    clearInterval(timer);
    clearInterval(activityTimer);
    clearInterval(archiveTimer);
    activitySync?.stop();
    runner?.stop();
  });
  app.on("window-all-closed", () => app.quit());
}
