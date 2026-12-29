/*
 * Worker di Garmin Planner: serve i file del sito (cartella sito/) e, sotto /auth e /api,
 * gli account con «Accedi con Google» e i piani salvati online con le loro versioni.
 *
 * Dati (database D1, binding DB):
 *   users          un utente per account Google (sub)
 *   sessions       sessioni di accesso: nel cookie c'è un token casuale, qui solo il suo hash
 *   plans          i piani di un utente (nome, data dell'ultima modifica)
 *   plan_versions  le versioni di ogni piano: il piano intero in JSON (allenamenti, parametri, ...)
 *
 * Configurazione: GOOGLE_CLIENT_ID in wrangler.jsonc (vars), GOOGLE_CLIENT_SECRET come segreto
 * del Worker su Cloudflare (Impostazioni > Variabili e segreti).
 * Senza DB o senza segreti il sito funziona come prima e /api/me risponde { enabled: false }.
 */

const SESSION_COOKIE = "__Host-gp_session";
const STATE_COOKIE = "__Host-gp_oauth";
const SESSION_DAYS = 60;
// Il database (D1) non accetta righe oltre 2 MB: i limiti stanno sotto, così chi li supera riceve un messaggio chiaro
const MAX_PLAN_BYTES = 1_900_000; // un piano (anche con il file Excel originale) sta ben sotto
const MAX_BODY_BYTES = 2_600_000; // richieste più grandi non si leggono nemmeno
const MAX_USER_BYTES = 250 * 1024 * 1024; // spazio online di un account (piani con tutte le versioni)
const MAX_PLANS = 300;
const MAX_VERSIONS = 100; // per piano: le più vecchie si tolgono
const VERSION_WINDOW_MS = 30 * 60 * 1000; // modifiche entro 30 minuti aggiornano la stessa versione
const MAX_SHARE_BYTES = 1_900_000; // report di un'attività (grafici già alleggeriti dal sito)
const MAX_SHARES = 500;

const GOOGLE = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  issuers: ["https://accounts.google.com", "accounts.google.com"],
};

// ------------------------------------------------------------
// Utilità
// ------------------------------------------------------------

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff",
    "strict-transport-security": "max-age=31536000; includeSubDomains", ...extra,
  },
});
const fail = (status, error) => json({ error }, status);

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    // un cookie scritto male (anche di altri) non deve far fallire la richiesta
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignorato */ }
  }
  return out;
}

/** Corpo JSON di una richiesta, letto fino a MAX_BODY_BYTES: TOO_BIG se è più grande, null se non è JSON. */
const TOO_BIG = Symbol("troppo grande");
async function readJson(req) {
  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) return TOO_BIG;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); return TOO_BIG; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  try { return JSON.parse(new TextDecoder().decode(all)); } catch { return null; }
}

/**
 * Limite di richieste per indirizzo (binding RL_API e RL_PUBLIC in wrangler.jsonc).
 * Senza binding, o se il contatore non risponde, la richiesta passa.
 */
async function tooMany(env, req, kind) {
  const rl = kind === "public" ? env.RL_PUBLIC : env.RL_API;
  if (!rl) return false;
  try {
    const { success } = await rl.limit({ key: `${kind}:${req.headers.get("cf-connecting-ip") || "?"}` });
    return !success;
  } catch { return false; }
}
const SLOW_DOWN = "Troppe richieste in poco tempo: riprova tra un minuto.";

/**
 * Toglie da riepilogo e giri di un report le coordinate (Garmin ci mette il punto esatto di partenza e
 * arrivo): nel report il percorso c'è già, senza i primi e gli ultimi 300 m. Ritorna true se ha tolto qualcosa.
 */
export function scrubShare(data) {
  let changed = false;
  const walk = (v, depth) => {
    if (!v || typeof v !== "object" || depth > 8) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    for (const k of Object.keys(v)) {
      if (/latitude|longitude/i.test(k)) { delete v[k]; changed = true; } else walk(v[k], depth + 1);
    }
  };
  walk(data?.summary, 0);
  walk(data?.laps, 0);
  return changed;
}

/** true la prima volta che un indirizzo apre un report in un'ora: le visite ripetute non scrivono nel database. */
async function firstView(req, id) {
  try {
    const key = new Request(`https://views.garminplanner.invalid/${id}/${await sha256(req.headers.get("cf-connecting-ip") || "?")}`);
    if (await caches.default.match(key)) return false;
    await caches.default.put(key, new Response("1", { headers: { "cache-control": "public, max-age=3600" } }));
  } catch { /* senza cache si conta comunque */ }
  return true;
}
const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

function decodeJwtPayload(jwt) {
  const part = String(jwt || "").split(".")[1];
  if (!part) throw new Error("id_token mancante");
  const s = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))));
}

const now = () => Date.now();
const configured = (env) => Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const google = (env) => ({ // solo per le prove in locale si può indicare un Google finto
  auth: env.DEV_GOOGLE_AUTH_URL || GOOGLE.auth,
  token: env.DEV_GOOGLE_TOKEN_URL || GOOGLE.token,
});

