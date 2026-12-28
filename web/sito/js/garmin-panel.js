/*
 * Scheda "Garmin Connect": calendario del mese (quello che c'è su Garmin + gli allenamenti
 * del piano), caricamento e pianificazione, rimozione dal calendario ed eliminazione.
 *
 * Gli id restituiti da Garmin finiscono nelle colonne WorkoutId / WorkoutScheduleId /
 * ScheduledDate del piano, come fa l'app desktop: l'Excel salvato qui funziona anche lì.
 * In più, solo nel browser, `_gcHash` ricorda cosa è stato caricato, per accorgersi
 * se l'allenamento è stato modificato dopo.
 */
import { buildGarminWorkout, workoutProblems, workoutName, mapSportType, isBlank } from "./dsl.js";
import { detect, call, GarminError } from "./garmin.js";
import { fmtDuration, fmtKm } from "./profile.js";

let ctx = null; // { state, h, toast, persist, select, showTab, renderList, renderEditor }
const $ = (id) => document.getElementById(id);

const MONTHS_LONG = ["Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno", "Luglio", "Agosto",
  "Settembre", "Ottobre", "Novembre", "Dicembre"];
const DAYS = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"];
const SPORT_NAMES = {
  running: "Corsa", cycling: "Bici", swimming: "Nuoto", strength_training: "Forza", cardio_training: "Cardio",
  hiit: "HIIT", yoga: "Yoga", pilates: "Pilates", walking: "Camminata", hiking: "Escursione",
  multi_sport: "Multisport", other: "Altro",
};

const conn = { status: "unknown", name: "", version: null }; // unknown | noext | login | ok | error
const cal = { y: 0, m: 0, items: null, loading: false, error: "" };
let selected = null; // { kind: "garmin" | "plan", item?, row? }
let busy = false;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

function longDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return s || "";
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
}

// ------------------------------------------------------------
// Stato di un allenamento del piano rispetto a Garmin
// ------------------------------------------------------------

function garminJson(row) {
  return buildGarminWorkout(row, ctx.state.params, ctx.state.usePrefix);
}

/**
 * "invalid" (errori nel testo), "new" (mai caricato), "changed" (modificato dopo il caricamento),
 * "unscheduled" (in libreria, non nel calendario a quella data), "ok" (in calendario), "library" (caricato, senza data).
 */
export function rowGarminState(row) {
  if (!ctx) return "new";
  if (workoutProblems(row, ctx.state.params).length) return "invalid";
  if (isBlank(row.WorkoutId)) return "new";
  if (row._gcHash && row._gcHash !== JSON.stringify(garminJson(row))) return "changed";
  if (isBlank(row.Date)) return "library";
  if (isBlank(row.WorkoutScheduleId) || String(row.ScheduledDate) !== String(row.Date)) return "unscheduled";
  return "ok";
}

const STATE_TEXT = {
  invalid: "Da correggere prima di caricarlo",
  new: "Non ancora su Garmin",
  changed: "Modificato dopo il caricamento: da aggiornare su Garmin",
  unscheduled: "Su Garmin, ma non nel calendario a questa data",
  library: "Su Garmin (senza data)",
  ok: "Su Garmin, in calendario",
};

// ------------------------------------------------------------
// Operazioni su Garmin
// ------------------------------------------------------------

const idOf = (v) => (v === null || v === undefined ? "" : String(v));

