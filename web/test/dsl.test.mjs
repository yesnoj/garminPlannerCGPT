// Test del parser JavaScript.  Uso:  node --test web/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildGarminWorkout, DSLError, validateWorkoutRows, describeTarget, describeDuration, summarize,
} from "../sito/js/dsl.js";

const cases = JSON.parse(readFileSync(new URL("./reference.json", import.meta.url), "utf-8"));

// Confronto con tolleranza minima sui float (Python e JS usano gli stessi double,
// ma JSON di Python scrive 5.0 dove JS scrive 5: il valore e' lo stesso).
function same(a, b, path = "") {
  if (typeof a === "number" && typeof b === "number") {
    assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a)), `${path}: ${a} != ${b}`);
    return;
  }
  if (a === null || b === null || typeof a !== "object") {
    assert.equal(a, b, path);
    return;
  }
  if (Array.isArray(a)) {
    assert.equal(a.length, b.length, `${path}.length`);
    a.forEach((v, i) => same(v, b[i], `${path}[${i}]`));
    return;
  }
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `${path} keys`);
  for (const k of Object.keys(a)) same(a[k], b[k], `${path}.${k}`);
}

test(`stesso risultato di dsl_parser.py su ${cases.length} casi`, () => {
  for (const c of cases) {
    const row = { Description: "Test", Sport: "running", Week: 3, Session: 2, ...(c.row || {}), Steps: c.steps };
    let got;
    try {
      got = { ok: buildGarminWorkout(row, c.params, Boolean(c.prefix)) };
    } catch (e) {
      if (!(e instanceof DSLError)) throw new Error(`${c.name}: eccezione inattesa ${e.stack}`);
      got = { error: e.message };
    }
    try {
      same(got, c.expected, c.name);
    } catch (e) {
      e.message = `[${c.name}]\n${c.steps}\n${e.message}\natteso: ${JSON.stringify(c.expected).slice(0, 400)}\nottenuto: ${JSON.stringify(got).slice(0, 400)}`;
      throw e;
    }
  }
});

test("la nota dello step e' solo il commento dopo --", () => {
  const w = buildGarminWorkout({ Description: "t", Steps: "warmup: 15min @ 6:00\ninterval: 1km @ 5:00 -- spingi" }, []);
  const s = w.workoutSegments[0].workoutSteps;
  assert.equal(s[0].description, null);
  assert.equal(s[1].description, "spingi");
});

test("validazione del piano con date", () => {
  const rows = [
    { Week: 1, Session: 1, Description: "ok", Date: "2026-10-05", Steps: "interval: 5km @ 6:00" },
    { Week: 1, Session: 2, Description: "ko", Date: "", Steps: "interval: 5 km @ Z9" },
    { Week: 1, Session: 3, Description: "data", Date: "31/02/2026", Steps: "interval: 5km" },
  ];
  const errs = validateWorkoutRows(rows, [0, 1, 2], [], true);
  assert.equal(errs.length, 3);
  assert.match(errs[0], /^Riga Excel 3 W1S2 «ko»: riga 1: zona 'Z9' non valida/);
  assert.match(errs[1], /data mancante/);
  assert.match(errs[2], /data non valida/);
});

test("descrizione leggibile per l'anteprima", () => {
  const w = buildGarminWorkout({
    Description: "t",
    Steps: "warmup: 15min @ 6:05-6:15\nrepeat 4:\n  interval: 1000m @ 5:05-5:15\n  recovery: 150s @ open\ncooldown: lap-button",
  }, []);
  const [wu, rep, cd] = w.workoutSegments[0].workoutSteps;
  assert.equal(describeDuration(wu), "15:00");
  assert.equal(describeTarget(wu), "6:05–6:15/km");
  assert.equal(describeDuration(rep.workoutSteps[0]), "1 km");
  assert.equal(describeDuration(cd), "fino al tasto LAP");
  const tot = summarize(w.workoutSegments[0].workoutSteps);
  assert.equal(tot.seconds, 900 + 4 * 150);
  assert.equal(tot.meters, 4000);
  assert.equal(tot.lap, true);
});
