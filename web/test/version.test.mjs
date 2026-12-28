import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VERSION, CHANGES } from "../sito/js/version.js";

test("versione: la prima riga delle novità è quella attuale e i numeri crescono", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(CHANGES[0].version, VERSION);
  const n = (v) => v.split(".").map(Number).reduce((a, x) => a * 1000 + x, 0);
  for (let i = 1; i < CHANGES.length; i++) assert.ok(n(CHANGES[i - 1].version) > n(CHANGES[i].version), CHANGES[i].version);
  for (const c of CHANGES) { assert.match(c.date, /^\d{4}-\d{2}-\d{2}$/); assert.ok(c.notes.length); }
});

test("pubblicazione: il Worker ha i dati della versione", () => {
  assert.match(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"), /"version_metadata"/);
});
