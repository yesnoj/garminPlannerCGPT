/*
 * Collegamento con Garmin Connect tramite l'estensione "Garmin Planner – Garmin Connect".
 *
 * Il sito da solo non può parlare con Garmin Connect (il browser lo impedisce, per sicurezza).
 * L'estensione aggiunge a questa pagina un piccolo "ponte": la pagina manda la richiesta
 * con window.postMessage, l'estensione la esegue dentro connect.garmin.com con l'accesso che
 * hai già fatto lì e rimanda indietro la risposta. Password e cookie di Garmin non passano
 * mai da qui.
 */

let version = document.documentElement.dataset.gpExtension || null;
let seq = 0;
const pending = new Map();
const helloWaiters = new Set();

window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== window.location.origin) return;
  const m = e.data;
  if (!m || m.gp !== "ext") return;
  if (m.type === "hello") {
    version = m.version;
    for (const w of helloWaiters) w(version);
    helloWaiters.clear();
  } else if (m.type === "result") {
    const done = pending.get(m.id);
    if (done) { pending.delete(m.id); done(m); }
  }
});

export class GarminError extends Error {
  constructor(message, { login = false, status = 0, stale = false } = {}) {
    super(message);
    this.login = login;
    this.status = status;
    this.stale = stale; // estensione aggiornata: la pagina va ricaricata
  }
}

/** Versione dell'estensione installata, o null se non c'è. */
export function detect(timeoutMs = 700) {
  if (version) return Promise.resolve(version);
  return new Promise((resolve) => {
    const t = setTimeout(() => { helloWaiters.delete(resolve); resolve(null); }, timeoutMs);
    helloWaiters.add((v) => { clearTimeout(t); resolve(v); });
    window.postMessage({ gp: "page", type: "ping" }, window.location.origin);
  });
}

export const extensionVersion = () => version;

/** Esegue un'operazione su Garmin Connect. Ritorna i dati di Garmin o lancia GarminError. */
export function call(op, args = {}, timeoutMs = 90000) {
  if (!version) return Promise.reject(new GarminError("Estensione non installata"));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new GarminError("Garmin Connect non ha risposto in tempo"));
    }, timeoutMs);
    pending.set(id, (m) => {
      clearTimeout(t);
      if (m.ok) resolve(m.data);
      else reject(new GarminError(m.error || "errore sconosciuto", { login: Boolean(m.login), status: m.status || 0, stale: Boolean(m.stale) }));
    });
    window.postMessage({ gp: "page", type: "call", id, op, args }, window.location.origin);
  });
}
