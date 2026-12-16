import asyncio

import pytest

from mandate import ledger
from mandate.ai import first_answer


def entry(decision, asked=1.0, sent=0.35, as_asked=3000.0, as_sent=4000.0, spot=1400.0):
    return {"kind": "check", "decision": decision, "symbol": "ETHUSD", "side": "sell", "underlying": "ETH",
            "asked_coin": asked, "sent_coin": sent, "stress_as_asked_inr": as_asked,
            "stress_as_sent_inr": as_sent, "spot_usd": spot}


def test_chain_links_and_detects_tampering():
    log = []
    a = ledger.append(log, {"kind": "check", "x": 1})
    b = ledger.append(log, {"kind": "check", "x": 2})
    assert a["prev_hash"] == ledger.GENESIS and b["prev_hash"] == a["hash"] and b["seq"] == 2
    assert ledger.verify(log)
    log[0]["x"] = 99
    assert not ledger.verify(log)


def test_value_metrics_from_log():
    log = []
    ledger.append(log, entry("RESIZE", asked=1.0, sent=0.35, as_asked=3585, as_sent=4183))  # trimmed hedge: 0
    ledger.append(log, entry("BLOCK", asked=5.0, sent=0, as_asked=20000, as_sent=8366))   # prevented 11634
    ledger.append(log, entry("ALLOW", asked=0.7, sent=0.7, as_asked=0, as_sent=0))
    ledger.append(log, {"kind": "fill", "fill_of": 3})
    v = ledger.value(log, ledger.Projection(agent_traders=100, orders_per_trader_day=10, fee_pct=0.05))
    assert v["orders_checked"] == 3 and v["counts"] == {"ALLOW": 1, "RESIZE": 1, "BLOCK": 1}
    assert v["reached_delta_pct"] == pytest.approx(66.7)
    assert v["volume_kept_usd"] == pytest.approx(0.35 * 1400)
    assert v["loss_prevented_inr"] == pytest.approx(11634)
    assert v["fills"] == 1 and v["chain_ok"]
    pr = v["projection"]
    # 1000 orders/day × 1/3 resized × $490 kept each
    assert pr["daily_volume_kept_usd"] == pytest.approx(1000 / 3 * 490, rel=1e-3)
    assert pr["daily_fee_revenue_kept_usd"] == pytest.approx(pr["daily_volume_kept_usd"] * 0.0005, rel=1e-3)


def test_value_empty_log():
    v = ledger.value([], ledger.Projection())
    assert v["orders_checked"] == 0 and v["reached_delta_pct"] is None and v["projection"] is None


def test_first_answer_respects_total_budget():
    async def slow():
        await asyncio.sleep(5)
        return "late"

    async def fast():
        return "ok"

    async def boom():
        raise RuntimeError("503")

    async def go():
        loop = asyncio.get_running_loop()
        t = loop.time()
        with pytest.raises(TimeoutError):
            await first_answer([slow, slow], total_s=0.8)
        elapsed = loop.time() - t
        assert await first_answer([boom, fast], total_s=2) == "ok"
        return elapsed

    assert asyncio.run(go()) < 1.2  # second attempt gets no time once the budget is spent
