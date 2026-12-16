"""Hash-chained decision log and the value-for-Delta numbers derived from it. Pure: no I/O."""
from __future__ import annotations

import hashlib
import json
from typing import Any

from pydantic import BaseModel, Field

GENESIS = "0" * 64


def _digest(prev_hash: str, body: dict) -> str:
    canon = json.dumps(body, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256((prev_hash + canon).encode()).hexdigest()


def append(log: list[dict], body: dict) -> dict:
    """Append an entry; it stores the previous entry's hash and its own hash over both."""
    prev = log[-1]["hash"] if log else GENESIS
    body = {"seq": len(log) + 1, **body}
    entry = {**body, "prev_hash": prev, "hash": _digest(prev, body)}
    log.append(entry)
    return entry


def verify(log: list[dict]) -> bool:
    prev = GENESIS
    for e in log:
        body = {k: v for k, v in e.items() if k not in ("prev_hash", "hash")}
        if e["prev_hash"] != prev or e["hash"] != _digest(prev, body):
            return False
        prev = e["hash"]
    return True


def check_entry(result: dict, reduce_only: bool, explanation_source: str, spot_usd: float, time_iso: str) -> dict:
    """What the log keeps from one engine decision."""
    return {
        "kind": "check",
        "time": time_iso,
        "symbol": result["symbol"],
        "side": result["side"],
        "underlying": result["underlying"],
        "reduce_only": reduce_only,
        "asked_contracts": result["original_size_contracts"],
        "asked_coin": result["original_size_coin"],
        "decision": result["decision"],
        "sent_contracts": result["final_size_contracts"],
        "sent_coin": result["final_size_coin"],
        "added_loss_inr": result["added_loss_inr"],
        "stress_as_asked_inr": result["requested_after"]["stress_loss_inr"],
        "stress_as_sent_inr": result["after"]["stress_loss_inr"],
        "spot_usd": spot_usd,
        "explanation_source": explanation_source,
    }


class Projection(BaseModel):
    """Editable assumptions for scaling one session's measured rates up to Delta."""
    agent_traders: int = Field(default=1000, ge=0, le=10_000_000)
    orders_per_trader_day: float = Field(default=20, ge=0, le=100_000)
    fee_pct: float = Field(default=0.05, ge=0, le=5)  # ASSUMPTION: taker fee %, not Delta's quoted figure


def value(log: list[dict], p: Projection) -> dict:
    checks = [e for e in log if e["kind"] == "check"]
    n = len(checks)
    counts = {d: sum(e["decision"] == d for e in checks) for d in ("ALLOW", "RESIZE", "BLOCK")}
    resized = [e for e in checks if e["decision"] == "RESIZE"]
    kept_usd = sum(e["sent_coin"] * e["spot_usd"] for e in resized)
    # Per order: stress loss as asked minus as sent. An order whose safer version carries
    # more stress (e.g. a hedge trimmed back) counts as 0, never as negative "prevention".
    prevented = sum(max(0.0, e["stress_as_asked_inr"] - e["stress_as_sent_inr"])
                    for e in checks if e["decision"] in ("RESIZE", "BLOCK"))
    reached = counts["ALLOW"] + counts["RESIZE"]

    out: dict[str, Any] = {
        "orders_checked": n,
        "counts": counts,
        "reached_delta_pct": round(100 * reached / n, 1) if n else None,
        "volume_kept_usd": round(kept_usd, 2),
        "loss_prevented_inr": round(prevented, 2),
        "fills": sum(e["kind"] == "fill" for e in log),
        "chain_ok": verify(log),
        "projection": None,
    }
    if n:
        resize_rate = counts["RESIZE"] / n
        kept_per_resize = kept_usd / counts["RESIZE"] if counts["RESIZE"] else 0.0
        daily_orders = p.agent_traders * p.orders_per_trader_day
        daily_kept = daily_orders * resize_rate * kept_per_resize
        out["projection"] = {
            "inputs": p.model_dump(),
            "measured_resize_rate_pct": round(100 * resize_rate, 1),
            "measured_kept_usd_per_resize": round(kept_per_resize, 2),
            "daily_agent_orders": round(daily_orders),
            "daily_volume_kept_usd": round(daily_kept, 2),
            "daily_fee_revenue_kept_usd": round(daily_kept * p.fee_pct / 100, 2),
        }
    return out
