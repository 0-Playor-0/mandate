"""AI layer tests with Gemini mocked. The live smoke test is in test_live.py."""
import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest

from mandate.ai import IST, Advisor, brief_facts, explain_facts, numbers_supported, parse_task, template_brief, template_explanation
from mandate.engine import Card, CardState, Leg, Order, Quote, Scenario, check_order, stress

NOW = datetime(2026, 12, 17, 22, 0, tzinfo=IST)  # 10 pm IST
ETH = {"ETH": 0.7}


def run(coro):
    return asyncio.run(coro)


class FakeGemini:
    def __init__(self, *replies):
        self.replies, self.calls = list(replies), 0

    async def __call__(self, prompt, schema):
        self.calls += 1
        r = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(r, Exception):
            raise r
        return r


class Clock:
    t = 1000.0

    def __call__(self):
        return self.t


def engine_result(order):
    m = {"ETHUSD": Quote(symbol="ETHUSD", underlying="ETH", kind="perp", contract_value=0.01,
                         mark_price=1400, spot_price=1400, product_id=3136)}
    legs = [Leg(symbol="ETHUSD", qty_coin=0.7)]
    card = Card(allowed_underlyings=["ETH"], max_order_coin=0.35, max_added_loss_inr=5000,
                expires_at=NOW + timedelta(hours=10))
    st = CardState(baseline_stress_inr=stress(legs, m, Scenario())["loss_inr"])
    return check_order(legs, card, st, order, m, Scenario(), NOW)


# ---- draft: fallback parser -----------------------------------------------------

def test_vague_task_asks_with_three_options_from_holding():
    out = run(Advisor(None).draft_card("Hedge my ETH a bit till morning", ETH, NOW))
    assert out["source"] == "template" and out["card"] is None
    opts = out["clarifying_question"]["options"]
    assert [o["size_coin"] for o in opts] == [0.175, 0.35, 0.525]
    assert opts[1]["label"] == "50% (0.35 ETH)"


def test_answer_produces_card_with_morning_expiry_and_default_budget():
    out = run(Advisor(None).draft_card("Hedge my ETH a bit till morning", ETH, NOW, answer_size_coin=0.35))
    card = out["card"]
    assert card["mode"] == "hedge_only" and card["allowed_underlyings"] == ["ETH"]
    assert card["max_order_coin"] == 0.35 and card["max_added_loss_inr"] == 5000
    assert datetime.fromisoformat(card["expires_at"]) == datetime(2026, 12, 18, 8, 0, tzinfo=IST)
    assert out["defaults_used"] == ["max_added_loss_inr"]


@pytest.mark.parametrize("text,expect", [
    ("protect half my eth until 6am, max ₹3,000", dict(size_fraction=0.5, budget_inr=3000, expiry_hhmm_ist="06:00")),
    ("hedge 25% of my ETH for 4 hours, 2k inr", dict(size_fraction=0.25, budget_inr=2000, expiry_hours=4)),
    ("short 0.2 eth to hedge till 11pm", dict(size_coin=0.2, expiry_hhmm_ist="23:00")),
    ("go long 0.1 btc tonight", dict(mode="any", underlyings=["BTC"], size_coin=0.1, expiry_hhmm_ist="23:59")),
])
def test_parse_task_fields(text, expect):
    d = parse_task(text)
    for k, v in expect.items():
        assert getattr(d, k) == v, k
    assert d.size_is_vague is False


# ---- draft: Gemini path ---------------------------------------------------------

GOOD = json.dumps({"underlyings": ["ETH"], "mode": "hedge_only", "size_fraction": None, "size_coin": None,
                   "budget_inr": None, "expiry_hhmm_ist": "08:00", "expiry_hours": None,
                   "size_is_vague": True, "clarifying_question": "Half of your 0.7 ETH?"})


def test_gemini_draft_used_and_cached():
    g = FakeGemini(GOOD)
    a = Advisor(g)
    out = run(a.draft_card("Hedge my ETH a bit till morning", ETH, NOW))
    assert out["source"] == "ai" and out["clarifying_question"]["question"] == "Half of your 0.7 ETH?"
    run(a.draft_card("Hedge my ETH a bit till morning", ETH, NOW, answer_size_coin=0.35))
    assert g.calls == 1  # same text + holdings → cached


