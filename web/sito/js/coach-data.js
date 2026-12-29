/*
 * Scheda «Allievi»: conti su piano e attività di un allievo (senza pagina, per i test).
 *
 * planned: [{ key, date: "YYYY-MM-DD", sport, title, meters, seconds, ... }]  (dal piano)
 * acts:    [{ id, date: "YYYY-MM-DD", sport, title, distance, duration, ... }] (da Garmin, visibili ai follower)
 * Un'attività vale per un allenamento previsto se è dello stesso giorno e dello stesso sport.
 */

const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
/** Lunedì della settimana del giorno dato. */
export const mondayOf = (s) => { const d = parseYmd(s); return addDays(s, -((d.getDay() + 6) % 7)); };
export const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

/** Sport di base da un tipo di attività o di allenamento Garmin. */
export function sportBase(k) {
  const t = String(k ?? "").toLowerCase();
  if (!t) return null;
  if (/swim/.test(t)) return "swimming";
  if (/cycl|bik|ride|spin/.test(t)) return "cycling";
  if (/run|treadmill|track/.test(t)) return "running";
  return t;
}

/** Attività dell'elenco di Garmin → forma semplice. */
export function simpleActivity(a) {
  const typeKey = a?.activityType?.typeKey || "";
  return {
    id: a.activityId,
    title: a.activityName || "Attività",
    date: String(a.startTimeLocal || "").slice(0, 10),
    time: String(a.startTimeLocal || "").slice(11, 16),
    typeKey,
    sport: sportBase(typeKey),
    distance: Number(a.distance) || 0,
    duration: Number(a.duration) || 0,
    speed: Number(a.averageSpeed) || 0,
    hr: Number(a.averageHR) || 0,
    location: a.locationName || "",
  };
}

/**
 * Abbina previsto e fatto. Ritorna:
 *   items: [{ date, plan|null, act|null, status }] ordinati per giorno
 *     status: "done" (fatto), "missed" (giorno passato, non fatto), "today" (oggi, non ancora fatto),
 *             "todo" (nei prossimi giorni), "extra" (attività senza allenamento previsto)
 */
export function matchPlan(planned, acts, today) {
  const byDate = new Map();
  const add = (d, k, v) => { if (!byDate.has(d)) byDate.set(d, { plans: [], acts: [] }); byDate.get(d)[k].push(v); };
  for (const p of planned) add(p.date, "plans", p);
  for (const a of acts) add(a.date, "acts", a);
  const items = [];
  for (const date of [...byDate.keys()].sort()) {
    const { plans, acts: dayActs } = byDate.get(date);
    const used = new Set();
    for (const p of plans) {
      const a = dayActs.find((x) => !used.has(x) && (!x.sport || !p.sport || x.sport === p.sport));
      if (a) { used.add(a); items.push({ date, plan: p, act: a, status: "done" }); }
      else items.push({ date, plan: p, act: null, status: date < today ? "missed" : date === today ? "today" : "todo" });
    }
    for (const a of dayActs) if (!used.has(a)) items.push({ date, plan: null, act: a, status: "extra" });
  }
  return items;
}

/** Numeri della panoramica di un allievo. */
export function athleteStats(items, today) {
  const week0 = mondayOf(today);
  const inWeek = (d) => d >= week0 && d <= addDays(week0, 6);
  const planned = items.filter((i) => i.plan);
  const week = planned.filter((i) => inWeek(i.date));
  const weekDue = week.filter((i) => i.date < today || i.status === "done");
  const last28 = planned.filter((i) => i.date < today && i.date >= addDays(today, -28));
  const acts = items.filter((i) => i.act).map((i) => i.act).sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1));
  const lastAct = acts[0] || null;
  const missed7 = planned.filter((i) => i.status === "missed" && i.date >= addDays(today, -7));
  const upcoming = planned.filter((i) => i.date >= today && i.status !== "done");
  const weekActs = items.filter((i) => i.act && inWeek(i.date));
  return {
    week0,
    weekPlanned: week.length,
    weekDone: week.filter((i) => i.status === "done").length,
    weekDue: weekDue.length,
    weekLeft: week.filter((i) => i.status === "today" || i.status === "todo").length,
    weekMeters: weekActs.reduce((t, i) => t + i.act.distance, 0),
    weekSeconds: weekActs.reduce((t, i) => t + i.act.duration, 0),
    weekPlannedMeters: week.reduce((t, i) => t + (i.plan.meters || 0), 0),
    weekPlannedSeconds: week.reduce((t, i) => t + (i.plan.seconds || 0), 0),
    rate28: last28.length ? last28.filter((i) => i.status === "done").length / last28.length : null,
    done28: last28.filter((i) => i.status === "done").length,
    total28: last28.length,
    lastAct,
    daysSinceLast: lastAct ? daysBetween(lastAct.date, today) : null,
    missed7: missed7.length,
    upcoming: upcoming.length,
  };
}

/** Segnalazioni da guardare: [{ level: "warn"|"bad"|"info", text }]. */
export function athleteAlerts(st) {
  const out = [];
  if (st.missed7 >= 2) out.push({ level: "bad", text: `${st.missed7} allenamenti saltati negli ultimi 7 giorni` });
  else if (st.missed7 === 1) out.push({ level: "warn", text: "1 allenamento saltato negli ultimi 7 giorni" });
  if (st.daysSinceLast !== null && st.daysSinceLast >= 5) out.push({ level: "warn", text: `Nessuna attività da ${st.daysSinceLast} giorni` });
  if (st.lastAct === null) out.push({ level: "warn", text: "Nessuna attività visibile nelle ultime settimane" });
  if (!st.upcoming) out.push({ level: "info", text: "Nessun allenamento in programma: il piano è finito?" });
  return out;
}
