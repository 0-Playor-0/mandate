"""End-to-end API journey with Delta mocked (offline) and Gemini off (template path)."""
import httpx
import pytest
from fastapi.testclient import TestClient

from main import app
from mandate.ai import Advisor
from mandate.delta import DeltaClient

H = {"X-Mandate-Session": "test-session-1"}
CALL = "C-ETH-1450-181226"

PRODUCTS = {
    "ETHUSD": {"id": 3136, "symbol": "ETHUSD", "contract_type": "perpetual_futures", "contract_value": "0.01",
               "underlying_asset": {"symbol": "ETH"}},
    "BTCUSD": {"id": 27, "symbol": "BTCUSD", "contract_type": "perpetual_futures", "contract_value": "0.001",
               "underlying_asset": {"symbol": "BTC"}},
    CALL: {"id": 171000, "symbol": CALL, "contract_type": "call_options", "contract_value": "0.01",
           "strike_price": "1450", "underlying_asset": {"symbol": "ETH"}},
    "ETHFUT": {"id": 9, "symbol": "ETHFUT", "contract_type": "futures", "contract_value": "0.01",
               "underlying_asset": {"symbol": "ETH"}},
}
TICKERS = {
    "ETHUSD": {"mark_price": "1400", "spot_price": "1400"},
    "BTCUSD": {"mark_price": "90000", "spot_price": "90000"},
    CALL: {"mark_price": "20", "spot_price": "1400", "greeks": {"delta": "0.35", "gamma": "0.002"}},
    "ETHFUT": {"mark_price": "1401", "spot_price": "1400"},
}


def handler(req: httpx.Request):
    kind, sym = req.url.path.split("/")[-2:]
    table = PRODUCTS if kind == "products" else TICKERS
    if sym not in table:
        return httpx.Response(400, json={"success": False, "error": {"code": "invalid_contract"}})
    return httpx.Response(200, json={"success": True, "result": {"symbol": sym, **table[sym]}})


@pytest.fixture()
def client():
    with TestClient(app) as c:
        app.state.delta = DeltaClient(transport=httpx.MockTransport(handler))
        app.state.advisor = Advisor(None)
        c.post("/api/reset", headers=H)
        yield c


def position(c, legs=({"symbol": "ETHUSD", "side": "long", "size_coin": 0.7},)):
    return c.put("/api/position", headers=H, json={"legs": list(legs)})


def approve(c):
    position(c)
    draft = c.post("/api/card/draft", headers=H, json={"text": "Hedge my ETH a bit till morning"}).json()
    size = draft["clarifying_question"]["options"][1]["size_coin"]
    card = c.post("/api/card/draft", headers=H,
                  json={"text": "Hedge my ETH a bit till morning", "answer_size_coin": size}).json()["card"]
    return c.post("/api/card/approve", headers=H, json={"card": card}).json()


def check(c, **order):
    return c.post("/api/order/check", headers=H, json={"order": order})


def test_full_journey(client):
    r = position(client)
    assert r.status_code == 200 and r.json()["holdings"] == {"ETH": 0.7}

    draft = client.post("/api/card/draft", headers=H, json={"text": "Hedge my ETH a bit till morning"}).json()
    assert draft["source"] == "template"
    assert [o["size_coin"] for o in draft["clarifying_question"]["options"]] == [0.175, 0.35, 0.525]

    ap = approve(client)
    assert len(ap["hash"]) == 64 and ap["baseline_stress_inr"] == pytest.approx(8330)

    short = check(client, symbol="ETHUSD", side="sell", size=100).json()
    assert short["result"]["decision"] == "RESIZE" and short["result"]["final_size_contracts"] == 35
    assert short["explanation"]["source"] == "template" and short["used_coin"] == 0.35

    calls = check(client, symbol=CALL, side="sell", size=500).json()
    assert calls["result"]["decision"] == "BLOCK"

    close = check(client, symbol="ETHUSD", side="sell", size=70, reduce_only=True).json()
    assert close["result"]["decision"] == "ALLOW"
    assert close["result"]["order_payload"]["reduce_only"] is True


def test_session_isolation_and_reset(client):
    approve(client)
    other = {"X-Mandate-Session": "someone-else-2"}
    assert client.get("/api/session", headers=other).json()["card"] is None
    assert client.post("/api/reset", headers=H).json()["card"] is None


def test_check_before_approval_is_409(client):
    position(client)
    r = check(client, symbol="ETHUSD", side="sell", size=10)
    assert r.status_code == 409 and "Approve" in r.json()["detail"]


