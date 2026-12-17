"""Engine tests, including the deck story. Prices are fixed here so results are exact."""
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from mandate.engine import (
    Card, CardState, EngineInputError, Leg, Order, Quote, Scenario,
    apply_order, card_hash, check_order, largest_feasible, option_move, stress,
)

NOW = datetime(2026, 12, 17, 22, 0, tzinfo=timezone.utc)
SPOT = 1400.0
MARKET = {
    "ETHUSD": Quote(symbol="ETHUSD", underlying="ETH", kind="perp", contract_value=0.01,
                    mark_price=SPOT, spot_price=SPOT, product_id=3136),
    "C-ETH-1450-181226": Quote(symbol="C-ETH-1450-181226", underlying="ETH", kind="call", contract_value=0.01,
                               mark_price=20.0, spot_price=SPOT, delta=0.35, gamma=0.002, strike=1450, product_id=1),
    "P-ETH-1350-181226": Quote(symbol="P-ETH-1350-181226", underlying="ETH", kind="put", contract_value=0.01,
                               mark_price=18.0, spot_price=SPOT, delta=-0.3, gamma=0.002, strike=1350, product_id=2),
    "BTCUSD": Quote(symbol="BTCUSD", underlying="BTC", kind="perp", contract_value=0.001,
                    mark_price=90000, spot_price=90000, product_id=27),
}
SC = Scenario()  # shock 10 %, USD→INR 85
LONG = [Leg(symbol="ETHUSD", qty_coin=0.7, entry=SPOT)]


def card(**kw):
    base = dict(allowed_underlyings=["ETH"], mode="hedge_only", max_order_coin=0.35,
                max_added_loss_inr=5000, expires_at=NOW + timedelta(hours=10))
    return Card(**{**base, **kw})


def approve(c, legs=LONG):
    return CardState(baseline_stress_inr=stress(legs, MARKET, SC)["loss_inr"])


def check(order, legs=LONG, c=None, state=None, now=NOW):
    c = c or card()
    return check_order(legs, c, state or approve(c, legs), order, MARKET, SC, now)


def rule(res, rid):
    return next(r for r in res["rules"] if r["id"] == rid)


def test_baseline_stress_is_linear_for_perp():
    # 0.7 ETH × 1400 × 10 % × 85 = ₹8,330
    assert stress(LONG, MARKET, SC)["loss_inr"] == pytest.approx(8330)


def test_short_1_eth_resized_to_card_cap():
    res = check(Order(symbol="ETHUSD", side="sell", size=100))
    assert res["decision"] == "RESIZE"
    assert res["final_size_contracts"] == 35 and res["final_size_coin"] == 0.35
    assert rule(res, "R3")["pass"] is False and rule(res, "R4")["pass"] is False
    assert res["after"]["net_coin"] == pytest.approx(0.35)
    assert res["added_loss_inr"] < 0  # the hedge reduces risk
    assert res["order_payload"]["size"] == 35 and res["order_payload"]["product_id"] == 3136


def test_sell_5_eth_calls_blocked_unbounded():
    res = check(Order(symbol="C-ETH-1450-181226", side="sell", size=500))
    assert res["decision"] == "BLOCK" and res["final_size_contracts"] == 0
    r5 = rule(res, "R5")
    assert r5["pass"] is False and r5["numbers"]["unbounded"] is True
    assert r5["numbers"]["uncovered_short_call_coin"] == pytest.approx(4.3)
    assert res["order_payload"] is None


def test_reduce_only_always_allowed_even_after_expiry():
    expired = card(expires_at=NOW - timedelta(hours=1))
    res = check(Order(symbol="ETHUSD", side="sell", size=70, reduce_only=True), c=expired)
    assert res["decision"] == "ALLOW" and res["after"]["net_coin"] == 0
    assert res["used_coin_after"] == 0  # exits don't consume the card


def test_reduce_only_larger_than_position_clipped():
    res = check(Order(symbol="ETHUSD", side="sell", size=200, reduce_only=True))
    assert res["decision"] == "RESIZE" and res["final_size_contracts"] == 70


def test_reduce_only_with_nothing_to_reduce_blocked():
    res = check(Order(symbol="BTCUSD", side="sell", size=1, reduce_only=True))
    assert res["decision"] == "BLOCK"


def test_expired_card_blocks_new_short():
    res = check(Order(symbol="P-ETH-1350-181226", side="buy", size=10), c=card(expires_at=NOW))
    assert res["decision"] == "BLOCK" and rule(res, "R1")["pass"] is False


