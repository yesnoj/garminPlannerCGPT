import test from "node:test";
import assert from "node:assert/strict";
import { checkPlan, summary, lineOf, showDate } from "../sito/js/plan-check.js";
import { DEFAULT_PARAMS } from "../sito/js/defaults.js";

const P = DEFAULT_PARAMS.map((p) => ({ ...p }));
const row = (o) => ({ Week: "1", Session: "1", Date: "2027-03-01", Sport: "corsa", Description: "Facile", Steps: "interval: 30min @ Z2", ...o });

test("piano a posto: nessun problema", () => {
  assert.deepEqual(checkPlan({ workouts: [row({})], params: P }), []);
});

test("errori e avvisi degli allenamenti", () => {
  const issues = checkPlan({ workouts: [
    row({ Date: "2027-02-31" }),
    row({ Session: "2", Steps: "interval: 40min @ Z9", Sport: "trail" }),
    row({ Session: "3", Steps: "" }),
    row({ Session: "3", Date: "", Week: "abc" }),
  ], params: P });
  const txt = issues.map((i) => `${i.level}:${i.text}`);
  assert.ok(txt.some((t) => t.startsWith("error:Data non valida: «31/02/2027»")));
  assert.ok(txt.some((t) => t.startsWith("error:riga 1:") && t.includes("Z9")));
  assert.ok(txt.some((t) => t.startsWith("error:Non ha step")));
  assert.ok(txt.some((t) => t.startsWith("warn:Sport «trail»")));
  assert.ok(txt.some((t) => t.startsWith("warn:Senza data")));
  assert.ok(txt.some((t) => t.startsWith("warn:Settimana «abc»")));
  assert.equal(issues.find((i) => i.text.includes("Z9")).where.line, 1);
  assert.equal(issues[0].level, "error");
  assert.equal(summary(issues), "3 errori, 3 avvisi");
});

test("parametri e colonne del file", () => {
  const params = [...P.filter((p) => p.Key !== "Z4"), { Key: "Z4", Metric: "pace", Expression: "5:75", Notes: "" }];
  const report = {
    workoutHeaders: { renamed: [{ from: "Passi", to: "Steps" }], unknown: ["Colore"], missing: ["Description"] },
    paramSheet: null,
  };
  const issues = checkPlan({ workouts: [row({})], params, report });
  assert.ok(issues.some((i) => i.where.kind === "param" && i.level === "error"));
  assert.ok(issues.some((i) => i.level === "warn" && i.title.includes("Colore")));
  assert.ok(issues.some((i) => i.level === "warn" && i.title.includes("Parameters")));
  assert.ok(issues.some((i) => i.level === "info" && i.title.includes("Passi")));
  assert.equal(lineOf("riga 12: durata"), 12);
  assert.equal(showDate("2027-01-14"), "14/01/2027");
});
