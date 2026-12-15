"""Prix, rendement actuariel et indicateurs de risque d'une obligation (RGM-123 à RGM-126).

Un titre est décrit par ses flux futurs : date en années depuis la date de calcul (périodes fractionnaires admises) et
montant (coupon et capital remboursé, ce qui couvre les amortissements par tranches). Actualisation annuelle composée.
Le prix est le prix plein, coupon couru inclus.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

from .courbe import Parametres, taux

PRECISION = 1e-8
BORNE_BASSE, BORNE_HAUTE = -0.99, 10.0


@dataclass(frozen=True)
class Flux:
    t: float
    montant: float


@dataclass(frozen=True)
class Analyse:
    prix: float
    rendement: float
    duration: float
    sensibilite: float
    convexite: float
    converge: bool
    iterations: int


def prix_au_taux(flux: Sequence[Flux], y: float) -> float:
    return sum(f.montant / (1 + y) ** f.t for f in flux)


def _derivee(flux: Sequence[Flux], y: float) -> float:
    return sum(-f.t * f.montant / (1 + y) ** (f.t + 1) for f in flux)


def rendement(flux: Sequence[Flux], prix: float) -> tuple[float, bool, int]:
    """Rendement actuariel : Newton-Raphson, repli par dichotomie, précision 10⁻⁸ sur le taux (RGM-124)."""
    if prix <= 0 or not flux:
        raise ValueError("Il faut un prix positif et au moins un flux futur.")
    y = 0.05
    for i in range(100):
        f = prix_au_taux(flux, y) - prix
        d = _derivee(flux, y)
        if d == 0:
            break
        suivant = y - f / d
        if not (BORNE_BASSE < suivant < BORNE_HAUTE):
            break
        if abs(suivant - y) < PRECISION * 1e-2:
            return suivant, True, i + 1
        y = suivant
    a, b = BORNE_BASSE, BORNE_HAUTE
    fa = prix_au_taux(flux, a) - prix
    if fa * (prix_au_taux(flux, b) - prix) > 0:
        return math.nan, False, 0
    for i in range(400):
        m = (a + b) / 2
        fm = prix_au_taux(flux, m) - prix
        if b - a < PRECISION * 1e-2:
            return m, True, i + 1
        if fa * fm <= 0:
            b = m
        else:
            a, fa = m, fm
    return (a + b) / 2, False, 400


def analyser(flux: Sequence[Flux], prix: float) -> Analyse:
    """Rendement actuariel, duration de Macaulay, sensibilité D / (1 + r) et convexité au prix plein donné."""
    y, converge, iterations = rendement(flux, prix)
    if not converge:
        return Analyse(prix, math.nan, math.nan, math.nan, math.nan, False, iterations)
    actualises = [(f.t, f.montant / (1 + y) ** f.t) for f in flux]
    p = sum(v for _, v in actualises)
    duration = sum(t * v for t, v in actualises) / p
    convexite = sum(f.t * (f.t + 1) * f.montant / (1 + y) ** (f.t + 2) for f in flux) / p
    return Analyse(prix, y, duration, duration / (1 + y), convexite, True, iterations)


def prix_modele(flux: Sequence[Flux], courbe: Parametres, spread: float = 0.0) -> Analyse:
    """Prix plein théorique : chaque flux actualisé au taux de la courbe à sa date, plus l'écart de l'émetteur."""
    prix = sum(f.montant / (1 + taux(courbe, max(f.t, 1e-6)) + spread) ** f.t for f in flux)
    return analyser(flux, prix)
