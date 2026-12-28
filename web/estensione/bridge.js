/*
 * Garmin Planner – ponte tra il sito e l'estensione.
 * Gira solo su garminplanner.frankprochilo.com: riceve le richieste della pagina
 * (window.postMessage) e le passa al service worker, che parla con Garmin Connect.
 * La pagina non vede mai cookie o password di Garmin: riceve solo le risposte.
 */
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  const reply = (msg) => window.postMessage({ gp: "ext", ...msg }, window.location.origin);

  document.documentElement.dataset.gpExtension = VERSION;

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const m = e.data;
    if (!m || m.gp !== "page") return;
    if (m.type === "ping") { reply({ type: "hello", version: VERSION }); return; }
    if (m.type !== "call" || typeof m.op !== "string") return;
    let sent;
    try {
      sent = chrome.runtime.sendMessage({ op: m.op, args: m.args || {} });
    } catch (err) {
      sent = Promise.reject(err); // estensione ricaricata: la gestisce il catch qui sotto
    }
    sent
      .then((res) => reply({ type: "result", id: m.id, ...(res || { ok: false, error: "nessuna risposta" }) }))
      .catch((err) => {
        const msg = String(err?.message || err);
        // l'estensione è stata ricaricata o aggiornata: questa pagina va ricaricata per riprendere il collegamento
        const stale = /context invalidated|Receiving end does not exist/i.test(msg);
        reply({ type: "result", id: m.id, ok: false, stale,
          error: stale ? "L'estensione è stata aggiornata: ricarica la pagina per ricollegarti a Garmin." : msg });
      });
  });

  reply({ type: "hello", version: VERSION });
})();
