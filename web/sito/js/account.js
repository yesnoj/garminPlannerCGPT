/*
 * Account e piani online: «Accedi con Google» nella barra in alto, «I miei piani» con le versioni,
 * salvataggio automatico del piano aperto quando è collegato a un piano online.
 *
 * Il server (web/src/worker.js) risponde a /api/me con { enabled: false } finché gli account
 * non sono configurati: in quel caso qui non si mostra niente e il sito resta come prima.
 */

import { confirmDialog, formDialog } from "./dialog.js";
import { mergeCoachPlan, coachKey } from "./coach-plan.js";
import { availableMetrics, shownMetrics, buildShareData } from "./garmin-detail.js";

let ctx = null; // { state, h, toast, flush, snapshot(), load(data, cloud) }
const acc = { enabled: false, user: null, saving: false, savedAt: null, error: "", timer: null, dirty: false };
const $ = (id) => document.getElementById(id);
const AUTOSAVE_MS = 4000;

async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { acc.user = null; renderAccount(); }
  if (!res.ok) throw new Error(data.error || `errore ${res.status}`);
  return data;
}

const nWorkouts = (n) => (Number(n) === 1 ? "1 allenamento" : `${n ?? 0} allenamenti`);
const fmtWhen = (ms) => {
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `oggi alle ${time}`;
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `ieri alle ${time}`;
  return `${d.toLocaleDateString("it-IT", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" })} alle ${time}`;
};

// ------------------------------------------------------------
// Barra in alto
// ------------------------------------------------------------

// stato del collegamento a Garmin, dal pannello Garmin (evento "garmin-status")
let garmin = null;
const GARMIN_LINE = {
  ok: (g) => `Garmin collegato${g.name ? `: ${g.name}` : ""}`,
  login: () => "Garmin: non hai fatto l'accesso a Garmin Connect",
  noext: () => "Garmin: serve l'estensione per Chrome o Edge",
  stale: () => "Garmin: ricarica la pagina",
  error: () => "Garmin non risponde",
  unknown: () => "Garmin non collegato",
};
const ringClass = (st) => (st === "ok" ? "ok" : st === "login" || st === "stale" || st === "error" ? "warn" : st === "unknown" || st === "noext" ? "off" : "busy");

function paintGarmin() {
  document.body.classList.toggle("account-on", Boolean(acc.enabled && acc.user));
  const me = document.querySelector(".account-me");
  if (!me) return;
  const st = garmin?.status || "checking";
  me.dataset.garmin = ringClass(st);
  me.title = `${acc.user?.email || ""}\n${(GARMIN_LINE[st] || (() => "Garmin: collegamento…"))(garmin || {})}`.trim();
}

export async function initAccount(context) {
  ctx = context;
  document.addEventListener("garmin-status", (e) => { garmin = e.detail; paintGarmin(); });
  garmin = ctx.garminStatus?.() || null;
  // ritorno dall'accesso con Google
  const notes = { "#accesso-ok": "Accesso effettuato.", "#accesso-annullato": "Accesso annullato.", "#accesso-fallito": "Accesso non riuscito: riprova." };
  if (notes[location.hash]) {
    ctx.toast(notes[location.hash]);
    history.replaceState(null, "", location.pathname);
  }
  try {
    const me = await (await fetch("/api/me", { credentials: "same-origin" })).json();
    acc.enabled = Boolean(me.enabled);
    acc.user = me.user || null;
  } catch {
    acc.enabled = false; // sito aperto senza il Worker (es. in locale): niente account
  }
  renderAccount();
  if (acc.user && ctx.state.cloud) saveSoon(0); // modifiche fatte prima di ricaricare la pagina
  checkInbox();
  window.addEventListener("focus", () => { if (Date.now() - inboxAt > 60 * 1000) checkInbox(); });
}

function renderAccount() {
  document.dispatchEvent(new CustomEvent("account-change"));
  const box = $("account");
  if (!box) return;
  box.hidden = !acc.enabled;
  if (!acc.enabled) return;
  const { h } = ctx;
  if (!acc.user) {
    paintGarmin();
    box.replaceChildren(h("a", { class: "btn ghost account-login", href: "/auth/google", title: "Accedi con il tuo account Google per salvare i piani online" },
      h("span", { class: "g-mark", "aria-hidden": "true" }, "G"), "Accedi"));
    renderCloudState();
    return;
  }
  const who = acc.user.name || acc.user.email || "Account";
  box.replaceChildren(
    h("button", { type: "button", class: "btn ghost", id: "btn-myplans" , onclick: openPlans }, "I miei piani"),
    h("button", { type: "button", class: "account-me", title: acc.user.email || "", "aria-haspopup": "menu", onclick: accountMenu },
      h("span", { class: "avatar", "aria-hidden": "true" }, who.trim().charAt(0).toUpperCase()), h("span", { class: "sr-only" }, who)),
  );
  renderCloudState();
  paintGarmin();
}

