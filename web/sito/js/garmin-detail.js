/*
 * Finestra di dettaglio del Calendario:
 *   - allenamento (programmato su Garmin o solo nel piano): profilo, step, azioni, "Importa nel piano";
 *   - attività fatta: riepilogo, confronto con l'allenamento (giro per giro), giri, grafici, mappa.
 * I dati arrivano da Garmin Connect tramite l'estensione (operazioni di sola lettura, versione 1.1+).
 */
import { describeDuration, describeTarget, STEP_LABELS, formatSeconds } from "./dsl.js";
import { segments, drawProfile, totals, fmtDuration, fmtKm } from "./profile.js";
import { executedSteps, chartTargets, speedText, offText, seriesStats, rangeText, findPauses, distanceFromSpeed, splitByDistance, againstTarget, smoothAt } from "./garmin-data.js";

const $ = (id) => document.getElementById(id);
const SPORT_NAMES = {
  running: "Corsa", cycling: "Bici", swimming: "Nuoto", strength_training: "Forza", cardio_training: "Cardio",
  walking: "Camminata", hiking: "Escursione", trail_running: "Trail", treadmill_running: "Tapis roulant",
  indoor_cycling: "Bici indoor", lap_swimming: "Nuoto in piscina", open_water_swimming: "Nuoto in acque libere",
};
const MIN_VERSION = "1.1.0";

let api = null; // funzioni e stato passati da garmin-panel.js
let h = null;
let openToken = 0;

const newer = (a, b) => {
  const pa = String(a || "0").split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return true;
};

function longDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  if (!m) return s || "";
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// ------------------------------------------------------------
// Finestra
// ------------------------------------------------------------

