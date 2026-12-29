/*
 * Piano mandato dall'allenatore: come si unisce a quello che l'allievo ha già (senza pagina, per i test).
 *
 * Gli allenamenti dell'allenatore hanno `_coachDate`: la data che ha dato lui. Serve a ritrovarli
 * quando manda una versione nuova, anche se l'allievo li ha spostati. Quelli aggiunti dall'allievo
 * non ce l'hanno e non si toccano. Gli id di Garmin restano sull'allenamento, così una versione
 * nuova si aggiorna invece di duplicarsi.
 */

const s = (v) => String(v ?? "").trim();
const GARMIN_KEYS = ["WorkoutId", "WorkoutScheduleId", "ScheduledDate", "_gcHash"];

/** Come l'allenatore riconosce un allenamento (nel suo piano e in quello che l'allievo dice di aver caricato). */
export const coachKey = (row) => [s(row._coachDate ?? row.Date), s(row.Sport), s(row.Description), s(row.Session)].join("|");

const sameContent = (a, b) => ["Sport", "Description", "Steps", "Week", "Session"].every((k) => s(a[k]) === s(b[k]));

/**
 * mine: righe del piano dell'allievo già ricevuto ([] la prima volta)
 * coach: righe appena mandate
 * seed: altre righe dell'allievo già su Garmin (es. lo stesso piano aperto prima da un Excel): se
 *       un allenamento è identico per data, sport e nome si riprendono i suoi id, per non caricarlo due volte
 * Ritorna { rows, added, changed, moved, removed } (added, changed e moved contano solo da oggi in poi).
 */
export function mergeCoachPlan(mine, coach, today, seed = []) {
  const old = mine.filter((r) => r._coachDate !== undefined);
  const own = mine.filter((r) => r._coachDate === undefined);
  const free = new Set(old);
  const match = new Map();
  const pass = (test) => {
    for (const c of coach) {
      if (match.has(c)) continue;
      let best = null;
      for (const o of free) {
        if (!test(c, o)) continue;
        const d = Math.abs(Date.parse(s(o._coachDate)) - Date.parse(s(c.Date))) || 0;
        if (!best || d < best.d) best = { o, d };
      }
      if (best) { match.set(c, best.o); free.delete(best.o); }
    }
  };
  const sameDay = (c, o) => s(c.Date) === s(o._coachDate) && s(c.Sport) === s(o.Sport);
  pass((c, o) => sameDay(c, o) && sameContent(c, o));
  pass((c, o) => sameDay(c, o) && s(c.Description) === s(o.Description));
  pass((c, o) => sameContent(c, o)); // stesso allenamento, altro giorno
  pass(sameDay); // stesso giorno, allenamento cambiato

  const count = { added: 0, changed: 0, moved: 0 };
  const seeds = new Set(seed.filter((r) => s(r.WorkoutId)));
  const rows = coach.map((c) => {
    const row = {};
    // solo colonne vere: niente nomi che in JavaScript hanno un significato speciale
    for (const [k, v] of Object.entries(c)) if (!k.startsWith("_") && !GARMIN_KEYS.includes(k) && !["constructor", "prototype"].includes(k)) row[k] = v;
    for (const k of GARMIN_KEYS) if (!k.startsWith("_")) row[k] = "";
    row._coachDate = s(c.Date);
    const o = match.get(c);
    if (o) {
      for (const k of GARMIN_KEYS) if (o[k] !== undefined) row[k] = o[k];
      const moved = s(o._coachDate) !== s(c.Date);
      // se l'allievo l'aveva spostato e l'allenatore non ha cambiato giorno, resta dove l'ha messo l'allievo
      if (!moved) row.Date = o.Date;
      if (s(row.Date) >= today) {
        if (!sameContent(c, o)) count.changed++;
        else if (moved) count.moved++;
      }
      return row;
    }
    const twin = [...seeds].find((r) => s(r.Date) === s(c.Date) && s(r.Sport) === s(c.Sport) && s(r.Description) === s(c.Description));
    if (twin) {
      seeds.delete(twin);
      for (const k of GARMIN_KEYS) if (twin[k] !== undefined) row[k] = twin[k];
    } else if (s(row.Date) >= today) count.added++;
    return row;
  });
  const gone = [...free];
  const removed = gone.filter((r) => s(r.Date) >= today);
  const past = gone.filter((r) => s(r.Date) < today); // lo storico resta
  const all = [...rows, ...past, ...own].sort((a, b) => (s(a.Date) || "9999").localeCompare(s(b.Date) || "9999"));
  return { rows: all, ...count, removed };
}
