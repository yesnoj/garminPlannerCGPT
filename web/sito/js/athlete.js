/*
 * Dati dell'atleta di un piano (per l'allenatore che prepara il piano e lo manda in Excel).
 *
 * Nel piano: state.athlete = { nome, cognome, email, sport, obiettivo, gara, fcmax, ftp, soglia, allenatore, note,
 *                               garmin, garminNome } | null
 * garmin = nome utente Garmin dell'atleta (scelto tra le persone con cui sei collegato): serve alla scheda «Allievi».
 * Nell'Excel: foglio "Atleta" con due colonne, Campo | Valore.
 * I valori utili per le zone finiscono anche nei Parametri: FC massima -> HR_max, FTP -> FTP (e zone di potenza),
 * ritmo soglia -> threshold (e, se richiesto, zone di corsa Z1-Z5).
 */

export const ATHLETE_FIELDS = [
  { name: "nome", label: "Nome", sheet: "Nome" },
  { name: "cognome", label: "Cognome", sheet: "Cognome" },
  { name: "email", label: "Email", sheet: "Email" },
  { name: "sport", label: "Sport principale", sheet: "Sport" },
  { name: "obiettivo", label: "Obiettivo", sheet: "Obiettivo" },
  { name: "gara", label: "Data della gara", sheet: "Data gara" },
  { name: "fcmax", label: "FC massima (bpm)", sheet: "FC massima" },
  { name: "ftp", label: "FTP (watt)", sheet: "FTP" },
  { name: "soglia", label: "Ritmo soglia (min/km)", sheet: "Ritmo soglia" },
  { name: "allenatore", label: "Allenatore", sheet: "Allenatore" },
  { name: "note", label: "Note", sheet: "Note" },
  { name: "garmin", label: "Utente Garmin", sheet: "Utente Garmin" },
  { name: "garminNome", label: "Nome su Garmin", sheet: "Nome su Garmin" },
];

// Solo gli sport per cui il sito sa creare allenamenti (triathlon = tutti e tre)
const SPORTS = [["", "—"], ["corsa", "Corsa"], ["bici", "Bici"], ["nuoto", "Nuoto"], ["triathlon", "Triathlon (corsa, bici e nuoto)"]];

export const athleteName = (a) => (a ? [a.nome, a.cognome].filter(Boolean).join(" ").trim() : "");

/** Pulisce i dati (solo testo, lunghezze ragionevoli); null se non c'è niente. */
export function cleanAthlete(a) {
  if (!a || typeof a !== "object") return null;
  const out = {};
  for (const f of ATHLETE_FIELDS) {
    const v = String(a[f.name] ?? "").trim().slice(0, f.name === "note" ? 2000 : 200);
    if (v) out[f.name] = v;
  }
  return Object.keys(out).length ? out : null;
}

// ------------------------------------------------------------
// Controlli e zone
// ------------------------------------------------------------

