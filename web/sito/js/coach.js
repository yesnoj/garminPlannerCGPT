/*
 * Scheda «Allievi»: come vanno gli atleti che segui.
 *
 * Serve il consenso dell'allievo: riceve un link di invito, lo accetta con il suo account e può
 * revocarlo. Finché non c'è il consenso le sue attività non vengono nemmeno chieste a Garmin.
 *
 * Gli allievi sono i piani salvati online in cui, nei dati dell'atleta, hai scelto chi è su Garmin.
 * Le attività si leggono al momento dal tuo Garmin Connect (quelle che l'atleta rende visibili ai
 * follower), tramite l'estensione: sul nostro server non si salva niente dei suoi allenamenti.
 */
import { buildGarminWorkout, mapSportType, isBlank } from "./dsl.js";
import { segments, totals, fmtDuration, fmtKm } from "./profile.js";
import { executedSteps, speedText } from "./garmin-data.js";
import { call } from "./garmin.js";
import { showAthleteActivity } from "./garmin-detail.js";
import { garminConn, extAtLeast, COACH_VERSION, userActivities, connect } from "./garmin-panel.js";
import { accountState, coachPlans, openPlanById, inviteAthlete, removeCoachLink, sendToAthlete } from "./account.js";
import { coachKey } from "./coach-plan.js";
import { confirmDialog } from "./dialog.js";
import { matchPlan, athleteStats, athleteAlerts, simpleActivity, sportBase, ymd, addDays, mondayOf, parseYmd } from "./coach-data.js";

const $ = (id) => document.getElementById(id);
const WEEKS_BACK = 4;
const DAY_NAMES = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"];
const SPORT_IT = { running: "Corsa", cycling: "Bici", swimming: "Nuoto" };

let ctx = null;
let h = null;
const S = { status: "idle", error: "", athletes: [], open: null, loadedAt: 0, shown: false };
const checks = new Map(); // id attività -> { ok, total } | null (senza obiettivi) | "err"

export function initCoach(context) {
  ctx = context;
  h = context.h;
  $("coach-refresh")?.addEventListener("click", () => load(true));
  document.addEventListener("garmin-status", () => { if (S.shown && S.status !== "loading") maybeLoad(); });
  document.addEventListener("account-change", () => { if (S.shown && S.status !== "loading") maybeLoad(); });
}

/** La scheda è stata aperta. */
export function coachShown() {
  S.shown = true;
  // a ogni apertura si rilegge chi ha dato il consenso: una revoca vale subito
  if (blocker()) render(); else load();
}
export function coachHidden() { S.shown = false; }

// ------------------------------------------------------------
// Cosa manca prima di poter mostrare gli allievi
// ------------------------------------------------------------

function blocker() {
  const acc = accountState();
  const conn = garminConn();
  if (!acc.enabled) return { text: "La scheda Allievi funziona sul sito online, con l'accesso." };
  if (!acc.user) return { text: "Accedi per vedere i tuoi allievi: sono i piani che salvi online.", action: h("a", { class: "btn primary", href: "/auth/google?back=%23allievi" }, "Accedi con Google") };
  if (conn.status === "noext") return { text: "Serve l'estensione Garmin Planner (versione 1.3 o successiva): installala dalla scheda Calendario." };
  if (conn.status === "unknown" || conn.status === "checking") return { text: "Mi collego a Garmin Connect…", wait: true };
  if (conn.status !== "ok") return { text: "Garmin Connect non è collegato.", action: h("button", { type: "button", class: "btn primary", onclick: () => connect() }, "Collega Garmin") };
  if (!extAtLeast(COACH_VERSION)) {
    return { text: `L'estensione è alla versione ${conn.version}: per gli allievi serve la ${COACH_VERSION}. Scarica il pacchetto aggiornato dalla scheda Calendario, sostituisci la cartella e premi «Ricarica» in chrome://extensions, poi ricarica questa pagina.` };
  }
  return null;
}

function maybeLoad() {
  const b = blocker();
  if (b) { render(); return; }
  if (S.status === "idle" || S.status === "error" || Date.now() - S.loadedAt > 10 * 60 * 1000) load();
  else render();
}

// ------------------------------------------------------------
// Caricamento
// ------------------------------------------------------------

