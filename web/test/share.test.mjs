import test from "node:test";
import assert from "node:assert/strict";
import { buildShareData, availableMetrics } from "../sito/js/garmin-detail.js";

// percorso in linea retta verso nord: un punto ogni ~11 m per 2 km
const pts = Array.from({ length: 181 }, (_, i) => ({ lat: 44.6 + i * 0.0001, lon: 10.9 }));
const details = {
  metricDescriptors: [{ key: "sumDuration", metricsIndex: 0 }, { key: "directSpeed", metricsIndex: 1 }, { key: "directHeartRate", metricsIndex: 2 },
    { key: "directLatitude", metricsIndex: 3 }, { key: "directLongitude", metricsIndex: 4 }],
  activityDetailMetrics: pts.map((p, i) => ({ metrics: [i * 4, 3 + (i % 5) * 0.01, 140 + (i % 10), p.lat, p.lon] })),
};
const data = { title: "Prova", date: "2026-12-20", sport: "running", sportBase: "running", location: "Modena", summary: { distance: 2000 },
  laps: [{ distance: 1000 }], details, poly: pts, wid: 5, workout: { workoutSegments: [] } };

test("condivisione: privacy della mappa, parametri scelti, sezioni", () => {
  assert.deepEqual(availableMetrics(details, "running").map((m) => m.id), ["pace", "hr"]);
  const out = buildShareData(data, { title: "Lungo", compare: true, laps: true, charts: true, map: true, location: false, metrics: ["pace"], shown: ["pace"] });
  assert.equal(out.title, "Lungo");
  assert.equal(out.location, "");
  assert.deepEqual(out.include, { compare: true, laps: true, charts: true, map: true });
  // niente punti entro 300 m da partenza e arrivo
  const R = 6371000; const d = (a, b) => Math.abs(a.lat - b.lat) * Math.PI / 180 * R;
  assert.ok(out.poly.length > 0 && out.poly.length < pts.length);
  for (const p of out.poly) { assert.ok(d(p, pts[0]) >= 300); assert.ok(d(p, pts[pts.length - 1]) >= 300); }
  // nei grafici solo il passo (niente frequenza cardiaca) e le posizioni vicine agli estremi tolte
  const keys = out.details.metricDescriptors.map((x) => x.key);
  assert.ok(!keys.includes("directHeartRate"));
  assert.ok(keys.includes("directSpeed"));
  const lat = keys.indexOf("directLatitude");
  assert.equal(out.details.activityDetailMetrics[0].metrics[lat], null);
  // senza mappa niente coordinate
  const noMap = buildShareData(data, { compare: false, laps: false, charts: true, map: false, metrics: ["hr"], shown: [] });
  assert.ok(!noMap.details.metricDescriptors.some((x) => x.key === "directLatitude"));
  assert.equal(noMap.poly.length, 0);
  assert.equal(noMap.workout, null);
});

test("anteprima del link: descrizione come nel riepilogo del sito", async () => {
  const { shareDescription } = await import("../src/worker.js");
  assert.equal(shareDescription({ sport: "running", date: "2026-12-28", location: "Locri", distance: 7700, duration: 2944, speed: 1000 / 381 }),
    "Corsa, lunedì 28 dicembre 2026, Locri. 7,7 km in 49:04 (6:21/km).");
  assert.equal(shareDescription({ sport: "cycling", date: "2026-12-20", distance: 42000, duration: 5400 }), "Bici, domenica 20 dicembre 2026. 42,0 km in 1:30:00 (28,0 km/h).");
  assert.equal(shareDescription({}), "Report di un allenamento condiviso con Garmin Planner.");
});

test("condivisione: niente coordinate di partenza e arrivo in riepilogo e giri", async () => {
  const { scrubShare } = await import("../src/worker.js");
  const geo = { startLatitude: 44.6, startLongitude: 10.9, endLatitude: 44.61, endLongitude: 10.91 };
  const d2 = { ...data, summary: { distance: 2000, ...geo }, laps: [{ distance: 1000, ...geo, lengthDTOs: [{ startLatitude: 1 }] }] };
  const out = buildShareData(d2, { compare: false, laps: true, charts: true, map: true, location: true, metrics: ["pace"], shown: ["pace"] });
  assert.ok(!/latitude|longitude/i.test(JSON.stringify([out.summary, out.laps])));
  assert.equal(out.summary.distance, 2000);
  assert.equal(d2.summary.startLatitude, 44.6); // l'originale non si tocca
  // senza percorso: niente mappa e niente posizioni nei grafici
  const noPoly = buildShareData({ ...data, poly: [] }, { laps: false, charts: true, map: true, metrics: ["pace"], shown: [] });
  assert.equal(noPoly.include.map, false);
  assert.ok(!noPoly.details.metricDescriptors.some((x) => /Latitude|Longitude/.test(x.key)));
  // il server le toglie anche dai report vecchi o mandati da altri programmi
  const old = { summary: { distance: 5, ...geo }, laps: [{ ...geo, a: 1 }], poly: [{ lat: 1, lon: 2 }], details: { metricDescriptors: [{ key: "directLatitude" }] } };
  assert.equal(scrubShare(old), true);
  assert.deepEqual([old.summary, old.laps], [{ distance: 5 }, [{ a: 1 }]]);
  assert.equal(old.poly.length, 1);
  assert.equal(scrubShare(old), false);
});
