"""
Le code humain — tableau de bord interactif sur la démographie mondiale.

Lancement :
    pip install -r requirements.txt
    python scripts/build_data.py     # une seule fois (ou après mise à jour des données brutes)
    python app.py                    # puis ouvrir http://127.0.0.1:5000
"""
from __future__ import annotations

import math
from functools import lru_cache

import numpy as np
import pandas as pd
from flask import Flask, abort, jsonify, render_template, request
from flask.json.provider import DefaultJSONProvider
import json

from core import data as D
from core import econometrics as EM

def _nan2none(o):
    if isinstance(o, float):
        return None if (math.isnan(o) or math.isinf(o)) else o
    if isinstance(o, dict):
        return {k: _nan2none(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_nan2none(v) for v in o]
    if isinstance(o, np.generic):
        return _nan2none(o.item())
    return o


class SafeJSON(DefaultJSONProvider):
    """JSON strict : NaN/Inf -> null (les navigateurs refusent NaN)."""
    def dumps(self, obj, **kw):
        return json.dumps(_nan2none(obj), ensure_ascii=False, separators=(",", ":"))


app = Flask(__name__)
app.json = SafeJSON(app)

LAST_OBS = 2023  # dernière année observée ; au-delà : projections


def clean(v):
    if v is None:
        return None
    try:
        if isinstance(v, (float, np.floating)) and (math.isnan(v) or math.isinf(v)):
            return None
    except TypeError:
        pass
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.floating):
        return float(v)
    return v


def codes_arg(default: str) -> list[str]:
    return [c.strip().upper() for c in request.args.get("codes", default).split(",") if c.strip()]


def check_var(v: str) -> str:
    if v not in D.panel().columns:
        abort(400, f"Variable inconnue : {v}")
    return v


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------
LANGS = ("fr", "en", "ar")


@app.route("/")
def index():
    lang = request.args.get("lang") or request.cookies.get("lang") or "en"
    lang = lang if lang in LANGS else "en"
    return render_template("index.html", lang=lang, rtl=(lang == "ar"))


# ---------------------------------------------------------------------------
# Métadonnées
# ---------------------------------------------------------------------------
@app.route("/api/meta")
def meta():
    c = D.countries()
    c = c[c.is_country == True]  # noqa: E712
    p = D.country_panel()
    have_pop = set(p.loc[p["pop"].notna(), "code"])
    lst = [dict(code=r.code, iso2=(r.iso2 if isinstance(r.iso2, str) else None), name=r.name_fr,
                name_en=r.name_en, region=r.region_fr, income=r.income_fr)
           for r in c.itertuples() if r.code in have_pop]
    lst.sort(key=lambda d: d["name"])
    regions = sorted(c.region_fr.dropna().unique().tolist())
    return jsonify(indicators=D.available_indicators(), countries=lst, regions=regions,
                   map_vars=[v for v in D.MAP_VARS if v in p.columns], last_obs=LAST_OBS,
                   models=[{k: m[k] for k in ("id", "chapter", "title", "question", "y", "xs", "fe",
                                                "focus", "years", "lag", "period")}
                           for m in D.STORY_MODELS])


# ---------------------------------------------------------------------------
# Prologue
# ---------------------------------------------------------------------------
@app.route("/api/kpis")
def kpis():
    p = D.panel()
    w = p[p.code == "WLD"].set_index("year")

    def at(var, y):
        try:
            return clean(w.loc[y, var])
        except KeyError:
            return None
    return jsonify(
        pop_2024=at("pop", 2024), pop_1950=at("pop", 1950), pop_2100=at("pop", 2100),
        peak_year=int(w["pop"].idxmax()), peak_pop=clean(w["pop"].max()),
        tfr_2023=at("tfr", 2023), tfr_1960=at("tfr", 1960),
        le_2023=at("life_exp", 2023), le_1950=at("life_exp", 1950),
        p65_2023=at("pop_65_pct", 2023), p65_2050=at("pop_65_pct", 2050),
        median_2023=at("median_age", 2023), median_1960=at("median_age", 1960),
    )


