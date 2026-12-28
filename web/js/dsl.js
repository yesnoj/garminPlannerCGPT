/*
 * Parser del DSL dei workout (colonna "Steps") -> JSON Garmin Connect.
 * Port fedele di desktop/dsl_parser.py: per lo stesso input produce lo stesso JSON
 * e gli stessi messaggi d'errore (verificato dai test in web/tests).
 *
 *   warmup: 15min @ Z2
 *   repeat 5:
 *     interval: 1000m @ 4:50-5:00
 *     recovery: 2min @ Z1
 *   cooldown: 10min @ Z1
 *
 * I parametri (foglio "Parameters") sono un array di oggetti
 * { Key, Metric, Expression, Notes }.
 */

// ------------------------------------------------------------
// 0) Errori e utilita'
// ------------------------------------------------------------

export class DSLError extends Error {
  constructor(message, lineNo = null, line = "") {
    const where = lineNo ? `riga ${lineNo}: ` : "";
    const snippet = String(line).trim() ? `  →  «${String(line).trim()}»` : "";
    super(`${where}${message}${snippet}`);
    this.name = "DSLError";
    this.detail = message;
    this.lineNo = lineNo;
    this.line = line;
  }
}

class ValueError extends Error {}

export function isBlank(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === "number" && Number.isNaN(value)) return true;
  return ["", "nan", "none", "<na>"].includes(String(value).trim().toLowerCase());
}

/** float() di Python: accetta solo un numero intero, senza testo in piu'. */
function pyFloat(s) {
  const t = String(s).trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) {
    throw new ValueError(`could not convert string to float: '${s}'`);
  }
  return Number(t);
}

/** int() di Python su una stringa. */
function pyInt(s) {
  const t = String(s).trim();
  if (!/^[+-]?\d+$/.test(t)) throw new ValueError(`invalid literal for int(): '${s}'`);
  return parseInt(t, 10);
}

