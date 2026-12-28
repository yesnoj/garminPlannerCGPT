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

| | Versione web | App desktop |
|---|---|---|
| Dove | **https://garminplanner.frankprochilo.com** | Windows, macOS, Linux |
| Installazione | nessuna, si apre nel browser | Python oppure eseguibile |
| Crea e modifica piani, apri/salva Excel | ✅ | ✅ |
| Calendario Garmin, carica e pianifica, togli, elimina | ✅ con l'estensione per Chrome/Edge | ✅ (libreria `garth`) |
| Download di allenamenti e attività in Excel/JSON | — | ✅ |
| Cartella | [`web/`](web/) | [`desktop/`](desktop/) |

## Struttura del repository

```
garminPlannerCGPT/
├── web/          versione web: sito statico pubblicato su Cloudflare Pages
│   ├── index.html, css/, js/     interfaccia; js/dsl.js è il parser in JavaScript
│   ├── tests/                    test: il parser JS deve dare lo stesso JSON di quello Python
│   └── README.md
├── extension/    estensione Chrome/Edge che collega il sito a Garmin Connect
│   └── pack.py                   crea web/download/garmin-planner-estensione.zip
├── desktop/      app desktop in Python (Tkinter)
│   ├── garmin_planner.py         avvio dell'app
│   ├── dsl_parser.py             parser di riferimento del linguaggio
│   ├── tests/                    test pytest
│   ├── build_app.sh / build_exe.bat   creazione dell'eseguibile
│   └── README.md                 guida completa
├── examples/     piani Excel di esempio, usati da entrambe le versioni e dai test
└── LICENSE
```

## Per chi sviluppa

Il linguaggio degli step ha **un solo comportamento** in due implementazioni:
`desktop/dsl_parser.py` (riferimento) e `web/js/dsl.js` (port fedele).
Se cambi il parser Python:

```bash
cd desktop
python -m pytest -q        # test Python
cd ../web
npm run reference          # rigenera i risultati attesi dal parser Python
npm test                   # il parser JavaScript deve dare lo stesso risultato
```

Se cambi l'estensione, rigenera lo zip che si scarica dal sito con `python3 extension/pack.py`
(`npm test` controlla che sia aggiornato).

Ogni push su `main` ripubblica automaticamente la versione web.

## Sicurezza

La sessione Garmin dell'app desktop si salva in `~/.garminplanner/tokens`, fuori dal repository.
Non aggiungere mai file `*token*.json` o la cartella `garminconnect/`: chi li ha entra nell'account Garmin.

## Licenza

MIT, vedi [LICENSE](LICENSE).
