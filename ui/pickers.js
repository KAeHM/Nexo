let picker = null;
const labelKey = (s) => s.trim().normalize("NFC").toLocaleLowerCase("pt-BR");
function labelTone(name) {
  const known = new Map(
    Object.entries({
      performance: "amber",
      acessos: "cyan",
      design: "rose",
      interface: "purple",
      diagnóstico: "blue",
      qa: "amber",
      backup: "cyan",
    }),
  );
  return (
    known.get(labelKey(name)) ||
    ["amber", "blue", "rose", "purple", "cyan"][
      [...labelKey(name)].reduce(
        (hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0,
        0,
      ) % 5
    ]
  );
}
function labelPill(name) {
  return `<span class="tag ${labelTone(name)}"><i></i>${esc(name)}</span>`;
}
function labelCaption(values) {
  return values.length
    ? values.map(labelPill).join("")
    : icon("tag", 13) + "Etiquetas";
}
function labelField(values, id = "") {
  return `<span class="label-field"><button type="button" class="label-trigger" data-label-picker data-card="${esc(id)}" aria-label="Alterar etiquetas" aria-haspopup="listbox" aria-expanded="false">${labelCaption(values)}</button><input type="hidden" name="tags" value="${esc(JSON.stringify(values))}"></span>`;
}
const chooserNames = {
  group: "Projeto e grupo",
  stage: "Etapa",
  detailStage: "Etapa",
  priority: "Prioridade",
  detailPriority: "Prioridade",
  project: "Projeto",
  bucket: "Categoria",
  template: "Modelo de fluxo",
  color: "Cor",
  mode: "Ambiente de execução",
  hubDays: "Período",
};
function closePicker(restore = false) {
  if (!picker) return;
  const { anchor, panel } = picker;
  picker = null;
  anchor.setAttribute("aria-expanded", "false");
  panel.remove();
  if (restore && anchor.isConnected) anchor.focus({ preventScroll: true });
}
function pickerPosition() {
  if (!picker) return;
  const { panel, anchor } = picker;
  if (!anchor.isConnected) {
    closePicker();
    return;
  }
  const rect = (
    anchor.closest(".property-chip") || anchor
  ).getBoundingClientRect();
  const height = panel.offsetHeight;
  const below = innerHeight - rect.bottom - 9,
    above = rect.top - 9;
  const y =
    height > below && above > below ? rect.top - 5 - height : rect.bottom + 5;
  panel.style.left =
    Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + "px";
  panel.style.top = Math.max(8, Math.min(y, innerHeight - height - 8)) + "px";
}
function optionMark(anchor, value) {
  if (
    ["priority", "detailPriority"].includes(anchor.name) &&
    ["Alta", "Média", "Baixa"].includes(value)
  )
    return priority({ priority: value });
  if (anchor.name === "group" && grp(value))
    return pIcon(proj(grp(value).project), true);
  if (anchor.name === "project" && proj(value)) return pIcon(proj(value), true);
  if (anchor.name === "bucket") return statusIcon(value);
  if (anchor.name === "color") return colorSwatch(value);
  if (["stage", "detailStage"].includes(anchor.name)) {
    const group =
      anchor.name === "stage"
        ? grp(anchor.form?.elements.group?.value)
        : grp(card(state.issue)?.group);
    const s = group?.stages.find((s) => s.id === value);
    if (s) return statusIcon(s.bucket);
  }
  return "";
}
function drawPicker(reset = false) {
  const p = picker;
  if (!p) return;
  const q = labelKey(p.input.value),
    selected = p.multiple
      ? JSON.parse(p.anchor.nextElementSibling.value)
      : [p.anchor.value];
  const chosen = new Set(selected.map(labelKey));
  let options;
  if (p.multiple) {
    const form = p.anchor.closest('[data-form="card"]');
    const current = card(p.anchor.dataset.card || (form && state.dialog?.id));
    const group = grp(current?.group || form?.elements.group?.value);
    const stage = group?.stages.find(s => s.id === (current?.stage || form?.elements.stage?.value));
    const suggested = (stage?.suggestedLabels || []).map(labelKey);
    const names = new Map(
      [
        ...(group?.stages.flatMap(s => s.suggestedLabels || []) || []),
        ...state.db.labels,
        ...state.db.cards.flatMap((c) => c.tags),
        ...selected,
      ].map((n) => [labelKey(n), n]),
    );
    options = [...names.values()]
      .sort((a, b) => {
        const rank = name => {
          const index = suggested.indexOf(labelKey(name));
          return index === -1 ? suggested.length : index;
        };
        return rank(a) - rank(b) || a.localeCompare(b, "pt-BR");
      })
      .filter((n) => labelKey(n).includes(q))
      .map((value) => ({
        value,
        label: value,
        mark:
          '<span class="tag dot-only ' + labelTone(value) + '"><i></i></span>',
      }));
    if (q && !names.has(q) && p.input.value.trim().length <= 45)
      options.push({
        value: p.input.value.trim(),
        label: "Criar “" + p.input.value.trim() + "”",
        mark: icon("plus", 13),
      });
  } else
    options = [...p.anchor.options]
      .filter((o) => !o.disabled && labelKey(o.text).includes(q))
      .map((o) => ({
        value: o.value,
        label: o.text,
        mark: optionMark(p.anchor, o.value),
      }));
  p.options = options;
  if (reset)
    p.index =
      q || p.multiple
        ? 0
        : Math.max(
            0,
            options.findIndex((o) => o.value === p.anchor.value),
          );
  p.index = Math.max(0, Math.min(p.index, options.length - 1));
  p.list.innerHTML =
    options
      .map(
        (o, i) =>
          `<div role="option" id="picker-option-${i}" data-index="${i}" aria-selected="${chosen.has(labelKey(o.value))}">${o.mark}<span>${esc(o.label)}</span>${chosen.has(labelKey(o.value)) ? icon("check", 14) : ""}</div>`,
      )
      .join("") || '<div class="picker-empty">Nenhuma opção encontrada.</div>';
  highlightPicker(false);
  pickerPosition();
}
function highlightPicker(scroll) {
  const p = picker;
  const row = p.list.querySelector('[data-index="' + p.index + '"]');
  p.list.querySelector(".current")?.classList.remove("current");
  if (row) {
    row.classList.add("current");
    p.input.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({ block: "nearest" });
  } else p.input.removeAttribute("aria-activedescendant");
}
async function selectPicker(index) {
  const p = picker,
    option = p?.options[index];
  if (!option || p.busy) return;
  if (!p.multiple) {
    const anchor = p.anchor;
    closePicker(true);
    anchor.value = option.value;
    anchor.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  const field = p.anchor.nextElementSibling,
    value = option.value,
    key = labelKey(value),
    values = JSON.parse(field.value);
  const remove = values.some((v) => labelKey(v) === key);
  let next = remove
    ? values.filter((v) => labelKey(v) !== key)
    : [...values, value];
  const id = p.anchor.dataset.card;
  p.busy = true;
  try {
    if (id) {
      const saved = await api.save("label", { id, name: value, remove });
      Object.assign(card(id), saved);
      next = saved.tags;
      if (!remove && !state.db.labels.some((n) => labelKey(n) === key))
        state.db.labels.push(value);
    }
    field.value = JSON.stringify(next);
    p.anchor.innerHTML = labelCaption(next);
    if (picker === p) {
      p.input.value = "";
      drawPicker(false);
      p.input.focus();
    }
  } catch (e) {
    toast(errorText(e));
  } finally {
    p.busy = false;
  }
}
function openPicker(anchor, term = "") {
  if (picker?.anchor === anchor) {
    closePicker(true);
    return;
  }
  closePicker();
  const multiple = anchor.hasAttribute("data-label-picker");
  const name = multiple ? "Etiquetas" : chooserNames[anchor.name] || "Opções";
  const panel = document.createElement("div");
  panel.className = "choice-menu";
  panel.setAttribute("popover", "manual");
  panel.innerHTML = `<div class="picker-search">${icon("search", 14)}<input role="combobox" aria-label="Buscar ${esc(name.toLowerCase())}" aria-controls="choice-options" aria-expanded="true" aria-autocomplete="list" placeholder="${multiple ? "Adicionar etiquetas…" : "Buscar…"}"></div>${multiple ? '<div class="picker-label">Etiquetas do workspace</div>' : ""}<div class="choice-list" role="listbox" aria-label="${esc(name)}" ${multiple ? 'aria-multiselectable="true"' : ""} id="choice-options"></div>`;
  document.body.append(panel);
  panel.showPopover();
  const input = panel.querySelector("input");
  picker = {
    anchor,
    panel,
    input,
    list: panel.querySelector(".choice-list"),
    multiple,
    options: [],
    index: 0,
    busy: false,
  };
  anchor.setAttribute("aria-expanded", "true");
  input.value = term;
  input.addEventListener("input", () => drawPicker(true));
  panel.addEventListener("pointermove", (e) => {
    const row = e.target.closest("[data-index]");
    if (picker && row) {
      picker.index = Number(row.dataset.index);
      highlightPicker(false);
    }
  });
  panel.addEventListener("click", (e) => {
    const row = e.target.closest("[data-index]");
    if (row) selectPicker(Number(row.dataset.index));
  });
  drawPicker(true);
  input.focus({ preventScroll: true });
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (
      picker &&
      !picker.panel.contains(e.target) &&
      !picker.anchor.contains(e.target)
    )
      closePicker();
    const anchor =
      e.target.closest("select:not(:disabled)") ||
      e.target
        .closest(".property-chip")
        ?.querySelector("select:not(:disabled)");
    if (anchor && e.button === 0) {
      e.preventDefault();
      openPicker(anchor);
    }
  },
  true,
);
document.addEventListener("click", (e) => {
  const anchor = e.target.closest("[data-label-picker]");
  if (anchor) openPicker(anchor);
});
document.addEventListener(
  "keydown",
  (e) => {
    if (picker) {
      if (e.key === "Tab" || e.key === "Escape") {
        closePicker(true);
        if (e.key === "Escape") e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === "Enter") selectPicker(picker.index);
        else {
          picker.index = Math.max(
            0,
            Math.min(
              picker.options.length - 1,
              picker.index + (e.key === "ArrowDown" ? 1 : -1),
            ),
          );
          highlightPicker(true);
        }
      }
      return;
    }
    if (
      e.target.matches("select:not(:disabled)") &&
      !e.ctrlKey &&
      !e.metaKey &&
      (["Enter", " ", "ArrowUp", "ArrowDown"].includes(e.key) ||
        e.key.length === 1)
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openPicker(e.target, e.key.length === 1 && e.key !== " " ? e.key : "");
    }
  },
  true,
);
window.addEventListener("resize", pickerPosition);
window.addEventListener(
  "scroll",
  (e) => {
    if (picker && !picker.panel.contains(e.target)) pickerPosition();
  },
  true,
);