async function accountMenu(e) {
  const r = e.currentTarget.getBoundingClientRect(); // prima dell'await: dopo currentTarget non c'è più
  const { openMenu } = await import("./menu.js");
  const st = garmin?.status || "checking";
  const gLine = (GARMIN_LINE[st] || (() => "Garmin: collegamento…"))(garmin || {});
  openMenu({ preventDefault() {}, clientX: r.left, alignRight: r.right, clientY: r.bottom + 6 }, [
    { title: `${acc.user.name || ""} ${acc.user.email ? `(${acc.user.email})` : ""}`.trim(), row: [] },
    { title: gLine, row: [] },
    garmin?.action ? { label: garmin.action.label, action: garmin.action.run } : null,
    { label: "Apri Garmin Connect", action: () => (garmin?.open || (() => window.open("https://connect.garmin.com/app/calendar", "_blank", "noopener")))() },
    "-",
    { label: "I miei piani", action: openPlans },
    { label: "I miei link condivisi", action: openShares },
    { label: "Chi mi segue", action: openFollowers },
    { label: ctx.state.cloud ? "Salva una nuova versione" : "Salva online", action: () => saveOnline(true) },
    "-",
    { label: "Privacy e dati", action: () => window.open("/privacy", "_blank", "noopener") },
    { label: "Esci", action: logout },
    { label: "Elimina il mio account…", danger: true, action: confirmDeleteAccount },
  ].filter(Boolean));
}

/** Sotto il nome del file: «Salvato online oggi alle 18:02», «Salvataggio…», errori. */
// nuvoletta con la spunta (salvato), i puntini (sto salvando) o il punto esclamativo (non salvato)
const CLOUD = "M7 18.5h10a4 4 0 0 0 .7-7.94A5.75 5.75 0 0 0 6.6 9.2 4.7 4.7 0 0 0 7 18.5Z";
const CLOUD_MARK = { ok: "m9 13.4 2.2 2.2 4-4.2", busy: "M9 13.8h.01M12 13.8h.01M15 13.8h.01", err: "M12 10.6v2.8M12 15.8h.01", off: "" };
function cloudIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of [CLOUD, CLOUD_MARK[kind]].filter(Boolean)) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

/** Stato del salvataggio online: in alto solo icona e una parola, il resto nel suggerimento. Clic: I miei piani. */
function renderCloudState() {
  const el = $("cloud-state");
  if (!el) return;
  const cloud = ctx.state.cloud;
  el.onclick = () => { if (acc.user) openPlans(); else location.href = "/auth/google"; };
  if (!acc.enabled || !cloud) { el.replaceChildren(); el.hidden = true; return; }
  el.hidden = false;
  const [kind, word, full] = !acc.user ? ["off", "Accedi", "Piano online: accedi per salvare le modifiche"]
    : acc.error ? ["err", "Non salvato", `Non salvato online: ${acc.error}`]
      : acc.saving || acc.dirty ? ["busy", "Salvo…", "Salvataggio online in corso"]
        : acc.savedAt ? ["ok", "Salvato", `Salvato online ${fmtWhen(acc.savedAt)}`] : ["ok", "Online", "Piano online"];
  el.dataset.kind = kind;
  el.title = acc.user ? `${full}\nClic per aprire «I miei piani»` : full;
  el.setAttribute("aria-label", full);
  el.replaceChildren(cloudIcon(kind), word);
}

// ------------------------------------------------------------
// Salvataggio
// ------------------------------------------------------------

/** Da chiamare a ogni modifica del piano: se è collegato a un piano online, lo salva dopo qualche secondo. */
export function planChanged() {
  if (!acc.user || !ctx?.state.cloud) return;
  reportSoon();
  acc.dirty = true;
  saveSoon(AUTOSAVE_MS);
}

function saveSoon(ms) {
  clearTimeout(acc.timer);
  acc.dirty = true;
  renderCloudState();
  acc.timer = setTimeout(() => saveNow(false), ms);
}

async function saveNow(newVersion) {
  const cloud = ctx.state.cloud;
  if (!acc.user || !cloud) return;
  if (acc.saving) { saveSoon(1000); return; }
  clearTimeout(acc.timer);
  acc.saving = true;
  acc.dirty = false;
  renderCloudState();
  try {
    const r = await call("PUT", `/api/plans/${cloud.id}`, { data: ctx.snapshot(), newVersion });
    acc.savedAt = r.savedAt;
    acc.error = "";
  } catch (e) {
    acc.error = e.message;
    if (/non trovato/i.test(e.message)) { ctx.state.cloud = null; ctx.flush(); } // eliminato da un altro dispositivo
  } finally {
    acc.saving = false;
    renderCloudState();
  }
}

