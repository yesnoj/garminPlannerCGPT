/*
 * Dati di Garmin Connect → cose che il sito sa mostrare o usare:
 *   - garminToDsl: un allenamento Garmin (anche creato sul telefono) → testo DSL, per importarlo nel piano;
 *   - executedSteps: i giri di un'attività fatta con un allenamento → step eseguiti, confrontati con il piano;
 *   - formattazione di passo/velocità secondo lo sport.
 * Nessun accesso alla rete: solo funzioni pure (provate in test/garmin-data.test.mjs).
 */

const pad2 = (n) => String(n).padStart(2, "0");

/** Secondi → "m:ss". */
export function mmss(sec) {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** Velocità in m/s → passo "m:ss" per `per` metri (1000 = /km, 100 = /100m). */
export function paceOf(mps, per = 1000) {
  if (!mps || mps <= 0) return "–";
  return mmss(per / mps);
}

/** Velocità formattata come si usa per lo sport: passo /km (corsa), km/h (bici), passo /100m (nuoto). */
export function speedText(mps, sport = "running") {
  if (!mps || mps <= 0) return "–";
  if (sport === "cycling") return `${(mps * 3.6).toFixed(1).replace(".", ",")} km/h`;
  if (sport === "swimming") return `${paceOf(mps, 100)}/100m`;
  return `${paceOf(mps, 1000)}/km`;
}

// ------------------------------------------------------------
// Allenamento Garmin → testo DSL
// ------------------------------------------------------------

const TYPE_TO_DSL = { warmup: "warmup", cooldown: "cooldown", interval: "interval", recovery: "recovery", rest: "rest" };

function durationDsl(st) {
  const key = st.endCondition?.conditionTypeKey;
  const v = Number(st.endConditionValue);
  if (key === "time" && v > 0) {
    if (v % 3600 === 0) return `${v / 3600}h`;
    if (v % 60 === 0) return `${v / 60}min`;
    if (v < 60) return `${Math.round(v)}sec`;
    return mmss(v); // es. 1:30
  }
  if (key === "distance" && v > 0) {
    // le distanze da pista restano in metri (400m, 1000m, 2000m), quelle lunghe in km (5km, 10.5km)
    if (v >= 3000 && Math.round(v) % 100 === 0) return `${String(+(v / 1000).toFixed(1))}km`;
    return `${Math.round(v)}m`;
  }
  return "lap-button"; // tasto LAP, oppure condizioni che il DSL non ha (calorie, FC...)
}

function targetDsl(st, sport) {
  const key = st.targetType?.workoutTargetTypeKey;
  const a = Number(st.targetValueOne) || 0;
  const b = Number(st.targetValueTwo) || 0;
  const zone = st.zoneNumber;
  if (!key || key === "no.target") return "";
  if (key === "pace.zone" || key === "speed.zone") {
    if (!a && !b) return zone ? `Z${zone}` : "";
    const fast = Math.max(a, b);
    const slow = Math.min(a, b) || fast;
    if (sport === "swimming") return `${paceOf(fast, 100)}-${paceOf(slow, 100)}/100m`;
    return `${paceOf(fast)}-${paceOf(slow)}`;
  }
  if (key === "heart.rate.zone") {
    if (!a && !b) return zone ? `HR_Z${zone}` : "";
    return `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}`;
  }
  if (key === "power.zone" && (a || b)) return `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}W`;
  if (key === "cadence" && (a || b)) return `${Math.round(Math.min(a, b))}-${Math.round(Math.max(a, b))}rpm`;
  return "";
}

/** La nota dello step, se non è solo la vecchia riga DSL che l'app scriveva come nota. */
function noteDsl(st) {
  const d = String(st.description || "").trim();
  if (!d || /^[a-zàèéìòù]+\s*:/i.test(d)) return "";
  return ` -- ${d.replace(/\s+/g, " ")}`;
}

/** Struttura di un allenamento Garmin → testo DSL (una riga per step, repeat rientrati). */
export function garminToDsl(workout) {
  const sport = workout?.sportType?.sportTypeKey || "running";
  const lines = [];
  const walk = (steps, depth) => {
    const pad = "  ".repeat(depth);
    for (const st of steps || []) {
      if (st.type === "RepeatGroupDTO") {
        lines.push(`${pad}repeat ${st.numberOfIterations || 1}${st.skipLastRestStep ? " skip-last" : ""}:`);
        walk(st.workoutSteps, depth + 1);
        continue;
      }
      const type = TYPE_TO_DSL[st.stepType?.stepTypeKey] || "interval";
      const target = targetDsl(st, sport);
      lines.push(`${pad}${type}: ${durationDsl(st)}${target ? ` @ ${target}` : ""}${noteDsl(st)}`);
    }
  };
  for (const seg of workout?.workoutSegments || []) walk(seg.workoutSteps, 0);
  return lines.join("\n");
}

// ------------------------------------------------------------
// Attività fatta con un allenamento: giri → step eseguiti
// ------------------------------------------------------------

/**
 * Elenco degli step come li conta l'orologio (formato FIT): le ripetizioni sono uno step
 * messo DOPO i loro step. I giri dell'attività indicano lo step con `wktStepIndex`.
 */
export function fitStepList(workout) {
  const out = [];
  const walk = (steps, reps) => {
    for (const st of steps || []) {
      if (st.type === "RepeatGroupDTO") {
        walk(st.workoutSteps, [...reps, st.numberOfIterations || 1]);
        out.push({ repeat: st });
      } else {
        out.push({ step: st, reps });
      }
    }
  };
  for (const seg of workout?.workoutSegments || []) walk(seg.workoutSteps, []);
  return out;
}

/**
 * Valore fatto rispetto all'obiettivo [lo, hi], confrontati come si leggono sullo schermo:
 * passi in secondi interi (5:25,4 è 5:25), velocità in decimi di km/h, FC e cadenza in numeri interi.
 * Ritorna { verdict: "ok"|"low"|"high", off: quanto è fuori dal limite (in m/s, bpm o passi/min) } o null.
 */
function judge(value, lo, hi, kind, sport) {
  if (!value || (!lo && !hi)) return null;
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  let v = value;
  let a = min;
  let b = max;
  if (kind === "pace" && sport !== "cycling") {
    // passo in secondi interi: più secondi = più lento, quindi i confronti si invertono
    const per = sport === "swimming" ? 100 : 1000;
    const p = Math.round(per / value);
    const slow = Math.round(per / min);
    const fast = Math.round(per / max);
    if (p > slow) return { verdict: "low", off: min - value };
    if (p < fast) return { verdict: "high", off: value - max };
    return { verdict: "ok", off: 0 };
  }
  const r = kind === "pace" ? (x) => Math.round(x * 36) / 10 : Math.round; // bici: km/h con un decimale
  v = r(v); a = r(a); b = r(b);
  if (v < a) return { verdict: "low", off: min - value };
  if (v > b) return { verdict: "high", off: value - max };
  return { verdict: "ok", off: 0 };
}

/** Quanto si è fuori dall'obiettivo, in parole: «di 3 s/km», «di 1,2 km/h», «di 5 bpm». */
export function offText(e, sport = "running") {
  if (!e?.off || !e.lo) return "";
  if (e.kind === "hr") return `di ${Math.round(e.off)} bpm`;
  if (e.kind === "cadence") return `di ${Math.round(e.off)} ${sport === "cycling" ? "rpm" : "passi/min"}`;
  if (e.kind === "power") return `di ${Math.round(e.off)} W`;
  if (sport === "cycling") return `di ${(e.off * 3.6).toFixed(1).replace(".", ",")} km/h`;
  // passo: differenza in secondi tra il passo fatto e il limite più vicino
  const per = sport === "swimming" ? 100 : 1000;
  const limit = e.verdict === "high" ? e.hi : e.lo;
  // come si leggono i passi sullo schermo (secondi interi), così i conti tornano con quello che vedi
  const r = Math.abs(Math.round(per / e.speed) - Math.round(per / limit));
  const unit = sport === "swimming" ? "100 m" : "km";
  if (!r) return "";
  return r < 60 ? `di ${r} s/${unit}` : `di ${mmss(r)} min/${unit}`;
}

/**
 * Unisce i giri consecutivi dello stesso step (es. riscaldamento spezzato dall'auto-lap)
 * e li confronta con l'obiettivo dello step.
 * Ritorna [{ step, type, rep, reps, distance, duration, speed, hr, cadence, power, from, to, lo, hi, kind, verdict, laps }].
 * from e to: inizio e fine dello step sul cronometro, in secondi (lo stesso tempo dei grafici).
 * verdict: "ok" nel range, "high" sopra (più veloce / FC più alta), "low" sotto, null senza obiettivo.
 */
export function executedSteps(laps, workout, sport = "running") {
  const fit = fitStepList(workout);
  const groups = [];
  for (const lap of laps || []) {
    // i giri dopo la fine dell'allenamento (l'orologio continua a registrare, spesso con un giro per km)
    // non corrispondono a nessuno step: li si mette tutti insieme in un unico gruppo
    const idx = fit[lap.wktStepIndex] ? lap.wktStepIndex : "extra";
    const last = groups[groups.length - 1];
    if (last && last.idx === idx) last.laps.push(lap);
    else groups.push({ idx, laps: [lap] });
  }
  const seen = new Map();
  // media di un valore dei giri, pesata sulla loro durata
  const mean = (list, get) => {
    const ok = list.filter((l) => get(l) && l.duration);
    const w = ok.reduce((t, l) => t + l.duration, 0);
    return w ? ok.reduce((t, l) => t + get(l) * l.duration, 0) / w : null;
  };
  let clock = 0; // tempo del cronometro all'inizio dello step
  return groups.map((g) => {
    const entry = g.idx === "extra" ? null : fit[g.idx];
    const st = entry?.step || null;
    const distance = g.laps.reduce((t, l) => t + (l.distance || 0), 0);
    const duration = g.laps.reduce((t, l) => t + (l.duration || 0), 0);
    const from = clock;
    clock += duration;
    const hr = mean(g.laps, (l) => l.averageHR);
    const cadence = mean(g.laps, (l) => (sport === "cycling" ? l.averageBikeCadence : l.averageRunCadence));
    const power = mean(g.laps, (l) => l.averagePower);
    const speed = duration > 0 ? distance / duration : 0;
    const n = (seen.get(g.idx) || 0) + 1;
    seen.set(g.idx, n);
    const reps = entry?.reps?.length ? entry.reps.reduce((t, r) => t * r, 1) : 1;
    const type = st?.stepType?.stepTypeKey || String(g.laps[0]?.intensityType || "").toLowerCase() || "interval";
    const tkey = st?.targetType?.workoutTargetTypeKey;
    const lo = Math.min(st?.targetValueOne || 0, st?.targetValueTwo || 0) || Math.max(st?.targetValueOne || 0, st?.targetValueTwo || 0);
    const hi = Math.max(st?.targetValueOne || 0, st?.targetValueTwo || 0);
    let j = null;
    let kind = null;
    if (tkey === "pace.zone" || tkey === "speed.zone") { kind = "pace"; j = judge(speed, lo, hi, "pace", sport); }
    else if (tkey === "heart.rate.zone") { kind = "hr"; j = judge(hr, lo, hi, "hr", sport); }
    else if (tkey === "cadence") { kind = "cadence"; j = judge(cadence, lo, hi, "cadence", sport); }
    else if (tkey === "power.zone") { kind = "power"; j = judge(power, lo, hi, "power", sport); }
    const verdict = j?.verdict || null;
    return {
      step: st, type, extra: !st,
      rep: n, reps, distance, duration, speed, hr, cadence, power, from, to: clock, verdict, off: j?.off || 0, kind, lo, hi, laps: g.laps,
    };
  });
}

/**
 * Media ed estremi di un parametro nel tratto [from, to] di un'attività: { avg, lo, hi } o null.
 * - stopZero: lo zero vuol dire «fermo» (cadenza, lunghezza del passo…), quindi non conta
 * - pace: i valori sono secondi per km (o 100 m): la media giusta è quella delle velocità
 * lo e hi lasciano fuori l'1% dei valori più lontani, di solito errori del sensore.
 */
export function seriesStats(values, time, from, to, { stopZero = false, pace = false } = {}) {
  const vals = [];
  let sum = 0;
  let weight = 0;
  values.forEach((v, i) => {
    const t = time[i];
    if (v === null || v === undefined || t === null || t === undefined || t < from || t > to) return;
    if (stopZero && v === 0) return;
    vals.push(v);
    const next = time[i + 1];
    const w = next > t ? Math.min(next - t, 60) : 1; // quanto dura questo valore
    sum += w * (pace ? 1 / v : v);
    weight += w;
  });
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  return {
    avg: pace ? weight / sum : sum / weight,
    lo: vals[Math.floor(vals.length * 0.01)],
    hi: vals[Math.max(0, Math.ceil(vals.length * 0.99) - 1)],
  };
}

/** «da 120 a 174 passi/min»: l'unità si scrive una volta sola. */
export function rangeText(a, b) {
  const split = (x) => /^([-+\d.,:]+)(.*)$/.exec(x) || [x, x, ""];
  const [, na, ua] = split(a);
  const [, , ub] = split(b);
  return `da ${ua === ub ? na : a} a ${b}`;
}

/**
 * Le pause del cronometro: [{ i, t, seconds }], dove i è il primo punto dopo la ripartenza e t il suo tempo.
 * In pausa il tempo reale va avanti e quello del cronometro no: la differenza è la durata della pausa.
 */
export function findPauses(time, elapsed, min = 4) {
  const out = [];
  let p = -1; // ultimo punto con tutti e due i tempi
  for (let i = 0; i < time.length; i++) {
    if (typeof time[i] !== "number" || typeof elapsed[i] !== "number") continue;
    if (p >= 0) {
      const seconds = (elapsed[i] - elapsed[p]) - (time[i] - time[p]);
      if (seconds >= min) out.push({ i, t: time[i], seconds });
    }
    p = i;
  }
  return out;
}

/** Distanza percorsa in ogni punto, dalla velocità: per i report che non hanno la distanza di Garmin. */
export function distanceFromSpeed(time, speed) {
  let d = 0;
  return time.map((t, i) => {
    if (i > 0 && t > time[i - 1]) d += ((speed[i] || 0) + (speed[i - 1] || 0)) / 2 * Math.min(t - time[i - 1], 60);
    return d;
  });
}

/**
 * Velocità media di ogni tratto lungo `size` metri: [{ n, from, to, meters, speed }] (from e to: tempi del cronometro).
 * L'ultimo tratto è quello che resta; se è cortissimo (meno di un ventesimo) si unisce al precedente.
 */
export function splitByDistance(time, dist, size) {
  const pts = [];
  for (let i = 0; i < time.length; i++) {
    if (typeof time[i] !== "number" || typeof dist[i] !== "number") continue;
    const last = pts[pts.length - 1];
    if (!last || (dist[i] >= last.d && time[i] >= last.t)) pts.push({ t: time[i], d: dist[i] });
  }
  if (pts.length < 2) return [];
  const end = pts[pts.length - 1];
  const out = [];
  const add = (a, b) => { if (b.t > a.t && b.d > a.d) out.push({ n: out.length + 1, from: a.t, to: b.t, meters: b.d - a.d, speed: (b.d - a.d) / (b.t - a.t) }); };
  let start = pts[0];
  let next = size;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    while (b.d >= next && b.d > a.d) {
      const cut = { d: next, t: a.t + (b.t - a.t) * ((next - a.d) / (b.d - a.d)) };
      add(start, cut);
      start = cut;
      next += size;
    }
  }
  const rest = end.d - start.d;
  if (rest < size / 20 && out.length) {
    const l = out.pop();
    add({ t: l.from, d: end.d - rest - l.meters }, end);
  } else add(start, end);
  return out;
}

