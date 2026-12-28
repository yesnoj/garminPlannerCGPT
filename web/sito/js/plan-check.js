/*
 * Controllo del piano: tutto quello che in un Excel (o in un piano online) non va,
 * in un elenco solo, con il punto esatto da correggere.
 *
 * checkPlan(plan) -> [{ level, where, title, text }]
 *   level: "error" (non si può caricare su Garmin) | "warn" (da controllare) | "info" (sistemato da solo)
 *   where: { kind: "file" } | { kind: "workout", index, line? } | { kind: "param", index }
 *
 * plan = { workouts, params, report? }  (report arriva da excel.js readPlan, quando il piano viene da un file)
 * Funzioni pure: si provano in Node.
 */
import { workoutProblems, isValidDate, isBlank } from "./dsl.js";
import { checkParam } from "./params-ui.js";

const KNOWN_SPORTS = ["running", "corsa", "run", "cycling", "bici", "bike", "ciclismo", "swimming", "nuoto", "swim"];
const sportKnown = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  return !s || KNOWN_SPORTS.some((k) => s === k || s.includes(k) || s.includes("cicl"));
};

/** Come chiamare un allenamento nei messaggi: «W2S3 Ripetute 5×1000» (riga Excel 4). */
/** Una data come l'ha scritta l'utente: "2027-02-31" -> "31/02/2027". */
export const showDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? "").trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v ?? "");
};

export function workoutLabel(row, index) {
  const ws = [row.Week, row.Session].some((x) => String(x ?? "").trim())
    ? `W${String(row.Week ?? "").trim()}S${String(row.Session ?? "").trim()} ` : "";
  const name = String(row.Description ?? "").trim() || "(senza nome)";
  return `${ws}${name.length > 48 ? `${name.slice(0, 47)}…` : name}`;
}

/** Numero di riga dello step indicato in un messaggio del parser ("riga 3: ..."), se c'è. */
export const lineOf = (msg) => {
  const m = /^riga (\d+)/i.exec(String(msg));
  return m ? Number(m[1]) : null;
};

export function checkPlan(plan) {
  const out = [];
  const { workouts = [], params = [], report = null } = plan;
  const add = (level, where, title, text) => out.push({ level, where, title, text });

  // --- com'è fatto il file ---
  if (report) {
    const wh = report.workoutHeaders;
    for (const r of wh?.renamed || []) {
      add("info", { kind: "file" }, `Colonna «${r.from}»`, `Letta come «${r.to}». Salvando l'Excel prenderà il nome giusto.`);
    }
    for (const u of wh?.unknown || []) {
      add("warn", { kind: "file" }, `Colonna «${u}» non riconosciuta`,
        "Viene ignorata. Le colonne del foglio Workouts sono: Week, Date, Session, Sport, Description, Steps (più quelle che usa il sito per Garmin).");
    }
    if (wh && wh.missing.includes("Steps")) {
      add("error", { kind: "file" }, "Manca la colonna «Steps»",
        "È quella con gli step degli allenamenti (es. «interval: 5min @ Z3»): senza, gli allenamenti risultano vuoti. Controlla il nome della colonna nel foglio Workouts.");
    }
    if (wh && wh.missing.includes("Description")) {
      add("warn", { kind: "file" }, "Manca la colonna «Description»", "Gli allenamenti non hanno un nome: su Garmin si chiameranno solo con settimana e sessione.");
    }
    if (wh && wh.missing.includes("Date")) {
      add("warn", { kind: "file" }, "Manca la colonna «Date»", "Senza data gli allenamenti non si possono mettere nel calendario di Garmin.");
    }
    if (!report.paramSheet) {
      add("warn", { kind: "file" }, "Manca il foglio «Parameters»",
        "Uso le zone predefinite (Z1–Z5, Power_Z, Swim_Z, HR_Z): controlla nella scheda Parametri che i valori siano i tuoi.");
    } else {
      for (const r of report.paramHeaders?.renamed || []) {
        add("info", { kind: "file" }, `Colonna «${r.from}» dei Parameters`, `Letta come «${r.to}».`);
      }
      for (const c of ["Key", "Expression"]) {
        if (report.paramHeaders?.missing.includes(c)) {
          add("error", { kind: "file" }, `Manca la colonna «${c}» nel foglio Parameters`,
            c === "Key" ? "Senza i nomi dei parametri (Z1, Z2, …) non si possono leggere." : "Senza i valori dei parametri (es. 5:30) non si possono usare.");
        }
      }
    }
  }
  if (!workouts.length) add("warn", { kind: "file" }, "Nessun allenamento", "Il foglio Workouts non ha righe con dati.");

  // --- allenamenti ---
  const seen = new Map();
  workouts.forEach((row, index) => {
    const name = workoutLabel(row, index);
    const where = { kind: "workout", index };
    if (isBlank(row.Steps)) {
      add("error", where, name, "Non ha step: scrivili nella colonna Steps (es. «warmup: 10min @ Z2»).");
    } else {
      for (const p of workoutProblems(row, params)) add("error", { ...where, line: lineOf(p) }, name, p);
    }
    if (isBlank(row.Date)) add("warn", where, name, "Senza data: non si potrà mettere nel calendario di Garmin.");
    else if (!isValidDate(row.Date)) add("error", where, name, `Data non valida: «${showDate(row.Date)}» (scrivila come 14/01/2027).`);
    if (!sportKnown(row.Sport)) add("warn", where, name, `Sport «${row.Sport}» non riconosciuto: lo tratto come corsa (usa corsa, bici o nuoto).`);
    for (const c of ["Week", "Session"]) {
      const v = String(row[c] ?? "").trim();
      if (v && !/^\d+(\.0+)?$/.test(v)) add("warn", where, name, `${c === "Week" ? "Settimana" : "Sessione"} «${v}» non è un numero intero.`);
    }
    const ws = `${String(row.Week ?? "").trim()}|${String(row.Session ?? "").trim()}`;
    if (ws !== "|") {
      if (seen.has(ws)) add("warn", where, name, `Stessa settimana e sessione di «${workoutLabel(workouts[seen.get(ws)], seen.get(ws))}»: su Garmin avrebbero lo stesso prefisso.`);
      else seen.set(ws, index);
    }
  });

  // --- parametri ---
  params.forEach((p, index) => {
    const r = checkParam(p, params);
    if (!r.ok) add("error", { kind: "param", index }, `Parametro «${String(p.Key ?? "").trim() || "(senza nome)"}»`, r.text);
  });

  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

/** Riassunto per un avviso breve: «3 errori, 2 avvisi». */
export function summary(issues) {
  const n = (l) => issues.filter((i) => i.level === l).length;
  const parts = [];
  if (n("error")) parts.push(n("error") === 1 ? "1 errore" : `${n("error")} errori`);
  if (n("warn")) parts.push(n("warn") === 1 ? "1 avviso" : `${n("warn")} avvisi`);
  return parts.join(", ");
}