/** Salva subito le modifiche in attesa (prima di sostituire il piano aperto). */
export async function saveCloudNow() {
  if (acc.user && ctx.state.cloud && (acc.dirty || acc.saving)) await saveNow(false);
}

/** «Salva online»: la prima volta chiede il nome, poi salva una nuova versione. */
export async function saveOnline(newVersion = true) {
  if (!acc.user) { location.href = "/auth/google"; return; }
  if (!ctx.state.workouts.length) { ctx.toast("Il piano è vuoto."); return; }
  if (ctx.state.cloud) {
    await saveNow(newVersion);
    if (!acc.error) ctx.toast("Nuova versione salvata online.");
    return;
  }
  const name = await askName("Salva online", "Nome del piano", defaultName());
  if (!name) return;
  try {
    const r = await call("POST", "/api/plans", { name, data: ctx.snapshot() });
    ctx.state.cloud = { id: r.id, name: r.name };
    acc.savedAt = r.savedAt;
    acc.error = "";
    ctx.flush();
    renderCloudState();
    ctx.toast(`Salvato online come «${r.name}». Da ora le modifiche si salvano da sole.`);
  } catch (e) {
    ctx.toast(`Non riesco a salvare online: ${e.message}`);
  }
}

function defaultName() {
  const who = ctx.athleteName?.(ctx.state.athlete);
  if (who) return `${who}${ctx.state.athlete.obiettivo ? ` - ${ctx.state.athlete.obiettivo}` : ""}`;
  const f = String(ctx.state.fileName || "").replace(/\.xlsx?$/i, "").replace(/[_-]+/g, " ").trim();
  return f || `Piano del ${new Date().toLocaleDateString("it-IT")}`;
}

async function logout() {
  if (acc.dirty) await saveNow(false);
  try { await call("POST", "/auth/logout"); } catch { /* già uscito */ }
  acc.user = null;
  checkInbox();
  ctx.toast("Sei uscito. Il piano aperto resta in questo browser.");
  renderAccount();
}

// ------------------------------------------------------------
// Finestra «I miei piani»
// ------------------------------------------------------------

