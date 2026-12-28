import {
  buildGarminWorkout, workoutProblems, workoutName, mapSportType, describeDuration, describeTarget,
  summarize, formatSeconds, STEP_LABELS, isBlank,
} from "./dsl.js";
import { readPlan, downloadPlan, WORKOUT_COLUMNS } from "./excel.js";
import { DEFAULT_PARAMS, NEW_WORKOUT_STEPS, SPORTS, SNIPPETS } from "./defaults.js";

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

function renderList() {
  const list = $("workout-list");
  list.replaceChildren();
  const n = state.workouts.length;
  const bad = state.workouts.filter((w) => workoutProblems(w, state.params).length).length;

  const summary = $("list-summary");
  summary.replaceChildren(`${n} ${n === 1 ? "allenamento" : "allenamenti"}`);
  if (bad) summary.append(" · ", h("span", { class: "bad" }, `${bad} da correggere`));

  if (!n) {
    list.append(h("p", { class: "list-empty" }, "Ancora nessun allenamento."));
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
      h("span", { class: "meta" }, `${sportLabel(w)}${isBlank(w.Session) ? "" : ` · sessione ${w.Session}`}`)),
    h("span", {
      class: `status${problems.length ? " bad" : ""}`,
      title: problems.length ? problems.join("\n") : "Pronto per Garmin",
    })));
  }
}

// ------------------------------------------------------------
// Editor
// ------------------------------------------------------------

function select(i) {
  state.selected = i;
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

function stepNode(st, sport) {
  if (st.type === "RepeatGroupDTO") {
    return h("li", { class: "prepeat" },
      h("p", { class: "rlabel" }, `Ripeti ${st.numberOfIterations} volte`),
      h("ol", {}, st.workoutSteps.map((s) => stepNode(s, sport))));
  }
  const key = st.stepType.stepTypeKey;
  return h("li", { class: `pstep ${key}` },
    h("span", { class: "kind" }, STEP_LABELS[key] || key),
    h("span", { class: "dur" }, describeDuration(st)),
    h("span", { class: "tgt" }, describeTarget(st, sport)),
    st.description ? h("span", { class: "note" }, `Nota: ${st.description}`) : null);
}

function renderCheck() {
  const row = currentRow();
  if (!row) return;
  const check = $("check");
  const preview = $("steps-preview");
  const problems = workoutProblems(row, state.params);
  $("garmin-name").textContent = workoutName(row, state.usePrefix);

  if (problems.length) {
    check.className = "check bad";
    check.replaceChildren(h("ul", {}, problems.map((p) => h("li", {}, p))));
    preview.replaceChildren();
    $("totals").textContent = "";
    $("btn-json").disabled = true;
    return;
  }
  const w = buildGarminWorkout(row, state.params, state.usePrefix);
  const sport = w.sportType.sportTypeKey;
  const steps = w.workoutSegments[0].workoutSteps;
  check.className = "check ok";
  check.textContent = "Tutto a posto: pronto per Garmin.";
  preview.replaceChildren(...steps.map((s) => stepNode(s, sport)));
  const t = summarize(steps);
  const parts = [];
  if (t.seconds) parts.push(`${formatSeconds(t.seconds)} a tempo`);
  if (t.meters) parts.push(`${(t.meters / 1000).toLocaleString("it-IT", { maximumFractionDigits: 2 })} km a distanza`);
  if (t.lap) parts.push("+ step fino al LAP");
  $("totals").textContent = parts.join(" · ");
  $("btn-json").disabled = false;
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
  for (const t of document.querySelectorAll(".tab")) t.setAttribute("aria-selected", String(t.dataset.tab === name));
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== `tab-${name}`;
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
  renderList();
  renderEditor();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
