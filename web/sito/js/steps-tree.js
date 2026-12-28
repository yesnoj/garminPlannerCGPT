/*
 * Gli step come albero modificabile (step e ripetizioni annidate), per riordinarli
 * col trascinamento. Equivalente di from_dsl / to_dsl / move_to dell'app desktop
 * (pc/app/workout_model.py).
 *
 * Nodo step:       { kind: "step", text }
 * Nodo ripetizione: { kind: "repeat", count, skipLast, children: [...] }
 * Ogni nodo si indica con il suo percorso, es. "2" o "1.0" (stesso ordine del JSON Garmin).
 */
import { parseStructure } from "./dsl.js";

export function fromDsl(text) {
  const conv = (items) => items.map((it) => (it.repeat !== undefined
    ? { kind: "repeat", count: it.repeat, skipLast: Boolean(it.skipLast), children: conv(it.steps) }
    : { kind: "step", text: it.text }));
  return conv(parseStructure(text));
}

export function toDsl(nodes, indent = 0) {
  const pad = " ".repeat(indent);
  return nodes.map((n) => (n.kind === "repeat"
    ? `${pad}repeat ${n.count}${n.skipLast ? " skip-last" : ""}:\n${toDsl(n.children, indent + 2)}`
    : `${pad}${n.text}`)).join("\n");
}

/** Lista che contiene il nodo e sua posizione. */
function locate(nodes, path) {
  const parts = path.split(".").map(Number);
  let list = nodes;
  for (let i = 0; i < parts.length - 1; i++) {
    const n = list[parts[i]];
    if (!n || n.kind !== "repeat") return null;
    list = n.children;
  }
  const idx = parts[parts.length - 1];
  return idx >= 0 && idx < list.length ? { list, idx, node: list[idx] } : null;
}

const isInside = (path, ancestor) => path === ancestor || path.startsWith(`${ancestor}.`);

/** Si può lasciare `src` rispetto a `target` (where: "before" | "after" | "inside")? */
export function canMove(nodes, src, target, where) {
  if (!locate(nodes, src) || !locate(nodes, target)) return false;
  if (isInside(target, src)) return false; // dentro se stesso
  if (where === "inside" && locate(nodes, target).node.kind !== "repeat") return false;
  return true;
}

/**
 * Sposta il nodo `src` prima/dopo `target`, oppure come primo step dentro la ripetizione `target`.
 * Ritorna il percorso nuovo del nodo spostato, o null se lo spostamento non è possibile.
 * Una ripetizione rimasta vuota viene tolta (non sarebbe valida).
 */
export function moveNode(nodes, src, target, where) {
  if (!canMove(nodes, src, target, where)) return null;
  const from = locate(nodes, src);
  const to = locate(nodes, target);
  const moving = from.node;
  from.list.splice(from.idx, 1);
  let destList;
  let destIdx;
  if (where === "inside") {
    destList = to.node.children;
    destIdx = 0;
  } else {
    destList = to.list;
    destIdx = destList.indexOf(to.node) + (where === "after" ? 1 : 0);
  }
  destList.splice(destIdx, 0, moving);
  pruneEmpty(nodes);
  return pathOf(nodes, moving);
}

/** Attiva/disattiva "salta l'ultimo recupero" sulla ripetizione `path`. */
export function toggleSkipLast(nodes, path) {
  const at = locate(nodes, path);
  if (!at || at.node.kind !== "repeat") return null;
  at.node.skipLast = !at.node.skipLast;
  return path;
}

/** Sposta di una posizione tra i fratelli (delta -1 / +1). */
export function nudge(nodes, path, delta) {
  const at = locate(nodes, path);
  if (!at) return null;
  const j = at.idx + delta;
  if (j < 0 || j >= at.list.length) return null;
  [at.list[at.idx], at.list[j]] = [at.list[j], at.list[at.idx]];
  return pathOf(nodes, at.node);
}

function pruneEmpty(nodes) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i].kind === "repeat") {
      pruneEmpty(nodes[i].children);
      if (!nodes[i].children.length) nodes.splice(i, 1);
    }
  }
}

function pathOf(nodes, target, prefix = "") {
  for (let i = 0; i < nodes.length; i++) {
    const p = prefix ? `${prefix}.${i}` : String(i);
    if (nodes[i] === target) return p;
    if (nodes[i].kind === "repeat") {
      const inner = pathOf(nodes[i].children, target, p);
      if (inner) return inner;
    }
  }
  return null;
}

// ------------------------------------------------------------
// Operazioni su più step (selezione di step fratelli, cioè con lo stesso "genitore")
// ------------------------------------------------------------