/** Carica (o aggiorna) l'allenamento e, se ha una data, lo mette in calendario. */
async function pushRow(row) {
  if (workoutProblems(row, ctx.state.params).length) throw new Error(`«${row.Description || "senza nome"}» ha errori da correggere`);
  const w = garminJson(row);
  const hash = JSON.stringify(w);
  const st = rowGarminState(row);

  if (st === "changed") {
    // la versione vecchia si elimina (insieme alla sua pianificazione) e si carica quella nuova
    try { await call("deleteWorkout", { workoutId: row.WorkoutId }); } catch (e) { if (e.status !== 404) throw e; }
    row.WorkoutId = "";
    row.WorkoutScheduleId = "";
    row.ScheduledDate = "";
  }
  const create = async () => {
    const res = await call("createWorkout", { workout: w });
    row.WorkoutId = idOf(res?.workoutId);
    if (!row.WorkoutId) throw new Error("Garmin non ha restituito l'id dell'allenamento");
    row._gcHash = hash;
    row.WorkoutScheduleId = "";
    row.ScheduledDate = "";
  };
  if (isBlank(row.WorkoutId)) await create();
  if (!row._gcHash) row._gcHash = hash; // caricato dall'app desktop: lo consideriamo uguale

  if (isBlank(row.Date) || (!isBlank(row.WorkoutScheduleId) && String(row.ScheduledDate) === String(row.Date))) return;
  if (!isBlank(row.WorkoutScheduleId)) {
    try { await call("unschedule", { scheduleId: row.WorkoutScheduleId }); } catch (e) { if (e.status !== 404) throw e; }
  }
  let res;
  try {
    res = await call("schedule", { workoutId: row.WorkoutId, date: row.Date });
  } catch (e) {
    if (e.status !== 404) throw e;
    await create(); // l'allenamento era stato eliminato su Garmin: lo si ricrea
    res = await call("schedule", { workoutId: row.WorkoutId, date: row.Date });
  }
  row.WorkoutScheduleId = idOf(res?.workoutScheduleId ?? res?.scheduleId ?? res?.id);
  row.ScheduledDate = row.Date;
}

function linkedRow(item) {
  if (item.itemType !== "workout") return null;
  return ctx.state.workouts.find((r) => idOf(r.WorkoutId) === idOf(item.workoutId)) || null;
}

async function guarded(label, fn) {
  if (busy) return;
  busy = true;
  renderSide(label);
  try {
    await fn();
  } catch (e) {
    if (e instanceof GarminError && e.login) {
      conn.status = "login";
      renderAll();
    }
    ctx.toast(e.message);
  } finally {
    busy = false;
    ctx.persist();
    ctx.renderList();
    ctx.renderEditor();
    await loadMonth();
  }
}

export function uploadRows(rows, label = "Caricamento") {
  return guarded(label, async () => {
    let n = 0;
    for (const row of rows) {
      n++;
      setBusyText(`${label} ${n}/${rows.length}…`);
      await pushRow(row);
    }
    ctx.toast(rows.length === 1 ? "Fatto: l'allenamento è su Garmin." : `Fatto: ${rows.length} allenamenti su Garmin.`);
  });
}

function unscheduleItem(item) {
  return guarded("Tolgo dal calendario…", async () => {
    await call("unschedule", { scheduleId: item.id });
    const row = linkedRow(item);
    if (row && idOf(row.WorkoutScheduleId) === idOf(item.id)) { row.WorkoutScheduleId = ""; row.ScheduledDate = ""; }
    selected = null;
    ctx.toast("Tolto dal calendario (resta tra i tuoi allenamenti su Garmin).");
  });
}

function deleteItem(item) {
  if (!window.confirm(`Eliminare «${item.title}» da Garmin Connect?\nVa via dal calendario e dalla libreria degli allenamenti. Nel piano resta.`)) return null;
  return guarded("Elimino…", async () => {
    await call("deleteWorkout", { workoutId: item.workoutId });
    const row = linkedRow(item);
    if (row) { row.WorkoutId = ""; row.WorkoutScheduleId = ""; row.ScheduledDate = ""; delete row._gcHash; }
    selected = null;
    ctx.toast("Eliminato da Garmin Connect.");
  });
}

// ------------------------------------------------------------
// Connessione e calendario
// ------------------------------------------------------------

export async function connect() {
  conn.version = await detect();
  if (!conn.version) { conn.status = "noext"; renderAll(); return; }
  conn.status = "checking";
  renderAll();
  try {
    const p = await call("status");
    conn.name = p?.fullName || p?.displayName || "";
    conn.status = "ok";
    try { localStorage.setItem(AUTO_KEY, "1"); } catch { /* non importa */ }
  } catch (e) {
    conn.status = e.login ? "login" : "error";
    conn.error = e.message;
  }
  renderAll();
  if (conn.status === "ok") await loadMonth();
}

async function loadMonth() {
  if (conn.status !== "ok") { cal.items = null; renderCalendar(); return; }
  const key = `${cal.y}-${cal.m}`;
  cal.loading = true;
  cal.error = "";
  renderCalendar();
  try {
    const data = await call("calendar", { year: cal.y, month: cal.m });
    if (`${cal.y}-${cal.m}` !== key) return; // nel frattempo si è cambiato mese
    cal.items = (data?.calendarItems || []).filter((i) => i.itemType === "workout" || i.itemType === "activity");
  } catch (e) {
    cal.items = null;
    cal.error = e.message;
    if (e.login) { conn.status = "login"; renderAll(); }
  } finally {
    cal.loading = false;
    renderCalendar();
    renderSide();
  }
}

