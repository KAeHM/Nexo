const taskEditors = new Map();
const taskMarkdown = window.markdownit({ html: false, breaks: true });
taskMarkdown.validateLink = md.validateLink;
taskMarkdown.renderer.rules.image = (tokens, i) => {
  const t = tokens[i];
  return `<img data-task-src="${esc(t.attrGet("src"))}" alt="${esc(t.content)}" title="${esc(t.attrGet("title") || "")}">`;
};

function taskEditorField(name, value, label, hint) {
  return `<textarea name="${name}" hidden>${esc(value)}</textarea>
    <div class="task-field" id="writing-${name}" data-block-field="${name}" data-label="${esc(label)}" data-hint="${esc(hint)}"></div>`;
}
function referencedTaskImages(d) {
  const refs = new Set();
  for (const editor of taskEditors.values())
    editor.state.doc.descendants((node) => {
      if (node.type.name === "image") refs.add(node.attrs.src);
    });
  return d.images.filter(
    (i) => refs.has("attachment:" + imageKey(i)) || refs.has(i.ref),
  );
}
function taskImagesToSave(d) {
  const used = new Set(referencedTaskImages(d).map(imageKey));
  return d.images.filter(
    (i) => !d.inlineImages.has(imageKey(i)) || used.has(imageKey(i)),
  );
}
function taskImageExtension(d) {
  return NexoTiptap.Image.extend({
    parseHTML() {
      return [{ tag: "img[data-task-src]" }, ...this.parent()];
    },
    addAttributes() {
      return {
        ...this.parent(),
        src: {
          default: null,
          parseHTML: (el) =>
            el.getAttribute("data-task-src") || el.getAttribute("src"),
        },
      };
    },
    renderMarkdown(node) {
      const alt = String(node.attrs.alt || "").replace(/[\\[\]]/g, "\\$&");
      const src = String(node.attrs.src || "")
        .replace(/[()\\]/g, "\\$&")
        .replace(/[\s<>]/g, (c) => encodeURIComponent(c));
      const title = String(node.attrs.title || "").replace(/["\\]/g, "\\$&");
      return `![${alt}](${src}${title ? ' "' + title + '"' : ""})`;
    },
    addNodeView() {
      return ({ node }) => {
        const image = document.createElement("img");
        const ref = node.attrs.src;
        const file = d.images.find(
          (i) => ref === "attachment:" + imageKey(i) || ref === i.ref,
        );
        const source = file ? mediaUrl(d.id, file) : webLink(ref, true);
        image.alt = node.attrs.alt || file?.name || "Imagem";
        image.referrerPolicy = "no-referrer";
        if (source) image.src = source;
        return { dom: image };
      };
    },
  }).configure({ inline: true });
}

const blockCommands = [
  { label: "Texto", glyph: "Aa", run: (chain) => chain.setParagraph() },
  {
    label: "Título",
    glyph: "H1",
    run: (chain) => chain.setHeading({ level: 1 }),
  },
  {
    label: "Subtítulo",
    glyph: "H2",
    run: (chain) => chain.setHeading({ level: 2 }),
  },
  { label: "Imagem", symbol: "image" },
  {
    label: "Lista com marcadores",
    glyph: "•",
    run: (chain) => chain.toggleBulletList(),
  },
  {
    label: "Lista numerada",
    glyph: "1.",
    run: (chain) => chain.toggleOrderedList(),
  },
  { label: "Citação", glyph: "❝", run: (chain) => chain.toggleBlockquote() },
  {
    label: "Bloco de código",
    glyph: "</>",
    run: (chain) => chain.toggleCodeBlock(),
  },
  { label: "Divisória", glyph: "―", run: (chain) => chain.setHorizontalRule() },
  { label: "Negrito", glyph: "B", run: (chain) => chain.toggleBold() },
  { label: "Itálico", glyph: "𝑖", run: (chain) => chain.toggleItalic() },
  {
    label: "Código em linha",
    glyph: "` `",
    run: (chain) => chain.toggleCode(),
  },
];
const normalizeCommand = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function slashMenu(editor, form, chooseFile) {
  const root = editor.view.dom;
  const menu = document.createElement("div");
  menu.id = root.id + "-commands";
  menu.className = "slash-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Inserir no texto");
  menu.hidden = true;
  form.append(menu);
  let match = null,
    dismissed = null,
    options = [],
    index = 0;
  function close() {
    menu.hidden = true;
    root.removeAttribute("aria-activedescendant");
    root.removeAttribute("aria-controls");
    match = null;
  }
  function position() {
    if (menu.hidden) return;
    const caret = editor.view.coordsAtPos(editor.state.selection.from);
    const gap = 6,
      margin = 8;
    menu.style.left =
      Math.max(
        margin,
        Math.min(caret.left, innerWidth - menu.offsetWidth - margin),
      ) + "px";
    const below = innerHeight - caret.bottom - margin;
    menu.style.top =
      (below >= menu.offsetHeight + gap || below >= caret.top - margin
        ? Math.min(caret.bottom + gap, innerHeight - menu.offsetHeight - margin)
        : Math.max(margin, caret.top - gap - menu.offsetHeight)) + "px";
  }
  function highlight(scroll) {
    [...menu.children].forEach((row, i) =>
      row.setAttribute("aria-selected", String(index === i)),
    );
    const selected = menu.children[index];
    if (selected) {
      root.setAttribute("aria-activedescendant", selected.id);
      if (scroll) selected.scrollIntoView({ block: "nearest" });
    }
  }
  function refresh() {
    const { empty, $from, from } = editor.state.selection;
    const before = $from.parent.textBetween(
      0,
      $from.parentOffset,
      "",
      "\ufffc",
    );
    const token =
      empty &&
      editor.view.hasFocus() &&
      !editor.isActive("codeBlock") &&
      !editor.isActive("code") &&
      /(?:^|\s)\/(\p{L}[\p{L}\p{M} ]{0,35}|)$/u.exec(before);
    if (!token) {
      dismissed = null;
      close();
      return;
    }
    const query = normalizeCommand(token[1]),
      start = from - token[1].length - 1;
    if (dismissed === start) return close();
    if (match?.from === start && match.to === from && match.query === query)
      return position();
    options = blockCommands.filter((c) =>
      normalizeCommand(c.label).includes(query),
    );
    if (!options.length) return close();
    match = { from: start, to: from, query };
    index = 0;
    menu.innerHTML = options
      .map(
        (command, i) =>
          `<div role="option" id="${menu.id}-${i}" data-choice="${i}"><span aria-hidden="true">${command.symbol ? icon(command.symbol, 16) : esc(command.glyph)}</span>${esc(command.label)}</div>`,
      )
      .join("");
    menu.scrollTop = 0;
    menu.hidden = false;
    root.setAttribute("aria-controls", menu.id);
    highlight(false);
    position();
  }
  function select() {
    if (!match) return;
    const { from, to } = match;
    const cmd = options[index];
    close();
    const chain = editor.chain().focus().deleteRange({ from, to });
    if (cmd.run) cmd.run(chain).run();
    else {
      chain.run();
      chooseFile();
    }
  }
  menu.onmousedown = (e) => e.preventDefault();
  menu.onmousemove = (e) => {
    const row = e.target.closest("[data-choice]");
    if (row) {
      index = Number(row.dataset.choice);
      highlight(false);
    }
  };
  menu.onclick = (e) => {
    const row = e.target.closest("[data-choice]");
    if (row) {
      index = Number(row.dataset.choice);
      select();
    }
  };
  const abort = new AbortController();
  window.addEventListener("resize", position, { signal: abort.signal });
  window.addEventListener("scroll", position, {
    capture: true,
    signal: abort.signal,
  });
  editor.on("transaction", refresh);
  editor.on("blur", close);
  editor.on("destroy", () => {
    abort.abort();
    menu.remove();
  });
  return (e) => {
    if (!match || e.isComposing || e.ctrlKey || e.metaKey || e.altKey)
      return false;
    if (e.key === "Escape") {
      dismissed = match.from;
      close();
    } else if (e.key === "Enter") select();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      index =
        (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) %
        options.length;
      highlight(true);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
}

// The file picker and file reads can finish after more typing. Keep their insertion point in the document.
function imageTarget(editor, position) {
  const selection =
    position == null
      ? editor.state.selection
      : NexoTiptap.TextSelection.near(editor.state.doc.resolve(position));
  let bookmark = selection.getBookmark();
  const map = ({ transaction }) => {
    bookmark = bookmark.map(transaction.mapping);
  };
  editor.on("transaction", map);
  return {
    release: () => editor.off("transaction", map),
    insert(images) {
      if (editor.isDestroyed) return;
      const { from, to } = bookmark.resolve(editor.state.doc);
      editor
        .chain()
        .insertContentAt(
          { from, to },
          images.map((i) => ({
            type: "image",
            attrs: { src: "attachment:" + i.draftId, alt: i.name },
          })),
        )
        .run();
    },
  };
}
function mountTaskEditors(container, d) {
  const form = container.querySelector('[data-form="card"]');
  if (!form) return;
  const files = form.querySelector("[data-image-files]");
  files.oncancel = () => {
    d.fileTarget?.release();
    d.fileTarget = null;
  };
  for (const field of form.querySelectorAll("[data-block-field]")) {
    const name = field.dataset.blockField,
      source = form.elements[name],
      original = source.value;
    let initial, menuKey;
    const editor = new NexoTiptap.Editor({
      element: field,
      injectCSS: false,
      extensions: [
        NexoTiptap.StarterKit.configure({
          link: { openOnClick: false },
          underline: false,
          trailingNode: false,
        }),
        taskImageExtension(d),
        NexoTiptap.TableKit,
        NexoTiptap.Markdown,
      ],
      content: taskMarkdown.render(original),
      editorProps: {
        attributes: {
          id: "task-text-" + name,
          class: "markdown-body task-text",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": field.dataset.label,
          "aria-placeholder": field.dataset.hint,
        },
        handleKeyDown(view, event) {
          if (menuKey?.(event)) return true;
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            form.requestSubmit();
            return true;
          }
          return false;
        },
        handlePaste(view, event) {
          const clipboard = event.clipboardData;
          const images = [...clipboard.files].filter((f) =>
            f.type.startsWith("image/"),
          );
          if (images.length) {
            event.preventDefault();
            event.stopPropagation();
            queueImages(images, form, imageTarget(editor));
            return true;
          }
          const plain = clipboard.getData("text/plain");
          if (
            !editor.isActive("codeBlock") &&
            !clipboard.getData("text/html") &&
            /(?:^|\n)(?:#{1,6} |[-*] |\d+\. |>{1,3} |`{3})|\*\*[^*]+\*\*|!?\[[^\]]*\]\([^)]+\)/.test(
              plain,
            )
          ) {
            editor.commands.insertContent(taskMarkdown.render(plain));
            return true;
          }
          return false;
        },
        handleDrop(view, event) {
          if (!event.dataTransfer.files.length) return false;
          event.preventDefault();
          event.stopPropagation();
          const pos = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          })?.pos;
          queueImages(
            [...event.dataTransfer.files],
            form,
            imageTarget(editor, pos),
          );
          return true;
        },
      },
      onUpdate({ editor }) {
        source.value = editor.state.doc.eq(initial)
          ? original
          : editor.getMarkdown();
        field.classList.toggle("empty-field", editor.isEmpty);
      },
    });
    initial = editor.state.doc;
    field.classList.toggle("empty-field", editor.isEmpty);
    menuKey = slashMenu(editor, form, () => {
      d.fileTarget?.release();
      d.fileTarget = imageTarget(editor);
      files.click();
    });
    taskEditors.set(name, editor);
  }
  d.inlineImages = new Set(referencedTaskImages(d).map(imageKey));
  updateDraftGallery(d, form);
}
function disposeTaskEditors() {
  for (const editor of taskEditors.values()) editor.destroy();
  taskEditors.clear();
}