const paceSec = (s) => {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(String(s ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const fmtPace = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

// Domini di posta più usati: per accorgersi degli errori di battitura (gmial.com, hotmal.it, ...)
const COMMON_DOMAINS = [
  "gmail.com", "googlemail.com", "hotmail.it", "hotmail.com", "outlook.it", "outlook.com", "live.it", "live.com",
  "libero.it", "yahoo.it", "yahoo.com", "icloud.com", "me.com", "alice.it", "virgilio.it", "tiscali.it", "tim.it",
  "fastwebnet.it", "email.it", "inwind.it", "aruba.it", "pec.it", "protonmail.com", "proton.me",
];

/** Distanza tra due parole contando come un errore anche due lettere scambiate. */
function typoDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Controllo dell'email: "" se va bene, altrimenti cosa non va (con il suggerimento, se è un errore di battitura). */
export function checkEmail(email) {
  const e = String(email ?? "").trim();
  if (!e) return "";
  if (/\s/.test(e)) return "L'email non può contenere spazi.";
  const m = /^([^@]+)@([^@]+)$/.exec(e);
  if (!m) return "L'email deve avere una sola @ (es. mario.rossi@gmail.com).";
  const [, user, domain] = m;
  if (!/^[A-Za-z0-9._%+'-]+$/.test(user) || /^\.|\.$|\.\./.test(user)) return `La parte prima della @ («${user}») contiene caratteri non validi.`;
  const dom = domain.toLowerCase();
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(dom)) return `Il dominio «${domain}» non sembra giusto (es. gmail.com, libero.it).`;
  if (!COMMON_DOMAINS.includes(dom)) {
    const near = COMMON_DOMAINS.find((d) => typoDistance(dom, d) === 1);
    if (near) return `Controlla l'email: forse intendevi ${user}@${near}?`;
  }
  return "";
}

/** Messaggio d'errore per i valori del modulo, oppure "". */
export function validateAthlete(v) {
  const em = checkEmail(v.email);
  if (em) return em;
  if (v.fcmax && !(Number(v.fcmax) >= 120 && Number(v.fcmax) <= 230)) return "La FC massima va da 120 a 230 battiti.";
  if (v.ftp && !(Number(v.ftp) >= 50 && Number(v.ftp) <= 700)) return "L'FTP va da 50 a 700 watt.";
  if (v.soglia && paceSec(v.soglia) === null) return "Scrivi il ritmo soglia come minuti:secondi al km, es. 4:45.";
  if (v.soglia && !(paceSec(v.soglia) >= 150 && paceSec(v.soglia) <= 600)) return "Il ritmo soglia va da 2:30 a 10:00 al km.";
  return "";
}

const setParam = (params, key, metric, expr, notes) => {
  const p = params.find((q) => String(q.Key ?? "").trim().toLowerCase() === key.toLowerCase());
  if (p) { p.Expression = expr; if (!p.Metric) p.Metric = metric; if (notes && !p.Notes) p.Notes = notes; }
  else params.push({ Key: key, Metric: metric, Expression: expr, Notes: notes || "" });
};

/** Zone di potenza dall'FTP (Coggan): Z1 < 55%, Z2 56-75%, Z3 76-90%, Z4 91-105%, Z5 106-120%. */
export function powerZones(ftp) {
  const f = Number(ftp);
  const w = (x) => Math.round(f * x);
  return [
    ["Power_Z1", `0-${w(0.55)}W`, "Recupero (fino al 55% FTP)"],
    ["Power_Z2", `${w(0.55) + 1}-${w(0.75)}W`, "Fondo (56-75% FTP)"],
    ["Power_Z3", `${w(0.75) + 1}-${w(0.9)}W`, "Medio / sweet spot (76-90% FTP)"],
    ["Power_Z4", `${w(0.9) + 1}-${w(1.05)}W`, "Soglia (91-105% FTP)"],
    ["Power_Z5", `${w(1.05) + 1}-${w(1.2)}W`, "VO2max (106-120% FTP)"],
  ];
}

/** Zone di corsa dal ritmo soglia (più lento = numero più alto in secondi). */
export function paceZones(soglia) {
  const t = paceSec(soglia);
  const r = (a, b) => `${fmtPace(t * a)}-${fmtPace(t * b)}`;
  return [
    ["Z1", r(1.35, 1.25), "Zona 1: recupero (dal ritmo soglia)"],
    ["Z2", r(1.25, 1.15), "Zona 2: fondo (dal ritmo soglia)"],
    ["Z3", r(1.14, 1.06), "Zona 3: medio (dal ritmo soglia)"],
    ["Z4", r(1.05, 0.99), "Zona 4: soglia (dal ritmo soglia)"],
    ["Z5", r(0.98, 0.9), "Zona 5: ripetute (dal ritmo soglia)"],
  ];
}

/**
 * Porta nei Parametri i valori dell'atleta. opts.zones: ricalcola anche le zone (potenza dall'FTP,
 * corsa dal ritmo soglia). Ritorna l'elenco di cosa ha cambiato, per dirlo all'utente.
 */
export function applyAthleteToParams(a, params, opts = { zones: true }) {
  const changed = [];
  if (!a) return changed;
  if (a.fcmax) { setParam(params, "HR_max", "hr", String(Number(a.fcmax)), "FC massima dell'atleta"); changed.push("FC massima"); }
  if (a.ftp) {
    setParam(params, "FTP", "power", String(Number(a.ftp)), "FTP dell'atleta");
    changed.push("FTP");
    if (opts.zones) { for (const [k, e, n] of powerZones(a.ftp)) setParam(params, k, "power", e, n); changed.push("zone di potenza"); }
  }
  if (a.soglia && paceSec(a.soglia)) {
    setParam(params, "threshold", "pace", a.soglia, "Ritmo soglia dell'atleta");
    changed.push("ritmo soglia");
    if (opts.zones) {
      for (const [k, e, n] of paceZones(a.soglia)) {
        const p = params.find((q) => String(q.Key ?? "").trim().toLowerCase() === k.toLowerCase());
        if (p) { p.Expression = e; p.Notes = n; } else params.push({ Key: k, Metric: "pace", Expression: e, Notes: n });
      }
      changed.push("zone di corsa");
    }
  }
  return changed;
}

// ------------------------------------------------------------
// Modulo
// ------------------------------------------------------------

/** Campi del modulo (per formDialog), con i valori attuali. */
export function athleteFormFields(a = {}, { start = false, withZones = true, connections } = {}) {
  a = a || {};
  const fields = [
    { section: "Atleta" },
    { name: "nome", label: "Nome", value: a.nome, half: true, autofocus: true },
    { name: "cognome", label: "Cognome", value: a.cognome, half: true },
    { name: "email", label: "Email", type: "email", value: a.email, half: true, placeholder: "facoltativa" },
    { name: "sport", label: "Sport principale", type: "select", options: SPORTS, value: a.sport || "", half: true },
    { name: "obiettivo", label: "Obiettivo", value: a.obiettivo, half: true, placeholder: "es. Mezza di Roma sotto 1h45" },
    { name: "gara", label: "Data della gara", type: "date", value: a.gara, half: true },
  ];
  if (start) fields.push({ name: "inizio", label: "Inizio del piano", type: "date", half: true, hint: "Data del primo allenamento." });
  fields.push(
    { name: "allenatore", label: "Allenatore", value: a.allenatore, half: true, placeholder: "il tuo nome, lo vede l'atleta" },
    { section: "Valori per le zone (facoltativi)" },
    { name: "fcmax", label: "FC massima (bpm)", type: "number", value: a.fcmax, half: true, min: 120, max: 230, placeholder: "es. 185" },
    { name: "ftp", label: "FTP (watt)", type: "number", value: a.ftp, half: true, min: 50, max: 700, placeholder: "es. 250" },
    { name: "soglia", label: "Ritmo soglia (min/km)", value: a.soglia, half: true, placeholder: "es. 4:45" },
  );
  if (withZones) fields.push({ name: "zones", type: "checkbox", value: true, label: "Calcola le zone di potenza dall'FTP e quelle di corsa dal ritmo soglia" });
  fields.push({ name: "note", label: "Note", type: "textarea", value: a.note, rows: 2, placeholder: "infortuni, giorni liberi, preferenze…" });
  if (connections !== false) fields.push(...garminField(a, connections));
  return fields;
}

/**
 * Scelta dell'atleta su Garmin, per seguirlo nella scheda «Allievi».
 * connections: [{ id, name, location }] dalle persone con cui sei collegato su Garmin, oppure null se non disponibile.
 */
function garminField(a, connections) {
  const options = [["", "— non collegato —"]];
  for (const c of connections || []) options.push([c.id, c.location ? `${c.name} (${c.location})` : c.name]);
  if (a.garmin && !options.some(([v]) => v === a.garmin)) options.push([a.garmin, a.garminNome || a.garmin]);
  return [
    { section: "Seguilo nella scheda «Allievi»" },
    { name: "garmin", label: "L'atleta su Garmin", type: "select", options, value: a.garmin || "",
      hint: connections
        ? "Le persone con cui sei collegato su Garmin Connect. L'atleta deve rendere le sue attività visibili ai follower."
        : "Per scegliere dall'elenco collega Garmin (estensione 1.3 o successiva) nella scheda Calendario." },
  ];
}

/** Nome su Garmin dell'atleta scelto nel modulo. */
export function garminNameFor(id, connections, previous) {
  if (!id) return "";
  return (connections || []).find((c) => c.id === id)?.name || (previous?.garmin === id ? previous.garminNome : "") || "";
}

// ------------------------------------------------------------
// Excel (foglio "Atleta")
// ------------------------------------------------------------

/** Dal foglio "Atleta" (righe [campo, valore]) ai dati. */
export function athleteFromRows(rows) {
  const out = {};
  const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/[\s_]+/g, " ");
  for (const [k, v] of rows) {
    const f = ATHLETE_FIELDS.find((x) => norm(x.sheet) === norm(k) || norm(x.name) === norm(k) || norm(x.label) === norm(k));
    if (f && String(v ?? "").trim()) out[f.name] = String(v).trim();
  }
  return cleanAthlete(out);
}

/** Dai dati alle righe del foglio "Atleta". */
export function athleteToRows(a) {
  return [["Campo", "Valore"], ...ATHLETE_FIELDS.filter((f) => a?.[f.name]).map((f) => [f.sheet, a[f.name]])];
}

/** Nome del file Excel da dare all'atleta. */
export function athleteFileName(a) {
  const n = athleteName(a).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w]+/g, "_").replace(/^_|_$/g, "");
  return n ? `Piano_${n}.xlsx` : "";
}

const slug = (t, max) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max).replace(/_+$/, "");
const TS_RE = /_\d{4}-\d{2}-\d{2}_\d{4}$/; // timestamp aggiunto da exportFileName

/**
 * Nome del file Excel da esportare: atleta, obiettivo (accorciato) e data-ora dell'esportazione,
 * es. «Mario_Rossi_Mezza_di_Roma_2026-12-28_1912.xlsx». Senza atleta né obiettivo parte dal nome
 * del file aperto (togliendo il timestamp di un'esportazione precedente) oppure da «Piano».
 */
export function exportFileName(athlete, currentName = "", when = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const ts = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}_${pad(when.getHours())}${pad(when.getMinutes())}`;
  const who = slug(athleteName(athlete), 28);
  const goal = slug(athlete?.obiettivo, 24);
  let base = [who, goal].filter(Boolean).join("_");
  if (!base) base = slug(String(currentName).replace(/\.xlsx?$/i, "").replace(TS_RE, ""), 50);
  return `${base || "Piano"}_${ts}.xlsx`;
}
