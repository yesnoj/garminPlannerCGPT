import test from "node:test";
import assert from "node:assert/strict";
import { athleteFromRows, athleteToRows, applyAthleteToParams, validateAthlete, athleteFileName, powerZones, paceZones, cleanAthlete } from "../sito/js/athlete.js";
import { DEFAULT_PARAMS } from "../sito/js/defaults.js";
import { parseTarget } from "../sito/js/dsl.js";

test("foglio Atleta: andata e ritorno", () => {
  const a = { nome: "Mario", cognome: "Rossi", obiettivo: "Mezza", fcmax: "188", allenatore: "Luca" };
  const rows = athleteToRows(a);
  assert.deepEqual(rows[0], ["Campo", "Valore"]);
  assert.deepEqual(athleteFromRows(rows.slice(1)), a);
  assert.equal(athleteFromRows([["nome", "Anna"], ["Data gara", "2027-04-04"], ["sconosciuto", "x"]]).gara, "2027-04-04");
  assert.equal(cleanAthlete({ nome: "  " }), null);
});

test("zone dall'atleta nei parametri", () => {
  const params = DEFAULT_PARAMS.map((p) => ({ ...p }));
  const changed = applyAthleteToParams({ fcmax: "190", ftp: "280", soglia: "4:30" }, params, { zones: true });
  assert.deepEqual(changed, ["FC massima", "FTP", "zone di potenza", "ritmo soglia", "zone di corsa"]);
  const get = (k) => params.find((p) => p.Key === k).Expression;
  assert.equal(get("HR_max"), "190");
  assert.equal(get("Power_Z4"), powerZones(280)[3][1]);
  assert.equal(get("Z4"), paceZones("4:30")[3][1]);
  for (const k of ["Z1", "Z2", "Z3", "Z4", "Z5", "Power_Z1", "Power_Z5", "threshold"]) assert.ok(parseTarget(k, params), k);
  const p2 = DEFAULT_PARAMS.map((p) => ({ ...p }));
  applyAthleteToParams({ ftp: "280" }, p2, { zones: false });
  assert.equal(p2.find((p) => p.Key === "Power_Z4").Expression, "226-262W");
});

test("controlli e nome del file", () => {
  assert.equal(validateAthlete({ nome: "A" }), "");
  assert.match(validateAthlete({ email: "x@" }), /email/);
  assert.match(validateAthlete({ soglia: "4.30" }), /minuti:secondi/);
  assert.match(validateAthlete({ fcmax: "300" }), /FC massima/);
  assert.equal(athleteFileName({ nome: "Niccolò", cognome: "D'Amico" }), "Piano_Niccolo_D_Amico.xlsx");
  assert.equal(athleteFileName(null), "");
});

test("email: formato ed errori di battitura", async () => {
  const { checkEmail } = await import("../sito/js/athlete.js");
  for (const ok of ["", "mario.rossi@gmail.com", "a+b@studio-rossi.it", "x@libero.it", "anna@miodominio.eu"]) assert.equal(checkEmail(ok), "", ok);
  assert.match(checkEmail("mario.rossi@gmial.com"), /forse intendevi mario\.rossi@gmail\.com/);
  assert.match(checkEmail("mario@hotmal.it"), /hotmail\.it/);
  assert.match(checkEmail("mario@libero"), /dominio/);
  assert.match(checkEmail("mario rossi@gmail.com"), /spazi/);
  assert.match(checkEmail("mario@@gmail.com"), /una sola @/);
  assert.match(checkEmail("mario..rossi@gmail.com"), /caratteri non validi/);
});

test("nome del file esportato", async () => {
  const { exportFileName } = await import("../sito/js/athlete.js");
  const t = new Date(2026, 11, 28, 19, 5);
  assert.equal(exportFileName({ nome: "Mario", cognome: "Rossi", obiettivo: "Mezza di Roma sotto 1h40" }, "", t), "Mario_Rossi_Mezza_di_Roma_sotto_1h40_2026-12-28_1905.xlsx");
  assert.equal(exportFileName({ nome: "Niccolò", cognome: "D'Amico" }, "", t), "Niccolo_D_Amico_2026-12-28_1905.xlsx");
  assert.equal(exportFileName(null, "Frank_Mesociclo3_GarminPlanner.xlsx", t), "Frank_Mesociclo3_GarminPlanner_2026-12-28_1905.xlsx");
  assert.equal(exportFileName(null, "Frank_Mesociclo3_2026-12-27_0800.xlsx", t), "Frank_Mesociclo3_2026-12-28_1905.xlsx");
  assert.equal(exportFileName(null, "", t), "Piano_2026-12-28_1905.xlsx");
  const long = exportFileName({ nome: "Maria Antonietta", cognome: "Bianchi Lombardi", obiettivo: "Maratona di New York in meno di tre ore e mezza" }, "", t);
  assert.ok(long.length <= 75, long);
});
