/*
 * Scheda Parametri: tabelle separate per sport (corsa, bici, nuoto, frequenza cardiaca)
 * e aggiunta guidata. Ogni valore si controlla mentre lo scrivi con lo stesso parser degli
 * step, e accanto si vede come lo leggerà l'orologio (es. "6:00 → 5:55–6:05/km").
 *
 * Il foglio Parameters dell'Excel resta lo stesso (Key | Metric | Expression | Notes):
 * il gruppo di un parametro si ricava dal tipo (Metric).
 */
import { parseTarget, describeTarget, isBlank } from "./dsl.js";
import { DEFAULT_PARAMS } from "./defaults.js";

let ctx = null; // { state, h, changed }

// ------------------------------------------------------------
// Che cos'è un parametro
// ------------------------------------------------------------

/** Parametri che sono numeri e non obiettivi da usare dopo la @. */
const SCALARS = {
  pace_tolerance: { metric: "pace", min: 0, max: 60, unit: "secondi", hint: "± secondi attorno ai ritmi singoli (5:00 → 4:55–5:05)" },
  swim_tolerance: { metric: "swim_pace", min: 0, max: 60, unit: "secondi", hint: "± secondi attorno ai ritmi singoli ogni 100 m" },
  hr_tolerance: { metric: "hr", min: 0, max: 30, unit: "bpm", hint: "± battiti attorno ai valori singoli (150 → 145–155)" },
  hr_max: { metric: "hr", min: 100, max: 240, unit: "bpm", hint: "la tua frequenza cardiaca massima: serve per le zone in %" },
  ftp: { metric: "power", min: 50, max: 700, unit: "watt", hint: "la tua potenza di soglia (informativa: le zone Power_Z le scrivi in watt)" },
};

const METRIC_OF = { pace: "pace", power: "power", cadence: "cadence", swim_pace: "swim_pace", hr: "hr" };

/** Tipo del parametro: dalla colonna Metric, oppure dal nome se Metric è vuota o sconosciuta. */
export function metricOf(p) {
  const m = String(p.Metric || "").trim().toLowerCase();
  if (METRIC_OF[m]) return m;
  const k = String(p.Key || "").trim().toLowerCase();
  if (SCALARS[k]) return SCALARS[k].metric;
  if (/^power/.test(k)) return "power";
  if (/^cadence/.test(k)) return "cadence";
  if (/^swim/.test(k)) return "swim_pace";
  if (/^hr/.test(k)) return "hr";
  return m ? "other" : "pace";
}

export const GROUPS = [
  { id: "run", title: "Corsa", metrics: ["pace"], cls: "run",
    desc: "Ritmi al chilometro. Negli step di corsa li scrivi dopo la @: interval: 5km @ Z3, warmup: 10min @ easy_range." },
  { id: "bike", title: "Bici", metrics: ["power", "cadence"], cls: "bike",
    desc: "Zone di potenza in watt e cadenze in rpm: interval: 10min @ Power_Z4, recovery: 2min @ Cadence_Easy." },
  { id: "swim", title: "Nuoto", metrics: ["swim_pace"], cls: "swim",
    desc: "Ritmi ogni 100 metri: interval: 400m @ Swim_Z3, warmup: 300m @ swim_easy." },
  { id: "hr", title: "Frequenza cardiaca (tutti gli sport)", metrics: ["hr"], cls: "hr",
    desc: "Zone in percentuale della tua HR_max (o in battiti). Valgono per corsa, bici e nuoto: interval: 20min @ HR_Z2." },
  { id: "other", title: "Altri", metrics: ["other"], cls: "other",
    desc: "Parametri con un tipo che il programma non riconosce: controlla la colonna Tipo." },
];

const FORMATS = {
  pace: { placeholder: "5:30 o 5:20-5:40", help: "Ritmo al km: un valore (5:30) oppure un intervallo (5:20-5:40)." },
  swim_pace: { placeholder: "1:50 o 1:45-1:55", help: "Ritmo ogni 100 m: un valore (1:50) oppure un intervallo (1:45-1:55)." },
  power: { placeholder: "200-250W", help: "Potenza in watt: un intervallo (200-250W) oppure un valore (250W)." },
  cadence: { placeholder: "85-95rpm", help: "Cadenza: un intervallo (85-95rpm) oppure un valore (90rpm)." },
  hr: { placeholder: "70-80% o 140-155", help: "Percentuale della HR_max (70-80%) oppure battiti (140-155)." },
  other: { placeholder: "", help: "" },
};

