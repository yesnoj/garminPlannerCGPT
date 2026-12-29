import {
  buildGarminWorkout, workoutProblems, workoutName, mapSportType, describeDuration, describeTarget,
  STEP_LABELS, isBlank, isValidDate,
} from "./dsl.js";
import { readPlan, downloadPlan, WORKOUT_COLUMNS } from "./excel.js";
import { DEFAULT_PARAMS, NEW_WORKOUT_STEPS, SPORTS } from "./defaults.js";
import { segments, drawProfile, totals, easySpeed, estimateStep, fmtDuration, fmtKm } from "./profile.js";
import {
  fromDsl, toDsl, nudge, toggleSkipLast, moveNodes, canMoveMany, normalizeSelection, parentOf,
  removeNodes, duplicateNodes, insertNodes, cloneNodes, wrapInRepeat, unwrapRepeat,
} from "./steps-tree.js";
import { openMenu } from "./menu.js";
import { VERSION, CHANGES } from "./version.js";
import { combo, keyName, isTouchOnly, isMac, SUGGEST_KEYS } from "./keys.js";
import { confirmDialog, formDialog } from "./dialog.js";
import {
  athleteName, cleanAthlete, validateAthlete, applyAthleteToParams, athleteFormFields, athleteFileName, exportFileName, garminNameFor,
} from "./athlete.js";
import { checkPlan, summary as checkSummary, lineOf, showDate } from "./plan-check.js";
import { initAccount, planChanged as cloudChanged, planReplaced, saveOnline, openPlans, saveCloudNow, shareActivity, sendToAthlete } from "./account.js";
import { initPalette, renderPalette, templatesFor, showSuggestionsNow } from "./dsl-palette.js";
import { initParams, renderParams, fillEmptyGroups, addDefaults } from "./params-ui.js";
import { initCoach, coachShown, coachHidden } from "./coach.js";
import { initGarmin, rowGarminState, renderEditorGarmin, planChanged, garminShown, garminStatus, listConnections, planTodo, syncPlan } from "./garmin-panel.js";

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
  cloud: null, // { id, name } se il piano aperto è collegato a un piano online (I miei piani)
  report: null, // com'era fatto l'Excel aperto (colonne, fogli), per il controllo del piano
  athlete: null, // dati dell'atleta (piani preparati da un allenatore), vedi athlete.js
  fromCoach: null, // { id, coach, removed } se il piano l'ha mandato un allenatore (vedi coach-plan.js)
  forOther: false, // piano preparato per un altro atleta: si crea e si esporta, ma non va sul proprio Garmin
};

// ------------------------------------------------------------
// Salvataggio automatico nel browser
// ------------------------------------------------------------

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
  cloudChanged();
}

