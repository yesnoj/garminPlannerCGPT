import {
  buildGarminWorkout, workoutProblems, workoutName, mapSportType, describeDuration, describeTarget,
  STEP_LABELS, isBlank,
} from "./dsl.js";
import { readPlan, downloadPlan, WORKOUT_COLUMNS } from "./excel.js";
import { DEFAULT_PARAMS, NEW_WORKOUT_STEPS, SPORTS, SNIPPETS } from "./defaults.js";
import { segments, drawProfile, totals, easySpeed, estimateStep, fmtDuration, fmtKm } from "./profile.js";
import { fromDsl, toDsl, moveNode, nudge, canMove, toggleSkipLast } from "./steps-tree.js";
import { initGarmin, rowGarminState, renderEditorGarmin, planChanged, garminShown } from "./garmin-panel.js";

const STORE_KEY = "garmin-planner:v1";
const $ = (id) => document.getElementById(id);

const state = {
  workouts: [],
  params: [],
  selected: -1,
  fileName: "",
  usePrefix: true,
  workbook: null, // fogli extra del file originale (Info, Esempi DSL, ...)
  workbookB64: null, // lo stesso file, per ritrovarlo dopo aver ricaricato la pagina
};

// ------------------------------------------------------------
// Salvataggio automatico nel browser
// ------------------------------------------------------------

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}

function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const data = {
      workouts: state.workouts, params: state.params, selected: state.selected,
      fileName: state.fileName, usePrefix: state.usePrefix, workbook: state.workbookB64,
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch { /* memoria del browser non disponibile o piena: si continua senza */ }
}

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (!data) return false;
    Object.assign(state, {
      workouts: data.workouts || [], params: data.params || [], selected: data.selected ?? -1,
      fileName: data.fileName || "", usePrefix: data.usePrefix ?? true,
    });
    if (data.workbook && window.XLSX) {
      state.workbookB64 = data.workbook;
      state.workbook = window.XLSX.read(data.workbook, { type: "base64" });
    }
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------
// Utilita'
// ------------------------------------------------------------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

const WEEKDAYS = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return { day: String(+m[3]), rest: `${WEEKDAYS[d.getUTCDay()]} ${MONTHS[+m[2] - 1]}` };
}

const sportLabel = (row) => SPORTS.find((s) => s.key === mapSportType(row).sportTypeKey)?.label || "Corsa";
const currentRow = () => state.workouts[state.selected];

function sortKey(w) {
  return [w.Date || "9999", Number(w.Week) || 0, Number(w.Session) || 0];
}

// ------------------------------------------------------------
// Lista allenamenti
// ------------------------------------------------------------

const GARMIN_META = { ok: ", su Garmin", changed: ", da aggiornare su Garmin", unscheduled: ", da mettere nel calendario Garmin" };

function renderList() {
  const list = $("workout-list");
  list.replaceChildren();
  const n = state.workouts.length;
  const bad = state.workouts.filter((w) => workoutProblems(w, state.params).length).length;

  const summary = $("list-summary");
  summary.replaceChildren(`${n} ${n === 1 ? "allenamento" : "allenamenti"}`);
  if (bad) summary.append(", ", h("span", { class: "bad" }, `${bad} da correggere`));

  if (!n) {
    list.append(h("p", { class: "list-empty" }, "Ancora nessun allenamento."));
    planChanged();
    return;
  }

  const order = state.workouts.map((w, i) => i);
  order.sort((a, b) => {
    const ka = sortKey(state.workouts[a]);
    const kb = sortKey(state.workouts[b]);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return a - b;
  });

  let lastWeek = null;
  for (const i of order) {
    const w = state.workouts[i];
    const week = isBlank(w.Week) ? "" : String(w.Week);
    if (week !== lastWeek) {
      list.append(h("div", { class: "week-label" }, week ? `Settimana ${week}` : "Senza settimana"));
      lastWeek = week;
    }
    const d = shortDate(w.Date);
    const problems = workoutProblems(w, state.params);
    list.append(h("button", {
      type: "button", class: "item", "aria-current": i === state.selected ? "true" : "false",
      onclick: () => select(i),
    },
    h("span", { class: "when" }, d ? [h("b", {}, d.day), d.rest] : "—"),
    h("span", { class: "text" },
      h("span", { class: "name" }, isBlank(w.Description) ? "(senza nome)" : String(w.Description)),
      h("span", { class: "meta" }, `${sportLabel(w)}${isBlank(w.Session) ? "" : `, sessione ${w.Session}`}`,
        GARMIN_META[rowGarminState(w)] || "")),
    h("span", {
      class: `status${problems.length ? " bad" : ""}`,
      title: problems.length ? problems.join("\n") : "Pronto per Garmin",
    })));
  }
  planChanged();
}