const SPORT_OF = { pace: "running", swim_pace: "swimming", power: "cycling", cadence: "cycling", hr: "running" };

/**
 * Controlla un parametro: { ok, text } dove text è come verrà letto (se ok) o cosa non va.
 * `params` è l'elenco completo (serve per HR_max, tolleranze e nomi doppi).
 */
export function checkParam(p, params) {
  const key = String(p.Key ?? "").trim();
  const expr = String(p.Expression ?? "").trim();
  const metric = metricOf(p);
  if (!key) return { ok: false, text: "Manca il nome." };
  if (/\s/.test(key)) return { ok: false, text: "Il nome non può contenere spazi (usa _ : easy_range)." };
  const dup = params.filter((q) => String(q.Key ?? "").trim().toLowerCase() === key.toLowerCase()).length > 1;
  if (dup) return { ok: false, text: "Nome già usato da un altro parametro." };
  if (!expr) return { ok: false, text: "Manca il valore." };

  const sc = SCALARS[key.toLowerCase()];
  if (sc) {
    const n = Number(expr.replace(",", "."));
    if (!Number.isFinite(n) || n < sc.min || n > sc.max) return { ok: false, text: `Scrivi un numero tra ${sc.min} e ${sc.max} (${sc.unit}).` };
    return { ok: true, text: `${n} ${sc.unit}: ${sc.hint}` };
  }

  const k = key.toLowerCase();
  // con quale nome lo si può usare dopo la @ (le regole del parser)
  if (metric === "power" && !/^power_?z\d$/.test(k)) {
    return { ok: false, text: "Per la potenza negli step si possono usare solo i nomi Power_Z1 … Power_Z5." };
  }
  if (metric === "cadence" && !k.startsWith("cadence")) return { ok: false, text: "Il nome di una cadenza deve iniziare con Cadence_ (es. Cadence_Easy)." };
  if (metric === "swim_pace" && !k.startsWith("swim")) return { ok: false, text: "Il nome di un ritmo nuoto deve iniziare con Swim (es. Swim_Z2, swim_easy)." };
  if (metric === "hr" && !/^hr_?z?\d$/.test(k)) return { ok: false, text: "Per la frequenza cardiaca negli step si usano i nomi HR_Z1 … HR_Z5." };
  if (metric === "pace" && /^(power|cadence|swim|hr_?z?\d)/.test(k)) {
    return { ok: false, text: "Questo nome è riservato a un altro sport: per la corsa usa Z1…Z5 o un nome tuo (es. marathon)." };
  }
  if (metric === "other") return { ok: false, text: "Tipo sconosciuto: usa pace, power, cadence, swim_pace o hr." };

  try {
    // HR_Z1 si legge con la sua chiave; gli altri con il nome che si scrive negli step
    const name = metric === "hr" ? `HR_Z${k.match(/\d$/)[0]}` : key;
    const t = parseTarget(name, params);
    const shown = describeTarget(t, SPORT_OF[metric]);
    return { ok: true, text: `si scrive @ ${key} → ${shown}` };
  } catch (e) {
    let why = String(e.message || e);
    if (/convert|float|int\(\)|NaN/i.test(why)) why = `'${expr}' non è nel formato giusto`; // messaggi tecnici del parser
    return { ok: false, text: `Valore non valido: ${why.replace(/^\w/, (c) => c.toUpperCase())}. ${FORMATS[metric]?.help || ""}` };
  }
}

// ------------------------------------------------------------
// Suggerimenti per "Aggiungi"
// ------------------------------------------------------------

const has = (params, key) => params.some((q) => String(q.Key ?? "").trim().toLowerCase() === key.toLowerCase());