export function initDetail(context) {
  api = context;
  h = context.h;
  const dlg = $("gc-detail");
  if (!dlg) return; // pagina del report condiviso: niente finestra
  $("gc-detail-close").addEventListener("click", () => dlg.close());
  $("gc-detail-back").addEventListener("click", () => dlg.close());
  // l'attività è una pagina: anche «indietro» del browser la chiude e torna dov'eri
  window.addEventListener("popstate", () => { if (dlg.open && dlg.classList.contains("wide")) dlg.close(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // clic fuori dal riquadro
  dlg.addEventListener("close", () => {
    openToken++;
    $("gc-detail-body").replaceChildren();
    if (history.state?.gpDetail) history.back(); // chiusa con un pulsante o con Esc: si toglie il passo aggiunto all'apertura
  });
}

function open(kicker, title, meta, wide = false) {
  $("gc-detail-kicker").textContent = kicker;
  $("gc-detail-title").textContent = title;
  $("gc-detail-meta").textContent = meta;
  $("gc-detail-actions")?.replaceChildren();
  $("gc-detail-body").replaceChildren(h("p", { class: "muted gc-loading" }, "Carico da Garmin Connect…"));
  const dlg = $("gc-detail");
  dlg.classList.toggle("wide", wide); // un'attività fatta è una pagina a tutto schermo
  if (wide && !history.state?.gpDetail) history.pushState({ gpDetail: true }, "");
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  return ++openToken;
}

const body = () => $("gc-detail-body");
const stillOpen = (token) => token === openToken && $("gc-detail").open;

function needsUpdate() {
  if (api.conn.status !== "ok") return "Collega Garmin Connect (in alto a destra) per vedere i dettagli.";
  if (!newer(api.conn.version, MIN_VERSION)) {
    return "Per vedere i dettagli serve l'estensione aggiornata (versione 1.1). Apri chrome://extensions e clicca "
      + "«Ricarica» sotto Garmin Planner; se l'avevi installata dallo zip, scarica di nuovo lo zip dalla Guida.";
  }
  return null;
}

function errorBox(msg) {
  // gli indirizzi chrome:// diventano pulsanti che li copiano (un sito non può aprirli)
  const parts = String(msg).split(/(chrome:\/\/extensions)/);
  return h("p", { class: "gc-error" }, parts.map((t) => (t === "chrome://extensions"
    ? h("button", { type: "button", class: "copy-addr", "data-copy": t, title: "Clic per copiare l'indirizzo" }, t) : t)));
}

/** Apre il dettaglio di un elemento del calendario: { kind: "garmin", item } oppure { kind: "plan", row }. */
export function showDetail(sel) {
  if (sel.kind === "plan") return showPlanRow(sel.row);
  if (sel.item.itemType === "activity") return showActivity(sel.item);
  return showGarminWorkout(sel.item);
}

// ------------------------------------------------------------
// Allenamento: profilo + step
// ------------------------------------------------------------

/** Completa i campi che a volte mancano negli allenamenti creati su Garmin. */
function normalize(workout) {
  const fix = (steps) => {
    for (const st of steps || []) {
      if (st.type === "RepeatGroupDTO") { fix(st.workoutSteps); continue; }
      st.stepType = st.stepType || { stepTypeKey: "interval" };
      st.endCondition = st.endCondition || { conditionTypeKey: "lap.button" };
      st.targetType = st.targetType || { workoutTargetTypeKey: "no.target" };
    }
  };
  for (const seg of workout.workoutSegments || []) fix(seg.workoutSteps);
  workout.sportType = workout.sportType || { sportTypeKey: "running" };
  return workout;
}

function durationText(st) {
  const k = st.endCondition.conditionTypeKey;
  if (k === "time" || k === "distance" || k === "lap.button") return describeDuration(st);
  return k;
}

function stepTable(steps, sport) {
  const rows = [];
  const walk = (list, depth) => {
    for (const st of list) {
      if (st.type === "RepeatGroupDTO") {
        const tr = h("tr", { class: "repeat" }, h("td", { colspan: "4" },
          `Ripeti ${st.numberOfIterations}×${st.skipLastRestStep ? ", senza l'ultimo recupero" : ""}`));
        tr.style.setProperty("--depth", depth);
        rows.push(tr);
        walk(st.workoutSteps, depth + 1);
        continue;
      }
      const key = st.stepType.stepTypeKey;
      const note = String(st.description || "").trim();
      const tr = h("tr", { class: `st ${key}` },
        h("td", {}, h("span", { class: "dot" }), STEP_LABELS[key] || key),
        h("td", {}, durationText(st)),
        h("td", {}, describeTarget(st, sport)),
        h("td", { class: "muted" }, /^[a-zàèéìòù]+\s*:/i.test(note) ? "" : note));
      tr.style.setProperty("--depth", depth);
      rows.push(tr);
    }
  };
  walk(steps, 0);
  return h("table", { class: "steps-table gc-steps-ro" },
    h("thead", {}, h("tr", {}, h("th", {}, "Step"), h("th", {}, "Durata"), h("th", {}, "Obiettivo"), h("th", {}, "Nota"))),
    h("tbody", {}, rows));
}

function workoutView(workout) {
  const w = normalize(workout);
  const sport = w.sportType.sportTypeKey;
  const segs = segments(w, api.state.params);
  const t = totals(segs);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "profile-chart");
  const ticks = h("div", { class: "ticks", "aria-hidden": "true" });
  drawProfile(svg, ticks, segs, null);
  return h("div", { class: "gc-workout" },
    h("dl", { class: "stats" },
      h("div", {}, h("dt", {}, "Durata stimata"), h("dd", {}, `${t.estimated ? "~" : ""}${fmtDuration(t.seconds)}`)),
      h("div", {}, h("dt", {}, "Distanza stimata"), h("dd", {}, `~${fmtKm(t.meters)}`)),
      h("div", {}, h("dt", {}, "Step"), h("dd", {}, String(segs.length)))),
    h("figure", { class: "graph" }, svg, ticks),
    stepTable(w.workoutSegments?.[0]?.workoutSteps || [], sport));
}

function actions(...buttons) {
  return h("div", { class: "gc-actions gc-detail-actions" }, buttons.filter(Boolean));
}

/** Mette i pulsanti in alto, nella testata del dettaglio (accanto a «Chiudi»), e li restituisce. */
function headActions(...buttons) {
  const box = $("gc-detail-actions");
  box.replaceChildren(...buttons.filter(Boolean));
  return box;
}

const btn = (label, onclick, cls = "ghost") => h("button", { type: "button", class: `btn small ${cls}`, onclick }, label);

async function showGarminWorkout(item) {
  const row = api.linkedRow(item);
  const token = open(row ? "Programmato su Garmin, dal tuo piano" : "Programmato su Garmin", item.title,
    `${longDate(item.date)}${SPORT_NAMES[item.sportTypeKey] ? `, ${SPORT_NAMES[item.sportTypeKey]}` : ""}`);
  const st = row ? api.rowState(row) : null;
  const close = () => $("gc-detail").close();
  const acts = headActions(
    row && (st === "changed" || st === "unscheduled" || st === "unknown")
      ? btn(st === "changed" ? "Aggiorna su Garmin" : st === "unknown" ? "Ricarica su Garmin" : "Sposta alla data del piano", () => { close(); api.uploadRows([row], "Aggiornamento"); }, "primary") : null,
    row ? btn("Apri nel piano", () => { close(); api.openInPlan(row); }) : null,
    btn("Togli dal calendario", () => { close(); api.unscheduleItem(item); }),
    btn("Elimina da Garmin", async () => { if (await api.deleteItem(item)) close(); }, "ghost danger"));
  const problem = needsUpdate();
  if (problem) { body().replaceChildren(errorBox(problem)); return; }
  try {
    const workout = await api.call("getWorkout", { workoutId: item.workoutId });
    if (!stillOpen(token)) return;
    const extra = [];
    if (row && st === "changed") extra.push(h("p", { class: "gc-state changed" }, "Nel piano l'hai modificato dopo averlo caricato: questa è la versione su Garmin."));
    if (row && String(row.Date) !== item.date) extra.push(h("p", { class: "gc-state unscheduled" }, `Nel piano è il ${longDate(row.Date)}.`));
    if (!row) {
      acts.prepend(btn("Importa nel piano", () => { close(); api.importWorkout(workout, item); }, "primary"));
    }
    body().replaceChildren(...extra, workoutView(workout));
  } catch (e) {
    if (stillOpen(token)) body().replaceChildren(errorBox(e.message));
  }
}

const st0 = (row) => api.rowState(row);
function showPlanRow(row) {
  open(st0(row) === "export" ? "Dal piano dell'atleta" : "Dal tuo piano", String(row.Description || "(senza nome)"), longDate(row.Date));
  const st = api.rowState(row);
  const close = () => $("gc-detail").close();
  headActions(
    st !== "ok" && st !== "invalid" && st !== "export" && api.conn.status === "ok"
      ? btn(st === "changed" ? "Aggiorna su Garmin" : "Carica e pianifica", () => { close(); api.uploadRows([row], "Caricamento"); }, "primary") : null,
    btn("Apri nel piano", () => { close(); api.openInPlan(row); }));
  let workout = null;
  try { workout = api.planWorkout(row); } catch { workout = null; }
  body().replaceChildren(
    h("p", { class: `gc-state ${st}` }, api.stateText(st)),
    workout ? workoutView(workout) : errorBox("L'allenamento ha errori: aprilo nel piano per correggerlo."));
}

// ------------------------------------------------------------
// Attività fatta
// ------------------------------------------------------------

async function showActivity(item) {
  const token = open("Attività fatta", item.title, longDate(item.date), true);
  const link = h("a", { class: "btn small ghost", href: `https://connect.garmin.com/modern/activity/${item.id}`, target: "_blank", rel: "noopener" }, "Apri su Garmin Connect");
  headActions(link);
  const problem = needsUpdate();
  if (problem) { body().replaceChildren(errorBox(problem)); return; }
  try {
    const [act, splits, details] = await Promise.all([
      api.call("getActivity", { activityId: item.id }),
      api.call("getActivitySplits", { activityId: item.id }).catch(() => null),
      api.call("getActivityDetails", { activityId: item.id }).catch(() => null),
    ]);
    if (!stillOpen(token)) return;
    const data = activityData(item, act, splits, details);
    $("gc-detail-meta").textContent = reportMeta(data);
    const share = api.share ? btn("Condividi", () => api.share(data), "primary") : null;
    headActions(share, link);
    const report = renderReport(body(), data, { alive: () => stillOpen(token), mapId: "gc-map" });

    if (data.wid) {
      try {
        data.workout = normalize(await api.call("getWorkout", { workoutId: data.wid }));
        if (!stillOpen(token)) return;
        $("gc-compare")?.replaceWith(compareView(data.laps, data.workout, data.sportBase, data.wid));
        report.setTargets(chartTargets(data.laps, data.workout, data.sportBase));
      } catch (e) {
        if (stillOpen(token)) $("gc-compare")?.replaceWith(h("section", { class: "gc-sec gc-half" }, h("h3", {}, "Confronto con l'allenamento"),
          h("p", { class: "muted" }, e.status === 404 ? "L'allenamento associato non è più su Garmin." : e.message)));
      }
    }
  } catch (e) {
    if (stillOpen(token)) body().replaceChildren(errorBox(e.message));
  }
}

/**
 * Attività di un allievo (scheda «Allievi»): stesso dettaglio delle tue, confrontata con
 * l'allenamento del piano che gli hai preparato (workout), se c'è.
 */
export async function showAthleteActivity(item, workout, who) {
  const token = open(who ? `Attività di ${who}` : "Attività", item.title, longDate(item.date), true);
  const link = h("a", { class: "btn small ghost", href: `https://connect.garmin.com/modern/activity/${item.id}`, target: "_blank", rel: "noopener" }, "Apri su Garmin Connect");
  headActions(link);
  try {
    const [act, splits, details] = await Promise.all([
      api.call("getActivity", { activityId: item.id }),
      api.call("getActivitySplits", { activityId: item.id }).catch(() => null),
      api.call("getActivityDetails", { activityId: item.id }).catch(() => null),
    ]);
    if (!stillOpen(token)) return;
    const data = activityData(item, act, splits, details);
    data.wid = null;
    data.workout = workout ? normalize(workout) : null;
    $("gc-detail-meta").textContent = reportMeta(data);
    renderReport(body(), data, { alive: () => stillOpen(token), mapId: "gc-map", readOnly: true });
  } catch (e) {
    if (stillOpen(token)) body().replaceChildren(errorBox(e.status === 403 || e.status === 404
      ? "Garmin non ti fa vedere questa attività: l'atleta deve renderla visibile ai follower."
      : e.message));
  }
}

// ------------------------------------------------------------
// Report di un'attività: lo stesso per la finestra e per la pagina condivisa
// ------------------------------------------------------------

/** I dati di un'attività come li usa il report. */
function activityData(item, act, splits, details) {
  const sport = act?.activityTypeDTO?.typeKey || "running";
  return {
    v: 1,
    title: item.title || act?.activityName || "Attività",
    date: item.date,
    sport,
    sportBase: /cycl|bik/.test(sport) ? "cycling" : /swim/.test(sport) ? "swimming" : "running",
    location: act?.locationName || "",
    summary: act?.summaryDTO || {},
    laps: splits?.lapDTOs || [],
    details: details?.activityDetailMetrics?.length ? details : null,
    poly: details?.geoPolylineDTO?.polyline?.filter((p) => p.lat && p.lon) || [],
    wid: act?.metadataDTO?.associatedWorkoutId || null,
    workout: null,
  };
}

export const reportMeta = (d) => `${longDate(d.date)}${SPORT_NAMES[d.sport] ? `, ${SPORT_NAMES[d.sport]}` : ""}${d.location ? `, ${d.location}` : ""}`;

/**
 * Disegna il report di un'attività in `container`.
 * opts: { alive() -> bool, mapId, actions: [pulsanti], prefKey, only: [id parametri], shown: [id] , h }
 */
export function renderReport(container, data, opts = {}) {
  if (opts.h) h = opts.h;
  const inc = data.include || { compare: true, laps: true, charts: true, map: true };
  const compare = inc.compare && (data.wid || data.workout)
    ? (data.workout
      ? compareView(data.laps, data.workout, data.sportBase, data.wid, opts.readOnly)
      : h("section", { class: "gc-sec gc-half", id: "gc-compare" }, h("p", { class: "muted" }, "Carico l'allenamento associato…")))
    : null;
  const laps = inc.laps && data.laps?.length ? lapsView(data.laps, data.sportBase) : null;
  const poly = inc.map ? data.poly || [] : [];
  const track = poly.length > 1 ? mapTrack() : null;
  const charts = inc.charts && data.details ? chartsView(data.details, data.sportBase, track, { prefKey: opts.prefKey, only: data.metrics, shown: data.shown, summary: data.summary, targets: data.workout ? chartTargets(data.laps, data.workout, data.sportBase) : [] }) : null;
  const mapId = opts.mapId || "gc-map";
  const mapSec = poly.length > 1 ? h("section", { class: "gc-sec gc-map-sec" }, h("h3", {}, "Percorso"), h("div", { class: "gc-map", id: mapId })) : null;
  const parts = [summaryView(data.summary || {}, data.sportBase)];
  // con grafici e mappa: due colonne indipendenti (sugli schermi stretti una sola), così non restano buchi
  if (charts && mapSec) {
    parts.push(h("div", { class: "gc-cols" },
      h("div", { class: "gc-col" }, compare, charts),
      h("div", { class: "gc-col gc-col-side" }, h("div", { class: "gc-col-fill" }, laps, mapSec))));
  } else parts.push(...[compare, laps, charts, mapSec].filter(Boolean));
  const acts = (opts.actions || []).filter(Boolean);
  if (acts.length) parts.push(actions(...acts));
  container.replaceChildren(...parts);
  if (poly.length > 1) drawMap(poly, 0, track, { mapId, alive: opts.alive || (() => true) });
  return { setTargets: (t) => charts?.setTargets?.(t) }; // l'allenamento associato arriva dopo i grafici
}

/** Parametri dei grafici disponibili in un'attività: [{ id, name }]. */
export function availableMetrics(details, sport) {
  if (!details) return [];
  const idx = {};
  for (const d of details.metricDescriptors || []) idx[d.key] = d.metricsIndex;
  return metricDefs(sport).filter((m) => {
    const k = idx[m.key] !== undefined ? m.key : (m.alt && idx[m.alt] !== undefined ? m.alt : null);
    if (!k) return false;
    return details.activityDetailMetrics.filter((r) => r.metrics[idx[k]] !== null && r.metrics[idx[k]] !== undefined).length >= 5;
  }).map((m) => ({ id: m.id, name: m.name, def: m.def }));
}

/** Parametri dei grafici che stai guardando adesso. */
export function shownMetrics() {
  try { return JSON.parse(localStorage.getItem(CHART_PREF_KEY) || "null") || []; } catch { return []; }
}

const R = 6371000;
const dist = (a, b) => {
  const toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(b[0] - a[0]);
  const dLon = toR(b[1] - a[1]);
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a[0])) * Math.cos(toR(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(q));
};

/**
 * Prepara i dati da condividere: solo le sezioni e i parametri scelti, grafici alleggeriti
 * (al massimo ~1500 punti) e, per la privacy, niente posizioni entro `hideM` metri da partenza e arrivo.
 */
/** Copia senza coordinate: riepilogo e giri di Garmin contengono il punto esatto di partenza e di arrivo. */
function withoutGeo(v) {
  if (Array.isArray(v)) return v.map(withoutGeo);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !/latitude|longitude/i.test(k)).map(([k, x]) => [k, withoutGeo(x)]));
}

