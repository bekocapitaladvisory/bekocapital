"""Courbe des taux de Nelson-Siegel et de Svensson (EXF-213, RGM-127, RGM-128).

Les taux sont des fractions (0,065 pour 6,5 %) et les maturités des années. L'ajustement minimise la somme pondérée
des carrés des écarts entre taux observés et taux du modèle : à paramètres d'échelle fixés, le modèle est linéaire en
bêta (moindres carrés pondérés exacts) ; les paramètres d'échelle se cherchent sur une grille logarithmique, puis par
section dorée (Nelson-Siegel) ou par Nelder-Mead (Svensson).

Seuls comptent les jeux de paramètres plausibles : niveau de long terme β0 et taux instantané β0 + β1 entre 0 et 50 %,
bosses |β2|, |β3| d'au plus 20 %, première bosse pas plus courte que deux fois la plus courte maturité retenue et,
pour Svensson, seconde bosse au moins trois fois plus lointaine que la première. Sans ces bornes, un τ très court rend les facteurs de pente et de bosse presque
colinéaires sur les maturités observées : les bêtas prennent des valeurs énormes qui se compensent, la courbe passe par
les points mais s'effondre hors de leur plage (Svensson, séance du 16 novembre 2026 : β1 = −563 %, 1 % à trois mois).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

METHODES = ("NELSON_SIEGEL", "SVENSSON")
TAU_MIN, TAU_MAX = 0.05, 30.0
TOLERANCE = 1e-10
TAUX_MAX = 0.5
BOSSE_MAX = 0.2
# Svensson : la seconde bosse doit être nettement plus lointaine que la première, sinon les deux se compensent.
ECART_TAU = 3.0


@dataclass(frozen=True)
class Point:
    maturite: float
    taux: float
    poids: float = 1.0


@dataclass(frozen=True)
class Parametres:
    methode: str
    beta0: float
    beta1: float
    beta2: float
    tau: float
    beta3: float | None = None
    tau2: float | None = None


@dataclass(frozen=True)
class Ajustement:
    parametres: Parametres
    converge: bool
    ecart_type_residus: float
    taux_modele: list[float]
    iterations: int


class PointsInsuffisants(ValueError):
    pass


def _pente(m: float, tau: float) -> float:
    x = m / tau
    return 1.0 if x < 1e-12 else (1.0 - math.exp(-x)) / x


def _bosse(m: float, tau: float) -> float:
    return _pente(m, tau) - math.exp(-m / tau)


def facteurs(m: float, methode: str, tau: float, tau2: float | None = None) -> list[float]:
    f = [1.0, _pente(m, tau), _bosse(m, tau)]
    if methode == "SVENSSON":
        f.append(_bosse(m, tau2 if tau2 is not None else tau))
    return f


def taux(p: Parametres, m: float) -> float:
    """Taux du modèle à la maturité m (années)."""
    betas = [p.beta0, p.beta1, p.beta2] + ([p.beta3 or 0.0] if p.methode == "SVENSSON" else [])
    return sum(b * f for b, f in zip(betas, facteurs(m, p.methode, p.tau, p.tau2)))


def _resoudre(a: list[list[float]], b: list[float]) -> list[float] | None:
    """Élimination de Gauss avec pivot partiel ; None si le système est singulier."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    echelle = max((abs(x) for row in a for x in row), default=1.0) or 1.0
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(m[r][c]))
        if abs(m[piv][c]) < 1e-12 * echelle:
            return None
        m[c], m[piv] = m[piv], m[c]
        for r in range(c + 1, n):
            k = m[r][c] / m[c][c]
            for j in range(c, n + 1):
                m[r][j] -= k * m[c][j]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        x[r] = (m[r][n] - sum(m[r][j] * x[j] for j in range(r + 1, n))) / m[r][r]
    return x


def _betas(points: Sequence[Point], methode: str, tau: float, tau2: float | None) -> tuple[list[float], float] | None:
    """Bêtas des moindres carrés pondérés à échelle fixée, et somme pondérée des carrés des résidus."""
    lignes = [(facteurs(p.maturite, methode, tau, tau2), p.taux, p.poids) for p in points]
    k = len(lignes[0][0])
    a = [[sum(w * f[i] * f[j] for f, _, w in lignes) for j in range(k)] for i in range(k)]
    b = [sum(w * f[i] * y for f, y, w in lignes) for i in range(k)]
    betas = _resoudre(a, b)
    if betas is None:
        return None
    sce = sum(w * (y - sum(bi * fi for bi, fi in zip(betas, f))) ** 2 for f, y, w in lignes)
    return betas, sce


def _plausible(betas: list[float]) -> bool:
    b0, b1 = betas[0], betas[1]
    return 0.0 <= b0 <= TAUX_MAX and 0.0 <= b0 + b1 <= TAUX_MAX and all(abs(b) <= BOSSE_MAX for b in betas[2:])


def _grille(n: int, tau_min: float = TAU_MIN) -> list[float]:
    return [math.exp(math.log(tau_min) + i * (math.log(TAU_MAX) - math.log(tau_min)) / (n - 1)) for i in range(n)]


def _section_doree(f, a: float, b: float, tol: float = 1e-12, max_iter: int = 500) -> tuple[float, int, bool]:
    r = (math.sqrt(5) - 1) / 2
    c, d = b - r * (b - a), a + r * (b - a)
    fc, fd = f(c), f(d)
    for i in range(max_iter):
        if abs(b - a) < tol:
            return (a + b) / 2, i, True
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - r * (b - a)
            fc = f(c)
        else:
            a, c, fc = c, d, fd
            d = a + r * (b - a)
            fd = f(d)
    return (a + b) / 2, max_iter, False