function suggestions(groupId, params) {
  const out = [];
  const zones = (prefix, metric, label, example) => {
    for (let n = 1; n <= 5; n++) {
      const key = `${prefix}${n}`;
      if (!has(params, key)) out.push({ key, metric, label: `${label} ${n} (${key})`, example: example(n) });
    }
  };
  if (groupId === "run") {
    zones("Z", "pace", "Zona", (n) => ["6:30", "6:00", "5:30", "5:00", "4:30"][n - 1]);
    out.push({ custom: "", metric: "pace", label: "Ritmo con un tuo nome (es. marathon)", example: "5:20" });
    if (!has(params, "pace_tolerance")) out.push({ key: "pace_tolerance", metric: "pace", label: "Tolleranza dei ritmi (pace_tolerance)", example: "5" });
  } else if (groupId === "bike") {
    if (!has(params, "FTP")) out.push({ key: "FTP", metric: "power", label: "FTP, potenza di soglia", example: "250" });
    zones("Power_Z", "power", "Zona di potenza", (n) => ["0-140W", "141-190W", "191-225W", "226-262W", "263-300W"][n - 1]);
    out.push({ custom: "Cadence_", metric: "cadence", label: "Cadenza con un tuo nome (Cadence_…)", example: "85-95rpm" });
  } else if (groupId === "swim") {
    zones("Swim_Z", "swim_pace", "Zona nuoto", (n) => ["2:30", "2:10", "1:55", "1:45", "1:35"][n - 1]);
    out.push({ custom: "swim_", metric: "swim_pace", label: "Ritmo nuoto con un tuo nome (swim_…)", example: "2:20" });
    if (!has(params, "swim_tolerance")) out.push({ key: "swim_tolerance", metric: "swim_pace", label: "Tolleranza dei ritmi nuoto (swim_tolerance)", example: "5" });
  } else if (groupId === "hr") {
    if (!has(params, "HR_max")) out.push({ key: "HR_max", metric: "hr", label: "Frequenza cardiaca massima (HR_max)", example: "185" });
    zones("HR_Z", "hr", "Zona FC", (n) => ["60-70%", "70-80%", "80-85%", "85-90%", "90-100%"][n - 1]);
    if (!has(params, "hr_tolerance")) out.push({ key: "hr_tolerance", metric: "hr", label: "Tolleranza FC (hr_tolerance)", example: "5" });
  }
  return out;
}

// ------------------------------------------------------------
// Disegno
// ------------------------------------------------------------

const groupOf = (p) => {
  const m = metricOf(p);
  return GROUPS.find((g) => g.metrics.includes(m))?.id || "other";
};

let adding = null; // { group, choice, key, value, notes }

// ------------------------------------------------------------
// Zone predefinite per sport
// ------------------------------------------------------------

const SPORT_GROUPS = ["run", "bike", "swim", "hr"];
const isTarget = (p) => !SCALARS[String(p.Key ?? "").trim().toLowerCase()];
const hasKey = (params, key) => params.some((q) => String(q.Key ?? "").trim().toLowerCase() === key.toLowerCase());

/** Parametri predefiniti di un gruppo che nel piano mancano (per nome). */
export function missingDefaults(params, groupId) {
  return DEFAULT_PARAMS.filter((d) => groupOf(d) === groupId && !hasKey(params, d.Key));
}

/** Aggiunge al piano i parametri predefiniti che mancano nel gruppo. Ritorna quanti ne ha aggiunti. */
export function addDefaults(params, groupId) {
  const add = missingDefaults(params, groupId);
  for (const d of add) params.push({ ...d });
  return add.length;
}

/**
 * Per ogni sport senza nemmeno una zona (es. un Excel fatto solo per la corsa) aggiunge quelle
 * predefinite, così bici, nuoto e frequenza cardiaca hanno da subito gli stessi strumenti della corsa.
 * Ritorna i nomi dei gruppi completati.
 */
export function fillEmptyGroups(params) {
  const done = [];
  for (const id of SPORT_GROUPS) {
    if (params.some((p) => groupOf(p) === id && isTarget(p))) continue;
    if (addDefaults(params, id)) done.push(GROUPS.find((g) => g.id === id).title.replace(/ \(.*\)$/, "").toLowerCase());
  }
  return done;
}

export function initParams(context) {
  ctx = context;
}