export function buildShareData(data, choice) {
  const out = {
    v: 1, title: choice.title || data.title, date: data.date, sport: data.sport, sportBase: data.sportBase,
    location: choice.location ? data.location : "", summary: withoutGeo(data.summary),
    include: { compare: Boolean(choice.compare && data.workout), laps: Boolean(choice.laps), charts: Boolean(choice.charts && choice.metrics.length), map: Boolean(choice.map) },
    laps: choice.laps || choice.compare ? withoutGeo(data.laps) : [],
    wid: choice.compare && data.workout ? data.wid : null,
    workout: choice.compare ? data.workout : null,
    metrics: choice.metrics, shown: choice.shown,
    details: null, poly: [],
  };
  const hideM = choice.hideM ?? 300;
  const ends = data.poly?.length > 1 ? [[data.poly[0].lat, data.poly[0].lon], [data.poly[data.poly.length - 1].lat, data.poly[data.poly.length - 1].lon]] : null;
  const nearEnds = (p) => ends && (dist(p, ends[0]) < hideM || dist(p, ends[1]) < hideM);
  if (out.include.map && data.poly?.length > 1) {
    out.poly = data.poly.filter((p) => !nearEnds([p.lat, p.lon])).map((p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }));
    if (out.poly.length < 2) { out.poly = []; out.include.map = false; }
  } else {
    out.include.map = false; // senza percorso non si sa dove sono partenza e arrivo: niente posizioni nemmeno nei grafici
  }
  if ((out.include.charts || out.include.map) && data.details) {
    const keep = new Set(["sumDuration", "sumElapsedDuration", "sumDistance"]);
    const defs = metricDefs(data.sportBase).filter((m) => choice.metrics.includes(m.id));
    for (const m of defs) { keep.add(m.key); if (m.alt) keep.add(m.alt); }
    if (out.include.map) { keep.add("directLatitude"); keep.add("directLongitude"); }
    const desc = (data.details.metricDescriptors || []).filter((d) => keep.has(d.key));
    const rows = data.details.activityDetailMetrics;
    const step = Math.max(1, Math.ceil(rows.length / 1500));
    const latI = data.details.metricDescriptors.find((d) => d.key === "directLatitude")?.metricsIndex;
    const lonI = data.details.metricDescriptors.find((d) => d.key === "directLongitude")?.metricsIndex;
    const newRows = [];
    for (let i = 0; i < rows.length; i += step) {
      const r = rows[i].metrics;
      const hidden = latI !== undefined && r[latI] && r[lonI] && nearEnds([r[latI], r[lonI]]);
      newRows.push({ metrics: desc.map((d) => {
        if ((d.key === "directLatitude" || d.key === "directLongitude") && (hidden || !out.include.map)) return null;
        const v = r[d.metricsIndex];
        return typeof v === "number" ? +v.toFixed(d.key.startsWith("directL") ? 6 : 3) : v;
      }) });
    }
    out.details = { metricDescriptors: desc.map((d, i) => ({ key: d.key, metricsIndex: i })), activityDetailMetrics: newRows };
  }
  return out;
}

function summaryView(s, sport) {
  const facts = [
    ["Distanza", s.distance ? fmtKm(s.distance) : null],
    ["Tempo", s.duration ? formatSeconds(Math.round(s.duration)) : null],
    [sport === "cycling" ? "Velocità media" : "Passo medio", s.averageSpeed ? speedText(s.averageSpeed, sport) : null],
    ["FC media", s.averageHR ? `${Math.round(s.averageHR)} bpm` : null],
    ["FC max", s.maxHR ? `${Math.round(s.maxHR)} bpm` : null],
    ["Cadenza", s.averageRunCadence ? `${Math.round(s.averageRunCadence)} passi/min` : s.averageBikeCadence ? `${Math.round(s.averageBikeCadence)} rpm` : null],
    ["Dislivello +", s.elevationGain ? `${Math.round(s.elevationGain)} m` : null],
    ["Calorie", s.calories ? String(Math.round(s.calories)) : null],
    ["Effetto allenante", s.trainingEffect ? `${s.trainingEffect.toFixed(1).replace(".", ",")} aerobico` : null],
  ].filter(([, v]) => v);
  return h("dl", { class: "gc-summary" }, facts.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))));
}

const VERDICT = {
  pace: { ok: "✓ nel ritmo", high: "più veloce", low: "più lento" },
  hr: { ok: "✓ nella zona", high: "FC più alta", low: "FC più bassa" },
  cadence: { ok: "✓ nella cadenza", high: "cadenza più alta", low: "cadenza più bassa" },
  power: { ok: "✓ nella potenza", high: "potenza più alta", low: "potenza più bassa" },
};

