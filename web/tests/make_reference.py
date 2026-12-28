"""
Genera web/tests/reference.json: per ogni caso (Steps + Parameters) salva il
JSON Garmin prodotto da dsl_parser.py, oppure il messaggio d'errore.
Il test JavaScript (dsl.test.mjs) deve produrre esattamente lo stesso risultato.

Uso (da qualsiasi cartella):
    python3 web/tests/make_reference.py
"""
import glob
import json
import os
import sys

import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "desktop"))
import dsl_parser  # noqa: E402

BASE_PARAMS = [
    {"Key": "Z1", "Metric": "pace", "Expression": "6:30"},
    {"Key": "Z2", "Metric": "pace", "Expression": "6:00-6:20"},
    {"Key": "Z4", "Metric": "pace", "Expression": "5:00"},
    {"Key": "easy_range", "Metric": "pace", "Expression": "6:00-6:30"},
    {"Key": "Threshold", "Metric": "pace", "Expression": "5:10"},
    {"Key": "broken", "Metric": "pace", "Expression": "abc"},
    {"Key": "pace_tolerance", "Metric": "pace", "Expression": "5"},
    {"Key": "HR_max", "Metric": "hr", "Expression": "185"},
    {"Key": "HR_Z2", "Metric": "hr", "Expression": "70-80%"},
    {"Key": "HR3", "Metric": "hr", "Expression": "150"},
    {"Key": "HR_Z4", "Metric": "hr", "Expression": "88%"},
    {"Key": "HR_Z5", "Metric": "hr", "Expression": "175-165"},
    {"Key": "hr_tolerance", "Metric": "hr", "Expression": "4"},
    {"Key": "Power_Z2", "Metric": "power", "Expression": "141-195W"},
    {"Key": "Power_Z3", "Metric": "power", "Expression": "210W"},
    {"Key": "Cadence_Easy", "Metric": "cadence", "Expression": "70-80rpm"},
    {"Key": "cadence_fast", "Metric": "cadence", "Expression": "95"},
    {"Key": "Swim_Z2", "Metric": "swim_pace", "Expression": "2:10"},
    {"Key": "swim_easy", "Metric": "swim_pace", "Expression": "2:20-2:30"},
    {"Key": "swim_tolerance", "Metric": "swim_pace", "Expression": "3"},
]

EDGE_CASES = [
    "warmup: 15min @ Z2\nrepeat 4:\n  interval: 1000m @ 5:05-5:15\n  recovery: 2min @ Z1\ncooldown: 10min @ Z1",
    "warmup: 10min @ easy_range -- piano piano\ninterval: 5km @ threshold\ncooldown: lap-button",
    "interval: 1.5km @ 4:50\nrest: 90s\ninterval: 1,5 km @ 4:50",
    "riscaldamento: 10 minuti @ libero\nrecupero: 30 secondi\ndefaticamento: 5' @ Z1",
    "interval: 1h @ HR_Z2\ninterval: 1:30 @ HR3\ninterval: 1:02:03 @ HRZ4\ninterval: 10min @ hr5",
    "interval: 10min @ HR_Z1\ninterval: 10min @ Z3\ninterval: 10min @ Z9",
    "interval: 10min @ 140-160\ninterval: 10min @ 150bpm\ninterval: 10min @ 20",
    "bike: 20min @ Power_Z2\nbike: 10min @ powerz3\nbike: 5min @ 250W\nbike: 5min @ 200-240 w",
    "bike: 10min @ Cadence_Easy\nbike: 10min @ cadence_fast\nbike: 5min @ 90rpm\nbike: 5min @ cadence_nope",
    "swim: 400m @ Swim_Z2\nswim: 100m @ swim_easy\nswim: 100m @ 1:45/100m\nswim: 100m @ 1:40-1:50/100m",
    "repeat 2:\n    repeat 3:\n        interval: 200m @ Z4\n        rest: 30sec\n    recovery: 3min @ Z1\ncooldown: 5min",
    "repeat 3:\n\tinterval: 1km @ Z4\n\trecovery: 1km @ Z1",
    "  warmup: 5min\n  interval: 5min @ 5:00",
    "interval: 5min @ broken",
    "interval: 5min @ unknown_target",
    "interval: 5min @",
    "interval 5min @ Z2",
    "corsa: 5min @ Z2",
    "interval: 10m @ Z2",
    "interval: 5mi @ Z2",
    "interval: 0min @ Z2",
    "interval: 1:75 @ Z2",
    "interval: 5min @ 5:75",
    "interval: 5min @ 5:00-5:65",
    "repeat 0:\n  interval: 1km",
    "repeat 3:\ninterval: 1km",
    "repeat tre:\n  interval: 1km",
    "warmup: 5min\n    interval: 1km",
    "  warmup: 5min\ninterval: 1km",
    "# solo commento\n\n",
    "",
    "warmup: 5min @ Z2\n# commento\n\ninterval: 2km @ 5:00 -- nota finale\r\ncooldown: 5min",
    "interval: 400mt @ Z4\ninterval: 400 metri @ Z4\ninterval: 2 ore\ninterval: 45″\ninterval: 20''",
    "interval: 5min @ 5:00 -- -- doppio",
    "rest: lap\nrest: lap button\nrest: lapbutton",
    "interval: 5km @ 4:30 - 4:40",
    "warmup: 15min @ Z2\nrepeat 4 skip-last:\n  interval: 1000m @ 5:05-5:15\n  recovery: 2min @ Z1\ncooldown: 10min @ Z1",
    "repeat 2 SALTA-ULTIMO:\n  repeat 3 skiplast:\n    interval: 200m\n    rest: 30sec\n  recovery: 3min",
    "repeat 3 boh:\n  interval: 1km",
]