/** splitlines() di Python. */
function splitLines(text) {
  const parts = String(text).split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (parts.length && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** strip() di Python (spazi Unicode compresi). */
const pyStrip = (s) => String(s).replace(/^\s+|\s+$/g, "");

// ------------------------------------------------------------
// 1) Struttura (repeat annidati)
// ------------------------------------------------------------

const TAB_WIDTH = 2;

function countLeadingSpaces(s) {
  s = s.replace(/\t/g, " ".repeat(TAB_WIDTH));
  return s.length - s.replace(/^ +/, "").length;
}

// "repeat 4:" oppure "repeat 4 skip-last:" (anche "salta-ultimo"): nell'ultima ripetizione
// l'orologio salta l'ultimo recupero/riposo (opzione Garmin skipLastRestStep).
const REPEAT_RE = /^repeat\s+(-?\d+)(\s+(?:skip-last|skiplast|salta-ultimo))?\s*:?\s*$/i;

/**
 * Converte il testo in struttura annidata:
 * step = { lineNo, text }, repeat = { repeat: N, steps: [...], lineNo }.
 */
export function parseStructure(stepsText) {
  const lines = [];
  splitLines(stepsText).forEach((raw, i) => {
    const content = pyStrip(raw);
    if (content === "" || content.startsWith("#")) return;
    lines.push({ lineNo: i + 1, ind: countLeadingSpaces(raw), content, raw });
  });

  if (!lines.length) throw new DSLError("la colonna Steps e' vuota");

  let pos = 0;

  function parseBlock(indent) {
    const items = [];
    while (pos < lines.length) {
      const { lineNo, ind, content, raw } = lines[pos];
      if (ind < indent) break;
      if (ind > indent) {
        throw new DSLError(
          "indentazione inattesa (la riga e' rientrata ma non e' dentro un 'repeat')", lineNo, raw);
      }
      const m = REPEAT_RE.exec(content);
      if (m) {
        const reps = parseInt(m[1], 10);
        if (reps < 1) throw new DSLError(`numero di ripetizioni non valido (${reps})`, lineNo, raw);
        pos += 1;
        if (pos >= lines.length || lines[pos].ind <= indent) {
          throw new DSLError("'repeat' senza step: rientra gli step sotto il repeat", lineNo, raw);
        }
        const children = parseBlock(lines[pos].ind);
        const item = { repeat: reps, steps: children, lineNo };
        if (m[2]) item.skipLast = true;
        items.push(item);
        continue;
      }
      if (content.toLowerCase().startsWith("repeat")) {
        throw new DSLError("sintassi repeat non valida: usa 'repeat N:' (o 'repeat N skip-last:')", lineNo, raw);
      }
      items.push({ lineNo, text: content });
      pos += 1;
    }
    return items;
  }

  const result = parseBlock(lines[0].ind);
  if (pos < lines.length) {
    const { lineNo, raw } = lines[pos];
    throw new DSLError("indentazione incoerente rispetto alla prima riga", lineNo, raw);
  }
  return result;
}

// ------------------------------------------------------------
// 2) Durata
// ------------------------------------------------------------

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const num = (s) => Number(s.replace(",", "."));

export function parseDuration(baseStr) {
  const s = pyStrip(baseStr).toLowerCase();
  const shown = pyStrip(baseStr);

  if (!s) throw new ValueError("durata mancante (es. 10min, 1km, 400m, lap-button)");
  if (["lap-button", "lap button", "lap", "lapbutton"].includes(s)) return ["lap.button", null, null];

  let m;
  if ((m = new RegExp(`^${NUM}\\s*(?:m|mt|metri|meters?)$`).exec(s))) return ["distance", num(m[1]), "meter"];
  if ((m = new RegExp(`^${NUM}\\s*km$`).exec(s))) return ["distance", num(m[1]) * 1000, "kilometer"];
  if ((m = new RegExp(`^${NUM}\\s*(?:h|hr|ora|ore|hours?)$`).exec(s))) return ["time", num(m[1]) * 3600, null];
  if ((m = new RegExp(`^${NUM}\\s*(?:min|mins|minuti|minutes?|'|′|’)$`).exec(s))) return ["time", num(m[1]) * 60, null];
  if ((m = new RegExp(`^${NUM}\\s*(?:s|sec|secs|secondi|seconds?|"|″|”|'')$`).exec(s))) return ["time", num(m[1]), null];

  if ((m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s))) {
    const h = parseInt(m[1] || "0", 10);
    const mi = parseInt(m[2], 10);
    const sec = parseInt(m[3], 10);
    if (sec >= 60 || (m[1] && mi >= 60)) throw new ValueError(`durata non valida '${shown}'`);
    return ["time", h * 3600 + mi * 60 + sec, null];
  }

  throw new ValueError(
    `durata non riconosciuta '${shown}' (usa es. 10min, 30sec, 1h, 1:30, 400m, 5km, lap-button)`);
}

// ------------------------------------------------------------
// 3) Tipi Garmin
// ------------------------------------------------------------

export const STEP_TYPE_IDS = { warmup: 1, cooldown: 2, interval: 3, recovery: 4, rest: 5, repeat: 6 };
export const CONDITION_TYPE_IDS = { "lap.button": 1, time: 2, distance: 3 };
export const SPORT_TYPE_IDS = { running: 1, cycling: 2, swimming: 4 };
export const TARGET_TYPE_IDS = {
  "no.target": 1, "power.zone": 2, cadence: 3, "heart.rate.zone": 4, "speed.zone": 5, "pace.zone": 6,
};

export const STEP_KEYWORDS = {
  warmup: "warmup", riscaldamento: "warmup",
  cooldown: "cooldown", defaticamento: "cooldown",
  interval: "interval", step: "interval", run: "interval",
  bike: "interval", swim: "interval", active: "interval",
  recovery: "recovery", recover: "recovery", recupero: "recovery",
  rest: "rest", riposo: "rest",
};

export function mapStepType(stepKey) {
  const typeKey = STEP_KEYWORDS[pyStrip(stepKey).toLowerCase()] || "interval";
  return { stepTypeId: STEP_TYPE_IDS[typeKey], stepTypeKey: typeKey };
}

// ------------------------------------------------------------
// 4) Parametri
// ------------------------------------------------------------

export function getParameterValue(key, params) {
  if (!Array.isArray(params)) return null;
  const wanted = pyStrip(String(key)).toLowerCase();
  const row = params.find((p) => p && p.Key !== undefined && p.Key !== null
    && pyStrip(String(p.Key)).toLowerCase() === wanted);
  if (!row) return null;
  return isBlank(row.Expression) ? null : pyStrip(String(row.Expression));
}

function getFloatParam(key, params, dflt) {
  const expr = getParameterValue(key, params);
  if (expr !== null) {
    try { return pyFloat(expr); } catch { /* valore non numerico: default */ }
  }
  return dflt;
}

const getPaceTolerance = (p) => getFloatParam("pace_tolerance", p, 10);
const getHrTolerance = (p) => getFloatParam("hr_tolerance", p, 5);
const getHrMax = (p) => getFloatParam("HR_max", p, null);

export function parseSinglePace(s) {
  s = pyStrip(s);
  if (s.includes(":")) {
    const parts = s.split(":");
    if (parts.length === 2) {
      const mi = pyInt(parts[0]);
      const sec = pyInt(parts[1]);
      if (sec >= 60) throw new ValueError(`ritmo non valido '${s}' (i secondi devono essere < 60)`);
      return mi * 60 + sec;
    }
  }
  return pyFloat(s);
}

function parsePaceExpression(expr) {
  expr = pyStrip(expr);
  if (expr.includes("-")) {
    const parts = expr.split("-");
    if (parts.length === 2) return [parseSinglePace(parts[0]), parseSinglePace(parts[1])];
  }
  return [parseSinglePace(expr), null];
}

const paceToMps = (paceSeconds) => (paceSeconds > 0 ? 1000 / paceSeconds : 1);

function parseHrExpression(expr, params) {
  expr = pyStrip(expr);
  let m;
  if ((m = /^(\d+(?:\.\d+)?)%$/.exec(expr))) {
    const pct = Number(m[1]);
    const hrMax = getHrMax(params);
    if (!hrMax) throw new ValueError("zona FC in percentuale ma HR_max non e' definito in Parameters");
    const hr = hrMax * (pct / 100);
    const tol = getHrTolerance(params);
    return [hr - tol, hr + tol];
  }
  if ((m = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)%$/.exec(expr))) {
    const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
    const hrMax = getHrMax(params);
    if (!hrMax) throw new ValueError("zona FC in percentuale ma HR_max non e' definito in Parameters");
    return [hrMax * (a / 100), hrMax * (b / 100)];
  }
  if (expr.includes("-")) {
    const parts = expr.split("-");
    if (parts.length === 2) return [pyFloat(parts[0]), pyFloat(parts[1])].sort((x, y) => x - y);
  }
  const hr = pyFloat(expr);
  const tol = getHrTolerance(params);
  return [hr - tol, hr + tol];
}

