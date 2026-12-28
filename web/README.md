# Garmin Planner — versione web

Sito statico per creare e modificare i piani di allenamento dal browser, su Windows, Mac e telefono.
Usa lo stesso Excel dell'app desktop: puoi aprire un piano sul sito, modificarlo, salvarlo e
ricaricarlo nell'app desktop, e viceversa.

## Cosa fa

- **Apri / salva Excel** nello stesso formato dell'app desktop (fogli `Workouts` e `Parameters`).
  Gli altri fogli del file (Info, Esempi DSL, ...) vengono conservati.
- **Editor come l'app desktop**: durata e distanza stimate, grafico del profilo (larghezza = durata,
  altezza = intensità, stessi colori e calcoli di `desktop/workout_model.py`), schede **Step** e **Testo DSL**.
- **Step da trascinare**, dalla lista o dalle barre del grafico: mentre trascini vedi già dove finisce lo step
  (gli altri scorrono per fargli posto), Esc annulla. Dalla lista si entra e si esce dalle ripetizioni;
  da tastiera Alt+↑/↓.
- **Controllo immediato**: gli errori indicano la riga e il motivo.
- **Parametri** (zone, ritmi, tolleranze) modificabili in una tabella.
- **Salvataggio automatico nel browser**: se chiudi la pagina, il piano resta.
- **Copia JSON Garmin**: il JSON esatto che verrà inviato a Garmin Connect.

- **Garmin Connect** (con l'estensione per Chrome/Edge, cartella [`../extension`](../extension)):
  calendario del mese con allenamenti programmati e attività fatte, **carica e pianifica** il piano
  (uno o tutti quelli da oggi in poi), **aggiorna** gli allenamenti modificati dopo il caricamento,
  **togli dal calendario** ed **elimina**. Gli id Garmin finiscono nelle colonne `WorkoutId`,
  `WorkoutScheduleId`, `ScheduledDate` dell'Excel, come nell'app desktop.

Il sito non ha un server e non salva nulla online: il piano resta nel browser (e nell'Excel che salvi).
Con Garmin Connect parla solo l'estensione, dentro una scheda di connect.garmin.com, con l'accesso
che hai già fatto lì: la password Garmin non passa mai dal sito.

## Struttura

```
web/
  index.html          pagina
  css/app.css         stile (chiaro/scuro automatico)
  js/dsl.js           parser DSL: port fedele di ../desktop/dsl_parser.py
  js/profile.js       stime e grafico del profilo (come desktop/workout_model.py)
  js/steps-tree.js    riordino degli step (come from_dsl / to_dsl / move_to del desktop)
  fonts/              Barlow Semi Condensed / Barlow (licenza OFL)
  js/excel.js         lettura/scrittura Excel (SheetJS)
  js/app.js           interfaccia
  js/garmin.js        dialogo con l'estensione (window.postMessage)
  js/garmin-panel.js  scheda Garmin Connect: calendario, carica/pianifica, togli, elimina
  download/           zip dell'estensione (rigenerato da ../extension/pack.py)
  js/defaults.js      parametri e modelli di partenza
  vendor/             SheetJS 0.18.5 (licenza Apache 2.0)
  tests/              test del parser
  _headers            regole di sicurezza per Cloudflare Pages
```

## Test

Il parser JavaScript deve produrre **esattamente** lo stesso JSON del parser Python.
`tests/reference.json` contiene i risultati di `dsl_parser.py` su casi limite ed Excel di esempio.

```bash
cd web
npm test                 # test del parser JavaScript (serve Node 18+)
npm run reference        # rigenera reference.json da dsl_parser.py (dopo modifiche al parser Python)
```

Se modifichi `dsl_parser.py`, rigenera `reference.json` e porta la stessa modifica in `js/dsl.js`
finché `npm test` passa.

## Provarlo in locale

```bash
cd web
python3 -m http.server 8000
```

Poi apri http://localhost:8000 (serve un server: aprendo `index.html` direttamente i moduli
JavaScript non si caricano).

## Pubblicazione

Il sito è su **https://garminplanner.frankprochilo.com**, pubblicato da Cloudflare (Worker `garmin-planner`
con file statici, configurazione in `wrangler.jsonc`).

Cloudflare è collegato al repository GitHub: **ogni push su `main` ripubblica il sito da solo**
(cartella `web/`, comando `npx wrangler deploy`). Non serve fare altro.

- `.assetsignore` esclude dal sito i file che non servono online (test, README, configurazione).
- `_headers` imposta le regole di sicurezza della pagina.