function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const data = {
      workouts: state.workouts, params: state.params, selected: state.selected,
      fileName: state.fileName, usePrefix: state.usePrefix, workbook: state.workbookB64, cloud: state.cloud,
      athlete: state.athlete, forOther: state.forOther, fromCoach: state.fromCoach,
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
      fileName: data.fileName || "", usePrefix: data.usePrefix ?? true, cloud: data.cloud || null,
      athlete: cleanAthlete(data.athlete), forOther: Boolean(data.forOther), fromCoach: data.fromCoach || null,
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

const GARMIN_META = { ok: ", su Garmin", unknown: ", su Garmin", changed: ", da aggiornare su Garmin", unscheduled: ", da mettere nel calendario Garmin" };

/** Problemi di un allenamento: quelli degli step più una data scritta male. */
function rowProblems(w) {
  const out = workoutProblems(w, state.params);
  if (!isBlank(w.Date) && !isValidDate(w.Date)) out.push(`data non valida «${showDate(w.Date)}»`);
  return out;
}

function renderList() {
  const list = $("workout-list");
  list.replaceChildren();
  const n = state.workouts.length;
  const bad = state.workouts.filter((w) => rowProblems(w).length).length;

  const summary = $("list-summary");
  summary.replaceChildren(`${n} ${n === 1 ? "allenamento" : "allenamenti"}`);
  if (bad) summary.append(", ", h("span", { class: "bad" }, `${bad} da correggere`));
  if (n) summary.append(h("button", { type: "button", class: "link-btn", onclick: () => showPlanCheck(), title: "Controlla tutto il piano: step, date, sport, colonne e parametri" }, "Controlla il piano"));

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
    const problems = rowProblems(w);
    const d = isBlank(w.Date) || isValidDate(w.Date) ? shortDate(w.Date) : null;
    list.append(h("button", {
      type: "button", class: "item", "aria-current": i === state.selected ? "true" : "false",
      onclick: () => select(i),
    },
    h("span", { class: `when${!d && !isBlank(w.Date) ? " bad" : ""}` }, d ? [h("b", {}, d.day), d.rest] : isBlank(w.Date) ? "—" : "data?"),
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
  selection = [];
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
  updateUndoButtons();
  renderPalette();
}

// Step selezionati (fratelli: stesso livello). Uno step dentro una ripetizione selezionata conta come selezionato.
let selection = [];
let anchor = null; // per Shift+clic
const isSel = (id) => selection.some((p) => id === p || id.startsWith(`${p}.`));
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
        class: `repeat${isSel(id) ? " selected" : ""}`, "data-id": id, tabindex: "0", onkeydown: (e) => rowKey(e, id),
        onpointerdown: (e) => rowPress(e, id),
        onclick: (e) => { if (!e.target.closest("input, label")) selectStep(id, e); },
        oncontextmenu: (e) => stepMenu(e, id),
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
      class: `st ${key}${isSel(id) ? " selected" : ""}`, tabindex: "0", "data-id": id,
      onclick: (e) => selectStep(id, e),
      onpointerdown: (e) => rowPress(e, id),
      oncontextmenu: (e) => stepMenu(e, id),
      onkeydown: (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectStep(id, e); } else rowKey(e, id);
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

/**
 * Applica una modifica all'albero degli step dell'allenamento aperto.
 * `mutate(nodes)` ritorna il percorso (o i percorsi) da selezionare dopo, oppure null se non cambia niente.
 */
function applyMove(mutate) {
  const row = currentRow();
  if (!row) return;
  const hadComments = /^\s*#/m.test(row.Steps || "");
  let nodes;
  try { nodes = fromDsl(row.Steps); } catch { toast("Prima correggi gli errori nel testo degli step."); return; }
  const before = snapshotRow(row);
  const res = mutate(nodes);
  if (res === null || res === undefined) return;
  pushUndo(row, before);
  row.Steps = toDsl(nodes);
  $("steps").value = row.Steps;
  selection = (Array.isArray(res) ? res : [res]).filter(Boolean);
  anchor = selection[0] ?? null;
  renderCheck();
  renderList();
  persist();
  const moved = selection.length && $("steps-body").querySelector(`tr[data-id="${selection[0]}"]`);
  if (moved) moved.focus({ preventScroll: true });
  if (hadComments) toast("Fatto. Le righe di commento (#) sono state tolte.");
  updateUndoButtons();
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
function makeGhost(srcPath, count = 1) {
  const tr = $("steps-body").querySelector(`tr[data-id="${srcPath}"]`);
  const ghost = h("div", { class: "drag-ghost", "aria-hidden": "true" });
  if (count > 1) {
    ghost.classList.add("repeat");
    ghost.append(`${count} step selezionati`);
  } else if (tr?.classList.contains("repeat")) {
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
  const srcs = drag.uids.map((u) => pathOfUid(orig, u));
  let nodes = orig;
  let moving = srcs;
  if (target) {
    const tgt = pathOfUid(orig, target.uid);
    if (!tgt || !canMoveMany(orig, srcs, tgt, target.where)) return;
    nodes = structuredClone(orig);
    moving = moveNodes(nodes, srcs, tgt, target.where);
    if (moving === null) return;
  }
  const pos = snapshot();
  if (!renderCheck({ text: toDsl(nodes), nodes, moving })) return;
  drag.target = target ? { path: pathOfUid(orig, target.uid), where: target.where, uid: target.uid } : null;
  drag.preview = { nodes, map: uidMap(nodes) };
  drag.movingPath = moving[0];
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
  let nodes;
  try { nodes = tagUids(fromDsl(row.Steps)); } catch { return; }
  const map = uidMap(nodes);
  const uid = map.get(path);
  if (uid === undefined) return;
  // se si prende uno step già selezionato insieme ad altri, si trascina tutto il gruppo
  const group = selection.length > 1 && selection.includes(path) ? normalizeSelection(nodes, selection) : [path];
  const uids = group.map((p) => map.get(p)).filter((u) => u !== undefined);
  drag = {
    uid, uids, source, nodes, x0: e.clientX, y0: e.clientY, started: false, target: null, preview: null, ghost: null,
    mods: { shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey },
  };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", cancelDrag);
  window.addEventListener("keydown", dragKey);
  if (immediate) beginDrag(e);
}

function beginDrag(e) {
  drag.started = true;
  document.body.classList.add("dragging");
  drag.movingPath = pathOfUid(drag.nodes, drag.uids[0]);
  drag.ghost = makeGhost(drag.movingPath, drag.uids.length);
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
    // semplice clic su una barra o su un blocco del grafico: seleziona lo step (o la ripetizione)
    if (d.source === "chart") selectStep(pathOfUid(d.nodes, d.uid), d.mods);
    return;
  }
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (d.target) {
    const srcs = d.uids.map((u) => pathOfUid(d.nodes, u));
    applyMove((nodes) => moveNodes(nodes, srcs, d.target.path, d.target.where));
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

/**
 * Clic su uno step (lista, barra del grafico o blocco di ripetizione).
 * Shift+clic: tutti gli step tra il primo selezionato e questo (allo stesso livello).
 * Cmd/Ctrl+clic: aggiunge o toglie questo step. Clic semplice: solo questo (di nuovo: deseleziona).
 */
function selectStep(id, e = {}) {
  if (suppressClick || id === null || id === undefined) return;
  const same = (a, b) => parentOf(a) === parentOf(b);
  if (e.shiftKey && anchor !== null && same(anchor, id)) {
    const base = parentOf(id);
    const a = Number(anchor.split(".").pop());
    const b = Number(id.split(".").pop());
    selection = [];
    for (let k = Math.min(a, b); k <= Math.max(a, b); k++) selection.push(base ? `${base}.${k}` : String(k));
  } else if ((e.metaKey || e.ctrlKey) && selection.length && same(selection[0], id)) {
    selection = selection.includes(id) ? selection.filter((p) => p !== id) : [...selection, id];
    anchor = id;
  } else {
    selection = selection.length === 1 && selection[0] === id ? [] : [id];
    anchor = selection.length ? id : null;
  }
  paintSelection();
}

function paintSelection() {
  for (const tr of $("steps-body").querySelectorAll("tr[data-id]")) tr.classList.toggle("selected", isSel(tr.dataset.id));
  drawProfile($("profile-chart"), $("profile-ticks"), lastSegs, selection);
  for (const b of document.querySelectorAll("#rep-brackets .rep-bracket")) b.classList.toggle("selected", isSel(b.dataset.id));
  updateUndoButtons();
}

// ---------- blocchi delle ripetizioni sopra il grafico ----------

function safeNodes(text) {
  try { return fromDsl(text || ""); } catch { return []; }
}

/** Una fascetta "4×" sopra il grafico per ogni ripetizione: si clicca, si trascina e ha il menu come gli step. */
function drawBrackets(nodes, preview) {
  const box = $("rep-brackets");
  box.replaceChildren();
  const total = lastSegs.reduce((t, x) => t + x.seconds, 0);
  if (!total) { box.style.height = "0px"; return; }
  let maxDepth = -1;
  const walk = (list, prefix, depth) => list.forEach((n, i) => {
    if (n.kind !== "repeat") return;
    const id = prefix ? `${prefix}.${i}` : String(i);
    let t = 0;
    let from = null;
    let to = 0;
    for (const sg of lastSegs) {
      if (within(sg.id, id)) { if (from === null) from = t; to = t + sg.seconds; }
      t += sg.seconds;
    }
    if (from !== null) {
      maxDepth = Math.max(maxDepth, depth);
      const b = h("div", {
        class: `rep-bracket${!preview && isSel(id) ? " selected" : ""}${preview && sgMoving(id) ? " placeholder" : ""}`,
        "data-id": id, title: `Ripetizione ${n.count}× — clic per selezionarla, trascina per spostarla, tasto destro per il menu`,
        onpointerdown: preview ? null : (e) => { if (e.pointerType === "mouse") e.preventDefault(); pressDrag(e, id, "chart"); },
        oncontextmenu: preview ? null : (e) => stepMenu(e, id),
      }, `${n.count}×${n.skipLast ? " ⤼" : ""}`);
      b.style.left = `${(from / total) * 100}%`;
      b.style.width = `${((to - from) / total) * 100}%`;
      b.style.top = `${depth * 15}px`;
      box.append(b);
    }
    walk(n.children, id, depth + 1);
  });
  const sgMoving = (id) => lastSegs.some((x) => within(x.id, id) && x.moving);
  walk(nodes, "", 0);
  box.style.height = `${(maxDepth + 1) * 15}px`;
}

// ---------- Annulla / Ripeti (per allenamento) ----------

const undoHistory = new WeakMap(); // riga del piano -> { undo: [], redo: [], last: { field, time } }
const UNDO_FIELDS = ["Steps", "Description", "Date", "Sport", "Week", "Session"];

function snapshotRow(row) {
  const o = {};
  for (const f of UNDO_FIELDS) o[f] = row[f] ?? "";
  return o;
}

function histOf(row) {
  if (!undoHistory.has(row)) undoHistory.set(row, { undo: [], redo: [], last: null });
  return undoHistory.get(row);
}

/** Salva lo stato prima di una modifica. Con `field`, più modifiche di fila allo stesso campo contano una volta. */
function pushUndo(row, before, field = null) {
  const hs = histOf(row);
  const now = Date.now();
  if (field && hs.last && hs.last.field === field && now - hs.last.time < 1200) { hs.last.time = now; return; }
  hs.undo.push(before);
  if (hs.undo.length > 200) hs.undo.shift();
  hs.redo = [];
  hs.last = field ? { field, time: now } : null;
  updateUndoButtons();
}

function restoreRow(row, snap) {
  Object.assign(row, snap);
  renderEditor();
  renderList();
  persist();
}

function undo() {
  const row = currentRow();
  if (!row) return;
  const hs = histOf(row);
  const snap = hs.undo.pop();
  if (!snap) { toast("Niente da annullare."); return; }
  hs.redo.push(snapshotRow(row));
  hs.last = null;
  restoreRow(row, snap);
  toast("Annullato.");
}

function redo() {
  const row = currentRow();
  if (!row) return;
  const hs = histOf(row);
  const snap = hs.redo.pop();
  if (!snap) { toast("Niente da ripetere."); return; }
  hs.undo.push(snapshotRow(row));
  hs.last = null;
  restoreRow(row, snap);
  toast("Ripetuto.");
}

function updateUndoButtons() {
  const row = currentRow();
  const hs = row ? histOf(row) : null;
  $("btn-undo").disabled = !hs?.undo.length;
  $("btn-redo").disabled = !hs?.redo.length;
}

// ---------- appunti, menu del tasto destro, scorciatoie ----------

let clip = []; // step copiati (struttura), per incollarli anche in un altro allenamento


function copySel(cut = false) {
  const row = currentRow();
  if (!row || !selection.length) return;
  const nodes = safeNodes(row.Steps);
  clip = cloneNodes(nodes, selection);
  navigator.clipboard?.writeText(toDsl(clip)).catch(() => {}); // anche come testo, per incollarlo altrove
  if (cut) applyMove((n) => removeNodes(n, selection));
  toast(clip.length === 1 ? `${cut ? "Tagliato" : "Copiato"} 1 step.` : `${cut ? "Tagliati" : "Copiati"} ${clip.length} step.`);
}

async function pasteSel() {
  let items = clip;
  if (!items.length) {
    // niente copiato qui: prova con il testo negli appunti (es. righe DSL copiate da un altro allenamento)
    try { items = fromDsl(await navigator.clipboard.readText()); } catch { items = []; }
  }
  if (!items.length) { toast("Niente da incollare: copia prima uno o più step."); return; }
  const after = selection.length ? normalizeSelection(safeNodes(currentRow()?.Steps), selection).pop() : null;
  applyMove((n) => insertNodes(n, after, items));
}

function addStepAfter(kind) {
  const row = currentRow();
  if (!row) return;
  const sport = mapSportType(row).sportTypeKey;
  const text = templatesFor(sport, state.params)[kind];
  const after = selection.length ? normalizeSelection(safeNodes(row.Steps), selection).pop() : null;
  applyMove((n) => insertNodes(n, after, fromDsl(text)));
}

/** Apre «Scrivi l'allenamento» con il cursore sulla riga dello step. */
function editInText(id) {
  const row = currentRow();
  if (!row) return;
  let line = 0;
  let found = -1;
  const walk = (list, prefix) => list.forEach((n, i) => {
    const p = prefix ? `${prefix}.${i}` : String(i);
    if (p === id) found = line;
    line++;
    if (n.kind === "repeat") walk(n.children, p);
  });
  walk(safeNodes(row.Steps), "");
  showSub("text");
  const ta = $("steps");
  const lines = ta.value.split("\n");
  // la riga nel testo salvato (senza commenti) corrisponde a quella dell'albero
  const start = lines.slice(0, Math.max(found, 0)).reduce((t, l) => t + l.length + 1, 0);
  ta.focus();
  ta.setSelectionRange(start, start + (lines[found]?.length || 0));
}

function stepMenu(e, id) {
  e.preventDefault();
  // tasto destro fuori dalla selezione: si seleziona quello che si è cliccato
  if (!selection.includes(id)) { selection = [id]; anchor = id; paintSelection(); }
  const row = currentRow();
  const nodes = safeNodes(row?.Steps);
  const sel = normalizeSelection(nodes, selection);
  const one = sel.length === 1 ? sel[0] : null;
  const isRepeat = one !== null && (() => { let l = nodes; let n = null; for (const k of one.split(".").map(Number)) { n = l[k]; l = n?.children || []; } return n?.kind === "repeat"; })();
  const hs = row ? histOf(row) : null;
  const k = (x) => (isTouchOnly ? "" : combo("mod", x));
  const kk = (...p) => (isTouchOnly ? "" : combo(...p));
  openMenu(e, [
    { label: sel.length > 1 ? `Duplica ${sel.length} step` : "Duplica", hint: k("D"), action: () => applyMove((n) => duplicateNodes(n, sel)) },
    { label: "Taglia", hint: k("X"), action: () => copySel(true) },
    { label: "Copia", hint: k("C"), action: () => copySel(false) },
    { label: "Incolla dopo", hint: k("V"), action: pasteSel },
    { label: sel.length > 1 ? `Elimina ${sel.length} step` : "Elimina", hint: kk("del"), danger: true, action: () => applyMove((n) => removeNodes(n, sel)) },
    "-",
    { label: "Sposta su", hint: kk("alt", "↑"), disabled: !one, action: () => applyMove((n) => nudge(n, one, -1)) },
    { label: "Sposta giù", hint: kk("alt", "↓"), disabled: !one, action: () => applyMove((n) => nudge(n, one, 1)) },
    { label: sel.length > 1 ? "Metti in una ripetizione" : "Metti in una ripetizione (2×)", disabled: new Set(sel.map(parentOf)).size > 1, action: () => applyMove((n) => wrapInRepeat(n, sel, 2)) },
    isRepeat ? { label: "Togli la ripetizione (lascia gli step)", action: () => applyMove((n) => unwrapRepeat(n, one)) } : null,
    one && !isRepeat ? { label: "Modifica nel testo", action: () => editInText(one) } : null,
    "-",
    { title: "Aggiungi dopo:", row: [
      { label: "Riscaldamento", cls: "warmup", action: () => addStepAfter("warmup") },
      { label: "Lavoro", cls: "interval", action: () => addStepAfter("interval") },
      { label: "Recupero", cls: "recovery", action: () => addStepAfter("recovery") },
      { label: "Riposo", cls: "rest", action: () => addStepAfter("rest") },
      { label: "Defaticamento", cls: "cooldown", action: () => addStepAfter("cooldown") },
    ] },
    "-",
    { label: "Annulla", hint: k("Z"), disabled: !hs?.undo.length, action: undo },
    { label: "Ripeti", hint: kk("shift", "mod", "Z"), disabled: !hs?.redo.length, action: redo },
  ].filter(Boolean));
}

// ---------- versione del sito ----------

let deployedAt = null; // data e ora della pubblicazione su Cloudflare (dal Worker)

const fmtStamp = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

async function initVersion() {
  const chip = $("version-chip");
  chip.textContent = `v${VERSION}`;
  chip.addEventListener("click", showVersion);
  try {
    const r = await (await fetch("/api/version", { cache: "no-store" })).json();
    if (r.timestamp) {
      deployedAt = r.timestamp;
      chip.title = `Versione ${VERSION}, pubblicata il ${fmtStamp(r.timestamp)}: clic per le novità`;
    }
  } catch { /* sito senza Worker (prove in locale): solo il numero */ }
}

function showVersion() {
  let d = $("version-dialog");
  if (!d) {
    d = h("dialog", { class: "plans-dialog version-dialog", id: "version-dialog", "aria-labelledby": "version-title" });
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  const ext = document.documentElement.dataset.gpExtension;
  d.replaceChildren(
    h("header", { class: "plans-head" },
      h("div", {}, h("h2", { id: "version-title" }, `Versione ${VERSION}`),
        h("p", { class: "muted" }, deployedAt ? `Pubblicata il ${fmtStamp(deployedAt)}.` : "", ext ? ` Estensione per Garmin: ${ext}.` : "")),
      h("button", { type: "button", class: "btn ghost small", onclick: () => d.close() }, "Chiudi")),
    h("div", { class: "plans-body" }, ...CHANGES.map((c) => h("section", { class: "version-entry" },
      h("h3", {}, `${c.version}`, h("span", { class: "muted" }, ` ${new Date(c.date).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" })}`)),
      h("ul", {}, ...c.notes.map((n) => h("li", {}, n)))))));
  if (!d.open) d.showModal();
}

/** Testi di aiuto con i tasti giusti per Mac, Windows o telefono. */
function keyHints() {
  $("btn-undo").title = isTouchOnly ? "Annulla l'ultima modifica" : `Annulla l'ultima modifica (${combo("mod", "Z")})`;
  $("btn-redo").title = isTouchOnly ? "Ripeti" : `Ripeti (${combo("shift", "mod", "Z")})`;
  const sh = $("steps-help");
  sh.textContent = isTouchOnly
    ? "Trascina uno step per spostarlo; tieni premuto su uno step per duplicarlo, eliminarlo o metterlo in una ripetizione. Durata e obiettivo si cambiano in «Scrivi l'allenamento»."
    : `Trascina uno step (dalla lista o dalle barre del grafico) per spostarlo. Per prenderne più di uno: clic sul primo, poi ${keyName("shift")}+clic sull'ultimo (o ${keyName("mod")}+clic per aggiungerli uno a uno). Tasto destro per duplicare, eliminare, copiare o mettere in una ripetizione. Durata e obiettivo si cambiano in «Scrivi l'allenamento».`;
  const th = $("text-help-keys");
  th.textContent = isTouchOnly
    ? "Mentre scrivi compaiono i suggerimenti: toccane uno per inserirlo."
    : `Mentre scrivi compaiono i suggerimenti; per farli comparire quando vuoi premi ${SUGGEST_KEYS}${isMac ? ` (oppure ${combo("ctrl", "space")})` : ""} con il cursore nel testo, o usa il pulsante. Si sceglie con le frecce ↑ ↓ e si inserisce con ${combo("enter")}.`;
}

/** Pulsante «+ Aggiungi step» dell'elenco: dopo gli step selezionati, altrimenti in fondo. */
function addStepMenu(e) {
  const kinds = [["warmup", "Riscaldamento"], ["interval", "Lavoro"], ["recovery", "Recupero"], ["rest", "Riposo"], ["cooldown", "Defaticamento"]];
  const where = selection.length ? "dopo la selezione" : "in fondo";
  openMenu(e, [
    ...kinds.map(([k, label]) => ({ label, hint: where, action: () => addStepAfter(k) })),
    { label: "Ripetizione", hint: where, action: () => addStepAfter("repeat") },
  ]);
}

/** Scorciatoie nella scheda Allenamenti (non mentre si scrive in un campo). */
function editorKeys(e) {
  if ($("tab-workouts").hidden || !currentRow() || drag) return;
  const t = e.target;
  const typing = t.closest?.("input, textarea, select, [contenteditable]");
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && key === "z" && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && key === "y" && !typing) { e.preventDefault(); redo(); return; }
  if (typing) return;
  if (!selection.length) return;
  if (key === "delete" || key === "backspace") { e.preventDefault(); applyMove((n) => removeNodes(n, selection)); }
  else if (mod && key === "d") { e.preventDefault(); applyMove((n) => duplicateNodes(n, selection)); }
  else if (mod && key === "c") { e.preventDefault(); copySel(false); }
  else if (mod && key === "x") { e.preventDefault(); copySel(true); }
  else if (mod && key === "v") { e.preventDefault(); pasteSel(); }
  else if (key === "escape") { selection = []; anchor = null; paintSelection(); }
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
    check.replaceChildren(h("ul", {}, problems.map((p) => {
      const line = lineOf(p);
      return h("li", {}, line
        ? h("button", { type: "button", class: "link-btn err", title: "Vai alla riga nel testo", onclick: () => gotoLine(line) }, p)
        : p);
    })));
    $("steps-body").replaceChildren();
    lastSegs = [];
    drawProfile($("profile-chart"), $("profile-ticks"), [], null);
    drawBrackets([], false);
    setStats("–", "–", "–");
    $("btn-json").disabled = true;
    renderEditorGarmin(row);
    return true;
  }
  const w = buildGarminWorkout(shown, state.params, state.usePrefix);
  const sport = w.sportType.sportTypeKey;
  const steps = w.workoutSegments[0].workoutSteps;
  if (!isBlank(row.Date) && !isValidDate(row.Date)) {
    check.className = "check bad";
    check.textContent = `Gli step vanno bene, ma la data «${showDate(row.Date)}» non è valida: sceglila nel campo Data.`;
  } else {
    check.className = "check ok";
    check.textContent = "Allenamento valido, pronto per Garmin.";
  }

  lastSegs = segments(w, state.params);
  if (!preview) selection = selection.filter((p) => lastSegs.some((x) => within(x.id, p)));
  const map = preview ? uidMap(preview.nodes) : null;
  const movingAny = (id) => Boolean(preview?.moving) && [].concat(preview.moving).some((m) => within(id, m));
  if (preview) for (const sg of lastSegs) sg.moving = movingAny(sg.id);
  $("steps-body").replaceChildren(...stepRows(steps, sport, easySpeed(sport, state.params)));
  drawProfile($("profile-chart"), $("profile-ticks"), lastSegs, preview ? null : selection);
  drawBrackets(preview ? preview.nodes : safeNodes(shown.Steps), Boolean(preview));
  if (preview) {
    for (const tr of $("steps-body").querySelectorAll("tr[data-id]")) {
      tr.dataset.uid = map.get(tr.dataset.id);
      tr.classList.toggle("placeholder", movingAny(tr.dataset.id));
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
  if (String(row[e.target.name] ?? "") === e.target.value) return; // "change" all'uscita dal campo: nulla di nuovo
  pushUndo(row, snapshotRow(row), e.target.name); // modifiche di fila allo stesso campo = un solo passo
  row[e.target.name] = e.target.value;
  if (e.target.name === "Sport") renderPalette();
  renderCheck();
  renderList();
  persist();
}

/** Nuovo testo degli step dal pannello di «Scrivi l'allenamento» (con Annulla), cursore fra start ed end. */
function setStepsText(text, start, end) {
  const ta = $("steps");
  const row = currentRow();
  if (!row) return;
  if (text !== (row.Steps ?? "")) pushUndo(row, snapshotRow(row));
  ta.value = text;
  ta.focus();
  ta.setSelectionRange(start, end);
  row.Steps = text;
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
  const sport = last ? mapSportType(last).sportTypeKey
    : ({ bici: "cycling", nuoto: "swimming" }[state.athlete?.sport] || "running");
  const t = templatesFor(sport, state.params);
  const row = newRow({
    Week: last?.Week || "1",
    Session: last ? String((Number(last.Session) || 0) + 1) : "1",
    Sport: sport,
    Description: "Nuovo allenamento",
    Steps: sport === "running" ? NEW_WORKOUT_STEPS : [t.warmup, t.interval, t.cooldown].join("\n"),
  });
  state.workouts.push(row);
  select(state.workouts.length - 1);
  $("editor").Description.select();
}

function duplicateWorkout() {
  const row = currentRow();
  if (!row) return toast("Seleziona prima un allenamento.");
  // la copia non e' ancora su Garmin: niente ID
  const copy = { ...row, WorkoutId: "", WorkoutScheduleId: "", ScheduledDate: "", Description: `${row.Description} (copia)`, _coachDate: undefined };
  state.workouts.splice(state.selected + 1, 0, copy);
  select(state.selected + 1);
}

/** Dal calendario: toglie una riga del piano. */
function deleteRow(row) {
  const i = state.workouts.indexOf(row);
  if (i < 0) return;
  state.workouts.splice(i, 1);
  if (state.selected > i) state.selected--;
  select(Math.min(state.selected, state.workouts.length - 1));
}

/** Dal calendario: copia di una riga del piano, stessa data, non ancora su Garmin. */
function duplicateRow(row) {
  const i = state.workouts.indexOf(row);
  if (i < 0) return;
  state.workouts.splice(i + 1, 0, { ...row, WorkoutId: "", WorkoutScheduleId: "", ScheduledDate: "", Description: `${row.Description} (copia)`, _gcHash: undefined, _coachDate: undefined });
  if (state.selected > i) state.selected++;
  renderList();
  persist();
}

async function deleteWorkout() {
  const row = currentRow();
  if (!row) return toast("Seleziona prima un allenamento.");
  const name = isBlank(row.Description) ? "questo allenamento" : `«${row.Description}»`;
  const ok = await confirmDialog({
    title: "Eliminare l'allenamento?",
    text: [`${name} viene tolto dal piano.`, isBlank(row.WorkoutId) ? "" : "Su Garmin Connect resta: per toglierlo anche da lì usa il tasto destro sul Calendario."],
    ok: "Elimina", danger: true,
  });
  if (!ok || currentRow() !== row) return;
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

// «Per chi è il piano?» in cima ai moduli dell'atleta
const perField = (forOther) => ({
  name: "per", label: "Per chi è il piano?", type: "select", value: forOther ? "atleta" : "me",
  options: [["me", "Per me: lo potrò caricare sul mio Garmin"], ["atleta", "Per un atleta: lo creo ed esporto l'Excel da mandargli"]],
  hint: "Il piano di un atleta non si carica sul tuo Garmin: lo esporti in Excel e lui lo carica sul suo.",
});
const validatePlanFor = (v) => (v.per === "atleta" && (!v.nome || !v.cognome)
  ? "Per il piano di un atleta scrivi almeno nome e cognome." : validateAthlete(v));

/** Cambia «per me / per un atleta» e aggiorna tutto quello che dipende dal caricamento su Garmin. */
function setForOther(v) {
  state.forOther = Boolean(v);
  renderAthlete();
  renderList();
  renderEditor();
}

async function newPlan() {
  if (state.workouts.length && !state.cloud) {
    const ok = await confirmDialog({
      title: "Iniziare un piano nuovo?",
      text: ["Il piano aperto è solo in questo browser: iniziandone uno nuovo lo perdi.", "Se ti serve, prima salvalo in Excel o online."],
      ok: "Inizia un piano nuovo",
    });
    if (!ok) return;
  }
  const conns = await listConnections();
  const v = await formDialog({
    title: "Nuovo piano",
    intro: "Se lo prepari per un atleta, i suoi dati finiscono nell'Excel che gli mandi. Se è per te, i dati sono facoltativi (FTP, FC massima e ritmo soglia servono a calcolare le zone).",
    fields: [perField(false), ...athleteFormFields({}, { start: true, connections: conns })], ok: "Crea il piano", wide: true, validate: validatePlanFor,
  });
  if (!v) return;
  v.garminNome = garminNameFor(v.garmin, conns, null);
  if (state.cloud) await flushCloudBeforeReplace();
  state.athlete = cleanAthlete(v);
  state.forOther = v.per === "atleta";
  state.workouts = [];
  state.params = DEFAULT_PARAMS.map((p) => ({ ...p }));
  state.workbook = null;
  state.workbookB64 = null;
  state.cloud = null;
  state.fromCoach = null;
  state.report = null;
  planReplaced();
  const changed = applyAthleteToParams(state.athlete, state.params, { zones: v.zones });
  setFileName("");
  renderAthlete();
  addWorkout();
  if (v.inizio) { currentRow().Date = v.inizio; renderEditor(); renderList(); }
  renderParams();
  persist();
  const who = athleteName(state.athlete);
  toast(`${state.forOther ? `Piano di ${who} creato: quando è pronto esportalo in Excel oppure invialo dalla scheda «Allievi».` : "Piano nuovo creato."}${changed.length ? ` Parametri aggiornati: ${changed.join(", ")}.` : ""}`);
}

/** Prima di sostituire un piano online, salva le ultime modifiche. */
async function flushCloudBeforeReplace() {
  try { await saveCloudNow(); } catch { /* si continua comunque */ }
}

/** Dati dell'atleta in alto (accanto al nome del file): clic per modificarli. */
function renderAthlete() {
  const chip = $("athlete-chip");
  if (!chip) return;
  const who = athleteName(state.athlete);
  chip.textContent = who ? (state.forOther ? `Piano per ${who}` : `Atleta: ${who}`) : "+ Atleta";
  chip.title = who
    ? [state.forOther && "Piano di un atleta: si esporta in Excel o si invia all'allievo, non va sul tuo Garmin", state.athlete.obiettivo && `Obiettivo: ${state.athlete.obiettivo}`, state.athlete.allenatore && `Allenatore: ${state.athlete.allenatore}`, "Clic per vedere o modificare i dati"].filter(Boolean).join("\n")
    : "Aggiungi i dati dell'atleta per cui prepari il piano";
  chip.classList.toggle("empty", !who);
  chip.classList.toggle("other", Boolean(who && state.forOther));
}

async function editAthlete() {
  const conns = await listConnections();
  const v = await formDialog({
    title: athleteName(state.athlete) ? "Dati dell'atleta" : "Aggiungi l'atleta",
    intro: "Finiscono nel foglio «Atleta» dell'Excel e nei piani online. FC massima, FTP e ritmo soglia aggiornano anche i Parametri.",
    fields: [perField(state.forOther), ...athleteFormFields(state.athlete || {}, { connections: conns })], ok: "Salva", wide: true, validate: validatePlanFor,
  });
  if (!v) return;
  v.garminNome = garminNameFor(v.garmin, conns, state.athlete);
  if ((v.per === "atleta") !== state.forOther) setForOther(v.per === "atleta");
  const before = JSON.stringify(state.athlete);
  state.athlete = cleanAthlete(v);
  const changed = applyAthleteToParams(state.athlete, state.params, { zones: v.zones });
  renderAthlete();
  renderParams();
  renderList();
  renderCheck();
  if (JSON.stringify(state.athlete) !== before || changed.length) persist();
  toast(`Dati dell'atleta salvati.${changed.length ? ` Parametri aggiornati: ${changed.join(", ")}.` : ""}`);
}

async function openFile(file) {
  if (!file) return;
  try {
    const plan = await readPlan(file);
    state.report = plan.report;
    state.athlete = plan.athlete;
    state.workouts = plan.workouts;
    state.params = plan.params;
    state.workbook = plan.workbook;
    try {
      state.workbookB64 = window.XLSX.write(plan.workbook, { type: "base64", bookType: "xlsx" });
    } catch {
      state.workbookB64 = null;
    }
    const filled = fillEmptyGroups(state.params);
    state.fromCoach = null;
    state.cloud = null; // un Excel aperto è un piano nuovo: per averlo online si usa «Salva online»
    planReplaced();
    setFileName(file.name);
    state.selected = -1;
    renderParams();
    select(plan.workouts.length ? 0 : -1);
    state.forOther = false;
    renderAthlete();
    const issues = checkPlan({ workouts: state.workouts, params: state.params, report: plan.report });
    const sum = checkSummary(issues);
    const who = athleteName(plan.athlete);
    if (who) {
      // il file contiene i dati di un atleta: è chi lo apre, oppure il suo allenatore?
      setTimeout(async () => {
        const mine = await confirmDialog({
          title: `Il piano di ${who}`,
          text: [`${plan.athlete.allenatore ? `Preparato da ${plan.athlete.allenatore}. ` : ""}Sei tu ${who}?`,
            "Se è il tuo piano potrai caricarlo sul tuo Garmin. Se lo stai preparando per l'atleta, potrai solo modificarlo ed esportarlo."],
          ok: `Sì, sono ${plan.athlete.nome || who}`, cancel: "No, lo preparo per l'atleta",
        });
        setForOther(!mine);
        toast(mine ? "Il piano è tuo: puoi caricarlo sul tuo Garmin dal Calendario." : `Piano di ${who}: puoi modificarlo ed esportarlo, non va sul tuo Garmin.`);
      }, worthShowing(issues) ? 0 : 300);
    }
    toast(`Aperto: ${plan.workouts.length === 1 ? "1 allenamento" : `${plan.workouts.length} allenamenti`}${sum ? `, ${sum}` : ", nessun problema"}.${filled.length ? ` Aggiunte le zone predefinite per ${filled.join(", ")} (le trovi in Parametri).` : ""}`);
    if (worthShowing(issues)) showPlanCheck(issues, file.name);
  } catch (e) {
    toast(`Non riesco ad aprire il file: ${e.message}`);
  }
}

/** Il piano da salvare online (lo stesso che resta nel browser). */
function planSnapshot() {
  return { workouts: state.workouts, params: state.params, usePrefix: state.usePrefix, fileName: state.fileName, workbook: state.workbookB64, athlete: state.athlete, forOther: state.forOther, fromCoach: state.fromCoach };
}

/** Legge un Excel e lo restituisce come piano da salvare online (senza aprirlo). */
async function excelToPlan(file) {
  const plan = await readPlan(file);
  fillEmptyGroups(plan.params);
  let workbook = null;
  try { workbook = window.XLSX.write(plan.workbook, { type: "base64", bookType: "xlsx" }); } catch { workbook = null; }
  const data = { workouts: plan.workouts, params: plan.params, usePrefix: true, fileName: file.name, workbook, athlete: plan.athlete, forOther: Boolean(plan.athlete) };
  Object.defineProperty(data, "issues", { value: checkPlan({ workouts: plan.workouts, params: plan.params, report: plan.report }), enumerable: false });
  return data;
}

// ------------------------------------------------------------
// Controllo del piano (finestra con tutti i problemi, cliccabili)
// ------------------------------------------------------------

/** Seleziona nel testo degli step la riga `n` (da 1). */
function gotoLine(n) {
  showSub("text");
  const ta = $("steps");
  const lines = ta.value.split("\n");
  const i = Math.max(0, Math.min(n - 1, lines.length - 1));
  const start = lines.slice(0, i).reduce((t, l) => t + l.length + 1, 0);
  ta.focus();
  ta.setSelectionRange(start, start + lines[i].length);
  // porta la riga in vista
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 22;
  ta.scrollTop = Math.max(0, i * lh - ta.clientHeight / 3);
}

function goToIssue(it) {
  const w = it.where;
  if (w.kind === "workout") {
    showTab("workouts");
    select(w.index);
    if (w.line) gotoLine(w.line);
    else if (/data/i.test(it.text)) $("editor").Date.focus();
    else if (/sport/i.test(it.text)) $("editor").Sport.focus();
    else if (/settimana|sessione/i.test(it.text)) $("editor").Week.focus();
    else showSub("text");
  } else if (w.kind === "param") {
    showTab("params");
    const input = document.querySelector(`#params-groups tr[data-index="${w.index}"] .param-value`);
    input?.scrollIntoView({ block: "center" });
    input?.focus();
    input?.select();
  }
}

/** La finestra si apre da sola solo se c'è qualcosa di serio (non per qualche allenamento ancora senza data). */
const worthShowing = (issues) => issues.some((i) => i.level === "error" || (i.level === "warn" && !/^Senza data/.test(i.text)));

function showPlanCheck(issues = null, title = "") {
  issues = issues || checkPlan({ workouts: state.workouts, params: state.params, report: state.report });
  let d = $("check-dialog");
  if (!d) {
    d = h("dialog", { class: "plans-dialog check-dialog", id: "check-dialog", "aria-labelledby": "check-title" });
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  const groups = [
    ["error", "Da correggere", "Finché non li sistemi, gli allenamenti interessati non si possono caricare su Garmin."],
    ["warn", "Da controllare", "Non bloccano niente, ma probabilmente non è quello che volevi."],
    ["info", "Sistemato da solo", ""],
  ];
  const body = groups.map(([level, head, sub]) => {
    const list = issues.filter((i) => i.level === level);
    if (!list.length) return null;
    return h("section", { class: `check-group ${level}` },
      h("h3", {}, `${head} (${list.length})`), sub ? h("p", { class: "muted" }, sub) : "",
      h("ul", {}, ...list.map((it) => {
        const clickable = it.where.kind !== "file";
        const content = [h("b", {}, it.title), h("span", {}, it.text)];
        return h("li", {}, clickable
          ? h("button", { type: "button", class: "check-item", title: "Vai al punto da correggere", onclick: () => { d.close(); goToIssue(it); } }, ...content, h("span", { class: "check-go", "aria-hidden": "true" }, "Correggi"))
          : h("div", { class: "check-item static" }, ...content));
      })));
  }).filter(Boolean);
  const sum = checkSummary(issues);
  d.replaceChildren(
    h("header", { class: "plans-head" },
      h("div", {}, h("h2", { id: "check-title" }, "Controllo del piano"),
        h("p", { class: "muted" }, sum ? `${title ? `${title}: ` : ""}${sum}. Clicca un problema per andare dritto al punto da correggere.` : "Nessun problema: il piano è a posto.")),
      h("button", { type: "button", class: "btn ghost small", onclick: () => d.close() }, "Chiudi")),
    h("div", { class: "plans-body" }, ...(body.length ? body : [h("p", { class: "plans-empty" }, "Step, date, sport, colonne e parametri sono tutti a posto.")])));
  if (!d.open) d.showModal();
}

/** Apre un piano arrivato da «I miei piani». */
function loadPlan(data, cloud) {
  state.workouts = data.workouts || [];
  state.params = data.params?.length ? data.params : DEFAULT_PARAMS.map((p) => ({ ...p }));
  state.usePrefix = data.usePrefix !== false;
  state.athlete = cleanAthlete(data.athlete);
  state.forOther = Boolean(data.forOther && state.athlete);
  state.fromCoach = data.fromCoach || null;
  state.workbookB64 = data.workbook || null;
  state.workbook = null;
  if (state.workbookB64 && window.XLSX) {
    try { state.workbook = window.XLSX.read(state.workbookB64, { type: "base64" }); } catch { state.workbook = null; }
  }
  fillEmptyGroups(state.params);
  state.report = null;
  state.cloud = cloud;
  setFileName(data.fileName || athleteFileName(state.athlete) || `${cloud.name}.xlsx`);
  renderAthlete();
  state.selected = -1;
  renderParams();
  select(state.workouts.length ? 0 : -1);
  flush();
  showTab("workouts");
  const issues = checkPlan({ workouts: state.workouts, params: state.params });
  // un piano ricevuto lo corregge l'allenatore: gli errori veri li dice il riepilogo di chi lo riceve
  if (worthShowing(issues) && !state.fromCoach) setTimeout(() => showPlanCheck(issues, cloud.name), 300);
}

function saveFile() {
  if (!state.workouts.length) return toast("Il piano è vuoto.");
  const name = exportFileName(state.athlete, state.fileName);
  try {
    downloadPlan(name, state.workouts, state.params, state.workbook, state.athlete);
    setFileName(name.endsWith(".xlsx") ? name : `${name}.xlsx`);
    flush();
    toast(state.forOther ? `Excel esportato nella cartella Download: mandalo a ${athleteName(state.athlete)}.` : "Excel esportato nella cartella Download.");
  } catch (e) {
    toast(`Errore nel salvataggio: ${e.message}`);
  }
}

// ------------------------------------------------------------
// Parametri
// ------------------------------------------------------------

function paramsChanged() {
  renderPalette();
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
  if (name === "allievi") coachShown(); else coachHidden();
}

function init() {
  const form = $("editor");
  for (const s of SPORTS) form.Sport.append(h("option", { value: s.key }, s.label));
  initPalette({
    state, h, toast, currentRow, apply: setStepsText,
    sportOf: (row) => mapSportType(row).sportTypeKey,
    addDefaults: (gid) => {
      const n = addDefaults(state.params, gid);
      if (n) toast(`Aggiunte ${n} zone predefinite: personalizzale nella scheda Parametri.`);
      paramsChanged();
      renderParams();
    },
  });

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
  initParams({ state, h, toast, changed: paramsChanged });
  document.addEventListener("keydown", editorKeys);
  $("btn-undo").addEventListener("click", undo);
  $("btn-redo").addEventListener("click", redo);
  // tasto destro sulle barre del grafico
  $("profile-chart").addEventListener("contextmenu", (e) => { const hit = chartSegAt(e); if (hit) stepMenu(e, hit.seg.id); });
  for (const t of document.querySelectorAll(".tab")) t.addEventListener("click", () => showTab(t.dataset.tab));
  // indice della Guida: scorre al passo senza cambiare l'indirizzo (che decide la scheda aperta)
  for (const a of document.querySelectorAll(".guide-index a")) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.querySelector(a.getAttribute("href"))?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  $("btn-add-step").addEventListener("click", addStepMenu);
  keyHints();
  initVersion();
  $("btn-suggest").addEventListener("mousedown", (e) => e.preventDefault()); // il cursore resta nel testo
  $("btn-suggest").addEventListener("click", showSuggestionsNow);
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
  const filled = fillEmptyGroups(state.params);
  if (filled.length) setTimeout(() => toast(`Aggiunte le zone predefinite per ${filled.join(", ")}: le trovi in Parametri.`), 600);
  if (state.selected >= state.workouts.length) state.selected = state.workouts.length - 1;
  setFileName(state.fileName);
  renderAthlete();
  $("athlete-chip").addEventListener("click", editAthlete);
  renderParams();
  initGarmin({ state, h, toast, persist, select, showTab, renderList, renderEditor, deleteRow, duplicateRow, athleteName, exportExcel: () => saveFile(), shareActivity, sendToAthlete });
  initCoach({ h, toast, showTab });
  initAccount({ state, h, toast, flush, garminStatus, athleteName, snapshot: planSnapshot, load: loadPlan, readExcel: excelToPlan, showTab, rowState: rowGarminState, planTodo, syncPlan });
  renderList();
  renderEditor();
  document.body.classList.add("fit");
  if (window.location.hash) showTab(window.location.hash.slice(1));
  window.addEventListener("hashchange", () => showTab(window.location.hash.slice(1) || "workouts"));
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
