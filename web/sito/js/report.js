/*
 * Pagina di un report condiviso (/r/<id>): legge il report salvato e lo mostra
 * con gli stessi riquadri del dettaglio dell'attività, in sola lettura.
 */
import { renderReport, reportMeta } from "./garmin-detail.js";

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const $ = (id) => document.getElementById(id);
const id = (/^\/r\/([\w-]{10,40})/.exec(location.pathname) || [])[1] || new URLSearchParams(location.search).get("id");

async function main() {
  if (!id) { fail("Link non valido."); return; }
  try {
    const res = await fetch(`/api/share/${id}`, { cache: "no-store" });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) { fail(r.error || "Report non trovato."); return; }
    const data = r.data;
    document.title = `${r.title} · Garmin Planner`;
    $("rp-title").textContent = r.title;
    $("rp-meta").textContent = reportMeta(data);
    renderReport($("rp-body"), data, { h, readOnly: true, mapId: "rp-map", prefKey: `garmin-planner:report:${id}` });
  } catch (e) {
    fail(`Non riesco a caricare il report: ${e.message}`);
  }
}

function fail(msg) {
  $("rp-title").textContent = "Report non disponibile";
  $("rp-body").replaceChildren(h("p", { class: "gc-error" }, msg));
}

main();
