"""
Économétrie de panel minimaliste (numpy + scipy) :
  - MCO groupés (pooled OLS)
  - effets fixes pays (within), effets fixes années, effets fixes doubles (two-way)
  - écarts-types robustes clusterisés par pays (CR1, à la Stata)
  - retards (t-k) et agrégation en périodes de k années (moyennes non chevauchantes)
  - graphique de régression partielle (Frisch-Waugh-Lovell) pour la variable d'intérêt
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats


def _demean(df: pd.DataFrame, cols: list[str], fe: str, entity: str, time: str,
            tol: float = 1e-8, max_iter: int = 200) -> pd.DataFrame:
    """Transformation within. Pour les effets doubles sur panel non cylindré :
    projections alternées (méthode de Gauss-Seidel / Guimarães-Portugal)."""
    out = df[cols].astype(float).copy()
    if fe == "none":
        return out
    if fe == "entity":
        return out - out.groupby(df[entity]).transform("mean")
    if fe == "time":
        return out - out.groupby(df[time]).transform("mean")
    # two-way
    for _ in range(max_iter):
        prev = out.copy()
        out = out - out.groupby(df[entity]).transform("mean")
        out = out - out.groupby(df[time]).transform("mean")
        if np.nanmax(np.abs((out - prev).to_numpy())) < tol:
            break
    return out


def prepare(df: pd.DataFrame, y: str, xs: list[str], lag: int = 0, period: int = 1,
            entity: str = "code", time: str = "year") -> pd.DataFrame:
    d = df[[entity, time, y] + xs].copy()
    d = d.sort_values([entity, time])
    if lag:
        d[xs] = d.groupby(entity)[xs].shift(lag)
    if period and period > 1:
        d[time] = (d[time] // period) * period
        d = d.groupby([entity, time], as_index=False).mean(numeric_only=True)
    d = d.replace([np.inf, -np.inf], np.nan).dropna()
    return d


def fit(df: pd.DataFrame, y: str, xs: list[str], fe: str = "entity", lag: int = 0,
        period: int = 1, entity: str = "code", time: str = "year",
        focus: str | None = None) -> dict:
    d = prepare(df, y, xs, lag, period, entity, time)
    # garder les entités avec au moins 2 observations quand on a des EF pays
    if fe in ("entity", "twoway"):
        cnt = d.groupby(entity)[y].transform("size")
        d = d[cnt >= 2]
    n = len(d)
    k = len(xs)
    if n < k + 5:
        return {"error": "small_sample", "n": int(n)}

    w = _demean(d, [y] + xs, fe, entity, time)
    Y = w[y].to_numpy()
    X = w[xs].to_numpy()
    if fe == "none":
        X = np.column_stack([np.ones(n), X])
        names = ["Constante"] + xs
    else:
        names = list(xs)

    XtX = X.T @ X
    try:
        XtX_inv = np.linalg.inv(XtX)
    except np.linalg.LinAlgError:
        return {"error": "singular"}
    beta = XtX_inv @ X.T @ Y
    resid = Y - X @ beta

    groups = d[entity].to_numpy()
    G = len(np.unique(groups))
    n_fe = {"none": 0, "entity": G, "time": d[time].nunique(),
            "twoway": G + d[time].nunique() - 1}[fe]
    p = X.shape[1]
    df_resid = max(n - p - n_fe, 1)

    # Clustered sandwich (CR1)
    meat = np.zeros((p, p))
    order = np.argsort(groups, kind="stable")
    g_sorted = groups[order]
    Xo, uo = X[order], resid[order]
    bounds = np.flatnonzero(np.r_[True, g_sorted[1:] != g_sorted[:-1], True])
    for a, b in zip(bounds[:-1], bounds[1:]):
        s = Xo[a:b].T @ uo[a:b]
        meat += np.outer(s, s)
    c = (G / max(G - 1, 1)) * ((n - 1) / max(n - p, 1))
    V = c * XtX_inv @ meat @ XtX_inv
    se = np.sqrt(np.clip(np.diag(V), 0, None))
    tvals = beta / np.where(se > 0, se, np.nan)
    dof = max(G - 1, 1)
    pvals = 2 * stats.t.sf(np.abs(tvals), dof)
    tcrit = stats.t.ppf(0.975, dof)

    ss_res = float(resid @ resid)
    ss_tot = float(((Y - Y.mean()) ** 2).sum())
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else np.nan
    r2_adj = 1 - (1 - r2) * (n - 1) / df_resid if not np.isnan(r2) else np.nan

    # VIF sur les régresseurs (données transformées)
    vif = {}
    Xr = w[xs].to_numpy()
    for j, name in enumerate(xs):
        if k < 2:
            vif[name] = 1.0
            continue
        others = np.delete(Xr, j, axis=1)
        others = np.column_stack([np.ones(n), others])
        b, *_ = np.linalg.lstsq(others, Xr[:, j], rcond=None)
        e = Xr[:, j] - others @ b
        tss = ((Xr[:, j] - Xr[:, j].mean()) ** 2).sum()
        r2j = 1 - (e @ e) / tss if tss > 0 else 0
        vif[name] = float(1 / max(1 - r2j, 1e-9))

    coefs = []
    for i, name in enumerate(names):
        coefs.append({
            "var": name, "coef": float(beta[i]), "se": float(se[i]), "t": float(tvals[i]),
            "p": float(pvals[i]), "lo": float(beta[i] - tcrit * se[i]),
            "hi": float(beta[i] + tcrit * se[i]), "vif": vif.get(name),
        })

    # Régression partielle (FWL) pour la variable focale
    focus = focus if focus in xs else xs[0]
    j = xs.index(focus)
    others = np.delete(w[xs].to_numpy(), j, axis=1)
    if fe == "none":
        others = np.column_stack([np.ones(n), others])
    if others.shape[1]:
        by, *_ = np.linalg.lstsq(others, Y, rcond=None)
        bx, *_ = np.linalg.lstsq(others, w[focus].to_numpy(), rcond=None)
        ey = Y - others @ by
        ex = w[focus].to_numpy() - others @ bx
    else:
        ey, ex = Y - Y.mean(), w[focus].to_numpy() - w[focus].mean()
    rng = np.random.default_rng(0)
    idx = np.arange(n) if n <= 1500 else rng.choice(n, 1500, replace=False)
    partial = [{"x": float(ex[i]), "y": float(ey[i]), "code": str(d[entity].iloc[i]),
                "year": int(d[time].iloc[i])} for i in idx]
    fitted = (Y - resid)
    resid_pts = [{"x": float(fitted[i]), "y": float(resid[i])} for i in idx]

    return {
        "y": y, "xs": xs, "fe": fe, "lag": lag, "period": period,
        "n": int(n), "groups": int(G), "years": [int(d[time].min()), int(d[time].max())],
        "r2": float(r2), "r2_adj": float(r2_adj), "coefs": coefs,
        "focus": focus, "partial": partial, "resid": resid_pts,
        "focus_slope": float(beta[names.index(focus)]),
    }


def stars(p: float) -> str:
    return "***" if p < 0.01 else "**" if p < 0.05 else "*" if p < 0.1 else ""