def test_gemini_question_with_invented_number_replaced():
    bad_q = GOOD.replace("Half of your 0.7 ETH?", "Hedge 3 ETH?")
    out = run(Advisor(FakeGemini(bad_q)).draft_card("hedge a bit", ETH, NOW))
    assert out["source"] == "ai" and "3 ETH" not in out["clarifying_question"]["question"]


@pytest.mark.parametrize("reply", ["not json", GOOD.replace('"hedge_only"', '"yolo"'),
                                   GOOD.replace('"size_fraction": null', '"size_fraction": 5')])
def test_bad_gemini_draft_falls_back_to_parser(reply):
    out = run(Advisor(FakeGemini(reply)).draft_card("Hedge my ETH a bit till morning", ETH, NOW))
    assert out["source"] == "template" and len(out["clarifying_question"]["options"]) == 3


def test_gemini_error_triggers_cooldown():
    clock, g = Clock(), FakeGemini(RuntimeError("503"))
    a = Advisor(g, clock=clock)
    assert run(a.draft_card("hedge half my eth", ETH, NOW))["source"] == "template"
    run(a.draft_card("hedge 25% of my eth", ETH, NOW))
    assert g.calls == 1 and a.status()["cooling_down"]
    clock.t += 61
    g.replies = [GOOD]
    assert run(a.draft_card("hedge a bit", ETH, NOW))["source"] == "ai"


# ---- explain ------------------------------------------------------------------------

def test_numbers_supported_allows_rounding_only():
    src = '{"loss": 8329.99, "coin": 0.35, "detail": "used 0 + 0.35 vs cap 0.35 ETH"}'
    assert numbers_supported("Loss ₹8,330 on 0.35 ETH", src)
    assert not numbers_supported("Loss ₹9,000", src)


def test_explain_accepts_grounded_ai_text():
    res = engine_result(Order(symbol="ETHUSD", side="sell", size=100))
    text = "Your agent asked to short 1 ETH; it was resized to 0.35 ETH, the card's cap."
    out = run(Advisor(FakeGemini(text)).explain(res))
    assert out == {"text": text, "source": "ai"}


def test_explain_rejects_invented_numbers():
    res = engine_result(Order(symbol="ETHUSD", side="sell", size=100))
    out = run(Advisor(FakeGemini("Resized to 0.5 ETH to save ₹12,345.")).explain(res))
    assert out["source"] == "template" and out["text"].startswith("RESIZE: 1 → 0.35 ETH (35 contracts)")


def test_facts_name_the_rule_that_set_the_size():
    res = engine_result(Order(symbol="ETHUSD", side="sell", size=100))  # breaks R3 and R4 as asked; R4 stops contract 36
    facts = explain_facts(res)
    assert facts["deciding_rule"].startswith("R4 ") and facts["would_be_sent"] == "0.35 ETH (35 contracts)"
    assert template_explanation(res).index("Size cap") < template_explanation(res).index("Hedge only")
    assert explain_facts(engine_result(Order(symbol="ETHUSD", side="sell", size=10)))["deciding_rule"].startswith("none")


@pytest.mark.parametrize("claim", ["0.35 ETH reached Delta.", "0.35 ETH was sent.", "Mandate cut it and 0.35 ETH were sent to Delta."])
def test_explain_rejects_claims_that_an_order_was_placed(claim):
    res = engine_result(Order(symbol="ETHUSD", side="sell", size=100))
    assert run(Advisor(FakeGemini(claim)).explain(res))["source"] == "template"
    ok = "Cut to 0.35 ETH by the size cap; that much would be sent."
    assert run(Advisor(FakeGemini(ok)).explain(res)) == {"text": ok, "source": "ai"}