// ------------------------------------------------------------
// Editor
// ------------------------------------------------------------

function select(i) {
  state.selected = i;
  highlight = null;
  renderList();
  renderEditor();
  persist();
}

function renderEditor() {
  const row = currentRow();
  $("editor-empty").hidden = Boolean(row);
  $("editor").hidden = !row;
  if (!row) return;
  const form = $("editor");
  form.Week.value = row.Week ?? "";
  form.Session.value = row.Session ?? "";
  form.Date.value = /^\d{4}-\d{2}-\d{2}$/.test(row.Date || "") ? row.Date : "";
  form.Sport.value = mapSportType(row).sportTypeKey;
  form.Description.value = row.Description ?? "";
  form.Steps.value = row.Steps ?? "";
  $("use-prefix").checked = state.usePrefix;
  renderCheck();
}

let highlight = null; // step selezionato nella tabella, evidenziato nel grafico
let lastSegs = [];

const handle = (id) => h("span", {
  class: "handle", title: "Trascina per spostare", "aria-hidden": "true",
  onpointerdown: (e) => pressDrag(e, id, "list", true),
}, "⠿");

function stepRows(steps, sport, easy, depth = 0, path = "") {
  const rows = [];
  steps.forEach((st, i) => {
    const id = path ? `${path}.${i}` : String(i);
    if (st.type === "RepeatGroupDTO") {
      const lastChild = st.workoutSteps[st.workoutSteps.length - 1];
      const endsWithRest = lastChild && lastChild.type !== "RepeatGroupDTO"
        && ["recovery", "rest"].includes(lastChild.stepType.stepTypeKey);
      const skip = Boolean(st.skipLastRestStep);
      const row = h("tr", {
        class: "repeat", "data-id": id, tabindex: "0", onkeydown: (e) => rowKey(e, id),
        onpointerdown: (e) => rowPress(e, id),
      },
        h("td", { colspan: "4" },
          h("span", { class: "repeat-head" },
            h("span", {}, handle(id), `Ripeti ${st.numberOfIterations}×`),
            endsWithRest || skip
              ? h("label", { class: "skip-last", title: "Nell'ultima ripetizione l'orologio salta l'ultimo recupero e passa subito allo step dopo (per esempio il defaticamento)" },
                h("input", {
                  type: "checkbox", checked: skip,
                  onchange: () => applyMove((nodes) => toggleSkipLast(nodes, id)),
                }),
                "Salta l'ultimo recupero")
              : null)));
      row.style.setProperty("--depth", depth);
      rows.push(row, ...stepRows(st.workoutSteps, sport, easy, depth + 1, id));
      return;
    }
    const key = st.stepType.stepTypeKey;
    const est = estimateStep(st, easy, state.params);
    const guess = st.endCondition.conditionTypeKey === "distance" ? fmtDuration(est.seconds) : fmtKm(est.meters);
    const row = h("tr", {
      class: `st ${key}${highlight === id ? " selected" : ""}`, tabindex: "0", "data-id": id,
      onclick: () => selectStep(id),
      onpointerdown: (e) => rowPress(e, id),
      onkeydown: (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectStep(id); } else rowKey(e, id);
      },
    },
    h("td", {}, handle(id), h("span", { class: "dot" }), STEP_LABELS[key] || key,
      st.description ? h("span", { class: "note" }, st.description) : null),
    h("td", {}, describeDuration(st)),
    h("td", {}, describeTarget(st, sport)),
    h("td", { class: "guess" }, guess));
    row.style.setProperty("--depth", depth);
    rows.push(row);
  });
  return rows;
}

/** Con il mouse si trascina anche tenendo premuta la riga; col dito solo dalla maniglia (così la pagina scorre). */
function rowPress(e, id) {
  if (e.pointerType !== "mouse" || e.target.closest("input, label, .handle")) return;
  e.preventDefault(); // niente selezione del testo mentre si trascina
  pressDrag(e, id, "list");
}

