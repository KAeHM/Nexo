const { Client, findCodex } = require("./runner.cjs");
const { syncExecution } = require("./desktop-turn.cjs");
const path = require("node:path");
const os = require("node:os");
const {
  localImage,
  imageBytes,
  identify,
  imageTokens,
  maxImages,
  maxTotal,
  maxBytes,
} = require("./media.cjs");

function finalAnswer(items) {
  return (
    items.findLast(
      (i) => i.type === "agentMessage" && i.text && i.phase === "final_answer",
    ) || items.findLast((i) => i.type === "agentMessage" && i.text && !i.phase)
  );
}

function turnContent(turn, roots) {
  const items = turn.items || [];
  let text = finalAnswer(items)?.text || "";
  const images = [];
  let total = 0,
    unavailable = false;
  function add(image, ref) {
    identify(image.bytes);
    if (!ref && images.some((other) => other.bytes.equals(image.bytes))) return;
    if (images.length >= maxImages || total + image.bytes.length > maxTotal)
      throw Error("Limite de imagens.");
    total += image.bytes.length;
    images.push({ ...image, ...(ref ? { ref } : {}) });
  }
  // Keep the Markdown destination so the renderer can place a local image inline.
  const seen = new Set();
  for (const token of imageTokens(text)) {
    const ref = token.attrGet("src");
    if (!ref || /^(?:https?:|\/\/)/i.test(ref) || seen.has(ref)) continue;
    seen.add(ref);
    try {
      if (/^data:/i.test(ref)) {
        const alias = "attachment:chat-" + images.length;
        add({ name: token.content || "Imagem", bytes: imageBytes(ref) }, alias);
        text = text.replaceAll(ref, alias);
      } else add(localImage(ref, roots), ref);
    } catch {
      unavailable = true;
    }
  }
  for (const i of items.filter(
    (i) => i.type === "imageGeneration" && !i.failure,
  )) {
    let imported = false;
    if (i.savedPath) {
      try {
        add(localImage(i.savedPath, roots));
        imported = true;
      } catch {}
    }
    if (
      !imported &&
      i.result &&
      i.result.length <= Math.ceil(maxBytes / 3) * 4 + 64
    ) {
      try {
        const bytes = i.result.startsWith("data:")
          ? imageBytes(i.result)
          : Buffer.from(i.result, "base64");
        add({ name: "Imagem gerada", bytes });
        imported = true;
      } catch {}
    }
    if (!imported) unavailable = true;
  }
  for (const item of items.filter(
    (i) =>
      i.status === "completed" &&
      /imagegen|generat.*image|image.*generat/i.test(i.tool || ""),
  )) {
    for (const part of item.result?.content || item.contentItems || []) {
      const data =
        part.type === "image"
          ? "data:" + part.mimeType + ";base64," + part.data
          : part.type === "inputImage"
            ? part.imageUrl
            : null;
      if (data) {
        try {
          add({ name: "Imagem gerada", bytes: imageBytes(data) });
        } catch {
          unavailable = true;
        }
      }
    }
  }
  if (unavailable)
    text +=
      "\n\nUma imagem desta rodada está disponível apenas no chat de origem ou excede o limite do Nexo.";
  return { markdown: text, images };
}

function turnSummary(turn) {
  const items = turn.items || [];
  const answer = finalAnswer(items);
  const files = new Set(
    items
      .filter((i) => i.type === "fileChange" && i.status === "completed")
      .flatMap((i) => (i.changes || []).map((c) => c.path)),
  );
  const excerpt = (answer?.text || "")
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*\x60]/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
  const lines = [];
  if (turn.status === "failed")
    lines.push("Rodada com falha. " + (turn.error?.message || ""));
  if (turn.status === "interrupted") lines.push("Rodada interrompida.");
  if (files.size)
    lines.push(
      files.size === 1
        ? "1 arquivo alterado."
        : files.size + " arquivos alterados.",
    );
  if (excerpt)
    lines.push(
      excerpt.length <= 900
        ? excerpt
        : excerpt.slice(0, 899).replace(/\s+\S*$/, "") + "…",
    );
  return lines.join("\n\n") || "Rodada concluída no Codex.";
}

