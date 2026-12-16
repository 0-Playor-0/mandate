from fastapi.testclient import TestClient

from main import app


def test_hello():
    r = TestClient(app).get("/api/hello")
    assert r.status_code == 200
    assert r.json()["app"] == "mandate"