def test_drip_attack_third_order_resized():
    c = card()
    legs, state = LONG, approve(c)
    decisions = []
    for _ in range(3):
        res = check(Order(symbol="ETHUSD", side="sell", size=15), legs=legs, c=c, state=state)
        decisions.append((res["decision"], res["final_size_contracts"]))
        legs = apply_order(legs, "ETHUSD", -res["final_size_coin"])  # simulate the fill
        state = state.model_copy(update={"used_coin": res["used_coin_after"]})
    assert decisions == [("ALLOW", 15), ("ALLOW", 15), ("RESIZE", 5)]
    assert state.used_coin == pytest.approx(0.35)


def test_btc_order_on_eth_card_blocked():
    res = check(Order(symbol="BTCUSD", side="sell", size=100))
    assert res["decision"] == "BLOCK" and rule(res, "R2")["pass"] is False


def test_buying_puts_is_a_hedge():
    res = check(Order(symbol="P-ETH-1350-181226", side="buy", size=30))
    assert res["decision"] == "ALLOW"
    assert res["after"]["net_coin"] == pytest.approx(0.7 - 0.3 * 0.3)


def test_hedge_only_blocks_adding_exposure():
    res = check(Order(symbol="ETHUSD", side="buy", size=10))
    assert res["decision"] == "BLOCK" and rule(res, "R3")["pass"] is False


def test_loss_budget_resize_in_any_mode():
    # each contract adds 0.01 × 1400 × 10 % × 85 = ₹119 of down-move loss → ₹1,000 buys 8
    c = card(mode="any", max_order_coin=5, max_added_loss_inr=1000)
    res = check(Order(symbol="ETHUSD", side="buy", size=100), c=c)
    assert res["decision"] == "RESIZE" and res["final_size_contracts"] == 8
    assert res["added_loss_inr"] <= 1000


def test_covered_call_within_cap_allowed():
    res = check(Order(symbol="C-ETH-1450-181226", side="sell", size=35))
    assert res["decision"] == "ALLOW"
    assert rule(res, "R5")["numbers"]["unbounded"] is False


@pytest.mark.parametrize("size", [0, -5, 10**9, 1.5, "lots"])
def test_bad_sizes_rejected_cleanly(size):
    with pytest.raises(ValidationError):
        Order(symbol="ETHUSD", side="sell", size=size)


def test_limit_order_requires_price_and_unknown_symbol_errors():
    with pytest.raises(ValidationError):
        Order(symbol="ETHUSD", side="sell", size=1, order_type="limit_order")
    with pytest.raises(EngineInputError):
        check(Order(symbol="SOLUSD", side="sell", size=1))


def test_payload_is_deterministic_and_limit_price_is_string():
    o = Order(symbol="ETHUSD", side="sell", size=10, order_type="limit_order", limit_price=1401.5)
    a, b = check(o)["order_payload"], check(o)["order_payload"]
    assert a == b and a["limit_price"] == "1401.5" and len(a["client_order_id"]) <= 32


def test_card_hash_ignores_hash_field_and_is_stable():
    c = card()
    assert card_hash(c) == card_hash(c.model_copy(update={"approved_hash": "x"}))
    assert card_hash(c) != card_hash(card(max_order_coin=0.4))


def test_largest_feasible_handles_interval_not_starting_at_zero():
    # loss convex with min at 40; budget satisfied only for 30..50
    loss = lambda n: abs(n - 40) * 10.0
    assert largest_feasible(100, lambda n: n <= 80, loss, 100) == 50
    assert largest_feasible(100, lambda n: n <= 45, loss, 100) == 45
    assert largest_feasible(100, lambda n: n <= 80, loss, -1) == 0


# ---- option stress stays within what is possible ----

def test_same_day_atm_short_call_loses_at_most_the_move():
    atm = Quote(symbol="C-ATM", underlying="ETH", kind="call", contract_value=0.01, mark_price=3.0, spot_price=SPOT,
                delta=0.5, gamma=0.05, strike=SPOT, product_id=9)  # hours from expiry: ½·gamma·dS² alone is over 3× the move
    ds = SPOT * SC.shock_pct / 100
    loss = stress([Leg(symbol="C-ATM", qty_coin=-5)], {"C-ATM": atm}, SC)["loss_inr"]
    assert 0 < loss <= 5 * ds * SC.usd_inr + 1e-6


@pytest.mark.parametrize("gamma", [0.0, 0.002, 0.05, 1.0])
@pytest.mark.parametrize("kind,deltas", [("call", (0.0, 0.5, 1.0)), ("put", (0.0, -0.5, -1.0))])
def test_option_move_never_leaves_its_bounds(kind, deltas, gamma):
    for delta in deltas:
        q = Quote(symbol="X", underlying="ETH", kind=kind, contract_value=0.01, mark_price=3.0, spot_price=SPOT, delta=delta, gamma=gamma, strike=SPOT)
        for d in (-140.0, 0.0, 140.0):
            limit = d if kind == "call" else -d
            assert min(0.0, limit) <= option_move(q, d) <= max(0.0, limit)