// ---------- riordino degli step: trascinamento (lista e grafico) e Alt+frecce ----------
//
// Mentre si trascina, la lista e il grafico mostrano già il risultato: lo step spostato
// resta "in attesa" (sbiadito) nel posto dove finirebbe, gli altri scorrono per fargli
// posto e un'etichetta segue il puntatore. Al rilascio la modifica viene salvata;
// con Esc (o se il trascinamento viene interrotto) si torna com'era.

let drag = null;
let uidSeq = 0;
let suppressClick = false;

function tagUids(nodes) {
  for (const n of nodes) {
    n.uid = ++uidSeq;
    if (n.kind === "repeat") tagUids(n.children);
  }
  return nodes;
}

function uidMap(nodes, prefix = "", out = new Map()) {
  nodes.forEach((n, i) => {
    const p = prefix ? `${prefix}.${i}` : String(i);
    out.set(p, n.uid);
    if (n.kind === "repeat") uidMap(n.children, p, out);
  });
  return out;
}

function pathOfUid(nodes, uid) {
  for (const [p, u] of uidMap(nodes)) if (u === uid) return p;
  return null;
}

const within = (path, root) => root !== null && (path === root || path.startsWith(`${root}.`));

function applyMove(mutate) {
  const row = currentRow();
  if (!row) return;
  const hadComments = /^\s*#/m.test(row.Steps || "");
  const nodes = fromDsl(row.Steps);
  const newPath = mutate(nodes);
  if (newPath === null) return;
  row.Steps = toDsl(nodes);
  $("steps").value = row.Steps;
  highlight = newPath;
  renderCheck();
  renderList();
  persist();
  const moved = $("steps-body").querySelector(`tr[data-id="${newPath}"]`);
  if (moved) moved.focus({ preventScroll: true });
  if (hadComments) toast("Step spostato. Le righe di commento (#) sono state tolte.");
}

function rowKey(e, id) {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  applyMove((nodes) => nudge(nodes, id, e.key === "ArrowUp" ? -1 : 1));
}

/** Posizioni attuali di righe e barre, per farle scorrere dopo il ridisegno. */
function snapshot() {
  const pos = new Map();
  for (const tr of $("steps-body").querySelectorAll("tr[data-uid]")) pos.set(`r${tr.dataset.uid}`, tr.getBoundingClientRect().top);
  for (const r of $("profile-chart").querySelectorAll("rect[data-key]")) pos.set(`b${r.dataset.key}`, Number(r.getAttribute("x")));
  return pos;
}

function slideFrom(pos) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const moved = [];
  const shift = (el, key, now, axis) => {
    const before = pos.get(key);
    if (before === undefined || Math.abs(before - now) < 0.5) return;
    el.style.transition = "none";
    el.style.transform = `translate${axis}(${before - now}px)`;
    moved.push(el);
  };
  for (const tr of $("steps-body").querySelectorAll("tr[data-uid]")) shift(tr, `r${tr.dataset.uid}`, tr.getBoundingClientRect().top, "Y");
  for (const r of $("profile-chart").querySelectorAll("rect[data-key]")) shift(r, `b${r.dataset.key}`, Number(r.getAttribute("x")), "X");
  if (!moved.length) return;
  void document.body.offsetHeight; // applica la posizione di partenza prima di animare
  for (const el of moved) {
    el.style.transition = "transform 170ms cubic-bezier(.2,.7,.3,1)";
    el.style.transform = "";
  }
}

/** Etichetta che segue il puntatore: copia dello step o della ripetizione trascinata. */
function makeGhost(srcPath) {
  const tr = $("steps-body").querySelector(`tr[data-id="${srcPath}"]`);
  const ghost = h("div", { class: "drag-ghost", "aria-hidden": "true" });
  if (tr?.classList.contains("repeat")) {
    ghost.classList.add("repeat");
    ghost.append(tr.querySelector(".repeat-head > span")?.textContent.replace("⠿", "") || "Ripetizione");
  } else if (tr) {
    const key = [...tr.classList].find((c) => STEP_LABELS[c]);
    if (key) ghost.classList.add(key);
    const [label, dur, target] = [...tr.cells].map((td) => td.cloneNode(true));
    label.querySelector(".handle")?.remove();
    label.querySelector(".note")?.remove();
    ghost.append(h("span", { class: "dot" }), h("b", {}, label.textContent),
      h("span", {}, [dur.textContent, target.textContent].filter(Boolean).join(" @ ")));
  }
  document.body.append(ghost);
  return ghost;
}

