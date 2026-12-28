"""
Crea esempi/modello_garmin_planner.xlsx: il modello da scaricare dalla Guida del sito
(e da aprire con l'app per PC). Contiene esempi di corsa, bici e nuoto, tutti i parametri
e un foglio di esempi del linguaggio degli step.

    python3 esempi/crea_modello.py

Poi copia il file in web/sito/download/ (lo fa anche questo script).
"""
import datetime as dt
import shutil
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

HERE = Path(__file__).resolve().parent
OUT = HERE / "modello_garmin_planner.xlsx"
SITE_COPY = HERE.parent / "web" / "sito" / "download" / "modello_garmin_planner.xlsx"

MONDAY = dt.date(2027, 1, 4)  # prima settimana del modello: cambia le date come ti servono

WORKOUTS = [
    # settimana, giorno (0 = lunedì), sessione, sport, nome, step
    (1, 0, 1, "Corsa", "Corsa facile 40'", """warmup: 10min @ Z2
interval: 25min @ easy_range -- respira con il naso, ritmo da chiacchiera
cooldown: 5min @ Z1"""),
    (1, 1, 2, "Bici", "Endurance in Z2 con cadenza", """warmup: 15min @ Power_Z1
interval: 60min @ Power_Z2
repeat 5:
  interval: 1min @ Cadence_Sprint -- agilità, rapporto leggero
  recovery: 2min @ Cadence_Easy
cooldown: 10min @ Power_Z1"""),
    (1, 2, 3, "Nuoto", "Tecnica e fondo", """warmup: 300m @ swim_easy -- stile libero sciolto
repeat 4:
  interval: 50m @ Swim_Z2 -- esercizio di tecnica a scelta
  rest: 20sec
interval: 800m @ Swim_Z2
cooldown: 200m @ Swim_Z1"""),
    (1, 3, 4, "Corsa", "Ripetute 6x1000m", """warmup: 15min @ Z2
repeat 6 skip-last:
  interval: 1000m @ 5:00-5:10
  recovery: 2min @ Z1
cooldown: 10min @ Z1 -- nell'ultima ripetizione si salta il recupero"""),
    (1, 4, 5, "Bici", "Soglia 3x10' in potenza", """warmup: 15min @ Power_Z2
repeat 3:
  interval: 10min @ Power_Z4
  recovery: 5min @ Power_Z1
cooldown: 10min @ Power_Z1"""),
    (1, 5, 6, "Corsa", "Lungo 14 km", """warmup: 2km @ easy_range
interval: 10km @ Z2
interval: 2km @ marathon -- finale a ritmo maratona
cooldown: 5min @ Z1"""),
    (2, 0, 1, "Nuoto", "Piramide in soglia", """warmup: 400m @ Swim_Z1
interval: 100m @ Swim_Z4
rest: 20sec
interval: 200m @ Swim_Z4
rest: 30sec
interval: 300m @ Swim_Z3
rest: 30sec
interval: 200m @ Swim_Z4
rest: 20sec
interval: 100m @ Swim_Z5
cooldown: 200m @ Swim_Z1"""),
    (2, 1, 2, "Corsa", "Progressivo in frequenza cardiaca", """warmup: 10min @ HR_Z1
interval: 15min @ HR_Z2
interval: 10min @ HR_Z3
interval: 5min @ HR_Z4
cooldown: 5min @ HR_Z1"""),
    (2, 2, 3, "Bici", "Sweet spot 2x20'", """warmup: 15min @ Power_Z2
repeat 2:
  interval: 20min @ 210-230W
  recovery: 5min @ Power_Z1
cooldown: 10min @ 85-95rpm"""),
    (2, 3, 4, "Nuoto", "Sprint 10x50m", """warmup: 400m @ Swim_Z1
repeat 10:
  interval: 50m @ 1:35-1:40/100m
  rest: 30sec
interval: 200m @ swim_easy
cooldown: 200m @ Swim_Z1"""),
    (2, 4, 5, "Bici", "Uscita lunga in frequenza cardiaca", """warmup: 20min @ HR_Z1
interval: 2h @ HR_Z2
cooldown: 15min @ HR_Z1"""),
    (2, 5, 6, "Corsa", "Fartlek libero", """warmup: 10min @ Z2
repeat 8:
  interval: 1min @ Z5
  recovery: 2min @ Z1
interval: 5min @ open -- a sensazione
cooldown: lap-button @ Z1 -- premi LAP quando hai finito"""),
]