function parseRangeExpression(expr) {
  if (expr.includes("-")) {
    const parts = expr.split("-");
    if (parts.length === 2) return [pyFloat(parts[0]), pyFloat(parts[1])];
  }
  return [pyFloat(expr), null];
}

const parsePowerExpression = (expr) => parseRangeExpression(pyStrip(expr).toUpperCase().replace(/W/g, ""));
const parseCadenceExpression = (expr) => parseRangeExpression(pyStrip(expr).toLowerCase().replace(/rpm/g, ""));

function parseSwimPaceExpression(expr, params) {
  expr = pyStrip(pyStrip(expr).toLowerCase().replace(/\/100m/g, ""));
  if (expr.includes("-") && expr.includes(":")) {
    const parts = expr.split("-");
    if (parts.length === 2) {
      const p1 = parseSinglePace(parts[0]);
      const p2 = parseSinglePace(parts[1]);
      const m1 = p1 > 0 ? 100 / p1 : 1;
      const m2 = p2 > 0 ? 100 / p2 : 1;
      return [Math.min(m1, m2), Math.max(m1, m2)];
    }
  }
  if (expr.includes(":")) {
    const pace = parseSinglePace(expr);
    const tolParam = getParameterValue("swim_tolerance", params);
    const tol = tolParam ? pyFloat(tolParam) : 5;
    const slower = pace + tol;
    const faster = pace - tol;
    return [slower > 0 ? 100 / slower : 1, faster > 0 ? 100 / faster : 1];
  }
  throw new ValueError(`ritmo nuoto non valido '${expr}' (usa es. 1:45 o 1:40-1:50)`);
}