function dialog() {
  let d = $("plans-dialog");
  if (!d) {
    d = ctx.h("dialog", { class: "plans-dialog", id: "plans-dialog", "aria-labelledby": "plans-title" });
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  return d;
}

function askName(title, label, value) {
  return formDialog({ title, fields: [{ name: "v", label, value, required: true, autofocus: true }], ok: title }).then((r) => r?.v || null);
}

export async function openPlans() {
  if (!acc.user) { location.href = "/auth/google"; return; }
  const { h } = ctx;
  const d = dialog();
  d.onclose = null;
  const body = h("div", { class: "plans-body" }, h("p", { class: "muted" }, "Carico i tuoi piani…"));
  const cloud = ctx.state.cloud;
  d.replaceChildren(
    h("header", { class: "plans-head" },
      h("div", {}, h("h2", { id: "plans-title" }, "I miei piani"),
        h("p", { class: "muted" }, "Salvati online nel tuo account: li apri da qualunque computer o telefono. Ogni piano tiene le versioni precedenti.")),
      h("button", { type: "button", class: "btn ghost small", onclick: () => d.close() }, "Chiudi")),
    h("div", { class: "plans-upload" },
      h("p", {}, "Hai dei piani in Excel sul computer? Caricali qui: ognuno diventa un piano online (puoi sceglierne più di uno)."),
      h("label", { class: "btn small ghost" }, "Carica Excel dal computer",
        h("input", { type: "file", accept: ".xlsx,.xls", multiple: true, hidden: true, onchange: (e) => uploadExcels([...e.target.files]) }))),
    h("div", { class: "plans-current" },
      cloud
        ? h("p", {}, "Il piano aperto è collegato a ", h("b", {}, cloud.name), ": le modifiche si salvano da sole.")
        : h("p", {}, ctx.state.workouts.length ? "Il piano aperto è solo in questo browser." : "Nessun piano aperto."),
      ctx.state.workouts.length
        ? h("button", { type: "button", class: "btn primary small", onclick: async () => { await saveOnline(true); openPlans(); } },
          cloud ? "Salva una nuova versione" : "Salva online il piano aperto")
        : ""),
    body,
  );
  if (!d.open) d.showModal();
  try {
    const { plans } = await call("GET", "/api/plans");
    if (!plans.length) {
      body.replaceChildren(h("p", { class: "plans-empty" }, "Non hai ancora piani online. Apri o crea un piano e premi «Salva online il piano aperto»."));
      return;
    }
    body.replaceChildren(h("ul", { class: "plans-list" }, ...plans.map((p) => planItem(p))));
  } catch (e) {
    body.replaceChildren(h("p", { class: "gc-error" }, `Non riesco a leggere i piani: ${e.message}`));
  }
}

async function uploadExcels(files) {
  if (!files.length) return;
  let ok = 0;
  const errors = [];
  const problems = [];
  for (const f of files) {
    try {
      const data = await ctx.readExcel(f);
      const name = f.name.replace(/\.xlsx?$/i, "").replace(/[_]+/g, " ").trim() || f.name;
      await call("POST", "/api/plans", { name, data });
      ok++;
      const bad = (data.issues || []).filter((i) => i.level === "error").length;
      if (bad) problems.push(`«${name}» ha ${bad === 1 ? "1 errore" : `${bad} errori`}`);
    } catch (e) {
      errors.push(`${f.name}: ${e.message}`);
    }
  }
  if (ok) ctx.toast(ok === 1 ? "Excel caricato tra i tuoi piani online." : `${ok} Excel caricati tra i tuoi piani online.`);
  if (problems.length) ctx.toast(`${problems.join(", ")}: aprilo da qui e ti mostro cosa correggere.`);
  if (errors.length) ctx.toast(`Non caricati: ${errors.join("; ")}`);
  openPlans();
}

function planItem(p) {
  const { h } = ctx;
  const isOpen = ctx.state.cloud?.id === p.id;
  const versions = h("div", { class: "plans-versions", hidden: true });
  const li = h("li", { class: `plans-item${isOpen ? " open" : ""}` },
    h("div", { class: "plans-info" },
      h("b", {}, p.name, isOpen ? h("span", { class: "plans-badge" }, "aperto") : ""),
      h("span", { class: "muted" }, `${nWorkouts(p.workouts)}, modificato ${fmtWhen(p.updated_at)}`)),
    h("div", { class: "plans-actions" },
      isOpen ? "" : h("button", { type: "button", class: "btn small primary", onclick: () => openPlan(p.id) }, "Apri"),
      h("button", { type: "button", class: "btn small ghost", onclick: () => toggleVersions(p, versions) }, `Versioni (${p.versions})`),
      h("button", { type: "button", class: "btn small ghost", onclick: () => renamePlan(p) }, "Rinomina"),
      h("button", { type: "button", class: "btn small ghost danger", onclick: (e) => deletePlan(p, e.currentTarget) }, "Elimina")),
    versions);
  return li;
}

async function toggleVersions(p, box) {
  const { h } = ctx;
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(h("p", { class: "muted" }, "Carico le versioni…"));
  try {
    const { versions } = await call("GET", `/api/plans/${p.id}/versions`);
    box.replaceChildren(h("ol", {}, ...versions.map((v, i) => h("li", {},
      h("span", {}, i === 0 ? "Ultima: " : "", `${fmtWhen(v.updated_at)}, ${nWorkouts(v.workouts)}`),
      i === 0 ? "" : h("button", { type: "button", class: "btn small ghost", onclick: () => openPlan(p.id, v.id) }, "Ripristina questa")))),
    h("p", { class: "muted small" }, "Le modifiche fatte di seguito entro mezz'ora finiscono nella stessa versione. Ripristinandone una vecchia, diventa l'ultima e le altre restano."));
  } catch (e) {
    box.replaceChildren(h("p", { class: "gc-error" }, e.message));
  }
}

async function openPlan(id, versionId = null) {
  const current = ctx.state;
  if (current.workouts.length && !current.cloud && !(await confirmStep(
    "Il piano aperto è solo in questo browser: aprendone un altro lo perdi. Salvalo prima online o in Excel, se ti serve.", "Apri comunque"))) return false;
  if (acc.dirty) await saveNow(false);
  try {
    const r = await call("GET", versionId ? `/api/plans/${id}/versions/${versionId}` : `/api/plans/${id}`);
    if (!r.data) throw new Error("piano vuoto");
    ctx.load(r.data, { id: r.id, name: r.name });
    acc.savedAt = r.version?.updated_at || null;
    acc.error = "";
    dialog().close();
    if (versionId) {
      await saveNow(true); // la versione ripristinata diventa l'ultima
      ctx.toast(`«${r.name}»: ripristinata la versione salvata ${fmtWhen(r.version.updated_at)}.`);
    } else {
      ctx.toast(`Aperto «${r.name}».`);
    }
    renderCloudState();
    return true;
  } catch (e) {
    ctx.toast(`Non riesco ad aprire il piano: ${e.message}`);
    return false;
  }
}

async function renamePlan(p) {
  const name = await askName("Rinomina", "Nuovo nome", p.name);
  if (name && name !== p.name) {
    try {
      await call("PUT", `/api/plans/${p.id}`, { name });
      if (ctx.state.cloud?.id === p.id) { ctx.state.cloud.name = name; ctx.flush(); }
    } catch (e) { ctx.toast(e.message); }
  }
  openPlans();
}

async function deletePlan(p, btn) {
  // secondo clic per confermare, senza finestre del browser
  if (btn.dataset.confirm !== "1") {
    btn.dataset.confirm = "1";
    btn.textContent = "Conferma: elimina";
    setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ""; btn.textContent = "Elimina"; } }, 4000);
    return;
  }
  try {
    await call("DELETE", `/api/plans/${p.id}`);
    if (ctx.state.cloud?.id === p.id) { ctx.state.cloud = null; ctx.flush(); renderCloudState(); }
    ctx.toast(`Eliminato «${p.name}» e le sue versioni. Il piano aperto nel browser resta.`);
  } catch (e) { ctx.toast(e.message); }
  openPlans();
}