async function load(force = false) {
  if (blocker()) { render(); return; }
  if (S.status === "loading") return;
  S.status = "loading";
  S.error = "";
  if (force) checks.clear();
  render();
  try {
    const { plans, links } = await coachPlans();
    const consent = new Map(links.map((l) => [l.garmin, l]));
    const byId = new Map();
    for (const p of plans) {
      const a = p.athlete || {};
      if (!a.garmin) continue;
      if (!byId.has(a.garmin)) {
        byId.set(a.garmin, {
          id: a.garmin, name: [a.nome, a.cognome].filter(Boolean).join(" ") || a.garminNome || a.garmin,
          garminName: a.garminNome || "", goal: a.obiettivo || "", race: a.gara || "", plans: [], planned: [], acts: [], error: "",
          link: consent.get(a.garmin) || null, loading: consent.get(a.garmin)?.status === "accepted",
        });
      }
      const ath = byId.get(a.garmin);
      if (!ath.plans.some((x) => x.name === p.name)) ath.plans.push({ id: p.id, name: p.name, sent: p.sent || null }); // dal più recente
      // lo stesso allenamento in due piani (es. una copia del piano): conta una volta sola
      for (const x of plannedFrom(p)) {
        if (!ath.planned.some((y) => y.date === x.date && y.sport === x.sport && y.title === x.title && y.steps === x.steps)) ath.planned.push(x);
      }
    }
    S.athletes = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "it"));
    S.status = "ok";
    S.loadedAt = Date.now();
    render();
    const since = addDays(mondayOf(today()), -7 * WEEKS_BACK);
    for (const ath of S.athletes) {
      if (!allowed(ath)) continue;
      try {
        const list = await userActivities(ath.id, 80);
        ath.acts = list.map(simpleActivity).filter((x) => x.date >= since);
      } catch (e) {
        ath.error = await notVisibleReason(e);
      }
      ath.loading = false;
      render();
    }
  } catch (e) {
    S.status = "error";
    S.error = e.message;
    render();
  }
}

const today = () => ymd(new Date());
const allowed = (ath) => ath.link?.status === "accepted";

/** Perché non si vedono le attività di un allievo. */
async function notVisibleReason(e) {
  const hidden = "Garmin non ti fa vedere le sue attività: dovete seguirvi su Garmin Connect e lui deve renderle visibili ai follower.";
  if (e.status === 403 || e.status === 404) return hidden;
  if (e.login) {
    // Garmin risponde «accedi» anche per un profilo privato: se il tuo collegamento funziona, è la privacy dell'atleta
    try { await call("status"); return hidden; } catch { return "Garmin Connect non è più collegato: accedi di nuovo e premi «Aggiorna»."; }
  }
  return e.message;
}

/** Gli allenamenti di un piano, con data, sport e stima di durata e distanza. */
function plannedFrom(plan) {
  const out = [];
  (plan.workouts || []).forEach((row, i) => {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(row.Date ?? ""));
    if (!m || isBlank(row.Steps)) return;
    let workout = null;
    let est = { seconds: 0, meters: 0 };
    try {
      workout = buildGarminWorkout(row, plan.params || [], plan.usePrefix !== false);
      est = totals(segments(workout, plan.params || []));
    } catch { workout = null; }
    let sport = null;
    try { sport = sportBase(mapSportType(row).sportTypeKey); } catch { sport = null; }
    out.push({
      key: `${plan.id}:${i}`, planId: plan.id, date: m[1], sport, workout, steps: String(row.Steps), sent: plan.sent || null, coachKey: coachKey(row),
      title: String(row.Description || workout?.workoutName || "Allenamento"),
      seconds: est.seconds, meters: est.meters,
    });
  });
  return out;
}

// ------------------------------------------------------------
// Pagina
// ------------------------------------------------------------