function moveMonth(delta) {
  let m = cal.m + delta;
  let y = cal.y;
  if (delta === 0) { const d = new Date(); y = d.getFullYear(); m = d.getMonth(); }
  if (m < 0) { m = 11; y--; }
  if (m > 11) { m = 0; y++; }
  cal.y = y;
  cal.m = m;
  cal.items = null;
  loadMonth();
}

// ------------------------------------------------------------
// Disegno
// ------------------------------------------------------------

function renderAll() {
  renderStatus();
  renderCalendar();
  renderSide();
}

const AUTO_KEY = "garmin-planner:collega-garmin"; // dopo il primo collegamento ci si ricollega da soli

const openGarmin = () => call("openGarmin").catch(() => window.open("https://connect.garmin.com/app/calendar", "_blank", "noopener"));

/** Stato del collegamento: pulsante in alto a destra nella barra + riga sotto il titolo del Calendario. */
function renderStatus() {
  const { h } = ctx;
  const btn = $("gc-conn");
  const who = $("gc-who");
  if (!btn || !who) return; // pagina di una versione precedente, ancora in cache durante un aggiornamento
  $("gc-setup").hidden = conn.status !== "noext";
  btn.hidden = false;
  btn.disabled = false;
  const set = (cls, title, onclick, ...content) => {
    btn.className = `conn ${cls}`;
    btn.title = title;
    btn.onclick = onclick;
    btn.replaceChildren(...content);
  };
  const dot = () => h("span", { class: "conn-dot", "aria-hidden": "true" });
  if (conn.status === "ok") {
    who.textContent = "Gli allenamenti su Garmin Connect e quelli del tuo piano.";
    set("ok", "Collegato a Garmin Connect. Clic per aprire Garmin Connect.", openGarmin,
      dot(), h("span", { class: "conn-label" }, "Garmin"), h("span", { class: "conn-name" }, conn.name || "collegato"));
  } else if (conn.status === "login") {
    who.textContent = "Accedi a Garmin Connect per vedere qui il tuo calendario.";
    set("warn", "Non hai fatto l'accesso a Garmin Connect in questo browser: clic per accedere, poi torna qui.", openGarmin,
      dot(), "Accedi a Garmin");
  } else if (conn.status === "noext") {
    who.textContent = "Per collegare Garmin Connect serve l'estensione (istruzioni qui sotto).";
    set("off", "Serve l'estensione per Chrome o Edge: clic per le istruzioni.", () => ctx.showTab("calendario"),
      dot(), "Collega Garmin");
  } else if (conn.status === "error") {
    who.textContent = conn.error || "Garmin Connect non risponde.";
    set("warn", `${conn.error || "Garmin Connect non risponde."} Clic per riprovare.`, connect, dot(), "Garmin non risponde, riprova");
  } else if (conn.status === "unknown") {
    who.textContent = "Collega Garmin Connect (in alto a destra) per vedere qui il tuo calendario.";
    set("off", "Collega il sito al tuo Garmin Connect", connect, dot(), "Collega Garmin");
  } else {
    who.textContent = "Collegamento a Garmin Connect…";
    set("busy", "Controllo l'accesso a Garmin Connect…", null, dot(), "Collegamento…");
    btn.disabled = true;
  }
}

function planRowsByDate() {
  const map = new Map();
  ctx.state.workouts.forEach((row) => {
    if (isBlank(row.Date)) return;
    const k = String(row.Date);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  });
  return map;
}

function activityText(a) {
  const bits = [];
  if (a.distance) bits.push(fmtKm(a.distance / 100)); // Garmin: centimetri
  if (a.duration) bits.push(fmtDuration(a.duration / 1000)); // Garmin: millisecondi
  return bits.join(", ");
}