export const parentOf = (path) => (path.includes(".") ? path.slice(0, path.lastIndexOf(".")) : "");

const order = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
};

/** Percorsi esistenti, senza doppioni né step già compresi in una ripetizione selezionata, in ordine. */
export function normalizeSelection(nodes, paths) {
  const ok = [...new Set(paths)].filter((p) => locate(nodes, p)).sort(order);
  return ok.filter((p) => !ok.some((q) => q !== p && isInside(p, q)));
}

const clean = (n) => (n.kind === "repeat"
  ? { kind: "repeat", count: n.count, skipLast: Boolean(n.skipLast), children: n.children.map(clean) }
  : { kind: "step", text: n.text });

/** Copia degli step selezionati (per gli appunti). */
export function cloneNodes(nodes, paths) {
  return normalizeSelection(nodes, paths).map((p) => clean(locate(nodes, p).node));
}

export function canMoveMany(nodes, srcs, target, where) {
  const list = normalizeSelection(nodes, srcs);
  if (!list.length || !locate(nodes, target)) return false;
  if (list.some((s) => isInside(target, s))) return false;
  if (where === "inside" && locate(nodes, target).node.kind !== "repeat") return false;
  return true;
}

/** Sposta insieme più step (nell'ordine in cui sono) prima/dopo/dentro `target`. Ritorna i percorsi nuovi. */
export function moveNodes(nodes, srcs, target, where) {
  if (!canMoveMany(nodes, srcs, target, where)) return null;
  const list = normalizeSelection(nodes, srcs);
  const moving = list.map((p) => locate(nodes, p).node);
  const targetNode = locate(nodes, target).node;
  for (const p of [...list].reverse()) {
    const at = locate(nodes, p);
    at.list.splice(at.idx, 1);
  }
  const to = locate(nodes, pathOf(nodes, targetNode));
  if (where === "inside") to.node.children.splice(0, 0, ...moving);
  else to.list.splice(to.idx + (where === "after" ? 1 : 0), 0, ...moving);
  pruneEmpty(nodes);
  return moving.map((n) => pathOf(nodes, n));
}

/** Toglie gli step selezionati. Ritorna il percorso da selezionare dopo (lo step prima, o il primo), o null. */
export function removeNodes(nodes, paths) {
  const list = normalizeSelection(nodes, paths);
  if (!list.length) return null;
  const first = locate(nodes, list[0]);
  const before = first.idx > 0 ? first.list[first.idx - 1] : null;
  for (const p of [...list].reverse()) {
    const at = locate(nodes, p);
    at.list.splice(at.idx, 1);
  }
  pruneEmpty(nodes);
  const keep = before && pathOf(nodes, before);
  return keep || (nodes.length ? "0" : "");
}

/** Inserisce copie degli step dopo `afterPath` (allo stesso livello), o in fondo se manca. Ritorna i percorsi nuovi. */
export function insertNodes(nodes, afterPath, newNodes) {
  const copies = newNodes.map(clean);
  const at = afterPath ? locate(nodes, afterPath) : null;
  if (at) at.list.splice(at.idx + 1, 0, ...copies);
  else nodes.push(...copies);
  return copies.map((n) => pathOf(nodes, n));
}

/** Duplica gli step selezionati subito dopo l'ultimo. */
export function duplicateNodes(nodes, paths) {
  const list = normalizeSelection(nodes, paths);
  if (!list.length) return null;
  return insertNodes(nodes, list[list.length - 1], cloneNodes(nodes, list));
}

/** Mette gli step selezionati (fratelli) dentro una nuova ripetizione. Ritorna il percorso della ripetizione. */
export function wrapInRepeat(nodes, paths, count = 2) {
  const list = normalizeSelection(nodes, paths);
  if (!list.length || new Set(list.map(parentOf)).size > 1) return null;
  const first = locate(nodes, list[0]);
  const moving = list.map((p) => locate(nodes, p).node);
  const rep = { kind: "repeat", count, skipLast: false, children: moving };
  for (const p of [...list].reverse()) {
    const at = locate(nodes, p);
    at.list.splice(at.idx, 1);
  }
  first.list.splice(first.idx, 0, rep);
  return pathOf(nodes, rep);
}

/** Toglie la ripetizione `path` lasciando i suoi step al suo posto. Ritorna i loro percorsi. */
export function unwrapRepeat(nodes, path) {
  const at = locate(nodes, path);
  if (!at || at.node.kind !== "repeat") return null;
  const kids = at.node.children;
  at.list.splice(at.idx, 1, ...kids);
  return kids.map((n) => pathOf(nodes, n));
}
