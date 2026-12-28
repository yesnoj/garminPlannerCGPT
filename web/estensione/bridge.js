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
    chrome.runtime.sendMessage({ op: m.op, args: m.args || {} })
      .then((res) => reply({ type: "result", id: m.id, ...(res || { ok: false, error: "nessuna risposta" }) }))
      .catch((err) => reply({ type: "result", id: m.id, ok: false, error: String(err?.message || err) }));
  });

  reply({ type: "hello", version: VERSION });
})();