@lru_cache(maxsize=1)
def _world_regions():
    p = D.country_panel()
    d = p[p["pop"].notna()].groupby(["region_fr", "year"], as_index=False)["pop"].sum()
    out = {}
    for reg, g in d.groupby("region_fr"):
        out[reg] = [[int(y), float(v)] for y, v in zip(g.year, g["pop"])]
    w = D.panel()
    w = w[w.code == "WLD"][["year", "pop", "pop_growth"]].dropna(subset=["pop"])
    return dict(regions=out,
                world=[[int(y), float(v)] for y, v in zip(w.year, w["pop"])],
                growth=[[int(y), clean(v)] for y, v in zip(w.year, w.pop_growth)])


@app.route("/api/world")
def world():
    return jsonify(_world_regions())


# --- Figure 0.2 : course des régions + centre de population de la région n°1 ----------------
def _country_centroids():
    """Centre approximatif de chaque pays : centroïde (formule de l'aire) de son plus grand polygone."""
    import json as _json
    from pathlib import Path as _P
    g = _json.load(open(_P(__file__).parent / "static" / "geo" / "world.geo.json", encoding="utf-8"))
    out = {}
    for f in g["features"]:
        geom = f["geometry"]
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        best, best_a = None, -1
        for poly in polys:
            ring = poly[0]
            a = cx = cy = 0.0
            for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
                cr = x0 * y1 - x1 * y0
                a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr
            if abs(a) > best_a and a != 0:
                best_a, best = abs(a), (cx / (3 * a), cy / (3 * a))
        if best:
            out[f["properties"]["iso"]] = best
    return out


@app.route("/api/gravity")
def gravity():
    """Par année : population de chaque région et centre de population (moyenne pondérée des
    centres des pays, calculée sur la sphère) de chaque région."""
    cen = _country_centroids()
    p = D.country_panel()
    d = p[p["pop"].notna() & p.code.isin(cen.keys()) & p.region_fr.notna()][["code", "region_fr", "year", "pop"]].copy()
    lon = np.radians(d.code.map(lambda c: cen[c][0]).astype(float))
    lat = np.radians(d.code.map(lambda c: cen[c][1]).astype(float))
    d["x"] = np.cos(lat) * np.cos(lon) * d["pop"]
    d["y"] = np.cos(lat) * np.sin(lon) * d["pop"]
    d["z"] = np.sin(lat) * d["pop"]
    g = d.groupby(["year", "region_fr"], as_index=False)[["pop", "x", "y", "z"]].sum()
    g["lon"] = np.degrees(np.arctan2(g.y, g.x))
    g["lat"] = np.degrees(np.arctan2(g.z, np.hypot(g.x, g.y)))
    years = {}
    for y, gy in g.groupby("year"):
        years[int(y)] = {r.region_fr: [float(r.pop), round(float(r.lon), 2), round(float(r.lat), 2)] for r in gy.itertuples()}
    return jsonify(years=years)


@app.route("/api/map")
def map_data():
    var = check_var(request.args.get("var", "tfr"))
    year = int(request.args.get("year", 2023))
    p = D.country_panel()
    d = p[(p.year == year) & p[var].notna()]
    allv = p[var].dropna()
    lo, hi = np.nanpercentile(allv, 2), np.nanpercentile(allv, 98)
    yrs = sorted(p.loc[p[var].notna(), "year"].unique().tolist())
    return jsonify(var=var, year=year, years=[int(y) for y in yrs],
                   domain=[clean(lo), clean(hi)],
                   values=[dict(code=r.code, name=r.name_fr, value=clean(getattr(r, var)))
                           for r in d.itertuples()])