def _nelder_mead(f, x0: list[float], pas: float = 0.2, tol: float = 1e-14, max_iter: int = 2000) -> tuple[list[float], int, bool]:
    n = len(x0)
    simplexe = [x0[:]] + [[x0[j] + (pas if j == i else 0.0) for j in range(n)] for i in range(n)]
    valeurs = [f(x) for x in simplexe]
    for it in range(max_iter):
        ordre = sorted(range(n + 1), key=lambda i: valeurs[i])
        simplexe = [simplexe[i] for i in ordre]
        valeurs = [valeurs[i] for i in ordre]
        taille = max(abs(simplexe[i][j] - simplexe[0][j]) for i in range(1, n + 1) for j in range(n))
        if abs(valeurs[-1] - valeurs[0]) <= tol * (abs(valeurs[0]) + tol) and taille < 1e-9:
            return simplexe[0], it, True
        centre = [sum(simplexe[i][j] for i in range(n)) / n for j in range(n)]
        pire = simplexe[-1]
        reflechi = [centre[j] + (centre[j] - pire[j]) for j in range(n)]
        fr = f(reflechi)
        if fr < valeurs[0]:
            etendu = [centre[j] + 2 * (centre[j] - pire[j]) for j in range(n)]
            fe = f(etendu)
            simplexe[-1], valeurs[-1] = (etendu, fe) if fe < fr else (reflechi, fr)
        elif fr < valeurs[-2]:
            simplexe[-1], valeurs[-1] = reflechi, fr
        else:
            contracte = [centre[j] + 0.5 * (pire[j] - centre[j]) for j in range(n)]
            fc = f(contracte)
            if fc < valeurs[-1]:
                simplexe[-1], valeurs[-1] = contracte, fc
            else:
                meilleur = simplexe[0]
                simplexe = [meilleur] + [[meilleur[j] + 0.5 * (x[j] - meilleur[j]) for j in range(n)] for x in simplexe[1:]]
                valeurs = [valeurs[0]] + [f(x) for x in simplexe[1:]]
    return simplexe[0], max_iter, False


def ajuster(points: Sequence[Point], methode: str = "NELSON_SIEGEL") -> Ajustement:
    """Paramètres qui font passer la courbe au plus près des points (moindres carrés pondérés)."""
    if methode not in METHODES:
        raise ValueError(f"Méthode inconnue : {methode}")
    retenus = [p for p in points if p.poids > 0]
    minimum = 4 if methode == "NELSON_SIEGEL" else 6
    if len({round(p.maturite, 6) for p in retenus}) < minimum:
        raise PointsInsuffisants(f"Il faut au moins {minimum} maturités distinctes de poids positif pour la méthode {methode}.")
    if any(p.maturite <= 0 for p in retenus):
        raise ValueError("Les maturités doivent être positives.")

    # Une bosse plus courte que deux fois la plus courte maturité retenue ne s'appuie sur presque aucun point.
    tau_min = max(TAU_MIN, 2 * min(p.maturite for p in retenus))

    def sce(tau: float, tau2: float | None = None) -> float:
        r = _betas(retenus, methode, tau, tau2)
        return math.inf if r is None or not _plausible(r[0]) else r[1]

    if methode == "NELSON_SIEGEL":
        grille = _grille(120, tau_min)
        valeurs = [sce(t) for t in grille]
        i = min(range(len(grille)), key=lambda k: valeurs[k])
        if not math.isfinite(valeurs[i]):
            raise ValueError("Aucun jeu de paramètres plausible ne passe par ces points : vérifiez les taux retenus.")
        a, b = math.log(grille[max(i - 1, 0)]), math.log(grille[min(i + 1, len(grille) - 1)])
        log_tau, iterations, converge = _section_doree(lambda x: sce(math.exp(x)), a, b)
        tau, tau2 = math.exp(log_tau), None
    else:
        grille = _grille(40, tau_min)
        candidats = [(sce(t1, t2), t1, t2) for t1 in grille for t2 in grille if t2 >= t1 * ECART_TAU]
        meilleur, t1, t2 = min(candidats)
        if not math.isfinite(meilleur):
            raise ValueError("Aucun jeu de paramètres plausible ne passe par ces points : vérifiez les taux retenus.")

        def objectif(x: list[float]) -> float:
            u, v = math.exp(x[0]), math.exp(x[1])
            if not (tau_min <= u <= TAU_MAX and tau_min <= v <= TAU_MAX) or v < u * ECART_TAU:
                return math.inf
            return sce(u, v)

        x, iterations, converge = _nelder_mead(objectif, [math.log(t1), math.log(t2)])
        tau, tau2 = math.exp(x[0]), math.exp(x[1])

    resultat = _betas(retenus, methode, tau, tau2)
    if resultat is None or not math.isfinite(resultat[1]):
        raise ValueError("Le calibrage n'a pas abouti : système singulier.")
    betas, somme = resultat
    p = Parametres(
        methode=methode, beta0=betas[0], beta1=betas[1], beta2=betas[2], tau=tau,
        beta3=betas[3] if methode == "SVENSSON" else None, tau2=tau2,
    )
    poids = sum(q.poids for q in retenus)
    return Ajustement(
        parametres=p,
        converge=converge and all(math.isfinite(b) for b in betas),
        ecart_type_residus=math.sqrt(somme / poids),
        taux_modele=[taux(p, q.maturite) for q in points],
        iterations=iterations,
    )
