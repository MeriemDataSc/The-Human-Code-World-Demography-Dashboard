"""
Construit les jeux de données harmonisés (pays x année) à partir des fichiers bruts
du dossier data/raw. À relancer chaque fois qu'un fichier brut est remplacé.

    python scripts/build_data.py

Sorties (data/processed/) :
  - countries.csv     : code ISO3, nom FR/EN, région, groupe de revenu
  - panel.csv.gz      : panel pays-année de tous les indicateurs (1950-2100)
  - pyramids.csv.gz   : population par groupe d'âge quinquennal et sexe (1960-2050)
  - causes.csv.gz     : décès par cause, âge et sexe (OMS, GHE 2023)
  - europe.csv        : dépenses de soins de longue durée et part des 65+ (Eurostat)
"""
from __future__ import annotations

import re
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"
OUT.mkdir(parents=True, exist_ok=True)


def log(msg: str) -> None:
    print(f"[build] {msg}", flush=True)


# --------------------------------------------------------------------------
# Lecteurs génériques
# --------------------------------------------------------------------------
def read_wide_wb(fname: str, value: str) -> pd.DataFrame:
    """Format Banque mondiale : Country Name | Country Code | 1960 ... 2025."""
    df = pd.read_excel(RAW / fname)
    df = df.rename(columns={"Country Code": "code"}).drop(columns=["Country Name"])
    long = df.melt(id_vars="code", var_name="year", value_name=value)
    long["year"] = pd.to_numeric(long["year"], errors="coerce")
    long = long.dropna(subset=["year", value])
    long["year"] = long["year"].astype(int)
    return long


def read_long(fname: str, col: str, value: str) -> pd.DataFrame:
    df = pd.read_excel(RAW / fname)
    df = df.rename(columns={"country_code": "code", col: value})[["code", "year", value]]
    return df.dropna(subset=["code", value])


# --------------------------------------------------------------------------
# 1. Référentiel pays (Banque mondiale, feuille Country du fichier PEP)
# --------------------------------------------------------------------------
log("lecture du fichier Population-Estimates (peut prendre ~20 s)")
pep_path = RAW / "Population-EstimatesEXCEL.xlsx"
pep = pd.read_excel(pep_path, sheet_name="Data")
ctry = pd.read_excel(pep_path, sheet_name="Country")

ctry = ctry.rename(columns={"Country Code": "code", "Table Name": "name_en",
                            "Region": "region", "Income Group": "income", "2-alpha code": "iso2"})
ctry = ctry[["code", "iso2", "name_en", "region", "income"]]
ctry["is_country"] = ctry["region"].notna()

REGION_FR = {
    "East Asia & Pacific": "Asie de l'Est & Pacifique",
    "Europe & Central Asia": "Europe & Asie centrale",
    "Latin America & Caribbean": "Amérique latine & Caraïbes",
    "Middle East & North Africa": "Moyen-Orient & Afrique du Nord",
    "Middle East, North Africa, Afghanistan & Pakistan": "Moyen-Orient & Afrique du Nord",
    "North America": "Amérique du Nord",
    "South Asia": "Asie du Sud",
    "Sub-Saharan Africa": "Afrique subsaharienne",
}
INCOME_FR = {
    "High income": "Revenu élevé",
    "Upper middle income": "Revenu intermédiaire sup.",
    "Lower middle income": "Revenu intermédiaire inf.",
    "Low income": "Faible revenu",
}
ctry["region_fr"] = ctry["region"].map(REGION_FR).fillna(ctry["region"])
ctry["income_fr"] = ctry["income"].map(INCOME_FR).fillna(ctry["income"])