function renderCalendar() {
  if (!ctx) return;
  const { h } = ctx;
  $("gc-month").textContent = `${MONTHS_LONG[cal.m]} ${cal.y}`;
  const grid = $("gc-grid");
  grid.replaceChildren(...DAYS.map((d) => h("div", { class: "gc-wd" }, d)));

  const first = new Date(cal.y, cal.m, 1);
  const lead = (first.getDay() + 6) % 7; // lunedì = 0
  const days = new Date(cal.y, cal.m + 1, 0).getDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  const today = todayIso();
  const plan = planRowsByDate();
  const garmin = new Map();
  for (const it of cal.items || []) {
    if (!garmin.has(it.date)) garmin.set(it.date, []);
    garmin.get(it.date).push(it);
  }

  for (let c = 0; c < cells; c++) {
    const d = new Date(cal.y, cal.m, 1 - lead + c);
    const key = iso(d.getFullYear(), d.getMonth(), d.getDate());
    const out = d.getMonth() !== cal.m;
    const cell = h("div", { class: `gc-day${out ? " out" : ""}${key === today ? " today" : ""}`, "data-date": key },
      h("span", { class: "gc-num" }, String(d.getDate())));
    const gItems = garmin.get(key) || [];
    const shownRows = new Set();
    for (const it of gItems.filter((i) => i.itemType === "activity")) {
      cell.append(h("button", {
        type: "button", class: `gc-item activity${isSel(it) ? " sel" : ""}`,
        title: `${it.title}${activityText(it) ? `\n${activityText(it)}` : ""}`,
        onclick: () => pick({ kind: "garmin", item: it }),
      }, h("span", { class: "gc-tick", "aria-hidden": "true" }, "✓"), it.title));
    }
    for (const it of gItems.filter((i) => i.itemType === "workout")) {
      const row = linkedRow(it);
      if (row) shownRows.add(row);
      const changed = row && rowGarminState(row) === "changed";
      cell.append(h("button", {
        type: "button", class: `gc-item workout${row ? " mine" : ""}${changed ? " changed" : ""}${it.pending ? " pending" : ""}${isSel(it) ? " sel" : ""}`,
        title: `${it.title}\nProgrammato su Garmin${row ? ", dal tuo piano" : ""}${changed ? " (modificato: da aggiornare)" : ""}\nTrascinalo su un altro giorno per spostarlo`,
        onclick: () => pick({ kind: "garmin", item: it }),
        onpointerdown: (e) => calPress(e, { kind: "garmin", item: it }),
      }, it.title));
    }
    for (const row of plan.get(key) || []) {
      if (shownRows.has(row)) continue;
      // se il calendario Garmin del mese è caricato e l'allenamento non c'è, va (ri)pianificato
      const st = rowGarminState(row);
      const missing = Boolean(cal.items) && !out && st === "ok";
      cell.append(h("button", {
        type: "button", class: `gc-item plan ${missing ? "unscheduled" : st}${selected?.row === row ? " sel" : ""}`,
        title: `${row.Description || "(senza nome)"}\nDal piano: ${missing ? "non è nel calendario Garmin" : STATE_TEXT[st]}\nTrascinalo su un altro giorno per cambiare la data`,
        onclick: () => pick({ kind: "plan", row }),
        onpointerdown: (e) => calPress(e, { kind: "plan", row }),
      }, String(row.Description || "(senza nome)")));
    }
    grid.append(cell);
  }

  $("gc-cal-note").textContent = conn.status !== "ok"
    ? "Senza collegamento vedi solo gli allenamenti del piano (trascinali per cambiare data)."
    : cal.loading ? "Carico il calendario Garmin…" : cal.error || "";
}

const isSel = (it) => selected?.kind === "garmin" && selected.item.id === it.id && selected.item.itemType === it.itemType;

function pick(sel) {
  if (calSuppressClick) return;
  selected = sel;
  renderCalendar();
  renderSide();
}

let busyLabel = "";
function setBusyText(t) {
  busyLabel = t;
  const el = $("gc-busy");
  if (el) el.textContent = t;
}

function upcomingRows() {
  const today = todayIso();
  return ctx.state.workouts.filter((r) => !isBlank(r.Date) && String(r.Date) >= today);
}

