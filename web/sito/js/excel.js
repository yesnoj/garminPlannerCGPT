/*
 * Lettura e scrittura dell'Excel del piano, nello stesso formato dell'app desktop:
 *   foglio "Workouts":   Week | Date | Session | Sport | Description | Steps | WorkoutId | WorkoutScheduleId | ScheduledDate
 *   foglio "Parameters": Key | Metric | Expression | Notes
 * Gli altri fogli (Info, Esempi DSL, ...) vengono conservati cosi' come sono.
 * Usa SheetJS (window.XLSX, caricato da vendor/xlsx.full.min.js).
 */

export const WORKOUT_COLUMNS = [
  "Week", "Date", "Session", "Sport", "Description", "Steps", "WorkoutId", "WorkoutScheduleId", "ScheduledDate",
];
export const PARAM_COLUMNS = ["Key", "Metric", "Expression", "Notes"];

import { athleteFromRows, athleteToRows } from "./athlete.js";

const pad = (n) => String(n).padStart(2, "0");

/** Data Excel (numero seriale) -> "YYYY-MM-DD". */
function serialToIso(serial) {
  const d = window.XLSX.SSF.parse_date_code(serial);
  return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : "";
}

/** "YYYY-MM-DD" -> numero seriale Excel (senza problemi di fuso orario). */
function isoToSerial(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000;
}

/** Normalizza una data qualsiasi in "YYYY-MM-DD" ("" se vuota, testo originale se non riconosciuta). */
export function normalizeDate(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return serialToIso(value);
  const s = String(value).trim();
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return s;
}

function cellText(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" && Number.isInteger(v)) return String(v);
  return String(v);
}

// Nomi di colonna accettati oltre a quelli giusti (maiuscole e spazi non contano)
const WORKOUT_ALIASES = {
  week: "Week", settimana: "Week", sett: "Week",
  date: "Date", data: "Date", giorno: "Date",
  session: "Session", sessione: "Session", sess: "Session",
  sport: "Sport", attivita: "Sport", "attività": "Sport",
  description: "Description", descrizione: "Description", nome: "Description", titolo: "Description", name: "Description",
  steps: "Steps", step: "Steps", passi: "Steps", fasi: "Steps", allenamento: "Steps", dsl: "Steps",
  workoutid: "WorkoutId", workoutscheduleid: "WorkoutScheduleId", scheduleddate: "ScheduledDate",
};
const PARAM_ALIASES = {
  key: "Key", chiave: "Key", nome: "Key", name: "Key", parametro: "Key",
  metric: "Metric", metrica: "Metric", tipo: "Metric", type: "Metric",
  expression: "Expression", valore: "Expression", value: "Expression", espressione: "Expression",
  notes: "Notes", note: "Notes", nota: "Notes", descrizione: "Notes",
};
const norm = (h) => String(h ?? "").trim().toLowerCase().replace(/[\s_]+/g, "");

/** Intestazioni del foglio: { map: colonna originale -> nome giusto, renamed, unknown, missing }. */
function readHeaders(ws, columns, aliases) {
  const XLSX = window.XLSX;
  const head = (XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false })[0] || []).map((h) => String(h ?? "").trim()).filter(Boolean);
  const map = {};
  const renamed = [];
  const unknown = [];
  for (const h of head) {
    const exact = columns.find((c) => c === h);
    const to = exact || aliases[norm(h)] || columns.find((c) => norm(c) === norm(h));
    if (to && !Object.values(map).includes(to)) {
      map[h] = to;
      if (to !== h) renamed.push({ from: h, to });
    } else {
      unknown.push(h);
    }
  }
  const found = new Set(Object.values(map));
  return { head, map, renamed, unknown, missing: columns.filter((c) => !found.has(c)) };
}

function sheetRows(ws, raw) {
  return window.XLSX.utils.sheet_to_json(ws, { raw, defval: "", blankrows: false });
}

