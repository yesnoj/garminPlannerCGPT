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
 * Valore fatto rispetto all'obiettivo [lo, hi], con un minimo di tolleranza per gli arrotondamenti
 * (un passo medio di 5:25,4 si legge «5:25» e deve risultare dentro 5:20-5:25).
 * tolRel: frazione del limite (0,6% ≈ 2 s/km al passo di 5:30); tolAbs: unità intere (bpm, passi/min).
 * Ritorna { verdict: "ok"|"low"|"high", off: quanto è fuori dal limite (stesse unità del valore) } o null.
 */
function judge(value, lo, hi, tolRel = 0, tolAbs = 0) {
  if (!value || (!lo && !hi)) return null;
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  if (value < min * (1 - tolRel) - tolAbs) return { verdict: "low", off: min - value };
  if (value > max * (1 + tolRel) + tolAbs) return { verdict: "high", off: value - max };
  return { verdict: "ok", off: 0 };
}

// negli step tranquilli andare più piano del previsto va bene (recupero camminato, riscaldamento più lento)
const EASY_TYPES = new Set(["warmup", "cooldown", "recovery", "rest"]);

/** Quanto si è fuori dall'obiettivo, in parole: «di 3 s/km», «di 1,2 km/h», «di 5 bpm». */
export function offText(e, sport = "running") {
  if (!e?.off || !e.lo) return "";
  if (e.kind === "hr") return `di ${Math.round(e.off)} bpm`;
  if (e.kind === "cadence") return `di ${Math.round(e.off)} passi/min`;
  if (sport === "cycling") return `di ${(e.off * 3.6).toFixed(1).replace(".", ",")} km/h`;
  // passo: differenza in secondi tra il passo fatto e il limite più vicino
  const per = sport === "swimming" ? 100 : 1000;
  const limit = e.verdict === "high" || e.verdict === "fast" ? e.hi : e.lo;
  // come si leggono i passi sullo schermo (secondi interi), così i conti tornano con quello che vedi
  const r = Math.abs(Math.round(per / e.speed) - Math.round(per / limit));
  return r ? `di ${r} s/${sport === "swimming" ? "100 m" : "km"}` : "";
}

/**
 * Unisce i giri consecutivi dello stesso step (es. riscaldamento spezzato dall'auto-lap)
 * e li confronta con l'obiettivo dello step.
 * Ritorna [{ step, type, rep, reps, distance, duration, speed, hr, cadence, target, verdict, laps }].
 * verdict: "ok" nel range, "high" sopra (più veloce / FC più alta), "low" sotto, null senza obiettivo.
 */
export function executedSteps(laps, workout) {
  const fit = fitStepList(workout);
  const groups = [];
  for (const lap of laps || []) {
    const idx = lap.wktStepIndex;
    const last = groups[groups.length - 1];
    if (last && idx !== null && idx !== undefined && last.idx === idx) last.laps.push(lap);
    else groups.push({ idx, laps: [lap] });
  }
  const seen = new Map();
  return groups.map((g) => {
    const entry = g.idx !== null && g.idx !== undefined ? fit[g.idx] : null;
    const st = entry?.step || null;
    const distance = g.laps.reduce((t, l) => t + (l.distance || 0), 0);
    const duration = g.laps.reduce((t, l) => t + (l.duration || 0), 0);
    const hrWeight = g.laps.reduce((t, l) => t + (l.averageHR ? l.duration || 0 : 0), 0);
    const hr = hrWeight ? g.laps.reduce((t, l) => t + (l.averageHR || 0) * (l.averageHR ? l.duration || 0 : 0), 0) / hrWeight : null;
    const cadW = g.laps.reduce((t, l) => t + (l.averageRunCadence ? l.duration || 0 : 0), 0);
    const cadence = cadW ? g.laps.reduce((t, l) => t + (l.averageRunCadence || 0) * (l.averageRunCadence ? l.duration || 0 : 0), 0) / cadW : null;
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
    if (tkey === "pace.zone" || tkey === "speed.zone") { kind = "pace"; j = judge(speed, lo, hi, 0.006); }
    else if (tkey === "heart.rate.zone") { kind = "hr"; j = judge(hr, lo, hi, 0, 1); }
    else if (tkey === "cadence") { kind = "cadence"; j = judge(cadence, lo, hi, 0, 1); }
    let verdict = j?.verdict || null;
    // più piano del previsto in uno step tranquillo: va bene
    if (verdict === "low" && EASY_TYPES.has(type)) verdict = "easy";
    return {
      step: st, type, extra: !st,
      rep: n, reps, distance, duration, speed, hr, cadence, verdict, off: j?.off || 0, kind, lo, hi, laps: g.laps,
    };
  });
}