function compareView(laps, workout, sport, wid, readOnly = false) {
  const ex = executedSteps(laps, workout, sport);
  const linked = readOnly || !api ? null : api.state.workouts.find((r) => String(r.WorkoutId) === String(wid));
  const withTarget = ex.filter((e) => e.verdict);
  const okCount = withTarget.filter((e) => e.verdict === "ok").length;
  const rows = ex.map((e) => {
    const key = e.step?.targetType?.workoutTargetTypeKey;
    const kind = key === "heart.rate.zone" ? "hr" : key === "cadence" ? "cadence" : key === "power.zone" ? "power" : "pace";
    const label = e.extra ? `Oltre il piano${e.laps.length > 1 ? ` (${e.laps.length} giri)` : ""}` : `${STEP_LABELS[e.type] || e.type}${e.reps > 1 ? ` ${e.rep}/${e.reps}` : ""}`;
    const done = [fmtKm(e.distance), formatSeconds(Math.round(e.duration)), kind === "hr" && e.hr ? `${Math.round(e.hr)} bpm`
      : kind === "power" && e.power ? `${Math.round(e.power)} W` : kind === "cadence" && e.cadence ? `${Math.round(e.cadence)} ${sport === "cycling" ? "rpm" : "passi/min"}` : speedText(e.speed, sport)]
      .filter((x) => x && x !== "–").join(", ");
    const planned = e.step ? `${describeDuration(e.step)}${key && key !== "no.target" ? ` @ ${describeTarget(e.step, sport)}` : ""}` : "–";
    return h("tr", { class: `st ${e.type}` },
      h("td", {}, h("span", { class: "dot" }), label),
      h("td", {}, planned),
      h("td", {}, done),
      h("td", { class: `gc-verdict ${e.verdict || ""}` },
        e.verdict ? `${VERDICT[kind][e.verdict]}${e.verdict === "ok" ? "" : ` ${offText(e, sport)}`.trimEnd()}` : ""));
  });
  return h("section", { class: "gc-sec gc-half" },
    h("h3", {}, `Confronto con l'allenamento «${workout.workoutName || ""}»`),
    withTarget.length ? h("p", { class: "gc-compare-sum" }, `${okCount} step su ${withTarget.length} con obiettivo centrati.`) : null,
    h("table", { class: "steps-table gc-compare" },
      h("thead", {}, h("tr", {}, h("th", {}, "Step"), h("th", {}, "Previsto"), h("th", {}, "Fatto"), h("th", {}, "Esito"))),
      h("tbody", {}, rows)),
    linked ? actions(btn("Apri nel piano", () => { $("gc-detail").close(); api.openInPlan(linked); })) : null);
}

function lapsView(laps, sport) {
  return h("section", { class: "gc-sec gc-half gc-laps-sec" },
    h("h3", {}, `Giri (${laps.length})`),
    h("div", { class: "table-wrap" }, h("table", { class: "gc-laps" },
      h("thead", {}, h("tr", {}, ["#", "Distanza", "Tempo", sport === "cycling" ? "Velocità" : "Passo", "FC media", "Cadenza"].map((t) => h("th", {}, t)))),
      h("tbody", {}, laps.map((l, i) => h("tr", {},
        h("td", {}, String(l.lapIndex || i + 1)),
        h("td", {}, fmtKm(l.distance || 0)),
        h("td", {}, formatSeconds(Math.round(l.duration || 0))),
        h("td", {}, speedText(l.averageSpeed, sport)),
        h("td", {}, l.averageHR ? String(Math.round(l.averageHR)) : "–"),
        h("td", {}, l.averageRunCadence ? String(Math.round(l.averageRunCadence)) : l.averageBikeCadence ? String(Math.round(l.averageBikeCadence)) : "–")))))));
}

// --- grafici: tutti i parametri dell'attività, zoom trascinando, lettura e posizione sulla mappa ---

const PALETTE = ["#005fb8", "#ef4444", "#14b8a6", "#8b5cf6", "#f59e0b", "#0ea5e9", "#db2777", "#65a30d", "#64748b", "#b45309", "#0d9488", "#7c3aed"];
const CHART_PREF_KEY = "garmin-planner:grafici";

/** Parametri che Garmin può dare, nell'ordine in cui li mostriamo. */
function metricDefs(sport) {
  const pace = (per) => (v) => `${formatSeconds(Math.round(v))}${per === 100 ? "/100m" : "/km"}`;
  const per = sport === "swimming" ? 100 : 1000;
  const speedMetric = (key, name) => (sport === "cycling"
    ? { key, name: name.replace("Passo", "Velocità"), get: (v) => (v > 0 ? v * 3.6 : null), fmt: (v) => `${v.toFixed(1).replace(".", ",")} km/h` }
    : { key, name, get: (v) => (v > 0 && per / v < (sport === "swimming" ? 300 : 900) ? per / v : null), fmt: pace(per), invert: true });
  // stopZero: 0 vuol dire fermo (in bici la potenza a 0 è reale: si smette di pedalare)
  // avgKey: la media di tutta l'attività calcolata da Garmin, la stessa del riepilogo; avg: false = la media non dice niente
  const stopZero = true;
  return [
    { id: "pace", group: "Principali", def: true, avgKey: "averageSpeed", ...speedMetric("directSpeed", "Passo") },
    { id: "hr", group: "Principali", def: true, key: "directHeartRate", stopZero, avgKey: "averageHR", name: "Frequenza cardiaca", fmt: (v) => `${Math.round(v)} bpm` },
    { id: "ele", group: "Principali", def: true, key: "directElevation", avg: false, name: "Quota", fmt: (v) => `${Math.round(v)} m` },
    { id: "cad", group: "Principali", def: true, key: sport === "cycling" ? "directBikeCadence" : "directDoubleCadence", alt: "directRunCadence",
      stopZero, avgKey: sport === "cycling" ? "averageBikeCadence" : "averageRunCadence", name: "Cadenza", fmt: (v) => `${Math.round(v)} ${sport === "cycling" ? "rpm" : "passi/min"}` },
    { id: "power", group: "Dinamica di corsa", key: "directPower", stopZero: sport !== "cycling", avgKey: "averagePower", name: "Potenza", fmt: (v) => `${Math.round(v)} W` },
    { id: "gap", group: "Dinamica di corsa", ...speedMetric("directGradeAdjustedSpeed", "Passo regolato (pendenza)") },
    { id: "stride", group: "Dinamica di corsa", key: "directStrideLength", stopZero, name: "Lunghezza passo", fmt: (v) => `${(v / 100).toFixed(2).replace(".", ",")} m` },
    { id: "gct", group: "Dinamica di corsa", key: "directGroundContactTime", stopZero, name: "Tempo di contatto", fmt: (v) => `${Math.round(v)} ms` },
    { id: "vo", group: "Dinamica di corsa", key: "directVerticalOscillation", stopZero, name: "Oscillazione verticale", fmt: (v) => `${v.toFixed(1).replace(".", ",")} cm` },
    { id: "vr", group: "Dinamica di corsa", key: "directVerticalRatio", stopZero, name: "Rapporto verticale", fmt: (v) => `${v.toFixed(1).replace(".", ",")} %` },
    { id: "perf", group: "Altro", key: "directPerformanceCondition", avg: false, name: "Condizione di prestazione", fmt: (v) => `${v > 0 ? "+" : ""}${Math.round(v)}` },
    { id: "stamina", group: "Altro", key: "directAvailableStamina", avg: false, name: "Stamina", fmt: (v) => `${Math.round(v)} %` },
    { id: "temp", group: "Altro", key: "directAirTemperature", name: "Temperatura", fmt: (v) => `${Math.round(v)} °C` },
  ];
}