// ------------------------------------------------------------
// 5) Target
// ------------------------------------------------------------

function target(key, one = null, two = null, zone = null) {
  return {
    targetType: { workoutTargetTypeId: TARGET_TYPE_IDS[key], workoutTargetTypeKey: key },
    targetValueOne: one,
    targetValueTwo: two,
    zoneNumber: zone,
  };
}

function paceTargetFromExpr(expr, params) {
  const [minSec, maxSec] = parsePaceExpression(expr);
  if (maxSec === null) {
    const tol = getPaceTolerance(params);
    return target("pace.zone", paceToMps(minSec + tol), paceToMps(minSec - tol));
  }
  return target("pace.zone", paceToMps(Math.max(minSec, maxSec)), paceToMps(Math.min(minSec, maxSec)));
}

export function parseTarget(targetStr, params) {
  const raw = pyStrip(targetStr);
  const s = raw.toLowerCase();
  let m;

  if (!s || ["open", "libero", "none"].includes(s)) return target("no.target");

  if ((m = /^z(\d+)$/.exec(s))) {
    const zone = parseInt(m[1], 10);
    if (zone < 1 || zone > 5) throw new ValueError(`zona '${raw}' non valida (usa Z1-Z5)`);
    const expr = getParameterValue(`Z${zone}`, params);
    if (expr) return paceTargetFromExpr(expr, params);
    return target("pace.zone", null, null, zone);
  }

  if ((m = /^hr_?z?(\d+)$/.exec(s))) {
    const zone = parseInt(m[1], 10);
    if (zone < 1 || zone > 5) throw new ValueError(`zona FC '${raw}' non valida (usa HR_Z1-HR_Z5)`);
    for (const k of [`HR${zone}`, `HR_Z${zone}`, `HRZ${zone}`]) {
      const expr = getParameterValue(k, params);
      if (expr) {
        const [lo, hi] = parseHrExpression(expr, params);
        return target("heart.rate.zone", lo, hi);
      }
    }
    return target("heart.rate.zone", null, null, zone);
  }

  if ((m = /^(\d+):(\d+)(?:\s*-\s*(\d+):(\d+))?$/.exec(s))) {
    if (parseInt(m[2], 10) >= 60 || (m[4] && parseInt(m[4], 10) >= 60)) {
      throw new ValueError(`ritmo '${raw}' non valido (i secondi devono essere < 60)`);
    }
    const total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    if (m[3]) {
      const total2 = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
      const p1 = paceToMps(total);
      const p2 = paceToMps(total2);
      return target("pace.zone", Math.min(p1, p2), Math.max(p1, p2));
    }
    const tol = getPaceTolerance(params);
    return target("pace.zone", paceToMps(total + tol), paceToMps(total - tol));
  }

  if (s.endsWith("/100m")) {
    const [a, b] = parseSwimPaceExpression(s, params);
    return target("pace.zone", a, b);
  }

  if (/^power_?z(\d)$/.test(s)) {
    const expr = getParameterValue(s.replace("powerz", "power_z"), params) || getParameterValue(s, params);
    if (!expr) throw new ValueError(`'${raw}' non e' definito nel foglio Parameters`);
    let [p1, p2] = parsePowerExpression(expr);
    if (p2 === null) p2 = p1 * 1.05;
    return target("power.zone", p1, p2);
  }

  if (s.startsWith("cadence")) {
    const expr = getParameterValue(s, params);
    if (!expr) throw new ValueError(`'${raw}' non e' definito nel foglio Parameters`);
    let [c1, c2] = parseCadenceExpression(expr);
    if (c2 === null) c2 = c1 + 5;
    return target("cadence", c1, c2);
  }

  if (s.startsWith("swim")) {
    const expr = getParameterValue(s, params);
    if (!expr) throw new ValueError(`'${raw}' non e' definito nel foglio Parameters`);
    const [a, b] = parseSwimPaceExpression(expr, params);
    return target("pace.zone", a, b);
  }

  const custom = getParameterValue(s, params);
  if (custom) {
    try {
      return paceTargetFromExpr(custom, params);
    } catch (e) {
      if (e instanceof ValueError) {
        throw new ValueError(`il parametro '${raw}' = '${custom}' non e' un ritmo valido`);
      }
      throw e;
    }
  }

  if ((m = /^(\d+)(?:\s*-\s*(\d+))?\s*w$/.exec(s))) {
    const p1 = Number(m[1]);
    const p2 = m[2] ? Number(m[2]) : p1 * 1.05;
    return target("power.zone", p1, p2);
  }

  if ((m = /^(\d+)(?:\s*-\s*(\d+))?\s*rpm$/.exec(s))) {
    const c1 = Number(m[1]);
    const c2 = m[2] ? Number(m[2]) : c1 + 5;
    return target("cadence", c1, c2);
  }

  if ((m = /^(\d+)(?:\s*-\s*(\d+))?\s*(?:bpm)?$/.exec(s))) {
    const h1 = Number(m[1]);
    const h2 = m[2] ? Number(m[2]) : h1 + 10;
    if (Math.min(h1, h2) < 30 || Math.max(h1, h2) > 250) {
      throw new ValueError(`frequenza cardiaca '${raw}' fuori scala (30-250 bpm)`);
    }
    return target("heart.rate.zone", Math.min(h1, h2), Math.max(h1, h2));
  }

  throw new ValueError(
    `target '${raw}' non riconosciuto: non e' un ritmo (5:00), una zona (Z1-Z5, HR_Z1-5) `
    + "ne' una chiave del foglio Parameters");
}

