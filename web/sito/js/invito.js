/*
 * Pagina di un invito (/i/<codice>): l'allievo legge chi lo vuole seguire e cosa vedrà,
 * poi accetta o rifiuta. Dallo stesso link può revocare il consenso quando vuole.
 */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const box = document.getElementById("iv-box");
const id = (/^\/i\/([\w-]{10,40})$/.exec(location.pathname) || [])[1];

async function call(method, body) {
  const res = await fetch(`/api/invite/${id}`, {
    method, credentials: "same-origin", cache: "no-store",
    headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `errore ${res.status}`);
  return data;
}

const show = (title, ...parts) => box.replaceChildren(h("h1", {}, title), ...parts.flat().filter(Boolean));
const button = (label, cls, accept) => h("button", { type: "button", class: `btn ${cls}`, onclick: () => answer(accept) }, label);

async function answer(accept) {
  for (const b of box.querySelectorAll("button")) b.disabled = true;
  try { render(await call("POST", { accept })); } catch (e) {
    for (const b of box.querySelectorAll("button")) b.disabled = false;
    box.querySelector(".gc-error")?.remove();
    box.append(h("p", { class: "gc-error", role: "alert" }, e.message));
  }
}

const login = (label) => h("a", { class: "btn primary", href: `/auth/google?back=${encodeURIComponent(`/i/${id}`)}` }, label);

function whatTheySee(d) {
  return [
    h("p", {}, "Se accetti, nella sua scheda «Allievi» ", h("b", {}, d.coach), " vedrà, dal suo Garmin Connect:"),
    h("ul", { class: "invite-list" },
      h("li", {}, "le tue attività visibili ai follower: distanza, tempo, passo, frequenza cardiaca, giri, grafici e percorso;"),
      h("li", {}, "quali allenamenti del piano hai fatto o saltato, e come sono andati rispetto agli obiettivi;"),
      h("li", {}, "quali allenamenti dei piani che ti manda hai caricato su Garmin;"),
      h("li", {}, "il nome e l'email dell'account con cui accetti, per sapere che sei tu.")),
    h("p", {}, "Potrà anche mandarti i suoi piani: li trovi sul sito e decidi tu quando caricarli sul tuo Garmin."),
    h("p", { class: "muted" }, "Il sito non salva le tue attività: conserva la tua risposta e i piani che ricevi. Puoi revocare il consenso quando vuoi, da questo link o da «Chi mi segue» nel menu del tuo account. La revoca vale per questo sito: per non mostrare più le attività a chi ti segue su Garmin, cambia la privacy o i follower su Garmin Connect."),
  ];
}

function render(d) {
  const who = d.user ? h("p", { class: "muted" }, `Hai fatto l'accesso come ${d.user.email || d.user.name}.`) : null;
  if (d.taken) {
    show("Invito già usato", h("p", {}, "A questo invito ha già risposto un altro account."),
      d.user ? who : [h("p", {}, "Se sei stato tu, accedi per rivedere la tua scelta."), login("Accedi con Google")]);
    return;
  }
  const coach = d.coachEmail ? `${d.coach} (${d.coachEmail})` : d.coach;
  if (d.own) {
    const st = { pending: "Non ha ancora risposto.", accepted: "Ha accettato.", declined: "Ha rifiutato.", revoked: "Ha revocato il consenso." }[d.status];
    show("Questo è un tuo invito", h("p", {}, `Mandalo a ${d.athlete || d.garminName}: deve aprirlo e rispondere con il suo account. ${st}`), h("a", { class: "btn", href: "/#allievi" }, "Torna agli allievi"));
    return;
  }
  if (d.mine && d.status === "accepted") {
    show(`${d.coach} segue i tuoi allenamenti`, h("p", {}, `Hai dato il consenso a ${coach} il ${new Date(d.answered_at).toLocaleDateString("it-IT")}.`),
      h("p", {}, "Perché li veda davvero, su Garmin Connect deve essere tra i tuoi follower e le tue attività devono essere visibili ai follower."),
      who, button("Revoca il consenso", "ghost danger", false));
    return;
  }
  if (d.mine) {
    show(d.status === "revoked" ? "Consenso revocato" : "Invito rifiutato", h("p", {}, `${coach} non vede i tuoi allenamenti su questo sito.`), h("p", { class: "muted" }, "Se cambi idea puoi accettare."), whatTheySee(d), who, button("Accetta", "primary", true));
    return;
  }
  const name = [d.athlete, d.garminName && d.garminName !== d.athlete ? `su Garmin: ${d.garminName}` : ""].filter(Boolean).join(", ");
  show(`${d.coach} vuole seguire i tuoi allenamenti`, d.coachEmail ? h("p", { class: "muted" }, d.coachEmail) : null,
    name ? h("p", {}, "L'invito è per ", h("b", {}, name), ". Se non sei tu, non rispondere.") : null,
    whatTheySee(d), who,
    d.user ? h("div", { class: "invite-actions" }, button("Accetta", "primary", true), button("Rifiuta", "ghost", false))
      : [h("p", {}, "Per rispondere serve l'accesso con Google, così solo tu puoi cambiare la risposta."), login("Accedi e rispondi")]);
}

async function main() {
  if (!id) { show("Link non valido", h("p", {}, "Controlla di averlo copiato tutto.")); return; }
  try { render(await call("GET")); } catch (e) { show("Invito non disponibile", h("p", {}, e.message)); }
}
main();