function confirmStep(text, okLabel) {
  return confirmDialog({ title: "Sei sicuro?", text, ok: okLabel });
}

async function confirmDeleteAccount() {
  const v = await formDialog({
    title: "Elimina il mio account",
    intro: "Cancella il tuo account e tutti i piani salvati online, con tutte le versioni. Non si può annullare. Gli Excel sul tuo computer e il piano aperto in questo browser non vengono toccati.",
    fields: [{ name: "sure", type: "checkbox", label: "Ho capito, elimina tutto", required: true }],
    ok: "Elimina account e piani",
  });
  if (!v) return;
  try {
    await call("DELETE", "/api/account");
    acc.user = null;
    ctx.state.cloud = null;
    ctx.flush();
    renderAccount();
    ctx.toast("Account eliminato con tutti i piani online. Il piano aperto resta in questo browser.");
  } catch (e) { ctx.toast(e.message); }
}

// ------------------------------------------------------------
// Condividere il report di un'attività
// ------------------------------------------------------------

const shareUrl = (id) => `${location.origin}/r/${id}`;

/** Dal dettaglio di un'attività: sceglie cosa includere, salva il report online e dà il link. */
export async function shareActivity(data) {
  if (!acc.enabled) { ctx.toast("La condivisione non è disponibile su questo sito."); return; }
  if (!acc.user) {
    const ok = await confirmDialog({
      title: "Accedi per condividere",
      text: ["Il report va salvato online per poterlo aprire da un link: serve l'accesso con Google.", "Dopo l'accesso riapri l'attività e premi di nuovo «Condividi»."],
      ok: "Accedi con Google",
    });
    if (ok) location.href = "/auth/google?back=%23calendario";
    return;
  }
  // si condivide tutto: chi apre il link sceglie poi quali grafici guardare
  const all = availableMetrics(data.details, data.sportBase);
  const metrics = all.map((m) => m.id);
  // all'apertura mostra i grafici che stai guardando tu (o quelli predefiniti)
  const looking = shownMetrics().filter((id) => metrics.includes(id));
  const defaults = all.filter((m) => m.def).map((m) => m.id);
  const payload = buildShareData(data, {
    title: data.title, compare: true, laps: true, charts: true, map: true, location: true,
    metrics, shown: looking.length ? looking : defaults.length ? defaults : metrics,
  });
  try {
    const r = await call("POST", "/api/shares", { title: data.title, date: data.date, data: payload });
    await showLink(shareUrl(r.id));
  } catch (e) {
    ctx.toast(`Non riesco a creare il link: ${e.message}`);
  }
}

async function showLink(url, note = "Chi lo apre vede il report completo in sola lettura e sceglie quali grafici guardare. La mappa non mostra i primi e gli ultimi 300 m. Puoi disattivarlo quando vuoi da «I miei link condivisi», nel menu del tuo account.") {
  const { h } = ctx;
  const box = h("span", { class: "share-url" },
    h("input", { type: "text", readonly: true, value: url, "aria-label": "Link da copiare", onfocus: (e) => e.target.select() }));
  const ok = await confirmDialog({
    title: "Link pronto",
    text: [box, note],
    ok: "Copia il link", cancel: "Chiudi",
  });
  if (!ok) return;
  try { await navigator.clipboard.writeText(url); ctx.toast("Link copiato: incollalo dove vuoi."); } catch { ctx.toast(url); }
}

