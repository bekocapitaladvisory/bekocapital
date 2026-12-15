"""Service de simulation, appelé uniquement par l'API (écoute sur la boucle locale). Il calcule et n'écrit rien :
l'API enregistre les résultats.

Pricing (EXF-213) : calibrage de la courbe des taux, rendements et indicateurs de risque des obligations, prix
théoriques. Taux en fractions, maturités et dates de flux en années.
"""

import math
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import courbe as c
from . import obligations as o

app = FastAPI(title="BEKO simulation", version="0.2.0")

Methode = Literal["NELSON_SIEGEL", "SVENSSON"]


@app.get("/sante")
def sante() -> dict[str, str]:
    return {"statut": "ok"}


class PointEntree(BaseModel):
    maturite: float = Field(gt=0, le=100)
    taux: float = Field(gt=-1, lt=10)
    poids: float = Field(default=1.0, ge=0)


class DemandeAjustement(BaseModel):
    methode: Methode = "NELSON_SIEGEL"
    points: list[PointEntree] = Field(max_length=2000)
    grille: list[float] = Field(default_factory=list, max_length=200)


class ParametresCourbe(BaseModel):
    methode: Methode
    beta0: float
    beta1: float
    beta2: float
    tau: float = Field(gt=0)
    beta3: float | None = None
    tau2: float | None = Field(default=None, gt=0)


class PointModele(BaseModel):
    maturite: float
    taux: float


class ReponseAjustement(ParametresCourbe):
    converge: bool
    ecartTypeResidus: float
    tauxModele: list[float]
    grille: list[PointModele]
    iterations: int


@app.post("/courbe/ajuster")
def ajuster(d: DemandeAjustement) -> ReponseAjustement:
    try:
        a = c.ajuster([c.Point(p.maturite, p.taux, p.poids) for p in d.points], d.methode)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    p = a.parametres
    return ReponseAjustement(
        methode=p.methode, beta0=p.beta0, beta1=p.beta1, beta2=p.beta2, tau=p.tau, beta3=p.beta3, tau2=p.tau2,
        converge=a.converge, ecartTypeResidus=a.ecart_type_residus, tauxModele=a.taux_modele, iterations=a.iterations,
        grille=[PointModele(maturite=m, taux=c.taux(p, m)) for m in d.grille if m > 0],
    )


class FluxEntree(BaseModel):
    t: float = Field(gt=0)
    montant: float = Field(ge=0)


class TitreAuPrix(BaseModel):
    id: int
    flux: list[FluxEntree] = Field(min_length=1, max_length=1000)
    prix: float = Field(gt=0)


class TitreACourbe(BaseModel):
    id: int
    flux: list[FluxEntree] = Field(min_length=1, max_length=1000)
    spread: float = 0.0


class Indicateurs(BaseModel):
    id: int
    prix: float
    rendement: float | None
    duration: float | None
    sensibilite: float | None
    convexite: float | None
    converge: bool


def _indicateurs(id_titre: int, a: o.Analyse) -> Indicateurs:
    nombre = lambda x: None if math.isnan(x) else x  # noqa: E731
    return Indicateurs(
        id=id_titre, prix=a.prix, rendement=nombre(a.rendement), duration=nombre(a.duration),
        sensibilite=nombre(a.sensibilite), convexite=nombre(a.convexite), converge=a.converge,
    )


def _flux(liste: list[FluxEntree]) -> list[o.Flux]:
    return [o.Flux(f.t, f.montant) for f in liste]


class DemandeRendements(BaseModel):
    titres: list[TitreAuPrix] = Field(max_length=2000)


@app.post("/obligations/rendements")
def rendements(d: DemandeRendements) -> list[Indicateurs]:
    return [_indicateurs(t.id, o.analyser(_flux(t.flux), t.prix)) for t in d.titres]


class DemandePrix(BaseModel):
    courbe: ParametresCourbe
    titres: list[TitreACourbe] = Field(max_length=2000)


@app.post("/obligations/prix")
def prix(d: DemandePrix) -> list[Indicateurs]:
    if d.courbe.methode == "SVENSSON" and (d.courbe.beta3 is None or d.courbe.tau2 is None):
        raise HTTPException(status_code=422, detail="Une courbe de Svensson porte beta3 et tau2.")
    p = c.Parametres(**d.courbe.model_dump())
    return [_indicateurs(t.id, o.prix_modele(_flux(t.flux), p, t.spread)) for t in d.titres]