@app.route("/api/series")
def series():
    var = check_var(request.args.get("var", "pop"))
    codes = codes_arg("FRA,JPN")
    y0 = int(request.args.get("from", 1950))
    y1 = int(request.args.get("to", 2100))
    p = D.panel()
    d = p[p.code.isin(codes) & (p.year >= y0) & (p.year <= y1) & p[var].notna()]
    names = dict(zip(D.countries().code, D.countries().name_fr))
    return jsonify(var=var, series=[dict(code=c, name=names.get(c, c),
                                         data=[[int(y), clean(v)] for y, v in
                                               zip(d[d.code == c].year, d[d.code == c][var])])
                                    for c in codes])


# ---------------------------------------------------------------------------
# Nuages de points (Rosling) et liens bivariés
# ---------------------------------------------------------------------------
@app.route("/api/bubbles")
def bubbles():
    x = check_var(request.args.get("x", "gdp_pc"))
    y = check_var(request.args.get("y", "life_exp"))
    p = D.country_panel()
    d = p[p[x].notna() & p[y].notna() & p["pop"].notna()]
    frames = {}
    for yr, g in d.groupby("year"):
        if len(g) < 30:
            continue
        frames[int(yr)] = [[clean(a), clean(b), clean(c), code, name, reg]
                           for a, b, c, code, name, reg in
                           zip(g[x], g[y], g["pop"], g.code, g.name_fr, g.region_fr)]
    return jsonify(x=x, y=y, frames=frames,
                   xrange=[clean(d[x].quantile(0.005)), clean(d[x].quantile(0.995))],
                   yrange=[clean(d[y].min()), clean(d[y].max())])


def _ols_line(xv: np.ndarray, yv: np.ndarray, logx: bool, logy: bool = False):
    with np.errstate(divide="ignore", invalid="ignore"):
        xx = np.log(xv) if logx else xv
        yy = np.log(yv) if logy else yv
    ok = np.isfinite(xx) & np.isfinite(yy)
    xx, yy = xx[ok], yy[ok]
    if len(xx) < 8:
        return None
    b, a = np.polyfit(xx, yy, 1)
    r = np.corrcoef(xx, yy)[0, 1]
    n = len(xx)
    resid = yy - (a + b * xx)
    se = math.sqrt((resid @ resid) / (n - 2) / ((xx - xx.mean()) ** 2).sum())
    t = b / se if se else float("nan")
    from scipy import stats
    pval = 2 * stats.t.sf(abs(t), n - 2)
    grid = np.linspace(xx.min(), xx.max(), 40)
    line = [[float(math.exp(g) if logx else g), float(math.exp(a + b * g) if logy else a + b * g)]
            for g in grid]
    return dict(slope=float(b), intercept=float(a), r=float(r), r2=float(r * r), n=int(n),
                p=float(pval), line=line)


@app.route("/api/scatter")
def scatter():
    x = check_var(request.args.get("x", "tert_edu_gdp"))
    y = check_var(request.args.get("y", "tfr"))
    year = request.args.get("year")
    logx = request.args.get("logx", "0") == "1"
    logy = request.args.get("logy", "0") == "1"
    p = D.country_panel()
    d = p[p[x].notna() & p[y].notna()]
    if year:
        year = int(year)
        # dernière valeur disponible dans une fenêtre de 5 ans autour de l'année
        d = d[(d.year <= year) & (d.year >= year - 4)].sort_values("year").groupby("code").tail(1)
    fit = _ols_line(d[x].to_numpy(float), d[y].to_numpy(float), logx, logy)
    pts = [dict(code=r.code, name=r.name_fr, region=r.region_fr, x=clean(getattr(r, x)),
                y=clean(getattr(r, y)), pop=clean(r.pop), year=int(r.year)) for r in d.itertuples()]
    return jsonify(x=x, y=y, year=year, points=pts, fit=fit)