// ------------------------------------------------------------
// Database
// ------------------------------------------------------------

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT, name TEXT,
     created_at INTEGER NOT NULL, last_login INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS plans (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS plans_user ON plans(user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS plan_versions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, plan_id TEXT NOT NULL, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL, workouts INTEGER NOT NULL, bytes INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS versions_plan ON plan_versions(plan_id, id)`,
  `CREATE TABLE IF NOT EXISTS shares (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, activity_date TEXT,
     created_at INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS shares_user ON shares(user_id, created_at)`,
  // consenso dell'allievo a essere seguito nella scheda «Allievi» (uno per allenatore e utente Garmin)
  // status: pending | accepted | declined | revoked; id è anche il codice segreto del link di invito
  `CREATE TABLE IF NOT EXISTS coach_links (
     id TEXT PRIMARY KEY, coach_id TEXT NOT NULL, garmin TEXT NOT NULL, garmin_name TEXT, athlete_name TEXT,
     athlete_user_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, answered_at INTEGER,
     UNIQUE (coach_id, garmin))`,
  `CREATE INDEX IF NOT EXISTS coach_links_athlete ON coach_links(athlete_user_id)`,
  // piani mandati a un allievo: una riga per piano, un nuovo invio la aggiorna.
  // athlete_plan_id: la copia dell'allievo tra i suoi piani; loaded: gli allenamenti che ha su Garmin (chiavi)
  `CREATE TABLE IF NOT EXISTS coach_sends (
     id TEXT PRIMARY KEY, link_id TEXT NOT NULL, plan_id TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL,
     sig TEXT NOT NULL, workouts INTEGER NOT NULL, sent_at INTEGER NOT NULL, received_at INTEGER,
     athlete_plan_id TEXT, loaded TEXT, loaded_at INTEGER, UNIQUE (link_id, plan_id))`,
];

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

async function currentUser(req, env) {
  const token = cookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`).bind(hash).first();
  if (!row) return null;
  if (row.expires_at < now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
    return null;
  }
  // sessione che scorre: si allunga se usata a metà della sua durata
  if (row.expires_at - now() < (SESSION_DAYS / 2) * 86400000) {
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(now() + SESSION_DAYS * 86400000, hash).run();
  }
  return { id: row.id, email: row.email, name: row.name, tokenHash: hash };
}

// ------------------------------------------------------------
// Accesso con Google (OAuth 2.0, codice + PKCE)
// ------------------------------------------------------------

async function startLogin(req, env) {
  const url = new URL(req.url);
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  // dopo l'accesso si torna a una scheda del sito (#...) o a un invito (/i/...), mai altrove
  const back = safeBack(url.searchParams.get("back"));
  const auth = new URL(google(env).auth);
  auth.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return new Response(null, {
    status: 302,
    headers: { location: auth.toString(), "set-cookie": setCookie(STATE_COOKIE, JSON.stringify({ state, verifier, back }), 600), "cache-control": "no-store" },
  });
}

const safeBack = (wanted) => (/^#[\w-]{1,40}$/.test(String(wanted || "")) || /^\/i\/[\w-]{10,40}$/.test(String(wanted || "")) ? String(wanted) : "");

function backHome(origin, note, extraCookies = []) {
  const h = new Headers({ location: `${origin}/${note.replace(/^\//, "")}`, "cache-control": "no-store" });
  for (const c of extraCookies) h.append("set-cookie", c);
  h.append("set-cookie", setCookie(STATE_COOKIE, "", 0));
  return new Response(null, { status: 302, headers: h });
}

async function finishLogin(req, env) {
  const url = new URL(req.url);
  let saved = null;
  try { saved = JSON.parse(cookies(req)[STATE_COOKIE] || "null"); } catch { saved = null; }
  if (url.searchParams.get("error")) return backHome(url.origin, "#accesso-annullato");
  if (!saved || !saved.state || saved.state !== url.searchParams.get("state")) return backHome(url.origin, "#accesso-fallito");

  const res = await fetch(google(env).token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code") || "",
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/auth/google/callback`,
      grant_type: "authorization_code",
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) return backHome(url.origin, "#accesso-fallito");
  let claims;
  try {
    // il token arriva direttamente da Google su HTTPS: basta controllarne destinatario, emittente e scadenza
    claims = decodeJwtPayload((await res.json()).id_token);
  } catch {
    return backHome(url.origin, "#accesso-fallito");
  }
  const okIss = env.DEV_GOOGLE_ISSUER ? claims.iss === env.DEV_GOOGLE_ISSUER : GOOGLE.issuers.includes(claims.iss);
  if (!okIss || claims.aud !== env.GOOGLE_CLIENT_ID || !claims.sub || !(claims.exp * 1000 > now()) || claims.email_verified === false) {
    return backHome(url.origin, "#accesso-fallito");
  }

  await ensureSchema(env.DB);
  const t = now();
  const existing = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(String(claims.sub)).first();
  const userId = existing?.id || crypto.randomUUID();
  if (existing) {
    await env.DB.prepare("UPDATE users SET email = ?, name = ?, last_login = ? WHERE id = ?")
      .bind(claims.email || null, claims.name || null, t, userId).run();
  } else {
    await env.DB.prepare("INSERT INTO users (id, google_sub, email, name, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(userId, String(claims.sub), claims.email || null, claims.name || null, t, t).run();
  }
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(userId, t),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), userId, t, t + SESSION_DAYS * 86400000),
  ]);
  return backHome(url.origin, safeBack(saved.back) || "#accesso-ok", [setCookie(SESSION_COOKIE, token, SESSION_DAYS * 86400)]);
}

// ------------------------------------------------------------
// API dei piani
// ------------------------------------------------------------

/** Dati dell'atleta: solo campi noti, solo testo. */
const ATHLETE_KEYS = ["nome", "cognome", "email", "sport", "obiettivo", "gara", "fcmax", "ftp", "soglia", "allenatore", "note", "garmin", "garminNome"];
function cleanAthlete(a) {
  if (!a || typeof a !== "object") return null;
  const out = {};
  for (const k of ATHLETE_KEYS) {
    const v = String(a[k] ?? "").trim().slice(0, k === "note" ? 2000 : 200);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function planPayload(body) {
  const data = body?.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.workouts)) return null;
  return {
    workouts: data.workouts, params: Array.isArray(data.params) ? data.params : [],
    usePrefix: data.usePrefix !== false, fileName: String(data.fileName || "").slice(0, 200),
    workbook: typeof data.workbook === "string" ? data.workbook : null,
    athlete: cleanAthlete(data.athlete),
    forOther: data.forOther === true,
    fromCoach: cleanFromCoach(data.fromCoach),
  };
}

/** Piano ricevuto da un allenatore: da quale invio viene e cosa resta da togliere da Garmin. */
function cleanFromCoach(f) {
  if (!f || !/^[\w-]{10,40}$/.test(String(f.id))) return null;
  return {
    id: String(f.id), coach: String(f.coach || "").slice(0, 200),
    removed: (Array.isArray(f.removed) ? f.removed : []).slice(0, 300).map((r) => ({
      WorkoutId: String(r?.WorkoutId || "").slice(0, 40), Description: String(r?.Description || "").slice(0, 200), Date: String(r?.Date || "").slice(0, 10),
    })).filter((r) => r.WorkoutId),
  };
}

/** Quello che di un piano si manda all'allievo: niente id di Garmin dell'allenatore né note su di lui. */
function sendable(d) {
  const workouts = (d.workouts || []).filter((w) => w && typeof w === "object")
    .map((w) => Object.fromEntries(Object.entries(w).filter(([k]) => !k.startsWith("_") && !["WorkoutId", "WorkoutScheduleId", "ScheduledDate"].includes(k))));
  return { workouts, params: d.params || [], usePrefix: d.usePrefix !== false };
}
const planSig = (d) => sha256(JSON.stringify(sendable(d)));
const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);

const INVITE_GONE = "Questo invito non esiste più: chi l'ha mandato l'ha ritirato o ne ha creato uno nuovo.";

/** Quello che può vedere chi apre un invito. Dopo la risposta, i nomi li vedono solo le due persone coinvolte. */
async function inviteInfo(env, id, user) {
  const l = await env.DB.prepare(
    `SELECT l.*, u.name AS coach, u.email AS coachEmail FROM coach_links l JOIN users u ON u.id = l.coach_id WHERE l.id = ?`).bind(id).first();
  if (!l) return null;
  const me = user ? { name: user.name, email: user.email } : null;
  const own = Boolean(user && user.id === l.coach_id);
  const mine = Boolean(user && user.id === l.athlete_user_id);
  if (l.athlete_user_id && !own && !mine) return { taken: true, user: me };
  return {
    status: l.status, own, mine, user: me, answered_at: l.answered_at,
    coach: l.coach || "Un allenatore", coachEmail: user ? l.coachEmail : null,
    athlete: l.athlete_name || "", garminName: l.garmin_name || "",
  };
}

async function ownPlan(env, user, id) {
  return env.DB.prepare("SELECT id, name, created_at, updated_at FROM plans WHERE id = ? AND user_id = ?").bind(id, user.id).first();
}

async function saveVersion(env, user, planId, data, forceNew) {
  const text = JSON.stringify(data);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_PLAN_BYTES) return { error: "Il piano è troppo grande per essere salvato online (succede con file Excel molto pesanti)." };
  const t = now();
  const last = await env.DB.prepare("SELECT id, created_at FROM plan_versions WHERE plan_id = ? ORDER BY id DESC LIMIT 1").bind(planId).first();
  let versionId;
  if (last && !forceNew && t - last.created_at < VERSION_WINDOW_MS) {
    await env.DB.prepare("UPDATE plan_versions SET data = ?, bytes = ?, workouts = ?, updated_at = ? WHERE id = ?")
      .bind(text, bytes, data.workouts.length, t, last.id).run();
    versionId = last.id;
  } else {
    const used = await env.DB.prepare(
      "SELECT COALESCE(SUM(v.bytes), 0) AS n FROM plan_versions v JOIN plans p ON p.id = v.plan_id WHERE p.user_id = ?").bind(user.id).first("n");
    if (used + bytes > MAX_USER_BYTES) return { error: "Lo spazio online del tuo account è pieno: elimina qualche piano che non ti serve più." };
    const r = await env.DB.prepare("INSERT INTO plan_versions (plan_id, created_at, updated_at, workouts, bytes, data) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(planId, t, t, data.workouts.length, bytes, text).run();
    versionId = r.meta.last_row_id;
    await env.DB.prepare(`DELETE FROM plan_versions WHERE plan_id = ? AND id NOT IN
      (SELECT id FROM plan_versions WHERE plan_id = ? ORDER BY id DESC LIMIT ?)`).bind(planId, planId, MAX_VERSIONS).run();
  }
  await env.DB.prepare("UPDATE plans SET updated_at = ? WHERE id = ?").bind(t, planId).run();
  return { versionId, savedAt: t };
}

async function api(req, env, path, user) {
  const method = req.method;
  const body = method === "POST" || method === "PUT" ? await readJson(req) : null;
  if (body === TOO_BIG) return fail(413, "Richiesta troppo grande.");
  let m;

  if (path === "/api/plans" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT p.id, p.name, p.created_at, p.updated_at,
              (SELECT COUNT(*) FROM plan_versions v WHERE v.plan_id = p.id) AS versions,
              (SELECT workouts FROM plan_versions v WHERE v.plan_id = p.id ORDER BY id DESC LIMIT 1) AS workouts
       FROM plans p WHERE p.user_id = ? ORDER BY p.updated_at DESC`).bind(user.id).all();
    return json({ plans: results });
  }

  // scheda «Allievi»: i piani con l'atleta collegato a un utente Garmin (ultima versione, senza il file Excel)
  if (path === "/api/coach" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT p.id, p.name, p.updated_at,
              json_extract(v.data, '$.athlete') AS athlete, json_extract(v.data, '$.workouts') AS workouts,
              json_extract(v.data, '$.params') AS params, json_extract(v.data, '$.usePrefix') AS usePrefix
       FROM plans p JOIN plan_versions v ON v.id = (SELECT MAX(id) FROM plan_versions WHERE plan_id = p.id)
       WHERE p.user_id = ? AND json_extract(v.data, '$.athlete.garmin') IS NOT NULL
       ORDER BY p.updated_at DESC`).bind(user.id).all();
    const { results: links } = await env.DB.prepare(
      // chi ha risposto si vede solo se ha accettato: chi rifiuta non rivela il suo account
      `SELECT l.id, l.garmin, l.status, l.created_at, l.answered_at,
              CASE WHEN l.status = 'accepted' THEN u.name END AS byName, CASE WHEN l.status = 'accepted' THEN u.email END AS byEmail
       FROM coach_links l LEFT JOIN users u ON u.id = l.athlete_user_id WHERE l.coach_id = ?`).bind(user.id).all();
    const parse = (x, d) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
    const { results: sends } = await env.DB.prepare(
      `SELECT s.plan_id, s.link_id, s.sig, s.sent_at, s.received_at, s.loaded, s.loaded_at
       FROM coach_sends s JOIN coach_links l ON l.id = s.link_id WHERE l.coach_id = ? AND l.status = 'accepted'`).bind(user.id).all();
    const plans = [];
    for (const r of results) {
      const pl = {
        id: r.id, name: r.name, updated_at: r.updated_at, athlete: parse(r.athlete, null),
        workouts: parse(r.workouts, []), params: parse(r.params, []), usePrefix: r.usePrefix !== 0,
      };
      const link = links.find((l) => l.garmin === pl.athlete?.garmin);
      const sent = link && sends.find((x) => x.plan_id === r.id && x.link_id === link.id);
      if (sent) {
        pl.sent = { at: sent.sent_at, received_at: sent.received_at, loaded: parse(sent.loaded, null), loaded_at: sent.loaded_at, changed: sent.sig !== await planSig(pl) };
      }
      plans.push(pl);
    }
    return json({ plans, links });
  }

  // invito a un allievo: si crea da un proprio piano, da cui si legge chi è l'atleta
  if (path === "/api/coach/invite" && method === "POST") {
    const plan = await ownPlan(env, user, String(body?.planId || ""));
    const row = plan && await env.DB.prepare(
      "SELECT json_extract(data, '$.athlete') AS athlete FROM plan_versions WHERE plan_id = ? ORDER BY id DESC LIMIT 1").bind(plan.id).first();
    const a = row?.athlete ? JSON.parse(row.athlete) : null;
    if (!a?.garmin) return fail(400, "Nei dati dell'atleta di questo piano manca chi è su Garmin.");
    const old = await env.DB.prepare("SELECT id, status FROM coach_links WHERE coach_id = ? AND garmin = ?").bind(user.id, a.garmin).first();
    if (old && (old.status === "pending" || old.status === "accepted")) return json({ id: old.id, status: old.status });
    const id = randomToken(16);
    const name = [a.nome, a.cognome].filter(Boolean).join(" ") || a.garminNome || "";
    // dopo un rifiuto o una revoca serve un invito nuovo: il vecchio link non vale più
    await env.DB.batch([
      env.DB.prepare("DELETE FROM coach_sends WHERE link_id IN (SELECT id FROM coach_links WHERE coach_id = ? AND garmin = ?)").bind(user.id, a.garmin),
      env.DB.prepare("DELETE FROM coach_links WHERE coach_id = ? AND garmin = ?").bind(user.id, a.garmin),
      env.DB.prepare(`INSERT INTO coach_links (id, coach_id, garmin, garmin_name, athlete_name, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)`).bind(id, user.id, a.garmin, a.garminNome || "", name, now()),
    ]);
    return json({ id, status: "pending" }, 201);
  }
  // l'allenatore ritira l'invito o smette di seguire l'allievo
  if ((m = /^\/api\/coach\/links\/([\w-]{10,40})$/.exec(path)) && method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM coach_sends WHERE link_id IN (SELECT id FROM coach_links WHERE id = ? AND coach_id = ?)").bind(m[1], user.id),
      env.DB.prepare("DELETE FROM coach_links WHERE id = ? AND coach_id = ?").bind(m[1], user.id),
    ]);
    return json({ deleted: true });
  }

  // manda (o rimanda) un piano all'allievo: solo se ha accettato l'invito
  if (path === "/api/coach/send" && method === "POST") {
    const plan = await ownPlan(env, user, String(body?.planId || ""));
    const row = plan && await env.DB.prepare("SELECT data FROM plan_versions WHERE plan_id = ? ORDER BY id DESC LIMIT 1").bind(plan.id).first();
    if (!row) return fail(404, "Piano non trovato.");
    const d = JSON.parse(row.data);
    if (!d.athlete?.garmin) return fail(400, "Nei dati dell'atleta di questo piano manca chi è su Garmin.");
    const link = await env.DB.prepare("SELECT id, status FROM coach_links WHERE coach_id = ? AND garmin = ?").bind(user.id, d.athlete.garmin).first();
    if (link?.status !== "accepted") return fail(409, "L'allievo non ha ancora accettato il tuo invito: mandaglielo dalla scheda «Allievi».");
    const out = sendable(d);
    if (!out.workouts.length) return fail(400, "Il piano è vuoto.");
    const { garmin, garminNome, note, ...athlete } = d.athlete;
    const payload = JSON.stringify({ ...out, athlete });
    if (new TextEncoder().encode(payload).length > MAX_PLAN_BYTES) return fail(413, "Il piano è troppo grande per essere inviato.");
    const t = now();
    await env.DB.prepare(
      `INSERT INTO coach_sends (id, link_id, plan_id, name, data, sig, workouts, sent_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (link_id, plan_id) DO UPDATE SET name = ?4, data = ?5, sig = ?6, workouts = ?7, sent_at = ?8`)
      .bind(randomToken(16), link.id, plan.id, plan.name, payload, await planSig(d), out.workouts.length, t).run();
    return json({ sent_at: t, workouts: out.workouts.length }, 201);
  }

  // lato allievo: chi mi segue, risposta a un invito e revoca
  if (path === "/api/followers" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT l.id, l.status, l.answered_at, l.garmin_name, u.name AS coach, u.email AS coachEmail
       FROM coach_links l JOIN users u ON u.id = l.coach_id
       WHERE l.athlete_user_id = ? AND l.status = 'accepted' ORDER BY l.answered_at DESC`).bind(user.id).all();
    return json({ followers: results });
  }
  if ((m = /^\/api\/invite\/([\w-]{10,40})$/.exec(path)) && method === "POST") {
    if (typeof body?.accept !== "boolean") return fail(400, "Risposta non valida.");
    const link = await env.DB.prepare("SELECT coach_id FROM coach_links WHERE id = ?").bind(m[1]).first();
    if (!link) return fail(404, INVITE_GONE);
    if (link.coach_id === user.id) return fail(403, "È un tuo invito: deve rispondere l'allievo, con il suo account.");
    // risponde solo chi ha risposto la prima volta (o chiunque abbia il link, se nessuno l'ha ancora fatto)
    const r = await env.DB.prepare(
      `UPDATE coach_links SET athlete_user_id = ?1, answered_at = ?2,
         status = CASE WHEN ?3 = 1 THEN 'accepted' WHEN status IN ('accepted', 'revoked') THEN 'revoked' ELSE 'declined' END
       WHERE id = ?4 AND (athlete_user_id IS NULL OR athlete_user_id = ?1)`).bind(user.id, now(), body.accept ? 1 : 0, m[1]).run();
    if (!r.meta.changes) return fail(403, "A questo invito ha già risposto un altro account.");
    if (!body.accept) await env.DB.prepare("DELETE FROM coach_sends WHERE link_id = ?").bind(m[1]).run(); // la copia dell'allievo resta tra i suoi piani
    return json(await inviteInfo(env, m[1], user));
  }

  // piani mandati dai miei allenatori
  if (path === "/api/inbox" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.name, s.workouts, s.sent_at, s.received_at, s.athlete_plan_id, u.name AS coach
       FROM coach_sends s JOIN coach_links l ON l.id = s.link_id JOIN users u ON u.id = l.coach_id
       WHERE l.athlete_user_id = ? AND l.status = 'accepted' ORDER BY s.sent_at DESC`).bind(user.id).all();
    return json({ inbox: results });
  }
  if ((m = /^\/api\/inbox\/([\w-]{10,40})(\/received|\/loaded)?$/.exec(path))) {
    const it = await env.DB.prepare(
      `SELECT s.id, s.name, s.data, s.sent_at, s.athlete_plan_id, u.name AS coach
       FROM coach_sends s JOIN coach_links l ON l.id = s.link_id JOIN users u ON u.id = l.coach_id
       WHERE s.id = ? AND l.athlete_user_id = ? AND l.status = 'accepted'`).bind(m[1], user.id).first();
    if (!it) return fail(404, "Questo piano non c'è più: l'allenatore non ti segue più o lo ha ritirato.");
    if (!m[2] && method === "GET") {
      const mine = it.athlete_plan_id && await ownPlan(env, user, it.athlete_plan_id);
      return json({ id: it.id, name: it.name, coach: it.coach, sent_at: it.sent_at, planId: mine ? mine.id : null, data: JSON.parse(it.data) });
    }
    if (m[2] === "/received" && method === "POST") {
      const mine = await ownPlan(env, user, String(body?.planId || ""));
      if (!mine) return fail(400, "Piano non trovato.");
      // sent_at è la versione che l'allievo ha aperto: se nel frattempo ne è partita un'altra, resta da aprire
      await env.DB.prepare("UPDATE coach_sends SET athlete_plan_id = ?, received_at = ?, loaded = NULL, loaded_at = NULL WHERE id = ?")
        .bind(mine.id, Math.max(Number(body.sent_at) || 0, 1), it.id).run();
      return json({ ok: true });
    }
    if (m[2] === "/loaded" && method === "POST") {
      const keys = (Array.isArray(body?.keys) ? body.keys : []).slice(0, 1000).map((k) => String(k).slice(0, 400));
      await env.DB.prepare("UPDATE coach_sends SET loaded = ?, loaded_at = ? WHERE id = ?").bind(JSON.stringify(keys), now(), it.id).run();
      return json({ ok: true });
    }
  }

  if (path === "/api/plans" && method === "POST") {
    const data = planPayload(body);
    const name = cleanName(body?.name);
    if (!data || !name) return fail(400, "Mancano il nome o i dati del piano.");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM plans WHERE user_id = ?").bind(user.id).first("n");
    if (count >= MAX_PLANS) return fail(400, `Hai già ${MAX_PLANS} piani: eliminane qualcuno.`);
    const id = crypto.randomUUID();
    const t = now();
    await env.DB.prepare("INSERT INTO plans (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(id, user.id, name, t, t).run();
    const v = await saveVersion(env, user, id, data, true);
    if (v.error) { await env.DB.prepare("DELETE FROM plans WHERE id = ?").bind(id).run(); return fail(413, v.error); }
    return json({ id, name, ...v }, 201);
  }

  if ((m = /^\/api\/plans\/([\w-]{36})$/.exec(path))) {
    const plan = await ownPlan(env, user, m[1]);
    if (!plan) return fail(404, "Piano non trovato.");
    if (method === "GET") {
      const v = await env.DB.prepare("SELECT id, created_at, updated_at, data FROM plan_versions WHERE plan_id = ? ORDER BY id DESC LIMIT 1").bind(plan.id).first();
      return json({ ...plan, version: v ? { id: v.id, created_at: v.created_at, updated_at: v.updated_at } : null, data: v ? JSON.parse(v.data) : null });
    }
    if (method === "PUT") {
      // salva il piano (nuova versione o aggiornamento dell'ultima) e/o lo rinomina
      if (body?.name !== undefined) {
        const name = cleanName(body.name);
        if (!name) return fail(400, "Il nome non può essere vuoto.");
        await env.DB.prepare("UPDATE plans SET name = ? WHERE id = ?").bind(name, plan.id).run();
      }
      if (body?.data !== undefined) {
        const data = planPayload(body);
        if (!data) return fail(400, "Dati del piano non validi.");
        const v = await saveVersion(env, user, plan.id, data, Boolean(body.newVersion));
        if (v.error) return fail(413, v.error);
        return json({ id: plan.id, ...v });
      }
      return json({ id: plan.id });
    }
    if (method === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM plan_versions WHERE plan_id = ?").bind(plan.id),
        // se era stato mandato a un allievo, sparisce dai suoi piani ricevuti (la sua copia resta sua)
        env.DB.prepare("DELETE FROM coach_sends WHERE plan_id = ?").bind(plan.id),
        env.DB.prepare("UPDATE coach_sends SET athlete_plan_id = NULL WHERE athlete_plan_id = ?").bind(plan.id),
        env.DB.prepare("DELETE FROM plans WHERE id = ?").bind(plan.id),
      ]);
      return json({ deleted: true });
    }
  }

  if ((m = /^\/api\/plans\/([\w-]{36})\/versions$/.exec(path)) && method === "GET") {
    const plan = await ownPlan(env, user, m[1]);
    if (!plan) return fail(404, "Piano non trovato.");
    const { results } = await env.DB.prepare(
      "SELECT id, created_at, updated_at, workouts, bytes FROM plan_versions WHERE plan_id = ? ORDER BY id DESC").bind(plan.id).all();
    return json({ versions: results });
  }

  if ((m = /^\/api\/plans\/([\w-]{36})\/versions\/(\d+)$/.exec(path)) && method === "GET") {
    const plan = await ownPlan(env, user, m[1]);
    if (!plan) return fail(404, "Piano non trovato.");
    const v = await env.DB.prepare("SELECT id, created_at, updated_at, data FROM plan_versions WHERE plan_id = ? AND id = ?").bind(plan.id, Number(m[2])).first();
    if (!v) return fail(404, "Versione non trovata.");
    return json({ ...plan, version: { id: v.id, created_at: v.created_at, updated_at: v.updated_at }, data: JSON.parse(v.data) });
  }

  // --- report condivisi ---
  if (path === "/api/shares" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, title, activity_date, created_at, views, bytes FROM shares WHERE user_id = ? ORDER BY created_at DESC").bind(user.id).all();
    return json({ shares: results });
  }
  if (path === "/api/shares" && method === "POST") {
    const title = cleanName(body?.title);
    const data = body?.data;
    if (!title || !data || typeof data !== "object" || Array.isArray(data)) return fail(400, "Mancano il titolo o i dati del report.");
    scrubShare(data);
    const text = JSON.stringify(data);
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_SHARE_BYTES) return fail(413, "Il report è troppo grande: togli qualche parametro dei grafici.");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM shares WHERE user_id = ?").bind(user.id).first("n");
    if (count >= MAX_SHARES) return fail(400, `Hai già ${MAX_SHARES} link: disattivane qualcuno.`);
    const id = randomToken(16); // casuale e lungo: non si indovina
    const date = /^\d{4}-\d{2}-\d{2}/.test(String(body?.date || "")) ? String(body.date).slice(0, 10) : null;
    await env.DB.prepare("INSERT INTO shares (id, user_id, title, activity_date, created_at, views, bytes, data) VALUES (?, ?, ?, ?, ?, 0, ?, ?)")
      .bind(id, user.id, title, date, now(), bytes, text).run();
    return json({ id }, 201);
  }
  if ((m = /^\/api\/shares\/([\w-]{10,40})$/.exec(path)) && method === "DELETE") {
    await env.DB.prepare("DELETE FROM shares WHERE id = ? AND user_id = ?").bind(m[1], user.id).run();
    return json({ deleted: true });
  }

  if (path === "/api/account" && method === "DELETE") {
    // cancella tutto: piani, versioni, sessioni e l'utente
    await env.DB.batch([
      env.DB.prepare("DELETE FROM plan_versions WHERE plan_id IN (SELECT id FROM plans WHERE user_id = ?)").bind(user.id),
      env.DB.prepare("DELETE FROM plans WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM shares WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM coach_sends WHERE link_id IN (SELECT id FROM coach_links WHERE coach_id = ?1 OR athlete_user_id = ?1)").bind(user.id),
      env.DB.prepare("DELETE FROM coach_links WHERE coach_id = ?1 OR athlete_user_id = ?1").bind(user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
    ]);
    return json({ deleted: true }, 200, { "set-cookie": setCookie(SESSION_COOKIE, "", 0) });
  }

  return fail(404, "Richiesta sconosciuta.");
}

// ------------------------------------------------------------
// Ingresso
// ------------------------------------------------------------

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      // un errore imprevisto (database, dati rovinati) diventa una risposta leggibile, senza dettagli
      console.error("errore", new URL(req.url).pathname, e?.stack || e);
      const path = new URL(req.url).pathname;
      return path.startsWith("/api/") ? fail(500, "Errore del server: riprova tra poco.") : new Response("Errore del server: riprova tra poco.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
  },
};

async function handle(req, env) {
  {
    const url = new URL(req.url);
    const path = url.pathname;
    const isPublic = path.startsWith("/r/") || path.startsWith("/i/") || path.startsWith("/api/share/") || path.startsWith("/auth/google")
      || (path.startsWith("/api/invite/") && req.method === "GET");
    if (isPublic && await tooMany(env, req, "public")) {
      return path.startsWith("/api/") ? fail(429, SLOW_DOWN) : new Response(SLOW_DOWN, { status: 429, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "60" } });
    }
    // pagina di un report condiviso: /r/<id> mostra report.html (che poi legge /api/share/<id>)
    if (path.startsWith("/r/")) return reportPage(req, env, url);
    // invito di un allenatore: /i/<codice> mostra invito.html
    if (path.startsWith("/i/")) return invitePage(req, env, url);
    if (!path.startsWith("/api/") && !path.startsWith("/auth/")) return env.ASSETS.fetch(req);
    if (await tooMany(env, req, "api")) return fail(429, SLOW_DOWN);

    if (path === "/api/version") {
      // quando è stata pubblicata la versione del sito che risponde (si aggiorna a ogni push)
      const m = env.CF_VERSION_METADATA || {};
      // limits: se il limite di richieste è attivo (binding presenti nella pubblicazione)
      return json({ id: m.id || null, tag: m.tag || null, timestamp: m.timestamp || null, limits: Boolean(env.RL_API && env.RL_PUBLIC) });
    }
    if (path === "/api/me") {
      if (!configured(env)) return json({ enabled: false });
      await ensureSchema(env.DB);
      const user = await currentUser(req, env);
      return json({ enabled: true, user: user ? { email: user.email, name: user.name } : null });
    }
    if (!configured(env)) return fail(503, "Gli account non sono ancora attivi su questo sito.");

    // report condiviso: si apre senza account
    let sm;
    if ((sm = /^\/api\/share\/([\w-]{10,40})$/.exec(path)) && req.method === "GET") {
      await ensureSchema(env.DB);
      const row = await env.DB.prepare("SELECT title, created_at, data FROM shares WHERE id = ?").bind(sm[1]).first();
      if (!row) return fail(404, "Questo report non esiste più: chi l'ha condiviso l'ha disattivato.");
      const data = JSON.parse(row.data);
      // i report creati prima della 2.13 avevano nei dati le coordinate di partenza e arrivo: si tolgono, anche dal database
      if (scrubShare(data)) await env.DB.prepare("UPDATE shares SET data = ? WHERE id = ?").bind(JSON.stringify(data), sm[1]).run();
      if (await firstView(req, sm[1])) await env.DB.prepare("UPDATE shares SET views = views + 1 WHERE id = ?").bind(sm[1]).run();
      return json({ title: row.title, created_at: row.created_at, data }, 200, { "x-robots-tag": "noindex" });
    }

    // invito: si legge anche prima di accedere, per sapere chi lo manda
    if ((sm = /^\/api\/invite\/([\w-]{10,40})$/.exec(path)) && req.method === "GET") {
      await ensureSchema(env.DB);
      const info = await inviteInfo(env, sm[1], await currentUser(req, env));
      return info ? json(info, 200, { "x-robots-tag": "noindex" }) : fail(404, INVITE_GONE);
    }

    // le richieste che cambiano qualcosa devono venire da questo sito
    if (req.method !== "GET" && req.headers.get("origin") !== url.origin) return fail(403, "Richiesta non consentita.");

    if (path === "/auth/google" && req.method === "GET") return startLogin(req, env);
    if (path === "/auth/google/callback" && req.method === "GET") return finishLogin(req, env);

    await ensureSchema(env.DB);
    const user = await currentUser(req, env);
    if (path === "/auth/logout" && req.method === "POST") {
      if (user) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash).run();
      return json({ ok: true }, 200, { "set-cookie": setCookie(SESSION_COOKIE, "", 0) });
    }
    if (!user) return fail(401, "Accedi per usare i piani online.");
    if (path.startsWith("/api/")) return api(req, env, path, user);
    return fail(404, "Richiesta sconosciuta.");
  }
}

// ------------------------------------------------------------
// Pagina del report condiviso con titolo e descrizione per l'anteprima dei link (WhatsApp, Telegram, Mail…)
// ------------------------------------------------------------

const SPORT_IT = { running: "Corsa", cycling: "Bici", swimming: "Nuoto" };
const DAYS_IT = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];

function clock(sec) {
  const t = Math.round(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Riga di descrizione del report: sport, giorno, località, distanza, tempo e passo o velocità. */
export function shareDescription(r) {
  const parts = [];
  const sport = SPORT_IT[r.sport] || "";
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date || "");
  const day = d ? (() => { const dt = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])); return `${DAYS_IT[dt.getUTCDay()]} ${+d[3]} ${MONTHS_IT[+d[2] - 1]} ${d[1]}`; })() : "";
  const head = [sport, day, r.location].filter(Boolean).join(", ");
  if (head) parts.push(head);
  const km = r.distance > 0 ? r.distance / 1000 : 0;
  const stats = [];
  if (km) stats.push(km >= 1 ? `${km.toFixed(1).replace(".", ",")} km` : `${Math.round(r.distance)} m`);
  if (r.duration > 0) stats.push(`${km ? "in " : ""}${clock(r.duration)}`);
  // come nel riepilogo del sito: la velocità media di Garmin, se c'è
  const mps = r.speed > 0 ? r.speed : km && r.duration > 0 ? r.distance / r.duration : 0;
  if (mps) {
    if (r.sport === "cycling") stats.push(`(${(mps * 3.6).toFixed(1).replace(".", ",")} km/h)`);
    else if (r.sport === "swimming") stats.push(`(${clock(100 / mps)}/100 m)`);
    else stats.push(`(${clock(1000 / mps)}/km)`);
  }
  if (stats.length) parts.push(stats.join(" "));
  return parts.length ? `${parts.join(". ")}.` : "Report di un allenamento condiviso con Garmin Planner.";
}

async function reportPage(req, env, url) {
  const id = (/^\/r\/([\w-]{10,40})/.exec(url.pathname) || [])[1];
  let title = "Report non disponibile";
  let desc = "Questo report non esiste più: chi l'ha condiviso l'ha disattivato.";
  try {
    if (id && configured(env)) {
      await ensureSchema(env.DB);
      const r = await env.DB.prepare(`SELECT title, activity_date AS date,
          json_extract(data, '$.sportBase') AS sport, json_extract(data, '$.location') AS location,
          json_extract(data, '$.summary.distance') AS distance, json_extract(data, '$.summary.duration') AS duration,
          json_extract(data, '$.summary.averageSpeed') AS speed
        FROM shares WHERE id = ?`).bind(id).first();
      if (r) { title = r.title || "Allenamento"; desc = shareDescription(r); }
    }
  } catch { /* la pagina si apre comunque e il report lo carica lo script */ }
  return withPreview(req, env, url, "/report", title, desc);
}

async function invitePage(req, env, url) {
  const id = (/^\/i\/([\w-]{10,40})/.exec(url.pathname) || [])[1];
  let title = "Invito non disponibile";
  let desc = INVITE_GONE;
  try {
    if (id && configured(env)) {
      await ensureSchema(env.DB);
      const l = await inviteInfo(env, id, null);
      if (l?.taken) { title = "Invito di un allenatore"; desc = "A questo invito è già stata data una risposta."; }
      else if (l) { title = `${l.coach} vuole seguire i tuoi allenamenti`; desc = "Apri il link per leggere cosa vedrà e scegliere se accettare."; }
    }
  } catch { /* la pagina si apre comunque e l'invito lo carica lo script */ }
  return withPreview(req, env, url, "/invito", title, desc);
}

/** Una pagina del sito con titolo e descrizione per l'anteprima del link. */
async function withPreview(req, env, url, file, title, desc) {
  // richiesta pulita (niente «If-None-Match»): la pagina cambia a seconda del link, non si riusa una copia vecchia
  const page = await env.ASSETS.fetch(new Request(new URL(file, url), { method: "GET", headers: { accept: req.headers.get("accept") || "text/html" } }));
  const image = new URL("/og-image.png", url).href;
  const tags = `
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Garmin Planner">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${esc(url.origin + url.pathname)}">
  <meta property="og:image" content="${esc(image)}">
  <meta property="og:image:width" content="512">
  <meta property="og:image:height" content="512">
  <meta name="description" content="${esc(desc)}">
  <meta name="twitter:card" content="summary">`;
  const out = new HTMLRewriter()
    .on("title", { element(el) { el.setInnerContent(`${title} · Garmin Planner`); } })
    .on("head", { element(el) { el.append(tags, { html: true }); } })
    .transform(page);
  // link personali: non si conservano nelle cache e non finiscono nei motori di ricerca
  const res = new Response(out.body, out);
  res.headers.set("cache-control", "private, no-store");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  res.headers.delete("etag");
  res.headers.delete("last-modified");
  return res;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
