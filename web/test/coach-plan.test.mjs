import test from "node:test";
import assert from "node:assert/strict";
import { mergeCoachPlan, coachKey } from "../sito/js/coach-plan.js";

const T = "2026-12-30";
const C = (Date, Description, Steps = "run: 40min", x = {}) => ({ Week: "1", Date, Session: "1", Sport: "running", Description, Steps, WorkoutId: "", WorkoutScheduleId: "", ScheduledDate: "", ...x });
const up = (rows) => rows.map((r, i) => ({ ...r, WorkoutId: `w${i}`, WorkoutScheduleId: `s${i}`, ScheduledDate: r.Date, _gcHash: `h1:${i}` }));

test("primo invio: tutto nuovo, senza id del coach; ripresi quelli già su Garmin", () => {
  const coach = [C("2026-12-20", "Vecchio"), C("2027-01-02", "Facile", "run: 40min", { WorkoutId: "DELCOACH", _gcHash: "x" }), C("2027-01-04", "Lungo")];
  const m = mergeCoachPlan([], coach, T);
  assert.deepEqual([m.rows.length, m.added, m.changed, m.moved, m.removed.length], [3, 2, 0, 0, 0]);
  assert.equal(m.rows[1].WorkoutId, "");
  assert.equal(m.rows[1]._gcHash, undefined);
  const seeded = mergeCoachPlan([], coach, T, [C("2027-01-04", "Lungo", "x", { WorkoutId: "g9", _gcHash: "h1:9" })]);
  assert.equal(seeded.rows[2].WorkoutId, "g9");
  assert.equal(seeded.added, 1);
});

test("nuova versione: aggiorna, sposta, toglie, tiene le righe dell'allievo e lo storico", () => {
  const first = mergeCoachPlan([], [C("2026-12-22", "Passato"), C("2027-01-02", "Facile"), C("2027-01-04", "Ripetute"), C("2027-01-06", "Medio"), C("2027-01-08", "Via")], T);
  const mine = up(first.rows);
  mine.push(C("2027-01-03", "Palestra mia"));
  mine.find((r) => r.Description === "Facile").Date = "2027-01-03"; // spostato dall'allievo
  const m = mergeCoachPlan(mine, [C("2027-01-02", "Facile"), C("2027-01-04", "Ripetute", "run: 60min"), C("2027-01-07", "Medio"), C("2027-01-10", "Nuovo")], T);
  const r = (d) => m.rows.find((x) => x.Description === d);
  assert.deepEqual([m.added, m.changed, m.moved], [1, 1, 1]);
  assert.deepEqual(m.removed.map((x) => x.Description), ["Via"]);
  assert.equal(m.removed[0].WorkoutId, "w4");
  assert.equal(r("Facile").Date, "2027-01-03");
  assert.equal(r("Facile").WorkoutId, "w1");
  assert.ok(coachKey(r("Facile")).startsWith("2027-01-02|"));
  assert.equal(r("Ripetute").WorkoutId, "w2");
  assert.equal(r("Ripetute").Steps, "run: 60min");
  assert.deepEqual([r("Medio").Date, r("Medio").WorkoutId, r("Medio").ScheduledDate], ["2027-01-07", "w3", "2027-01-06"]);
  assert.ok(r("Palestra mia") && r("Passato"));
  assert.equal(new Set(m.rows.map((x) => x.WorkoutId).filter(Boolean)).size, m.rows.filter((x) => x.WorkoutId).length);
  // rimandare lo stesso piano non cambia niente
  const again = mergeCoachPlan(m.rows, [C("2027-01-02", "Facile"), C("2027-01-04", "Ripetute", "run: 60min"), C("2027-01-07", "Medio"), C("2027-01-10", "Nuovo")], T);
  assert.deepEqual([again.added, again.changed, again.moved, again.removed.length], [0, 0, 0, 0]);
});

test("allenamenti uguali ripetuti ogni settimana: ognuno resta al suo posto", () => {
  const days = ["2027-01-05", "2027-01-12", "2027-01-19"];
  const mine = up(mergeCoachPlan([], days.map((d) => C(d, "Facile")), T).rows);
  const m = mergeCoachPlan(mine, [days[1], days[2]].map((d) => C(d, "Facile")), T);
  assert.deepEqual(m.rows.map((r) => r.WorkoutId), ["w1", "w2"]);
  assert.deepEqual(m.removed.map((r) => r.WorkoutId), ["w0"]);
});
