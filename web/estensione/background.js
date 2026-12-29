/*
 * Garmin Planner – service worker.
 *
 * Le chiamate a Garmin Connect vengono eseguite DENTRO una scheda di connect.garmin.com,
 * esattamente come le fa il sito di Garmin (stessi cookie, stesso token anti-CSRF):
 * per Garmin è il tuo browser che usa il suo sito. Se una scheda di Garmin Connect è già
 * aperta si usa quella; altrimenti se ne apre una in secondo piano, che si chiude da sola
 * dopo qualche minuto di inattività.
 *
 * Il sito può chiedere solo le operazioni elencate in OPS (niente chiamate libere).
 */
const GC = "https://connect.garmin.com";
const IDLE_CLOSE_MS = 4 * 60 * 1000;

let ownTabId = null;
let closeTimer = null;

const isId = (v) => /^\d{1,20}$/.test(String(v));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v));
const isUser = (v) => /^[\w.-]{1,64}$/.test(String(v)) && /\w/.test(String(v)); // nome utente Garmin (spesso un codice tipo uuid)
const intIn = (v, lo, hi) => Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi;

/**
 * Operazioni consentite: ognuna diventa una sola chiamata a /gc-api di Garmin Connect.
 * Scrivono solo createWorkout, schedule, unschedule, deleteWorkout; le altre leggono e basta.
 * connections e userActivities (dalla 1.3) leggono le persone con cui sei collegato e le attività
 * che loro hanno reso visibili ai follower: servono alla scheda «Allievi» del sito.
 */
const OPS = {
  status: () => ["GET", "/userprofile-service/socialProfile"],
  calendar: ({ year, month }) => {
    if (!/^\d{4}$/.test(String(year)) || !(Number(month) >= 0 && Number(month) <= 11)) throw new Error("mese non valido");
    return ["GET", `/calendar-service/year/${year}/month/${Number(month)}`]; // mese da 0 a 11
  },
  createWorkout: ({ workout }) => {
    if (!workout || typeof workout !== "object" || !Array.isArray(workout.workoutSegments)) throw new Error("allenamento non valido");
    return ["POST", "/workout-service/workout", workout];
  },
  schedule: ({ workoutId, date }) => {
    if (!isId(workoutId) || !isDate(date)) throw new Error("dati di pianificazione non validi");
    return ["POST", `/workout-service/schedule/${workoutId}`, { date }];
  },
  unschedule: ({ scheduleId }) => {
    if (!isId(scheduleId)) throw new Error("id non valido");
    return ["DELETE", `/workout-service/schedule/${scheduleId}`];
  },
  deleteWorkout: ({ workoutId }) => {
    if (!isId(workoutId)) throw new Error("id non valido");
    return ["DELETE", `/workout-service/workout/${workoutId}`];
  },
  // --- sola lettura, per i dettagli (dalla versione 1.1) ---
  getWorkout: ({ workoutId }) => {
    if (!isId(workoutId)) throw new Error("id non valido");
    return ["GET", `/workout-service/workout/${workoutId}`];
  },
  getActivity: ({ activityId }) => {
    if (!isId(activityId)) throw new Error("id non valido");
    return ["GET", `/activity-service/activity/${activityId}`];
  },
  getActivitySplits: ({ activityId }) => {
    if (!isId(activityId)) throw new Error("id non valido");
    return ["GET", `/activity-service/activity/${activityId}/splits`];
  },
  getActivityDetails: ({ activityId }) => {
    if (!isId(activityId)) throw new Error("id non valido");
    return ["GET", `/activity-service/activity/${activityId}/details?maxChartSize=600&maxPolylineSize=800`];
  },
  // --- sola lettura, per gli allievi (dalla versione 1.3) ---
  connections: () => ["GET", "/userprofile-service/socialProfile/connections"],
  userActivities: ({ user, start = 0, limit = 50 }) => {
    if (!isUser(user) || !intIn(start, 0, 2000) || !intIn(limit, 1, 100)) throw new Error("richiesta non valida");
    return ["GET", `/activitylist-service/activities/${encodeURIComponent(user)}?start=${Number(start)}&limit=${Number(limit)}`];
  },
};

/** Eseguita nella scheda di Garmin Connect (mondo della pagina). */
async function gcFetch(method, path, body) {
  const meta = document.querySelector('meta[name="csrf-token"]');
  if (location.hostname !== "connect.garmin.com" || !meta) return { status: 401, login: true };
  const headers = { "connect-csrf-token": meta.content, Accept: "application/json" };
  if (body !== undefined && body !== null) headers["Content-Type"] = "application/json";
  const r = await fetch(`/gc-api${path}`, {
    method, credentials: "include", headers,
    body: body === undefined || body === null ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text.slice(0, 300); }
  return { status: r.status, data };
}

function waitComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const done = (ok) => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      clearTimeout(t);
      ok ? resolve() : reject(new Error("Garmin Connect non risponde"));
    };
    const onUpd = (id, info) => { if (id === tabId && info.status === "complete") done(true); };
    const t = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === "complete") done(true); }).catch(() => done(false));
  });
}

