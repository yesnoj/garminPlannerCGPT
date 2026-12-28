"""
Crea web/sito/download/garmin-planner-estensione.zip con i file di questa cartella
(quello che si scarica dalla scheda Garmin Connect del sito).

    python3 web/estensione/crea_zip.py          # rigenera lo zip
    python3 web/estensione/crea_zip.py --check  # controlla che lo zip sia aggiornato (usato da npm test)
"""
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ZIP = HERE.parent / "sito" / "download" / "garmin-planner-estensione.zip"
FOLDER = "garmin-planner-estensione"
FILES = ["manifest.json", "background.js", "bridge.js", "icon16.png", "icon48.png", "icon128.png"]


def wanted():
    return {f"{FOLDER}/{name}": (HERE / name).read_bytes() for name in FILES}


def check() -> bool:
    if not ZIP.exists():
        return False
    with zipfile.ZipFile(ZIP) as z:
        have = {n: z.read(n) for n in z.namelist() if not n.endswith("/")}
    return have == wanted()


if __name__ == "__main__":
    if "--check" in sys.argv:
        if not check():
            sys.exit("Lo zip dell'estensione non è aggiornato: lancia  python3 web/estensione/crea_zip.py")
        print("zip dell'estensione aggiornato")
        sys.exit(0)
    ZIP.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in wanted().items():
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data)
    print(f"scritto {ZIP}")