NO_PARAM_CASES = [
    "interval: 10min @ Z2\ninterval: 10min @ HR_Z2\ninterval: 5min @ 5:00",
    "interval: 10min @ easy_range",
]

PCT_NO_HRMAX = [{"Key": "HR_Z2", "Metric": "hr", "Expression": "70-80%"}]


def to_plain(obj):
    return json.loads(json.dumps(obj))


def run(steps, params, row_extra=None, prefix=False):
    row = {"Description": "Test", "Sport": "running", "Week": 3, "Session": 2}
    if row_extra:
        row.update(row_extra)
    df = pd.DataFrame(params) if params is not None else None
    try:
        out = dsl_parser.build_garmin_workout_from_excel_row(pd.Series(row), steps, df, use_prefix=prefix)
        return {"ok": to_plain(out)}
    except dsl_parser.DSLError as e:
        return {"error": str(e)}


def excel_cases():
    cases = []
    for path in sorted(glob.glob(os.path.join(ROOT, "examples", "*.xlsx"))):
        try:
            w = pd.read_excel(path, sheet_name="Workouts")
        except Exception:
            continue
        try:
            p = pd.read_excel(path, sheet_name="Parameters",
                              dtype={"Key": str, "Metric": str, "Expression": str, "Notes": str})
            params = [{k: (None if pd.isna(v) else v) for k, v in r.items()} for r in p.to_dict("records")]
        except Exception:
            params = []
        for i, r in w.iterrows():
            steps = r.get("Steps", "")
            if pd.isna(steps):
                continue
            extra = {"Sport": "" if pd.isna(r.get("Sport")) else str(r.get("Sport")),
                     "Description": "" if pd.isna(r.get("Description")) else str(r.get("Description"))}
            cases.append({"name": f"{os.path.basename(path)}#{i}", "steps": str(steps),
                          "params": params, "row": extra})
    return cases


def main():
    cases = []
    for i, s in enumerate(EDGE_CASES):
        cases.append({"name": f"edge#{i}", "steps": s, "params": BASE_PARAMS, "row": None})
    for i, s in enumerate(NO_PARAM_CASES):
        cases.append({"name": f"noparams#{i}", "steps": s, "params": None, "row": None})
    cases.append({"name": "pct-no-hrmax", "steps": "interval: 5min @ HR_Z2", "params": PCT_NO_HRMAX, "row": None})
    for sport in ["Ciclismo", "bike", "Nuoto", "swimming", "Corsa", ""]:
        cases.append({"name": f"sport:{sport}", "steps": "interval: 5min", "params": [], "row": {"Sport": sport}})
    cases.append({"name": "prefix", "steps": "interval: 5min", "params": [], "row": {"Week": 3.0, "Session": "2"},
                  "prefix": True})
    cases.append({"name": "prefix-nodesc", "steps": "interval: 5min", "params": [],
                  "row": {"Description": None, "Week": None, "Session": 1}, "prefix": True})
    cases.extend(excel_cases())

    for c in cases:
        c["expected"] = run(c["steps"], c["params"], c["row"], c.get("prefix", False))

    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reference.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(cases, f, ensure_ascii=False, indent=1)
    ok = sum(1 for c in cases if "ok" in c["expected"])
    print(f"{len(cases)} casi ({ok} validi, {len(cases) - ok} con errore) -> {out}")


if __name__ == "__main__":
    main()
