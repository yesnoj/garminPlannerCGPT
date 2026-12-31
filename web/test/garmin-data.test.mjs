// Test di garmin-data.js: importazione da Garmin (garminToDsl) e confronto attività/allenamento.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildGarminWorkout } from "../sito/js/dsl.js";
import { garminToDsl, executedSteps, fitStepList, speedText, paceOf } from "../sito/js/garmin-data.js";

const cases = JSON.parse(readFileSync(new URL("./reference.json", import.meta.url), "utf-8"));

/** Struttura essenziale di un allenamento, per confrontare l'originale con quello reimportato. */
function shape(steps) {
  return steps.map((st) => (st.type === "RepeatGroupDTO"
    ? { rep: st.numberOfIterations, skip: Boolean(st.skipLastRestStep), steps: shape(st.workoutSteps) }
    : {
      type: st.stepType.stepTypeKey,
      cond: st.endCondition.conditionTypeKey,
      value: st.endConditionValue,
      target: st.targetType.workoutTargetTypeKey,
      a: st.targetValueOne, b: st.targetValueTwo, zone: st.zoneNumber ?? null,
    }));
}

function close(a, b, path) {
  if (typeof a === "number" && typeof b === "number") {
    // il passo si riscrive al secondo: differenza massima ~0,5 s/km
    assert.ok(Math.abs(a - b) <= 0.006 * Math.max(1, Math.abs(a)), `${path}: ${a} vs ${b}`);
    return;
  }
  if (a === null || b === null || typeof a !== "object") { assert.equal(a ?? null, b ?? null, path); return; }
  if (Array.isArray(a)) { assert.equal(a.length, b.length, `${path}.length`); a.forEach((v, i) => close(v, b[i], `${path}[${i}]`)); return; }
  for (const k of Object.keys(a)) close(a[k], b[k], `${path}.${k}`);
}

test("garminToDsl: ogni allenamento valido dei casi di riferimento torna identico (passo al secondo)", () => {
  let n = 0;
  for (const c of cases) {
    if (!c.expected?.ok && !c.ok) continue;
    const row = { Description: "Test", Sport: "running", Week: 3, Session: 2, ...(c.row || {}), Steps: c.steps };
    let orig;
    try { orig = buildGarminWorkout(row, c.params, false); } catch { continue; }
    const text = garminToDsl(orig);
    let back;
    try {
      back = buildGarminWorkout({ ...row, Steps: text }, c.params, false);
    } catch (e) {
      throw new Error(`${c.name}: il testo importato non è valido\n${text}\n${e.message}`);
    }
    close(shape(back.workoutSegments[0].workoutSteps), shape(orig.workoutSegments[0].workoutSteps), c.name);
    n++;
  }
  assert.ok(n > 50, `casi provati: ${n}`);
});

const RIPETUTE = {
  workoutName: "Ripetute 5x1000m", sportType: { sportTypeKey: "running" },
  workoutSegments: [{ workoutSteps: [
    { type: "ExecutableStepDTO", stepType: { stepTypeKey: "warmup" }, endCondition: { conditionTypeKey: "time" }, endConditionValue: 720,
      targetType: { workoutTargetTypeKey: "pace.zone" }, targetValueOne: 2.6666667, targetValueTwo: 2.739726, description: "warmup: 12min @ facile" },
    { type: "RepeatGroupDTO", numberOfIterations: 5, workoutSteps: [
      { type: "ExecutableStepDTO", stepType: { stepTypeKey: "interval" }, endCondition: { conditionTypeKey: "distance" }, endConditionValue: 1000,
        targetType: { workoutTargetTypeKey: "pace.zone" }, targetValueOne: 3.125, targetValueTwo: 3.1746032, description: "spingi" },
      { type: "ExecutableStepDTO", stepType: { stepTypeKey: "recovery" }, endCondition: { conditionTypeKey: "time" }, endConditionValue: 120,
        targetType: { workoutTargetTypeKey: "no.target" } },
    ] },
    { type: "ExecutableStepDTO", stepType: { stepTypeKey: "cooldown" }, endCondition: { conditionTypeKey: "time" }, endConditionValue: 600,
      targetType: { workoutTargetTypeKey: "heart.rate.zone" }, targetValueOne: 120, targetValueTwo: 140 },
  ] }],
};

