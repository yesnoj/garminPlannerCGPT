/*
 * Scheda «Scrivi l'allenamento»: a destra del testo, le cose che si possono inserire con un clic.
 *
 *  - Aggiungi uno step: una riga completa (tipo, durata e obiettivo adatti allo sport)
 *    sotto la riga dove sta il cursore, con lo stesso rientro.
 *  - Durata e Obiettivo: cambiano la durata o il target della riga del cursore.
 *    Gli obiettivi sono i parametri dell'utente con il loro valore, filtrati per sport.
 *  - Ripetizione: aggiunge un blocco "repeat", oppure mette in una ripetizione le righe selezionate.
 *
 * Le funzioni sul testo (lineAt, parseLine, setDuration, setTarget, addLineAfter, wrapInRepeat)
 * sono pure e si provano in Node.
 */
import { metricOf } from "./params-ui.js";
import { combo, isTouchOnly, isSuggestKey } from "./keys.js";

// ------------------------------------------------------------
// Modelli per sport
// ------------------------------------------------------------

export const STEP_TEMPLATES = {
  running: {
    warmup: "warmup: 10min @ Z2", interval: "interval: 5min @ Z3", recovery: "recovery: 2min @ Z1",
    rest: "rest: 1min", cooldown: "cooldown: 10min @ Z1",
    repeat: "repeat 4:\n  interval: 1km @ Z4\n  recovery: 2min @ Z1",
  },
  cycling: {
    warmup: "warmup: 15min @ Power_Z2", interval: "interval: 10min @ Power_Z4", recovery: "recovery: 5min @ Power_Z1",
    rest: "rest: 2min", cooldown: "cooldown: 10min @ Power_Z1",
    repeat: "repeat 4:\n  interval: 5min @ Power_Z4\n  recovery: 3min @ Power_Z1",
  },
  swimming: {
    warmup: "warmup: 300m @ Swim_Z1", interval: "interval: 100m @ Swim_Z4", recovery: "recovery: 50m @ Swim_Z1",
    rest: "rest: 20sec", cooldown: "cooldown: 200m @ Swim_Z1",
    repeat: "repeat 4:\n  interval: 100m @ Swim_Z4\n  rest: 20sec",
  },
};
/**
 * Modelli per lo sport, adattati ai parametri del piano: un obiettivo che nel piano non c'è
 * diventa la zona di frequenza cardiaca con lo stesso numero (se c'è) oppure si toglie,
 * così lo step aggiunto è sempre valido.
 */
export function templatesFor(sport, params = null) {
  const base = STEP_TEMPLATES[sport] || STEP_TEMPLATES.running;
  if (!params) return base;
  const has = (k) => params.some((p) => String(p.Key ?? "").trim().toLowerCase() === k.toLowerCase());
  const fix = (line) => line.replace(/\s*@\s*([A-Za-z]\w*)\s*$/, (m, key) => {
    if (has(key)) return m;
    const z = /([1-5])$/.exec(key);
    return z && has(`HR_Z${z[1]}`) ? ` @ HR_Z${z[1]}` : "";
  });
  const out = {};
  for (const [k, v] of Object.entries(base)) out[k] = v.split("\n").map(fix).join("\n");
  return out;
}

const STEP_BUTTONS = [
  { kind: "warmup", label: "Riscaldamento" },
  { kind: "interval", label: "Lavoro" },
  { kind: "recovery", label: "Recupero" },
  { kind: "rest", label: "Riposo" },
  { kind: "cooldown", label: "Defaticamento" },
];

const DURATIONS = {
  running: ["30sec", "1min", "2min", "5min", "10min", "20min", "400m", "1km", "5km"],
  cycling: ["30sec", "1min", "5min", "10min", "20min", "1h", "10km", "20km"],
  swimming: ["20sec", "1min", "50m", "100m", "200m", "400m"],
};

