"""Chargement des données harmonisées et métadonnées des indicateurs."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
PROC = ROOT / "data" / "processed"

SRC_WB = "Banque mondiale – WDI"
SRC_PEP = "Banque mondiale – Population Estimates & Projections"
SRC_UN = "ONU – World Population Prospects (via Our World in Data)"
SRC_WHO = "OMS – Global Health Estimates 2023"
SRC_EUROSTAT = "Eurostat"

# clé -> (libellé, unité, source, format, échelle de couleur conseillée)
INDICATORS: dict[str, dict] = {
    "pop":            dict(label="Population totale", unit="hab.", src=SRC_UN, fmt="big"),
    "pop_growth":     dict(label="Croissance démographique", unit="% / an", src=SRC_UN, fmt="1", div=True),
    "tfr":            dict(label="Indice de fécondité", unit="enfants / femme", src=SRC_WB, fmt="2"),
    "life_exp":       dict(label="Espérance de vie à la naissance", unit="ans", src=SRC_UN, fmt="1"),
    "imr":            dict(label="Mortalité infantile", unit="‰ naissances", src=SRC_WB, fmt="1", rev=True),
    "u5mr":           dict(label="Mortalité avant 5 ans", unit="‰", src=SRC_PEP, fmt="1", rev=True),
    "median_age":     dict(label="Âge médian", unit="ans", src="Calcul à partir des pyramides " + SRC_PEP, fmt="1"),
    "pop_65_pct":     dict(label="Part des 65 ans et plus", unit="%", src=SRC_PEP, fmt="1"),
    "pop_0014_pct":   dict(label="Part des moins de 15 ans", unit="%", src=SRC_PEP, fmt="1"),
    "pop_1564_pct":   dict(label="Part des 15-64 ans (âge actif)", unit="%", src=SRC_PEP, fmt="1"),
    "pop_2044_pct":   dict(label="Part des 20-44 ans", unit="%", src=SRC_WB, fmt="1"),
    "pop_2044":       dict(label="Population de 20-44 ans", unit="hab.", src=SRC_WB, fmt="big"),
    "dep_old":        dict(label="Ratio de dépendance des âgés", unit="65+ pour 100 actifs", src=SRC_PEP, fmt="1"),
    "dep_young":      dict(label="Ratio de dépendance des jeunes", unit="0-14 pour 100 actifs", src=SRC_PEP, fmt="1"),
    "dep_total":      dict(label="Ratio de dépendance total", unit="pour 100 actifs", src=SRC_PEP, fmt="1"),
    "support_ratio":  dict(label="Actifs par senior", unit="15-64 / 65+", src=SRC_PEP, fmt="1"),
    "net_mig_rate":   dict(label="Solde migratoire", unit="‰ hab.", src=SRC_PEP, fmt="1", div=True),
    "urban_pct":      dict(label="Population urbaine", unit="%", src=SRC_PEP, fmt="1"),
    "cbr":            dict(label="Taux brut de natalité", unit="‰", src=SRC_PEP, fmt="1"),
    "cdr":            dict(label="Taux brut de mortalité", unit="‰", src=SRC_PEP, fmt="1"),
    "gdp_pc":         dict(label="PIB par habitant (PPA)", unit="$ int. constants", src=SRC_WB, fmt="big"),
    "gdp_pc_growth":  dict(label="Croissance du PIB par habitant", unit="% / an", src=SRC_WB, fmt="1", div=True),
    "health_exp_gdp": dict(label="Dépenses de santé", unit="% du PIB", src=SRC_WB, fmt="1"),
    "edu_exp_pub":    dict(label="Dépenses d'éducation", unit="% des dépenses publiques", src=SRC_WB, fmt="1"),
    "tert_edu_gdp":   dict(label="Dépenses publiques d'enseignement supérieur", unit="% du PIB", src=SRC_WB, fmt="2"),
    "rd_gdp":         dict(label="Dépenses de R&D", unit="% du PIB", src=SRC_WB, fmt="2"),
    "researchers_pm": dict(label="Chercheurs", unit="par million d'hab.", src=SRC_WB, fmt="0"),
    "publications":   dict(label="Publications scientifiques", unit="articles", src=SRC_WB, fmt="big"),
    "pubs_per_million": dict(label="Publications scientifiques", unit="par million d'hab.", src=SRC_WB, fmt="0"),
    "armed_forces":   dict(label="Effectifs des forces armées", unit="personnes", src=SRC_WB, fmt="big"),
    "armed_per_1000": dict(label="Forces armées", unit="pour 1 000 hab.", src=SRC_WB, fmt="1"),
    "ltc_gdp":        dict(label="Soins de longue durée (Europe)", unit="% du PIB", src=SRC_EUROSTAT, fmt="2"),
    "pop65_eu":       dict(label="Part des 65+ (Eurostat)", unit="%", src=SRC_EUROSTAT, fmt="1"),
    # transformations pour l'économétrie
    "log_gdp_pc":     dict(label="log(PIB par habitant)", unit="log", src=SRC_WB, fmt="2"),
    "log_imr":        dict(label="log(mortalité infantile)", unit="log", src=SRC_WB, fmt="2"),
    "log_pop_2044":   dict(label="log(population 20-44 ans)", unit="log", src=SRC_WB, fmt="2"),
    "log_pop":        dict(label="log(population)", unit="log", src=SRC_UN, fmt="2"),
    "log_publications": dict(label="log(publications)", unit="log", src=SRC_WB, fmt="2"),
    "log_armed":      dict(label="log(forces armées)", unit="log", src=SRC_WB, fmt="2"),
    "wa_gap":         dict(label="Écart de croissance âge actif − population", unit="pts de %", src=SRC_PEP, fmt="2"),
    # indicateurs optionnels (scripts/fetch_wb_extra.py)
    "tert_enrol_f":   dict(label="Scolarisation supérieure des femmes", unit="% brut", src=SRC_WB, fmt="1"),
    "sec_enrol_f":    dict(label="Scolarisation secondaire des filles", unit="% brut", src=SRC_WB, fmt="1"),
    "flfp":           dict(label="Participation des femmes au marché du travail", unit="% 15+", src=SRC_WB, fmt="1"),
    "mil_exp_gdp":    dict(label="Dépenses militaires", unit="% du PIB", src=SRC_WB, fmt="2"),
}

# Variables affichées sur la carte
MAP_VARS = ["pop_growth", "tfr", "life_exp", "median_age", "pop_65_pct", "dep_old",
            "imr", "net_mig_rate", "health_exp_gdp", "gdp_pc", "armed_per_1000",
            "researchers_pm", "urban_pct"]

# Modèles « de l'histoire » : chaque maillon de la chaîne causale
STORY_MODELS = [
    dict(id="m1", chapter="01", title="Santé → Longévité",
         question="Les pays qui consacrent une part plus élevée de leur PIB à la santé gagnent-ils des années de vie, à richesse égale ?",
         y="life_exp", xs=["health_exp_gdp", "log_gdp_pc", "urban_pct"], fe="entity",
         focus="health_exp_gdp", years=[2000, 2022], lag=0, period=5),
    dict(id="m2", chapter="01", title="Survie & savoir → Fécondité",
         question="Quand les enfants survivent, les familles font-elles moins d'enfants ?",
         y="tfr", xs=["log_imr", "log_gdp_pc", "urban_pct"], fe="entity",
         focus="log_imr", years=[1960, 2023], lag=0, period=5),
    dict(id="m2b", chapter="01", title="Savoir → Fécondité",
         question="À richesse égale, investir dans l'enseignement supérieur fait-il baisser la fécondité ?",
         y="tfr", xs=["tert_edu_gdp", "log_gdp_pc"], fe="entity",
         focus="tert_edu_gdp", years=[1990, 2023], lag=0, period=5),
    dict(id="m3", chapter="03", title="Dividende démographique → Croissance",
         question="Les périodes où l'âge actif croît plus vite que la population sont-elles des périodes de croissance plus forte ?",
         y="gdp_pc_growth", xs=["wa_gap", "log_gdp_pc"], fe="entity",
         focus="wa_gap", years=[1990, 2023], lag=0, period=5),
    dict(id="m4", chapter="02", title="Vieillissement → Coût de la dépendance",
         question="En Europe, une hausse de la part des 65+ se traduit-elle par davantage de dépenses de soins de longue durée ?",
         y="ltc_gdp", xs=["pop65_eu"], fe="entity",
         focus="pop65_eu", years=[2014, 2022], lag=0, period=1),
    dict(id="m5", chapter="03", title="Masse critique → Production scientifique",
         question="À richesse et effort de R&D donnés, un vivier plus large de 20-44 ans produit-il plus de science ?",
         y="log_publications", xs=["log_pop_2044", "log_gdp_pc", "rd_gdp"], fe="time",
         focus="log_pop_2044", years=[2000, 2022], lag=0, period=1),
    dict(id="m6", chapter="03", title="Jeunesse → Armée",
         question="Les effectifs militaires suivent-ils la taille du vivier de jeunes adultes ?",
         y="log_armed", xs=["log_pop_2044", "log_gdp_pc"], fe="time",
         focus="log_pop_2044", years=[1990, 2020], lag=0, period=1),
]


@lru_cache(maxsize=1)
def countries() -> pd.DataFrame:
    c = pd.read_csv(PROC / "countries.csv", keep_default_na=False, na_values=[""])
    if "iso2" in c:
        c.loc[c.code == "NAM", "iso2"] = "NA"  # « NA » (Namibie) lu comme valeur manquante
    c["is_country"] = c["is_country"].astype(str) == "True"
    return c


@lru_cache(maxsize=1)
def panel() -> pd.DataFrame:
    p = pd.read_csv(PROC / "panel.csv.gz")
    eu = pd.read_csv(PROC / "europe.csv")[["code", "year", "ltc_gdp", "pop65_eu"]]
    p = p.merge(eu, on=["code", "year"], how="left")
    with np.errstate(divide="ignore", invalid="ignore"):
        p["log_imr"] = np.log(p["imr"])
        p["log_pop_2044"] = np.log(p["pop_2044"])
        p["log_pop"] = np.log(p["pop"])
        p["log_publications"] = np.log(p["publications"])
        p["log_armed"] = np.log(p["armed_forces"])
    p = p.sort_values(["code", "year"])
    g = p.groupby("code")
    p["wa_gap"] = (np.log(p["pop_1564"]) - g["pop_1564"].shift(1).pipe(np.log)
                   - (np.log(p["pop"]) - g["pop"].shift(1).pipe(np.log))) * 100
    p = p.replace([np.inf, -np.inf], np.nan)
    c = countries()[["code", "name_fr", "region_fr", "income_fr", "is_country"]]
    p = p.merge(c, on="code", how="left")
    return p


def country_panel() -> pd.DataFrame:
    p = panel()
    return p[p.is_country == True]  # noqa: E712


@lru_cache(maxsize=1)
def pyramids() -> pd.DataFrame:
    return pd.read_csv(PROC / "pyramids.csv.gz")


@lru_cache(maxsize=1)
def causes() -> pd.DataFrame:
    return pd.read_csv(PROC / "causes.csv.gz")


def available_indicators() -> dict:
    cols = set(panel().columns)
    return {k: v for k, v in INDICATORS.items() if k in cols}