function chartsView(details, sport, track, opts = {}) {
  const prefKey = opts.prefKey || CHART_PREF_KEY;
  const idx = {};
  for (const d of details.metricDescriptors || []) idx[d.key] = d.metricsIndex;
  const rows = details.activityDetailMetrics.map((m) => m.metrics);
  const tIdx = idx.sumDuration ?? idx.sumElapsedDuration;
  if (tIdx === undefined) return h("span");
  const time = rows.map((r) => r[tIdx]);
  // pause del cronometro (servono tutti e due i tempi: i report vecchi possono non averli)
  const pauses = idx.sumDuration !== undefined && idx.sumElapsedDuration !== undefined ? findPauses(time, rows.map((r) => r[idx.sumElapsedDuration])) : [];
  const latI = idx.directLatitude;
  const lonI = idx.directLongitude;
  const pos = rows.map((r) => (latI !== undefined && r[latI] && r[lonI] ? [r[latI], r[lonI]] : null));

  // serie disponibili (con almeno qualche valore)
  const series = [];
  metricDefs(sport).forEach((m) => {
    if (opts.only && !opts.only.includes(m.id)) return; // report condiviso: solo i parametri scelti
    const k = idx[m.key] !== undefined ? m.key : (m.alt && idx[m.alt] !== undefined ? m.alt : null);
    if (!k) return;
    const raw = rows.map((r) => r[idx[k]]);
    const values = raw.map((v) => {
      if (v === null || v === undefined) return null;
      const x = m.get ? m.get(v) : v;
      return x === null || Number.isNaN(x) ? null : (k === "directRunCadence" ? x * 2 : x); // cadenza di un piede -> passi/min
    });
    if (values.filter((v) => v !== null).length < 5) return;
    // velocità: dove il dato c'è ma non è un passo leggibile eri fermo o quasi (linea sul fondo, non un buco)
    const still = m.get ? raw.map((v, i) => typeof v === "number" && values[i] === null) : null;
    series.push({ ...m, values, still, color: PALETTE[series.length % PALETTE.length] });
  });
  if (!series.length) return h("span");

  // ogni parametro si può vedere istantaneo o medio per tratto (a gradini)
  const splitSize = sport === "swimming" ? 100 : sport === "cycling" ? 5000 : 1000;
  const splitName = sport === "swimming" ? "Ogni 100 m" : sport === "cycling" ? "Ogni 5 km" : "Al chilometro";
  const dist = idx.sumDistance !== undefined ? rows.map((r) => r[idx.sumDistance]) : distanceFromSpeed(time, rows.map((r) => r[idx.directSpeed]));
  const splits = splitByDistance(time, dist, splitSize);
  /** Serie a gradini: un valore per ogni tratto { from, to, v }, con il nome del tratto nella lettura. */
  const stepSeries = (s, steps, nameOf) => {
    let k = 0;
    const at = time.map((t) => {
      if (typeof t !== "number" || t < steps[0].from) return -1;
      while (k < steps.length - 1 && t >= steps[k].to) k++;
      return k;
    });
    return { ...s, still: null, base: s, steps, values: at.map((n) => (n < 0 ? null : steps[n].v)), text: (i) => `${nameOf(steps[at[i]])}: ${s.fmt(steps[at[i]].v)}` };
  };
  const meanOf = (s, x) => seriesStats(s.values, time, x.from, x.to, { stopZero: s.stopZero, pace: s.invert })?.avg ?? null;
  if (splits.length >= 2) {
    const km = (x) => (x.meters < splitSize * 0.99 ? `ultimi ${x.meters >= 1000 ? `${(x.meters / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(x.meters)} m`}`
      : sport === "running" ? `km ${x.n}` : sport === "cycling" ? `km ${(x.n - 1) * 5}–${x.n * 5}` : `${(x.n - 1) * 100}–${x.n * 100} m`);
    for (const s of series) {
      // il passo viene da distanza e tempo del tratto; gli altri sono la media dei valori, senza le soste
      const steps = splits.map((x) => ({ ...x, v: s.id === "pace" ? s.get(x.speed) : meanOf(s, x) }));
      if (steps.filter((x) => x.v !== null).length >= 2) s.split = stepSeries(s, steps, km);
    }
  }
  // obiettivi degli step dell'allenamento, da vedere come fasce sui grafici
  const TARGET_OF = { pace: "pace", hr: "hr", cad: "cadence", power: "power" };
  let targets = opts.targets || [];
  let showTargets = true;
  try { showTargets = localStorage.getItem(`${prefKey}:obiettivi`) !== "no"; } catch { /* niente */ }
  /** Vista «Per step»: la media di ogni step eseguito, la stessa della tabella di confronto. */
  const buildStepViews = () => {
    const name = (x) => (x.extra ? "Oltre il piano" : `${STEP_LABELS[x.type] || x.type}${x.reps > 1 ? ` ${x.rep}/${x.reps}` : ""}`);
    for (const s of series) {
      const own = { pace: "speed", hr: "hr", cad: "cadence", power: "power" }[s.id];
      const steps = targets.map((x) => ({ ...x, v: own && x[own] ? (s.get ? s.get(x[own]) : x[own]) : meanOf(s, x) }));
      s.perStep = steps.some((x) => x.v !== null) ? stepSeries(s, steps, name) : null;
    }
  };
  buildStepViews();
  /** Le fasce di un parametro, nelle sue unità: [{ from, to, a, b }] con a <= b. */
  const bandsOf = (s) => targets.filter((t) => t.kind && t.kind === TARGET_OF[s.id]).map((t) => {
    const [a, b] = [t.lo, t.hi].map((v) => (s.get ? s.get(v) : v)).sort((x, y) => x - y);
    return { from: t.from, to: t.to, a, b };
  }).filter((t) => t.a !== null && t.b !== null);
  const targetBox = h("input", { type: "checkbox", checked: showTargets });
  const targetToggle = h("label", { class: "gc-target-toggle", title: "Mostra sui grafici l'obiettivo di ogni step dell'allenamento" }, targetBox, "Obiettivi");
  targetBox.addEventListener("change", () => {
    showTargets = targetBox.checked;
    try { localStorage.setItem(`${prefKey}:obiettivi`, showTargets ? "si" : "no"); } catch { /* niente */ }
    updateToggle();
    draw();
  });
  const hasTargets = () => targets.some((t) => t.kind && series.some((s) => TARGET_OF[s.id] === t.kind));
  const legend = h("div", { class: "gc-goals" }, [["band", "obiettivo"], ["ok", "dentro"], ["above", sport === "cycling" ? "sopra" : "più veloce, o sopra"], ["below", sport === "cycling" ? "sotto" : "più lento, o sotto"], ["", "non valutato"]]
    .map(([k, t]) => h("span", {}, h("i", { class: `gc-key ${k}`, "aria-hidden": "true" }), t)));
  const updateToggle = () => { targetToggle.hidden = !hasTargets(); legend.hidden = !hasTargets() || !showTargets; };
  updateToggle();
  const judgeOpts = (s) => ({ invert: s.invert, digits: s.id === "pace" && sport === "cycling" ? 1 : 0 });
  /**
   * Come sta il punto i di una serie rispetto all'obiettivo: { state, off } o null se non c'è niente da giudicare.
   * Istantaneo: si giudica la media dei 30 secondi attorno, altrimenti il colore cambierebbe a ogni passo.
   * A tratti: si giudica solo se il tratto sta (quasi) tutto dentro quello step.
   */
  const judgeStep = (s, x, t) => (x.v !== null && Math.min(x.to, t.to) - Math.max(x.from, t.from) >= 0.9 * (x.to - x.from) ? againstTarget(x.v, t.a, t.b, judgeOpts(s)) : null);
  const judgeAt = (s, i, bands) => {
    const t = bands.find((x) => time[i] >= x.from && time[i] < x.to);
    if (!t) return null;
    if (s.steps) {
      const x = s.steps.find((y) => time[i] >= y.from && time[i] < y.to);
      return x ? judgeStep(s, x, t) : null;
    }
    if (s.values[i] === null || (s.stopZero && s.values[i] === 0)) return null; // fermo
    const v = smoothAt(s.values, time, i, t.from, t.to, { stopZero: s.stopZero, pace: s.invert });
    return v === null ? null : againstTarget(v, t.a, t.b, judgeOpts(s));
  };
  /** «più lento di 3 s/km», «5 bpm sopra». */
  const judgeText = (s, j) => {
    if (j.state === "ok") return "nell'obiettivo";
    if (s.id !== "pace") return `${s.fmt(j.off)} ${j.state === "above" ? "sopra" : "sotto"}`;
    const off = sport === "cycling" ? s.fmt(j.off) : j.off < 60 ? `${j.off} s/${sport === "swimming" ? "100 m" : "km"}` : s.fmt(j.off);
    return `più ${j.state === "above" ? "veloce" : "lento"} di ${off}`;
  };
  // come si vede ogni parametro (ora | tratti | step): la scelta di ognuno resta memorizzata
  const modeKey = `${prefKey}:viste`;
  let modes = {};
  try {
    modes = JSON.parse(localStorage.getItem(modeKey) || "null")
      || Object.fromEntries((JSON.parse(localStorage.getItem(`${prefKey}:tratti`) || "null") || []).map((id) => [id, "tratti"]));
  } catch { modes = {}; }
  const viewOf = (s) => (modes[s.id] === "step" && s.perStep ? "step" : modes[s.id] === "tratti" && s.split ? "tratti" : "ora");
  /** La serie da disegnare: dipende dal menu di quel parametro. */
  const active = (s) => ({ step: s.perStep, tratti: s.split, ora: s })[viewOf(s)];

  let shown;
  try { shown = new Set(JSON.parse(localStorage.getItem(prefKey) || "null") || []); } catch { shown = null; }
  if ((!shown || !shown.size) && opts.shown?.length) shown = new Set(opts.shown);
  if (!shown || !shown.size || ![...shown].some((id) => series.some((s) => s.id === id))) shown = new Set(series.filter((s) => s.def).map((s) => s.id));
  if (![...shown].some((id) => series.some((s) => s.id === id))) shown = new Set([series[0].id]);
  const saveShown = () => { try { localStorage.setItem(prefKey, JSON.stringify([...shown])); } catch { /* niente */ } };

  const tAll = time.filter((x) => x !== null && x !== undefined);
  const tMin = Math.min(...tAll);
  const tMax = Math.max(...tAll);
  let view = [tMin, tMax];
  const W = 1000;
  const H = 90;

  const now = h("span", { class: "gc-axis-now", hidden: true }); // tempo sotto la linea del cursore
  const resetBtn = h("button", { type: "button", class: "btn small ghost", hidden: true, onclick: () => setView([tMin, tMax]) }, "Mostra tutto");
  // scelta dei parametri: pulsante con un elenco a caselle, diviso in gruppi
  const pickLabel = h("span", {});
  const updatePickLabel = () => { pickLabel.textContent = `Parametri (${shown.size} di ${series.length})`; };
  const menu = h("div", { class: "gc-pick-menu", hidden: true, role: "group", "aria-label": "Grafici da mostrare" });
  const groupsSeen = [];
  for (const s of series) {
    const g = s.group || "Altro";
    if (!groupsSeen.includes(g)) { groupsSeen.push(g); menu.append(h("p", { class: "gc-pick-group" }, g)); }
    const box = h("input", { type: "checkbox", checked: shown.has(s.id) });
    box.addEventListener("change", () => {
      if (box.checked) shown.add(s.id); else shown.delete(s.id);
      if (!shown.size) { shown.add(s.id); box.checked = true; } // almeno uno
      saveShown();
      updatePickLabel();
      draw();
    });
    const sw = h("span", { class: "gc-swatch", "aria-hidden": "true" });
    sw.style.background = s.color;
    menu.append(h("label", { class: "gc-pick-item" }, box, sw, s.name));
  }
  const pickBtn = h("button", { type: "button", class: "btn small ghost gc-pick-btn", "aria-expanded": "false" }, pickLabel, h("span", { class: "gc-caret", "aria-hidden": "true" }, "▾"));
  const picker = h("div", { class: "gc-pick" }, pickBtn, menu);
  const closeMenu = () => { menu.hidden = true; pickBtn.setAttribute("aria-expanded", "false"); };
  pickBtn.addEventListener("click", () => {
    menu.hidden = !menu.hidden;
    pickBtn.setAttribute("aria-expanded", String(!menu.hidden));
  });
  // si chiude cliccando fuori o con Esc
  const outside = (e) => {
    if (!picker.isConnected) { document.removeEventListener("pointerdown", outside); return; } // finestra chiusa
    if (!menu.hidden && !picker.contains(e.target)) closeMenu();
  };
  document.addEventListener("pointerdown", outside);
  picker.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { e.stopPropagation(); e.preventDefault(); closeMenu(); pickBtn.focus(); } });
  updatePickLabel();
  const box = h("div", { class: "gc-charts" });
  const sel = h("div", { class: "gc-zoomsel", hidden: true });
  const area = h("div", { class: "gc-chart-area" }, box, sel);
  const axis = h("div", { class: "gc-axis" });

  const xOf = (t) => ((t - view[0]) / (view[1] - view[0])) * W;

  /** Media di tutta l'attività come nel riepilogo di Garmin; null se si guarda solo un tratto o se Garmin non la dà. */
  const fullAvg = (s) => {
    const v = Number(opts.summary?.[s.avgKey]);
    if (!s.avgKey || !(v > 0) || view[0] !== tMin || view[1] !== tMax) return null;
    return s.get ? s.get(v) : v;
  };

  function draw() {
    const inView = (i) => time[i] !== null && time[i] !== undefined && time[i] >= view[0] && time[i] <= view[1];
    const seen = pauses.filter((x) => x.t >= view[0] && x.t <= view[1]);
    box.replaceChildren(...series.filter((s) => shown.has(s.id)).map(active).map((s) => {
      const st = seriesStats(s.values, time, view[0], view[1], { stopZero: s.stopZero, pace: s.invert });
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("class", "gc-chart");
      let avgLabel = "";
      let label = "";
      if (st) {
        // scala del grafico: gli estremi senza le soste, che finiscono sul fondo
        let { lo, hi } = st;
        label = s.fmt(lo) === s.fmt(hi) ? "" : s.invert ? rangeText(s.fmt(hi), s.fmt(lo)) : rangeText(s.fmt(lo), s.fmt(hi));
        if (s.avg !== false) avgLabel = `media ${s.fmt(fullAvg(s) ?? (s.base ? seriesStats(s.base.values, time, view[0], view[1], { stopZero: s.stopZero, pace: s.invert }) || st : st).avg)}`;
        // la scala fa sempre posto agli obiettivi, anche nascosti: così la casella «Obiettivi» non sposta la linea
        const bands = bandsOf(s).filter((t) => t.to > view[0] && t.from < view[1]);
        for (const t of bands) { lo = Math.min(lo, t.a); hi = Math.max(hi, t.b); }
        if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
        const pad = (hi - lo) * 0.08;
        const y = (v) => {
          const f = (Math.min(Math.max(v, lo - pad), hi + pad) - (lo - pad)) / (hi - lo + 2 * pad);
          return (s.invert ? f : 1 - f) * H;
        };
        s.y = y;
        const judged = showTargets && bands.length > 0;
        // un tracciato per ogni cambio di colore; senza obiettivi è uno solo, del colore del parametro
        const add = (tag, cls, attrs) => {
          const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
          if (cls) el.setAttribute("class", cls);
          for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
          svg.append(el);
          return el;
        };
        const line = (d, state) => {
          if (!d.includes("L") && !d.includes("H")) return;
          const el = add("path", judged ? `gc-line ${state || "none"}` : "", { d });
          if (!judged) el.style.stroke = s.color;
        };
        if (s.steps) {
          // a gradini: un tratto orizzontale per ogni chilometro o step, spezzato dove cambia l'obiettivo
          let last = null;
          for (const x of s.steps) {
            if (x.v === null) { last = null; continue; }
            const yy = y(x.v);
            const cuts = judged ? bands.flatMap((t) => [t.from, t.to]).filter((t) => t > x.from && t < x.to) : [];
            const edges = [x.from, ...new Set(cuts), x.to].sort((p, q) => p - q);
            for (let e = 1; e < edges.length; e++) {
              const from = Math.max(edges[e - 1], view[0]);
              const to = Math.min(edges[e], view[1]);
              if (to <= from) continue;
              const t = judged ? bands.find((z) => (from + to) / 2 >= z.from && (from + to) / 2 < z.to) : null;
              const state = t ? judgeStep(s, x, t)?.state : null;
              if (state && state !== "ok") { // quanto manca per arrivare alla fascia
                const edge = [y(t.a), y(t.b)].sort((p, q) => Math.abs(p - yy) - Math.abs(q - yy))[0];
                add("rect", `gc-miss ${state}`, { x: xOf(from).toFixed(1), width: (xOf(to) - xOf(from)).toFixed(1), y: Math.min(yy, edge).toFixed(1), height: Math.abs(yy - edge).toFixed(1) });
              }
              if (last !== null && last !== yy) line(`M${xOf(from).toFixed(1)},${last.toFixed(1)}L${xOf(from).toFixed(1)},${yy.toFixed(1)}`, null);
              line(`M${xOf(from).toFixed(1)},${yy.toFixed(1)}H${xOf(to).toFixed(1)}`, state);
              last = yy;
            }
          }
        } else {
          let d = "";
          let state = null;
          let prev = "";
          s.values.forEach((v, i) => {
            const stopped = v === null && s.still?.[i];
            if ((v === null && !stopped) || !inView(i)) { line(d, state); d = ""; prev = ""; return; }
            const pt = `${xOf(time[i]).toFixed(1)},${(stopped ? H : y(v)).toFixed(1)}`;
            const now2 = judged ? judgeAt(s, i, bands)?.state || null : null;
            if (d && now2 !== state) { line(d, state); d = `M${prev}`; }
            state = now2;
            d += `${d ? "L" : "M"}${pt}`;
            prev = pt;
          });
          line(d, state);
        }
        // la fascia va sopra alla linea, trasparente: dietro, un obiettivo stretto sparirebbe sotto un passo ballerino
        for (const t of showTargets ? bands : []) {
          const x1 = xOf(Math.max(t.from, view[0]));
          const x2 = xOf(Math.min(t.to, view[1]));
          const top = Math.min(y(t.a), y(t.b));
          const tall = Math.max(Math.abs(y(t.a) - y(t.b)), 4); // un obiettivo strettissimo resta visibile
          const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
          rect.setAttribute("class", "gc-target");
          for (const [k, v] of [["x", x1], ["width", x2 - x1], ["y", top], ["height", tall]]) rect.setAttribute(k, v.toFixed(1));
          svg.append(rect);
        }
      }
      for (const x of seen) {
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("class", "gc-pause-line");
        for (const [k, v] of [["x1", xOf(x.t)], ["x2", xOf(x.t)], ["y1", 0], ["y2", H]]) line.setAttribute(k, String(v));
        svg.append(line);
      }
      const cursor = document.createElementNS("http://www.w3.org/2000/svg", "line");
      cursor.setAttribute("class", "gc-cursor");
      for (const [k, v] of [["x1", "-10"], ["x2", "-10"], ["y1", "0"], ["y2", String(H)]]) cursor.setAttribute(k, v);
      svg.append(cursor);
      const name = h("b", {}, s.name);
      name.style.color = s.color;
      const dot = h("span", { class: "gc-pdot", hidden: true });
      dot.style.background = s.color;
      const badge = h("span", { class: "gc-badge", hidden: true });
      badge.style.borderColor = s.color;
      const plot = h("div", { class: "gc-plot", "data-sid": s.id }, svg, dot, badge);
      return h("div", { class: "gc-chart-row" }, h("div", { class: "gc-chart-label" }, name, modeSelect(series.find((x) => x.id === s.id)), avgLabel ? h("span", { class: "gc-chart-avg" }, avgLabel) : null, label ? h("span", { class: "muted" }, label) : null), plot);
    }));
    drawPauses(seen);
    // tacche dei minuti
    const span = view[1] - view[0];
    // un'etichetta ogni ~70 px al massimo, così sul telefono non si sovrappongono
    const width = axis.clientWidth || 600;
    const maxTicks = Math.max(3, Math.min(10, Math.floor(width / 70)));
    const step = [30, 60, 120, 300, 600, 900, 1200, 1800, 3600].find((s) => span / s <= maxTicks) || 7200;
    axis.replaceChildren(now);
    for (let t = Math.ceil(view[0] / step) * step; t <= view[1]; t += step) {
      const tick = h("span", {}, formatSeconds(Math.round(t)));
      tick.style.left = `${((t - view[0]) / span) * 100}%`;
      axis.append(tick);
    }
    resetBtn.hidden = view[0] === tMin && view[1] === tMax;
  }

  /** Menu accanto a ogni parametro: istantaneo, medio per tratto o per step dell'allenamento. */
  function modeSelect(s) {
    if (!s.split && !s.perStep) return null;
    const sel2 = h("select", { class: "gc-mode", "aria-label": `${s.name}: come mostrarlo` },
      h("option", { value: "ora" }, "Istantaneo"), s.split ? h("option", { value: "tratti" }, splitName) : null, s.perStep ? h("option", { value: "step" }, "Per step") : null);
    sel2.value = viewOf(s);
    sel2.addEventListener("pointerdown", (e) => e.stopPropagation()); // sul telefono sta sopra il grafico: non è un trascinamento
    sel2.addEventListener("change", () => {
      modes[s.id] = sel2.value;
      try { localStorage.setItem(modeKey, JSON.stringify(modes)); } catch { /* niente */ }
      draw();
      box.querySelector(`.gc-plot[data-sid="${s.id}"]`)?.closest(".gc-chart-row").querySelector(".gc-mode")?.focus();
    });
    return sel2;
  }

  /** Riga sopra i grafici con la durata di ogni pausa; quelle troppo vicine vanno su un'altra riga. */
  function drawPauses(seen) {
    if (!pauses.length) return;
    const track2 = h("div", { class: "gc-pause-track" });
    const total = seen.reduce((t, x) => t + x.seconds, 0);
    const label = h("div", { class: "gc-chart-label" }, h("b", {}, "Pause"),
      h("span", { class: "muted" }, seen.length ? (seen.length === 1 ? `1, di ${formatSeconds(Math.round(total))}` : `${seen.length}, in tutto ${formatSeconds(Math.round(total))}`) : "nessuna in questo tratto"));
    box.prepend(h("div", { class: "gc-chart-row gc-pause-row" }, label, track2));
    const width = track2.clientWidth || 600;
    const free = []; // per ogni riga, fin dove è occupata in px
    for (const x of seen) {
      const text = formatSeconds(Math.round(x.seconds));
      const w = text.length * 7 + 12;
      const at = Math.min(Math.max((xOf(x.t) / W) * width, w / 2), width - w / 2);
      let line = free.findIndex((x) => at - w / 2 >= x);
      if (line < 0) line = free.push(0) - 1;
      free[line] = at + w / 2 + 3;
      const chip = h("span", { class: "gc-pause", title: `Cronometro in pausa per ${text} a ${formatSeconds(Math.round(x.t))}` }, text);
      chip.style.left = `${(at / width) * 100}%`;
      chip.style.top = `${line * 23 + 1}px`;
      track2.append(chip);
    }
    track2.style.height = `${Math.max(1, free.length) * 23}px`;
  }

  let fitTimer = null;
  function setView(v, fit = true) {
    view = v;
    draw();
    const all = v[0] <= tMin && v[1] >= tMax;
    track?.highlight(all ? null : pos.filter((p, i) => p && time[i] >= v[0] && time[i] <= v[1]), fit);
    if (!fit) { // durante il pizzico la mappa si adatta solo quando ci si ferma
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => track?.fit(), 350);
    }
  }

  // posizione del mouse -> istante
  const plotRect = () => box.querySelector("svg")?.getBoundingClientRect();
  const tAt = (clientX) => {
    const r = plotRect();
    if (!r) return null;
    const f = Math.min(Math.max((clientX - r.left) / r.width, 0), 1);
    return view[0] + f * (view[1] - view[0]);
  };
  const nearest = (t) => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < time.length; i++) {
      const d = Math.abs((time[i] ?? Infinity) - t);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };

  let dragFrom = null;
  area.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !plotRect()) return;
    const r = plotRect();
    if (e.clientX < r.left) return; // sulle etichette
    dragFrom = e.clientX;
    area.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  area.addEventListener("pointermove", (e) => {
    const r = plotRect();
    if (!r) return;
    const t = tAt(e.clientX);
    const i = nearest(t);
    const x = String(xOf(time[i]));
    for (const c of box.querySelectorAll(".gc-cursor")) { c.setAttribute("x1", x); c.setAttribute("x2", x); }
    const xf = xOf(time[i]) / W;
    // su ogni grafico: pallino sulla linea e valore accanto
    for (const plot of box.querySelectorAll(".gc-plot")) {
      const s = active(series.find((x) => x.id === plot.dataset.sid));
      const stopped = s.values[i] === null && s.still?.[i];
      const v = stopped ? 0 : s.values[i];
      const dot = plot.querySelector(".gc-pdot");
      const badge = plot.querySelector(".gc-badge");
      if (v === null || v === undefined || !s.y) { dot.hidden = true; badge.hidden = true; continue; }
      const yf = stopped ? 1 : s.y(v) / H;
      dot.hidden = false;
      dot.style.left = `${xf * 100}%`;
      dot.style.top = `${yf * 100}%`;
      badge.hidden = false;
      badge.textContent = stopped || (s.stopZero && v === 0) ? "fermo" : s.text ? s.text(i) : s.fmt(v);
      const bands = showTargets ? bandsOf(s) : [];
      const goal = bands.find((t) => time[i] >= t.from && time[i] < t.to);
      if (goal) {
        const [a, b] = [goal.a, goal.b].map(s.fmt);
        badge.append(h("span", { class: "gc-badge-goal" }, `obiettivo ${a === b ? a : rangeText(a, b).replace(/^da (\S+) a /, "$1–")}`));
        // nell'istantaneo il giudizio è sulla media dei 30 secondi attorno: il testo vale per quella, non per il punto
        const j = judgeAt(s, i, bands);
        if (j) badge.append(h("span", { class: `gc-badge-judge ${j.state}` }, `${s.steps ? "" : "in 30 s: "}${judgeText(s, j)}`));
        else if (s.steps) badge.append(h("span", { class: "gc-badge-judge" }, "a cavallo di due step"));
      }
      badge.classList.toggle("left", xf > 0.8); // verso il bordo destro l'etichetta va a sinistra del punto
      badge.style.left = `${xf * 100}%`;
      badge.style.top = `${Math.min(Math.max(yf, 0.18), 0.82) * 100}%`;
    }
    now.hidden = false;
    // vicino a una pausa (entro 6 px) si legge anche quanto è durata
    const pause = pauses.find((x) => Math.abs(xOf(x.t) - xOf(time[i])) / W * r.width <= 6);
    now.textContent = formatSeconds(Math.round(time[i] || 0)) + (pause ? `, pausa ${formatSeconds(Math.round(pause.seconds))}` : "");
    now.style.left = `${xf * 100}%`;
    track?.point(pos[i]);
    if (dragFrom !== null) {
      const a = Math.max(Math.min(dragFrom, e.clientX), r.left);
      const b = Math.min(Math.max(dragFrom, e.clientX), r.right);
      const ar = area.getBoundingClientRect();
      sel.hidden = b - a < 3;
      sel.style.left = `${a - ar.left}px`;
      sel.style.width = `${b - a}px`;
    }
  });
  const endDrag = (e) => {
    if (dragFrom === null) return;
    const from = dragFrom;
    dragFrom = null;
    sel.hidden = true;
    if (Math.abs(e.clientX - from) < 8) return; // era un clic
    const a = tAt(Math.min(from, e.clientX));
    const b = tAt(Math.max(from, e.clientX));
    if (b - a >= 10) setView([a, b]);
  };
  area.addEventListener("pointerup", endDrag);
  area.addEventListener("pointercancel", () => { dragFrom = null; sel.hidden = true; });
  area.addEventListener("dblclick", () => setView([tMin, tMax]));
  // pizzico sul trackpad (arriva come rotellina con Ctrl): zoom attorno al punto sotto le dita;
  // scorrimento orizzontale con due dita: sposta il tratto ingrandito
  area.addEventListener("wheel", (e) => {
    const r = plotRect();
    if (!r || e.clientX < r.left) return;
    const span = view[1] - view[0];
    const full = tMax - tMin;
    if (e.ctrlKey) {
      e.preventDefault();
      const t = tAt(e.clientX);
      const k = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.01)));
      let s2 = Math.min(full, Math.max(30, span * k));
      let a = t - (t - view[0]) * (s2 / span);
      a = Math.min(Math.max(a, tMin), tMax - s2);
      setView([a, a + s2], false);
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && span < full) {
      e.preventDefault();
      let a = view[0] + (e.deltaX / r.width) * span;
      a = Math.min(Math.max(a, tMin), tMax - span);
      setView([a, a + span], false);
    }
  }, { passive: false });
  area.addEventListener("pointerleave", () => {
    if (dragFrom !== null) return;
    for (const c of box.querySelectorAll(".gc-cursor")) { c.setAttribute("x1", "-10"); c.setAttribute("x2", "-10"); }
    for (const el of box.querySelectorAll(".gc-pdot, .gc-badge")) el.hidden = true;
    now.hidden = true;
    track?.point(null);
  });

  draw();
  const section = h("section", { class: "gc-sec gc-charts-sec" },
    h("div", { class: "gc-sec-head" }, h("h3", {}, "Grafici"), h("div", { class: "gc-sec-tools" }, resetBtn, targetToggle, picker)),
    legend, area, axis);
  // etichette e tacche dipendono dalla larghezza vera, che si sa solo quando il grafico è nella pagina
  let drawnAt = 0;
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      const w = axis.clientWidth;
      if (w && w !== drawnAt) { drawnAt = w; draw(); }
    }).observe(axis);
  }
  section.setTargets = (t) => { targets = t; buildStepViews(); updateToggle(); draw(); };
  return section;
}