async function syncCard(store, client, card) {
  let cursor,
    found = false;
  const marker = "rich-history/1/" + card.thread;
  const backfill = !store.hasActivity(card.id, marker);
  const group = store.get(
    "groups",
    card.group || store.get("cards", card.id).group,
  );
  const roots = [card.worktree, store.get("projects", group.project).folder];
  if (/^[a-f0-9-]{36}$/i.test(card.thread))
    roots.push(
      path.join(
        process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
        "generated_images",
        card.thread,
      ),
    );
  do {
    const pending = [];
    const page = await client.request("thread/turns/list", {
      threadId: card.thread,
      limit: 12,
      sortDirection: "desc",
      itemsView: "full",
      cursor,
    });
    if (!cursor) await syncExecution(store, client, card, page.data);
    for (const turn of page.data) {
      const key = "turn/" + card.thread + "/" + turn.id;
      const known = store.hasActivity(card.id, key);
      if (known) {
        found = true;
        // Older builds could record an active turn as interrupted at its start.
        const corrected =
          ["completed", "failed"].includes(turn.status) &&
          turn.startedAt != null &&
          turn.completedAt != null &&
          store.correctInterruptedActivity(
            card.id,
            turn.startedAt * 1000,
            turn.completedAt * 1000,
            turnSummary(turn),
          );
        if (!corrected && !backfill) break;
      }
      if (
        turn.status === "completed" ||
        turn.status === "failed" ||
        (turn.status === "interrupted" && turn.completedAt != null)
      )
        pending.push({
          key,
          summary: turnSummary(turn),
          rich: turnContent(turn, roots),
          at: turn.completedAt ?? turn.startedAt,
        });
      for (const item of [...(turn.items || [])].reverse()) {
        if (
          item.type !== "fileChange" ||
          item.status !== "completed" ||
          !item.id
        )
          continue;
        const source = key + "/file/" + item.id;
        if (store.hasActivity(card.id, source)) continue;
        const files = [
          ...new Set(
            (item.changes || [])
              .map((c) => path.basename(c.path))
              .filter(Boolean),
          ),
        ];
        if (files.length)
          pending.push({
            key: source,
            summary:
              "Alteração registrada em " +
              files.slice(0, 5).join(", ") +
              (files.length > 5 ? " e mais " + (files.length - 5) : "") +
              ".",
            at: turn.completedAt,
          });
      }
    }
    for (const row of pending.reverse())
      store.recordActivity(
        card.id,
        row.key,
        row.summary,
        row.at == null ? Date.now() : row.at * 1000,
        row.rich,
      );
    cursor = page.nextCursor;
  } while (cursor && (backfill || !found));
  if (backfill) store.markActivityScan(card.id, marker);
}

function createActivitySync(store) {
  let busy = false,
    stopped = false,
    client = null;
  const errors = new Map();
  return {
    async tick() {
      if (busy || stopped) return;
      const cards = store.all("cards").filter((c) => c.thread);
      if (!cards.length) return;
      busy = true;
      try {
        const file = await findCodex();
        if (stopped) return;
        if (!client) {
          const connection = new Client(
            file,
            path.dirname(store.file),
            () => {},
          );
          client = connection;
          connection.closed.then(() => {
            if (connection === client) client = null;
          });
          await connection.initialize();
        }
        for (const card of cards) {
          if (stopped || !client) break;
          try {
            await syncCard(store, client, card);
            errors.delete(card.id);
          } catch (e) {
            errors.set(card.id, e.message);
          }
        }
      } catch (e) {
        for (const c of cards) errors.set(c.id, e.message);
        client?.close();
        client = null;
      } finally {
        busy = false;
      }
    },
    error(id) {
      return errors.get(id) || "";
    },
    stop() {
      stopped = true;
      client?.close();
    },
  };
}
module.exports = { turnSummary, turnContent, syncCard, createActivitySync };