test("garminToDsl: allenamento letto da Garmin (con note e vecchie note-riga)", () => {
  assert.equal(garminToDsl(RIPETUTE), [
    "warmup: 12min @ 6:05-6:15",
    "repeat 5:",
    "  interval: 1000m @ 5:15-5:20 -- spingi",
    "  recovery: 2min",
    "cooldown: 10min @ 120-140",
  ].join("\n"));
});

test("fitStepList: le ripetizioni vengono dopo i loro step (indici come wktStepIndex)", () => {
  const list = fitStepList(RIPETUTE);
  assert.deepEqual(list.map((x) => (x.repeat ? "repeat" : x.step.stepType.stepTypeKey)), ["warmup", "interval", "recovery", "repeat", "cooldown"]);
});

test("executedSteps: giri uniti per step e confrontati con l'obiettivo", () => {
  const lap = (wktStepIndex, distance, duration, averageHR) => ({ wktStepIndex, distance, duration, averageHR });
  const laps = [lap(0, 1000, 377, 130), lap(0, 960, 343, 139), lap(1, 1000, 317, 160), lap(2, 288, 120, 140),
    lap(1, 1000, 330, 162), lap(2, 240, 120, 141), lap(4, 13, 10, 150)];
  const ex = executedSteps(laps, RIPETUTE);
  assert.equal(ex.length, 6);
  assert.equal(ex[0].type, "warmup");
  assert.equal(ex[0].laps.length, 2);
  assert.equal(Math.round(ex[0].distance), 1960);
  assert.equal(ex[1].type, "interval");
  assert.equal(ex[1].rep, 1);
  assert.equal(ex[1].reps, 5);
  assert.equal(ex[1].verdict, "ok"); // 1000 m in 5:17 → dentro 5:15-5:20
  assert.equal(ex[3].rep, 2);
  assert.equal(ex[3].verdict, "low"); // 5:30/km: più lento del range
  assert.equal(ex[2].verdict, null); // recupero senza obiettivo
  assert.equal(ex[5].type, "cooldown");
  assert.equal(ex[5].verdict, "high"); // FC 150 sopra 120-140
});

test("speedText e paceOf", () => {
  assert.equal(paceOf(1000 / 317), "5:17");
  assert.equal(speedText(1000 / 300), "5:00/km");
  assert.equal(speedText(10, "cycling"), "36,0 km/h");
  assert.equal(speedText(1, "swimming"), "1:40/100m");
});

