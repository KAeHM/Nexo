const { app, BrowserWindow, clipboard } = require('electron');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-ui-'));
process.env.NEXO_QA = '1';
process.env.NEXO_QA_PROFILE = tmp;
process.env.NEXO_DB = path.join(tmp,'workspace.sqlite');
process.env.CODEX_HOME = path.join(tmp,'codex');
const timeout = setTimeout(() => { console.error('A interface não terminou o teste.'); app.exit(1); }, 30000);
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`(async () => {
        const wait = async predicate => {
          for(let i=0;i<100;i++) {const value=predicate(); if(value) return value; await new Promise(r=>setTimeout(r,50));}
          throw Error('Controle ausente na interface');
        };
        (await wait(()=>document.querySelector('[data-do="detail"][data-id="DEMO-001"]'))).click();
        (await wait(()=>document.querySelector('[data-do="detail-tab"][data-id="context"]'))).click();
        (await wait(()=>document.querySelector('[data-do="copy-prompt"]'))).click();
      })()`);
      for(let i=0;i<50 && !(await clipboard.readText()).includes('DEMO-001');i++)
        await new Promise(resolve => setTimeout(resolve,50));
      assert.match(await clipboard.readText(), /Organizar a primeira entrega/);
      assert.equal(BrowserWindow.getAllWindows().length,1);
      console.log('Interface e cópia manual do card verificadas.');
      clearTimeout(timeout);
      app.quit();
    } catch(err) { console.error(err); app.exit(1); }
  });
});
require('../main.cjs');