const TYPE_LABEL = {
  warmup: "Riscaldamento", interval: "Lavoro", recovery: "Recupero", rest: "Riposo", cooldown: "Defaticamento",
  riscaldamento: "Riscaldamento", lavoro: "Lavoro", recupero: "Recupero", riposo: "Riposo", defaticamento: "Defaticamento",
};

/** Parametri che sono numeri (tolleranze, HR_max, FTP) e non obiettivi da mettere dopo la @. */
const SCALAR_KEYS = new Set(["pace_tolerance", "swim_tolerance", "hr_tolerance", "hr_max", "ftp"]);

/** Gruppi di obiettivi da mostrare per uno sport: [{ title, unit, metrics }]. */
function targetGroups(sport) {
  const hr = { title: "Frequenza cardiaca", metrics: ["hr"], unit: "", gid: "hr" };
  if (sport === "cycling") return [{ title: "Potenza", metrics: ["power"], unit: "", gid: "bike" }, { title: "Cadenza", metrics: ["cadence"], unit: "", gid: "bike" }, hr];
  if (sport === "swimming") return [{ title: "Ritmo", metrics: ["swim_pace"], unit: "/100 m", gid: "swim" }, hr];
  return [{ title: "Ritmo", metrics: ["pace"], unit: "/km", gid: "run" }, hr];
}

const ZONE_MEANING = ["", "recupero, molto facile", "fondo, facile", "medio", "soglia", "massimo, ripetute brevi"];

/** Che cos'è un parametro, in parole: la nota dell'Excel, oppure il significato della zona (Z3 → medio). */
export function paramMeaning(p) {
  const note = String(p.Notes ?? "").trim();
  if (note) return note;
  const z = /z(?:one)?_?([1-5])$/i.exec(String(p.Key ?? "").trim());
  return z ? `Zona ${z[1]}: ${ZONE_MEANING[z[1]]}` : "";
}

/** Obiettivi utili per uno sport: [{ key, value, unit, meaning, group }]. */
export function targetsFor(sport, params) {
  const out = [];
  for (const g of targetGroups(sport)) {
    for (const p of params || []) {
      const key = String(p.Key ?? "").trim();
      if (!key || SCALAR_KEYS.has(key.toLowerCase()) || !g.metrics.includes(metricOf(p))) continue;
      out.push({ key, value: String(p.Expression ?? "").trim(), unit: g.unit, meaning: paramMeaning(p), group: g.title });
    }
  }
  return out;
}

// ------------------------------------------------------------
// Suggerimenti mentre si scrive
// ------------------------------------------------------------

const TYPE_SUGGESTIONS = [
  { text: "warmup", label: "Riscaldamento" },
  { text: "interval", label: "Lavoro" },
  { text: "recovery", label: "Recupero" },
  { text: "rest", label: "Riposo (fermo)" },
  { text: "cooldown", label: "Defaticamento" },
  { text: "repeat", label: "Ripetizione: repeat 4:" },
];

/**
 * Cosa suggerire scrivendo `before` (la riga fino al cursore):
 * { kind: "type"|"duration"|"target", token, items: [{ insert, main, detail, more, then }] } oppure null.
 * `insert` sostituisce `token`; `then` dice se riaprire i suggerimenti dopo (durata → obiettivo).
 */
