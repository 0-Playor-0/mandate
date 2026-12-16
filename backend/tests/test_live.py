"""Live read-only tests against Delta India production. Run: pytest -m live"""
import pytest
from fastapi.testclient import TestClient

from main import app

pytestmark = pytest.mark.live


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health(client):
    h = client.get("/api/health").json()
    assert h["delta"]["reachable"] is True
    assert h["key"]["label"] in {"Delta key connected", "public data only"}
    assert "secret" not in str(h).lower()


def test_market_ethusd(client):
    m = client.get("/api/market/ETHUSD").json()
    assert m["symbol"] == "ETHUSD" and m["contract_type"] == "perpetual_futures"
    assert m["mark_price"] > 0 and m["contract_value"] > 0
    lo, hi = m["price_band"]["lower"], m["price_band"]["upper"]
    assert lo < m["mark_price"] < hi


def test_market_unknown_and_invalid(client):
    assert client.get("/api/market/NOPEUSD").status_code == 404
    assert client.get("/api/market/eth;drop").status_code == 422


def test_options_eth(client):
    o = client.get("/api/options", params={"underlying": "ETH", "expiries": 2, "strikes": 6}).json()
    assert o["spot_price"] > 0 and 1 <= len(o["expiries"]) <= 2
    first = o["expiries"][0]
    assert len(first["strikes"]) <= 6
    opt = first["options"][0]
    assert opt["kind"] in {"call", "put"} and opt["contract_value"] > 0 and opt["greeks"]
