/*
 * Stima di durata, distanza e intensità degli step e grafico del profilo.
 * Stessi calcoli dell'app desktop (pc/app/workout_model.py, segments) e stesso
 * grafico (pc/app/workout_editor.py, WorkoutGraph): larghezza = durata,
 * altezza = intensità, colore = tipo di step.
 */
import { getParameterValue, parseTarget, STEP_LABELS, describeDuration, describeTarget } from "./dsl.js";

const DEFAULT_SPEED = { running: 1000 / 390, cycling: 25 / 3.6, swimming: 100 / 120 }; // 6:30/km, 25 km/h, 2:00/100m
const DEFAULT_INTENSITY = { warmup: 0.45, interval: 0.8, recovery: 0.3, rest: 0.12, cooldown: 0.38 };
const LAP_BUTTON_SECONDS = 300;

const clamp = (x, lo = 0.1, hi = 1) => Math.max(lo, Math.min(hi, x));

function numParam(params, key) {
  const v = Number(getParameterValue(key, params));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Velocità "facile" di riferimento: easy_range o Z2 del foglio Parameters, se ci sono. */
export function easySpeed(sport, params) {
  const keys = { running: ["easy_range", "Z2"], swimming: ["swim_easy", "Swim_Z2"] }[sport];
  if (keys) {
    for (const key of keys) {
      if (!getParameterValue(key, params)) continue;
      try {
        const t = parseTarget(key, params);
        if (t.targetValueOne) return (t.targetValueOne + t.targetValueTwo) / 2;
      } catch { /* parametro non valido: si passa al successivo */ }
    }
  }
  return DEFAULT_SPEED[sport] || DEFAULT_SPEED.running;
}

function intensityFromTarget(st, easy, params) {
  const key = st.targetType.workoutTargetTypeKey;
  const v1 = st.targetValueOne;
  const v2 = st.targetValueTwo;
  if (key === "pace.zone") {
    if (v1 && v2) return clamp(0.45 + (((v1 + v2) / 2) / easy - 1) * 1.6);
    if (st.zoneNumber) return 0.2 + 0.16 * st.zoneNumber;
  }
  if (key === "heart.rate.zone") {
    if (v1 && v2) return clamp((((v1 + v2) / 2) / (numParam(params, "HR_max") || 185) - 0.55) / 0.4);
    if (st.zoneNumber) return 0.2 + 0.16 * st.zoneNumber;
  }
  if (key === "power.zone" && v1) {
    const watts = (v1 + (v2 || v1)) / 2;
    return clamp((watts / (numParam(params, "FTP") || 250)) * 0.8);
  }
  return null;
}

/** Stima di un singolo step: { seconds, meters, intensity, estimated }. */
export function estimateStep(st, easy, params) {
  const type = st.stepType.stepTypeKey;
  const key = st.targetType.workoutTargetTypeKey;
  const speed = key === "pace.zone" && st.targetValueOne && st.targetValueTwo
    ? (st.targetValueOne + st.targetValueTwo) / 2 : null;
  let estimated = false;
  let v = 0;
  if (type !== "rest") {
    v = speed || easy * (type !== "interval" ? 1 : 1.15);
    if (speed === null) estimated = true;
  }
  const cond = st.endCondition.conditionTypeKey;
  let seconds;
  let meters;
  if (cond === "time") {
    seconds = st.endConditionValue;
    meters = seconds * v;
  } else if (cond === "distance") {
    meters = st.endConditionValue;
    seconds = v ? meters / v : 0;
  } else {
    seconds = LAP_BUTTON_SECONDS;
    meters = seconds * v;
    estimated = true;
  }
  let intensity = intensityFromTarget(st, easy, params);
  if (intensity === null) intensity = DEFAULT_INTENSITY[type] ?? 0.5;
  if (type === "rest") intensity = DEFAULT_INTENSITY.rest;
  return { seconds, meters, intensity, estimated };
}

/** Figli di una ripetizione senza l'ultimo recupero/riposo (come fa l'orologio con skip-last). */
function withoutLastRest(steps) {
  const last = steps[steps.length - 1];
  const t = last && last.type !== "RepeatGroupDTO" ? last.stepType.stepTypeKey : null;
  return t === "recovery" || t === "rest" ? steps.slice(0, -1) : steps;
}

/** Step espansi (ripetizioni comprese), nell'ordine in cui l'orologio li esegue. */
export function segments(workout, params) {
  const sport = workout.sportType.sportTypeKey;
  const easy = easySpeed(sport, params);
  const out = [];
  const walk = (steps, path) => {
    steps.forEach((st, i) => {
      const id = path ? `${path}.${i}` : String(i);
      if (st.type === "RepeatGroupDTO") {
        for (let k = 0; k < st.numberOfIterations; k++) {
          const last = k === st.numberOfIterations - 1;
          walk(st.skipLastRestStep && last ? withoutLastRest(st.workoutSteps) : st.workoutSteps, id);
        }
        return;
      }
      out.push({
        id,
        type: st.stepType.stepTypeKey,
        ...estimateStep(st, easy, params),
        label: `${describeDuration(st)}, ${describeTarget(st, sport)}`,
      });
    });
  };
  walk(workout.workoutSegments[0].workoutSteps, "");
  return out;
}

export function totals(segs) {
  return {
    seconds: segs.reduce((t, s) => t + s.seconds, 0),
    meters: segs.reduce((t, s) => t + s.meters, 0),
    estimated: segs.some((s) => s.estimated),
  };
}

// --- formattazione, come nell'app desktop ---

export function fmtDuration(seconds) {
  const s = Math.round(seconds);
  if (s <= 0) return "–";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h${String(m).padStart(2, "0")}'`;
  if (m < 10 && r) return `${m}'${String(r).padStart(2, "0")}"`;
  return `${m + (r >= 30 ? 1 : 0)}'`;
}

export function fmtKm(meters) {
  if (meters <= 0) return "–";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

// --- grafico ---

const SVG = "http://www.w3.org/2000/svg";
const H = 120;

/**
 * Disegna il profilo: le barre in un <svg> che si allarga con la pagina,
 * le tacche dei minuti (ogni 5', 10' o 20' secondo la durata) nel contenitore `ticks`.
 * `highlight` è l'id dello step selezionato nella tabella (le sue barre vengono evidenziate).
 */
export function drawProfile(svg, ticks, segs, highlight = null) {
  // highlight: un percorso o un elenco di percorsi (una ripetizione evidenzia tutti i suoi step)
  const hl = Array.isArray(highlight) ? highlight : highlight !== null && highlight !== undefined ? [highlight] : [];
  const total = segs.reduce((t, s) => t + s.seconds, 0);
  svg.setAttribute("viewBox", `0 0 1000 ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.replaceChildren();
  ticks.replaceChildren();

  for (const f of [0.25, 0.5, 0.75, 1]) {
    const l = document.createElementNS(SVG, "line");
    const y = String(H - H * f + (f === 1 ? 0.5 : 0));
    l.setAttribute("x1", "0");
    l.setAttribute("x2", "1000");
    l.setAttribute("y1", y);
    l.setAttribute("y2", y);
    l.setAttribute("class", "grid");
    svg.append(l);
  }
  if (total <= 0) return;

  const stepMin = total <= 3600 ? 5 : total <= 7200 ? 10 : 20;
  for (let t = stepMin * 60; t < total; t += stepMin * 60) {
    const tick = document.createElement("span");
    tick.style.left = `${(t / total) * 100}%`;
    tick.textContent = `${t / 60}'`;
    ticks.append(tick);
  }

  let x = 0;
  segs.forEach((s, i) => {
    const w = (1000 * s.seconds) / total;
    const h = Math.max(6, H * s.intensity);
    const r = document.createElementNS(SVG, "rect");
    r.setAttribute("x", (x + 0.5).toFixed(2));
    r.setAttribute("y", (H - h).toFixed(2));
    r.setAttribute("width", Math.max(w - 1, 1.5).toFixed(2));
    r.setAttribute("height", h.toFixed(2));
    r.setAttribute("class", `bar ${s.type}${hl.some((p) => s.id === p || s.id.startsWith(`${p}.`)) ? " hl" : ""}`);
    r.dataset.i = String(i);
    const t = document.createElementNS(SVG, "title");
    t.textContent = `${STEP_LABELS[s.type] || s.type}: ${fmtDuration(s.seconds)}`
      + `${s.meters ? `, ${fmtKm(s.meters)}` : ""}${s.estimated ? " (stima)" : ""}\n${s.label}`;
    r.append(t);
    svg.append(r);
    x += w;
  });
}
