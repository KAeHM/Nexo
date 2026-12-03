const md = window.markdownit({ html: false, breaks: true, linkify: false });
const validRichLink = md.validateLink;
md.validateLink = (href) => /^file:\/\/\//i.test(href) || validRichLink(href);
const mediaUrl = (cardId, image) =>
  image.dataUrl ||
  "nexo-image://local/" + encodeURIComponent(cardId) + "/" + image.id;
function webLink(value, image = false) {
  try {
    const url = new URL(value);
    return (
      image
        ? url.protocol === "https:"
        : ["http:", "https:"].includes(url.protocol)
    )
      ? url.href
      : "";
  } catch {
    return "";
  }
}
md.renderer.rules.link_open = (tokens, index) => {
  const href = webLink(tokens[index].attrGet("href"));
  return href
    ? '<a href="' + esc(href) + '" data-web-link rel="noreferrer">'
    : "<a>";
};
function imageButton(src, name, inline = false) {
  return `<button type="button" class="rich-image ${inline ? "inline-image" : ""}" aria-label="${esc("Ampliar " + name)}" data-rich-image><img loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" alt="${esc(name)}"></button>`;
}
md.renderer.rules.image = (tokens, index, options, env) => {
  const token = tokens[index],
    ref = token.attrGet("src");
  const attachment = env.images.find(
    (i) => i.ref === ref || ref === "attachment:" + i.id,
  );
  const src = attachment ? mediaUrl(env.card, attachment) : webLink(ref, true);
  const alt = token.content || attachment?.name || "Imagem";
  if (attachment) env.used.add(attachment.id);
  return src
    ? imageButton(src, alt, true)
    : '<span class="missing-image">' +
        esc(alt) +
        " · imagem indisponível</span>";
};
function formattedText(text, env) {
  return (
    '<div class="markdown-body">' +
    md.render(String(text || ""), env) +
    "</div>"
  );
}
function remainingImages(env) {
  const { images, card: cardId } = env;
  const remaining = images.filter(
    (i, index) =>
      !env.used.has(i.id) &&
      images.findIndex((other) => other.id === i.id) === index,
  );
  return remaining.length
    ? '<div class="image-gallery">' +
        remaining
          .map((i) => imageButton(mediaUrl(cardId, i), i.name))
          .join("") +
        "</div>"
    : "";
}
function richText(text, cardId = "", images = []) {
  const env = { card: cardId, images, used: new Set() };
  return formattedText(text, env) + remainingImages(env);
}
function taskSummary(c) {
  const env = { card: c.id, images: c.images || [], used: new Set() };
  const body = formattedText(c.body || "Sem descrição.", env);
  const criteria = formattedText(
    c.accept || "Nenhum critério registrado.",
    env,
  );
  return `<div class="issue-description">${body}${remainingImages(env)}</div><section class="issue-accept"><h3>${icon("check", 14)} Critérios de aceite</h3>${criteria}</section>`;
}
const imageKey = (image) => image.id || image.draftId;
function draftGallery(d) {
  return d.images
    .map((image, index) => {
      if (d.inlineImages?.has(imageKey(image))) return "";
      return `<div class="draft-image">${imageButton(mediaUrl(d.id, image), image.name)}
      <button type="button" class="detach-image" data-detach="${index}" aria-label="${esc("Remover " + image.name)}" title="Remover imagem">${icon("x", 12)}</button></div>`;
    })
    .join("");
}
function updateDraftGallery(d, form) {
  if (state.dialog === d && form.isConnected)
    form.querySelector(".draft-gallery").innerHTML = draftGallery(d);
}
async function readDraftImage(file) {
  if (
    !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)
  )
    throw Error("Use imagens PNG, JPEG, WebP ou GIF.");
  if (file.size > 8 * 1024 * 1024)
    throw Error("Cada imagem pode ter até 8 MB.");
  const data = await file.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const draftId = [...hash]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error("Não foi possível ler a imagem."));
    reader.readAsDataURL(file);
  });
  return {
    draftId,
    name: file.name || "Imagem colada",
    size: file.size,
    dataUrl,
  };
}
function queueImages(files, form, target) {
  if (!files.length) return;
  const d = state.dialog;
  const pending = (d.imageQueue || Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if (
        files.length > 8 ||
        files.reduce((sum, f) => sum + f.size, 0) > 20 * 1024 * 1024
      )
        throw Error("Adicione até 8 imagens, com até 20 MB no total.");
      const added = await Promise.all(files.map(readDraftImage));
      if (state.dialog !== d || !form.isConnected) return;
      const active = new Map(taskImagesToSave(d).map((i) => [imageKey(i), i]));
      for (const image of added) active.set(image.draftId, image);
      if (
        active.size > 8 ||
        [...active.values()].reduce((sum, i) => sum + i.size, 0) >
          20 * 1024 * 1024
      )
        throw Error("Cada tarefa aceita até 8 imagens e 20 MB no total.");
      for (const image of added) {
        if (!d.images.some((i) => imageKey(i) === image.draftId)) {
          d.images.push(image);
          if (target) d.inlineImages.add(image.draftId);
        }
        if (!target) d.inlineImages.delete(image.draftId);
      }
      if (target) target.insert(added);
      updateDraftGallery(d, form);
    });
  d.imageQueue = pending;
  pending
    .catch((e) => toast(e.message))
    .finally(() => {
      target?.release();
      if (d.imageQueue === pending) d.imageQueue = null;
    });
}
const viewer = document.querySelector("#image-viewer");
viewer.querySelector("button").onclick = () => viewer.close();
viewer.addEventListener("click", (e) => {
  if (e.target === viewer) viewer.close();
});
viewer.addEventListener("close", () =>
  viewer.querySelector("img").removeAttribute("src"),
);
document.addEventListener("click", (e) => {
  const image = e.target.closest("[data-rich-image]");
  if (image) {
    e.preventDefault();
    const thumb = image.querySelector("img"),
      full = viewer.querySelector("img");
    full.referrerPolicy = "no-referrer";
    full.alt = thumb.alt;
    full.src = thumb.src;
    viewer.querySelector("span").textContent = thumb.alt;
    if (!viewer.open) viewer.showModal();
    return;
  }
  const link = e.target.closest("[data-web-link]");
  if (link) {
    e.preventDefault();
    api.openLink(link.href).catch((err) => toast(errorText(err)));
    return;
  }
  const form = e.target.closest('[data-form="card"]');
  if (!form) return;
  const d = state.dialog;
  const remove = e.target.closest("[data-detach]");
  if (remove) {
    d.images.splice(Number(remove.dataset.detach), 1);
    updateDraftGallery(d, form);
  }
});
document.addEventListener("change", (e) => {
  if (!e.target.matches("[data-image-files]")) return;
  const d = state.dialog;
  queueImages([...e.target.files], e.target.form, d.fileTarget);
  d.fileTarget = null;
  e.target.value = "";
});
document.addEventListener("paste", (e) => {
  const form = e.target.closest('[data-form="card"]');
  if (!form) return;
  const files = [...e.clipboardData.files].filter((f) =>
    f.type.startsWith("image/"),
  );
  if (files.length) {
    e.preventDefault();
    queueImages(files, form);
  }
});
for (const type of ["dragover", "drop"])
  document.addEventListener(type, (e) => {
    const form = e.target.closest('[data-form="card"]');
    if (!form || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    if (type === "drop") queueImages([...e.dataTransfer.files], form);
  });
