/*
 * Finestra di dettaglio del Calendario:
 *   - allenamento (programmato su Garmin o solo nel piano): profilo, step, azioni, "Importa nel piano";
 *   - attività fatta: riepilogo, confronto con l'allenamento (giro per giro), giri, grafici, mappa.
 * I dati arrivano da Garmin Connect tramite l'estensione (operazioni di sola lettura, versione 1.1+).
 */
import { describeDuration, describeTarget, STEP_LABELS, formatSeconds } from "./dsl.js";
import { segments, drawProfile, totals, fmtDuration, fmtKm } from "./profile.js";
import { executedSteps, speedText } from "./garmin-data.js";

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
  $("gc-detail-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // clic fuori dal riquadro
  dlg.addEventListener("close", () => { openToken++; $("gc-detail-body").replaceChildren(); });
}

function open(kicker, title, meta) {
  $("gc-detail-kicker").textContent = kicker;
  $("gc-detail-title").textContent = title;
  $("gc-detail-meta").textContent = meta;
  $("gc-detail-body").replaceChildren(h("p", { class: "muted gc-loading" }, "Carico da Garmin Connect…"));
  const dlg = $("gc-detail");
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

const btn = (label, onclick, cls = "ghost") => h("button", { type: "button", class: `btn small ${cls}`, onclick }, label);

async function showGarminWorkout(item) {
  const row = api.linkedRow(item);
  const token = open(row ? "Programmato su Garmin, dal tuo piano" : "Programmato su Garmin", item.title,
    `${longDate(item.date)}${SPORT_NAMES[item.sportTypeKey] ? `, ${SPORT_NAMES[item.sportTypeKey]}` : ""}`);
  const st = row ? api.rowState(row) : null;
  const close = () => $("gc-detail").close();
  const acts = actions(
    row && (st === "changed" || st === "unscheduled")
      ? btn(st === "changed" ? "Aggiorna su Garmin" : "Sposta alla data del piano", () => { close(); api.uploadRows([row], "Aggiornamento"); }, "primary") : null,
    row ? btn("Apri nel piano", () => { close(); api.openInPlan(row); }) : null,
    btn("Togli dal calendario", () => { close(); api.unscheduleItem(item); }),
    btn("Elimina da Garmin", () => { if (api.deleteItem(item)) close(); }, "ghost danger"));
  const problem = needsUpdate();
  if (problem) { body().replaceChildren(errorBox(problem), acts); return; }
  try {
    const workout = await api.call("getWorkout", { workoutId: item.workoutId });
    if (!stillOpen(token)) return;
    const extra = [];
    if (row && st === "changed") extra.push(h("p", { class: "gc-state changed" }, "Nel piano l'hai modificato dopo averlo caricato: questa è la versione su Garmin."));
    if (row && String(row.Date) !== item.date) extra.push(h("p", { class: "gc-state unscheduled" }, `Nel piano è il ${longDate(row.Date)}.`));
    if (!row) {
      acts.prepend(btn("Importa nel piano", () => { close(); api.importWorkout(workout, item); }, "primary"));
    }
    body().replaceChildren(...extra, workoutView(workout), acts);
  } catch (e) {
    if (stillOpen(token)) body().replaceChildren(errorBox(e.message), acts);
  }
}

function showPlanRow(row) {
  open("Dal tuo piano", String(row.Description || "(senza nome)"), longDate(row.Date));
  const st = api.rowState(row);
  const close = () => $("gc-detail").close();
  const acts = actions(
    st !== "ok" && st !== "invalid" && api.conn.status === "ok"
      ? btn(st === "changed" ? "Aggiorna su Garmin" : "Carica e pianifica", () => { close(); api.uploadRows([row], "Caricamento"); }, "primary") : null,
    btn("Apri nel piano", () => { close(); api.openInPlan(row); }));
  let workout = null;
  try { workout = api.planWorkout(row); } catch { workout = null; }
  body().replaceChildren(
    h("p", { class: `gc-state ${st}` }, api.stateText(st)),
    workout ? workoutView(workout) : errorBox("L'allenamento ha errori: aprilo nel piano per correggerlo."),
    acts);
}

// ------------------------------------------------------------
// Attività fatta
// ------------------------------------------------------------

async function showActivity(item) {
  const token = open("Attività fatta", item.title, longDate(item.date));
  const link = h("a", { class: "btn small ghost", href: `https://connect.garmin.com/modern/activity/${item.id}`, target: "_blank", rel: "noopener" }, "Apri su Garmin Connect");
  const problem = needsUpdate();
  if (problem) { body().replaceChildren(errorBox(problem), actions(link)); return; }
  try {
    const [act, splits, details] = await Promise.all([
      api.call("getActivity", { activityId: item.id }),
      api.call("getActivitySplits", { activityId: item.id }).catch(() => null),
      api.call("getActivityDetails", { activityId: item.id }).catch(() => null),
    ]);
    if (!stillOpen(token)) return;
    const sport = act?.activityTypeDTO?.typeKey || "running";
    const sportBase = /cycl|bik/.test(sport) ? "cycling" : /swim/.test(sport) ? "swimming" : "running";
    $("gc-detail-meta").textContent = `${longDate(item.date)}${SPORT_NAMES[sport] ? `, ${SPORT_NAMES[sport]}` : ""}${act?.locationName ? `, ${act.locationName}` : ""}`;
    const laps = splits?.lapDTOs || [];
    const parts = [summaryView(act?.summaryDTO || {}, sportBase)];

    const wid = act?.metadataDTO?.associatedWorkoutId;
    if (wid) {
      parts.push(h("section", { class: "gc-sec", id: "gc-compare" }, h("p", { class: "muted" }, "Carico l'allenamento associato…")));
    }
    if (laps.length) parts.push(lapsView(laps, sportBase));
    if (details?.activityDetailMetrics?.length) parts.push(chartsView(details, sportBase));
    const poly = details?.geoPolylineDTO?.polyline?.filter((p) => p.lat && p.lon) || [];
    if (poly.length > 1) parts.push(h("section", { class: "gc-sec" }, h("h3", {}, "Percorso"), h("div", { class: "gc-map", id: "gc-map" })));
    parts.push(actions(link));
    body().replaceChildren(...parts);
    if (poly.length > 1) drawMap(poly, token);

    if (wid) {
      try {
        const workout = normalize(await api.call("getWorkout", { workoutId: wid }));
        if (!stillOpen(token)) return;
        $("gc-compare").replaceWith(compareView(laps, workout, sportBase, wid));
      } catch (e) {
        if (stillOpen(token)) $("gc-compare").replaceWith(h("section", { class: "gc-sec" }, h("h3", {}, "Confronto con l'allenamento"),
          h("p", { class: "muted" }, e.status === 404 ? "L'allenamento associato non è più su Garmin." : e.message)));
      }
    }
  } catch (e) {
    if (stillOpen(token)) body().replaceChildren(errorBox(e.message), actions(link));
  }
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
};

function compareView(laps, workout, sport, wid) {
  const ex = executedSteps(laps, workout);
  const linked = api.state.workouts.find((r) => String(r.WorkoutId) === String(wid));
  const withTarget = ex.filter((e) => e.verdict);
  const okCount = withTarget.filter((e) => e.verdict === "ok").length;
  const rows = ex.map((e) => {
    const key = e.step?.targetType?.workoutTargetTypeKey;
    const kind = key === "heart.rate.zone" ? "hr" : key === "cadence" ? "cadence" : "pace";
    const label = `${STEP_LABELS[e.type] || e.type}${e.reps > 1 ? ` ${e.rep}/${e.reps}` : ""}`;
    const done = [fmtKm(e.distance), formatSeconds(Math.round(e.duration)), kind === "hr" && e.hr ? `${Math.round(e.hr)} bpm` : speedText(e.speed, sport)]
      .filter((x) => x && x !== "–").join(", ");
    const planned = e.step ? `${describeDuration(e.step)}${key && key !== "no.target" ? ` @ ${describeTarget(e.step, sport)}` : ""}` : "–";
    return h("tr", { class: `st ${e.type}` },
      h("td", {}, h("span", { class: "dot" }), label),
      h("td", {}, planned),
      h("td", {}, done),
      h("td", { class: `gc-verdict ${e.verdict || ""}` }, e.verdict ? VERDICT[kind][e.verdict] : ""));
  });
  return h("section", { class: "gc-sec" },
    h("h3", {}, `Confronto con l'allenamento «${workout.workoutName || ""}»`),
    withTarget.length ? h("p", { class: "gc-compare-sum" }, `${okCount} step su ${withTarget.length} con obiettivo centrati.`) : null,
    h("table", { class: "steps-table gc-compare" },
      h("thead", {}, h("tr", {}, h("th", {}, "Step"), h("th", {}, "Previsto"), h("th", {}, "Fatto"), h("th", {}, "Esito"))),
      h("tbody", {}, rows)),
    linked ? actions(btn("Apri nel piano", () => { $("gc-detail").close(); api.openInPlan(linked); })) : null);
}

function lapsView(laps, sport) {
  return h("section", { class: "gc-sec" },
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

// --- grafici: passo/velocità, frequenza cardiaca, quota, con lettura al passaggio del mouse ---

function chartsView(details, sport) {
  const idx = {};
  for (const d of details.metricDescriptors || []) idx[d.key] = d.metricsIndex;
  const rows = details.activityDetailMetrics.map((m) => m.metrics);
  const tIdx = idx.sumDuration ?? idx.sumElapsedDuration;
  if (tIdx === undefined) return h("span");
  const time = rows.map((r) => r[tIdx]);
  const series = [];
  if (idx.directSpeed !== undefined) {
    series.push({
      name: sport === "cycling" ? "Velocità" : "Passo", cls: "pace",
      values: rows.map((r) => {
        const v = r[idx.directSpeed];
        if (!v || v <= 0) return null;
        if (sport === "cycling") return v * 3.6;
        const per = sport === "swimming" ? 100 : 1000;
        const pace = per / v;
        return pace > (sport === "swimming" ? 300 : 900) ? null : pace; // da fermi: niente picchi
      }),
      invert: sport !== "cycling", // passo: più in alto = più veloce
      fmt: (v) => (sport === "cycling" ? `${v.toFixed(1).replace(".", ",")} km/h` : `${formatSeconds(Math.round(v))}${sport === "swimming" ? "/100m" : "/km"}`),
    });
  }
  if (idx.directHeartRate !== undefined) {
    series.push({ name: "Frequenza cardiaca", cls: "hr", values: rows.map((r) => r[idx.directHeartRate] || null), fmt: (v) => `${Math.round(v)} bpm` });
  }
  if (idx.directElevation !== undefined) {
    series.push({ name: "Quota", cls: "ele", values: rows.map((r) => (r[idx.directElevation] ?? null)), fmt: (v) => `${Math.round(v)} m` });
  }
  if (!series.length) return h("span");
  const tMax = Math.max(...time.filter((x) => x !== null && x !== undefined));
  const W = 1000;
  const H = 90;
  const readout = h("div", { class: "gc-readout" }, "Passa sopra i grafici per leggere i valori.");
  const charts = series.map((s) => {
    const vals = s.values.filter((v) => v !== null && v !== undefined);
    if (!vals.length) return null;
    // estremi senza i valori isolati più lontani (1%), per non schiacciare il grafico
    const sorted = [...vals].sort((a, b) => a - b);
    let lo = sorted[Math.floor(sorted.length * 0.01)];
    let hi = sorted[Math.ceil(sorted.length * 0.99) - 1];
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08;
    lo -= pad; hi += pad;
    const y = (v) => {
      const f = (Math.min(Math.max(v, lo), hi) - lo) / (hi - lo);
      return (s.invert ? f : 1 - f) * H;
    };
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null || v === undefined || time[i] === null || time[i] === undefined) { pen = false; return; }
      d += `${pen ? "L" : "M"}${((time[i] / tMax) * W).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", `gc-chart ${s.cls}`);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
    const cursor = document.createElementNS("http://www.w3.org/2000/svg", "line");
    cursor.setAttribute("class", "gc-cursor");
    cursor.setAttribute("x1", "-10");
    cursor.setAttribute("x2", "-10");
    cursor.setAttribute("y1", "0");
    cursor.setAttribute("y2", String(H));
    svg.append(cursor);
    return h("div", { class: "gc-chart-row" },
      h("div", { class: "gc-chart-label" }, h("b", {}, s.name),
        h("span", { class: "muted" }, `${s.fmt(lo)} – ${s.fmt(hi)}`)),
      svg);
  }).filter(Boolean);
  const box = h("div", { class: "gc-charts" }, charts);
  box.addEventListener("pointermove", (e) => {
    const svg0 = box.querySelector("svg");
    if (!svg0) return;
    const r = svg0.getBoundingClientRect();
    const f = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1);
    const t = f * tMax;
    let i = 0;
    while (i < time.length - 1 && (time[i] ?? 0) < t) i++;
    for (const c of box.querySelectorAll(".gc-cursor")) { c.setAttribute("x1", String(f * W)); c.setAttribute("x2", String(f * W)); }
    const bits = [`${formatSeconds(Math.round(time[i] || 0))}`];
    for (const s of series) if (s.values[i] !== null && s.values[i] !== undefined) bits.push(`${s.name}: ${s.fmt(s.values[i])}`);
    readout.textContent = bits.join("   ·   ");
  });
  box.addEventListener("pointerleave", () => {
    for (const c of box.querySelectorAll(".gc-cursor")) { c.setAttribute("x1", "-10"); c.setAttribute("x2", "-10"); }
  });
  return h("section", { class: "gc-sec" }, h("h3", {}, "Grafici"), readout, box);
}

// --- mappa (Leaflet + OpenStreetMap, caricati solo quando servono) ---

let leaflet = null;
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "vendor/leaflet/leaflet.css";
    document.head.append(css);
    const js = document.createElement("script");
    js.src = "vendor/leaflet/leaflet.js";
    js.onload = () => resolve(window.L);
    js.onerror = () => { leaflet = null; reject(new Error("mappa non disponibile")); };
    document.head.append(js);
  });
  return leaflet;
}

async function drawMap(points, token) {
  try {
    const L = await loadLeaflet();
    if (!stillOpen(token) || !$("gc-map")) return;
    const map = L.map("gc-map", { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\" rel=\"noopener\">OpenStreetMap</a>",
    }).addTo(map);
    const latlngs = points.map((p) => [p.lat, p.lon]);
    const line = L.polyline(latlngs, { color: "#005fb8", weight: 4, opacity: 0.9 }).addTo(map);
    L.circleMarker(latlngs[0], { radius: 6, color: "#ffffff", weight: 2, fillColor: "#15803d", fillOpacity: 1 }).addTo(map).bindTooltip("Partenza");
    L.circleMarker(latlngs[latlngs.length - 1], { radius: 6, color: "#ffffff", weight: 2, fillColor: "#b91c1c", fillOpacity: 1 }).addTo(map).bindTooltip("Arrivo");
    map.fitBounds(line.getBounds(), { padding: [16, 16] });
    // la finestra potrebbe essere stata ridimensionata mentre la mappa si creava
    setTimeout(() => map.invalidateSize(), 50);
  } catch (e) {
    const el = $("gc-map");
    if (el) el.replaceWith(h("p", { class: "muted" }, e.message));
  }
}
