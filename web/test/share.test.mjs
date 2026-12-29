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
