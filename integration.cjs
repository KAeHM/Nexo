const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const exec = require("node:util").promisify(execFile);
const { findCodex } = require("./runner.cjs");
const { defaultFile } = require("./store.cjs");
const script = path.join(__dirname, "mcp.cjs");
const opts = { windowsHide: true, timeout: 18000 };
const serverName = "nexo";
const hooksFile = () =>
  path.join(
    process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
    "hooks.json",
  );
const quote = (v) => "'" + v.replaceAll("'", "''") + "'";
const hookPrefix = "powershell.exe -NoProfile -NonInteractive -EncodedCommand ";
function sameFile(a, b) {
  if (typeof a !== "string" || !path.isAbsolute(a)) return false;
  if (a === b) return true;
  try {
    return fs.realpathSync.native(a) === fs.realpathSync.native(b);
  } catch {
    return false;
  }
}
function hookCmd(db = defaultFile(), executable = process.execPath, entry = script) {
  if (process.platform !== "win32") {
    const shQuote = (v) => "'" + v.replaceAll("'", "'\\''") + "'";
    return "env ELECTRON_RUN_AS_NODE=1 NEXO_DB=" + shQuote(db) + " " +
      shQuote(executable) + " " + shQuote(entry) + " --session-start";
  }
  const cmd =
    "$env:ELECTRON_RUN_AS_NODE='1'; $env:NEXO_DB=" +
    quote(db) +
    "; $OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $nexoInput=[Console]::In.ReadToEnd(); $nexoInput | & " +
    quote(executable) +
    " " +
    quote(entry) +
    " --session-start; exit $LASTEXITCODE";
  return (
    hookPrefix +
    Buffer.from(cmd, "utf16le").toString("base64")
  );
}
function hasHook(groups) {
  const expected = hookCmd();
  return groups.some((group) => group.hooks?.some(({command}) => {
    if (command === expected) return true;
    if (typeof command !== "string" || !command.startsWith(hookPrefix)) return false;
    // Recognize older commands without rewriting the hook the user already trusts.
    const body = Buffer.from(command.slice(hookPrefix.length), "base64").toString("utf16le");
    const literals = Array.from(body.matchAll(/'((?:''|[^'])*)'/g), m => m[1].replaceAll("''", "'"));
    if (literals.length !== 4) return false;
    const [, db, executable, entry] = literals;
    return command === hookCmd(db, executable, entry) &&
      sameFile(db, defaultFile()) && sameFile(executable, process.execPath) && sameFile(entry, script);
  }));
}
function readHooks() {
  const file = hooksFile();
  return fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
    : { hooks: {} };
}
async function status() {
  let cli = "",
    registered = false,
    conflict = false,
    hook = false,
    version = "";
  try {
    cli = await findCodex();
    version = (await exec(cli, ["--version"], opts)).stdout.trim();
  } catch {}
  if (cli)
    try {
      const data = JSON.parse(
        (await exec(cli, ["mcp", "get", serverName, "--json"], opts)).stdout,
      );
      registered =
        data.enabled !== false &&
        sameFile(data.transport?.command, process.execPath) &&
        data.transport?.args?.some((arg) => sameFile(arg, script)) &&
        sameFile(data.transport?.env?.NEXO_DB, defaultFile());
      conflict = !registered && !!data.name;
    } catch {}
  try {
    hook = hasHook(readHooks().hooks?.SessionStart || []);
  } catch {}
  return { cli: !!cli, registered, conflict, hook, version };
}
async function connect() {
  const cur = await status();
  if (cur.conflict)
    throw Error(
      "Já existe outro servidor MCP com o nome nexo. Revise essa entrada no Codex.",
    );
  if (!cur.registered)
    await exec(
      await findCodex(),
      [
        "mcp",
        "add",
        serverName,
        "--env",
        "ELECTRON_RUN_AS_NODE=1",
        "--env",
        "NEXO_DB=" + defaultFile(),
        "--",
        process.execPath,
        script,
      ],
      opts,
    );
  return status();
}
function installHook() {
  const doc = readHooks();
  doc.hooks ??= {};
  const groups = (doc.hooks.SessionStart ??= []);
  const command = hookCmd();
  if (hasHook(groups)) return;
  groups.push({
    matcher: "startup|resume|compact|fork",
    hooks: [
      {
        type: "command",
        command,
        timeout: 8,
        statusMessage: "Carregando o contexto do Nexo",
      },
    ],
  });
  const file = hooksFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + ".nexo-" + process.pid + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
  fs.renameSync(temp, file);
}
module.exports = { status, connect, installHook };