async function openShares() {
  const { h } = ctx;
  const d = dialog();
  d.onclose = null;
  const body = h("div", { class: "plans-body" }, h("p", { class: "muted" }, "Carico i tuoi link…"));
  d.replaceChildren(
    h("header", { class: "plans-head" },
      h("div", {}, h("h2", { id: "plans-title" }, "I miei link condivisi"),
        h("p", { class: "muted" }, "I report delle attività che hai condiviso. Disattivando un link, chi lo apre non vede più niente.")),
      h("button", { type: "button", class: "btn ghost small", onclick: () => d.close() }, "Chiudi")),
    body);
  if (!d.open) d.showModal();
  try {
    const { shares } = await call("GET", "/api/shares");
    if (!shares.length) { body.replaceChildren(h("p", { class: "plans-empty" }, "Non hai ancora condiviso niente. Apri un'attività nel Calendario e premi «Condividi».")); return; }
    body.replaceChildren(h("ul", { class: "plans-list" }, ...shares.map((sh) => h("li", { class: "plans-item" },
      h("div", { class: "plans-info" },
        h("b", {}, sh.title),
        h("span", { class: "muted" }, `${sh.activity_date ? `attività del ${new Date(sh.activity_date).toLocaleDateString("it-IT")}, ` : ""}creato ${fmtWhen(sh.created_at)}, ${sh.views === 1 ? "1 visita" : `${sh.views || 0} visite`}`)),
      h("div", { class: "plans-actions" },
        h("a", { class: "btn small ghost", href: shareUrl(sh.id), target: "_blank", rel: "noopener" }, "Apri"),
        h("button", { type: "button", class: "btn small ghost", onclick: async () => { try { await navigator.clipboard.writeText(shareUrl(sh.id)); ctx.toast("Link copiato."); } catch { ctx.toast(shareUrl(sh.id)); } } }, "Copia link"),
        h("button", { type: "button", class: "btn small ghost danger", onclick: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Conferma: disattiva"; return; }
          try { await call("DELETE", `/api/shares/${sh.id}`); ctx.toast("Link disattivato."); } catch (err) { ctx.toast(err.message); }
          openShares();
        } }, "Disattiva"))))));
  } catch (e) {
    body.replaceChildren(h("p", { class: "gc-error" }, `Non riesco a leggere i link: ${e.message}`));
  }
}

/** Il piano aperto è cambiato del tutto (nuovo piano, Excel aperto): non è più collegato a quello online. */
export function planReplaced() {
  clearTimeout(acc.timer);
  acc.dirty = false;
  acc.error = "";
  acc.savedAt = null;
  renderCloudState();
}

// ------------------------------------------------------------
// Scheda «Allievi»
// ------------------------------------------------------------

/** { enabled, user } dell'account. */
export const accountState = () => ({ enabled: acc.enabled, user: acc.user });

/** I piani salvati online con l'atleta collegato a Garmin (ultima versione). */
export async function coachPlans() {
  const { plans, links } = await call("GET", "/api/coach");
  return { plans: plans || [], links: links || [] };
}

const inviteUrl = (id) => `${location.origin}/i/${id}`;

/** Crea (o riprende) l'invito per l'atleta di un piano e ne mostra il link. Ritorna { id, status }. */
export async function inviteAthlete(planId, name) {
  const r = await call("POST", "/api/coach/invite", { planId });
  if (r.status === "pending") {
    await showLink(inviteUrl(r.id), `Mandalo a ${name}. Lo apre anche dal telefono, legge cosa vedrai e sceglie se accettare. Finché non accetta non vedi i suoi allenamenti.`);
  }
  return r;
}

/**
 * Manda all'allievo il piano aperto nell'editor, o uno dei piani di `plans` ([{ id, name }]).
 * Ritorna true se è partito.
 */
export async function sendToAthlete(plans = null, who = ctx.athleteName?.(ctx.state.athlete)) {
  if (!acc.enabled) { ctx.toast("L'invio funziona sul sito online, con l'accesso."); return false; }
  if (!acc.user) { location.href = "/auth/google"; return false; }
  if (!plans) {
    if (!ctx.state.athlete?.garmin) { ctx.toast("Prima indica chi è su Garmin: clicca il nome dell'atleta in alto e scegli «L'atleta su Garmin»."); return false; }
    if (!ctx.state.cloud) await saveOnline(true);
    if (!ctx.state.cloud) return false;
    plans = [ctx.state.cloud];
  }
  const v = await formDialog({
    title: `Invia il piano a ${who || "l'allievo"}`,
    intro: "Lo trova sul sito quando fa l'accesso e lo carica sul suo Garmin con un clic. Se l'avevi già mandato, riceve solo le differenze. Resta tutto anche in Excel: puoi esportarlo quando vuoi.",
    fields: [{ name: "plan", label: "Piano", type: "select", options: plans.map((p) => [p.id, p.name]), value: plans[0].id }], ok: "Invia",
  });
  if (!v) return false;
  try {
    await saveCloudNow(); // se è quello aperto, manda anche le ultime modifiche
    if (acc.error) throw new Error(`le ultime modifiche non sono salvate online (${acc.error})`);
    const r = await call("POST", "/api/coach/send", { planId: v.plan });
    ctx.toast(`Inviato a ${who || "l'allievo"}: ${nWorkouts(r.workouts)}.`);
    return true;
  } catch (e) {
    ctx.toast(`Non inviato: ${e.message}`);
    return false;
  }
}

