/*
 * Finestre del sito (al posto di confirm/alert/prompt del browser), tutte con lo stesso aspetto.
 *
 *   await confirmDialog({ title, text, ok, cancel, danger })      -> true / false
 *   await formDialog({ title, intro, fields, ok, cancel, wide })  -> { nome: valore, ... } / null
 *
 * fields: [{ name, label, type: "text"|"email"|"date"|"number"|"select"|"textarea"|"checkbox",
 *            value, placeholder, hint, required, options: [[valore, etichetta]], half, section, min, max, step }]
 * Esc o clic fuori annullano. Invio conferma (tranne nelle aree di testo).
 */

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
};

let open = null; // una finestra alla volta

function show(build) {
  return new Promise((resolve) => {
    if (open) open.close();
    const d = el("dialog", { class: "ui-dialog", "aria-labelledby": "ui-dialog-title" });
    let result = null;
    const done = (v) => { result = v; d.close(); };
    d.addEventListener("close", () => { d.remove(); if (open === d) open = null; resolve(result); });
    d.addEventListener("click", (e) => { if (e.target === d) done(null); });
    d.append(build(done));
    document.body.append(d);
    open = d;
    d.showModal();
    (d.querySelector("[autofocus]") || d.querySelector("input, select, textarea, .btn.primary"))?.focus();
  });
}

export function confirmDialog({ title, text, ok = "Conferma", cancel = "Annulla", danger = false }) {
  return show((done) => el("div", { class: "ui-dialog-box" },
    el("h2", { id: "ui-dialog-title" }, title),
    ...[].concat(text).filter(Boolean).map((t) => el("p", {}, t)),
    el("div", { class: "ui-dialog-actions" },
      el("button", { type: "button", class: "btn ghost", onclick: () => done(false) }, cancel),
      el("button", { type: "button", class: `btn ${danger ? "danger-solid" : "primary"}`, autofocus: true, onclick: () => done(true) }, ok)),
  )).then((v) => v === true);
}

export function formDialog({ title, intro = "", fields, ok = "Conferma", cancel = "Annulla", wide = false, validate = null }) {
  return show((done) => {
    const inputs = {};
    const error = el("p", { class: "ui-dialog-error", role: "alert", hidden: true });
    const body = [];
    for (const f of fields) {
      if (f.section) { body.push(el("h3", { class: "ui-dialog-section" }, f.section)); continue; }
      let input;
      const common = { name: f.name, id: `uid-${f.name}`, required: f.required, placeholder: f.placeholder, autofocus: f.autofocus };
      if (f.type === "select") {
        input = el("select", common, ...(f.options || []).map(([v, l]) => el("option", { value: v, selected: String(f.value ?? "") === String(v) }, l)));
      } else if (f.type === "textarea") {
        input = el("textarea", { ...common, rows: f.rows || 3 });
        input.value = f.value ?? "";
      } else if (f.type === "checkbox") {
        input = el("input", { ...common, type: "checkbox", checked: Boolean(f.value) });
      } else {
        input = el("input", { ...common, type: f.type || "text", min: f.min, max: f.max, step: f.step, autocomplete: "off" });
        input.value = f.value ?? "";
      }
      inputs[f.name] = input;
      body.push(f.type === "checkbox"
        ? el("label", { class: "ui-check" }, input, f.label)
        : el("label", { class: `ui-field${f.half ? " half" : ""}`, for: common.id },
          el("span", {}, f.label, f.required ? el("i", { "aria-hidden": "true" }, " *") : ""), input,
          f.hint ? el("small", {}, f.hint) : ""));
    }
    const read = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.type === "checkbox" ? i.checked : i.value.trim()]));
    const form = el("form", {
      class: `ui-dialog-box${wide ? " wide" : ""}`, novalidate: true,
      oninput: () => { error.hidden = true; },
      onsubmit: (e) => {
        e.preventDefault();
        const values = read();
        const missing = fields.filter((f) => f.required && !f.section && (f.type === "checkbox" ? !values[f.name] : !values[f.name]));
        const msg = missing.length ? `Compila: ${missing.map((f) => f.label.replace(/[:*]/g, "").trim()).join(", ")}.` : validate?.(values) || "";
        if (msg) {
          error.textContent = msg;
          error.hidden = false;
          (missing.length ? inputs[missing[0].name] : null)?.focus();
          return;
        }
        done(values);
      },
    },
    el("h2", { id: "ui-dialog-title" }, title),
    intro ? el("p", { class: "ui-dialog-intro" }, intro) : "",
    el("div", { class: "ui-fields" }, ...body),
    error,
    el("div", { class: "ui-dialog-actions" },
      el("button", { type: "button", class: "btn ghost", onclick: () => done(null) }, cancel),
      el("button", { type: "submit", class: "btn primary" }, ok)));
    return form;
  });
}