function renderSide(label = null) {
  if (!ctx) return;
  const { h } = ctx;
  if (label !== null) busyLabel = label;
  const side = $("gc-side");
  side.replaceChildren();
  const canAct = conn.status === "ok" && !busy;

  // --- riepilogo del piano ---
  const up = upcomingRows();
  const counts = { ok: 0, todo: 0, changed: 0, invalid: 0 };
  const todo = [];
  for (const r of up) {
    const st = rowGarminState(r);
    if (st === "ok") counts.ok++;
    else if (st === "invalid") counts.invalid++;
    else { if (st === "changed") counts.changed++; else counts.todo++; todo.push(r); }
  }
  const sync = h("div", { class: "gc-card" }, h("h3", {}, "Il tuo piano su Garmin"));
  if (!up.length) {
    sync.append(h("p", { class: "muted" }, "Nel piano non ci sono allenamenti con data da oggi in poi."));
  } else {
    sync.append(h("ul", { class: "gc-counts" },
      h("li", {}, h("b", {}, String(up.length)), " da oggi in poi"),
      h("li", {}, h("b", {}, String(counts.ok)), " già in calendario"),
      counts.todo ? h("li", {}, h("b", {}, String(counts.todo)), " da caricare") : null,
      counts.changed ? h("li", { class: "warn" }, h("b", {}, String(counts.changed)), " modificati, da aggiornare") : null,
      counts.invalid ? h("li", { class: "bad" }, h("b", {}, String(counts.invalid)), " con errori (saltati)") : null));
    sync.append(h("button", {
      type: "button", class: "btn primary", disabled: !canAct || !todo.length,
      onclick: () => uploadRows(todo, "Caricamento"),
    }, todo.length ? `Carica e pianifica ${todo.length}` : "Tutto già su Garmin"));
  }
  if (busy) sync.append(h("p", { class: "gc-busy", id: "gc-busy", "aria-live": "polite" }, busyLabel));
  side.append(sync);

  // --- dettaglio dell'elemento scelto nel calendario ---
  if (!selected) {
    side.append(h("p", { class: "muted gc-hint" }, "Clicca un allenamento nel calendario per vederlo qui."));
    return;
  }
  const card = h("div", { class: "gc-card" });
  if (selected.kind === "plan") {
    const row = selected.row;
    const st = rowGarminState(row);
    card.append(h("p", { class: "gc-kicker" }, "Dal tuo piano"),
      h("h3", {}, String(row.Description || "(senza nome)")),
      h("p", { class: "muted" }, `${longDate(row.Date)}, ${SPORT_NAMES[mapSportType(row).sportTypeKey] || ""}`),
      h("p", { class: `gc-state ${st}` }, STATE_TEXT[st]),
      h("p", { class: "muted" }, `Su Garmin si chiamerà «${workoutName(row, ctx.state.usePrefix)}».`));
    const acts = h("div", { class: "gc-actions" });
    if (st !== "ok" && st !== "invalid") {
      acts.append(h("button", { type: "button", class: "btn small primary", disabled: !canAct, onclick: () => uploadRows([row], "Caricamento") },
        st === "changed" ? "Aggiorna su Garmin" : "Carica e pianifica"));
    }
    acts.append(h("button", { type: "button", class: "btn small ghost", onclick: () => openInPlan(row) }, "Apri nel piano"));
    card.append(acts);
  } else {
    const it = selected.item;
    if (it.itemType === "activity") {
      card.append(h("p", { class: "gc-kicker" }, "Attività fatta"),
        h("h3", {}, it.title),
        h("p", { class: "muted" }, longDate(it.date)),
        h("dl", { class: "gc-facts" },
          it.distance ? [h("dt", {}, "Distanza"), h("dd", {}, fmtKm(it.distance / 100))] : null,
          it.duration ? [h("dt", {}, "Tempo"), h("dd", {}, fmtDuration(it.duration / 1000))] : null,
          it.averageHR ? [h("dt", {}, "FC media"), h("dd", {}, `${Math.round(it.averageHR)} bpm`)] : null),
        h("div", { class: "gc-actions" },
          h("a", { class: "btn small ghost", href: `https://connect.garmin.com/modern/activity/${it.id}`, target: "_blank", rel: "noopener" }, "Apri su Garmin Connect")));
    } else {
      const row = linkedRow(it);
      const st = row ? rowGarminState(row) : null;
      card.append(h("p", { class: "gc-kicker" }, row ? "Su Garmin, dal tuo piano" : "Su Garmin"),
        h("h3", {}, it.title),
        h("p", { class: "muted" }, `${longDate(it.date)}${SPORT_NAMES[it.sportTypeKey] ? `, ${SPORT_NAMES[it.sportTypeKey]}` : ""}`));
      if (row && st === "changed") card.append(h("p", { class: "gc-state changed" }, STATE_TEXT.changed));
      if (row && String(row.Date) !== it.date) card.append(h("p", { class: "gc-state unscheduled" }, `Nel piano è il ${longDate(row.Date)}.`));
      const acts = h("div", { class: "gc-actions" });
      if (row && (st === "changed" || st === "unscheduled")) {
        acts.append(h("button", { type: "button", class: "btn small primary", disabled: !canAct, onclick: () => uploadRows([row], "Aggiornamento") },
          st === "changed" ? "Aggiorna su Garmin" : "Sposta alla data del piano"));
      }
      if (row) acts.append(h("button", { type: "button", class: "btn small ghost", onclick: () => openInPlan(row) }, "Apri nel piano"));
      acts.append(
        h("button", { type: "button", class: "btn small ghost", disabled: !canAct, onclick: () => unscheduleItem(it) }, "Togli dal calendario"),
        h("button", { type: "button", class: "btn small ghost danger", disabled: !canAct, onclick: () => deleteItem(it) }, "Elimina da Garmin"));
      card.append(acts);
    }
  }
  side.append(card);
}

