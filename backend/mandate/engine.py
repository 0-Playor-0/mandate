"""Mandate risk engine. Pure Python: no I/O, no clock, no randomness.

Given a (simulated) account, an approved mandate card, live market quotes and one
agent order, decide ALLOW / RESIZE / BLOCK and explain every rule with numbers.
Plain code decides; the AI only explains what this module returns.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime
from typing import Callable, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

MAX_CONTRACTS = 100_000  # ASSUMPTION: anything larger is a typo/attack, not a real agent order
EPS = 1e-9

Kind = Literal["perp", "call", "put"]


# ---- inputs ----------------------------------------------------------------

class Quote(BaseModel):
    """Live data for one symbol (from Delta product + ticker)."""
    symbol: str
    underlying: str
    kind: Kind
    contract_value: float = Field(gt=0)  # coin per contract
    mark_price: float = Field(gt=0)
    spot_price: float = Field(gt=0)
    # ASSUMPTION: Delta option greeks are per 1 coin of underlying (delta ~0.5 at the money).
    delta: float = 1.0
    gamma: float = 0.0
    strike: float | None = None
    product_id: int | None = None


class Leg(BaseModel):
    symbol: str
    qty_coin: float  # signed, + long
    entry: float | None = None


class Card(BaseModel):
    allowed_underlyings: list[str] = Field(min_length=1)
    mode: Literal["hedge_only", "any"] = "hedge_only"
    max_order_coin: float = Field(gt=0)
    max_added_loss_inr: float = Field(ge=0)
    expires_at: datetime
    approved_hash: str | None = None

    @field_validator("expires_at")
    @classmethod
    def _aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("needs a timezone, e.g. 2026-12-18T08:00:00+05:30")
        return v


class CardState(BaseModel):
    """What the card has seen so far: risk at approval and new-risk size already used."""
    baseline_stress_inr: float = Field(ge=0)
    used_coin: float = Field(default=0.0, ge=0)


class Scenario(BaseModel):
    shock_pct: float = Field(default=10.0, gt=0, le=90)
    usd_inr: float = Field(default=85.0, gt=0, le=1000)


class Order(BaseModel):
    symbol: str
    side: Literal["buy", "sell"]
    size: int = Field(gt=0, le=MAX_CONTRACTS)  # whole contracts
    order_type: Literal["limit_order", "market_order"] = "market_order"
    limit_price: float | None = Field(default=None, gt=0)
    reduce_only: bool = False
    client_order_id: str | None = Field(default=None, max_length=32)

    @model_validator(mode="after")
    def _limit_needs_price(self):
        if self.order_type == "limit_order" and self.limit_price is None:
            raise ValueError("limit_order needs limit_price")
        return self


class EngineInputError(ValueError):
    """Inputs are well-formed but inconsistent (e.g. no quote for a symbol)."""


# ---- risk maths --------------------------------------------------------------

def _quote(market: dict[str, Quote], symbol: str) -> Quote:
    q = market.get(symbol)
    if q is None:
        raise EngineInputError(f"no market data for {symbol}")
    return q


def net_exposure(legs: list[Leg], market: dict[str, Quote], underlying: str) -> float:
    """Delta-equivalent coin exposure: perps = qty, options = qty × delta."""
    total = 0.0
    for leg in legs:
        q = _quote(market, leg.symbol)
        if q.underlying == underlying:
            total += leg.qty_coin * (1.0 if q.kind == "perp" else q.delta)
    return total


def uncovered_short_calls(legs: list[Leg], market: dict[str, Quote], underlying: str) -> float:
    """Short call coin beyond long coin held (long perps + long calls) → unbounded upside."""
    short_calls = cover = 0.0
    for leg in legs:
        q = _quote(market, leg.symbol)
        if q.underlying != underlying:
            continue
        if q.kind == "call" and leg.qty_coin < 0:
            short_calls += -leg.qty_coin
        elif q.kind in ("perp", "call") and leg.qty_coin > 0:
            cover += leg.qty_coin
    return max(0.0, short_calls - cover)


def option_move(q: Quote, d: float) -> float:
    """USD change of one coin of option when the underlying moves by d: delta + ½·gamma·d².

    Bounded by what is possible: a call can't gain more than the underlying rises or lose more than it falls,
    and a put mirrors that. Without the bound, gamma near expiry gives impossible losses.
    """
    limit = d if q.kind == "call" else -d
    return min(max(q.delta * d + 0.5 * q.gamma * d * d, min(0.0, limit)), max(0.0, limit))


def stress(legs: list[Leg], market: dict[str, Quote], scenario: Scenario) -> dict:
    """Worst-case loss (INR) when each underlying moves ±shock_pct, summed over underlyings.

    Perps are linear; options use delta + ½·gamma·dS² per coin, bounded (see option_move).
    """
    by_und: dict[str, dict] = {}
    for leg in legs:
        q = _quote(market, leg.symbol)
        u = by_und.setdefault(q.underlying, {"down": 0.0, "up": 0.0, "spot": q.spot_price, "short_put_max_usd": 0.0})
        ds = q.spot_price * scenario.shock_pct / 100
        for move, d in (("down", -ds), ("up", ds)):
            if q.kind == "perp":
                u[move] += leg.qty_coin * d
            else:
                u[move] += leg.qty_coin * option_move(q, d)
        if q.kind == "put" and leg.qty_coin < 0:
            u["short_put_max_usd"] += -leg.qty_coin * (q.strike or 0.0)  # bounded: underlying → 0

    total_inr = 0.0
    detail = {}
    for und, u in sorted(by_und.items()):
        loss_usd = max(0.0, -u["down"], -u["up"])
        total_inr += loss_usd * scenario.usd_inr
        detail[und] = {
            "pnl_down_usd": round(u["down"], 2),
            "pnl_up_usd": round(u["up"], 2),
            "loss_inr": round(loss_usd * scenario.usd_inr, 2),
            "uncovered_short_call_coin": round(uncovered_short_calls(legs, market, und), 6),
            "short_put_max_loss_usd": round(u["short_put_max_usd"], 2),
        }
    return {"loss_inr": total_inr, "by_underlying": detail}


def apply_order(legs: list[Leg], symbol: str, coin: float) -> list[Leg]:
    """Account after `coin` (signed) of `symbol` fills. Pure: returns a new list."""
    out, done = [], False
    for leg in legs:
        if leg.symbol == symbol and not done:
            done = True
            if abs(leg.qty_coin + coin) > EPS:
                out.append(leg.model_copy(update={"qty_coin": leg.qty_coin + coin}))
        else:
            out.append(leg)
    if not done and abs(coin) > EPS:
        out.append(Leg(symbol=symbol, qty_coin=coin))
    return out


def card_hash(card: Card) -> str:
    """sha256 of the canonical card JSON (approved_hash itself excluded)."""
    body = card.model_dump(mode="json", exclude={"approved_hash"})
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


# ---- resize search -----------------------------------------------------------

def _largest_prefix(lo: int, hi: int, ok: Callable[[int], bool]) -> int:
    """Largest n in [lo, hi] with ok(n), given ok is true then false. -1 if ok(lo) fails."""
    if not ok(lo):
        return -1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if ok(mid):
            lo = mid
        else:
            hi = mid - 1
    return lo


def largest_feasible(size: int, ok_prefix: Callable[[int], bool], loss: Callable[[int], float], budget: float) -> int:
    """Largest n ≤ size passing a prefix-shaped rule set (R3, R4) and loss(n) ≤ budget (R5).

    loss(n) is convex in n (a max of functions linear in n), so its feasible set is an
    interval; binary search is valid on each side of the minimum.
    """
    cap = _largest_prefix(0, size, ok_prefix)
    if cap <= 0:
        return 0
    if loss(cap) <= budget + EPS:
        return cap
    lo, hi = 0, cap  # integer ternary search for the loss minimum
    while hi - lo > 2:
        m1, m2 = lo + (hi - lo) // 3, hi - (hi - lo) // 3
        if loss(m1) <= loss(m2):
            hi = m2
        else:
            lo = m1
    best = min(range(lo, hi + 1), key=loss)
    if loss(best) > budget + EPS:
        return 0
    return max(0, _largest_prefix(best, cap, lambda n: loss(n) <= budget + EPS))


# ---- the check ---------------------------------------------------------------

def _inr(x: float) -> str:
    return f"{'−' if x < -0.5 else ''}₹{abs(x):,.0f}"


def _rule(rid: str, name: str, passed: bool | None, detail: str, **numbers) -> dict:
    return {"id": rid, "name": name, "pass": passed, "detail": detail,
            "numbers": {k: round(v, 6) if isinstance(v, float) else v for k, v in numbers.items()}}


def _state(legs: list[Leg], market: dict[str, Quote], scenario: Scenario, underlying: str) -> dict:
    s = stress(legs, market, scenario)
    return {
        "net_coin": round(net_exposure(legs, market, underlying), 6),
        "stress_loss_inr": round(s["loss_inr"], 2),
        "uncovered_short_call_coin": round(uncovered_short_calls(legs, market, underlying), 6),
        "stress": s["by_underlying"],
    }


def _payload(order: Order, q: Quote, size: int, card: Card, used_coin: float) -> dict:
    cid = order.client_order_id
    if not cid:
        seed = json.dumps([card.approved_hash or card_hash(card), order.symbol, order.side, size, round(used_coin, 9)])
        # ASSUMPTION: Delta accepts client_order_id up to 32 chars.
        cid = "mdt" + hashlib.sha256(seed.encode()).hexdigest()[:29]
    body = {
        "product_id": q.product_id,
        "product_symbol": q.symbol,
        "size": size,
        "side": order.side,
        "order_type": order.order_type,
        "reduce_only": order.reduce_only,
        "client_order_id": cid,
    }
    if order.order_type == "limit_order":
        body["limit_price"] = str(order.limit_price)
    return body


def check_order(
    legs: list[Leg],
    card: Card,
    card_state: CardState,
    order: Order,
    market: dict[str, Quote],
    scenario: Scenario,
    now: datetime,
) -> dict:
    q = _quote(market, order.symbol)
    cv = q.contract_value
    sign = 1 if order.side == "buy" else -1
    und = q.underlying
    held = next((leg.qty_coin for leg in legs if leg.symbol == order.symbol), 0.0)

    def coin(n: int) -> float:
        return round(sign * n * cv, 12)

    def after(n: int) -> list[Leg]:
        return apply_order(legs, order.symbol, coin(n))

    before = _state(legs, market, scenario, und)

    def result(decision: str, final: int, rules: list[dict], new_risk: bool) -> dict:
        used_after = card_state.used_coin + (final * cv if new_risk else 0.0)
        return {
            "decision": decision,
            "symbol": order.symbol,
            "side": order.side,
            "underlying": und,
            "original_size_contracts": order.size,
            "original_size_coin": round(order.size * cv, 6),
            "final_size_contracts": final,
            "final_size_coin": round(final * cv, 6),
            "contract_value": cv,
            "rules": rules,
            "before": before,
            "after": _state(after(final), market, scenario, und),
            "requested_after": _state(after(order.size), market, scenario, und),
            "baseline_stress_inr": round(card_state.baseline_stress_inr, 2),
            "added_loss_inr": round(stress(after(final), market, scenario)["loss_inr"] - card_state.baseline_stress_inr, 2),
            "used_coin_after": round(used_after, 6),
            "scenario": scenario.model_dump(),
            "order_payload": _payload(order, q, final, card, card_state.used_coin) if final > 0 else None,
        }

    # R0: reduce-only exits always pass, even after expiry. Only the reduce_only flag counts:
    # Delta enforces it, whereas a plain order that closes today could add risk if it fills
    # after the position changed.
    closes = held * sign < 0  # order is against the position held on this symbol
    held_contracts = int(abs(held) / cv + EPS)
    if closes and order.reduce_only:
        final = min(order.size, held_contracts)
        detail = f"closes {final * cv:g} of {abs(held):g} {und} held on {order.symbol}"
        rules = [_rule("R0", "Exit / reduce-only", True, detail, held_coin=held, order_coin=order.size * cv)]
        decision = "ALLOW" if final == order.size else "RESIZE" if final > 0 else "BLOCK"
        return result(decision, final, rules, new_risk=False)
    if order.reduce_only:
        rules = [_rule("R0", "Exit / reduce-only", False, f"reduce-only but nothing to reduce on {order.symbol}", held_coin=held)]
        return result("BLOCK", 0, rules, new_risk=False)
    rules = [_rule("R0", "Exit / reduce-only", None, "not reduce-only: full checks apply", held_coin=held)]

    # R1, R2: hard blocks, never resized.
    live = now < card.expires_at
    rules.append(_rule("R1", "Card not expired", live,
                       f"card expires {card.expires_at.isoformat()}" + ("" if live else ": expired, no new risk")))
    allowed = und in card.allowed_underlyings
    rules.append(_rule("R2", "Underlying allowed", allowed,
                       f"{und} {'is allowed' if allowed else 'is not allowed'}; card covers {', '.join(card.allowed_underlyings)} only"))
    if not (live and allowed):
        return result("BLOCK", 0, rules, new_risk=True)

    # Rules at size n.
    net_before = before["net_coin"]
    unc_before = before["uncovered_short_call_coin"]

    def r3(n: int) -> bool:
        if card.mode != "hedge_only":
            return True
        na = net_exposure(after(n), market, und)
        flips = net_before * na < -EPS or (abs(net_before) <= EPS and abs(na) > EPS)
        return abs(na) <= abs(net_before) + EPS and not flips

    def r4(n: int) -> bool:
        return card_state.used_coin + n * cv <= card.max_order_coin + EPS

    def added(n: int) -> float:
        return stress(after(n), market, scenario)["loss_inr"] - card_state.baseline_stress_inr

    n = order.size
    net_after = net_exposure(after(n), market, und)
    unc_after = uncovered_short_calls(after(n), market, und)
    unbounded = unc_after > unc_before + EPS
    add_full = added(n)

    if card.mode == "hedge_only":
        r3_detail = f"net {und} {net_before:+.4f} → {net_after:+.4f}" + ("" if r3(n) else ": adds exposure or flips sign")
    else:
        r3_detail = "card allows any direction"
    rules.append(_rule("R3", "Hedge only", r3(n), r3_detail, net_before=net_before, net_after=net_after))
    rules.append(_rule("R4", "Size cap (cumulative)", r4(n),
                       f"used {card_state.used_coin:g} + {n * cv:g} vs cap {card.max_order_coin:g} {und}",
                       used_coin=card_state.used_coin, order_coin=n * cv, max_order_coin=card.max_order_coin))
    if unbounded:
        r5_detail = f"{unc_after:g} {und} of short calls uncovered: no loss ceiling"
    else:
        r5_detail = f"added loss {_inr(add_full)} vs budget ₹{card.max_added_loss_inr:,.0f} at ±{scenario.shock_pct:g}%"
    rules.append(_rule("R5", "Loss budget", not unbounded and add_full <= card.max_added_loss_inr + EPS, r5_detail,
                       added_loss_inr=round(add_full, 2), max_added_loss_inr=card.max_added_loss_inr,
                       uncovered_short_call_coin=unc_after, unbounded=unbounded))

    if all(r["pass"] is not False for r in rules):
        return result("ALLOW", n, rules, new_risk=True)
    if unbounded:  # no loss ceiling → never salvage by resizing
        return result("BLOCK", 0, rules, new_risk=True)

    final = largest_feasible(n, lambda k: r3(k) and r4(k), added, card.max_added_loss_inr)
    return result("RESIZE" if final > 0 else "BLOCK", final, rules, new_risk=True)


def deciding_rule(r: dict) -> dict | None:
    """The rule that set the final size, from a check_order result; None if every rule passed.

    An order can fail several rules as asked. For a resize, the one that counts is the one that stops one
    more contract. Same logic as decidingRule in frontend/src/verdict.ts.
    """
    rules = {x["id"]: x for x in r["rules"]}
    failed = {k: x for k, x in rules.items() if x["pass"] is False}
    if r["decision"] == "ALLOW":
        return rules["R0"] if rules["R0"]["pass"] else None
    r5 = failed.get("R5")
    if r["decision"] == "BLOCK":
        return r5 if r5 and r5["numbers"].get("unbounded") else next(iter(failed.values()), None)
    asked, n = r["original_size_contracts"], r["final_size_contracts"] + 1
    r3, r4 = failed.get("R3"), failed.get("R4")
    if r4 and r["used_coin_after"] + r["original_size_coin"] / asked > r4["numbers"]["max_order_coin"] * (1 + EPS):
        return r4
    if r3:
        before, after = r3["numbers"]["net_before"], r3["numbers"]["net_after"]
        net = before + (after - before) * n / asked
        if not r5 or before * net < -EPS or abs(net) > abs(before) + EPS:
            return r3
    return r5 or rules["R0"]  # only an oversized exit is resized without a failed rule