test("confronto come nello screenshot: passi in secondi interi, recuperi giudicati come gli altri", async () => {
  const { executedSteps, offText } = await import("../sito/js/garmin-data.js");
  const v = (pace) => 1000 / pace; // m/s da secondi al km
  const step = (type, lo, hi) => ({ type: "ExecutableStepDTO", stepType: { stepTypeKey: type }, targetType: { workoutTargetTypeKey: "pace.zone" }, targetValueOne: v(hi), targetValueTwo: v(lo) });
  const workout = { workoutSegments: [{ workoutSteps: [
    step("warmup", 360, 370),
    { type: "RepeatGroupDTO", numberOfIterations: 3, workoutSteps: [step("interval", 320, 325), step("recovery", 405, 435)] },
    step("cooldown", 405, 435),
  ] }] };
  // FIT: 0 warmup, 1 interval, 2 recovery, 3 ripetizione, 4 cooldown
  const lap = (idx, distance, duration) => ({ wktStepIndex: idx, distance, duration });
  const laps = [
    lap(0, 900 / 371 * 1000, 900), // 6:11/km contro 6:00-6:10 -> più lento di 1 s/km
    lap(1, 2000, 656), // 5:28/km -> più lento di 3 s/km
    lap(2, 284, 180), // 10:34/km in recupero -> più lento anche lui
    lap(1, 2000, 648), lap(2, 367, 180),
    lap(1, 2000, 650.8), // 5:25,4 -> conta 5:25: nel ritmo
    lap(4, 1428, 600), lap(99, 669, 270),
  ];
  const ex = executedSteps(laps, workout);
  assert.deepEqual(ex.map((e) => e.verdict), ["low", "low", "low", "ok", "low", "ok", "ok", null]);
  assert.equal(offText(ex[0]), "di 1 s/km");
  assert.equal(offText(ex[1]), "di 3 s/km");
  assert.equal(offText(ex[2]), "di 3:19 min/km");
  assert.equal(ex[7].extra, true);
  // dopo la fine dell'allenamento l'orologio fa un giro per km: diventano una sola riga
  const after = executedSteps([...laps, lap(null, 1000, 430), lap(undefined, 288, 114)], workout);
  assert.equal(after.length, 8);
  assert.equal(after[7].laps.length, 3);
  assert.equal(Math.round(after[7].distance), 669 + 1000 + 288);
  const fast = executedSteps([lap(2, 1000, 330)], workout)[0];
  assert.equal(fast.verdict, "high");
  assert.equal(offText(fast), "di 1:15 min/km");
  // bici: km/h con un decimale; FC in bpm interi
  const bike = { workoutSegments: [{ workoutSteps: [{ ...step("interval", 0, 0), targetType: { workoutTargetTypeKey: "speed.zone" }, targetValueOne: 30 / 3.6, targetValueTwo: 32 / 3.6 }] }] };
  assert.equal(executedSteps([lap(0, 29.96 / 3.6 * 600, 600)], bike, "cycling")[0].verdict, "ok"); // 29,96 si legge 30,0
});

test("grafici: media ed estremi senza le soste", async () => {
  const { seriesStats, rangeText } = await import("../sito/js/garmin-data.js");
  const time = Array.from({ length: 200 }, (_, i) => i * 5);
  const cad = time.map((_, i) => (i % 40 === 39 ? 0 : 160 + (i % 10)));
  const st = seriesStats(cad, time, 0, 995, { stopZero: true });
  assert.ok(st.lo >= 160 && st.hi <= 169 && st.avg > 163 && st.avg < 166);
  assert.equal(seriesStats(cad, time, 0, 995).lo, 0); // dove lo zero è un valore vero resta
  assert.equal(seriesStats(cad, time, 195, 195, { stopZero: true }), null); // solo sosta
  // passo: metà tempo a 5:00 e metà a 7:30 -> si fanno 1/300 + 1/450 km al secondo, cioè 6:00 di media
  assert.equal(Math.round(seriesStats([300, 300, 450, 450], [0, 10, 20, 30], 0, 40, { pace: true }).avg), Math.round(31 / (20 / 300 + 11 / 450)));
  assert.equal(rangeText("120 passi/min", "174 passi/min"), "da 120 a 174 passi/min");
  assert.equal(rangeText("7:56/km", "5:07/km"), "da 7:56 a 5:07/km");
  assert.equal(rangeText("-2", "+4"), "da -2 a +4");
});

test("grafici: pause del cronometro e passo medio al chilometro", async () => {
  const { findPauses, splitByDistance, distanceFromSpeed } = await import("../sito/js/garmin-data.js");
  // come la corsa vera: pausa di 204 s tra 599 e 603 s, e una con il cronometro fermo sullo stesso valore
  const time = [0, 5, 599, 603, 1423, 1423, 1428];
  const el = [0, 5, 599, 807, 1627, 1819, 1824];
  assert.deepEqual(findPauses(time, el).map((x) => [x.t, x.seconds]), [[603, 204], [1423, 192]]);
  assert.deepEqual(findPauses([0, 5, 10], [0, 6, 12]), []); // arrotondamenti
  // 1 km a 5:00, 1 km a 6:00, 300 m a 5:00
  const t = []; const d = []; let m = 0;
  for (let x = 0; x <= 750; x += 5) { t.push(x); d.push(m); m += 5 * (x < 300 ? 1000 / 300 : x < 660 ? 1000 / 360 : 1000 / 300); }
  const sp = splitByDistance(t, d, 1000);
  assert.deepEqual(sp.map((x) => [x.n, Math.round(x.meters), Math.round(1000 / x.speed)]), [[1, 1000, 300], [2, 1000, 360], [3, 300, 300]]);
  assert.equal(sp[0].to, sp[1].from);
  // un avanzo di pochi metri si unisce all'ultimo chilometro
  const short = splitByDistance([0, 300, 303], [0, 1000, 1010], 1000);
  assert.deepEqual(short.map((x) => [x.n, Math.round(x.meters)]), [[1, 1010]]);
  assert.equal(Math.round(distanceFromSpeed([0, 10, 20], [3, 3, 3])[2]), 60);
  assert.deepEqual(splitByDistance([0], [0], 1000), []);
});