PARAMETERS = [
    ("Z1", "pace", "6:30", "CORSA zona 1: recupero (min/km)"),
    ("Z2", "pace", "6:00", "CORSA zona 2: fondo lento"),
    ("Z3", "pace", "5:30", "CORSA zona 3: medio / ritmo gara"),
    ("Z4", "pace", "5:00", "CORSA zona 4: soglia"),
    ("Z5", "pace", "4:30", "CORSA zona 5: VO2max / ripetute"),
    ("easy_range", "pace", "6:00-6:30", "CORSA range fisso (la tolleranza non si applica)"),
    ("marathon", "pace", "5:20", "CORSA ritmo maratona"),
    ("threshold", "pace", "5:10", "CORSA ritmo soglia"),
    ("pace_tolerance", "pace", "5", "CORSA ± secondi attorno ai ritmi singoli (5:00 → 4:55-5:05)"),
    ("FTP", "power", "250", "BICI potenza di soglia in watt: PERSONALIZZALA"),
    ("Power_Z1", "power", "0-140W", "BICI zona 1: recupero (fino al 55% FTP)"),
    ("Power_Z2", "power", "141-190W", "BICI zona 2: fondo (56-75% FTP)"),
    ("Power_Z3", "power", "191-225W", "BICI zona 3: medio / sweet spot (76-90% FTP)"),
    ("Power_Z4", "power", "226-262W", "BICI zona 4: soglia (91-105% FTP)"),
    ("Power_Z5", "power", "263-300W", "BICI zona 5: VO2max (106-120% FTP)"),
    ("Cadence_Easy", "cadence", "75-85rpm", "BICI cadenza facile"),
    ("Cadence_Tempo", "cadence", "85-95rpm", "BICI cadenza da medio"),
    ("Cadence_Sprint", "cadence", "100-110rpm", "BICI cadenza alta / agilità"),
    ("Swim_Z1", "swim_pace", "2:30", "NUOTO zona 1: recupero (min:sec ogni 100 m)"),
    ("Swim_Z2", "swim_pace", "2:10", "NUOTO zona 2: fondo"),
    ("Swim_Z3", "swim_pace", "1:55", "NUOTO zona 3: medio"),
    ("Swim_Z4", "swim_pace", "1:45", "NUOTO zona 4: soglia"),
    ("Swim_Z5", "swim_pace", "1:35", "NUOTO zona 5: sprint"),
    ("swim_easy", "swim_pace", "2:20", "NUOTO ritmo facile"),
    ("swim_tolerance", "swim_pace", "5", "NUOTO ± secondi attorno ai ritmi singoli"),
    ("HR_max", "hr", "185", "Frequenza cardiaca massima: PERSONALIZZALA (vale per tutti gli sport)"),
    ("HR_Z1", "hr", "60-70%", "Zona FC 1 (% di HR_max)"),
    ("HR_Z2", "hr", "70-80%", "Zona FC 2"),
    ("HR_Z3", "hr", "80-85%", "Zona FC 3"),
    ("HR_Z4", "hr", "85-90%", "Zona FC 4"),
    ("HR_Z5", "hr", "90-100%", "Zona FC 5"),
    ("hr_tolerance", "hr", "5", "± bpm attorno ai valori singoli (150 → 145-155)"),
]