# ---------------------------------------------------------------------------
# Chapitre 1 – causes de décès
# ---------------------------------------------------------------------------
@app.route("/api/causes/groups")
def causes_groups():
    """Part des trois grands groupes de causes, par groupe de revenu et année."""
    c = D.causes()
    c = c[(c.age == "All ages") & (c.sex == "Persons") & (c.level == 1)]
    inc = D.countries().set_index("code")["income_fr"]
    c = c.assign(income=c.code.map(inc)).dropna(subset=["income"])
    g = c.groupby(["income", "year", "cause_fr"], as_index=False)["v"].sum()
    w = c.groupby(["year", "cause_fr"], as_index=False)["v"].sum().assign(income="Monde")
    g = pd.concat([w, g])
    g["share"] = g["v"] / g.groupby(["income", "year"])["v"].transform("sum") * 100
    out = {}
    for inc_, gi in g.groupby("income"):
        out[inc_] = {cause: [[int(y), float(s)] for y, s in zip(gc.year, gc.share)]
                     for cause, gc in gi.groupby("cause_fr")}
    return jsonify(groups=out, years=sorted(int(y) for y in g.year.unique()))


@app.route("/api/causes/country")
def causes_country():
    code = request.args.get("code", "FRA").upper()
    year = int(request.args.get("year", 2023))
    c = D.causes()
    c = c[(c.code == code) & (c.year == year)]
    if c.empty:
        abort(404)
    allp = c[(c.age == "All ages") & (c.sex == "Persons")]
    pop = allp.loc[allp.cause_key == "population", "v"].sum()
    tree = []
    for grp, g in allp[allp.level == 2].groupby("group_fr"):
        tree.append(dict(name=grp, children=[dict(name=r.cause_fr, value=round(r.v * 1000))
                                              for r in g.itertuples() if r.v > 0]))
    # profil par âge
    ages = ["0-4", "5-14", "15-29", "30-49", "50-59", "60-69", "70+"]
    lv1 = c[(c.sex == "Persons") & (c.level == 1) & c.age.isin(ages)]
    popa = c[(c.sex == "Persons") & (c.cause_key == "population") & c.age.isin(ages)].set_index("age")["v"]
    by_age = {}
    for grp, g in lv1.groupby("cause_fr"):
        s = g.set_index("age")["v"]
        by_age[grp] = [clean(s.get(a, 0) * 1000) for a in ages]
    rate = {grp: [clean(by_age[grp][i] / (popa.get(a, np.nan) * 1000) * 1e5) for i, a in enumerate(ages)]
            for grp in by_age}
    total = allp.loc[allp.cause_key == "all", "v"].sum() * 1000
    return jsonify(code=code, year=year, tree=tree, ages=ages, by_age=by_age, rate_by_age=rate,
                   total_deaths=clean(total), population=clean(pop * 1000))


# ---------------------------------------------------------------------------
# Chapitre 2 – structure par âge
# ---------------------------------------------------------------------------
@app.route("/api/pyramid")
def pyramid():
    codes = codes_arg("JPN,NER")[:2]
    p = D.pyramids()
    out = {}
    for c in codes:
        d = p[p.code == c]
        frames = {}
        for yr, g in d.groupby("year"):
            tot = (g.male.sum() + g.female.sum())
            frames[int(yr)] = dict(male=[round(v / tot * 100, 3) for v in g.male],
                                   female=[round(v / tot * 100, 3) for v in g.female],
                                   total=float(tot))
        out[c] = frames
    labels = p[p.code == codes[0]].drop_duplicates("order").sort_values("order").age_label.tolist()
    names = dict(zip(D.countries().code, D.countries().name_fr))
    return jsonify(labels=labels, data=out, names={c: names.get(c, c) for c in codes})


@lru_cache(maxsize=1)
def _crossover():
    p = D.country_panel()
    d = p[p.pop_65_pct.notna() & p.pop_0014_pct.notna() & (p["pop"] > 1e6)]
    rows = []
    for code, g in d.groupby("code"):
        g = g.sort_values("year")
        hit = g[g.pop_65_pct >= g.pop_0014_pct]
        rows.append(dict(code=code, name=g.name_fr.iloc[0], region=g.region_fr.iloc[0],
                         year=int(hit.year.iloc[0]) if len(hit) else None,
                         p65_2023=clean(g.loc[g.year == 2023, "pop_65_pct"].max())))
    return rows


