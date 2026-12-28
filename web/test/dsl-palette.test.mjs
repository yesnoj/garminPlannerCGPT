import test from "node:test";
import assert from "node:assert/strict";
import { lineAt, parseLine, setDuration, setTarget, addLineAfter, wrapInRepeat, suggestionsFor, paramMeaning } from "../sito/js/dsl-palette.js";
import { DEFAULT_PARAMS } from "../sito/js/defaults.js";

test("riga del cursore e lettura della riga", () => {
  const t = "warmup: 10min @ Z2\nrepeat 4:\n  interval: 1km @ Z4 -- forte";
  assert.equal(lineAt(t, 3).number, 1);
  assert.equal(lineAt(t, t.length).text, "  interval: 1km @ Z4 -- forte");
  assert.deepEqual(parseLine("  interval: 1km @ Z4 -- forte"), { kind: "step", indent: "  ", type: "interval", dur: "1km", target: "Z4", note: "-- forte" });
  assert.equal(parseLine("repeat 4 skip-last:").kind, "repeat");
  assert.equal(parseLine("# commento").kind, "other");
});

test("durata e obiettivo nella riga", () => {
  assert.equal(setDuration("  interval: 1km @ Z4 -- forte", "5min"), "  interval: 5min @ Z4 -- forte");
  assert.equal(setTarget("rest: 1min", "Z1"), "rest: 1min @ Z1");
  assert.equal(setTarget("interval: 5min @ Z3", ""), "interval: 5min");
  assert.equal(setDuration("repeat 3:", "5min"), null);
});

test("aggiungi sotto il cursore e metti in ripetizione", () => {
  const t = "warmup: 10min @ Z2\nrepeat 4:\n  interval: 1km @ Z4";
  assert.equal(addLineAfter(t, 2, "rest: 1min").text, "warmup: 10min @ Z2\nrest: 1min\nrepeat 4:\n  interval: 1km @ Z4");
  assert.equal(addLineAfter(t, 22, "rest: 1min").text, "warmup: 10min @ Z2\nrepeat 4:\n  rest: 1min\n  interval: 1km @ Z4");
  assert.equal(addLineAfter(t, t.length, "repeat 2:\n  rest: 1min").text, `${t}\n  repeat 2:\n    rest: 1min`);
  assert.equal(addLineAfter("", 0, "warmup: 5min").text, "warmup: 5min");
  const w = wrapInRepeat("a: 1min\nb: 2min\nc: 3min", 0, 15, 2);
  assert.equal(w.text, "repeat 2:\n  a: 1min\n  b: 2min\nc: 3min");
});

test("suggerimenti mentre si scrive", () => {
  assert.deepEqual(suggestionsFor("  in", "running", DEFAULT_PARAMS).items.map((x) => x.main), ["interval"]);
  assert.ok(suggestionsFor("interval: ", "running", DEFAULT_PARAMS).items.some((x) => x.main === "1km"));
  assert.ok(suggestionsFor("interval: 1", "swimming", DEFAULT_PARAMS).items.every((x) => x.main.startsWith("1")));
  assert.equal(suggestionsFor("interval: 5min ", "running", DEFAULT_PARAMS), null);
  const z = suggestionsFor("interval: 5min @ Z", "running", DEFAULT_PARAMS).items;
  assert.equal(z[0].main, "Z1");
  assert.equal(z[0].more, "Zona 1: recupero attivo");
  assert.ok(!z.some((x) => x.main.startsWith("Power")), "niente potenza nella corsa");
  assert.ok(suggestionsFor("interval: 5min @ ", "cycling", DEFAULT_PARAMS).items.some((x) => x.main === "Power_Z4"));
  assert.ok(!suggestionsFor("interval: 5min @ ", "cycling", DEFAULT_PARAMS).items.some((x) => x.main === "FTP"));
  assert.equal(paramMeaning({ Key: "Z3", Notes: "" }), "Zona 3: medio");
});