export function suggestionsFor(before, sport, params) {
  if (before.includes("--") || /^\s*#/.test(before)) return null;
  const low = (x) => x.toLowerCase();
  let m;
  if ((m = /^\s*([A-Za-z]*)$/.exec(before))) {
    const tok = m[1];
    if (!tok) return null;
    const items = TYPE_SUGGESTIONS.filter((t) => t.text.startsWith(low(tok)) && t.text !== low(tok))
      .map((t) => ({ insert: t.text === "repeat" ? "repeat 4:" : `${t.text}: `, main: t.text, detail: t.label, then: t.text !== "repeat" }));
    return items.length ? { kind: "type", token: tok, items } : null;
  }
  if ((m = /^\s*(?:repeat|ripeti)\b/i.exec(before))) return null;
  if ((m = /^\s*[A-Za-zÀ-ÿ_-]+\s*:\s*([^@]*)$/.exec(before))) {
    const typed = m[1];
    if (/\s\S*$/.test(typed.trimStart()) && typed.trim()) return null; // durata già scritta
    const tok = typed.trim();
    const durs = [...(DURATIONS[sport] || DURATIONS.running), "lap-button"];
    const items = durs.filter((d) => d.startsWith(low(tok)) && d !== low(tok))
      .map((d) => ({ insert: `${d} @ `, main: d, detail: d === "lap-button" ? "fino al tasto LAP" : "durata", then: true }));
    return items.length ? { kind: "duration", token: tok, items } : null;
  }
  if ((m = /@\s*(\S*)$/.exec(before))) {
    const tok = m[1];
    const items = targetsFor(sport, params).filter((t) => low(t.key).includes(low(tok)) && low(t.key) !== low(tok))
      .sort((a, b) => Number(!low(a.key).startsWith(low(tok))) - Number(!low(b.key).startsWith(low(tok))))
      .map((t) => ({ insert: t.key, main: t.key, detail: `${t.value}${t.value && t.unit ? ` ${t.unit}` : ""}`, more: t.meaning }));
    if (!tok || "open".startsWith(low(tok))) items.push({ insert: "open", main: "open", detail: "senza obiettivo" });
    return items.length ? { kind: "target", token: tok, items } : null;
  }
  return null;
}

// ------------------------------------------------------------
// Funzioni sul testo
// ------------------------------------------------------------

/** Riga che contiene la posizione `pos`: { start, end, text, number } (number parte da 1). */
export function lineAt(text, pos) {
  const start = text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
  const nl = text.indexOf("\n", pos);
  const end = nl === -1 ? text.length : nl;
  const fixedStart = pos > 0 && text[pos - 1] === "\n" ? pos : start;
  return { start: fixedStart, end, text: text.slice(fixedStart, end), number: text.slice(0, fixedStart).split("\n").length };
}

/**
 * Una riga del DSL: { kind: "step", indent, type, dur, target, note } | { kind: "repeat", indent, count }
 * | { kind: "blank", indent } | { kind: "other", indent } (commenti e righe non riconosciute).
 */
export function parseLine(line) {
  const indent = /^\s*/.exec(line)[0];
  const body = line.slice(indent.length);
  if (!body.trim()) return { kind: "blank", indent };
  if (body.startsWith("#")) return { kind: "other", indent };
  const rep = /^(?:repeat|ripeti)\s+(\d+)/i.exec(body);
  if (rep) return { kind: "repeat", indent, count: Number(rep[1]) };
  const m = /^([A-Za-zÀ-ÿ_-]+)\s*:\s*(.*)$/.exec(body);
  if (!m) return { kind: "other", indent };
  let rest = m[2];
  let note = "";
  const ni = rest.indexOf("--");
  if (ni !== -1) { note = rest.slice(ni).trim(); rest = rest.slice(0, ni); }
  const at = rest.indexOf("@");
  const dur = (at === -1 ? rest : rest.slice(0, at)).trim();
  const target = at === -1 ? "" : rest.slice(at + 1).trim();
  return { kind: "step", indent, type: m[1], dur, target, note };
}

const buildStep = (p) => `${p.indent}${p.type}: ${p.dur}${p.target ? ` @ ${p.target}` : ""}${p.note ? ` ${p.note}` : ""}`;

/** Cambia la durata di una riga di step (null se la riga non è uno step). */
export function setDuration(line, dur) {
  const p = parseLine(line);
  return p.kind === "step" ? buildStep({ ...p, dur }) : null;
}

/** Cambia l'obiettivo di una riga di step; "" lo toglie (step libero). */
export function setTarget(line, target) {
  const p = parseLine(line);
  return p.kind === "step" ? buildStep({ ...p, target }) : null;
}

const indentBlock = (block, indent) => block.split("\n").map((l) => indent + l).join("\n");

/**
 * Aggiunge `block` (una o più righe) sotto la riga del cursore, con lo stesso rientro
 * (rientro in più se la riga è un "repeat"). Una riga vuota viene riempita.
 * Ritorna { text, start, end } con la selezione sulla prima riga aggiunta.
 */
export function addLineAfter(text, pos, block) {
  if (!text.trim()) return { text: block, start: 0, end: block.split("\n")[0].length };
  const ln = lineAt(text, pos);
  const p = parseLine(ln.text);
  if (p.kind === "blank") {
    const ins = indentBlock(block, p.indent);
    const out = text.slice(0, ln.start) + ins + text.slice(ln.end);
    return { text: out, start: ln.start, end: ln.start + ins.split("\n")[0].length };
  }
  const indent = p.kind === "repeat" ? `${p.indent}  ` : p.indent;
  const ins = indentBlock(block, indent);
  const out = `${text.slice(0, ln.end)}\n${ins}${text.slice(ln.end)}`;
  const start = ln.end + 1;
  return { text: out, start, end: start + ins.split("\n")[0].length };
}

/** Mette le righe tra `from` e `to` in un "repeat N:" (rientrandole). Ritorna { text, start, end }. */
export function wrapInRepeat(text, from, to, count = 2) {
  const a = lineAt(text, from);
  const b = lineAt(text, Math.max(from, to - (to > from && text[to - 1] === "\n" ? 1 : 0)));
  const lines = text.slice(a.start, b.end).split("\n");
  const indent = parseLine(lines.find((l) => l.trim()) ?? "").indent ?? "";
  const head = `${indent}repeat ${count}:`;
  const body = lines.map((l) => (l.trim() ? `  ${l}` : l)).join("\n");
  const out = `${text.slice(0, a.start)}${head}\n${body}${text.slice(b.end)}`;
  return { text: out, start: a.start + indent.length + 7, end: a.start + indent.length + 7 + String(count).length };
}

// ------------------------------------------------------------
// Pannello
// ------------------------------------------------------------

let ctx = null; // { state, h, toast, currentRow, sportOf, apply(text, start, end) }

export function initPalette(context) {
  ctx = context;
  const ta = document.getElementById("steps");
  const upd = () => updateCursor();
  for (const ev of ["keyup", "click", "select", "input", "focus"]) ta.addEventListener(ev, upd);
  document.addEventListener("selectionchange", () => { if (document.activeElement === ta) updateCursor(); });
  ta.addEventListener("input", (e) => { if (e.inputType?.startsWith("delete") && !ac.open) return; showSuggestions(); });
  ta.addEventListener("keydown", acKeys, true); // prima del Tab = due spazi
  ta.addEventListener("blur", () => setTimeout(hideSuggestions, 120));
  ta.addEventListener("scroll", hideSuggestions);
}

// ---------- finestrella dei suggerimenti vicino al cursore ----------

const ac = { open: false, items: [], index: 0, token: "", box: null };

/** Posizione del cursore nella textarea, in pixel della pagina (con un div specchio). */
function caretXY(ta) {
  const cs = getComputedStyle(ta);
  const mirror = document.createElement("div");
  for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "tabSize", "paddingTop", "paddingLeft", "paddingRight", "borderTopWidth", "borderLeftWidth", "boxSizing", "width"]) mirror.style[k] = cs[k];
  Object.assign(mirror.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", wordWrap: "break-word", top: "0", left: "-9999px" });
  mirror.textContent = ta.value.slice(0, ta.selectionStart);
  const mark = document.createElement("span");
  mark.textContent = "\u200b";
  mirror.append(mark);
  document.body.append(mirror);
  const r = ta.getBoundingClientRect();
  const x = r.left + mark.offsetLeft - ta.scrollLeft;
  const y = r.top + mark.offsetTop - ta.scrollTop + parseFloat(cs.lineHeight || "20");
  mirror.remove();
  return { x, y };
}

