"""Service de simulation, appelé uniquement par l'API (écoute sur la boucle locale).

Les formules de prix (OTA, BTA, obligations, VL) seront ajoutées avec le lot qui les utilise,
une fois validées par BEKO.
"""

from fastapi import FastAPI

app = FastAPI(title="BEKO simulation", version="0.1.0")


@app.get("/sante")
def sante() -> dict[str, str]:
    return {"statut": "ok"}