/** Legge un file .xlsx. Ritorna { workouts, params, workbook, sheetName }. */
export async function readPlan(file) {
  const XLSX = window.XLSX;
  if (file.size > 15 * 1024 * 1024) throw new Error("il file supera i 15 MB: non sembra un piano di allenamento");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === "workouts");
  if (!sheetName) {
    throw new Error(`nel file manca il foglio "Workouts" (fogli trovati: ${wb.SheetNames.join(", ")})`);
  }
  const wHead = readHeaders(wb.Sheets[sheetName], [...WORKOUT_COLUMNS, "GarminHash"], WORKOUT_ALIASES);
  wHead.missing = wHead.missing.filter((c) => c !== "GarminHash");
  const workouts = sheetRows(wb.Sheets[sheetName], true).map((r) => {
    const row = {};
    for (const [k, v] of Object.entries(r)) {
      const key = String(k).trim();
      row[wHead.map[key] || key] = v;
    }
    for (const col of WORKOUT_COLUMNS) if (!(col in row)) row[col] = "";
    // impronta di cosa è stato caricato su Garmin (per accorgersi delle modifiche anche su un altro computer)
    if (row.GarminHash !== undefined) {
      if (String(row.GarminHash).trim()) row._gcHash = String(row.GarminHash).trim();
      delete row.GarminHash;
    }
    row.Date = normalizeDate(row.Date);
    row.ScheduledDate = normalizeDate(row.ScheduledDate);
    for (const col of ["Week", "Session", "WorkoutId", "WorkoutScheduleId", "Sport", "Description", "Steps"]) {
      row[col] = cellText(row[col]);
    }
    return row;
  }).filter((r) => WORKOUT_COLUMNS.some((c) => String(r[c]).trim() !== ""));

  const pName = wb.SheetNames.find((n) => n.toLowerCase() === "parameters");
  const pHead = pName ? readHeaders(wb.Sheets[pName], PARAM_COLUMNS, PARAM_ALIASES) : null;
  const params = pName
    ? sheetRows(wb.Sheets[pName], false).map((r) => {
      const p = {};
      for (const [k, v] of Object.entries(r)) {
        const col = pHead.map[String(k).trim()];
        if (col) p[col] = cellText(v ?? "").trim();
      }
      for (const col of PARAM_COLUMNS) if (!(col in p)) p[col] = "";
      return p;
    }).filter((p) => p.Key !== "")
    : [];
  const aName = wb.SheetNames.find((n) => n.trim().toLowerCase() === "atleta");
  const athlete = aName
    ? athleteFromRows(XLSX.utils.sheet_to_json(wb.Sheets[aName], { header: 1, raw: false, blankrows: false }).slice(1))
    : null;
  // com'era fatto il file, per il controllo del piano (plan-check.js)
  const report = { sheetNames: wb.SheetNames, workoutSheet: sheetName, workoutHeaders: wHead, paramSheet: pName || null, paramHeaders: pHead };
  return { workouts, params, workbook: wb, sheetName, report, athlete };
}

function buildWorkoutSheet(workouts) {
  const XLSX = window.XLSX;
  const extra = [];
  for (const w of workouts) {
    for (const k of Object.keys(w)) {
      if (!WORKOUT_COLUMNS.includes(k) && !k.startsWith("_") && !extra.includes(k)) extra.push(k);
    }
  }
  const withHash = workouts.some((w) => w._gcHash && String(w._gcHash).startsWith("h1:"));
  const header = [...WORKOUT_COLUMNS, ...extra, ...(withHash ? ["GarminHash"] : [])];
  const aoa = [header];
  for (const w of workouts) {
    aoa.push(header.map((col) => {
      if (col === "GarminHash") return String(w._gcHash || "").startsWith("h1:") ? w._gcHash : "";
      const v = w[col] ?? "";
      if ((col === "Week" || col === "Session") && /^\d+$/.test(String(v).trim())) return Number(v);
      return v;
    }));
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Date come vere date Excel, formato gg/mm/aaaa come nell'app desktop
  for (const col of ["Date", "ScheduledDate"]) {
    const c = header.indexOf(col);
    workouts.forEach((w, i) => {
      const serial = isoToSerial(String(w[col] || ""));
      if (serial === null) return;
      ws[XLSX.utils.encode_cell({ r: i + 1, c })] = { t: "n", v: serial, z: "DD/MM/YYYY" };
    });
  }
  ws["!cols"] = header.map((h) => ({ wch: { Steps: 50, Description: 34, Date: 12 }[h] || 12 }));
  return ws;
}

function buildParamSheet(params) {
  const XLSX = window.XLSX;
  const aoa = [PARAM_COLUMNS, ...params.map((p) => PARAM_COLUMNS.map((c) => p[c] ?? ""))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Expression come testo: "6:30" non deve diventare un orario
  params.forEach((p, i) => {
    ws[XLSX.utils.encode_cell({ r: i + 1, c: 2 })] = { t: "s", v: String(p.Expression ?? ""), z: "@" };
  });
  ws["!cols"] = [{ wch: 18 }, { wch: 10 }, { wch: 14 }, { wch: 50 }];
  return ws;
}

/** Crea il file .xlsx e lo fa scaricare. `baseWorkbook` conserva gli altri fogli. */
export function downloadPlan(filename, workouts, params, baseWorkbook = null, athlete = null) {
  const XLSX = window.XLSX;
  const wb = XLSX.utils.book_new();
  const others = baseWorkbook
    ? baseWorkbook.SheetNames.filter((n) => !["workouts", "parameters", "atleta"].includes(n.trim().toLowerCase()))
    : [];
  XLSX.utils.book_append_sheet(wb, buildWorkoutSheet(workouts), "Workouts");
  XLSX.utils.book_append_sheet(wb, buildParamSheet(params), "Parameters");
  if (athlete) {
    const ws = XLSX.utils.aoa_to_sheet(athleteToRows(athlete));
    ws["!cols"] = [{ wch: 16 }, { wch: 50 }];
    XLSX.utils.book_append_sheet(wb, ws, "Atleta");
  }
  for (const name of others) XLSX.utils.book_append_sheet(wb, baseWorkbook.Sheets[name], name);
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}