export function renderParams() {
  const { h, state } = ctx;
  const root = document.getElementById("params-groups");
  root.replaceChildren();
  for (const g of GROUPS) {
    const rows = state.params.map((p, i) => ({ p, i })).filter(({ p }) => groupOf(p) === g.id);
    if (g.id === "other" && !rows.length) continue;
    const tbody = h("tbody", {});
    for (const { p, i } of rows) tbody.append(paramRow(p, i, g));
    const table = h("table", { class: "params" },
      h("colgroup", {}, ...["name", "type", "value", "read", "notes", "del"].map((c) => h("col", { class: `pc-${c}` }))),
      h("thead", {}, h("tr", {},
        h("th", {}, "Nome"), h("th", {}, "Tipo"),
        h("th", {}, "Valore"), h("th", {}, "Come si legge"), h("th", {}, "Note"), h("th", {}))),
      tbody);
    const card = h("section", { class: `param-group ${g.cls}` },
      h("div", { class: "param-group-head" },
        h("div", {}, h("h3", {}, g.title), h("p", {}, g.desc)),
        h("div", { class: "param-group-actions" },
          g.id !== "other" && missingDefaults(state.params, g.id).length
            ? (() => {
              // compare solo se a questo sport manca qualcuno dei parametri standard: li aggiunge con i valori di partenza
              const miss = missingDefaults(state.params, g.id).map((d) => d.Key);
              const names = miss.length <= 3 ? miss.join(", ") : `${miss.slice(0, 2).join(", ")} e altri ${miss.length - 2}`;
              return h("button", {
                type: "button", class: "btn small ghost",
                title: `Rispetto ai parametri standard qui mancano: ${miss.join(", ")}. Li aggiunge con valori di partenza da personalizzare; quelli che hai non cambiano.`,
                onclick: () => { addDefaults(state.params, g.id); ctx.changed(); renderParams(); },
              }, `Aggiungi i mancanti: ${names}`);
            })()
            : null,
          g.id !== "other" ? h("button", { type: "button", class: "btn small primary", onclick: () => startAdd(g.id) }, "+ Aggiungi") : null)),
      rows.length ? h("div", { class: "table-wrap" }, table) : h("p", { class: "muted param-empty" }, "Nessun parametro: aggiungine uno con + Aggiungi."),
      adding?.group === g.id ? addForm(g) : null);
    root.append(card);
  }
}

function paramRow(p, i, g) {
  const { h, state } = ctx;
  const res = checkParam(p, state.params);
  const status = h("td", { class: `param-status ${res.ok ? "ok" : "bad"}` }, res.text);
  const update = () => {
    const r = checkParam(p, state.params);
    status.className = `param-status ${r.ok ? "ok" : "bad"}`;
    status.textContent = r.text;
    value.classList.toggle("invalid", !r.ok);
  };
  const input = (col, attrs = {}) => h("input", {
    type: "text", value: p[col] ?? "", "aria-label": col, ...attrs,
    oninput: (e) => { p[col] = e.target.value; update(); ctx.changed(); },
  });
  const metric = metricOf(p);
  const value = input("Expression", { class: "param-value", placeholder: SCALARS[String(p.Key).toLowerCase()] ? "" : FORMATS[metric]?.placeholder || "" });
  if (!res.ok) value.classList.add("invalid");
  let typeCell = null;
  if (g.id === "bike") {
    const sel = h("select", { "aria-label": "Tipo", onchange: (e) => { p.Metric = e.target.value; ctx.changed(); renderParams(); } },
      h("option", { value: "power", selected: metric === "power" }, "Potenza"),
      h("option", { value: "cadence", selected: metric === "cadence" }, "Cadenza"));
    typeCell = h("td", {}, sel);
  } else if (g.id === "other") {
    typeCell = h("td", {}, input("Metric", { placeholder: "pace" }));
  } else {
    // stessa colonna in tutte le tabelle, così restano allineate: qui il tipo si legge soltanto
    const TYPE_TEXT = { pace: "Ritmo", swim_pace: "Ritmo nuoto", hr: "Freq. cardiaca", power: "Potenza", cadence: "Cadenza" };
    const scalar = SCALARS[String(p.Key ?? "").trim().toLowerCase()];
    typeCell = h("td", { class: "param-type" }, scalar ? "Valore" : TYPE_TEXT[metric] || metric || "");
  }
  return h("tr", { "data-index": String(i) },
    h("td", {}, input("Key", { class: "param-key" })),
    typeCell,
    h("td", {}, value),
    status,
    h("td", {}, input("Notes")),
    h("td", {}, h("button", {
      type: "button", class: "icon-btn", title: "Elimina parametro", "aria-label": `Elimina ${p.Key || "parametro"}`,
      onclick: () => { state.params.splice(i, 1); ctx.changed(); renderParams(); },
    }, "×")));
}