EXAMPLES = [
    ("STRUTTURA", "warmup: 10min @ Z2", "Una riga per step: tipo: durata @ obiettivo (l'obiettivo è facoltativo)"),
    ("STRUTTURA", "repeat 4:\n  interval: 1000m @ Z4\n  recovery: 2min @ Z1", "Ripetizione: gli step sotto vanno rientrati di 2 spazi"),
    ("STRUTTURA", "repeat 4 skip-last:\n  interval: 1000m @ Z4\n  recovery: 2min @ Z1", "Nell'ultima ripetizione salta l'ultimo recupero"),
    ("STRUTTURA", "interval: 1km @ 5:00 -- spingi", "Il testo dopo -- compare come nota sull'orologio"),
    ("TIPI", "warmup / interval / recovery / rest / cooldown", "Anche in italiano: riscaldamento, recupero, riposo, defaticamento"),
    ("DURATA", "10min · 30sec · 1h · 1:30 · 10'", "Tempo. Attenzione: 10m = 10 METRI"),
    ("DURATA", "400m · 5km · 1.5km", "Distanza"),
    ("DURATA", "lap-button", "Fino a quando premi il tasto LAP"),
    ("CORSA", "interval: 3km @ 5:00", "Ritmo singolo, con la tolleranza di pace_tolerance"),
    ("CORSA", "interval: 3km @ 5:00-5:10", "Range di ritmo (min/km)"),
    ("CORSA", "interval: 5km @ Z3", "Zona di ritmo dal foglio Parameters"),
    ("CORSA", "interval: 10km @ marathon", "Ritmo con un tuo nome, dal foglio Parameters"),
    ("BICI", "interval: 10min @ Power_Z4", "Zona di potenza dal foglio Parameters"),
    ("BICI", "interval: 20min @ 210-230W", "Range di potenza in watt (250W = 250-262W)"),
    ("BICI", "interval: 5min @ 85-95rpm", "Range di cadenza"),
    ("BICI", "interval: 2min @ Cadence_Sprint", "Cadenza dal foglio Parameters"),
    ("NUOTO", "interval: 400m @ Swim_Z3", "Zona di ritmo nuoto dal foglio Parameters (min:sec ogni 100 m)"),
    ("NUOTO", "interval: 200m @ 1:50/100m", "Ritmo singolo ogni 100 m (con swim_tolerance)"),
    ("NUOTO", "interval: 50m @ 1:35-1:40/100m", "Range di ritmo ogni 100 m"),
    ("NUOTO", "rest: 20sec", "Pausa a bordo vasca"),
    ("TUTTI", "interval: 20min @ HR_Z2", "Zona di frequenza cardiaca (% di HR_max)"),
    ("TUTTI", "interval: 20min @ 140-155", "Range di frequenza cardiaca in bpm"),
    ("TUTTI", "interval: 5min @ open", "Senza obiettivo (anche: libero)"),
]

INSTRUCTIONS = [
    "Modello Garmin Planner: corsa, bici e nuoto",
    "",
    "1. Foglio Parameters: metti i TUOI valori (zone di ritmo, FTP e zone di potenza, zone nuoto, HR_max).",
    "2. Foglio Workouts: una riga per allenamento. Cambia date, nomi e step; cancella le righe che non ti servono.",
    "   Sport: Corsa, Bici oppure Nuoto. Week e Session servono per il prefisso W1S2 nel nome su Garmin.",
    "   Le colonne WorkoutId, WorkoutScheduleId e ScheduledDate le riempie il programma: lasciale vuote.",
    "3. Foglio Esempi DSL: come si scrivono durate e obiettivi per ogni sport.",
    "4. Apri il file su https://garminplanner.frankprochilo.com (Apri Excel) oppure con l'app per PC,",
    "   controlla gli allenamenti e caricali su Garmin Connect.",
]

HEAD = Font(bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="005FB8")
WRAP = Alignment(wrap_text=True, vertical="top")


def header(ws, names, widths):
    ws.append(names)
    for i, w in enumerate(widths, 1):
        c = ws.cell(row=1, column=i)
        c.font = HEAD
        c.fill = HEAD_FILL
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A2"


def main():
    wb = Workbook()
    ws = wb.active
    ws.title = "Workouts"
    header(ws, ["Week", "Date", "Session", "Sport", "Description", "Steps", "WorkoutId", "WorkoutScheduleId", "ScheduledDate"],
           [7, 12, 8, 8, 34, 60, 12, 16, 13])
    for week, day, session, sport, name, steps in WORKOUTS:
        date = MONDAY + dt.timedelta(days=(week - 1) * 7 + day)
        ws.append([week, date, session, sport, name, steps, None, None, None])
        r = ws.max_row
        ws.cell(row=r, column=2).number_format = "DD/MM/YYYY"
        for c in range(1, 10):
            ws.cell(row=r, column=c).alignment = WRAP

    ws = wb.create_sheet("Parameters")
    header(ws, ["Key", "Metric", "Expression", "Notes"], [16, 11, 13, 66])
    for row in PARAMETERS:
        ws.append(list(row))
        for c in range(1, 5):
            ws.cell(row=ws.max_row, column=c).number_format = "@"  # testo: 6:30 non diventa un orario

    ws = wb.create_sheet("Esempi DSL")
    header(ws, ["Categoria", "Esempio", "Descrizione"], [12, 46, 70])
    for row in EXAMPLES:
        ws.append(list(row))
        for c in range(1, 4):
            ws.cell(row=ws.max_row, column=c).alignment = WRAP

    ws = wb.create_sheet("Istruzioni")
    ws.column_dimensions["A"].width = 110
    for i, line in enumerate(INSTRUCTIONS, 1):
        ws.cell(row=i, column=1, value=line)
    ws["A1"].font = Font(bold=True, size=14)

    wb.save(OUT)
    SITE_COPY.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(OUT, SITE_COPY)
    print(f"scritto {OUT}\ncopiato in {SITE_COPY}")


if __name__ == "__main__":
    main()
