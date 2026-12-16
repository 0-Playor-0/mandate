"""Offline tests: Delta client signing, caching, errors, guard, and data shaping."""
import asyncio
import hashlib
import hmac
from datetime import datetime, timezone

import httpx
import pytest

from mandate.delta import PROD_URL, TESTNET_URL, DeltaClient, DeltaError, ensure_testnet, sign
from mandate.market import market_snapshot, option_chain


def run(coro):
    return asyncio.run(coro)


def test_sign_matches_hmac_of_concatenation():
    expected = hmac.new(b"s3cret", b"GET1700000000/v2/orders?state=open", hashlib.sha256).hexdigest()
    assert sign("s3cret", "GET", "1700000000", "/v2/orders", "?state=open") == expected


def test_orders_refuse_production():
    with pytest.raises(PermissionError):
        ensure_testnet(PROD_URL)
    ensure_testnet(TESTNET_URL)  # no raise
    client = DeltaClient(base_url=PROD_URL)
    with pytest.raises(PermissionError):
        run(client.send_order({"product_id": 1}))


def test_ticker_cached_and_unknown_symbol():
    calls = []

    def handler(req: httpx.Request):
        calls.append(req.url.path)
        if req.url.path.endswith("ETHUSD"):
            return httpx.Response(200, json={"success": True, "result": {"mark_price": "1"}})
        return httpx.Response(200, json={"success": True, "result": None})

    async def go():
        c = DeltaClient(transport=httpx.MockTransport(handler))
        await c.ticker("ETHUSD")
        await c.ticker("ETHUSD")
        with pytest.raises(DeltaError) as e:
            await c.ticker("NOPE")
        await c.aclose()
        return e.value

    err = run(go())
    assert calls.count("/v2/tickers/ETHUSD") == 1  # second call served from cache
    assert err.status == 404


def test_signed_get_headers_and_key_status_on_401():
    seen = {}

    def handler(req: httpx.Request):
        seen.update(req.headers)
        return httpx.Response(401, json={"success": False, "error": {"code": "invalid_api_key"}})

    async def go():
        c = DeltaClient(api_key="k", api_secret="s", transport=httpx.MockTransport(handler))
        s = await c.key_status()
        await c.aclose()
        return s

    status = run(go())
    assert {"api-key", "signature", "timestamp", "user-agent"} <= set(seen)
    assert status == {"connected": False, "label": "public data only", "reason": "invalid_api_key"}


def test_key_status_without_key():
    s = run(DeltaClient().key_status())
    assert s["connected"] is False and s["reason"] == "no key configured"


def test_timeout_becomes_delta_error():
    def handler(req):
        raise httpx.ReadTimeout("slow", request=req)

    async def go():
        c = DeltaClient(transport=httpx.MockTransport(handler))
        with pytest.raises(DeltaError, match="timed out"):
            await c.ticker("ETHUSD")

    run(go())


def test_market_snapshot_no_funding_field():
    product = {"id": 1, "symbol": "X", "contract_type": "perpetual_futures", "contract_value": "0.01"}
    snap = market_snapshot(product, {"mark_price": "100.5", "greeks": None})
    assert snap["mark_price"] == 100.5 and snap["contract_value"] == 0.01
    assert snap["funding_rate"] is None and snap["funding_note"] == "funding: not included"


def _opt(sym, kind, strike, expiry):
    return {"id": hash(sym) % 10_000, "symbol": sym, "contract_type": f"{kind}_options",
            "strike_price": str(strike), "settlement_time": expiry, "contract_value": "0.01"}


def test_option_chain_filters_expired_and_far_strikes():
    now = datetime(2026, 12, 16, 13, tzinfo=timezone.utc)
    products = [_opt(f"{k[0].upper()}-ETH-{s}-{d}", k, s, e)
                for d, e in (("161226", "2026-12-16T12:00:00Z"), ("171226", "2026-12-17T12:00:00Z"))
                for s in (1000, 1400, 1450, 2000) for k in ("call", "put")]
    tickers = [{"symbol": p["symbol"], "spot_price": "1410", "mark_price": "5",
                "greeks": {"delta": "0.5", "gamma": "0.001"}} for p in products]
    chain = option_chain(products, tickers, now=now, strikes_per_expiry=2)
    assert [e["expiry"] for e in chain["expiries"]] == ["2026-12-17T12:00:00Z"]  # 16 Dec already settled
    assert chain["expiries"][0]["strikes"] == [1400.0, 1450.0]
    assert len(chain["expiries"][0]["options"]) == 4
    assert chain["expiries"][0]["options"][0]["greeks"]["delta"] == 0.5