// --- aggiunta guidata ---

function startAdd(groupId) {
  const list = suggestions(groupId, ctx.state.params);
  const first = list[0];
  adding = { group: groupId, list, choice: 0, key: first?.key ?? first?.custom ?? "", value: "", notes: "" };
  renderParams();
  document.querySelector(".param-add select, .param-add input")?.focus();
}

function addForm(g) {
  const { h, state } = ctx;
  const a = adding;
  const choice = a.list[a.choice];
  const metric = choice?.metric || g.metrics[0];
  const custom = choice && choice.custom !== undefined;
  const scalar = SCALARS[String(a.key).toLowerCase()];
  const fmt = scalar ? { placeholder: choice?.example || "", help: `Un numero (${scalar.unit}): ${scalar.hint}.` } : FORMATS[metric];

  const result = h("p", { class: "param-status" });
  const addBtn = h("button", { type: "button", class: "btn small primary" }, "Aggiungi");
  const candidate = () => ({ Key: a.key.trim(), Metric: metric, Expression: a.value.trim(), Notes: a.notes.trim() });
  const refresh = () => {
    const r = checkParam(candidate(), [...state.params, candidate()]);
    result.className = `param-status ${r.ok ? "ok" : "bad"}`;
    result.textContent = a.value.trim() || !r.ok ? r.text : "";
    addBtn.disabled = !r.ok;
    valueInput.classList.toggle("invalid", Boolean(a.value.trim()) && !r.ok);
  };

  const select = h("select", {
    "aria-label": "Cosa vuoi aggiungere",
    onchange: (e) => {
      a.choice = Number(e.target.value);
      const c = a.list[a.choice];
      a.key = c.key ?? c.custom ?? "";
      a.value = "";
      renderParams();
      document.querySelector(".param-add input[name='value']")?.focus();
    },
  }, a.list.map((c, idx) => h("option", { value: String(idx), selected: idx === a.choice }, c.label)));

  const keyInput = h("input", {
    type: "text", name: "key", value: a.key, readonly: custom ? null : true, class: custom ? "" : "readonly",
    placeholder: custom ? `${choice.custom || ""}nome` : "", "aria-label": "Nome",
    oninput: (e) => { a.key = e.target.value; refresh(); },
  });
  const valueInput = h("input", {
    type: "text", name: "value", value: a.value, placeholder: choice?.example ? `es. ${choice.example}` : fmt.placeholder, "aria-label": "Valore",
    oninput: (e) => { a.value = e.target.value; refresh(); },
    onkeydown: (e) => { if (e.key === "Enter" && !addBtn.disabled) { e.preventDefault(); addBtn.click(); } },
  });
  const notesInput = h("input", { type: "text", value: a.notes, placeholder: "facoltative", "aria-label": "Note", oninput: (e) => { a.notes = e.target.value; } });

  addBtn.addEventListener("click", () => {
    state.params.push(candidate());
    adding = null;
    ctx.changed();
    renderParams();
    ctx.toast(`Aggiunto ${candidate().Key || "il parametro"}.`);
  });
  const cancel = h("button", { type: "button", class: "btn small ghost", onclick: () => { adding = null; renderParams(); } }, "Annulla");

  const form = h("div", { class: "param-add", onkeydown: (e) => { if (e.key === "Escape") { adding = null; renderParams(); } } },
    h("p", { class: "param-add-title" }, "Nuovo parametro"),
    a.list.length
      ? h("div", { class: "param-add-grid" },
        h("label", {}, h("span", {}, "Cosa vuoi aggiungere"), select),
        h("label", {}, h("span", {}, custom ? "Nome (inventalo tu)" : "Nome"), keyInput),
        h("label", {}, h("span", {}, "Valore"), valueInput),
        h("label", {}, h("span", {}, "Note"), notesInput))
      : h("p", { class: "muted" }, "Ci sono già tutti i parametri di questo gruppo."),
    a.list.length ? h("p", { class: "param-help" }, fmt.help) : null,
    a.list.length ? result : null,
    h("div", { class: "gc-actions" }, a.list.length ? addBtn : null, cancel));
  refresh();
  return form;
}