@app.route("/api/crossover")
def crossover():
    return jsonify(rows=_crossover())


@app.route("/api/aging_index")
def aging_index():
    """65+ pour 100 moins de 15 ans, par région (pondéré par la population)."""
    p = D.country_panel()
    d = p[p.pop_65_pct.notna() & p.pop_0014_pct.notna() & p["pop"].notna()].copy()
    d["n65"] = d.pop_65_pct * d["pop"]
    d["n014"] = d.pop_0014_pct * d["pop"]
    g = d.groupby(["region_fr", "year"], as_index=False)[["n65", "n014"]].sum()
    g["idx"] = g.n65 / g.n014 * 100
    w = d.groupby("year", as_index=False)[["n65", "n014"]].sum()
    out = {reg: [[int(y), float(v)] for y, v in zip(gg.year, gg.idx)] for reg, gg in g.groupby("region_fr")}
    out["Monde"] = [[int(y), float(a / b * 100)] for y, a, b in zip(w.year, w.n65, w.n014)]
    return jsonify(series=out)


@app.route("/api/europe")
def europe():
    p = D.panel()
    d = p[p.ltc_gdp.notna() & p.pop65_eu.notna() & (p.code.str.len() == 3)]
    names = dict(zip(D.countries().code, D.countries().name_fr))
    traj = {c: [[clean(a), clean(b), int(y)] for a, b, y in zip(g.pop65_eu, g.ltc_gdp, g.year)]
            for c, g in d.groupby("code")}
    last = d.sort_values("year").groupby("code").tail(1)
    fit = _ols_line(last.pop65_eu.to_numpy(float), last.ltc_gdp.to_numpy(float), False)
    return jsonify(traj=traj, names={c: names.get(c, c) for c in traj}, fit=fit,
                   last=[dict(code=r.code, name=names.get(r.code, r.code), x=r.pop65_eu, y=r.ltc_gdp,
                              year=int(r.year)) for r in last.itertuples()])


# ---------------------------------------------------------------------------
# Chapitre 3 – dividende, puissance, migrations
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def _windows():
    """Fenêtre démographique (définition ONU) : < 30 % de moins de 15 ans ET < 15 % de 65+."""
    p = D.country_panel()
    d = p[p.pop_0014_pct.notna() & p.pop_65_pct.notna() & (p.year <= 2050)]
    big = p[(p.year == 2023) & (p["pop"] > 30e6)].code
    rows = []
    for code, g in d[d.code.isin(big)].groupby("code"):
        g = g.sort_values("year")
        inw = (g.pop_0014_pct < 30) & (g.pop_65_pct < 15)
        yrs = g.year[inw].tolist()
        peak = g.loc[g.pop_1564_pct.idxmax()]
        rows.append(dict(code=code, name=g.name_fr.iloc[0], region=g.region_fr.iloc[0],
                         start=int(yrs[0]) if yrs else None, end=int(yrs[-1]) if yrs else None,
                         open_end=bool(yrs and yrs[-1] >= 2050),
                         peak_year=int(peak.year), peak_share=float(peak.pop_1564_pct)))
    rows.sort(key=lambda r: (r["start"] is None, r["start"] or 9999))
    return rows


@app.route("/api/windows")
def windows():
    return jsonify(rows=_windows())


