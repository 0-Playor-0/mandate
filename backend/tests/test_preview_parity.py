"""The browser's live preview must give the engine's answer. Random orders go through both.

PARITY_CASES=20000 runs the long version.
"""
import json
import os
import random
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from mandate.engine import Card, CardState, Leg, Order, Quote, Scenario, check_order, deciding_rule, stress

PREVIEW = Path(__file__).resolve().parents[2] / "frontend" / "src" / "preview.ts"
NOW = datetime(2026, 12, 17, 10, tzinfo=timezone.utc)
KIND = {"perp": "perpetual_futures", "call": "call_options", "put": "put_options"}
RULES = """
import { readFileSync } from 'node:fs'
const { decidingRule } = await import(process.argv[1])
console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(([r, cap]) => decidingRule(r, cap))))
"""
SCRIPT = """
import { readFileSync } from 'node:fs'
const { previewCheck } = await import(process.argv[1])
const out = JSON.parse(readFileSync(0, 'utf8')).map((c) => {
  const p = previewCheck(c)
  return [p.status, p.final, p.risk?.addedFinal ?? null]
})
console.log(JSON.stringify(out))
"""


def quote(rng: random.Random, symbol: str, und: str, kind: str, spot: float) -> Quote:
    d = 1.0 if kind == "perp" else round(rng.uniform(0, 1) * (1 if kind == "call" else -1), 4)
    # Log-uniform gamma: calm options and same-day at-the-money ones, where delta-gamma alone explodes.
    g = 0.0 if kind == "perp" else round(10 ** rng.uniform(-5, -0.5), 6)
    return Quote(symbol=symbol, underlying=und, kind=kind, contract_value=0.01 if und == "ETH" else 0.001,
                 mark_price=spot if kind == "perp" else 20.0, spot_price=spot, delta=d, gamma=g, strike=None if kind == "perp" else spot)


def case(rng: random.Random):
    eth, btc = rng.uniform(1000, 4000), rng.uniform(30_000, 100_000)
    qs = [quote(rng, "ETHUSD", "ETH", "perp", eth), quote(rng, "BTCUSD", "BTC", "perp", btc),
          quote(rng, "C1", "ETH", "call", eth), quote(rng, "C2", "ETH", "call", eth), quote(rng, "P1", "ETH", "put", eth)]
    market = {q.symbol: q for q in qs}
    legs = [Leg(symbol=s, qty_coin=round(rng.choice([-1, 1]) * rng.randint(1, 300) * market[s].contract_value, 6))
            for s in rng.sample(sorted(market), rng.randint(0, 3))]
    card = Card(allowed_underlyings=rng.choice([["ETH"], ["ETH"], ["BTC", "ETH"]]), mode=rng.choice(["hedge_only", "hedge_only", "any"]),
                max_order_coin=round(rng.uniform(0.05, 6), 3), max_added_loss_inr=rng.choice([0, 1000, 5000, 50_000]),
                expires_at=NOW + timedelta(hours=rng.choice([-1, 5, 5, 5, 5, 5])))
    sc = Scenario(shock_pct=rng.choice([5, 10, 10, 25]))
    state = CardState(baseline_stress_inr=stress(legs, market, sc)["loss_inr"] if rng.random() < 0.7 else rng.uniform(0, 30_000),
                      used_coin=rng.choice([0.0, 0.0, round(rng.uniform(0, card.max_order_coin), 2)]))
    order = Order(symbol=rng.choice(sorted(market)), side=rng.choice(["buy", "sell"]), size=rng.randint(1, 800), reduce_only=rng.random() < 0.15)
    return legs, card, state, order, market, sc


def browser_input(legs, card, state, order, market, sc) -> dict:
    return {
        "legs": [{"symbol": x.symbol, "qty": x.qty_coin} for x in legs], "card": card.model_dump(mode="json"),
        "baseline": state.baseline_stress_inr, "usedCoin": state.used_coin, "symbol": order.symbol, "side": order.side,
        "size": order.size, "reduceOnly": order.reduce_only, "scenario": sc.model_dump(), "now": NOW.timestamp() * 1000,
        "market": {q.symbol: {"symbol": q.symbol, "contract_type": KIND[q.kind], "underlying": q.underlying, "contract_value": q.contract_value,
                              "mark_price": q.mark_price, "spot_price": q.spot_price,
                              "greeks": None if q.kind == "perp" else {"delta": q.delta, "gamma": q.gamma}} for q in market.values()},
    }


def run_node(script: str, module: Path, data) -> list:
    if not shutil.which("node"):
        pytest.skip("node is not installed")
    p = subprocess.run(["node", "--input-type=module", "-e", script, module.as_uri()], input=json.dumps(data),
                       capture_output=True, text=True, timeout=300)
    if "ERR_UNKNOWN_FILE_EXTENSION" in p.stderr:
        pytest.skip("this Node cannot run TypeScript")
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)


@pytest.fixture(scope="module")
def cases():
    rng = random.Random(7)
    return [case(rng) for _ in range(int(os.getenv("PARITY_CASES", "2000")))]


def test_both_copies_name_the_same_deciding_rule(cases):
    results = [check_order(*c, NOW) for c in cases]
    said = run_node(RULES, PREVIEW.with_name("verdict.ts"), [[r, c[1].max_order_coin] for r, c in zip(results, cases)])
    for r, text in zip(results, said, strict=True):
        rule = deciding_rule(r)
        assert text.startswith(rule["id"] if rule else "all rules pass"), (text, rule, r["rules"])


def test_preview_and_engine_agree(cases):
    previews = run_node(SCRIPT, PREVIEW, [browser_input(*c) for c in cases])
    bad, seen = [], set()
    for c, (status, final, added) in zip(cases, previews, strict=True):
        r = check_order(*c, NOW)
        decision = "PASS" if r["decision"] == "ALLOW" else r["decision"]
        seen.add(decision)
        if (decision, r["final_size_contracts"]) != (status, final) or (added is not None and abs(added - r["added_loss_inr"]) > 0.02):
            bad.append((decision, r["final_size_contracts"], r["added_loss_inr"], status, final, added, c[3]))
    assert seen == {"PASS", "RESIZE", "BLOCK"}
    assert not bad, f"{len(bad)} of {len(cases)} differ, e.g. {bad[:3]}"