# Noms français des pays les plus cités (le reste garde le nom anglais)
NAME_FR = {
    "FRA": "France", "DEU": "Allemagne", "JPN": "Japon", "NER": "Niger", "CHN": "Chine",
    "IND": "Inde", "USA": "États-Unis", "GBR": "Royaume-Uni", "ITA": "Italie",
    "ESP": "Espagne", "KOR": "Corée du Sud", "PRK": "Corée du Nord", "EGY": "Égypte",
    "NGA": "Nigéria", "BRA": "Brésil", "RUS": "Russie", "MAR": "Maroc", "DZA": "Algérie",
    "TUN": "Tunisie", "CAN": "Canada", "MEX": "Mexique", "IDN": "Indonésie",
    "PAK": "Pakistan", "BGD": "Bangladesh", "ETH": "Éthiopie", "COD": "RD Congo",
    "ZAF": "Afrique du Sud", "SAU": "Arabie saoudite", "TUR": "Turquie", "IRN": "Iran",
    "ISR": "Israël", "SWE": "Suède", "NOR": "Norvège", "FIN": "Finlande",
    "DNK": "Danemark", "NLD": "Pays-Bas", "BEL": "Belgique", "CHE": "Suisse",
    "AUT": "Autriche", "POL": "Pologne", "GRC": "Grèce", "PRT": "Portugal",
    "IRL": "Irlande", "AUS": "Australie", "NZL": "Nouvelle-Zélande", "ARG": "Argentine",
    "CHL": "Chili", "COL": "Colombie", "PER": "Pérou", "VNM": "Viêt Nam",
    "THA": "Thaïlande", "PHL": "Philippines", "MYS": "Malaisie", "SGP": "Singapour",
    "UKR": "Ukraine", "SEN": "Sénégal", "CIV": "Côte d'Ivoire", "CMR": "Cameroun",
    "KEN": "Kenya", "TCD": "Tchad", "MLI": "Mali", "SOM": "Somalie", "AFG": "Afghanistan",
    "HUN": "Hongrie", "CZE": "Tchéquie", "ROU": "Roumanie", "BGR": "Bulgarie",
    "HRV": "Croatie", "SVK": "Slovaquie", "SVN": "Slovénie", "LTU": "Lituanie",
    "LVA": "Lettonie", "EST": "Estonie", "LUX": "Luxembourg", "CYP": "Chypre",
    "MLT": "Malte", "ISL": "Islande", "ARE": "Émirats arabes unis", "QAT": "Qatar",
    "KWT": "Koweït", "IRQ": "Irak", "SYR": "Syrie", "JOR": "Jordanie", "LBN": "Liban",
    "YEM": "Yémen", "SDN": "Soudan", "AGO": "Angola", "TZA": "Tanzanie",
    "UGA": "Ouganda", "MOZ": "Mozambique", "MDG": "Madagascar", "BFA": "Burkina Faso",
    "GHA": "Ghana", "CUB": "Cuba", "VEN": "Venezuela", "BOL": "Bolivie", "KAZ": "Kazakhstan",
    "UZB": "Ouzbékistan", "MMR": "Myanmar", "NPL": "Népal", "LKA": "Sri Lanka",
    "WLD": "Monde",
}
ctry["name_fr"] = ctry["code"].map(NAME_FR).fillna(ctry["name_en"])
ctry.to_csv(OUT / "countries.csv", index=False)
COUNTRY_CODES = set(ctry.loc[ctry.is_country, "code"])
log(f"référentiel : {len(COUNTRY_CODES)} pays")

# --------------------------------------------------------------------------
# 2. Indicateurs PEP (Banque mondiale, estimations + projections 1960-2050)
# --------------------------------------------------------------------------
PEP_SERIES = {
    "SP.POP.TOTL": "pop_wb",
    "SP.POP.DPND": "dep_total",
    "SP.POP.DPND.OL": "dep_old",
    "SP.POP.DPND.YG": "dep_young",
    "SP.POP.0014.TO.ZS": "pop_0014_pct",
    "SP.POP.1564.TO.ZS": "pop_1564_pct",
    "SP.POP.65UP.TO.ZS": "pop_65_pct",
    "SP.POP.65UP.TO": "pop_65",
    "SP.POP.1564.TO": "pop_1564",
    "SM.POP.NETM": "net_migration",
    "SP.URB.TOTL.IN.ZS": "urban_pct",
    "SP.DYN.CBRT.IN": "cbr",
    "SP.DYN.CDRT.IN": "cdr",
    "SP.DYN.LE00.IN": "le_pep",
    "SP.DYN.LE00.FE.IN": "le_f",
    "SP.DYN.LE00.MA.IN": "le_m",
    "SP.DYN.TFRT.IN": "tfr_pep",
    "SH.DYN.MORT": "u5mr",
    "SP.DYN.AMRT.MA": "adult_mort_m",
    "SP.DYN.AMRT.FE": "adult_mort_f",
}
year_cols = [c for c in pep.columns if re.fullmatch(r"\d{4}", str(c))]
sub = pep[pep["Indicator Code"].isin(PEP_SERIES)]
sub = sub.melt(id_vars=["Country Code", "Indicator Code"], value_vars=year_cols,
               var_name="year", value_name="v").dropna(subset=["v"])