// ------------------------------------------------------------
// 6) Singolo step
// ------------------------------------------------------------

const STEP_LINE_RE = /^([a-zA-Zàèéìòù]+)\s*:\s*(.*)$/;

export function parseStepLine(line, order, params, lineNo = null) {
  const sep = line.indexOf("--");
  const mainPart = (sep >= 0 ? line.slice(0, sep) : line).replace(/\s+$/, "");
  // La nota sull'orologio e' solo il commento scritto dopo "--".
  const stepNote = sep >= 0 ? (pyStrip(line.slice(sep + 2)) || null) : null;

  const m = STEP_LINE_RE.exec(pyStrip(mainPart));
  if (!m) {
    throw new DSLError("formato step non valido: usa 'tipo: durata @ target' (es. interval: 1km @ 5:00)",
      lineNo, line);
  }
  const stepTypeKey = pyStrip(m[1]).toLowerCase();
  if (!(stepTypeKey in STEP_KEYWORDS)) {
    throw new DSLError(`tipo di step '${m[1]}' sconosciuto (usa warmup, interval, recovery, rest, cooldown)`,
      lineNo, line);
  }
  const baseAndTarget = pyStrip(m[2]);

  let baseStr = baseAndTarget;
  let targetStr = "";
  const at = baseAndTarget.indexOf("@");
  if (at >= 0) {
    baseStr = pyStrip(baseAndTarget.slice(0, at));
    targetStr = pyStrip(baseAndTarget.slice(at + 1));
    if (!targetStr) throw new DSLError("'@' senza target", lineNo, line);
  }

  let cond;
  try {
    cond = parseDuration(baseStr);
    if (cond[1] !== null && cond[1] <= 0) throw new ValueError("la durata deve essere maggiore di zero");
  } catch (e) {
    if (e instanceof ValueError) throw new DSLError(e.message, lineNo, line);
    throw e;
  }
  const [conditionKey, endValue, unitKey] = cond;

  let t;
  try {
    t = parseTarget(targetStr, params);
  } catch (e) {
    if (e instanceof ValueError) throw new DSLError(e.message, lineNo, line);
    throw e;
  }

  const step = {
    type: "ExecutableStepDTO",
    stepId: null,
    stepOrder: order,
    childStepId: null,
    description: stepNote,
    stepType: mapStepType(stepTypeKey),
    endCondition: { conditionTypeId: CONDITION_TYPE_IDS[conditionKey], conditionTypeKey: conditionKey },
    targetType: t.targetType,
    targetValueOne: t.targetValueOne,
    targetValueTwo: t.targetValueTwo,
    zoneNumber: t.zoneNumber,
  };
  if (endValue !== null) step.endConditionValue = endValue;
  if (unitKey) {
    step.preferredEndConditionUnit = {
      unitId: unitKey === "kilometer" ? 2 : 1,
      unitKey,
      factor: unitKey === "meter" ? 100 : 100000,
    };
  }
  return step;
}

