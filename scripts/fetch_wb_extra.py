"""
Télécharge des indicateurs complémentaires depuis l'API officielle de la Banque mondiale
et les enregistre dans data/raw/wb_extra.csv. Relancer ensuite scripts/build_data.py.

    python scripts/fetch_wb_extra.py
    python scripts/build_data.py

Les nouveaux indicateurs apparaissent automatiquement dans la figure 1.6 et le laboratoire.
"""
from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "raw" / "wb_extra.csv"

SERIES = {
    "SE.TER.ENRR.FE": "tert_enrol_f",       # Scolarisation supérieure, femmes (% brut)
    "SE.SEC.ENRR.FE": "sec_enrol_f",        # Scolarisation secondaire, filles (% brut)
    "SL.TLF.CACT.FE.ZS": "flfp",            # Participation des femmes au marché du travail (% 15+)
    "MS.MIL.XPND.GD.ZS": "mil_exp_gdp",     # Dépenses militaires (% du PIB)
}
API = "https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&per_page=20000&date=1960:2025"


def fetch(code: str) -> pd.DataFrame:
    rows, page = [], 1
    while True:
        url = API.format(code=code) + f"&page={page}"
        with urllib.request.urlopen(url, timeout=60) as r:
            meta, data = json.loads(r.read().decode("utf-8"))
        for d in data or []:
            if d["value"] is not None and d.get("countryiso3code"):
                rows.append((d["countryiso3code"], int(d["date"]), float(d["value"])))
        if page >= meta["pages"]:
            break
        page += 1
        time.sleep(0.3)
    return pd.DataFrame(rows, columns=["code", "year", SERIES[code]])


def main() -> None:
    out = None
    for code, col in SERIES.items():
        print(f"→ {code} ({col})", flush=True)
        df = fetch(code)
        out = df if out is None else out.merge(df, on=["code", "year"], how="outer")
    out.sort_values(["code", "year"]).to_csv(OUT, index=False)
    print(f"✔ {len(out)} lignes écrites dans {OUT}")


if __name__ == "__main__":
    main()