function moveGhost(e) {
  if (drag?.ghost) drag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
}

/** Ridisegna lista e grafico come sarebbero lasciando lo step su `target`. */
function showPreview(target) {
  const orig = drag.nodes;
  const src = pathOfUid(orig, drag.uid);
  let nodes = orig;
  let moving = src;
  if (target) {
    const tgt = pathOfUid(orig, target.uid);
    if (!tgt || !canMove(orig, src, tgt, target.where)) return;
    nodes = structuredClone(orig);
    moving = moveNode(nodes, src, tgt, target.where);
    if (moving === null) return;
  }
  const pos = snapshot();
  if (!renderCheck({ text: toDsl(nodes), nodes, moving })) return;
  drag.target = target ? { path: pathOfUid(orig, target.uid), where: target.where, uid: target.uid } : null;
  drag.preview = { nodes, map: uidMap(nodes) };
  drag.movingPath = moving;
  slideFrom(pos);
}

/** Dove andrebbe lo step, guardando la riga sotto il puntatore. `undefined` = non cambiare. */
function listTarget(e) {
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  if (hit?.closest("#drop-end")) {
    const top = drag.nodes[drag.nodes.length - 1];
    $("drop-end").classList.add("drop-inside");
    return { uid: top.uid, where: "after" };
  }
  $("drop-end").classList.remove("drop-inside");
  const el = hit?.closest("#steps-body tr[data-uid]");
  if (!el || el.classList.contains("placeholder")) return undefined;
  const r = el.getBoundingClientRect();
  const f = (e.clientY - r.top) / r.height;
  let where = f < 0.5 ? "before" : "after";
  if (el.classList.contains("repeat")) where = f < 0.4 ? "before" : "inside";
  return { uid: Number(el.dataset.uid), where };
}

/** Lo stesso, guardando la barra del grafico sotto il puntatore. */
function chartSegAt(e) {
  const r = $("profile-chart").getBoundingClientRect();
  if (e.clientY < r.top - 60 || e.clientY > r.bottom + 60 || !lastSegs.length) return null;
  const total = lastSegs.reduce((t, s) => t + s.seconds, 0);
  const at = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 0.9999) * total;
  let t = 0;
  for (const s of lastSegs) {
    if (at < t + s.seconds) return { seg: s, frac: (at - t) / s.seconds };
    t += s.seconds;
  }
  return null;
}

/**
 * Nel grafico le ripetizioni sono "srotolate", quindi uno step si sposta tra i suoi fratelli:
 * passando sopra una ripetizione la si considera tutta intera (prima o dopo di lei),
 * senza entrarci. Per mettere uno step dentro una ripetizione si usa la lista.
 */
function chartTarget(e) {
  const hit = chartSegAt(e);
  if (!hit || hit.seg.moving) return undefined;
  const src = drag.movingPath;
  const parent = src.includes(".") ? src.slice(0, src.lastIndexOf(".")) : "";
  const parts = hit.seg.id.split(".");
  let target = parts[0];
  for (let i = 1; i <= parts.length; i++) {
    const anc = parts.slice(0, i).join(".");
    const ancParent = parts.slice(0, i - 1).join(".");
    if (ancParent === parent) { target = anc; break; }
  }
  // posizione del puntatore rispetto a tutto il blocco (step o ripetizione intera)
  const total = lastSegs.reduce((t, s) => t + s.seconds, 0);
  const r = $("profile-chart").getBoundingClientRect();
  const at = ((e.clientX - r.left) / r.width) * total;
  let t = 0;
  let from = null;
  let to = 0;
  for (const s of lastSegs) {
    if (within(s.id, target)) { if (from === null) from = t; to = t + s.seconds; }
    t += s.seconds;
  }
  const where = from !== null && at - from < (to - from) / 2 ? "before" : "after";
  const map = drag.preview ? drag.preview.map : uidMap(drag.nodes);
  const uid = map.get(target);
  return uid === undefined ? undefined : { uid, where };
}