test("obiettivi sui grafici: tempi degli step sul cronometro, potenza e cadenza in bici", async () => {
  const { chartTargets, executedSteps, offText } = await import("../sito/js/garmin-data.js");
  const st = (type, key, a, b) => ({ type: "ExecutableStepDTO", stepType: { stepTypeKey: type }, targetType: { workoutTargetTypeKey: key }, targetValueOne: a, targetValueTwo: b });
  // come la corsa vera: giri automatici uniti nello stesso step, ultimo giro oltre il piano
  const run = { workoutSegments: [{ workoutSteps: [st("warmup", "pace.zone", 2.70, 2.78), st("interval", "heart.rate.zone", 150, 160), st("cooldown", "no.target")] }] };
  const laps = [[0, 368], [0, 232], [1, 339], [1, 338], [2, 405], [undefined, 24]].map(([wktStepIndex, duration]) => ({ wktStepIndex, duration, distance: duration * 2.8, averageHR: 155 }));
  assert.deepEqual(chartTargets(laps, run).map((t) => [t.kind, t.from, t.to, t.lo, t.hi, t.extra]), [
    ["pace", 0, 600, 2.70, 2.78, false], ["hr", 600, 1277, 150, 160, false], [null, 1277, 1682, 0, 0, false], [null, 1682, 1706, 0, 0, true],
  ]);
  const bike = { workoutSegments: [{ workoutSteps: [st("interval", "power.zone", 200, 220), st("interval", "cadence", 85, 95)] }] };
  const ex = executedSteps([{ wktStepIndex: 0, duration: 60, distance: 500, averagePower: 190, averageBikeCadence: 80 }, { wktStepIndex: 1, duration: 60, distance: 500, averagePower: 190, averageBikeCadence: 90 }], bike, "cycling");
  assert.deepEqual(ex.map((e) => [e.kind, e.verdict]), [["power", "low"], ["cadence", "ok"]]);
  assert.equal(offText(ex[0], "cycling"), "di 10 W");
  // zona di Garmin senza valori: niente fascia
  assert.deepEqual(chartTargets([{ wktStepIndex: 0, duration: 60 }], { workoutSegments: [{ workoutSteps: [{ ...st("interval", "heart.rate.zone", null, null), zoneNumber: 3 }] }] }).map((t) => t.kind), [null]);
});

test("grafici: valore rispetto all'obiettivo e media attorno a un punto", async () => {
  const { againstTarget, smoothAt } = await import("../sito/js/garmin-data.js");
  const pace = { invert: true };
  assert.deepEqual(againstTarget(335.4, 330, 335, pace), { state: "ok", off: 0 }); // 5:35,4 si legge 5:35
  assert.deepEqual(againstTarget(340, 330, 335, pace), { state: "below", off: 5 }); // più lento
  assert.deepEqual(againstTarget(324, 330, 335, pace), { state: "above", off: 6 }); // più veloce
  assert.deepEqual(againstTarget(165, 150, 160), { state: "above", off: 5 });
  assert.deepEqual(againstTarget(29.5, 30, 32, { digits: 1 }), { state: "below", off: 0.5 });
  // non esce dallo step e non conta le soste
  assert.equal(smoothAt([100, 0, 160, 170, 300], [0, 5, 10, 15, 20], 2, 0, 20, { stopZero: true }), (100 + 160 + 170) / 3);
  assert.equal(smoothAt([null], [0], 0, 0, 10), null);
});