# --- Figure 3.3 : « l'escalier » — taille de la population active vs armées et science -------
@app.route("/api/size_power")
def size_power():
    """Pays ayant les trois indicateurs (dernière valeur disponible à 5 ans près) : rangés en
    5 groupes de même effectif selon la population de 15-64 ans ; médianes par groupe et
    corrélations de rang de Spearman avec la population de 15-64 ans."""
    year = int(request.args.get("year", 2023))
    p = D.country_panel()
    vals = {}
    for var in ("pop_1564", "armed_forces", "publications"):
        d = p[(p.year <= year) & (p.year >= year - 5) & p[var].notna() & (p[var] > 0)]
        vals[var] = d.sort_values("year").groupby("code").tail(1).set_index("code")[var]
    df = pd.concat(vals, axis=1, join="inner").dropna()
    names = p.drop_duplicates("code").set_index("code")["name_fr"]
    df = df.sort_values("pop_1564")
    n = len(df)
    df["q"] = [min(4, int(i * 5 / n)) for i in range(n)]
    groups = []
    for q, g in df.groupby("q"):
        groups.append(dict(q=int(q), n=int(len(g)), pop_min=float(g.pop_1564.min()), pop_max=float(g.pop_1564.max()),
                           army=float(g.armed_forces.median()), pubs=float(g.publications.median())))
    rho = {v: float(df["pop_1564"].rank().corr(df[v].rank())) for v in ("armed_forces", "publications")}
    rows = [dict(code=c, name=str(names.get(c, c)), q=int(r.q), pop=float(r.pop_1564), army=float(r.armed_forces), pubs=float(r.publications))
            for c, r in df.iterrows()]
    return jsonify(year=year, n=n, groups=groups, rho=rho, rows=rows)


@app.route("/api/treemap_workforce")
def treemap_workforce():
    year = int(request.args.get("year", 2023))
    var = request.args.get("var", "pop_1564")
    if var not in ("pop_1564", "armed_forces", "pop_2044", "publications"):
        abort(400)
    p = D.country_panel()
    d = p[(p.year <= year) & p[var].notna()]
    d = d[d.year >= year - 5].sort_values("year").groupby("code").tail(1)
    tree = []
    for reg, g in d.groupby("region_fr"):
        tree.append(dict(name=reg, children=[dict(name=r.name_fr, value=float(getattr(r, var)), code=r.code)
                                             for r in g.itertuples() if getattr(r, var) > 0]))
    return jsonify(year=year, var=var, tree=tree, total=float(d[var].sum()))


@app.route("/api/migration")
def migration():
    year = int(request.args.get("year", 2023))
    p = D.country_panel()
    d = p[(p.year == year) & p.net_mig_rate.notna() & (p["pop"] > 1e6)]
    d = d.sort_values("net_migration")
    pick = pd.concat([d.head(10), d.tail(10)])
    return jsonify(year=year, bars=[dict(code=r.code, name=r.name_fr, net=clean(r.net_migration),
                                         rate=clean(r.net_mig_rate)) for r in pick.itertuples()])


# ---------------------------------------------------------------------------
# Chapitre 4 – laboratoire économétrique
# ---------------------------------------------------------------------------
SPECS = [("none", 1, 0, "MCO groupés"), ("time", 1, 0, "EF années"), ("entity", 1, 0, "EF pays"),
         ("twoway", 1, 0, "EF pays + années"), ("entity", 5, 0, "EF pays, périodes 5 ans"),
         ("twoway", 5, 0, "EF doubles, périodes 5 ans"), ("entity", 1, 5, "EF pays, retard 5 ans")]


def _subset(years):
    p = D.country_panel()
    return p[(p.year >= years[0]) & (p.year <= years[1])]


def _robustness(y, xs, focus, years):
    d = _subset(years)
    out = []
    for fe, per, lag, label in SPECS:
        r = EM.fit(d, y, xs, fe=fe, period=per, lag=lag, focus=focus)
        if "error" in r:
            out.append(dict(spec=label, error=r["error"]))
            continue
        c = next(c for c in r["coefs"] if c["var"] == focus)
        out.append(dict(spec=label, coef=c["coef"], lo=c["lo"], hi=c["hi"], p=c["p"], n=r["n"]))
    return out