function sameTarget(a, b) {
  return (a === null && b === null) || (a && b && a.uid === b.uid && a.where === b.where);
}

/** Pulsante premuto su una riga o su una barra: il trascinamento parte dopo qualche pixel. */
function pressDrag(e, path, source, immediate = false) {
  if (e.button !== undefined && e.button !== 0) return;
  const row = currentRow();
  if (!row || drag) return;
  if (immediate) e.preventDefault();
  e.stopPropagation();
  const nodes = tagUids(fromDsl(row.Steps));
  const uid = uidMap(nodes).get(path);
  if (uid === undefined) return;
  drag = { uid, source, nodes, x0: e.clientX, y0: e.clientY, started: false, target: null, preview: null, ghost: null };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", cancelDrag);
  window.addEventListener("keydown", dragKey);
  if (immediate) beginDrag(e);
}

function beginDrag(e) {
  drag.started = true;
  document.body.classList.add("dragging");
  drag.movingPath = pathOfUid(drag.nodes, drag.uid);
  drag.ghost = makeGhost(drag.movingPath);
  moveGhost(e);
  showPreview(null);
}

function onDragMove(e) {
  if (!drag) return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
    beginDrag(e);
  }
  e.preventDefault();
  moveGhost(e);
  autoScroll(e);
  const overChart = chartSegAt(e) && e.clientY < $("profile-chart").getBoundingClientRect().bottom + 30;
  const target = overChart ? chartTarget(e) : listTarget(e);
  if (target === undefined || sameTarget(target, drag.target)) return;
  showPreview(target);
}

/** Trascinando vicino al bordo alto o basso della tabella degli step, la tabella scorre da sola. */
let scrollTimer = null;
function autoScroll(e) {
  clearInterval(scrollTimer);
  const box = $("sub-steps");
  if (!box || box.scrollHeight <= box.clientHeight) return;
  const r = box.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right) return;
  const edge = 36;
  const dir = e.clientY < r.top + edge && e.clientY > r.top - edge ? -1 : e.clientY > r.bottom - edge && e.clientY < r.bottom + edge ? 1 : 0;
  if (!dir) return;
  const last = { clientX: e.clientX, clientY: e.clientY };
  scrollTimer = setInterval(() => {
    if (!drag?.started) { clearInterval(scrollTimer); return; }
    box.scrollTop += dir * 10;
    const target = listTarget(last);
    if (target !== undefined && !sameTarget(target, drag.target)) showPreview(target);
  }, 30);
}

function dragKey(e) {
  if (e.key === "Escape") { e.preventDefault(); cancelDrag(); }
}

function stopDrag() {
  clearInterval(scrollTimer);
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", endDrag);
  window.removeEventListener("pointercancel", cancelDrag);
  window.removeEventListener("keydown", dragKey);
  document.body.classList.remove("dragging");
  $("drop-end").classList.remove("drop-inside");
  drag?.ghost?.remove();
}

function endDrag(e) {
  const d = drag;
  stopDrag();
  drag = null;
  if (!d) return;
  if (!d.started) {
    // semplice clic su una barra del grafico: seleziona lo step
    if (d.source === "chart") selectStep(pathOfUid(d.nodes, d.uid));
    return;
  }
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (d.target) {
    const src = pathOfUid(d.nodes, d.uid);
    applyMove((nodes) => moveNode(nodes, src, d.target.path, d.target.where));
  } else {
    renderCheck();
  }
  e?.preventDefault?.();
}

function cancelDrag() {
  const d = drag;
  stopDrag();
  drag = null;
  if (!d?.started) return;
  const pos = snapshot();
  renderCheck({ text: toDsl(d.nodes), nodes: d.nodes, moving: null });
  slideFrom(pos);
}

function selectStep(id) {
  if (suppressClick || id === null) return;
  highlight = highlight === id ? null : id;
  for (const tr of $("steps-body").querySelectorAll("tr.st")) tr.classList.toggle("selected", tr.dataset.id === highlight);
  drawProfile($("profile-chart"), $("profile-ticks"), lastSegs, highlight);
}

function setStats(time, dist, steps) {
  $("stat-time").textContent = time;
  $("stat-dist").textContent = dist;
  $("stat-steps").textContent = steps;
}