function render() {
  const box = $("coach-body");
  if (!box || !h) return;
  const note = $("coach-note");
  const b = blocker();
  if (b) {
    note.textContent = "";
    box.replaceChildren(h("div", { class: "coach-empty" }, h("p", {}, b.text), b.action || null));
    return;
  }
  if (S.status === "loading" && !S.athletes.length) { note.textContent = "Carico i piani dei tuoi allievi…"; box.replaceChildren(); return; }
  if (S.status === "error") {
    note.textContent = "";
    box.replaceChildren(h("div", { class: "coach-empty" }, h("p", { class: "gc-error" }, `Non riesco a caricare gli allievi: ${S.error}`),
      h("button", { type: "button", class: "btn", onclick: () => load(true) }, "Riprova")));
    return;
  }
  const busy = S.athletes.some((a) => a.loading);
  note.textContent = busy ? "Leggo le attività da Garmin Connect…" : S.loadedAt ? `Aggiornato alle ${new Date(S.loadedAt).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : "";
  if (!S.athletes.length) { box.replaceChildren(emptyState()); return; }
  const open = S.athletes.find((a) => a.id === S.open && allowed(a));
  box.replaceChildren(open ? athletePage(open) : overview());
}

function emptyState() {
  return h("div", { class: "coach-empty" },
    h("h3", {}, "Nessun allievo ancora"),
    h("p", {}, "Qui vedi come vanno gli atleti per cui prepari i piani: cosa hanno fatto, cosa hanno saltato e come sono andati gli allenamenti rispetto al piano."),
    h("ol", { class: "coach-steps" },
      h("li", {}, "Su Garmin Connect segui l'atleta e fatti seguire; lui deve rendere le sue attività visibili ai follower."),
      h("li", {}, "Apri il suo piano, premi il nome dell'atleta in alto e in «L'atleta su Garmin» sceglilo dall'elenco."),
      h("li", {}, "Salva il piano online: l'atleta compare qui."),
      h("li", {}, "Premi «Invita» e mandagli il link: quando accetta vedi i suoi allenamenti.")));
}

// --- consenso ---

const CONSENT = {
  none: "Per vedere i suoi allenamenti serve il suo consenso: mandagli un invito.",
  pending: "In attesa: non ha ancora risposto all'invito.",
  declined: "Ha rifiutato l'invito.",
  revoked: "Ha revocato il consenso.",
};

// --- invio del piano ---

/** A che punto è l'ultimo invio dei piani di un allievo: { level, text } o null. */
function sendState(ath, t) {
  const sent = ath.plans.filter((p) => p.sent);
  if (!sent.length) return null;
  const last = sent.sort((a, b) => b.sent.at - a.sent.at)[0];
  const s = last.sent;
  const day = new Date(s.at).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  if (s.changed) return { level: "warn", text: `Hai modificato «${last.name}» dopo l'invio del ${day}: rimandalo.` };
  if (!s.received_at || s.received_at < s.at) return { level: "", text: `Piano inviato il ${day}: non l'ha ancora aperto.` };
  const due = ath.planned.filter((x) => x.planId === last.id && x.date >= t);
  const on = due.filter((x) => s.loaded?.includes(x.coachKey)).length;
  if (!due.length) return { level: "", text: `Piano inviato il ${day} e aperto.` };
  return { level: on < due.length ? "warn" : "", text: on < due.length ? `Su Garmin ha ${on} allenamenti su ${due.length} da oggi in poi.` : `Ha su Garmin tutti gli allenamenti da oggi in poi (${due.length}).` };
}

const sendLine = (ath) => { const s = sendState(ath, today()); return s ? h("p", { class: `coach-alert ${s.level}` }, s.text) : null; };

async function send(ath) { if (await sendToAthlete(ath.plans, ath.name)) load(); }

/** Scheda di un allievo che non ha (ancora) dato il consenso. */
function consentCard(ath) {
  const st = ath.link?.status || "none";
  return h("div", { class: "coach-card locked" }, cardHead(ath),
    h("p", { class: `coach-alert ${st === "pending" ? "warn" : ""}` }, CONSENT[st]),
    h("div", { class: "invite-actions" },
      h("button", { type: "button", class: `btn small ${st === "pending" ? "ghost" : "primary"}`, onclick: () => invite(ath) },
        st === "pending" ? "Mostra il link" : st === "none" ? "Invita" : "Manda un nuovo invito"),
      st === "pending" ? h("button", { type: "button", class: "btn small ghost danger", onclick: () => unlink(ath) }, "Ritira l'invito") : null));
}

async function invite(ath) {
  try {
    await inviteAthlete(ath.plans[0].id, ath.name);
    load();
  } catch (e) { ctx.toast(`Non riesco a creare l'invito: ${e.message}`); }
}