function openInPlan(row) {
  const i = ctx.state.workouts.indexOf(row);
  if (i < 0) return;
  ctx.showTab("workouts");
  ctx.select(i);
}

// ------------------------------------------------------------
// Spostare gli allenamenti nel calendario trascinandoli (ripianificazione)
// ------------------------------------------------------------
//
// - allenamento su Garmin: lo si pianifica nel giorno nuovo e poi si toglie quello vecchio
//   (prima il nuovo, così se qualcosa va storto non si perde niente); se viene dal piano,
//   cambia anche la data nel piano;
// - allenamento del piano non ancora su Garmin: cambia solo la data nel piano.
// Si trascina col mouse; Esc annulla. Le attività fatte non si spostano.

let cdrag = null;
let calSuppressClick = false;

function calPress(e, sel) {
  if (e.button !== 0 || e.pointerType === "touch" || busy || cdrag) return;
  if (sel.kind === "garmin" && conn.status !== "ok") return;
  cdrag = {
    sel, el: e.currentTarget, x0: e.clientX, y0: e.clientY, started: false, ghost: null, over: null,
    from: sel.kind === "garmin" ? sel.item.date : String(sel.row.Date),
  };
  window.addEventListener("pointermove", calMove);
  window.addEventListener("pointerup", calUp);
  window.addEventListener("pointercancel", calCancel);
  window.addEventListener("keydown", calKey);
}

function calMove(e) {
  if (!cdrag) return;
  if (!cdrag.started) {
    if (Math.hypot(e.clientX - cdrag.x0, e.clientY - cdrag.y0) < 5) return;
    cdrag.started = true;
    document.body.classList.add("dragging");
    cdrag.el.classList.add("gc-dragging");
    cdrag.ghost = ctx.h("div", { class: "drag-ghost gc-ghost", "aria-hidden": "true" }, cdrag.el.textContent);
    document.body.append(cdrag.ghost);
  }
  e.preventDefault();
  cdrag.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
  const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest(".gc-day[data-date]");
  const date = cell && cell.dataset.date !== cdrag.from ? cell.dataset.date : null;
  if (date === cdrag.over) return;
  document.querySelector(".gc-day.gc-drop")?.classList.remove("gc-drop");
  if (date) cell.classList.add("gc-drop");
  cdrag.over = date;
}

function calStop() {
  window.removeEventListener("pointermove", calMove);
  window.removeEventListener("pointerup", calUp);
  window.removeEventListener("pointercancel", calCancel);
  window.removeEventListener("keydown", calKey);
  document.body.classList.remove("dragging");
  document.querySelector(".gc-day.gc-drop")?.classList.remove("gc-drop");
  cdrag?.el.classList.remove("gc-dragging");
  cdrag?.ghost?.remove();
}

function calUp() {
  const d = cdrag;
  calStop();
  cdrag = null;
  if (!d?.started) return;
  calSuppressClick = true; // il clic che segue il rilascio non deve aprire il dettaglio
  setTimeout(() => { calSuppressClick = false; }, 0);
  if (d.over) moveToDate(d.sel, d.over);
}

function calCancel() {
  calStop();
  cdrag = null;
}