// ------------------------------------------------------------
// 7) Sport, step, workout completo
// ------------------------------------------------------------

export function mapSportType(row) {
  const v = row ? row.Sport : "";
  const raw = isBlank(v) ? "" : pyStrip(String(v)).toLowerCase();
  let key = "running";
  if (["bike", "bici", "cycling", "cicl"].some((w) => raw.includes(w))) key = "cycling";
  else if (raw.includes("swim") || raw.includes("nuoto")) key = "swimming";
  return { sportTypeId: SPORT_TYPE_IDS[key], sportTypeKey: key };
}

export function buildWorkoutSteps(items, params, startOrder = 1, startChildId = 1) {
  const steps = [];
  let order = startOrder;
  let childId = startChildId;
  for (const item of items) {
    if (item.repeat !== undefined) {
      const nested = buildWorkoutSteps(item.steps, params, 1, childId + 1);
      const group = {
        type: "RepeatGroupDTO",
        stepId: null,
        stepOrder: order,
        numberOfIterations: item.repeat,
        smartRepeat: false,
        childStepId: childId,
        workoutSteps: nested,
      };
      if (item.skipLast) group.skipLastRestStep = true;
      steps.push(group);
      order += 1;
      childId += 1;
    } else {
      steps.push(parseStepLine(item.text, order, params, item.lineNo));
      order += 1;
    }
  }
  return steps;
}

function cleanIntStr(value) {
  if (isBlank(value)) return "";
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  const s = pyStrip(String(value));
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Nome del workout su Garmin (con prefisso WnSn opzionale). */
export function workoutName(row, usePrefix = false) {
  let name = isBlank(row.Description) ? "" : pyStrip(String(row.Description));
  if (!name) name = "Workout";
  if (usePrefix) {
    const parts = [];
    const week = cleanIntStr(row.Week);
    const session = cleanIntStr(row.Session);
    if (week) parts.push(`W${week}`);
    if (session) parts.push(`S${session}`);
    if (parts.length) name = `${parts.join("")} - ${name}`;
  }
  return name;
}

export function buildGarminWorkout(row, params, usePrefix = false) {
  const name = workoutName(row, usePrefix);
  const sportType = mapSportType(row);
  if (isBlank(row.Steps)) throw new DSLError("la colonna Steps e' vuota");
  const steps = buildWorkoutSteps(parseStructure(row.Steps), params);
  return {
    workoutId: null,
    ownerId: null,
    workoutName: name,
    description: name,
    sportType,
    workoutSegments: [{ segmentOrder: 1, sportType, workoutSteps: steps }],
  };
}

// ------------------------------------------------------------
// 8) Validazione di un piano
// ------------------------------------------------------------

export function isValidDate(value) {
  if (isBlank(value)) return false;
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  const s = pyStrip(String(value));
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.exec(s))) {
    return validYmd(+m[1], +m[2], +m[3]);
  }
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) return validYmd(+m[3], +m[2], +m[1]);
  return false;
}