async function unlink(ath) {
  const following = allowed(ath);
  const ok = await confirmDialog({
    title: following ? `Smettere di seguire ${ath.name}?` : "Ritirare l'invito?",
    text: [following ? "Non vedrai più i suoi allenamenti qui. Il piano resta; per seguirlo di nuovo servirà un nuovo invito." : "Il link che hai mandato non funzionerà più."],
    ok: following ? "Smetti di seguire" : "Ritira l'invito", danger: true,
  });
  if (!ok) return;
  try { await removeCoachLink(ath.link.id); S.open = null; load(); } catch (e) { ctx.toast(e.message); }
}

const cardHead = (ath) => h("div", { class: "coach-card-head" },
  h("span", { class: "coach-avatar", "aria-hidden": "true" }, initials(ath.name)),
  h("span", { class: "coach-who" }, h("strong", {}, ath.name), h("small", { class: "muted" }, [ath.goal, ath.race && `gara ${shortDate(ath.race)}`].filter(Boolean).join(", ") || ath.plans.map((p) => p.name).join(", "))));

// --- panoramica: una scheda per allievo ---

function overview() {
  const t = today();
  return h("div", { class: "coach-grid" }, S.athletes.map((ath) => {
    if (!allowed(ath)) return consentCard(ath);
    const items = matchPlan(ath.planned, ath.acts, t);
    const st = athleteStats(items, t);
    const alerts = ath.loading || ath.error ? [] : athleteAlerts(st);
    return h("button", { type: "button", class: "coach-card", onclick: () => { S.open = ath.id; render(); window.scrollTo(0, 0); } },
      cardHead(ath),
      weekStrip(items, st.week0, t),
      ath.loading ? h("p", { class: "muted coach-line" }, "Leggo le attività…")
        : ath.error ? h("p", { class: "coach-alert bad" }, ath.error)
          : h("dl", { class: "coach-stats" },
            stat("Questa settimana", st.weekPlanned ? `${st.weekDone} su ${st.weekPlanned} fatti` : "niente in programma", st.weekLeft ? `${st.weekLeft} ancora da fare` : ""),
            stat("Ultime 4 settimane", st.rate28 === null ? "–" : `${Math.round(st.rate28 * 100)}%`, st.total28 ? `${st.done28} su ${st.total28}` : ""),
            stat("Volume settimana", st.weekMeters ? fmtKm(st.weekMeters) : fmtDuration(st.weekSeconds), st.weekPlannedMeters ? `previsti ~${fmtKm(st.weekPlannedMeters)}` : ""),
            stat("Ultima attività", st.lastAct ? agoText(st.daysSinceLast) : "–", st.lastAct ? actLine(st.lastAct) : "")),
      alerts.length ? h("ul", { class: "coach-alerts" }, alerts.map((a) => h("li", { class: `coach-alert ${a.level}` }, a.text))) : null,
      sendLine(ath));
  }));
}

const stat = (k, v, sub) => h("div", {}, h("dt", {}, k), h("dd", {}, v), sub ? h("small", { class: "muted" }, sub) : null);

/** La settimana in corso: un quadratino per giorno con l'esito di ogni allenamento. */
function weekStrip(items, week0, t) {
  return h("ol", { class: "coach-week", "aria-label": "Settimana in corso" }, DAY_NAMES.map((name, i) => {
    const d = addDays(week0, i);
    const day = items.filter((x) => x.date === d);
    return h("li", { class: d === t ? "today" : "" },
      h("span", { class: "coach-day" }, name),
      h("span", { class: "coach-marks" }, day.length ? day.map((x) => mark(x)) : h("span", { class: "coach-mark none" }, "·")));
  }));
}

const MARK = {
  done: ["✓", "fatto"], missed: ["✗", "saltato"], today: ["○", "oggi, da fare"], todo: ["○", "in programma"], extra: ["+", "attività fuori piano"],
};
function mark(x) {
  const [sym, what] = MARK[x.status];
  const name = x.plan?.title || x.act?.title || "";
  return h("span", { class: `coach-mark ${x.status}`, title: `${name}: ${what}` }, sym);
}

// --- pagina dell'allievo ---