function armClose() {
  clearTimeout(closeTimer);
  if (ownTabId === null) return;
  closeTimer = setTimeout(() => {
    chrome.tabs.remove(ownTabId).catch(() => {});
    ownTabId = null;
  }, IDLE_CLOSE_MS);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Quando l'accesso a Garmin è scaduto ma "Ricordami" è attivo, Garmin porta la scheda per qualche
 * secondo sulla pagina di accesso (sso.garmin.com) e poi la riporta da solo su Garmin Connect.
 * Qui si aspetta che quel rientro finisca, prima di concludere che serve accedere.
 */
async function waitOnGarmin(tabId, timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return false;
    if (tab.url?.startsWith(`${GC}/`) && tab.status === "complete") return true;
    if (Date.now() >= end) return false;
    await sleep(400);
  }
}

/**
 * Scheda da usare per Garmin Connect: una già aperta, quella aperta da noi, oppure una nuova.
 * Con fresh = true si usa una pagina appena caricata (la nostra si ricarica, altrimenti se ne apre una):
 * serve quando una pagina aperta da tempo non è più valida per Garmin.
 */
async function garminTab(fresh = false) {
  let tab = null;
  if (fresh) {
    if (ownTabId !== null) {
      tab = await chrome.tabs.get(ownTabId).catch(() => null);
      if (tab) await chrome.tabs.reload(tab.id);
    }
  } else {
    const tabs = await chrome.tabs.query({ url: `${GC}/*` });
    tab = tabs.find((t) => t.id === ownTabId) || tabs.find((t) => t.status === "complete") || tabs[0];
    if (!tab && ownTabId !== null) tab = await chrome.tabs.get(ownTabId).catch(() => null); // es. sulla pagina di accesso
  }
  if (!tab) {
    // le schede dell'utente non si ricaricano mai: se serve, se ne apre una nostra
    tab = await chrome.tabs.create({ url: `${GC}/app/calendar`, active: false });
    ownTabId = tab.id;
  }
  await sleep(fresh ? 300 : 0);
  await waitComplete(tab.id);
  if (tab.id === ownTabId) armClose();
  // senza accesso Garmin manda la scheda su sso.garmin.com (dove l'estensione non ha permessi)
  return { tabId: tab.id, onGarmin: await waitOnGarmin(tab.id) };
}

/** Esegue la richiesta nella scheda; { needLogin: true } se Garmin chiede di accedere. */
async function execIn(tabId, method, path, body) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN", func: gcFetch, args: [method, path, body ?? null],
    });
    const r = res?.result;
    if (!r) return { error: "nessuna risposta da Garmin Connect" };
    if (r.login || r.status === 401 || r.status === 403) return { needLogin: true };
    return r;
  } catch (err) {
    // la scheda è finita sulla pagina di accesso mentre la usavamo
    if (/permission|Cannot access/i.test(String(err?.message))) return { needLogin: true };
    throw err;
  }
}

const LOGIN = { ok: false, login: true, error: "Accedi a Garmin Connect" };

async function run(op, args) {
  if (op === "openGarmin") {
    const tabs = await chrome.tabs.query({ url: `${GC}/*` });
    const tab = tabs[0] || (ownTabId !== null ? await chrome.tabs.get(ownTabId).catch(() => null) : null);
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      if (tab.id === ownTabId) { ownTabId = null; clearTimeout(closeTimer); } // ora è dell'utente
    } else {
      await chrome.tabs.create({ url: `${GC}/app/calendar`, active: true });
    }
    return { ok: true };
  }
  const make = OPS[op];
  if (!make) return { ok: false, error: `operazione sconosciuta: ${op}` };
  const [method, path, body] = make(args || {});

  let { tabId, onGarmin } = await garminTab();
  let r = onGarmin ? await execIn(tabId, method, path, body) : { needLogin: true };
  if (r.needLogin) {
    // un secondo tentativo con una pagina di Garmin appena caricata: se l'accesso è ancora
    // valido (o Garmin rientra da solo), funziona senza disturbare
    ({ tabId, onGarmin } = await garminTab(true));
    if (!onGarmin) return LOGIN;
    r = await execIn(tabId, method, path, body);
    if (r.needLogin) return LOGIN;
  }
  if (r.error) return { ok: false, error: r.error };
  if (r.status >= 400) {
    const msg = Array.isArray(r.data?.errors) ? r.data.errors.join("; ") : (r.data?.message || r.data || "");
    return { ok: false, status: r.status, error: `Garmin ha risposto ${r.status}${msg ? `: ${String(msg).slice(0, 200)}` : ""}` };
  }
  return { ok: true, data: r.data };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // solo dal nostro sito (lo script ponte gira solo lì)
  if (!sender.tab || !sender.url?.startsWith("https://garminplanner.frankprochilo.com/")) {
    sendResponse({ ok: false, error: "origine non consentita" });
    return false;
  }
  run(msg?.op, msg?.args).then(sendResponse, (err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true; // risposta asincrona
});

chrome.tabs.onRemoved.addListener((id) => { if (id === ownTabId) { ownTabId = null; clearTimeout(closeTimer); } });

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: "https://garminplanner.frankprochilo.com/#calendario" }));
