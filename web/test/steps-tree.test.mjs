// Test del riordino degli step.  Uso:  node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromDsl, toDsl, moveNode, nudge, canMove } from "../sito/js/steps-tree.js";

const BASE = "warmup: 15min @ Z2\nrepeat 4:\n  interval: 1km @ 5:00 -- spingi\n  recovery: 2min @ Z1\ncooldown: 10min @ Z1";

test("andata e ritorno testo -> albero -> testo", () => {
  assert.equal(toDsl(fromDsl(BASE)), BASE);
  const tabs = "repeat 2:\n\trepeat 3:\n\t\tinterval: 200m\n\trest: 1min";
  assert.equal(toDsl(fromDsl(tabs)), "repeat 2:\n  repeat 3:\n    interval: 200m\n  rest: 1min");
});

test("sposta uno step dopo un altro", () => {
  const t = fromDsl(BASE);
  assert.equal(moveNode(t, "2", "0", "before"), "0");
  assert.equal(toDsl(t).split("\n")[0], "cooldown: 10min @ Z1");
});

test("mette uno step dentro una ripetizione e lo tira fuori", () => {
  const t = fromDsl(BASE);
  assert.equal(moveNode(t, "0", "1", "inside"), "0.0");
  assert.equal(toDsl(t), "repeat 4:\n  warmup: 15min @ Z2\n  interval: 1km @ 5:00 -- spingi\n  recovery: 2min @ Z1\ncooldown: 10min @ Z1");
  assert.equal(moveNode(t, "0.1", "0", "after"), "1");
  assert.equal(toDsl(t), "repeat 4:\n  warmup: 15min @ Z2\n  recovery: 2min @ Z1\ninterval: 1km @ 5:00 -- spingi\ncooldown: 10min @ Z1");
});

test("una ripetizione svuotata sparisce", () => {
  const t = fromDsl("repeat 2:\n  interval: 1km\ncooldown: 5min");
  assert.equal(moveNode(t, "0.0", "1", "after"), "1");
  assert.equal(toDsl(t), "cooldown: 5min\ninterval: 1km");
});

test("non si può mettere una ripetizione dentro se stessa, né dentro uno step", () => {
  const t = fromDsl(BASE);
  assert.equal(canMove(t, "1", "1.0", "before"), false);
  assert.equal(canMove(t, "0", "2", "inside"), false);
  assert.equal(moveNode(t, "1", "1.1", "after"), null);
  assert.equal(toDsl(t), BASE);
});

test("su e giù con la tastiera", () => {
  const t = fromDsl(BASE);
  assert.equal(nudge(t, "1.1", -1), "1.0");
  assert.equal(nudge(t, "1.0", -1), null);
  assert.equal(toDsl(t).split("\n")[2], "  recovery: 2min @ Z1");
});

test("salta l'ultimo recupero: andata e ritorno e interruttore", async () => {
  const { toggleSkipLast } = await import("../sito/js/steps-tree.js");
  const text = "repeat 4 skip-last:\n  interval: 1km\n  recovery: 2min\ncooldown: 10min";
  const t = fromDsl(text);
  assert.equal(t[0].skipLast, true);
  assert.equal(toDsl(t), text);
  assert.equal(toggleSkipLast(t, "0"), "0");
  assert.equal(toDsl(t).split("\n")[0], "repeat 4:");
  assert.equal(toggleSkipLast(t, "1"), null);
});