// --- mappa (Leaflet + OpenStreetMap, caricati solo quando servono) ---

/** Collegamento grafici → mappa: punto che segue il mouse e tratto ingrandito evidenziato. */
function mapTrack() {
  let map = null;
  let L = null;
  let dot = null;
  let hl = null;
  return {
    attach(m, lib) { map = m; L = lib; },
    point(p) {
      if (!map) return;
      if (!p) { if (dot) { dot.remove(); dot = null; } return; }
      if (!dot) dot = L.circleMarker(p, { radius: 8, color: "#1c1c1c", weight: 3, fillColor: "#facc15", fillOpacity: 1, interactive: false }).addTo(map);
      else dot.setLatLng(p);
    },
    /** Inquadra il tratto evidenziato; false se non ce n'è uno. */
    fit() {
      if (!map || !hl) return false;
      map.fitBounds(hl.getBounds(), { padding: [24, 24], maxZoom: 17 });
      return true;
    },
    highlight(points, fit = true) {
      if (!map) return;
      if (hl) { hl.remove(); hl = null; }
      if (!points || points.length < 2) return;
      hl = L.polyline(points, { color: "#f59e0b", weight: 7, opacity: 0.95, interactive: false }).addTo(map);
      if (fit) map.fitBounds(hl.getBounds(), { padding: [24, 24], maxZoom: 17 });
    },
  };
}