sub["year"] = sub["year"].astype(int)
sub["var"] = sub["Indicator Code"].map(PEP_SERIES)
pep_panel = sub.pivot_table(index=["Country Code", "year"], columns="var", values="v").reset_index()
pep_panel = pep_panel.rename(columns={"Country Code": "code"})
log(f"PEP : {pep_panel.shape}")

# Pyramides : groupes quinquennaux 0-4 ... 75-79, 80+
GROUPS = ["0004", "0509", "1014", "1519", "2024", "2529", "3034", "3539", "4044", "4549",
          "5054", "5559", "6064", "6569", "7074", "7579", "80UP"]
codes = {}
for g in GROUPS:
    for sx, lab in (("MA", "male"), ("FE", "female")):
        codes[f"SP.POP.{g}.{sx}"] = (g, lab)
pyr = pep[pep["Indicator Code"].isin(codes)]
pyr = pyr.melt(id_vars=["Country Code", "Indicator Code"], value_vars=year_cols,
               var_name="year", value_name="v").dropna(subset=["v"])
pyr["year"] = pyr["year"].astype(int)
pyr["group"] = pyr["Indicator Code"].map(lambda c: codes[c][0])
pyr["sex"] = pyr["Indicator Code"].map(lambda c: codes[c][1])
pyr = pyr.pivot_table(index=["Country Code", "year", "group"], columns="sex", values="v").reset_index()
pyr = pyr.rename(columns={"Country Code": "code"})
pyr["age_label"] = pyr["group"].map(lambda g: "80+" if g == "80UP" else f"{int(g[:2])}-{int(g[2:])}")
pyr["order"] = pyr["group"].map({g: i for i, g in enumerate(GROUPS)})
pyr = pyr.sort_values(["code", "year", "order"])
pyr[["code", "year", "order", "age_label", "male", "female"]].to_csv(
    OUT / "pyramids.csv.gz", index=False, float_format="%.0f")
log(f"pyramides : {len(pyr)} lignes")

# Âge médian interpolé à partir de la pyramide
def median_age(g: pd.DataFrame) -> float:
    tot = (g["male"] + g["female"]).to_numpy()
    if tot.sum() <= 0:
        return np.nan
    cum = np.cumsum(tot) / tot.sum()
    i = int(np.searchsorted(cum, 0.5))
    lo = i * 5
    prev = cum[i - 1] if i > 0 else 0.0
    width = 5 if i < 16 else 15
    return lo + width * (0.5 - prev) / max(cum[i] - prev, 1e-9)

med = pyr.groupby(["code", "year"]).apply(median_age).rename("median_age").reset_index()

# --------------------------------------------------------------------------
# 3. Fichiers thématiques fournis
# --------------------------------------------------------------------------
parts = [
    read_long("population dans le monde et pojection a partir de 2024.xlsx", "population", "pop"),
    read_long("croissance de la population dans le monde_cleaned.xlsx", "population_growth_rate", "pop_growth"),
    read_long("espérance de vie dans le monde_cleaned.xlsx", "life_expectancy", "life_exp"),
    read_long("Mortality_infantile_clean.xlsx", "infant_mortality_rate", "imr"),
    read_long("dépenses publiques enseignement supérieur dans le monde_cleaned.xlsx",
              "tertiary_education_spending_pct_gdp", "tert_edu_gdp"),
    read_long("PIB par habitant dans le monde.xlsx", "gdp_per_capita", "gdp_pc"),
    read_long("Population_20_44_ans_clean.xlsx", "population_20_44", "pop_2044"),
    read_wide_wb("taux de fecondité ds le monde_cleaned.xlsx", "tfr"),
    read_wide_wb("dépenses de santé en _ du PIB dans le monde_cleaned.xlsx", "health_exp_gdp"),
    read_wide_wb("dépenses éducation en _ des dépenses publiques dans le monde_cleaned.xlsx", "edu_exp_pub"),
    read_wide_wb("dépenses en recherche et développement en _ du PIB dans le monde.xlsx", "rd_gdp"),
    read_wide_wb("nombre de chercheurs dans le monde.xlsx", "researchers_pm"),
    read_wide_wb("publications scientifiques dans le monde.xlsx", "publications"),
    read_wide_wb("personnel des forces armées dans le monde.xlsx", "armed_forces"),
]

# Indicateurs optionnels téléchargés via scripts/fetch_wb_extra.py
extra = RAW / "wb_extra.csv"
if extra.exists():
    ex = pd.read_csv(extra)
    for col in [c for c in ex.columns if c not in ("code", "year")]:
        parts.append(ex[["code", "year", col]].dropna())
    log(f"indicateurs complémentaires : {[c for c in ex.columns if c not in ('code', 'year')]}")

