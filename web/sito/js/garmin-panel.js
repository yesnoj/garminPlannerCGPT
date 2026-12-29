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
import { initDetail, showDetail } from "./garmin-detail.js";
import { garminToDsl } from "./garmin-data.js";
import { openMenu } from "./menu.js";
import { confirmDialog } from "./dialog.js";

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

/** Impronta breve di quello che è stato caricato su Garmin (finisce anche nell'Excel, colonna GarminHash). */
export function workoutHash(workout) {
  const text = JSON.stringify(workout);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `h1:${h.toString(16).padStart(8, "0")}`;
}

/** true/false se l'allenamento è uguale/diverso da quello caricato; null se non si sa (es. caricato da un altro computer). */
function sameAsUploaded(row) {
  if (!row._gcHash) return null;
  const w = garminJson(row);
  return String(row._gcHash).startsWith("h1:") ? row._gcHash === workoutHash(w) : row._gcHash === JSON.stringify(w);
}

/**
 * "invalid" (errori nel testo), "new" (mai caricato), "changed" (modificato dopo il caricamento),
 * "unscheduled" (in libreria, non nel calendario a quella data), "ok" (in calendario), "library" (caricato, senza data).
 */
// Piano preparato per un altro atleta: si crea e si esporta in Excel, ma non va sul Garmin di chi lo prepara
const locked = () => Boolean(ctx?.state.forOther);
const lockedWho = () => ctx.athleteName?.(ctx.state.athlete) || "un atleta";
const lockedText = () => `È il piano di ${lockedWho()}: non si carica sul tuo Garmin. Esportalo in Excel o invialo dalla scheda «Allievi»: lo caricherà l'atleta sul suo.`;

export function rowGarminState(row) {
  if (!ctx) return "new";
  if (workoutProblems(row, ctx.state.params).length) return "invalid";
  if (locked()) return "export";
  if (isBlank(row.WorkoutId)) return "new";
  const same = sameAsUploaded(row);
  if (same === false) return "changed";
  if (!isBlank(row.Date) && (isBlank(row.WorkoutScheduleId) || String(row.ScheduledDate) !== String(row.Date))) return "unscheduled";
  if (same === null) return "unknown"; // su Garmin, caricato da un altro computer o da un Excel vecchio
  if (isBlank(row.Date)) return "library";
  return "ok";
}

const STATE_TEXT = {
  invalid: "Da correggere prima di caricarlo",
  new: "Non ancora su Garmin",
  changed: "Modificato dopo il caricamento: da aggiornare su Garmin",
  unscheduled: "Su Garmin, ma non nel calendario a questa data",
  library: "Su Garmin (senza data)",
  ok: "Su Garmin, in calendario",
  export: "Piano di un atleta: solo da esportare in Excel",
  unknown: "Su Garmin, ma non so se è la versione aggiornata: se l'hai modificato, ricaricalo",
};

// ------------------------------------------------------------
// Operazioni su Garmin
// ------------------------------------------------------------

const idOf = (v) => (v === null || v === undefined ? "" : String(v));