function athletePage(ath) {
  const t = today();
  const items = matchPlan(ath.planned, ath.acts, t);
  const st = athleteStats(items, t);
  const head = h("div", { class: "coach-page-head" },
    h("button", { type: "button", class: "btn small ghost", onclick: () => { S.open = null; render(); } }, "‹ Tutti gli allievi"),
    h("div", { class: "coach-who" },
      h("h3", {}, ath.name),
      h("p", { class: "muted" }, [ath.garminName && ath.garminName !== ath.name ? `su Garmin: ${ath.garminName}` : "", ath.goal, ath.race && `gara ${shortDate(ath.race)}`].filter(Boolean).join(", ")),
      h("p", { class: "muted coach-consent" }, `Consenso dato il ${new Date(ath.link.answered_at).toLocaleDateString("it-IT")} da ${ath.link.byEmail || ath.link.byName || "un account"}`)),
    h("span", { class: "spacer" }),
    h("button", { type: "button", class: "btn small primary", title: "L'allievo lo trova sul sito e lo carica sul suo Garmin", onclick: () => send(ath) }, "Invia il piano"),
    h("button", { type: "button", class: "btn small ghost", title: `Apri «${ath.plans[0].name}» nell'editor`, onclick: () => openPlan(ath.plans[0].id) }, "Apri il piano"),
    h("button", { type: "button", class: "btn small ghost danger", onclick: () => unlink(ath) }, "Smetti di seguire"));
  if (ath.loading) return h("div", {}, head, h("p", { class: "muted" }, "Leggo le attività…"));
  if (ath.error) return h("div", {}, head, h("p", { class: "coach-alert bad" }, ath.error));
  const alerts = athleteAlerts(st);
  const weeks = [];
  const nextWeek = addDays(st.week0, 7);
  if (items.some((i) => i.date >= nextWeek && i.date < addDays(nextWeek, 7))) weeks.push(nextWeek);
  for (let w = 0; w <= WEEKS_BACK; w++) weeks.push(addDays(st.week0, -7 * w));
  const page = h("div", { class: "coach-page" }, head, sendLine(ath),
    alerts.length ? h("ul", { class: "coach-alerts" }, alerts.map((a) => h("li", { class: `coach-alert ${a.level}` }, a.text))) : null,
    ...weeks.map((w0) => weekTable(ath, items.filter((i) => i.date >= w0 && i.date <= addDays(w0, 6)), w0, st.week0, t)));
  loadChecks(ath, items);
  return page;
}

function weekTable(ath, items, w0, cur, t) {
  const planned = items.filter((i) => i.plan);
  const done = planned.filter((i) => i.status === "done").length;
  const meters = items.filter((i) => i.act).reduce((s, i) => s + i.act.distance, 0);
  const label = w0 === cur ? "Questa settimana" : w0 > cur ? "Prossima settimana" : w0 === addDays(cur, -7) ? "Settimana scorsa" : `Settimana dal ${shortDate(w0)}`;
  const future = w0 > cur;
  const sub = [planned.length ? (future ? `${planned.length} in programma` : `${done} su ${planned.length} fatti`) : "niente in programma", meters ? fmtKm(meters) : ""].filter(Boolean).join(", ");
  return h("section", { class: "gc-sec coach-weeksec" },
    h("h3", {}, label, h("small", { class: "muted" }, ` ${shortDate(w0)} – ${shortDate(addDays(w0, 6))}${sub ? `: ${sub}` : ""}`)),
    items.length
      ? h("div", { class: "table-wrap" }, h("table", { class: "steps-table coach-table" },
        h("colgroup", {}, h("col", { class: "c-day" }), h("col", { class: "c-plan" }), h("col", { class: "c-done" }), h("col", { class: "c-out" })),
        h("thead", {}, h("tr", {}, ["Giorno", "Previsto", "Fatto", "Esito"].map((x) => h("th", {}, x)))),
        h("tbody", {}, items.map((i) => itemRow(ath, i, t)))))
      : h("p", { class: "muted" }, "Niente in programma e nessuna attività."));
}

