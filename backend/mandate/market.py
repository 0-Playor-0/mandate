"""Pure shaping of Delta product/ticker responses into what the app uses. No I/O."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def num(x: Any) -> float | None:
    """Delta sends decimals as strings; None/'' stay None."""
    if x is None or x == "":
        return None
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def parse_time(s: str | None) -> datetime | None:
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def greeks(t: dict) -> dict | None:
    g = t.get("greeks")
    if not g:
        return None
    return {k: num(g.get(k)) for k in ("delta", "gamma", "theta", "vega")}


def quotes(t: dict) -> dict:
    q = t.get("quotes") or {}
    return {k: num(q.get(k)) for k in ("best_bid", "best_ask", "bid_iv", "ask_iv", "mark_iv")}


def market_snapshot(product: dict, ticker: dict) -> dict:
    band = ticker.get("price_band") or {}
    funding = num(ticker.get("funding_rate"))
    return {
        "product_id": product["id"],
        "symbol": product["symbol"],
        "contract_type": product["contract_type"],
        "underlying": (product.get("underlying_asset") or {}).get("symbol"),
        "contract_value": num(product.get("contract_value")),
        "contract_unit_currency": product.get("contract_unit_currency"),
        "initial_margin": num(product.get("initial_margin")),
        "maintenance_margin": num(product.get("maintenance_margin")),
        "default_leverage": num(product.get("default_leverage")),
        "tick_size": num(product.get("tick_size")),
        "strike_price": num(product.get("strike_price")),
        "settlement_time": product.get("settlement_time"),
        "mark_price": num(ticker.get("mark_price")),
        "spot_price": num(ticker.get("spot_price")),
        # ASSUMPTION: ticker.funding_rate is the current-interval rate in percent, as shown on Delta's UI.
        "funding_rate": funding,
        "funding_note": None if funding is not None else "funding: not included",
        "greeks": greeks(ticker),
        "quotes": quotes(ticker),
        "oi": num(ticker.get("oi")),
        "mark_vol": num(ticker.get("mark_vol")),
        "price_band": {"lower": num(band.get("lower_limit")), "upper": num(band.get("upper_limit"))},
        # Delta ticker timestamps are microseconds since epoch.
        "ticker_time_us": ticker.get("timestamp"),
    }


def option_chain(
    products: list[dict],
    tickers: list[dict],
    now: datetime | None = None,
    max_expiries: int = 3,
    strikes_per_expiry: int = 8,
) -> dict:
    """Join option tickers with products (for settlement_time + contract specs).

    Keeps unexpired options, the nearest `max_expiries` expiries, and per expiry the
    `strikes_per_expiry` strikes closest to spot (calls and puts for each strike).
    """
    now = now or datetime.now(timezone.utc)
    by_symbol = {p["symbol"]: p for p in products}
    rows = []
    spot = None
    for t in tickers:
        p = by_symbol.get(t.get("symbol"))
        if not p:
            continue  # ticker without a live product (e.g. just expired)
        expiry = parse_time(p.get("settlement_time"))
        if not expiry or expiry <= now:
            continue
        spot = num(t.get("spot_price")) or spot
        rows.append({
            "product_id": p["id"],
            "symbol": p["symbol"],
            "kind": "call" if p["contract_type"] == "call_options" else "put",
            "strike": num(p.get("strike_price")),
            "expiry": p["settlement_time"],
            "contract_value": num(p.get("contract_value")),
            "mark_price": num(t.get("mark_price")),
            "greeks": greeks(t),
            "quotes": quotes(t),
            "oi": num(t.get("oi")),
            "mark_vol": num(t.get("mark_vol")),
        })

    expiries = sorted({r["expiry"] for r in rows}, key=parse_time)[:max_expiries]
    out = []
    for exp in expiries:
        legs = [r for r in rows if r["expiry"] == exp]
        strikes = sorted({r["strike"] for r in legs if r["strike"] is not None})
        if spot is not None:
            strikes = sorted(sorted(strikes, key=lambda k: abs(k - spot))[:strikes_per_expiry])
        keep = set(strikes)
        legs = sorted((r for r in legs if r["strike"] in keep), key=lambda r: (r["strike"], r["kind"]))
        out.append({"expiry": exp, "strikes": strikes, "options": legs})
    return {"spot_price": spot, "expiries": out}


def to_quote(row: dict, underlying: str | None = None, spot: float | None = None):
    """Engine Quote from a market_snapshot() or option_chain() row."""
    from mandate.engine import Quote

    kind = row.get("kind") or {"perpetual_futures": "perp", "call_options": "call", "put_options": "put"}[row["contract_type"]]
    g = row.get("greeks") or {}
    return Quote(
        symbol=row["symbol"],
        underlying=underlying or row["underlying"],
        kind=kind,
        contract_value=row["contract_value"],
        mark_price=row["mark_price"],
        spot_price=spot or row.get("spot_price") or row["mark_price"],
        delta=1.0 if kind == "perp" else g.get("delta") or 0.0,
        gamma=0.0 if kind == "perp" else g.get("gamma") or 0.0,
        strike=row.get("strike") if "strike" in row else row.get("strike_price"),
        product_id=row.get("product_id"),
    )
