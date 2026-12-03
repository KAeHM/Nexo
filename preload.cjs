const { contextBridge, ipcRenderer } = require("electron");
const names = [
  "snapshot",
  "archive",
  "version",
  "context",
  "copyPrompt",
  "issueEvents",
  "activityStatus",
  "save",
  "cancel",
  "status",
  "connect",
  "hook",
  "folder",
  "thread",
  "openLink",
  "window",
];
contextBridge.exposeInMainWorld(
  "nexo",
  Object.fromEntries(
    names.map((name) => [
      name,
      (...args) => ipcRenderer.invoke("nexo:" + name, ...args),
    ]),
  ),
);
