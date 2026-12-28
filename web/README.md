# Garmin Planner — versione web

Sito statico per creare e modificare i piani di allenamento dal browser, su Windows, Mac e telefono.
Usa lo stesso Excel dell'app desktop: puoi aprire un piano sul sito, modificarlo, salvarlo e
ricaricarlo nell'app desktop, e viceversa.

## Cosa fa (primo passo)

- **Apri / salva Excel** nello stesso formato dell'app desktop (fogli `Workouts` e `Parameters`).
  Gli altri fogli del file (Info, Esempi DSL, ...) vengono conservati.
- **Editor degli step** con controllo immediato: gli errori indicano la riga e il motivo.
- **Anteprima** di come l'allenamento arriva sull'orologio, con durata e distanza totali.
- **Parametri** (zone, ritmi, tolleranze) modificabili in una tabella.
- **Salvataggio automatico nel browser**: se chiudi la pagina, il piano resta.
- **Copia JSON Garmin**: il JSON esatto che verrà inviato a Garmin Connect.

Il caricamento su Garmin Connect arriva nel passo successivo, con una piccola estensione per Chrome/Edge
che usa la sessione Garmin già aperta nel browser (nessuna password passa dal sito).

Nessun dato esce dal tuo browser: il sito non ha un server e non salva nulla online.

## Struttura

```
web/
  index.html          pagina
  css/app.css         stile (chiaro/scuro automatico)
  js/dsl.js           parser DSL: port fedele di ../dsl_parser.py
  js/excel.js         lettura/scrittura Excel (SheetJS)
  js/app.js           interfaccia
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

## Pubblicazione su Cloudflare Pages

1. Cloudflare → **Workers & Pages** → **Create** → scheda **Pages** → **Connect to Git**.
2. Scegli il repository `yesnoj/garminPlannerCGPT`, branch `main`.
3. Impostazioni di build:
   - Framework preset: **None**
   - Build command: *(vuoto)*
   - Build output directory: **`web`**
4. **Save and Deploy**. Il sito sarà su `https://<nome-progetto>.pages.dev`.
5. Nel progetto → **Custom domains** → **Set up a custom domain** → per esempio
   `planner.frankprochilo.com`. Se il dominio è già gestito da Cloudflare, il record DNS viene creato da solo.

Ogni push su `main` ripubblica il sito automaticamente.