/**
 * Controlla l'allenamento e ridisegna statistiche, grafico e tabella degli step.
 * Con `preview` ({ text, nodes, moving }) disegna invece l'anteprima di uno spostamento:
 * righe e barre ricevono un identificativo stabile (per farle scorrere) e lo step spostato
 * è segnato come "in attesa". Ritorna false se l'anteprima non è un allenamento valido.
 */
function renderCheck(preview = null) {
  const row = currentRow();
  if (!row) return false;
  const shown = preview ? { ...row, Steps: preview.text } : row;
  const check = $("check");
  const problems = workoutProblems(shown, state.params);
  $("garmin-name").textContent = `Su Garmin: «${workoutName(row, state.usePrefix)}»`;

  if (problems.length) {
    if (preview) return false;
    check.className = "check bad";
    check.replaceChildren(h("ul", {}, problems.map((p) => h("li", {}, p))));
    $("steps-body").replaceChildren();
    lastSegs = [];
    drawProfile($("profile-chart"), $("profile-ticks"), [], null);
    setStats("–", "–", "–");
    $("btn-json").disabled = true;
    renderEditorGarmin(row);
    return true;
  }
  const w = buildGarminWorkout(shown, state.params, state.usePrefix);
  const sport = w.sportType.sportTypeKey;
  const steps = w.workoutSegments[0].workoutSteps;
  check.className = "check ok";
  check.textContent = "Allenamento valido, pronto per Garmin.";

  lastSegs = segments(w, state.params);
  if (!preview && highlight !== null && !lastSegs.some((x) => x.id === highlight)) highlight = null;
  const map = preview ? uidMap(preview.nodes) : null;
  if (preview) for (const sg of lastSegs) sg.moving = within(sg.id, preview.moving);
  $("steps-body").replaceChildren(...stepRows(steps, sport, easySpeed(sport, state.params)));
  drawProfile($("profile-chart"), $("profile-ticks"), lastSegs, preview ? null : highlight);
  if (preview) {
    for (const tr of $("steps-body").querySelectorAll("tr[data-id]")) {
      tr.dataset.uid = map.get(tr.dataset.id);
      tr.classList.toggle("placeholder", within(tr.dataset.id, preview.moving));
      tr.classList.remove("selected");
    }
    const seen = new Map();
    for (const r of $("profile-chart").querySelectorAll("rect[data-i]")) {
      const sg = lastSegs[Number(r.dataset.i)];
      const u = map.get(sg.id);
      const n = (seen.get(u) || 0) + 1;
      seen.set(u, n);
      r.dataset.key = `${u}#${n}`;
      r.classList.toggle("placeholder", sg.moving);
    }
  }
  const t = totals(lastSegs);
  setStats(`${t.estimated ? "~" : ""}${fmtDuration(t.seconds)}`, `~${fmtKm(t.meters)}`, String(lastSegs.length));
  $("btn-json").disabled = false;
  if (!preview) renderEditorGarmin(row);
  return true;
}

function showSub(name) {
  for (const t of document.querySelectorAll(".subtab")) t.setAttribute("aria-selected", String(t.dataset.sub === name));
  $("sub-steps").hidden = name !== "steps";
  $("sub-text").hidden = name !== "text";
}

function onFieldInput(e) {
  const row = currentRow();
  if (!row || !e.target.name) return;
  row[e.target.name] = e.target.value;
  renderCheck();
  renderList();
  persist();
}

function insertSnippet(text) {
  const ta = $("steps");
  const row = currentRow();
  if (!row) return;
  const before = ta.value.slice(0, ta.selectionStart);
  const after = ta.value.slice(ta.selectionEnd);
  const needsNl = before && !before.endsWith("\n");
  const insert = `${needsNl ? "\n" : ""}${text}${after && !after.startsWith("\n") ? "\n" : ""}`;
  ta.value = before + insert + after;
  const pos = (before + insert).length;
  ta.focus();
  ta.setSelectionRange(pos, pos);
  row.Steps = ta.value;
  renderCheck();
  renderList();
  persist();
}