/** Pulsante «Suggerimenti» sotto il testo: apre la finestrella dove c'è il cursore, senza tasti. */
export function showSuggestionsNow() {
  const ta = document.getElementById("steps");
  ta.focus();
  showSuggestions(true);
}

function showSuggestions(force = false) {
  const ta = document.getElementById("steps");
  const row = ctx.currentRow();
  if (!row || ta.selectionStart !== ta.selectionEnd) return hideSuggestions();
  const before = ta.value.slice(lineAt(ta.value, ta.selectionStart).start, ta.selectionStart);
  let sug = suggestionsFor(before, ctx.sportOf(row), ctx.state.params);
  if (!sug && force && !before.trim()) {
    // a richiesta su una riga vuota: tutti i tipi di step
    sug = { kind: "type", token: "", items: TYPE_SUGGESTIONS.map((t) => ({ insert: t.text === "repeat" ? "repeat 4:" : `${t.text}: `, main: t.text, detail: t.label, then: t.text !== "repeat" })) };
  }
  if (!sug && force) {
    ctx.toast("Suggerimenti: metti il cursore su una riga vuota, dopo «tipo:» oppure dopo la @.");
    return hideSuggestions();
  }
  if (!sug) return hideSuggestions();
  ac.items = sug.items.slice(0, 12);
  ac.token = sug.token;
  ac.index = 0;
  ac.open = true;
  if (!ac.box) {
    ac.box = ctx.h("div", { class: "ac-box", role: "listbox", "aria-label": "Suggerimenti" });
    document.body.append(ac.box);
  }
  const title = { type: "Tipo di step", duration: "Durata", target: "Obiettivo" }[sug.kind];
  const help = isTouchOnly ? "tocca per inserire"
    : `frecce ↑ ↓ per scegliere, ${combo("enter")} o ${combo("tab")} per inserire, ${combo("esc")} per chiudere`;
  ac.box.replaceChildren(ctx.h("div", { class: "ac-title" }, title, ctx.h("span", {}, help)),
    ...ac.items.map((it, i) => ctx.h("div", {
      class: "ac-item", role: "option", "data-i": i,
      onmousedown: (e) => { e.preventDefault(); ac.index = i; acceptSuggestion(); },
      onmousemove: () => { if (ac.index !== i) { ac.index = i; paintAc(); } },
    }, ctx.h("b", {}, it.main), ctx.h("span", {}, it.detail || ""), it.more ? ctx.h("small", {}, it.more) : "")));
  const { x, y } = caretXY(ta);
  ac.box.hidden = false;
  const w = ac.box.offsetWidth;
  const hgt = ac.box.offsetHeight;
  ac.box.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
  ac.box.style.top = `${y + hgt + 6 > innerHeight ? y - hgt - 26 : y + 4}px`;
  paintAc();
}