function calKey(e) {
  if (e.key === "Escape") { e.preventDefault(); calCancel(); }
}

function moveToDate(sel, date) {
  if (sel.kind === "plan") {
    sel.row.Date = date;
    selected = sel;
    ctx.persist();
    ctx.renderList();
    ctx.renderEditor();
    ctx.toast(`Data cambiata nel piano: ${longDate(date)}.`);
    return null;
  }
  const it = sel.item;
  const oldDate = it.date;
  it.date = date; // si vede subito nel giorno nuovo, mentre Garmin lavora
  it.pending = true;
  selected = sel;
  renderCalendar();
  return guarded("Sposto…", async () => {
    try {
      const res = await call("schedule", { workoutId: it.workoutId, date });
      const sid = idOf(res?.workoutScheduleId ?? res?.scheduleId ?? res?.id);
      await call("unschedule", { scheduleId: it.id });
      const row = linkedRow(it);
      if (row) { row.Date = date; row.WorkoutScheduleId = sid; row.ScheduledDate = date; }
      if (sid) it.id = Number(sid) || sid;
      ctx.toast(`Spostato a ${longDate(date)}${row ? " (anche nel piano)" : ""}.`);
    } catch (e) {
      it.date = oldDate;
      throw e;
    } finally {
      it.pending = false;
    }
  });
}

// ------------------------------------------------------------
// Pulsante nell'editor
// ------------------------------------------------------------

/** Testo e pulsante "Garmin" dell'allenamento aperto nell'editor. */
export function renderEditorGarmin(row) {
  if (!ctx) return;
  const btn = $("btn-garmin");
  const note = $("gc-row-state");
  if (!row) return;
  const st = rowGarminState(row);
  note.textContent = conn.status === "ok" || st !== "new" ? STATE_TEXT[st] : "";
  note.className = `gc-row-state ${st}`;
  const label = { new: isBlank(row.Date) ? "Carica su Garmin" : "Carica e pianifica", changed: "Aggiorna su Garmin",
    unscheduled: "Metti in calendario", library: "Su Garmin", ok: "Su Garmin", invalid: "Carica su Garmin" }[st];
  btn.textContent = label;
  btn.disabled = busy || st === "ok" || st === "library" || st === "invalid";
  btn.title = conn.status === "ok" ? "" : "Collega Garmin Connect (in alto a destra)";
}

async function editorUpload() {
  const row = ctx.state.workouts[ctx.state.selected];
  if (!row) return;
  if (conn.status !== "ok") {
    ctx.showTab("calendario"); // si collega da solo (o spiega come installare l'estensione)
    return;
  }
  await uploadRows([row], "Caricamento");
}

// ------------------------------------------------------------

export function initGarmin(context) {
  ctx = context;
  const d = new Date();
  cal.y = d.getFullYear();
  cal.m = d.getMonth();
  $("gc-prev").addEventListener("click", () => moveMonth(-1));
  $("gc-next").addEventListener("click", () => moveMonth(1));
  $("gc-today").addEventListener("click", () => moveMonth(0));
  $("gc-refresh").addEventListener("click", () => (conn.status === "ok" ? loadMonth() : connect()));
  $("btn-garmin").addEventListener("click", editorUpload);
  renderAll();
  // Ci si collega da soli se ci si era già collegati in passato; altrimenti quando serve
  // (pulsante in alto, scheda Calendario, "Carica").
  detect().then((v) => {
    conn.version = v;
    if (!v) conn.status = "noext";
    renderAll();
    let auto = false;
    try { auto = localStorage.getItem(AUTO_KEY) === "1"; } catch { /* niente */ }
    if (v && auto) connect();
  });
  // tornando sul sito dopo aver fatto l'accesso su Garmin, si riprova da soli
  window.addEventListener("focus", () => { if (conn.status === "login") connect(); });
}

/** La scheda Calendario è stata aperta: ci si collega (se non lo si è già). */
export function garminShown() {
  if (!ctx || conn.status === "ok" || conn.status === "checking") return;
  connect();
}

/** Da chiamare quando cambia il piano (aperto un altro file, modificato un allenamento...). */
export function planChanged() {
  if (!ctx) return;
  if (selected?.kind === "plan" && !ctx.state.workouts.includes(selected.row)) selected = null;
  renderCalendar();
  renderSide();
}