function itemRow(ath, i, t) {
  const d = parseYmd(i.date);
  const day = `${DAY_NAMES[(d.getDay() + 6) % 7]} ${d.getDate()}`;
  const planned = i.plan ? h("span", {}, i.plan.title, h("small", { class: "muted" }, planText(i.plan))) : h("span", { class: "muted" }, "–");
  const done = i.act ? h("span", {}, i.act.title, h("small", { class: "muted" }, actLine(i.act))) : h("span", { class: "muted" }, "–");
  const tr = h("tr", { class: `coach-row ${i.status}${i.act ? " clickable" : ""}` },
    h("td", { class: i.date === t ? "today" : "" }, day), h("td", {}, planned), h("td", {}, done), h("td", { class: "coach-outcome" }, outcome(i)));
  if (i.act) {
    tr.tabIndex = 0;
    tr.title = "Apri il dettaglio dell'attività";
    const openIt = () => showAthleteActivity({ id: i.act.id, title: i.act.title, date: i.act.date }, i.plan?.workout || null, ath.name);
    tr.addEventListener("click", openIt);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter") openIt(); });
  }
  return tr;
}

function outcome(i) {
  const [sym, what] = MARK[i.status];
  const base = h("span", { class: `coach-mark ${i.status}` }, sym);
  const text = { done: "fatto", missed: "saltato", today: "oggi", todo: "in programma", extra: "fuori piano" }[i.status] || what;
  const c = i.act && i.plan ? checks.get(String(i.act.id)) : undefined;
  let extra = null;
  if (c && c !== "err" && c.total) extra = h("small", { class: c.ok === c.total ? "ok" : "warn" }, `${c.ok} su ${c.total} step centrati`);
  else if (c === undefined && i.status === "done" && i.plan?.workout) extra = h("small", { class: "muted" }, "…");
  if ((i.status === "today" || i.status === "todo") && i.plan?.sent) {
    const s = i.plan.sent;
    const opened = s.received_at && s.received_at >= s.at;
    extra = !opened ? h("small", { class: "muted" }, "ultimo invio non aperto")
      : s.loaded?.includes(i.plan.coachKey) ? h("small", { class: "ok" }, "su Garmin") : h("small", { class: "muted" }, "non ancora su Garmin");
  }
  return h("span", { class: "coach-out" }, base, ` ${text}`, extra);
}

/** Per le attività fatte con un allenamento del piano: quanti step con obiettivo sono stati centrati. */
let checking = false;
async function loadChecks(ath, items) {
  if (checking) return;
  const todo = items.filter((i) => i.status === "done" && i.plan?.workout && !checks.has(String(i.act.id))).slice(0, 25);
  if (!todo.length) return;
  checking = true;
  try {
    for (const i of todo) {
      try {
        const splits = await call("getActivitySplits", { activityId: i.act.id });
        const ex = executedSteps(splits?.lapDTOs || [], i.plan.workout, i.plan.sport || "running");
        const withTarget = ex.filter((e) => e.verdict);
        // giri non legati agli step (allenamento non avviato sull'orologio): niente confronto
        const linked = ex.some((e) => !e.extra);
        checks.set(String(i.act.id), linked && withTarget.length ? { ok: withTarget.filter((e) => e.verdict === "ok").length, total: withTarget.length } : null);
      } catch {
        checks.set(String(i.act.id), "err");
      }
      if (S.open === ath.id) render();
      if (S.open !== ath.id) break;
    }
  } finally {
    checking = false;
  }
}

async function openPlan(id) {
  await openPlanById(id);
  ctx.showTab("workouts");
}

// --- testi ---

const initials = (n) => String(n).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const shortDate = (s) => { const d = parseYmd(s); return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" }); };
const agoText = (n) => (n === 0 ? "oggi" : n === 1 ? "ieri" : `${n} giorni fa`);
function actLine(a) {
  const sport = SPORT_IT[a.sport] || "";
  const parts = [sport, a.distance ? fmtKm(a.distance) : "", a.duration ? fmtDuration(a.duration) : ""];
  if (a.speed && SPORT_IT[a.sport]) parts.push(speedText(a.speed, a.sport));
  return parts.filter((x) => x && x !== "–").join(", ");
}
function planText(p) {
  const parts = [SPORT_IT[p.sport] || "", p.seconds ? `~${fmtDuration(p.seconds)}` : "", p.meters ? `~${fmtKm(p.meters)}` : ""];
  return parts.filter((x) => x && x !== "–" && x !== "~–").join(", ");
}
