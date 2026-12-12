from fastapi.testclient import TestClient

from beko_simulation.main import app


def test_sante() -> None:
    reponse = TestClient(app).get("/sante")
    assert reponse.status_code == 200
    assert reponse.json() == {"statut": "ok"}
