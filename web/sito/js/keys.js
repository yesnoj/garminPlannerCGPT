/*
 * Come scrivere le combinazioni di tasti per chi usa il sito: simboli del Mac su Mac,
 * nomi dei tasti di Windows/Linux altrove. Sui dispositivi senza tastiera (telefono) i suggerimenti
 * sui tasti non si mostrano.
 */
const uaPlatform = typeof navigator === "undefined" ? "" : (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "");
export const isMac = /mac|iphone|ipad|ipod/i.test(uaPlatform);
export const isTouchOnly = typeof matchMedia !== "undefined" && matchMedia("(hover: none) and (pointer: coarse)").matches;

const MAC = { mod: "⌘", alt: "⌥", shift: "⇧", ctrl: "⌃", enter: "Invio", del: "⌫", esc: "Esc", space: "Spazio", tab: "Tab" };
const PC = { mod: "Ctrl", alt: "Alt", shift: "Maiusc", ctrl: "Ctrl", enter: "Invio", del: "Canc", esc: "Esc", space: "Spazio", tab: "Tab" };
const NAMES = isMac ? MAC : PC;

/** combo("mod", "Z") -> "⌘Z" su Mac, "Ctrl+Z" su Windows. Le parti in NAMES si traducono, il resto resta. */
export function combo(...parts) {
  // ordine abituale dei modificatori: su Windows Ctrl, Alt, Maiusc; sul Mac ⌃ ⌥ ⇧ ⌘
  const rank = isMac ? { ctrl: 0, alt: 1, shift: 2, mod: 3 } : { mod: 0, ctrl: 0, alt: 1, shift: 2 };
  const sorted = [...parts].sort((a, b) => (rank[a] ?? 9) - (rank[b] ?? 9));
  const out = sorted.map((p) => NAMES[p] ?? p);
  if (!isMac) return out.join("+");
  // sul Mac i modificatori vanno attaccati (⇧⌘Z), le parole separate da uno spazio (⌥ Spazio)
  return out.reduce((s, p, i) => s + (i && /\w/.test(p) && p.length > 1 ? " " : "") + p, "");
}

/** Nome per esteso del tasto per i testi di aiuto: «⌘ Comando», «Ctrl». */
export const keyName = (k) => ({
  mod: isMac ? "⌘ Comando" : "Ctrl", alt: isMac ? "⌥ Opzione" : "Alt", shift: isMac ? "⇧ Maiuscole" : "Maiusc (Shift)",
}[k] || k);

/** Tasti per aprire i suggerimenti: sul Mac ⌃Spazio cambia la lingua della tastiera, quindi ⌥Spazio. */
export const SUGGEST_KEYS = isMac ? combo("alt", "space") : combo("ctrl", "space");
// sul Mac va bene anche ⌃Spazio, se non è usato dal sistema per cambiare lingua
export const isSuggestKey = (e) => e.code === "Space" && (isMac ? e.altKey || e.ctrlKey : e.ctrlKey) && !e.metaKey;