function validYmd(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function rowLabel(row, index) {
  const parts = [`Riga Excel ${index + 2}`];
  const week = cleanIntStr(row.Week);
  const session = cleanIntStr(row.Session);
  if (week || session) parts.push(`W${week}S${session}`);
  if (!isBlank(row.Description)) parts.push(`«${pyStrip(String(row.Description)).slice(0, 40)}»`);
  return parts.join(" ");
}

/** Errori del singolo workout (lista vuota se valido). */
export function workoutProblems(row, params, requireDate = false) {
  const problems = [];
  try {
    buildGarminWorkout(row, params);
  } catch (e) {
    problems.push(e instanceof DSLError ? e.message : `errore inatteso (${e.message})`);
  }
  if (requireDate) {
    if (isBlank(row.Date)) problems.push("data mancante nella colonna Date");
    else if (!isValidDate(row.Date)) problems.push(`data non valida nella colonna Date (${row.Date})`);
  }
  return problems;
}

export function validateWorkoutRows(rows, indices, params, requireDate = false) {
  const errors = [];
  for (const idx of indices) {
    const label = rowLabel(rows[idx], idx);
    for (const p of workoutProblems(rows[idx], params, requireDate)) errors.push(`${label}: ${p}`);
  }
  return errors;
}

// ------------------------------------------------------------
// 9) Descrizione leggibile degli step (anteprima nel sito)
// ------------------------------------------------------------

export const STEP_LABELS = {
  warmup: "Riscaldamento", cooldown: "Defaticamento", interval: "Lavoro",
  recovery: "Recupero", rest: "Riposo",
};

export function formatSeconds(sec) {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

export function describeDuration(step) {
  const k = step.endCondition.conditionTypeKey;
  if (k === "lap.button") return "fino al tasto LAP";
  if (k === "time") return formatSeconds(step.endConditionValue);
  const meters = step.endConditionValue;
  return meters >= 1000 && meters % 100 === 0 ? `${(meters / 1000).toLocaleString("it-IT")} km` : `${meters} m`;
}

const mpsToPace = (mps, per = 1000) => formatSeconds(per / mps);

export function describeTarget(step, sport = "running") {
  const key = step.targetType.workoutTargetTypeKey;
  const a = step.targetValueOne;
  const b = step.targetValueTwo;
  if (key === "no.target") return "libero";
  if (step.zoneNumber) return key === "heart.rate.zone" ? `zona FC ${step.zoneNumber}` : `zona ${step.zoneNumber}`;
  if (key === "pace.zone") {
    const per = sport === "swimming" ? 100 : 1000;
    const unit = sport === "swimming" ? "/100m" : "/km";
    // targetValueOne = piu' lento, targetValueTwo = piu' veloce
    return `${mpsToPace(Math.max(a, b), per)}–${mpsToPace(Math.min(a, b), per)}${unit}`;
  }
  if (key === "heart.rate.zone") return `${Math.round(a)}–${Math.round(b)} bpm`;
  if (key === "power.zone") return `${Math.round(a)}–${Math.round(b)} W`;
  if (key === "cadence") return `${Math.round(a)}–${Math.round(b)} rpm`;
  return key;
}

/** Durata/distanza totale stimata (solo per step a tempo o distanza). */
export function summarize(steps, mult = 1, acc = { seconds: 0, meters: 0, lap: false }) {
  for (const st of steps) {
    if (st.type === "RepeatGroupDTO") summarize(st.workoutSteps, mult * st.numberOfIterations, acc);
    else if (st.endCondition.conditionTypeKey === "time") acc.seconds += st.endConditionValue * mult;
    else if (st.endCondition.conditionTypeKey === "distance") acc.meters += st.endConditionValue * mult;
    else acc.lap = true;
  }
  return acc;
}