// Tab nella textarea = due spazi (per i repeat)
function onStepsKey(e) {
  if (e.key !== "Tab") return;
  e.preventDefault();
  const ta = e.target;
  const s = ta.selectionStart;
  ta.setRangeText("  ", s, ta.selectionEnd, "end");
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

// ------------------------------------------------------------
// Azioni sugli allenamenti
// ------------------------------------------------------------

function newRow(base = {}) {
  const row = {};
  for (const c of WORKOUT_COLUMNS) row[c] = "";
  return Object.assign(row, base);
}

function addWorkout() {
  const last = state.workouts[state.selected] || state.workouts[state.workouts.length - 1];
  const row = newRow({
    Week: last?.Week || "1",
    Session: last ? String((Number(last.Session) || 0) + 1) : "1",
    Sport: "running",
    Description: "Nuovo allenamento",
    Steps: NEW_WORKOUT_STEPS,
  });
  state.workouts.push(row);
  select(state.workouts.length - 1);
  $("editor").Description.select();
}

function duplicateWorkout() {
  const row = currentRow();
  if (!row) return toast("Seleziona prima un allenamento.");
  // la copia non e' ancora su Garmin: niente ID
  const copy = { ...row, WorkoutId: "", WorkoutScheduleId: "", ScheduledDate: "", Description: `${row.Description} (copia)` };
  state.workouts.splice(state.selected + 1, 0, copy);
  select(state.selected + 1);
}

function deleteWorkout() {
  const row = currentRow();
  if (!row) return toast("Seleziona prima un allenamento.");
  const name = isBlank(row.Description) ? "questo allenamento" : `«${row.Description}»`;
  const garminNote = isBlank(row.WorkoutId) ? "" : "\nSu Garmin Connect resta: va tolto da lì.";
  if (!window.confirm(`Eliminare ${name} dal piano?${garminNote}`)) return;
  state.workouts.splice(state.selected, 1);
  select(Math.min(state.selected, state.workouts.length - 1));
}

async function copyJson() {
  const row = currentRow();
  if (!row) return;
  try {
    const json = JSON.stringify(buildGarminWorkout(row, state.params, state.usePrefix), null, 2);
    await navigator.clipboard.writeText(json);
    toast("JSON Garmin copiato negli appunti.");
  } catch (e) {
    toast(`Impossibile copiare: ${e.message}`);
  }
}

// ------------------------------------------------------------
// File
// ------------------------------------------------------------

function setFileName(name) {
  state.fileName = name;
  $("file-name").textContent = name || "Piano senza nome (salvato nel browser)";
}

function newPlan() {
  if (state.workouts.length && !window.confirm("Iniziare un piano nuovo? Il piano attuale resta solo se l'hai salvato in Excel.")) return;
  state.workouts = [];
  state.params = DEFAULT_PARAMS.map((p) => ({ ...p }));
  state.workbook = null;
  state.workbookB64 = null;
  setFileName("");
  addWorkout();
  renderParams();
}

async function openFile(file) {
  if (!file) return;
  try {
    const plan = await readPlan(file);
    state.workouts = plan.workouts;
    state.params = plan.params;
    state.workbook = plan.workbook;
    try {
      state.workbookB64 = window.XLSX.write(plan.workbook, { type: "base64", bookType: "xlsx" });
    } catch {
      state.workbookB64 = null;
    }
    setFileName(file.name);
    state.selected = -1;
    renderParams();
    select(plan.workouts.length ? 0 : -1);
    const bad = plan.workouts.filter((w) => workoutProblems(w, state.params).length).length;
    toast(`Aperto: ${plan.workouts.length} allenamenti${bad ? `, ${bad} da correggere` : ""}.`);
  } catch (e) {
    toast(`Non riesco ad aprire il file: ${e.message}`);
  }
}

function saveFile() {
  if (!state.workouts.length) return toast("Il piano è vuoto.");
  const name = state.fileName || `piano_${new Date().toISOString().slice(0, 10)}.xlsx`;
  try {
    downloadPlan(name, state.workouts, state.params, state.workbook);
    setFileName(name.endsWith(".xlsx") ? name : `${name}.xlsx`);
    flush();
    toast("Excel salvato nella cartella Download.");
  } catch (e) {
    toast(`Errore nel salvataggio: ${e.message}`);
  }
}

// ------------------------------------------------------------
// Parametri
// ------------------------------------------------------------

function renderParams() {
  const body = $("params-body");
  body.replaceChildren();
  state.params.forEach((p, i) => {
    const cell = (col, placeholder) => h("td", {},
      h("input", {
        type: "text", value: p[col] ?? "", placeholder, "aria-label": col,
        oninput: (e) => { p[col] = e.target.value; paramsChanged(); },
      }));
    body.append(h("tr", {},
      cell("Key", "es. Z2"),
      cell("Metric", "pace"),
      cell("Expression", "es. 6:00-6:20"),
      cell("Notes", ""),
      h("td", {}, h("button", {
        type: "button", class: "icon-btn", title: "Elimina parametro", "aria-label": "Elimina parametro",
        onclick: () => { state.params.splice(i, 1); renderParams(); paramsChanged(); },
      }, "×"))));
  });
}

function paramsChanged() {
  renderList();
  renderCheck();
  persist();
}

// ------------------------------------------------------------
// Avvio
// ------------------------------------------------------------

function showTab(name) {
  if (name === "garmin") name = "calendario"; // vecchio nome della scheda (link dell'estensione)
  if (!document.getElementById(`tab-${name}`)) name = "workouts";
  history.replaceState(null, "", name === "workouts" ? window.location.pathname : `#${name}`);
  for (const t of document.querySelectorAll(".tab")) t.setAttribute("aria-selected", String(t.dataset.tab === name));
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== `tab-${name}`;
  // Allenamenti e Calendario: tutto dentro lo schermo, scorrono solo le liste
  document.body.classList.toggle("fit", name === "workouts" || name === "calendario");
  if (name === "calendario") garminShown();
}

function init() {
  const form = $("editor");
  for (const s of SPORTS) form.Sport.append(h("option", { value: s.key }, s.label));
  for (const s of SNIPPETS) {
    $("snippets").append(h("button", { type: "button", class: "chip", onclick: () => insertSnippet(s.text) }, s.label));
  }

  form.addEventListener("input", onFieldInput);
  form.addEventListener("change", onFieldInput);
  form.addEventListener("submit", (e) => e.preventDefault());
  $("steps").addEventListener("keydown", onStepsKey);
  $("use-prefix").addEventListener("change", (e) => { state.usePrefix = e.target.checked; renderCheck(); persist(); });

  // Indirizzi come chrome://extensions: un sito non può aprirli, quindi un clic li copia
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
      toast(`Copiato ${b.dataset.copy}: incollalo nella barra degli indirizzi e premi Invio.`);
    } catch {
      toast(`Scrivi ${b.dataset.copy} nella barra degli indirizzi e premi Invio.`);
    }
  });

  // Le barre del grafico si trascinano come le righe; un clic seleziona lo step
  $("profile-chart").addEventListener("pointerdown", (e) => {
    const hit = chartSegAt(e);
    if (hit) { if (e.pointerType === "mouse") e.preventDefault(); pressDrag(e, hit.seg.id, "chart"); }
  });

  $("btn-add").addEventListener("click", addWorkout);
  $("btn-dup").addEventListener("click", duplicateWorkout);
  $("btn-del").addEventListener("click", deleteWorkout);
  $("btn-json").addEventListener("click", copyJson);
  $("btn-new").addEventListener("click", newPlan);
  $("btn-save").addEventListener("click", saveFile);
  $("file-input").addEventListener("change", (e) => { openFile(e.target.files[0]); e.target.value = ""; });
  $("btn-param-add").addEventListener("click", () => {
    state.params.push({ Key: "", Metric: "pace", Expression: "", Notes: "" });
    renderParams();
    const inputs = $("params-body").querySelectorAll("tr:last-child input");
    inputs[0]?.focus();
  });
  for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => showTab(t.dataset.tab));
  for (const t of document.querySelectorAll(".subtab")) t.addEventListener("click", () => showSub(t.dataset.sub));

  // Trascina un Excel sulla pagina per aprirlo
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) openFile(f);
  });

  window.addEventListener("pagehide", () => { if (saveTimer) flush(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && saveTimer) flush(); });

  if (!restore()) state.params = DEFAULT_PARAMS.map((p) => ({ ...p }));
  if (state.selected >= state.workouts.length) state.selected = state.workouts.length - 1;
  setFileName(state.fileName);
  renderParams();
  initGarmin({ state, h, toast, persist, select, showTab, renderList, renderEditor });
  renderList();
  renderEditor();
  document.body.classList.add("fit");
  if (window.location.hash) showTab(window.location.hash.slice(1));
  window.addEventListener("hashchange", () => showTab(window.location.hash.slice(1) || "workouts"));
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