/**
 * Gli step eseguiti, da disegnare sui grafici: [{ kind, from, to, lo, hi, speed, hr, cadence, power, type, rep, reps, extra }].
 * kind è null se lo step non ha un obiettivo in numeri (libero, zona di Garmin senza limiti, oltre il piano); passo in m/s.
 */
export function chartTargets(laps, workout, sport = "running") {
  return executedSteps(laps, workout, sport).filter((e) => e.to > e.from)
    .map(({ kind, from, to, lo, hi, speed, hr, cadence, power, type, rep, reps, extra }) => ({ kind: lo > 0 ? kind : null, from, to, lo, hi, speed, hr, cadence, power, type, rep, reps, extra }));
}

/**
 * Un valore rispetto all'obiettivo [a, b], nelle unità dello schermo e confrontati come si leggono (digits decimali).
 * invert: valori più alti = più lento (passo). Ritorna { state: "ok"|"above"|"below", off } con off sempre >= 0.
 */
export function againstTarget(v, a, b, { invert = false, digits = 0 } = {}) {
  const r = (x) => Math.round(x * 10 ** digits) / 10 ** digits;
  const x = r(v);
  if (x < r(a)) return { state: invert ? "above" : "below", off: r(r(a) - x) };
  if (x > r(b)) return { state: invert ? "below" : "above", off: r(x - r(b)) };
  return { state: "ok", off: 0 };
}

/** Media di `values` nei secondi attorno al punto i (senza uscire da [from, to]): toglie il ballo del valore istantaneo. */
export function smoothAt(values, time, i, from, to, { half = 15, stopZero = false, pace = false } = {}) {
  let sum = 0;
  let n = 0;
  const add = (j) => {
    const v = values[j];
    if (typeof v !== "number" || (stopZero && v === 0)) return;
    sum += pace ? 1 / v : v;
    n++;
  };
  const ok = (j) => typeof time[j] === "number" && Math.abs(time[j] - time[i]) <= half && time[j] >= from && time[j] < to;
  for (let j = i; j >= 0 && ok(j); j--) add(j);
  for (let j = i + 1; j < time.length && ok(j); j++) add(j);
  return n ? (pace ? n / sum : sum / n) : null;
}
