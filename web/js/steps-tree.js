/*
 * Gli step come albero modificabile (step e ripetizioni annidate), per riordinarli
 * col trascinamento. Equivalente di from_dsl / to_dsl / move_to dell'app desktop
 * (desktop/workout_model.py).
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