/** Carica (o aggiorna) l'allenamento e, se ha una data, lo mette in calendario. */
async function pushRow(row) {
  if (workoutProblems(row, ctx.state.params).length) throw new Error(`«${row.Description || "senza nome"}» ha errori da correggere`);
  const w = garminJson(row);
  const hash = workoutHash(w);
  const st = rowGarminState(row);

  if (st === "changed" || st === "unknown") {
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
  if (item.itemType !== "workout" || locked()) return null;
  return ctx.state.workouts.find((r) => idOf(r.WorkoutId) === idOf(item.workoutId)) || null;
}

async function guarded(label, fn) {
  if (busy) return;
  busy = true;
  renderSide(label);
  try {
    await fn();
  } catch (e) {
    if (e instanceof GarminError && (e.login || e.stale)) {
      conn.status = e.login ? "login" : "stale";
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
  if (locked()) { ctx.toast(lockedText()); return Promise.resolve(); }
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

/** Cosa resta da fare per avere il piano su Garmin, da oggi in poi. */
export function planTodo() {
  const up = upcomingRows();
  const counts = { ok: 0, todo: 0, changed: 0, invalid: 0 };
  const todo = [];
  if (!locked()) {
    for (const r of up) {
      const st = rowGarminState(r);
      if (st === "ok" || st === "unknown") counts.ok++; // «unknown» si ricarica solo se lo chiedi tu
      else if (st === "invalid") counts.invalid++;
      else { if (st === "changed") counts.changed++; else counts.todo++; todo.push(r); }
    }
  }
  // tolti dall'allenatore nell'ultima versione, ma ancora su Garmin
  const removed = (!locked() && ctx.state.fromCoach?.removed) || [];
  return { up, counts, todo, removed };
}

/** Porta su Garmin tutto il piano: carica, aggiorna e toglie quello che l'allenatore ha tolto. */
export function syncPlan() {
  if (locked()) { ctx.toast(lockedText()); return Promise.resolve(); }
  if (conn.status !== "ok") { ctx.showTab("calendario"); return Promise.resolve(); }
  const { todo, removed } = planTodo();
  return guarded("Caricamento", async () => {
    let n = 0;
    for (const row of todo) {
      setBusyText(`Caricamento ${++n}/${todo.length}…`);
      await pushRow(row);
    }
    const from = ctx.state.fromCoach;
    const gone = removed.length;
    for (const r of [...removed]) {
      setBusyText("Tolgo gli allenamenti eliminati dall'allenatore…");
      try { await call("deleteWorkout", { workoutId: r.WorkoutId }); } catch (e) { if (e.status !== 404) throw e; }
      from.removed = from.removed.filter((x) => x.WorkoutId !== r.WorkoutId);
    }
    ctx.toast([todo.length ? (todo.length === 1 ? "1 allenamento caricato su Garmin" : `${todo.length} allenamenti caricati su Garmin`) : "",
      gone ? (gone === 1 ? "1 tolto" : `${gone} tolti`) : ""].filter(Boolean).join(", ") + ".");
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

async function deleteItem(item) {
  const ok = await confirmDialog({
    title: "Eliminare da Garmin Connect?",
    text: [`«${item.title}» va via dal calendario e dalla libreria degli allenamenti di Garmin Connect.`, "Nel piano resta: potrai ricaricarlo quando vuoi."],
    ok: "Elimina da Garmin", danger: true,
  });
  if (!ok) return false;
  guarded("Elimino…", async () => {
    await call("deleteWorkout", { workoutId: item.workoutId });
    const row = linkedRow(item);
    if (row) { row.WorkoutId = ""; row.WorkoutScheduleId = ""; row.ScheduledDate = ""; delete row._gcHash; }
    selected = null;
    ctx.toast("Eliminato da Garmin Connect.");
  });
  return true; // confermato: l'eliminazione è partita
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
    conn.status = e.login ? "login" : e.stale ? "stale" : "error";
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
  enrichActivities();
}

let monthDone = null; // riepilogo del mese mostrato: previsti, fatti, saltati

/** Conta, per i giorni del mese fino a oggi, quanti allenamenti previsti sono stati fatti. */
function countMonth(garmin, plan, today) {
  if (!cal.items || locked()) return null;
  const c = { planned: 0, exact: 0, loose: 0, missed: 0 };
  const days = new Date(cal.y, cal.m + 1, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const key = iso(cal.y, cal.m, d);
    if (key > today) break;
    const gItems = garmin.get(key) || [];
    const wItems = gItems.filter((i) => i.itemType === "workout");
    const rowsHere = (plan.get(key) || []).filter((r) => !wItems.some((it) => linkedRow(it) === r));
    const planned = [
      ...wItems.map((it) => { const r = linkedRow(it); return { key: `w${it.id}`, wid: idOf(it.workoutId), sport: r ? mapSportType(r).sportTypeKey : null }; }),
      ...rowsHere.map((r) => ({ key: r, wid: idOf(r.WorkoutId), sport: mapSportType(r).sportTypeKey })),
    ];
    const m = matchDay(key, planned, gItems.filter((i) => i.itemType === "activity"), today);
    for (const p of planned) {
      const r = m.byPlan.get(p.key);
      if (key === today && !r) continue; // oggi: c'è ancora tempo
      c.planned++;
      if (r) c[r.status]++;
    }
  }
  return c;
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

/** Apre la Guida alla sezione "Collegare Garmin Connect". */
function showGarminGuide() {
  ctx.showTab("guide");
  document.getElementById("guida-garmin")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Stato del collegamento: pulsante in alto a destra nella barra + riga sotto il titolo del Calendario. */
function renderStatus() {
  const { h } = ctx;
  const btn = $("gc-conn");
  const who = $("gc-who");
  if (!btn || !who) return; // pagina di una versione precedente, ancora in cache durante un aggiornamento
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
    who.textContent = "Per vedere qui il tuo calendario Garmin serve l'estensione per Chrome o Edge: trovi come fare nella Guida.";
    set("off", "Serve l'estensione per Chrome o Edge (da computer): clic per le istruzioni nella Guida.", showGarminGuide,
      dot(), "Collega Garmin");
  } else if (conn.status === "stale") {
    who.textContent = "L'estensione è stata aggiornata: ricarica la pagina per ricollegarti a Garmin.";
    set("warn", "L'estensione è stata aggiornata: clic per ricaricare la pagina.", () => window.location.reload(), dot(), "Ricarica la pagina");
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
  // lo stesso stato per il menu dell'account (cerchio colorato attorno all'iniziale)
  const ACTIONS = {
    login: ["Accedi a Garmin Connect", openGarmin], noext: ["Come collegare Garmin (Guida)", showGarminGuide],
    stale: ["Ricarica la pagina", () => window.location.reload()], error: ["Riprova il collegamento a Garmin", connect],
    unknown: ["Collega Garmin", connect],
  };
  document.dispatchEvent(new CustomEvent("garmin-status", {
    detail: lastGarminStatus = {
      status: conn.status, name: conn.name || "", text: btn.title,
      action: ACTIONS[conn.status] ? { label: ACTIONS[conn.status][0], run: ACTIONS[conn.status][1] } : null,
      open: () => window.open("https://connect.garmin.com/app/calendar", "_blank", "noopener"),
    },
  }));
}

let lastGarminStatus = null;
/** Ultimo stato del collegamento (per chi si mette in ascolto dopo). */
export function garminStatus() {
  return lastGarminStatus;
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

// ------------------------------------------------------------
// Previsto e fatto: quale attività corrisponde a quale allenamento
// ------------------------------------------------------------

const ACT_KEY = "garmin-planner:attivita";
// per ogni attività: con quale allenamento è stata fatta sull'orologio e che sport è (dai dettagli Garmin)
const actInfo = new Map(Object.entries((() => { try { return JSON.parse(localStorage.getItem(ACT_KEY)) || {}; } catch { return {}; } })()));
let actLoading = false;

export function sportOfType(k) {
  const t = String(k ?? "").toLowerCase();
  if (!t) return null;
  if (/swim/.test(t)) return "swimming";
  if (/cycl|bik|ride|spin/.test(t)) return "cycling";
  if (/run|treadmill|track/.test(t)) return "running";
  return t;
}

/** Legge (una volta sola per attività) a quale allenamento è legata ogni attività del mese. */
async function enrichActivities() {
  if (actLoading || !cal.items || conn.status !== "ok") return;
  const todo = cal.items.filter((i) => i.itemType === "activity" && !actInfo.has(idOf(i.id)));
  if (!todo.length) return;
  actLoading = true;
  try {
    for (const a of todo) {
      try {
        const d = await call("getActivity", { activityId: a.id });
        actInfo.set(idOf(a.id), { wid: idOf(d?.metadataDTO?.associatedWorkoutId), sport: sportOfType(d?.activityTypeDTO?.typeKey) });
      } catch (e) {
        if (e.login) break; // non più collegati: si riprova la prossima volta
      }
    }
    try { localStorage.setItem(ACT_KEY, JSON.stringify(Object.fromEntries([...actInfo].slice(-800)))); } catch { /* pieno */ }
  } finally {
    actLoading = false;
    renderCalendar();
    renderSide();
  }
}

/**
 * Per un giorno: a ogni allenamento previsto la sua attività.
 *   exact  = fatta con quell'allenamento sull'orologio
 *   loose  = attività dello stesso sport, lo stesso giorno (allenamento non avviato dall'orologio)
 *   missed = giorno passato e nessuna attività
 * planned: [{ key, wid, sport }]; acts: elementi «activity» del calendario.
 * Ritorna { byPlan: Map(key -> { status, act }), byAct: Map(actId -> { key, status }) }.
 */
export function matchDay(dateKey, planned, acts, today, info = actInfo) {
  const byPlan = new Map();
  const byAct = new Map();
  const used = new Set();
  for (const p of planned) {
    if (!p.wid) continue;
    const a = acts.find((x) => !used.has(idOf(x.id)) && info.get(idOf(x.id))?.wid === p.wid);
    if (a) { used.add(idOf(a.id)); byPlan.set(p.key, { status: "exact", act: a }); byAct.set(idOf(a.id), { key: p.key, status: "exact" }); }
  }
  for (const p of planned) {
    if (byPlan.has(p.key) || dateKey > today) continue;
    const a = acts.find((x) => {
      if (used.has(idOf(x.id))) return false;
      const s = info.get(idOf(x.id))?.sport;
      return !s || !p.sport || s === p.sport;
    });
    if (a) { used.add(idOf(a.id)); byPlan.set(p.key, { status: "loose", act: a }); byAct.set(idOf(a.id), { key: p.key, status: "loose" }); }
    else if (dateKey < today) byPlan.set(p.key, { status: "missed", act: null });
  }
  return { byPlan, byAct };
}

const DONE_TEXT = {
  exact: (a) => `Fatto: «${a.title}»${activityText(a) ? `, ${activityText(a)}` : ""} (con l'allenamento sull'orologio)`,
  loose: (a) => `Fatto lo stesso giorno: «${a.title}»${activityText(a) ? `, ${activityText(a)}` : ""} (senza avviare l'allenamento sull'orologio)`,
  missed: () => "Non risulta fatto: quel giorno non c'è un'attività",
};
const DONE_MARK = { exact: "✓", loose: "✓", missed: "✗" };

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
  grid.style.setProperty("--weeks", String(cells / 7)); // per dividere l'altezza tra le settimane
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
    // cosa era previsto quel giorno (allenamenti su Garmin e del piano) e quale attività gli corrisponde
    const wItems = gItems.filter((i) => i.itemType === "workout");
    const rowsHere = (plan.get(key) || []).filter((r) => !wItems.some((it) => linkedRow(it) === r));
    const planned = locked() ? [] : [
      ...wItems.map((it) => { const r = linkedRow(it); return { key: `w${it.id}`, wid: idOf(it.workoutId), sport: it.sportTypeKey ? sportOfType(it.sportTypeKey) : r ? mapSportType(r).sportTypeKey : null, title: it.title }; }),
      ...rowsHere.map((r) => ({ key: r, wid: idOf(r.WorkoutId), sport: mapSportType(r).sportTypeKey, title: r.Description })),
    ];
    const match = matchDay(key, planned, gItems.filter((i) => i.itemType === "activity"), today);
    const doneOf = (k) => match.byPlan.get(k);
    for (const it of gItems.filter((i) => i.itemType === "activity")) {
      const m = match.byAct.get(idOf(it.id));
      const forTitle = m ? planned.find((p) => p.key === m.key)?.title : null;
      cell.append(h("button", {
        type: "button", class: `gc-item activity${m ? ` matched ${m.status}` : ""}${isSel(it) ? " sel" : ""}`,
        title: `${it.title}${activityText(it) ? `\n${activityText(it)}` : ""}${forTitle ? `\n${m.status === "exact" ? "Fatta con l'allenamento" : "Corrisponde a"} «${forTitle}»` : ""}`,
        onclick: () => pick({ kind: "garmin", item: it }),
        oncontextmenu: (e) => calMenu(e, { kind: "garmin", item: it }),
      }, h("span", { class: "gc-tick", "aria-hidden": "true" }, "✓"), it.title));
    }
    for (const it of gItems.filter((i) => i.itemType === "workout")) {
      const row = linkedRow(it);
      if (row) shownRows.add(row);
      const changed = row && rowGarminState(row) === "changed";
      const done = doneOf(`w${it.id}`);
      cell.append(h("button", {
        type: "button", class: `gc-item workout${row ? " mine" : ""}${changed ? " changed" : ""}${it.pending ? " pending" : ""}${done ? ` done-${done.status}` : ""}${isSel(it) ? " sel" : ""}`,
        title: `${it.title}\nProgrammato su Garmin${row ? ", dal tuo piano" : ""}${changed ? " (modificato: da aggiornare)" : ""}${done ? `\n${DONE_TEXT[done.status](done.act)}` : ""}\nTrascinalo su un altro giorno per spostarlo`,
        onclick: () => pick({ kind: "garmin", item: it }),
        onpointerdown: (e) => calPress(e, { kind: "garmin", item: it }),
        oncontextmenu: (e) => calMenu(e, { kind: "garmin", item: it }),
      }, done ? h("span", { class: `gc-done ${done.status}`, "aria-hidden": "true" }, DONE_MARK[done.status]) : "", it.title));
    }
    for (const row of plan.get(key) || []) {
      if (shownRows.has(row)) continue;
      // se il calendario Garmin del mese è caricato e l'allenamento non c'è, va (ri)pianificato
      const st = rowGarminState(row);
      const missing = Boolean(cal.items) && !out && (st === "ok" || st === "unknown");
      const done = cal.items ? doneOf(row) : null;
      cell.append(h("button", {
        type: "button", class: `gc-item plan ${missing ? "unscheduled" : st}${done ? ` done-${done.status}` : ""}${selected?.row === row ? " sel" : ""}`,
        title: `${row.Description || "(senza nome)"}\nDal piano: ${missing ? "non è nel calendario Garmin" : STATE_TEXT[st]}${done ? `\n${DONE_TEXT[done.status](done.act)}` : ""}\nTrascinalo su un altro giorno per cambiare la data`,
        onclick: () => pick({ kind: "plan", row }),
        onpointerdown: (e) => calPress(e, { kind: "plan", row }),
        oncontextmenu: (e) => calMenu(e, { kind: "plan", row }),
      }, done ? h("span", { class: `gc-done ${done.status}`, "aria-hidden": "true" }, DONE_MARK[done.status]) : "", String(row.Description || "(senza nome)")));
    }
    grid.append(cell);
  }

  monthDone = countMonth(garmin, plan, today);
  $("gc-cal-note").textContent = conn.status !== "ok"
    ? "Senza collegamento vedi solo gli allenamenti del piano (trascinali per cambiare data)."
    : cal.loading ? "Carico il calendario Garmin…" : cal.error || "";
}

// ------------------------------------------------------------
// Menu del tasto destro sugli elementi del calendario
// ------------------------------------------------------------

function calMenu(e, sel) {
  e.preventDefault();
  if (cdrag) return;
  selected = sel;
  // evidenzia senza ridisegnare il calendario (ridisegnarlo farebbe scorrere e chiudere il menu)
  for (const el of document.querySelectorAll("#gc-grid .gc-item.sel")) el.classList.remove("sel");
  e.currentTarget?.classList.add("sel");
  const online = conn.status === "ok" && !busy;
  const offlineHint = conn.status === "ok" ? "" : "serve Garmin collegato";
  const items = [{ label: "Dettagli", action: () => pick(sel) }];

  if (sel.kind === "garmin" && sel.item.itemType === "activity") {
    items.push({ label: "Apri su Garmin Connect", action: () => window.open(`https://connect.garmin.com/modern/activity/${sel.item.id}`, "_blank", "noopener") });
  } else if (sel.kind === "garmin") {
    const it = sel.item;
    const row = linkedRow(it);
    const changed = row && rowGarminState(row) === "changed";
    if (row) items.push({ label: "Apri nel piano", action: () => openInPlan(row) });
    else items.push({ label: "Copia nel piano", hint: offlineHint, disabled: !online, action: () => importFromGarmin(it) });
    if (changed) items.push({ label: "Aggiorna su Garmin", hint: offlineHint, disabled: !online, action: () => uploadRows([row], "Aggiornamento") });
    else if (row && rowGarminState(row) === "unknown") items.push({ label: "Ricarica su Garmin", hint: offlineHint || "sostituisce quello su Garmin", disabled: !online, action: () => uploadRows([row], "Aggiornamento") });
    items.push({ label: "Apri su Garmin Connect", action: () => window.open(`https://connect.garmin.com/modern/workout/${idOf(it.workoutId)}`, "_blank", "noopener") });
    items.push("-");
    items.push({ label: "Togli dal calendario", hint: offlineHint || "resta su Garmin", disabled: !online, action: () => unscheduleItem(it) });
    items.push({ label: "Elimina da Garmin Connect", hint: offlineHint, disabled: !online, danger: true, action: () => deleteItem(it) });
    if (row) items.push({ label: "Elimina dal piano", danger: true, action: () => removeFromPlan(row) });
  } else {
    const row = sel.row;
    const st = rowGarminState(row);
    const missing = Boolean(cal.items) && (st === "ok" || st === "unknown");
    items.push({ label: "Apri nel piano", action: () => openInPlan(row) });
    if (st === "invalid") items.push({ label: "Ha errori: correggilo nel piano", disabled: true, action: () => {} });
    else if (st === "export") items.push({ label: "Esporta Excel per l'atleta", action: () => ctx.exportExcel() });
    else if (st !== "ok" || missing) {
      items.push({ label: missing ? "Ripianifica su Garmin" : st === "changed" ? "Aggiorna su Garmin" : "Carica e pianifica su Garmin",
        hint: offlineHint, disabled: !online, action: () => uploadRows([row], "Caricamento") });
    }
    items.push({ label: "Duplica nello stesso giorno", action: () => { ctx.duplicateRow(row); renderAll(); } });
    items.push("-");
    items.push({ label: "Elimina dal piano", hint: isBlank(row.WorkoutId) ? "" : "su Garmin resta", danger: true, action: () => removeFromPlan(row) });
  }
  openMenu(e, items);
}

async function importFromGarmin(item) {
  try {
    const w = await call("getWorkout", { workoutId: idOf(item.workoutId) });
    importWorkout(w, item);
  } catch (err) {
    ctx.toast(`Non riesco a leggere l'allenamento da Garmin: ${err.message}`);
  }
}

async function removeFromPlan(row) {
  const name = isBlank(row.Description) ? "questo allenamento" : `«${row.Description}»`;
  const ok = await confirmDialog({
    title: "Eliminare dal piano?",
    text: [`${name} viene tolto dal piano.`, isBlank(row.WorkoutId) ? "" : "Su Garmin Connect resta: per toglierlo anche da lì usa «Elimina da Garmin Connect»."],
    ok: "Elimina dal piano", danger: true,
  });
  if (!ok) return;
  if (selected?.row === row) selected = null;
  ctx.deleteRow(row);
  renderAll();
  ctx.toast("Eliminato dal piano.");
}

const isSel = (it) => selected?.kind === "garmin" && selected.item.id === it.id && selected.item.itemType === it.itemType;

function pick(sel) {
  if (calSuppressClick) return;
  selected = sel;
  renderCalendar();
  renderSide();
  showDetail(sel);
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

  // --- piano di un altro atleta: niente caricamento ---
  if (locked()) {
    side.append(h("div", { class: "gc-card" },
      h("h3", {}, `Piano di ${lockedWho()}`),
      h("p", { class: "muted" }, "Lo stai preparando per un atleta: nel calendario vedi le sue date accanto ai tuoi allenamenti Garmin, ma non si carica sul tuo account."),
      h("button", { type: "button", class: "btn primary", onclick: () => ctx.exportExcel() }, "Esporta Excel per l'atleta"),
      h("button", { type: "button", class: "btn", onclick: () => ctx.sendToAthlete() }, "Invia all'allievo")));
    side.append(h("p", { class: "muted gc-hint" }, "Trascina gli allenamenti del piano per cambiarne la data; tasto destro per eliminarli o duplicarli."));
    return;
  }

  // --- previsto e fatto nel mese mostrato ---
  if (monthDone?.planned) {
    const md = monthDone;
    const monthName = new Date(cal.y, cal.m, 1).toLocaleDateString("it-IT", { month: "long" });
    side.append(h("div", { class: "gc-card gc-done-card" },
      h("h3", {}, `Fatto a ${monthName}`),
      h("p", { class: "gc-done-big" }, `${md.exact + md.loose} su ${md.planned}`),
      h("ul", { class: "gc-done-list" },
        h("li", {}, h("span", { class: "gc-done exact" }, "✓"), ` ${md.exact} con l'allenamento sull'orologio`),
        md.loose ? h("li", {}, h("span", { class: "gc-done loose" }, "✓"), ` ${md.loose} fatti lo stesso giorno, senza avviarlo sull'orologio`) : "",
        md.missed ? h("li", {}, h("span", { class: "gc-done missed" }, "✗"), ` ${md.missed} non fatti`) : ""),
      actLoading ? h("p", { class: "muted" }, "Controllo le attività del mese…") : ""));
  }

  // --- riepilogo del piano ---
  const { up, counts, todo, removed } = planTodo();
  const from = ctx.state.fromCoach;
  const sync = h("div", { class: "gc-card" }, h("h3", {}, "Il tuo piano su Garmin"), from ? h("p", { class: "muted" }, `Piano mandato da ${from.coach || "il tuo allenatore"}.`) : null);
  if (!up.length && !removed.length) {
    sync.append(h("p", { class: "muted" }, "Nel piano non ci sono allenamenti con data da oggi in poi."));
  } else {
    sync.append(h("ul", { class: "gc-counts" },
      h("li", {}, h("b", {}, String(up.length)), " da oggi in poi"),
      h("li", {}, h("b", {}, String(counts.ok)), " già in calendario"),
      counts.todo ? h("li", {}, h("b", {}, String(counts.todo)), " da caricare") : null,
      counts.changed ? h("li", { class: "warn" }, h("b", {}, String(counts.changed)), " modificati, da aggiornare") : null,
      removed.length ? h("li", { class: "warn" }, h("b", {}, String(removed.length)), removed.length === 1 ? " tolto dall'allenatore, da eliminare" : " tolti dall'allenatore, da eliminare") : null,
      counts.invalid ? h("li", { class: "bad" }, h("b", {}, String(counts.invalid)), " con errori (saltati)") : null));
    sync.append(h("button", {
      type: "button", class: "btn primary", disabled: !canAct || !(todo.length + removed.length),
      onclick: () => syncPlan(),
    }, todo.length ? `Carica e pianifica ${todo.length}` : removed.length ? `Elimina da Garmin ${removed.length}` : "Tutto già su Garmin"));
  }
  if (busy) sync.append(h("p", { class: "gc-busy", id: "gc-busy", "aria-live": "polite" }, busyLabel));
  side.append(sync);

  side.append(h("p", { class: "muted gc-hint" },
    "Clicca un allenamento o un'attività nel calendario per vederne i dettagli, trascinalo per spostarlo, tasto destro per eliminarlo, toglierlo dal calendario o duplicarlo."));
}

/** Un allenamento che c'è su Garmin ma non nel piano diventa una riga del piano (testo DSL). */
function importWorkout(workout, item) {
  const sport = workout?.sportType?.sportTypeKey || "running";
  const title = String(workout?.workoutName || item.title || "Allenamento");
  const m = /^W(\d+)S(\d+)\s*-\s*/i.exec(title);
  const row = {};
  for (const c of ["Week", "Date", "Session", "Sport", "Description", "Steps", "WorkoutId", "WorkoutScheduleId", "ScheduledDate"]) row[c] = "";
  Object.assign(row, {
    Week: m ? Number(m[1]) : "", Session: m ? Number(m[2]) : "",
    Date: item.date, Sport: ["running", "cycling", "swimming"].includes(sport) ? sport : "running",
    Description: m ? title.slice(m[0].length) : title,
    Steps: garminToDsl(workout),
    WorkoutId: idOf(item.workoutId), WorkoutScheduleId: idOf(item.id), ScheduledDate: item.date,
  });
  const bad = workoutProblems(row, ctx.state.params).length > 0;
  if (!bad) row._gcHash = workoutHash(garminJson(row)); // è la stessa versione che c'è su Garmin
  ctx.state.workouts.push(row);
  ctx.persist();
  openInPlan(row);
  ctx.toast(bad ? "Importato nel piano: controlla gli step segnati in rosso." : "Importato nel piano.");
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
  if (st === "export") {
    note.textContent = `Piano di ${lockedWho()}: solo da esportare`;
    note.className = "gc-row-state export";
    btn.textContent = "Esporta Excel";
    btn.disabled = false;
    btn.title = lockedText();
    btn.dataset.export = "1";
    return;
  }
  delete btn.dataset.export;
  note.textContent = conn.status === "ok" || st !== "new" ? STATE_TEXT[st] : "";
  note.className = `gc-row-state ${st}`;
  const label = { new: isBlank(row.Date) ? "Carica su Garmin" : "Carica e pianifica", changed: "Aggiorna su Garmin", unknown: "Ricarica su Garmin",
    unscheduled: "Metti in calendario", library: "Su Garmin", ok: "Su Garmin", invalid: "Carica su Garmin" }[st];
  btn.textContent = label;
  btn.disabled = busy || st === "ok" || st === "library" || st === "invalid";
  btn.title = conn.status === "ok" ? "" : "Collega Garmin Connect (in alto a destra)";
}

async function editorUpload() {
  const row = ctx.state.workouts[ctx.state.selected];
  if (!row) return;
  if (locked()) { ctx.exportExcel(); return; }
  if (conn.status !== "ok") {
    if (conn.status === "noext") showGarminGuide(); // come installare l'estensione
    else ctx.showTab("calendario"); // si collega da solo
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
  initDetail({
    h: ctx.h, state: ctx.state, conn, call, linkedRow, uploadRows, unscheduleItem, deleteItem, openInPlan, importWorkout,
    rowState: rowGarminState, stateText: (st) => STATE_TEXT[st], planWorkout: garminJson, share: ctx.shareActivity,
  });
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

// ------------------------------------------------------------
// Allievi: persone con cui sei collegato su Garmin
// ------------------------------------------------------------

export const COACH_VERSION = "1.3.0";

/** true se la versione dell'estensione è almeno `min`. */
export function extAtLeast(min, v = conn.version) {
  const a = String(v || "0").split(".").map(Number);
  const b = String(min).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
}

/** Stato del collegamento a Garmin, per la scheda Allievi. */
export const garminConn = () => conn;

let connCache = null;
/**
 * Le persone con cui sei collegato su Garmin: [{ id, name, location }].
 * null se non si può (estensione assente o vecchia, Garmin non collegato).
 */
export async function listConnections(force = false) {
  if (conn.status !== "ok" || !extAtLeast(COACH_VERSION)) return null;
  if (connCache && !force) return connCache;
  try {
    const d = await call("connections", {}, 20000);
    connCache = (d?.userConnections || [])
      .filter((c) => c.displayName)
      .map((c) => ({ id: String(c.displayName), name: c.fullName || c.displayName, location: c.location || "" }))
      .sort((a, b) => a.name.localeCompare(b.name, "it"));
    return connCache;
  } catch {
    return null;
  }
}

/** Attività di un'altra persona visibili a te (le più recenti per prime). */
export async function userActivities(user, limit = 60) {
  const d = await call("userActivities", { user, start: 0, limit });
  return d?.activityList || [];
}
