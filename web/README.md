# Garmin Planner — versione web

Sito statico per creare e modificare i piani di allenamento dal browser, su Windows, Mac e telefono.
Usa lo stesso Excel dell'app desktop: puoi aprire un piano sul sito, modificarlo, salvarlo e
ricaricarlo nell'app per PC, e viceversa.

## Cosa fa

- **Apri / salva Excel** nello stesso formato dell'app desktop (fogli `Workouts` e `Parameters`).
  Gli altri fogli del file (Info, Esempi DSL, ...) vengono conservati.
- **Editor come l'app desktop**: durata e distanza stimate, grafico del profilo (larghezza = durata,
  altezza = intensità, stessi colori e calcoli di `pc/app/workout_model.py`), schede **Step** e **Testo DSL**.
- **Step da trascinare**, dalla lista o dalle barre del grafico: mentre trascini vedi già dove finisce lo step
  (gli altri scorrono per fargli posto), Esc annulla. Dalla lista si entra e si esce dalle ripetizioni;
  da tastiera Alt+↑/↓.
- **Controllo immediato**: gli errori indicano la riga e il motivo.
- **Parametri** (zone, ritmi, tolleranze) modificabili in una tabella.
- **Salvataggio automatico nel browser**: se chiudi la pagina, il piano resta.
- **Copia JSON Garmin**: il JSON esatto che verrà inviato a Garmin Connect.

- **Garmin Connect** (con l'estensione per Chrome/Edge, cartella [`estensione/`](estensione/)):
  calendario del mese con allenamenti programmati e attività fatte, **carica e pianifica** il piano
  (uno o tutti quelli da oggi in poi), **aggiorna** gli allenamenti modificati dopo il caricamento,
  **togli dal calendario** ed **elimina**. Gli id Garmin finiscono nelle colonne `WorkoutId`,
  `WorkoutScheduleId`, `ScheduledDate` dell'Excel, come nell'app desktop.
- **Dettagli dal Calendario** (estensione 1.1): clic su un allenamento → profilo e step come nell'editor,
  con "Importa nel piano" per quelli creati su Garmin o sul telefono; clic su un'attività fatta → riepilogo,
  **confronto con l'allenamento** step per step (nel ritmo / più veloce / più lento), giri, grafici di passo,
  FC e quota, mappa del percorso (Leaflet + OpenStreetMap).

Il sito non ha un server e non salva nulla online: il piano resta nel browser (e nell'Excel che salvi).
Con Garmin Connect parla solo l'estensione, dentro una scheda di connect.garmin.com, con l'accesso
che hai già fatto lì: la password Garmin non passa mai dal sito.

## Struttura

```
web/
├── sito/               tutto quello che va online (e solo quello)
│   ├── index.html      pagina
│   ├── css/app.css     stile (chiaro/scuro automatico)
│   ├── js/app.js       interfaccia: elenco, editor, trascinamento, Excel
│   ├── js/dsl.js       parser DSL: port fedele di pc/app/dsl_parser.py
│   ├── js/profile.js   stime e grafico del profilo (come pc/app/workout_model.py)
│   ├── js/steps-tree.js riordino degli step (come from_dsl / to_dsl / move_to dell'app PC)
│   ├── js/excel.js     lettura/scrittura Excel (SheetJS)
│   ├── js/defaults.js  parametri e modelli di partenza
│   ├── js/garmin.js    dialogo con l'estensione (window.postMessage)
│   ├── js/garmin-detail.js finestra di dettaglio: allenamenti, attività, confronto, grafici, mappa
│   ├── js/garmin-data.js importazione da Garmin (testo DSL) e confronto giri/step
│   ├── js/garmin-panel.js scheda Calendario e collegamento Garmin (in alto a destra): carica/pianifica, sposta, togli, elimina
│   ├── download/       zip dell'estensione, da scaricare dal sito
│   ├── fonts/          Barlow Semi Condensed / Barlow (licenza OFL)
│   ├── vendor/         SheetJS 0.18.5 (Apache 2.0), Leaflet 1.9.4 (BSD-2)
│   ├── _headers        regole di sicurezza della pagina
│   └── 404.html, favicon.svg
├── estensione/         estensione Chrome/Edge per Garmin Connect (vedi il suo README)
│   └── crea_zip.py     rigenera sito/download/garmin-planner-estensione.zip
├── test/               test del parser e del riordino degli step
├── package.json        comandi: npm test, npm run reference, npm run serve
└── wrangler.jsonc      pubblicazione su Cloudflare
```

## Test

Il parser JavaScript deve produrre **esattamente** lo stesso JSON del parser Python.
`test/reference.json` contiene i risultati di `pc/app/dsl_parser.py` su casi limite ed Excel di esempio.

```bash
cd web
npm test                 # parser e riordino (serve Node 18+); controlla anche che lo zip dell'estensione sia aggiornato
npm run reference        # rigenera reference.json dal parser Python (dopo modifiche a pc/app/dsl_parser.py)
npm run zip-estensione   # rigenera lo zip dopo modifiche all'estensione
```

Se modifichi `pc/app/dsl_parser.py`, rigenera `reference.json` e porta la stessa modifica in
`sito/js/dsl.js` finché `npm test` passa.

## Provarlo in locale

```bash
cd web
npm run serve            # = python3 -m http.server 8000 --directory sito
```

Poi apri http://localhost:8000 (serve un server: aprendo `index.html` direttamente i moduli
JavaScript non si caricano).

## Pubblicazione

Il sito è su **https://garminplanner.frankprochilo.com**, pubblicato da Cloudflare (Worker `garmin-planner`
con file statici, configurazione in `wrangler.jsonc`).

Cloudflare è collegato al repository GitHub: **ogni push su `main` ripubblica il sito da solo**
(cartella `web/`, comando `npx wrangler deploy`). Va online solo il contenuto di `web/sito/`.
