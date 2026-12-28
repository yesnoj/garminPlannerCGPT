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

test("più step insieme: sposta, duplica, elimina, ripetizione", async () => {
  const m = await import("../sito/js/steps-tree.js");
  const T = "warmup: 10min\ninterval: 1km\nrecovery: 2min\ninterval: 2km\ncooldown: 5min";
  // sposta i due step centrali in fondo (restano nell'ordine)
  let t = m.fromDsl(T);
  assert.deepEqual(m.moveNodes(t, ["2", "1"], "4", "after"), ["3", "4"]);
  assert.equal(m.toDsl(t), "warmup: 10min\ninterval: 2km\ncooldown: 5min\ninterval: 1km\nrecovery: 2min");
  // duplica
  t = m.fromDsl(T);
  assert.deepEqual(m.duplicateNodes(t, ["1", "2"]), ["3", "4"]);
  assert.equal(m.toDsl(t).split("\n").length, 7);
  // metti in una ripetizione e togli
  t = m.fromDsl(T);
  assert.equal(m.wrapInRepeat(t, ["1", "2"], 4), "1");
  assert.equal(m.toDsl(t), "warmup: 10min\nrepeat 4:\n  interval: 1km\n  recovery: 2min\ninterval: 2km\ncooldown: 5min");
  assert.deepEqual(m.unwrapRepeat(t, "1"), ["1", "2"]);
  assert.equal(m.toDsl(t), T);
  // elimina: si seleziona lo step prima
  t = m.fromDsl(T);
  assert.equal(m.removeNodes(t, ["2", "3"]), "1");
  assert.equal(m.toDsl(t), "warmup: 10min\ninterval: 1km\ncooldown: 5min");
  // un blocco intero (ripetizione) si sposta come un pezzo solo
  t = m.fromDsl("warmup: 10min\nrepeat 3:\n  interval: 400m\n  recovery: 1min\ncooldown: 5min");
  assert.deepEqual(m.moveNodes(t, ["1"], "0", "before"), ["0"]);
  assert.equal(m.toDsl(t), "repeat 3:\n  interval: 400m\n  recovery: 1min\nwarmup: 10min\ncooldown: 5min");
  // non si sposta dentro se stesso; svuotare una ripetizione la toglie
  assert.equal(m.moveNodes(t, ["0"], "0.0", "after"), null);
  assert.equal(m.removeNodes(t, ["0.0", "0.1"]), "0");
  assert.equal(m.toDsl(t), "warmup: 10min\ncooldown: 5min");
  // copia (appunti) e incolla dopo uno step
  t = m.fromDsl(T);
  const clip = m.cloneNodes(t, ["1", "2"]);
  assert.deepEqual(m.insertNodes(t, "4", clip), ["5", "6"]);
  assert.equal(m.toDsl(t).split("\n").slice(-2).join("|"), "interval: 1km|recovery: 2min");
});