panel = pep_panel.merge(med, on=["code", "year"], how="outer")
for p in parts:
    p = p.groupby(["code", "year"], as_index=False).mean(numeric_only=True)
    panel = panel.merge(p, on=["code", "year"], how="outer")

# OWID -> codes BM pour le monde
panel.loc[panel.code == "OWID_WRL", "code"] = "WLD"
panel = panel.groupby(["code", "year"], as_index=False).first()

# Compléments : TFR/espérance de vie projetés (PEP) quand l'observé manque
panel["tfr"] = panel["tfr"].fillna(panel["tfr_pep"])
panel["life_exp"] = panel["life_exp"].fillna(panel["le_pep"])
panel["pop"] = panel["pop"].fillna(panel["pop_wb"])

# Variables dérivées
panel["log_gdp_pc"] = np.log(panel["gdp_pc"])
panel["armed_per_1000"] = panel["armed_forces"] / panel["pop"] * 1000
panel["pubs_per_million"] = panel["publications"] / panel["pop"] * 1e6
panel["net_mig_rate"] = panel["net_migration"] / panel["pop"] * 1000
panel["pop_2044_pct"] = panel["pop_2044"] / panel["pop"] * 100
panel["support_ratio"] = panel["pop_1564"] / panel["pop_65"]
panel = panel.sort_values(["code", "year"])
g = panel.groupby("code")
panel["gdp_pc_growth"] = g["gdp_pc"].pct_change() * 100
panel = panel[(panel.year >= 1950) & (panel.year <= 2100)]
panel = panel.drop(columns=["tfr_pep", "le_pep", "pop_wb"])
panel = panel[panel.code.str.len() == 3]
panel.to_csv(OUT / "panel.csv.gz", index=False, float_format="%.5g")
log(f"panel : {panel.shape} | {panel.code.nunique()} entités")

# --------------------------------------------------------------------------
# 4. Causes de décès (OMS - Global Health Estimates 2023)
# --------------------------------------------------------------------------
name_to_code = {n.lower(): c for n, c in zip(ctry.name_en, ctry.code)}
WHO_FIX = {
    "bolivia (plurinational state of)": "BOL", "côte d'ivoire": "CIV", "czechia": "CZE",
    "democratic people's republic of korea": "PRK", "democratic republic of the congo": "COD",
    "congo": "COG", "egypt": "EGY", "gambia": "GMB", "iran (islamic republic of)": "IRN",
    "kyrgyzstan": "KGZ", "lao people's democratic republic": "LAO",
    "micronesia (federated states of)": "FSM", "republic of korea": "KOR",
    "republic of moldova": "MDA", "russian federation": "RUS", "saint kitts and nevis": "KNA",
    "saint lucia": "LCA", "saint vincent and the grenadines": "VCT", "slovakia": "SVK",
    "syrian arab republic": "SYR", "türkiye": "TUR", "turkey": "TUR",
    "united kingdom of great britain and northern ireland": "GBR",
    "united republic of tanzania": "TZA", "united states of america": "USA",
    "venezuela (bolivarian republic of)": "VEN", "viet nam": "VNM", "yemen": "YEM",
    "bahamas": "BHS", "netherlands (kingdom of the)": "NLD", "netherlands": "NLD",
    "north macedonia": "MKD", "sao tome and principe": "STP", "somalia": "SOM",
    "state of palestine": "PSE", "occupied palestinian territory": "PSE",
    "occupied palestinian territory, including east jerusalem": "PSE",
    "brunei darussalam": "BRN", "cabo verde": "CPV", "eswatini": "SWZ",
    "timor-leste": "TLS", "west bank and gaza": "PSE", "curaçao": "CUW",
    "hong kong": "HKG", "china, hong kong sar": "HKG", "puerto rico": "PRI",
}


def who_code(name: str):
    k = str(name).strip().lower()
    return WHO_FIX.get(k) or name_to_code.get(k)