def _verdict(rob, sign):
    ok = [r for r in rob if "coef" in r]
    hits = sum(1 for r in ok if r["p"] < 0.1 and np.sign(r["coef"]) == sign)
    contra = sum(1 for r in ok if r["p"] < 0.1 and np.sign(r["coef"]) == -sign)
    if hits >= 5 and contra == 0:
        lab = "Robuste"
    elif hits >= 3:
        lab = "Modéré"
    else:
        lab = "Fragile"
    return dict(label=lab, hits=hits, total=len(ok), contra=contra)


@lru_cache(maxsize=1)
def _story_results():
    res = []
    for m in D.STORY_MODELS:
        d = _subset(m["years"])
        r = EM.fit(d, m["y"], m["xs"], fe=m["fe"], lag=m["lag"], period=m["period"], focus=m["focus"])
        rob = _robustness(m["y"], m["xs"], m["focus"], tuple(m["years"]))
        coef = next(c for c in r["coefs"] if c["var"] == m["focus"])
        res.append(dict(id=m["id"], title=m["title"], question=m["question"], chapter=m["chapter"],
                        y=m["y"], focus=m["focus"], coef=coef, r2=r["r2"], n=r["n"],
                        groups=r["groups"], robustness=rob, verdict=_verdict(rob, np.sign(coef["coef"])),
                        spec=dict(fe=m["fe"], period=m["period"], lag=m["lag"], years=m["years"],
                                  xs=m["xs"])))
    return res


@app.route("/api/story_models")
def story_models():
    return jsonify(models=_story_results())


@app.route("/api/model", methods=["POST"])
def model():
    q = request.get_json(force=True)
    y = check_var(q.get("y"))
    xs = [check_var(x) for x in q.get("xs", []) if x != y]
    if not xs:
        return jsonify(error="no_x"), 422
    fe = q.get("fe", "entity")
    if fe not in ("none", "entity", "time", "twoway"):
        abort(400)
    years = q.get("years", [1990, 2023])
    focus = q.get("focus") if q.get("focus") in xs else xs[0]
    d = _subset(years)
    r = EM.fit(d, y, xs, fe=fe, lag=int(q.get("lag", 0)), period=int(q.get("period", 1)), focus=focus)
    if "error" in r:
        return jsonify(r), 422
    names = dict(zip(D.countries().code, D.countries().name_fr))
    for pt in r["partial"]:
        pt["name"] = names.get(pt["code"], pt["code"])
    r["robustness"] = _robustness(y, xs, focus, tuple(years))
    c = next(c for c in r["coefs"] if c["var"] == focus)
    r["verdict"] = _verdict(r["robustness"], np.sign(c["coef"]))
    return jsonify(r)


# ---------------------------------------------------------------------------
# Synthèse – profil pays
# ---------------------------------------------------------------------------
PROFILE_VARS = ["health_exp_gdp", "life_exp", "imr", "tfr", "median_age", "pop_65_pct",
                "dep_old", "pop_1564_pct", "gdp_pc", "researchers_pm", "armed_per_1000", "net_mig_rate"]


@lru_cache(maxsize=1)
def _profile_base():
    p = D.country_panel()
    out = {}
    for v in PROFILE_VARS:
        d = p[(p.year <= LAST_OBS) & (p.year >= LAST_OBS - 8) & p[v].notna()]
        d = d.sort_values("year").groupby("code").tail(1)
        out[v] = d[["code", "name_fr", "year", v]].rename(columns={v: "value"})
    return out


@app.route("/api/profile")
def profile():
    code = request.args.get("code", "FRA").upper()
    base = _profile_base()
    rows = []
    for v, d in base.items():
        vals = d.value.to_numpy()
        me = d[d.code == code]
        val = float(me.value.iloc[0]) if len(me) else None
        pct = float((vals < val).mean() * 100) if val is not None else None
        rows.append(dict(var=v, value=val, year=int(me.year.iloc[0]) if len(me) else None, pct=pct,
                         median=float(np.median(vals)),
                         all=[[clean(x), c] for x, c in zip(d.value, d.code)]))
    return jsonify(code=code, rows=rows)


if __name__ == "__main__":
    import os
    D.panel()  # préchargement
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=False)
