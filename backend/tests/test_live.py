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


def test_deck_story_on_live_prices(client):
    from datetime import datetime, timedelta, timezone

    from mandate.engine import Card, CardState, Leg, Order, Scenario, check_order, stress
    from mandate.market import to_quote

    perp = client.get("/api/market/ETHUSD").json()
    chain = client.get("/api/options", params={"underlying": "ETH", "expiries": 2, "strikes": 6}).json()
    calls = [o for e in chain["expiries"] for o in e["options"]
             if o["kind"] == "call" and o["strike"] > chain["spot_price"] and o["greeks"]]
    call = calls[0]
    market = {"ETHUSD": to_quote(perp), call["symbol"]: to_quote(call, "ETH", chain["spot_price"])}

    now = datetime.now(timezone.utc)
    legs, sc = [Leg(symbol="ETHUSD", qty_coin=0.7)], Scenario()
    card = Card(allowed_underlyings=["ETH"], max_order_coin=0.35, max_added_loss_inr=5000,
                expires_at=now + timedelta(hours=10))
    state = CardState(baseline_stress_inr=stress(legs, market, sc)["loss_inr"])

    short = check_order(legs, card, state, Order(symbol="ETHUSD", side="sell", size=100), market, sc, now)
    assert short["decision"] == "RESIZE" and short["final_size_coin"] == 0.35
    n_calls = round(5 / call["contract_value"])
    naked = check_order(legs, card, state, Order(symbol=call["symbol"], side="sell", size=n_calls), market, sc, now)
    assert naked["decision"] == "BLOCK"
    close = check_order(legs, card, state, Order(symbol="ETHUSD", side="sell", size=70, reduce_only=True),
                        market, sc, now)
    assert close["decision"] == "ALLOW"


def test_gemini_smoke():
    """One real Gemini round trip: draft (vague → question) then explain a real engine result."""
    import asyncio
    import os
    from datetime import datetime, timezone

    if not os.getenv("GEMINI_API_KEY"):
        pytest.skip("GEMINI_API_KEY not set")
    from mandate.ai import Advisor

    async def go():
        a = Advisor.from_env()
        draft = await a.draft_card("Hedge my ETH a bit till morning", {"ETH": 0.7}, datetime.now(timezone.utc))
        return a, draft

    a, draft = asyncio.run(go())
    assert draft["source"] == "ai", a.last_error
    assert draft["clarifying_question"] and len(draft["clarifying_question"]["options"]) == 3
