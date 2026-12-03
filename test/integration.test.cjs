const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('MCP stdio, persistência e contexto de um card em um perfil novo', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexo team's "));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = process.env.NEXO_TEST_APP || path.resolve(__dirname, '..');
  const exe = process.env.NEXO_TEST_RUNTIME || process.execPath;
  const entry = path.join(root, 'mcp.cjs');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', NEXO_DB: path.join(tmp, 'perfil local', 'board.sqlite'), CODEX_HOME: path.join(tmp, 'codex') };
  function invoke(executable, args, input) {
    const proc = spawnSync(executable, args, { env, input, encoding: 'utf8', timeout: 15000 });
    assert.ifError(proc.error);
    assert.equal(proc.status, 0, proc.stderr);
    return proc.stdout.trim().split('\n').map(line => JSON.parse(line));
  }
  function tool(name, args = {}) {
    const req = { jsonrpc:'2.0', id:1, method:'tools/call', params:{name, arguments:args} };
    const [{result}] = invoke(exe, [entry], JSON.stringify(req) + '\n');
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const requests = [{method:'initialize', params:{protocolVersion:'2025-11-25'}}, {method:'tools/list'}]
    .map((r, i) => JSON.stringify({jsonrpc:'2.0', id:i+1, ...r})).join('\n') + '\n';
  const [hello, list] = invoke(exe, [entry], requests);
  assert.equal(hello.result.serverInfo.name, 'nexo');
  assert.ok(list.result.tools.some(t => t.name === 'record_activity'));
  assert.deepEqual(tool('workspace').projects.map(p => p.id), ['demo']);
  const project = tool('save_project', {name:'Exemplo de teste', prefix:'TEST', folder:tmp});
  const group = tool('save_group', {name:'Equipe', project:project.id, template:'general'});
  const card = tool('save_card', {group:group.id, title:'Revisar o texto', body:'Checar acentuação'});
  assert.equal(tool('card_context', {id:card.id}).description, 'Checar acentuação');
  if (process.platform !== 'win32') {
    invoke(exe, ['-e', "require(process.argv[1]).installHook(); console.log('true')",path.join(root,'integration.cjs')], '');
    const hooks = JSON.parse(fs.readFileSync(path.join(env.CODEX_HOME,'hooks.json'), 'utf8'));
    const cmd = hooks.hooks.SessionStart[0].hooks[0].command;
    const [context] = invoke('/bin/sh', ['-c',cmd], JSON.stringify({cwd:tmp}));
    assert.ok(context.hookSpecificOutput.additionalContext.includes(project.id));
  }
});