let leaflet = null;
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/vendor/leaflet/leaflet.css";
    document.head.append(css);
    const js = document.createElement("script");
    js.src = "/vendor/leaflet/leaflet.js";
    js.onload = () => resolve(window.L);
    js.onerror = () => { leaflet = null; reject(new Error("mappa non disponibile")); };
    document.head.append(js);
  });
  return leaflet;
}

async function drawMap(points, token, track, opts = {}) {
  const mapId = opts.mapId || "gc-map";
  const alive = opts.alive || (() => stillOpen(token));
  try {
    const L = await loadLeaflet();
    if (!alive() || !$(mapId)) return;
    // la rotellina scorre la finestra; il pizzico sul trackpad (Ctrl+rotellina) fa lo zoom della mappa
    const map = L.map(mapId, { scrollWheelZoom: false, attributionControl: true, zoomSnap: 0, zoomDelta: 0.5 });
    map.getContainer().addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const z = Math.min(map.getMaxZoom(), Math.max(3, map.getZoom() - Math.max(-1, Math.min(1, e.deltaY * 0.02))));
      map.setZoomAround(map.mouseEventToContainerPoint(e), z, { animate: false });
    }, { passive: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\" rel=\"noopener\">OpenStreetMap</a>",
    }).addTo(map);
    const latlngs = points.map((p) => [p.lat, p.lon]);
    const line = L.polyline(latlngs, { color: "#005fb8", weight: 4, opacity: 0.9 }).addTo(map);
    L.circleMarker(latlngs[0], { radius: 6, color: "#ffffff", weight: 2, fillColor: "#15803d", fillOpacity: 1 }).addTo(map).bindTooltip("Partenza");
    L.circleMarker(latlngs[latlngs.length - 1], { radius: 6, color: "#ffffff", weight: 2, fillColor: "#b91c1c", fillOpacity: 1 }).addTo(map).bindTooltip("Arrivo");
    map.fitBounds(line.getBounds(), { padding: [16, 16] });
    track?.attach(map, L);
    // la mappa riempie lo spazio che resta: quando cambia misura si riadatta, ma se l'hai mossa tu resta dov'è
    let moved = false;
    for (const ev of ["pointerdown", "wheel"]) map.getContainer().addEventListener(ev, (e) => { if (ev !== "wheel" || e.ctrlKey) moved = true; }, { passive: true });
    new ResizeObserver(() => {
      if (!map.getContainer().isConnected) return;
      map.invalidateSize({ animate: false });
      if (!moved && !track?.fit()) map.fitBounds(line.getBounds(), { padding: [16, 16], animate: false });
    }).observe(map.getContainer());
  } catch (e) {
    const el = $(mapId);
    if (el) el.replaceWith(h("p", { class: "muted" }, e.message));
  }
}