function paintAc() {
  ac.box?.querySelectorAll(".ac-item").forEach((el, i) => {
    el.classList.toggle("active", i === ac.index);
    el.setAttribute("aria-selected", String(i === ac.index));
    if (i === ac.index) el.scrollIntoView({ block: "nearest" });
  });
}

export function hideSuggestions() {
  ac.open = false;
  if (ac.box) ac.box.hidden = true;
}

function acceptSuggestion() {
  const it = ac.items[ac.index];
  if (!it) return;
  edit((text, pos) => {
    const start = pos - ac.token.length;
    let after = text.slice(pos);
    // non raddoppiare ": " o " @ " già scritti dopo il cursore
    let ins = it.insert;
    if (/^\s*@/.test(after) && ins.endsWith(" @ ")) { ins = ins.slice(0, -3); }
    if (/^\s*:/.test(after) && ins.endsWith(": ")) { ins = ins.slice(0, -2); }
    const out = text.slice(0, start) + ins + after;
    const c = start + ins.length;
    return { text: out, start: c, end: c };
  });
  hideSuggestions();
  if (it.then) showSuggestions();
}

function acKeys(e) {
  if (isSuggestKey(e)) { e.preventDefault(); showSuggestions(true); return; }
  if (!ac.open) return;
  const n = ac.items.length;
  if (e.key === "ArrowDown") { ac.index = (ac.index + 1) % n; paintAc(); }
  else if (e.key === "ArrowUp") { ac.index = (ac.index - 1 + n) % n; paintAc(); }
  else if (e.key === "Enter" || e.key === "Tab") acceptSuggestion();
  else if (e.key === "Escape") hideSuggestions();
  else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

const keepFocus = (e) => e.preventDefault(); // il clic sul pannello non toglie il cursore dal testo

function chip(label, opts) {
  return ctx.h("button", { type: "button", class: `pal-chip ${opts.cls || ""}`, title: opts.title || "", onmousedown: keepFocus, onclick: opts.onclick }, ...[].concat(label));
}

function edit(fn) {
  const ta = document.getElementById("steps");
  const r = fn(ta.value, ta.selectionStart, ta.selectionEnd);
  if (!r) return;
  ctx.apply(r.text, r.start, r.end);
  updateCursor();
}

function onCurrentLine(change) {
  edit((text, pos) => {
    const ln = lineAt(text, pos);
    const out = change(ln.text);
    if (out === null) {
      ctx.toast("Metti il cursore su una riga di step (es. interval: 5min @ Z3), poi scegli.");
      return null;
    }
    // cursore alla fine della riga cambiata, così si possono fare più clic di fila
    return { text: text.slice(0, ln.start) + out + text.slice(ln.end), start: ln.start + out.length, end: ln.start + out.length };
  });
}

/** Ridisegna il pannello per lo sport e i parametri dell'allenamento aperto. */
export function renderPalette() {
  const box = document.getElementById("dsl-palette");
  if (!box || !ctx) return;
  const row = ctx.currentRow();
  if (!row) { box.replaceChildren(); return; }
  const { h } = ctx;
  const sport = ctx.sportOf(row);
  const tpl = templatesFor(sport, ctx.state.params);

  const steps = STEP_BUTTONS.map((b) => chip(b.label, {
    cls: `st ${b.kind}`, title: tpl[b.kind],
    onclick: () => edit((text, pos) => addLineAfter(text, pos, tpl[b.kind])),
  }));
  const repeatBtn = chip("Ripetizione", {
    cls: "st repeat", title: "Aggiunge un blocco di ripetute. Se hai selezionato delle righe, le mette in una ripetizione.",
    onclick: () => edit((text, s, e) => (s !== e ? wrapInRepeat(text, s, e, 2) : addLineAfter(text, s, tpl.repeat))),
  });
  repeatBtn.id = "pal-repeat";

  const durs = [...(DURATIONS[sport] || DURATIONS.running).map((d) => chip(d, {
    cls: "needs-step", title: `Durata ${d} nella riga del cursore`, onclick: () => onCurrentLine((l) => setDuration(l, d)),
  })), chip("Fino al LAP", {
    cls: "needs-step", title: "Lo step finisce quando premi il tasto LAP", onclick: () => onCurrentLine((l) => setDuration(l, "lap-button")),
  })];

  const all = targetsFor(sport, ctx.state.params);
  const groups = targetGroups(sport).map((g) => {
    const list = all.filter((t) => t.group === g.title);
    if (!list.length) {
      // nessuna zona di questo tipo nel piano: si possono aggiungere quelle predefinite con un clic
      return h("div", { class: "pal-group" },
        h("h4", {}, `Obiettivo: ${g.title.toLowerCase()}`),
        h("p", { class: "pal-none" }, "Nel piano non ci sono zone di questo tipo."),
        h("button", { type: "button", class: "pal-chip", onmousedown: keepFocus, onclick: () => ctx.addDefaults(g.gid) }, "Aggiungi le zone predefinite"));
    }
    return h("div", { class: "pal-group" },
      h("h4", {}, `Obiettivo: ${g.title.toLowerCase()}`),
      h("div", { class: "pal-targets" }, ...list.map((t) => h("button", {
        type: "button", class: "pal-target needs-step", title: `Usa ${t.key} nella riga del cursore`,
        onmousedown: keepFocus, onclick: () => onCurrentLine((l) => setTarget(l, t.key)),
      }, h("b", {}, t.key), h("span", { class: "pal-val" }, `${t.value}${t.value && t.unit ? ` ${t.unit}` : ""}`),
      t.meaning ? h("small", {}, t.meaning) : ""))));
  }).filter(Boolean);

  box.replaceChildren(
    h("p", { class: "pal-cursor", id: "pal-cursor" }),
    h("div", { class: "pal-group" }, h("h4", {}, "Aggiungi sotto il cursore"), h("div", { class: "pal-chips" }, ...steps, repeatBtn)),
    h("div", { class: "pal-group" }, h("h4", {}, "Durata"), h("div", { class: "pal-chips" }, ...durs)),
    ...groups,
    h("div", { class: "pal-group" }, h("h4", {}, "Senza obiettivo"), h("div", { class: "pal-chips" },
      chip("Libero", { cls: "needs-step", title: "Toglie l'obiettivo dalla riga del cursore", onclick: () => onCurrentLine((l) => setTarget(l, "")) }))),
    h("details", { class: "pal-help" },
      h("summary", {}, "Come si scrive"),
      h("p", {}, h("code", {}, "tipo: durata @ obiettivo -- nota")),
      h("p", {}, "Tipi: warmup, interval, recovery, rest, cooldown. Durate: 10min, 30sec, 1:30, 1h, 400m, 5km, lap-button."),
      h("p", {}, "Obiettivo: un tuo parametro (Z3, Power_Z4, Swim_Z2, HR_Z2) oppure un valore: 5:30, 5:20-5:40, 250W, 140-150, 85-95rpm."),
      h("p", {}, h("code", {}, "repeat 4:"), " e sotto gli step rientrati di due spazi (tasto Tab). ", h("code", {}, "repeat 4 skip-last:"), " salta l'ultimo recupero."),
      h("p", {}, "I parametri si cambiano nella scheda Parametri.")),
  );
  updateCursor();
}

/** Mostra su che riga sta il cursore e abilita durate e obiettivi solo su una riga di step. */
export function updateCursor() {
  const info = document.getElementById("pal-cursor");
  const ta = document.getElementById("steps");
  if (!info || !ta) return;
  const ln = lineAt(ta.value, ta.selectionStart);
  const p = parseLine(ln.text);
  const onStep = p.kind === "step";
  if (onStep) {
    const label = TYPE_LABEL[p.type.toLowerCase()] || p.type;
    info.replaceChildren(ctx.h("span", {}, `Riga ${ln.number}: `), ctx.h("b", {}, label),
      ` ${p.dur || "senza durata"}${p.target ? ` @ ${p.target}` : ", senza obiettivo"}`);
  } else if (p.kind === "repeat") {
    info.textContent = `Riga ${ln.number}: ripetizione ${p.count}×. Gli step aggiunti finiscono dentro.`;
  } else {
    info.textContent = "Metti il cursore su uno step per cambiarne durata e obiettivo.";
  }
  info.classList.toggle("on-step", onStep);
  document.getElementById("dsl-palette")?.classList.toggle("no-step", !onStep);
  const rep = document.getElementById("pal-repeat");
  if (rep) rep.textContent = ta.selectionStart !== ta.selectionEnd ? "Metti in ripetizione" : "Ripetizione";
}