CAUSE_FR = {
    "Communicable, maternal, perinatal and nutritional conditions": "Transmissibles, maternelles, périnatales & nutritionnelles",
    "Infectious and parasitic diseases": "Maladies infectieuses & parasitaires",
    "Respiratory Infectious": "Infections respiratoires",
    "Maternal conditions": "Affections maternelles",
    "Neonatal conditions": "Affections néonatales",
    "Nutritional deficiencies": "Carences nutritionnelles",
    "Noncommunicable diseases": "Maladies non transmissibles",
    "Malignant neoplasms": "Cancers",
    "Other neoplasms": "Autres tumeurs",
    "Diabetes mellitus": "Diabète",
    "Endocrine, blood, immune disorders": "Troubles endocriniens, sanguins, immunitaires",
    "Mental and substance use disorders": "Troubles mentaux & addictions",
    "Neurological conditions": "Affections neurologiques",
    "Sense organ diseases": "Maladies des organes des sens",
    "Cardiovascular diseases": "Maladies cardiovasculaires",
    "Respiratory diseases": "Maladies respiratoires chroniques",
    "Digestive diseases": "Maladies digestives",
    "Genitourinary diseases": "Maladies génito-urinaires",
    "Skin diseases": "Maladies de la peau",
    "Musculoskeletal diseases": "Maladies musculo-squelettiques",
    "Congenital anomalies": "Anomalies congénitales",
    "Oral conditions": "Affections bucco-dentaires",
    "Sudden infant death syndrome": "Mort subite du nourrisson",
    "Injuries": "Traumatismes",
    "Unintentional injuries": "Traumatismes non intentionnels",
    "Intentional injuries": "Traumatismes intentionnels (violences, conflits)",
}

frames = []
unmatched = set()
for f in sorted(RAW.glob("deaths_bycountry_age_sex_*_clean.xlsx")):
    year = int(re.search(r"_(\d{4})_", f.name).group(1))
    xl = pd.ExcelFile(f)
    for sheet in xl.sheet_names:
        d = xl.parse(sheet)
        d.columns = ["sex", "lvl1", "lvl2", "cause"] + list(d.columns[4:])
        if sheet != "All ages":
            d = d[d.sex == "Persons"]
        # groupe principal (I, II, III) propagé vers les sous-causes
        d["group"] = None
        cur = None
        for i, r in d.iterrows():
            if isinstance(r.lvl1, str) and r.lvl1.strip():
                cur = r.cause
            if r.cause.startswith("Population") or r.cause.startswith("All Causes"):
                d.at[i, "group"] = None
            else:
                d.at[i, "group"] = cur
        d["level"] = np.where(d.lvl1.notna(), 1, np.where(d.lvl2.notna(), 2, 0))
        d["cause"] = d["cause"].astype(str).str.strip()
        d["cause_key"] = d["cause"].map(lambda c: "population" if c.startswith("Population")
                                        else "all" if c.startswith("All Causes") else c)
        long = d.melt(id_vars=["sex", "level", "group", "cause_key"],
                      value_vars=list(d.columns[4:-3]), var_name="country", value_name="v")
        long["code"] = long["country"].map(who_code)
        unmatched |= set(long.loc[long.code.isna(), "country"])
        long = long.dropna(subset=["code"])
        long["year"] = year
        long["age"] = sheet
        frames.append(long[["code", "year", "age", "sex", "level", "group", "cause_key", "v"]])
if unmatched:
    log(f"pays OMS non appariés : {sorted(unmatched)}")
causes = pd.concat(frames, ignore_index=True)
causes["cause_fr"] = causes["cause_key"].map(CAUSE_FR).fillna(causes["cause_key"])
causes["group_fr"] = causes["group"].map(CAUSE_FR)
causes = causes.drop_duplicates(["code", "year", "age", "sex", "cause_key"])
causes.to_csv(OUT / "causes.csv.gz", index=False, float_format="%.4f")
log(f"causes : {len(causes)} lignes, années {sorted(causes.year.unique())}")

# --------------------------------------------------------------------------
# 5. Europe : soins de longue durée (LTC) & part des 65+ (Eurostat)
# --------------------------------------------------------------------------
def eu_long(fname, value):
    d = pd.read_excel(RAW / fname)
    d = d.rename(columns={"country_code": "code"})
    d = d.melt(id_vars=["country", "code"], var_name="year", value_name=value)
    d["year"] = pd.to_numeric(d["year"], errors="coerce")
    return d.dropna(subset=["year"]).astype({"year": int})


ltc = eu_long("LTC_Europe_clean.xlsx", "ltc_gdp")
p65 = eu_long("Pop_eur_65_plus-percent_clean.xlsx", "pop65_eu")
eu = ltc.merge(p65.drop(columns="country"), on=["code", "year"], how="outer")
eu = eu.dropna(subset=["code"])
eu.to_csv(OUT / "europe.csv", index=False)
log(f"europe : {eu.shape}")
log("terminé ✔")
