import test from "node:test";
import assert from "node:assert/strict";
import { matchPlan, athleteStats, athleteAlerts, simpleActivity, mondayOf, addDays } from "../sito/js/coach-data.js";

const today = "2026-12-30"; // mercoledì
const P = (date, sport = "running", meters = 10000) => ({ key: date + sport, date, sport, title: `Allenamento ${date}`, meters, seconds: 3000 });
const A = (date, sport = "running", distance = 9000) => ({ id: date + sport, date, time: "07:00", sport, title: "Corsa", distance, duration: 2900 });

test("settimana e abbinamento previsto/fatto", () => {
  assert.equal(mondayOf(today), "2026-12-28");
  assert.equal(mondayOf("2027-01-03"), "2026-12-28"); // domenica
  const planned = [P("2026-12-28"), P("2026-12-29", "cycling"), P("2026-12-30"), P("2027-01-01"), P("2026-12-22"), P("2026-12-23")];
  const acts = [A("2026-12-28"), A("2026-12-29"), A("2026-12-22"), A("2026-12-26", "swimming", 1500)];
  const items = matchPlan(planned, acts, today);
  const st = (d, s) => items.find((i) => i.date === d && (i.plan?.sport || i.act?.sport) === s)?.status;
  assert.equal(st("2026-12-28", "running"), "done");
  assert.equal(st("2026-12-29", "cycling"), "missed"); // quel giorno ha corso, non pedalato
  assert.equal(items.filter((i) => i.date === "2026-12-29" && i.status === "extra").length, 1);
  assert.equal(st("2026-12-30", "running"), "today");
  assert.equal(st("2027-01-01", "running"), "todo");
  assert.equal(st("2026-12-23", "running"), "missed");
  assert.equal(st("2026-12-26", "swimming"), "extra");

  const s = athleteStats(items, today);
  assert.equal(s.weekPlanned, 4);
  assert.equal(s.weekDone, 1);
  assert.equal(s.weekLeft, 2);
  assert.equal(s.weekMeters, 18000); // anche l'attività fuori piano conta nel volume
  assert.equal(s.total28, 4); // 22, 23, 28, 29
  assert.equal(s.done28, 2);
  assert.equal(s.missed7, 2); // 23 e 29
  assert.equal(s.daysSinceLast, 1);
  const alerts = athleteAlerts(s);
  assert.equal(alerts[0].level, "bad");
  assert.match(alerts[0].text, /2 allenamenti saltati/);
});

test("segnalazioni: niente attività da giorni e piano finito", () => {
  const items = matchPlan([P(addDays(today, -10))], [A(addDays(today, -6))], today);
  const s = athleteStats(items, today);
  const texts = athleteAlerts(s).map((a) => a.text);
  assert.ok(texts.includes("Nessuna attività da 6 giorni"));
  assert.ok(texts.some((t) => /piano è finito/.test(t)));
});

test("attività dall'elenco di Garmin", () => {
  const a = simpleActivity({ activityId: 5, activityName: "Modena Corsa", startTimeLocal: "2026-12-22 18:04:11", activityType: { typeKey: "treadmill_running" }, distance: 9560.2, duration: 3137, averageSpeed: 3.05 });
  assert.deepEqual([a.date, a.time, a.sport, a.title], ["2026-12-22", "18:04", "running", "Modena Corsa"]);
  assert.equal(simpleActivity({ activityType: { typeKey: "road_biking" }, startTimeLocal: "2026-12-28 10:00:00" }).sport, "cycling");
});
