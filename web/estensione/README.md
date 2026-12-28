# Garmin Planner – estensione per Garmin Connect

Collega **https://garminplanner.frankprochilo.com** al tuo account Garmin Connect, così dal sito puoi
vedere il calendario Garmin, caricare e pianificare gli allenamenti del piano, toglierli dal calendario
ed eliminarli.

## Perché serve

Per sicurezza un sito non può usare il tuo account di un altro sito. L'estensione fa da ponte:
esegue le richieste **dentro una scheda di connect.garmin.com**, con l'accesso che hai già fatto lì,
proprio come fa il sito di Garmin. La password non passa mai da Garmin Planner, e non c'è un login
"imitato" che Garmin possa bloccare (il problema della libreria `garth` usata dall'app per PC).

## Aggiornare

Se l'hai caricata dalla cartella `web/estensione` del repository: dopo l'aggiornamento della cartella
apri `chrome://extensions` e clicca l'icona **Ricarica** (freccia circolare) sotto "Garmin Planner".
Se l'hai caricata dallo zip: scarica di nuovo lo zip dal sito, sostituisci la cartella e clicca **Ricarica**.
Il sito ti avvisa quando serve una versione più nuova.

## Installazione (Chrome o Edge, una volta sola)

1. Dal sito, scheda **Guida** → "Collegare Garmin Connect" (ci arrivi anche dal pulsante **Collega Garmin** in alto a destra), clicca **Scarica l'estensione** e apri lo zip.
2. Apri `chrome://extensions` (Edge: `edge://extensions`) e attiva **Modalità sviluppatore**.
3. **Carica estensione non pacchettizzata** e scegli la cartella `garmin-planner-estensione`.
4. Accedi a Garmin Connect, torna sul sito e ricarica la pagina.

## Cosa può fare (e cosa no)

- Gira solo su `garminplanner.frankprochilo.com` e su `connect.garmin.com`.
- Il sito può chiedere solo queste operazioni (elenco fisso in `background.js`):
  stato dell'accesso, calendario di un mese, crea allenamento, pianifica, togli dal calendario, elimina allenamento;
  dalla versione 1.1 anche, in sola lettura, la struttura di un allenamento e riepilogo, giri, grafici e percorso di un'attività.
- Se l'accesso a Garmin è scaduto ma avevi spuntato "Ricordami", Garmin ti fa rientrare da solo:
  l'estensione aspetta qualche secondo quel rientro (e riprova una volta con una pagina di Garmin
  appena caricata) prima di chiederti di accedere (dalla versione 1.2).
- Se nessuna scheda di Garmin Connect è aperta, ne apre una in secondo piano e la chiude da sola
  dopo 4 minuti senza richieste. Se non hai fatto l'accesso, il sito te lo dice e ti porta alla pagina di Garmin.

## File

- `manifest.json` – permessi: `scripting` e l'accesso a `connect.garmin.com`.
- `bridge.js` – sul sito: passa le richieste della pagina all'estensione e le risposte alla pagina.
- `background.js` – esegue le richieste nella scheda di Garmin Connect (`/gc-api/...` con il token anti-CSRF della pagina).
- `crea_zip.py` – crea lo zip che si scarica dal sito (`web/sito/download/garmin-planner-estensione.zip`).

Per provarla senza zip: `chrome://extensions` → **Carica estensione non pacchettizzata** → scegli questa cartella (`web/estensione`).