// ------------------------------------------------------------
// Lato allievo: piani mandati dall'allenatore
// ------------------------------------------------------------

let inboxAt = 0;
const isNew = (x) => !x.received_at || x.received_at < x.sent_at;

/** Cerca piani nuovi: se ce ne sono, li annuncia in cima alla pagina. */
async function checkInbox() {
  const box = $("coach-inbox");
  if (!box) return;
  if (!acc.user) { box.hidden = true; return; }
  inboxAt = Date.now();
  let list;
  try { list = (await call("GET", "/api/inbox")).inbox.filter(isNew); } catch { return; }
  const { h } = ctx;
  box.replaceChildren(...list.map((x) => h("p", {},
    h("span", {}, h("b", {}, x.coach || "Il tuo allenatore"), x.received_at ? " ha aggiornato " : " ti ha mandato ", h("b", {}, `«${x.name}»`), x.received_at ? "" : `: ${nWorkouts(x.workouts)}`, "."),
    h("button", { type: "button", class: "btn small primary", onclick: (e) => receivePlan(x.id, e.currentTarget) }, x.received_at ? "Vedi le novità" : "Apri il piano"))));
  box.hidden = !list.length;
}

/** Apre un piano dell'allenatore: lo unisce alla copia dell'allievo, tenendo quello che ha già su Garmin. */
async function receivePlan(id, btn = null) {
  if (btn) btn.disabled = true;
  try {
    await saveCloudNow(); // la copia aperta può avere modifiche o id di Garmin non ancora salvati
    const it = await call("GET", `/api/inbox/${id}`);
    const mine = it.planId ? (await call("GET", `/api/plans/${it.planId}`)).data : null;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const seed = mine || ctx.state.forOther ? [] : ctx.state.workouts;
    const m = mergeCoachPlan(mine?.workouts || [], it.data.workouts, today, seed);
    // da togliere da Garmin: quelli di adesso e quelli rimasti da una versione precedente
    const removed = [...(mine?.fromCoach?.removed || []), ...m.removed.filter((r) => String(r.WorkoutId || ""))
      .map((r) => ({ WorkoutId: String(r.WorkoutId), Description: r.Description, Date: r.Date }))];
    const data = {
      workouts: m.rows, params: it.data.params, usePrefix: it.data.usePrefix, athlete: it.data.athlete, forOther: false,
      fileName: mine?.fileName || "", workbook: mine?.workbook || null, fromCoach: { id: it.id, coach: it.coach || "", removed },
    };
    let planId = it.planId;
    if (planId) await call("PUT", `/api/plans/${planId}`, { data, newVersion: true });
    else planId = (await call("POST", "/api/plans", { name: it.name, data })).id;
    await call("POST", `/api/inbox/${id}/received`, { planId, sent_at: it.sent_at });
    reported = "";
    checkInbox();
    if (!(await openPlan(planId))) { ctx.toast(`Il piano è tra «I miei piani», con il nome «${it.name}».`); return; }
    reportSoon();
    await planSummary(it, m, Boolean(mine));
  } catch (e) {
    ctx.toast(`Non riesco ad aprire il piano dell'allenatore: ${e.message}`);
  } finally {
    if (btn?.isConnected) btn.disabled = false;
  }
}

async function planSummary(it, m, update) {
  const { todo, removed, counts } = ctx.planTodo();
  const n = (k, one, many) => (k ? (k === 1 ? `1 ${one}` : `${k} ${many}`) : "");
  const what = [n(m.added, "allenamento nuovo", "allenamenti nuovi"), n(m.changed, "modificato", "modificati"), n(m.moved, "spostato", "spostati"), n(m.removed.length, "tolto", "tolti")].filter(Boolean).join(", ");
  const ready = garmin?.status === "ok";
  const work = todo.length + removed.length;
  const go = await confirmDialog({
    title: update ? `Novità da ${it.coach || "il tuo allenatore"}` : `Il piano di ${it.coach || "il tuo allenatore"}`,
    text: [
      what ? `Da oggi in poi: ${what}.` : "Da oggi in poi non cambia niente.",
      counts.invalid ? `${n(counts.invalid, "allenamento ha", "allenamenti hanno")} errori e non si può caricare: dillo al tuo allenatore.` : "",
      !work ? "Su Garmin è già tutto a posto." : `Su Garmin: ${[n(todo.length, "da caricare o aggiornare", "da caricare o aggiornare"), n(removed.length, "da eliminare", "da eliminare")].filter(Boolean).join(", ")}.`,
      work && !ready ? "Per caricarlo serve Garmin collegato, da un computer con Chrome o Edge e l'estensione. Il piano resta tra «I miei piani»: puoi caricarlo anche dopo." : "",
    ],
    ok: !work ? "Va bene" : ready ? "Carica su Garmin" : "Vai al calendario", cancel: "Guardo prima il piano",
  });
  if (go && work) { if (ready) ctx.syncPlan(); else ctx.showTab("calendario"); }
}