def test_template_covers_every_decision():
    allow = engine_result(Order(symbol="ETHUSD", side="sell", size=70, reduce_only=True))
    block = engine_result(Order(symbol="ETHUSD", side="buy", size=10))
    assert template_explanation(allow).startswith("ALLOW: sell 0.7 ETH. Reduce-only exit")
    assert template_explanation(block).startswith("BLOCK: nothing would be sent. Hedge only")
    out = run(Advisor(None).explain(block))
    assert out["source"] == "template"


def test_parser_fills_fields_gemini_left_empty():
    no_expiry = GOOD.replace('"expiry_hhmm_ist": "08:00"', '"expiry_hhmm_ist": null')
    out = run(Advisor(FakeGemini(no_expiry)).draft_card("Hedge my ETH a bit till morning, max ₹4,000", ETH, NOW,
                                                         answer_size_coin=0.35))
    assert out["source"] == "ai"
    assert datetime.fromisoformat(out["card"]["expires_at"]) == datetime(2026, 12, 18, 8, 0, tzinfo=IST)
    assert out["card"]["max_added_loss_inr"] == 4000 and out["defaults_used"] == []


@pytest.mark.parametrize("side,size,expect", [
    ("sell", 100, "flip your exposure, long 0.7 ETH → short 0.3 ETH"),
    ("buy", 50, "increase your exposure, long 0.7 ETH → long 1.2 ETH"),
])
def test_explanation_names_the_asset_in_plain_numbers(side, size, expect):
    res = engine_result(Order(symbol="ETHUSD", side=side, size=size))
    facts, text = json.dumps(explain_facts(res), ensure_ascii=False), template_explanation(res)
    for s in (facts, text):
        assert expect in s
        assert "coin" not in s and "0.7000" not in s and "-0.3" not in s
    assert numbers_supported(text, facts)


# ---- morning brief ------------------------------------------------------------------

def brief_log(*orders):
    """(decision, asked, sent, hours after the first order) → facts as the API builds them."""
    from mandate.ledger import Projection, value
    log = [{"kind": "check", "time": (NOW + timedelta(hours=h)).isoformat(), "symbol": "ETHUSD", "side": "sell",
            "underlying": "ETH", "decision": d, "asked_coin": asked, "sent_coin": sent, "spot_usd": 1400,
            "stress_as_asked_inr": 9000, "stress_as_sent_inr": 8000 if d == "BLOCK" else 9000,
            "prev_hash": "", "hash": ""} for d, asked, sent, h in orders]
    return brief_facts(log, value(log, Projection()))


def test_brief_uses_ratios_names_the_asset_and_omits_zero_metrics():
    f = brief_log(("RESIZE", 1, 0.35, 0), ("BLOCK", 5, 0, 1))
    assert f["would_reach_delta"] == "1 of 2 orders" and f["resized"] == "1 of 2 orders"
    assert f["orders"][0]["would_be_sent"] == "0.35 ETH" and "would_be_sent" not in f["orders"][1]
    assert "allowed" not in f and "fills" not in f
    text = template_brief(f)
    assert "1 of 2 orders would reach Delta" in text and "₹1,000" in text
    assert not any(w in text.lower() for w in ("coin", "%", "overnight", "filled", "allowed"))
    assert numbers_supported(text, json.dumps(f))


def test_brief_with_only_a_block_drops_every_zero():
    text = template_brief(brief_log(("BLOCK", 5, 0, 0)))
    assert text.startswith("Your agent tried 1 order: 1 blocked.")
    assert "would reach" not in text and "$" not in text


@pytest.mark.parametrize("hours,expected", [(6, False), (6.1, True)])
def test_brief_says_overnight_only_past_six_hours(hours, expected):
    f = brief_log(("ALLOW", 0.1, 0.1, 0), ("ALLOW", 0.1, 0.1, hours))
    assert f["overnight"] is expected and ("overnight" in template_brief(f)) is expected
    prompts = []

    async def capture(prompt, schema):
        prompts.append(prompt)
        return "Your agent sent 99 orders."  # invented number → still rejected

    assert run(Advisor(capture).brief(f))["source"] == "template"
    assert ("Do not say 'overnight'" in prompts[0]) is not expected
