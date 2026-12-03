const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { fileURLToPath } = require("node:url");
const markdown = require("./ui/vendor/markdown-it.min.js")({ html: false });
const validLink = markdown.validateLink;
markdown.validateLink = (href) => /^file:\/\/\//i.test(href) || validLink(href);
const maxBytes = 8 * 1024 * 1024,
  maxTotal = 20 * 1024 * 1024,
  maxImages = 8;

function imageBytes(value) {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil(maxBytes / 3) * 4 + 64
  )
    throw Error("Cada imagem pode ter até 8 MB.");
  const match =
    /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/i.exec(value);
  if (!match) throw Error("Use uma imagem PNG, JPEG, WebP ou GIF.");
  return Buffer.from(match[2], "base64");
}
function identify(bytes) {
  if (!bytes.length || bytes.length > maxBytes)
    throw Error("Cada imagem pode ter até 8 MB.");
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return "image/gif";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  throw Error("Formato de imagem não reconhecido.");
}
function localImage(reference, roots) {
  let candidate = reference;
  if (/^file:\/\//i.test(candidate)) candidate = fileURLToPath(candidate);
  else candidate = decodeURIComponent(candidate);
  if (process.platform === "win32")
    candidate = candidate.replace(/^\/(?=[a-z]:[\\/])/i, "");
  if (/^[\\/]{2}/.test(candidate) || !roots?.length)
    throw Error("Imagem fora da pasta vinculada.");
  for (const root of roots.filter(Boolean)) {
    if (/^[\\/]{2}/.test(root) || !fs.existsSync(root)) continue;
    const base = fs.realpathSync(root);
    const target = path.resolve(base, candidate);
    const inside = (name) => {
      const rel = path.relative(base, name);
      return (
        rel &&
        rel !== ".." &&
        !rel.startsWith(".." + path.sep) &&
        !path.isAbsolute(rel)
      );
    };
    if (!inside(target) || !fs.existsSync(target)) continue;
    const real = fs.realpathSync(target);
    if (!inside(real)) continue;
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > maxBytes)
      throw Error("Imagem indisponível ou maior que 8 MB.");
    return { bytes: fs.readFileSync(real), name: path.basename(real) };
  }
  throw Error("Imagem indisponível na pasta vinculada.");
}
function imageTokens(text) {
  if (!text || !text.includes("![")) return [];
  return markdown
    .parse(text, {})
    .flatMap((block) =>
      (block.children || []).filter((t) => t.type === "image"),
    );
}
function projectImages(items, text, roots) {
  if (!Array.isArray(items)) throw Error("Informe uma lista de imagens.");
  const result = items.map((item) => {
    if (!item.path) return item;
    const local = localImage(item.path, roots);
    return { ...local, name: item.name || local.name, ref: item.path };
  });
  const refs = new Set(result.map((i) => i.ref));
  for (const token of imageTokens(text)) {
    const ref = token.attrGet("src");
    if (
      !ref ||
      refs.has(ref) ||
      /^(?:https?:|data:|attachment:|\/\/)/i.test(ref) ||
      result.length >= maxImages
    )
      continue;
    try {
      const file = localImage(ref, roots);
      identify(file.bytes);
      result.push({ ...file, ref });
      refs.add(ref);
    } catch {
      /* Preserve the original Markdown when a referenced file is unavailable. */
    }
  }
  return result;
}
function createMedia(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS card_media(card TEXT,owner TEXT,id TEXT,name TEXT,mime TEXT,data BLOB NOT NULL,PRIMARY KEY(card,owner,id));
    CREATE TABLE IF NOT EXISTS event_content(seq INTEGER PRIMARY KEY,source TEXT,markdown TEXT,images TEXT);
    CREATE TRIGGER IF NOT EXISTS clear_card_media AFTER DELETE ON records WHEN OLD.kind='cards' BEGIN
      DELETE FROM card_media WHERE card=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS clear_event_content AFTER DELETE ON events BEGIN
      DELETE FROM event_content WHERE seq=OLD.seq;
      DELETE FROM card_media WHERE card=OLD.card AND owner='event/' || OLD.seq;
    END;`);
  function replace(card, owner, items) {
    if (!Array.isArray(items) || items.length > maxImages)
      throw Error("Adicione até 8 imagens.");
    const result = [],
      keep = new Set();
    let total = 0;
    for (const item of items) {
      let id, name, mime, size;
      if (item.id) {
        const row = db
          .prepare(
            "SELECT id,name,mime,length(data) size FROM card_media WHERE card=? AND owner=? AND id=?",
          )
          .get(card, owner, item.id);
        if (!row) throw Error("Imagem não encontrada nesta tarefa.");
        ({ id, name, mime, size } = row);
      } else {
        const bytes =
          item.bytes instanceof Buffer ? item.bytes : imageBytes(item.dataUrl);
        mime = identify(bytes);
        id = createHash("sha256").update(bytes).digest("hex");
        size = bytes.length;
        name = String(item.name || "Imagem").slice(0, 180);
        db.prepare("INSERT OR IGNORE INTO card_media VALUES(?,?,?,?,?,?)").run(
          card,
          owner,
          id,
          name,
          mime,
          bytes,
        );
      }
      if (!keep.has(id)) {
        total += size;
        keep.add(id);
      }
      if (total > maxTotal)
        throw Error("As imagens juntas podem ter até 20 MB.");
      if (!result.some((r) => r.id === id && r.ref === item.ref))
        result.push({
          id,
          name,
          mime,
          size,
          ...(item.ref ? { ref: item.ref } : {}),
        });
    }
    for (const row of db
      .prepare("SELECT id FROM card_media WHERE card=? AND owner=?")
      .all(card, owner)) {
      if (!keep.has(row.id))
        db.prepare(
          "DELETE FROM card_media WHERE card=? AND owner=? AND id=?",
        ).run(card, owner, row.id);
    }
    return result;
  }
  function read(card, id) {
    return db
      .prepare("SELECT mime,data FROM card_media WHERE card=? AND id=? LIMIT 1")
      .get(card, id);
  }
  return { replace, read };
}
module.exports = {
  createMedia,
  imageBytes,
  identify,
  localImage,
  projectImages,
  imageTokens,
  maxImages,
  maxTotal,
  maxBytes,
};
