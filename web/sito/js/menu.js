/*
 * Menu contestuale (tasto destro) semplice e accessibile.
 * openMenu(e, items): items = [{ label, hint, action, disabled }, "-" (separatore), { row: [{label, action}] }]
 */
let current = null;

function close() {
  if (!current) return;
  current.remove();
  current = null;
  window.removeEventListener("pointerdown", outside, true);
  window.removeEventListener("keydown", onKey, true);
  window.removeEventListener("blur", close);
  window.removeEventListener("resize", close);
  document.removeEventListener("scroll", close, true);
}

function outside(e) {
  if (current && !current.contains(e.target)) close();
}

function onKey(e) {
  if (!current) return;
  const items = [...current.querySelectorAll("button:not(:disabled)")];
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
}

export function openMenu(e, items) {
  e.preventDefault();
  close();
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  menu.setAttribute("role", "menu");
  for (const it of items) {
    if (it === "-") {
      menu.append(Object.assign(document.createElement("div"), { className: "ctx-sep" }));
      continue;
    }
    if (it.row) {
      const wrap = document.createElement("div");
      wrap.className = "ctx-row";
      if (it.title) wrap.append(Object.assign(document.createElement("span"), { className: "ctx-row-title", textContent: it.title }));
      for (const r of it.row) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `ctx-chip ${r.cls || ""}`;
        b.textContent = r.label;
        b.addEventListener("click", () => { close(); r.action(); });
        wrap.append(b);
      }
      menu.append(wrap);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.className = `ctx-item${it.danger ? " danger" : ""}`;
    b.disabled = Boolean(it.disabled);
    b.append(Object.assign(document.createElement("span"), { textContent: it.label }));
    if (it.hint) b.append(Object.assign(document.createElement("kbd"), { textContent: it.hint }));
    b.addEventListener("click", () => { close(); it.action(); });
    menu.append(b);
  }
  document.body.append(menu);
  // dentro lo schermo
  const w = menu.offsetWidth;
  const hgt = menu.offsetHeight;
  // sempre dentro lo schermo, anche sul telefono (e allineato a destra se richiesto, es. menu dell'account)
  const x = e.alignRight !== undefined ? e.alignRight - w : e.clientX;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - hgt - 8))}px`;
  current = menu;
  setTimeout(() => {
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
  }, 0);
  menu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}

export const closeMenu = close;