// quali allenamenti del piano sono su Garmin: lo vede l'allenatore
let reportTimer = null;
let reported = "";
function reportSoon() {
  clearTimeout(reportTimer);
  if (acc.user && ctx.state.fromCoach) reportTimer = setTimeout(reportLoaded, 2500);
}
async function reportLoaded() {
  const from = ctx.state.fromCoach;
  if (!acc.user || !from) return;
  const keys = ctx.state.workouts.filter((r) => r._coachDate !== undefined && ["ok", "unknown", "library"].includes(ctx.rowState(r))).map(coachKey);
  const sig = `${from.id}:${JSON.stringify(keys)}`;
  if (sig === reported) return;
  try { await call("POST", `/api/inbox/${from.id}/loaded`, { keys }); reported = sig; } catch { /* non lo segue più, o rete assente: riprova alla prossima modifica */ }
}

/** Ritira un invito o smette di seguire un allievo. */
export const removeCoachLink = (id) => call("DELETE", `/api/coach/links/${id}`);

/** Lato allievo: gli allenatori a cui ha dato il consenso, con la revoca. */
async function openFollowers() {
  const { h } = ctx;
  const d = dialog();
  d.onclose = null;
  const body = h("div", { class: "plans-body" }, h("p", { class: "muted" }, "Carico…"));
  d.replaceChildren(
    h("header", { class: "plans-head" },
      h("div", {}, h("h2", { id: "plans-title" }, "Chi mi segue"),
        h("p", { class: "muted" }, "Gli allenatori a cui hai dato il consenso di vedere qui i tuoi allenamenti. Chi ti segue su Garmin si gestisce da Garmin Connect.")),
      h("button", { type: "button", class: "btn ghost small", onclick: () => d.close() }, "Chiudi")),
    body);
  if (!d.open) d.showModal();
  try {
    const [{ followers }, { inbox }] = await Promise.all([call("GET", "/api/followers"), call("GET", "/api/inbox")]);
    if (!followers.length) { body.replaceChildren(h("p", { class: "plans-empty" }, "Nessuno. Se un allenatore ti manda un invito, lo accetti o lo rifiuti dal suo link.")); return; }
    body.replaceChildren(h("ul", { class: "plans-list" }, ...followers.map((f) => h("li", { class: "plans-item" },
      h("div", { class: "plans-info" }, h("b", {}, f.coach || f.coachEmail),
        h("span", { class: "muted" }, `${f.coachEmail || ""}, consenso dato ${fmtWhen(f.answered_at)}`)),
      h("div", { class: "plans-actions" },
        h("button", { type: "button", class: "btn small ghost danger", onclick: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Conferma: revoca"; return; }
          try { await call("POST", `/api/invite/${f.id}`, { accept: false }); ctx.toast("Consenso revocato."); } catch (err) { ctx.toast(err.message); }
          openFollowers();
        } }, "Revoca"))))),
    ...(inbox.length ? [h("h3", {}, "Piani ricevuti"), h("ul", { class: "plans-list" }, ...inbox.map((x) => h("li", { class: "plans-item" },
      h("div", { class: "plans-info" }, h("b", {}, x.name, isNew(x) ? h("span", { class: "plans-badge" }, x.received_at ? "aggiornato" : "nuovo") : ""),
        h("span", { class: "muted" }, `da ${x.coach}, ${nWorkouts(x.workouts)}, inviato ${fmtWhen(x.sent_at)}`)),
      h("div", { class: "plans-actions" }, h("button", { type: "button", class: "btn small primary", onclick: () => { d.close(); if (isNew(x)) receivePlan(x.id); else openPlan(x.athlete_plan_id); } }, "Apri")))))] : []));
  } catch (e) {
    body.replaceChildren(h("p", { class: "gc-error" }, `Non riesco a leggere l'elenco: ${e.message}`));
  }
}

/** Apre nell'editor un piano salvato online. */
export const openPlanById = (id) => openPlan(id);
