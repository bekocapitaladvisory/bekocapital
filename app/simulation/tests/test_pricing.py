import math

import pytest
from fastapi.testclient import TestClient

from beko_simulation import courbe as c
from beko_simulation import obligations as o
from beko_simulation.main import app

client = TestClient(app)

MATURITES = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15]


def test_rendement_actuariel_du_cahier() -> None:
    # Jeu d'essai du cahier (§ 6.7) : nominal 10 000, coupon 6,5 % annuel, prix 9 800, 5 ans : 6,99 %.
    flux = [o.Flux(t, 650 + (10_000 if t == 5 else 0)) for t in range(1, 6)]
    a = o.analyser(flux, 9_800)
    assert a.converge
    assert round(a.rendement * 100, 2) == 6.99
    assert abs(o.prix_au_taux(flux, a.rendement) - 9_800) < 1e-6
    assert a.sensibilite == pytest.approx(a.duration / (1 + a.rendement))
    assert 4 < a.duration < 5 and a.convexite > 0


def test_rendement_au_pair_egal_au_coupon_et_periode_fractionnaire() -> None:
    flux = [o.Flux(t, 600 + (10_000 if t == 3 else 0)) for t in (1, 2, 3)]
    assert o.analyser(flux, 10_000).rendement == pytest.approx(0.06, abs=1e-10)
    # Titre à 0,4 an de sa prochaine échéance : le prix plein inclut le coupon couru.
    fractionnaire = [o.Flux(0.4, 600), o.Flux(1.4, 10_600)]
    a = o.analyser(fractionnaire, o.prix_au_taux(fractionnaire, 0.07))
    assert a.rendement == pytest.approx(0.07, abs=1e-9)


def test_nelson_siegel_retrouve_ses_parametres() -> None:
    vrai = c.Parametres("NELSON_SIEGEL", 0.075, -0.035, 0.02, 1.8)
    a = c.ajuster([c.Point(m, c.taux(vrai, m)) for m in MATURITES])
    assert a.converge
    p = a.parametres
    assert (p.beta0, p.beta1, p.beta2, p.tau) == pytest.approx((0.075, -0.035, 0.02, 1.8), abs=1e-6)
    assert a.ecart_type_residus < 1e-9
    assert p.beta3 is None and p.tau2 is None


def test_ponderation_et_points_exclus() -> None:
    vrai = c.Parametres("NELSON_SIEGEL", 0.07, -0.03, 0.01, 2.0)
    points = [c.Point(m, c.taux(vrai, m)) for m in MATURITES]
    faux = points + [c.Point(4, 0.20, 0.0)]  # un taux aberrant de poids nul ne compte pas
    a = c.ajuster(faux)
    assert a.parametres.beta0 == pytest.approx(0.07, abs=1e-6)
    assert len(a.taux_modele) == len(faux)


def test_svensson() -> None:
    vrai = c.Parametres("SVENSSON", 0.07, -0.03, 0.02, 1.0, -0.015, 6.0)
    a = c.ajuster([c.Point(m, c.taux(vrai, m)) for m in MATURITES + [4, 20]], "SVENSSON")
    assert a.converge
    assert a.parametres.tau2 is not None and a.parametres.beta3 is not None
    assert a.ecart_type_residus < 1e-6


def test_svensson_reste_plausible_sur_des_points_bruites() -> None:
    # Comme les cotations CEMAC : taux faciaux de 5,5 à 8,5 %, bruit de près d'un point, quelques taux courts bas.
    # Sans bornes, Svensson y trouvait β1 = −563 % et β2 = +543 % (τ très court), ou deux bosses de ±40 % (τ2 ≈ τ1).
    points = [c.Point(0.3 + 0.12 * i, 0.06 + 0.0018 * (0.3 + 0.12 * i) + 0.009 * math.sin(7.3 * i)) for i in range(100)]
    points += [c.Point(0.35, 0.046), c.Point(0.4, 0.048)]
    for methode in c.METHODES:
        a = c.ajuster(points, methode)
        p = a.parametres
        assert a.converge
        assert 0 <= p.beta0 <= c.TAUX_MAX and 0 <= p.beta0 + p.beta1 <= c.TAUX_MAX
        assert abs(p.beta2) <= c.BOSSE_MAX + 1e-12 and abs(p.beta3 or 0) <= c.BOSSE_MAX + 1e-12
        assert p.tau >= 2 * 0.3 - 1e-9
        if methode == "SVENSSON":
            assert p.tau2 >= c.ECART_TAU * p.tau - 1e-9
        assert 0.04 < c.taux(p, 0.25) < 0.08


def test_aucun_parametre_plausible() -> None:
    # Des taux négatifs partout : aucune courbe à niveau positif ne convient, le service refuse plutôt que d'inventer.
    with pytest.raises(ValueError):
        c.ajuster([c.Point(m, -0.02 - 0.001 * m) for m in MATURITES])


def test_points_insuffisants() -> None:
    with pytest.raises(c.PointsInsuffisants):
        c.ajuster([c.Point(1, 0.05), c.Point(2, 0.055), c.Point(3, 0.06)])


def test_prix_modele_sur_courbe_plate() -> None:
    plate = c.Parametres("NELSON_SIEGEL", 0.065, 0.0, 0.0, 1.0)
    flux = [o.Flux(t, 650 + (10_000 if t == 5 else 0)) for t in range(1, 6)]
    assert o.prix_modele(flux, plate).prix == pytest.approx(10_000, abs=1e-6)
    avec_spread = o.prix_modele(flux, plate, 0.01)
    assert avec_spread.rendement == pytest.approx(0.075, abs=1e-9)
    assert avec_spread.prix < 10_000


def test_api() -> None:
    vrai = {"methode": "NELSON_SIEGEL", "beta0": 0.075, "beta1": -0.035, "beta2": 0.02, "tau": 1.8}
    p = c.Parametres(**vrai)
    r = client.post("/courbe/ajuster", json={
        "points": [{"maturite": m, "taux": c.taux(p, m)} for m in MATURITES], "grille": [1, 5, 10],
    })
    assert r.status_code == 200
    corps = r.json()
    assert corps["converge"] and corps["beta0"] == pytest.approx(0.075, abs=1e-6)
    assert [g["maturite"] for g in corps["grille"]] == [1, 5, 10]

    r = client.post("/courbe/ajuster", json={"points": [{"maturite": 1, "taux": 0.05}]})
    assert r.status_code == 422

    flux = [{"t": t, "montant": 650 + (10_000 if t == 5 else 0)} for t in range(1, 6)]
    r = client.post("/obligations/rendements", json={"titres": [{"id": 7, "flux": flux, "prix": 9_800}]})
    assert r.status_code == 200 and round(r.json()[0]["rendement"] * 100, 2) == 6.99

    r = client.post("/obligations/prix", json={"courbe": vrai, "titres": [{"id": 7, "flux": flux, "spread": 0.0}]})
    assert r.status_code == 200
    resultat = r.json()[0]
    assert resultat["converge"] and math.isfinite(resultat["prix"]) and resultat["duration"] > 4