@pytest.mark.parametrize("size", [0, -1, 10**9])
def test_bad_sizes_are_friendly_422(client, size):
    approve(client)
    r = check(client, symbol="ETHUSD", side="sell", size=size)
    assert r.status_code == 422 and r.json()["detail"].startswith("order.size:")


def test_unknown_and_unsupported_symbols(client):
    assert position(client, [{"symbol": "NOPEUSD", "side": "long", "size_coin": 1}]).status_code == 404
    r = position(client, [{"symbol": "ETHFUT", "side": "long", "size_coin": 1}])
    assert r.status_code == 422 and "only perpetuals and options" in r.json()["detail"]


def test_missing_session_header_rejected(client):
    assert client.get("/api/session").status_code == 422


def test_naive_expiry_rejected(client):
    position(client)
    card = {"allowed_underlyings": ["ETH"], "max_order_coin": 0.35, "max_added_loss_inr": 5000,
            "expires_at": "2030-01-01T08:00:00"}
    r = client.post("/api/card/approve", headers=H, json={"card": card})
    assert r.status_code == 422 and "timezone" in r.json()["detail"]


def test_log_fill_value_and_brief(client):
    approve(client)
    r1 = check(client, symbol="ETHUSD", side="sell", size=100).json()       # RESIZE 35
    check(client, symbol=CALL, side="sell", size=500)                        # BLOCK
    log = client.get("/api/log", headers=H).json()
    assert log["chain_ok"] and [e["decision"] for e in log["entries"]] == ["RESIZE", "BLOCK"]
    assert log["entries"][1]["prev_hash"] == log["entries"][0]["hash"]

    seq = r1["log_entry"]["seq"]
    f = client.post("/api/order/fill", headers=H, json={"seq": seq})
    assert f.status_code == 200 and f.json()["legs"][0]["qty_coin"] == pytest.approx(0.35)
    assert client.post("/api/order/fill", headers=H, json={"seq": seq}).status_code == 409   # twice
    assert client.post("/api/order/fill", headers=H, json={"seq": 2}).status_code == 409     # blocked
    assert client.post("/api/order/fill", headers=H, json={"seq": 99}).status_code == 404

    v = client.get("/api/value", headers=H, params={"agent_traders": 10, "fee_pct": 0.02}).json()
    assert v["counts"] == {"ALLOW": 0, "RESIZE": 1, "BLOCK": 1} and v["reached_delta_pct"] == 50
    assert v["volume_kept_usd"] == pytest.approx(0.35 * 1400) and v["fills"] == 1
    assert v["projection"]["inputs"]["agent_traders"] == 10
    assert client.get("/api/value", headers=H, params={"fee_pct": -1}).status_code == 422

    b = client.post("/api/brief", headers=H).json()
    assert b["source"] == "template" and b["text"].startswith("Your agent tried 2 orders")


def test_brief_and_value_empty_state(client):
    assert client.post("/api/brief", headers=H).json()["text"].startswith("No agent orders")
    assert client.get("/api/value", headers=H).json()["orders_checked"] == 0


def test_delta_down_gives_friendly_503(client):
    approve(client)

    def down(req):
        raise httpx.ConnectTimeout("down", request=req)

    app.state.delta = DeltaClient(transport=httpx.MockTransport(down))
    r = check(client, symbol="ETHUSD", side="sell", size=10)
    assert r.status_code == 503 and "Delta is slow or unreachable" in r.json()["detail"]
    h = client.get("/api/health").json()
    assert h["delta"]["reachable"] is False


def test_revoke_blocks_new_risk_but_exits_pass(client):
    assert client.post("/api/card/revoke", headers=H).status_code == 409   # nothing signed yet
    ap = approve(client)
    r = client.post("/api/card/revoke", headers=H).json()
    assert r["log_entry"]["kind"] == "revoke" and r["log_entry"]["card_hash"] == ap["hash"]
    new_risk = check(client, symbol="ETHUSD", side="sell", size=10).json()["result"]
    assert new_risk["decision"] == "BLOCK"
    assert next(x for x in new_risk["rules"] if x["id"] == "R1")["pass"] is False
    exit_ = check(client, symbol="ETHUSD", side="sell", size=70, reduce_only=True).json()["result"]
    assert exit_["decision"] == "ALLOW"
    log = client.get("/api/log", headers=H).json()
    assert log["chain_ok"] is True and log["entries"][0]["kind"] == "revoke"
