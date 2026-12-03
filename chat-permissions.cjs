const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function desktopSelection() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const file = path.join(home, ".codex-global-state.sqlite");
  let db;
  try {
    if (!fs.existsSync(file)) return null;
    db = new DatabaseSync(file, { readOnly: true });
    // One snapshot, scoped to the signed-in Desktop owner on this host.
    const row = db.prepare(`SELECT preference.value FROM settings owner
      JOIN settings preference ON preference.scope = 'electron-owner-atoms:' || json_extract(owner.value, '$')
      WHERE owner.scope='global' AND owner.key='electron-renderer-content-owner'
      AND preference.key='permission-selection-by-host-id:local'`).get();
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

function chatPermissions(mode, demo) {
  const readOnly = { sandbox: "read-only", approvalPolicy: "on-request" };
  if (demo || mode === "read") return readOnly;
  const selection = desktopSelection();
  if (selection?.kind === "agent-mode") {
    switch (selection.agentMode) {
      case "full-access": return { permissions: ":danger-full-access", approvalPolicy: "never" };
      case "read-only": return readOnly;
      case "auto": return { permissions: ":workspace", approvalPolicy: "on-request" };
      case "guardian-approvals": return { permissions: ":workspace", approvalPolicy: "on-request", approvalsReviewer: "auto_review" };
      case "granular": return { permissions: ":workspace", approvalPolicy: { granular: {
        sandbox_approval: false, rules: false, skill_approval: false, request_permissions: true, mcp_elicitations: true,
      } } };
    }
  }
  if (selection?.kind === "profile" && typeof selection.profileId === "string" && !selection.profileId.startsWith(":"))
    return { permissions: selection.profileId };
  if (["custom", "server-default"].includes(selection?.kind)) return {};
  return mode === "worktree" ? { sandbox: "workspace-write", approvalPolicy: "on-request" } : readOnly;
}

module.exports = { chatPermissions };
