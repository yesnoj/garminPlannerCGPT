# Garmin Planner

Crea piani di allenamento strutturati (corsa, bici, nuoto) con un linguaggio semplice e caricali su
Garmin Connect, così ogni allenamento arriva sull'orologio con riscaldamento, ripetute, recuperi e ritmi.

```
warmup: 15min @ Z2
repeat 4:
  interval: 1000m @ 5:05-5:15
  recovery: 2min @ Z1
cooldown: 10min @ Z1
```

Esistono due versioni, che usano **lo stesso file Excel** e lo stesso linguaggio:

| | Versione web | Versione PC |
|---|---|---|
| Dove | **https://garminplanner.frankprochilo.com** | Windows, macOS, Linux |
| Installazione | nessuna, si apre nel browser | Python oppure eseguibile |
| Crea e modifica piani, apri/salva Excel | ✅ | ✅ |
| Calendario Garmin, carica e pianifica, togli, elimina | ✅ con l'estensione per Chrome/Edge | ✅ (libreria `garth`) |
| Download di allenamenti e attività in Excel/JSON | — | ✅ |
| Cartella | [`web/`](web/) | [`pc/`](pc/) |

## Dove trovo cosa

```
garminPlannerCGPT/
├── web/                     VERSIONE WEB
│   ├── sito/                il sito che va online (pagina, stile, codice JavaScript)
│   ├── estensione/          estensione Chrome/Edge per collegare il sito a Garmin Connect
│   ├── test/                test (il parser JavaScript deve dare lo stesso risultato di quello Python)
│   └── README.md
├── pc/                      VERSIONE PC (Windows, macOS, Linux)
│   ├── app/                 il programma: si avvia con  python garmin_planner.py
│   ├── test/                test pytest
│   ├── eseguibile/          crea l'.exe (Windows) o l'.app (Mac)
│   ├── vecchie-versioni/    interfacce v2, solo di riserva
│   ├── requirements.txt
│   └── README.md            guida completa
├── esempi/                  piani Excel di esempio (e il modello che si scarica dalla Guida: crea_modello.py)
├── piani/                   i tuoi piani personali: git la ignora, resta solo sul tuo computer
├── README.md                questo file
└── LICENSE
```

Il criterio: **tutto quello che riguarda una versione sta nella sua cartella**; in cima restano
solo le cose comuni (esempi, licenza, questo README) e la cartella `piani/` per i tuoi Excel personali,
che non finisce mai su GitHub.

### Comandi più usati

```bash
# Versione PC: avvio
cd pc
python -m pip install -r requirements.txt     # la prima volta
cd app && python garmin_planner.py

# Versione PC: eseguibile
pc/eseguibile/build_exe.bat                    # Windows (doppio clic)
pc/eseguibile/build_app.sh                     # macOS / Linux

# Versione web: provarla in locale e test
cd web
npm run serve                                  # http://localhost:8000
npm test
```

## Per chi sviluppa

Il linguaggio degli step ha **un solo comportamento** in due implementazioni:
`pc/app/dsl_parser.py` (riferimento) e `web/sito/js/dsl.js` (port fedele).
Se cambi il parser Python:

```bash
cd pc
python -m pytest -q        # test Python
cd ../web
npm run reference          # rigenera i risultati attesi dal parser Python
npm test                   # il parser JavaScript deve dare lo stesso risultato
```

Se cambi l'estensione, rigenera lo zip che si scarica dal sito con `npm run zip-estensione`
(dalla cartella `web/`; `npm test` controlla che sia aggiornato).

Ogni push su `main` ripubblica automaticamente la versione web (solo il contenuto di `web/sito/`).

## Sicurezza

La sessione Garmin della versione PC si salva in `~/.garminplanner/tokens`, fuori dal repository.
Non aggiungere mai file `*token*.json` o la cartella `garminconnect/`: chi li ha entra nell'account Garmin.

## Licenza

MIT, vedi [LICENSE](LICENSE).
