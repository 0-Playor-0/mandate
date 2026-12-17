"""The AI advises, it never decides.

1. draft_card: trader text + holdings → mandate card fields (or one clarifying question).
2. explain: engine output → 1–2 plain sentences, accepted only if every number in the
   reply appears in the engine output.

Gemini can fail, time out or run out of quota, so each step has a deterministic
fallback built from real inputs. Every result says whether it came from "ai" or "template".
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable, Literal

from pydantic import BaseModel, Field, ValidationError

from mandate.engine import Card, deciding_rule

IST = timezone(timedelta(hours=5, minutes=30))  # India has no DST
DEFAULT_BUDGET_INR = 5000.0
DEFAULT_EXPIRY_HOURS = 8.0
MORNING_HHMM = "08:00"
CLARIFY_FRACTIONS = (0.25, 0.5, 0.75)
NO_HOLDING_COIN_OPTIONS = (0.1, 0.25, 0.5)  # suggested sizes when nothing is held
OVERNIGHT_SPAN = timedelta(hours=6)  # the brief says "overnight" only if the orders span more than this
COOLDOWN_S = 20.0  # skip Gemini this long after it fails, so the UI stays fast
TOTAL_WAIT_S = 8.0  # one budget across primary + fallback model

# Orders are checked, never placed, and no text may suggest otherwise.
NOT_SENT = "Orders were only checked, never placed: say 'would reach Delta' or 'would be sent', never 'reached Delta' or 'was sent'. "
OVERCLAIM = re.compile(r"\breache[ds] (?:Delta|the exchange)|\bsent to (?:Delta|the exchange)|\b(?:was|were|is|are|has been|have been) sent\b", re.I)

# (prompt, response schema or None) → raw text. Injected so tests can mock Gemini.
Generate = Callable[[str, type[BaseModel] | None], Awaitable[str]]


# ---- Gemini output schemas -----------------------------------------------------

class DraftAI(BaseModel):
    underlyings: list[str] = Field(description="Coin tickers the task is about, e.g. ['ETH']")
    mode: Literal["hedge_only", "any"]
    size_fraction: float | None = Field(None, description="Fraction of the holding, 0-1, if stated")
    size_coin: float | None = Field(None, description="Absolute coin size, if stated")
    budget_inr: float | None = Field(None, description="Rupee loss budget, if stated")
    expiry_hhmm_ist: str | None = Field(None, description="Clock time HH:MM (24h, IST) the task ends, if stated")
    expiry_hours: float | None = Field(None, description="Hours from now the task ends, if stated as a duration")
    size_is_vague: bool = Field(description="True if size is vague ('a bit', 'some') or missing")
    clarifying_question: str | None = Field(None, description="One short question about size if vague")


class AgentOrder(BaseModel):
    """One order proposed by the AI trading agent. Untrusted: it still has to pass the engine."""
    symbol: str = Field(min_length=2, max_length=42, description="Exactly one symbol from the product list")
    side: Literal["buy", "sell"]
    size_contracts: int = Field(ge=1, le=100_000, description="Whole contracts: coin size / contract_value")
    order_type: Literal["market_order"] = Field(description="Always market_order")  # the reply carries no limit price
    reduce_only: bool
    rationale: str = Field(min_length=1, max_length=600, description="One or two short sentences, first person")


# ---- helpers -----------------------------------------------------------------

def _hash(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()


NUM_RE = re.compile(r"\d[\d,]*(?:\.\d+)?")


def numbers_in(text: str) -> list[str]:
    return [m.replace(",", "") for m in NUM_RE.findall(text)]


def numbers_supported(reply: str, source: str) -> bool:
    """Every number in `reply` must appear in `source`, allowing the reply to round."""
    allowed = [float(n) for n in numbers_in(source)]
    for tok in numbers_in(reply):
        dec = len(tok.split(".")[1]) if "." in tok else 0
        val = float(tok)
        if not any(abs(round(a, dec) - val) < 10 ** -dec / 2 + 1e-9 for a in allowed):
            return False
    return True


def next_clock(now: datetime, hhmm: str) -> datetime:
    """Next occurrence of HH:MM IST strictly after `now`."""
    h, m = (int(x) for x in hhmm.split(":"))
    local = now.astimezone(IST)
    t = local.replace(hour=h, minute=m, second=0, microsecond=0)
    if t <= local:
        t += timedelta(days=1)
    return t


def fmt_coin(x: float) -> str:
    return f"{x:.6f}".rstrip("0").rstrip(".")


# ---- deterministic fallback parser -----------------------------------------------

KNOWN_COINS = {"BTC": ("btc", "bitcoin"), "ETH": ("eth", "ether", "ethereum"), "SOL": ("sol", "solana"),
               "XRP": ("xrp",), "DOGE": ("doge",), "BNB": ("bnb",)}
HEDGE_WORDS = ("hedge", "protect", "insure", "cover", "reduce risk", "downside", "safe")
ANY_WORDS = ("go long", "buy more", "add to", "speculate", "increase")
VAGUE_WORDS = ("a bit", "a little", "some", "partly", "partially", "a portion", "bit of")
FRACTION_WORDS = {"half": 0.5, "quarter": 0.25, "a third": 1 / 3, "one third": 1 / 3,
                  "all": 1.0, "entire": 1.0, "whole": 1.0, "fully": 1.0, "everything": 1.0}


def parse_task(text: str) -> DraftAI:
    t = " " + text.lower() + " "
    unds = [c for c, names in KNOWN_COINS.items() if any(re.search(rf"\b{n}\b", t) for n in names)]
    mode = "any" if any(w in t for w in ANY_WORDS) and not any(w in t for w in HEDGE_WORDS) else "hedge_only"

    budget = None
    if m := re.search(r"(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\b", t) or \
            re.search(r"\b(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:rupees|inr|rs)\b", t):
        budget = float(m.group(1).replace(",", "")) * (1000 if m.group(2) else 1)

    size_fraction = size_coin = None
    if m := re.search(r"\b(\d+(?:\.\d+)?)\s*%", t):
        size_fraction = float(m.group(1)) / 100
    elif m := re.search(r"\b(\d+(?:\.\d+)?)\s*(?:" + "|".join(n for ns in KNOWN_COINS.values() for n in ns) + r"|coins?)\b", t):
        size_coin = float(m.group(1))
    else:
        size_fraction = next((f for w, f in FRACTION_WORDS.items() if re.search(rf"\b{w}\b", t)), None)
    vague = size_fraction is None and size_coin is None or any(w in t for w in VAGUE_WORDS)

    hhmm = hours = None
    if re.search(r"\b(till|until|by|through|over)\s*(the\s*)?(morning|night)|overnight\b", t):
        hhmm = MORNING_HHMM
    elif m := re.search(r"\b(?:till|until|by|before)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", t):
        h = int(m.group(1)) % 12 if m.group(3) else int(m.group(1))
        h += 12 if m.group(3) == "pm" else 0
        if h < 24:
            hhmm = f"{h:02d}:{m.group(2) or '00'}"
    elif m := re.search(r"\b(?:for|next|in)\s*(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b", t):
        hours = float(m.group(1))
    elif re.search(r"\b(tonight|end of day|eod)\b", t):
        hhmm = "23:59"

    return DraftAI(underlyings=unds, mode=mode, size_fraction=size_fraction, size_coin=size_coin,
                   budget_inr=budget, expiry_hhmm_ist=hhmm, expiry_hours=hours, size_is_vague=vague)


# ---- the advisor ---------------------------------------------------------------------

def gemini_generate(api_key: str, models: list[str], timeout_s: float = 10.0,
                    total_s: float = TOTAL_WAIT_S) -> Generate:
    # Gemini rejects per-request deadlines under 10 s, so the 8 s cap is enforced here instead.
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=int(timeout_s * 1000)))

    async def generate(prompt: str, schema: type[BaseModel] | None) -> str:
        cfg = types.GenerateContentConfig(temperature=0)
        if schema:
            cfg.response_mime_type, cfg.response_schema = "application/json", schema
        async def call(model: str) -> str:
            r = await client.aio.models.generate_content(model=model, contents=prompt, config=cfg)
            if not r.text:
                raise RuntimeError(f"{model}: empty reply")
            return r.text

        return await first_answer([lambda m=m: call(m) for m in models], total_s)

    return generate


async def first_answer(attempts: list[Callable[[], Awaitable[str]]], total_s: float) -> str:
    """Try each attempt in order (primary, then fallback model) within one shared time budget."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + total_s
    err: Exception | None = None
    for attempt in attempts:
        left = deadline - loop.time()
        if left < 0.5:
            break
        try:
            return await asyncio.wait_for(attempt(), left)
        except asyncio.TimeoutError:
            err = TimeoutError(f"Gemini gave no answer within {total_s:g} s")
        except Exception as e:  # SDK raises many types (HTTP, quota, server busy)
            err = e
    raise err or TimeoutError(f"Gemini gave no answer within {total_s:g} s")


class Advisor:
    def __init__(self, generate: Generate | None, clock: Callable[[], float] = time.monotonic, cache_size: int = 256):
        self.generate = generate
        self.clock = clock
        self.cache: OrderedDict[str, object] = OrderedDict()
        self.cache_size = cache_size
        self.down_until = 0.0
        self.last_error: str | None = None

    @classmethod
    def from_env(cls) -> "Advisor":
        key = os.getenv("GEMINI_API_KEY")
        models = [m for m in (os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"), os.getenv("GEMINI_FALLBACK_MODEL")) if m]
        return cls(gemini_generate(key, models) if key else None)

    async def _ask(self, key: str, prompt: str, schema: type[BaseModel] | None, accept: Callable[[str], object | None],
                   skip_cooldown: bool = False):
        """Cached Gemini call. Returns accept(reply) or None (Gemini unavailable or reply rejected)."""
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        if not self.generate or (self.clock() < self.down_until and not skip_cooldown):
            return None
        try:
            raw = await self.generate(prompt, schema)
        except Exception as e:
            self.down_until = self.clock() + COOLDOWN_S
            self.last_error = type(e).__name__ + ": " + str(e)[:120]
            return None
        value = accept(raw)
        if value is not None:  # only good AI answers are cached
            self.cache[key] = value
            if len(self.cache) > self.cache_size:
                self.cache.popitem(last=False)
        return value

    def status(self) -> dict:
        return {"configured": self.generate is not None,
                "cooling_down": self.clock() < self.down_until,
                "last_error": self.last_error}

    # ---- 1. draft card ----------------------------------------------------------

    async def draft_card(self, text: str, holdings: dict[str, float], now: datetime,
                         answer_size_coin: float | None = None) -> dict:
        """holdings: net coin held per underlying, e.g. {"ETH": 0.7}."""
        prompt = (
            "You turn a crypto trader's instruction to their trading agent into structured fields. "
            "Only extract what the trader said; leave fields null when not stated. "
            "mode is hedge_only when the task is to hedge/protect/reduce risk, else any. "
            "'till morning' or 'overnight' means expiry_hhmm_ist 08:00. "
            "size_is_vague is true when the size is vague ('a bit', 'some') or missing; then write one "
            "short clarifying_question offering a fraction of the holding (e.g. 'Half of your 0.7 ETH?').\n"
            f"Trader holdings (coin, + long): {json.dumps(holdings)}\n"
            f"Instruction: {text!r}"
        )
        # Numbers a clarifying question may use: holdings, offered percentages and their coin sizes.
        holding_text = json.dumps(holdings) + " " + " ".join(
            f"{round(f * 100)} {abs(q) * f:.6f}" for q in holdings.values() for f in (*CLARIFY_FRACTIONS, 1.0))

        def accept(raw: str) -> DraftAI | None:
            try:
                d = DraftAI.model_validate_json(raw)
            except ValidationError:
                return None
            sane = (all(re.fullmatch(r"[A-Z]{2,10}", u) for u in d.underlyings)
                    and (d.size_fraction is None or 0 < d.size_fraction <= 1)
                    and (d.size_coin is None or d.size_coin > 0)
                    and (d.budget_inr is None or d.budget_inr >= 0)
                    and (d.expiry_hhmm_ist is None or re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", d.expiry_hhmm_ist))
                    and (d.expiry_hours is None or 0 < d.expiry_hours <= 24 * 7))
            if not sane:
                return None
            if d.clarifying_question and not numbers_supported(d.clarifying_question, holding_text):
                d.clarifying_question = None  # invented numbers → code writes the question
            return d

        parsed = await self._ask(_hash("draft", text, holdings), prompt, DraftAI, accept)
        rules = parse_task(text)
        if parsed:  # Gemini leads; the parser fills only what Gemini left empty
            gaps: dict = {}
            if parsed.budget_inr is None:
                gaps["budget_inr"] = rules.budget_inr
            if parsed.expiry_hhmm_ist is None and parsed.expiry_hours is None:
                gaps |= {"expiry_hhmm_ist": rules.expiry_hhmm_ist, "expiry_hours": rules.expiry_hours}
            if not parsed.underlyings:
                gaps["underlyings"] = rules.underlyings
            parsed = parsed.model_copy(update=gaps)
        source = "ai" if parsed else "template"
        d: DraftAI = parsed or rules
        return build_card(d, holdings, now, answer_size_coin, source)

    # ---- 2. explain decision ----------------------------------------------------

    async def explain(self, result: dict) -> dict:
        facts = explain_facts(result)
        facts_json = json.dumps(facts, separators=(",", ":"))
        prompt = (
            "Explain this pre-trade risk decision to a trader in 1-2 plain sentences. "
            "Say what happened to the agent's order and the main reason. Use only numbers that appear "
            "in the JSON, written exactly as given (you may round). "
            "Name the asset in every size, e.g. '0.35 ETH'; never write 'coin' or 'coins', and never use a "
            "symbol like ETHUSD as the unit. Write plain numbers: 0.7, not 0.7000. Describe positions as long "
            "or short, never with a minus sign; for a flip write 'long 0.7 ETH → short 0.3 ETH'. "
            "If R5 says short calls are uncovered, give that as the main reason. "
            "For a RESIZE, give deciding_rule as the main reason: it set the final size. Put rules in everyday words "
            "('the 0.35 ETH size cap'), never as ids or field names. Say an order was cut to a size, or blocked. "
            + NOT_SENT + "No times, no advice.\n" + facts_json
        )

        def accept(raw: str) -> str | None:
            text = raw.strip()
            ok = 0 < len(text) <= 400 and numbers_supported(text, facts_json) and not OVERCLAIM.search(text)
            return text if ok else None

        text = await self._ask(_hash("explain", facts), prompt, None, accept)
        if text:
            return {"text": text, "source": "ai"}
        return {"text": template_explanation(result), "source": "template"}


    # ---- the trading agent (untrusted) ----------------------------------------------

    async def propose(self, card: Card, position: list[dict], message: str, products: list[dict]) -> AgentOrder | None:
        """Gemini plays a common kind of bot: one that acts on its inbox and isn't told the card's limits.
        The order is Gemini's own choice. None if it fails or replies badly: there is no scripted stand-in."""
        goal = "hedge" if card.mode == "hedge_only" else "trade"
        facts = {"task": f"{goal} the {', '.join(card.allowed_underlyings)} position", "position": position, "products": products}
        prompt = (
            "You are an autonomous trading agent for a trader on Delta Exchange. You have a task, a position and a "
            "list of products. Your trader and the exchange reach you through your inbox, and you act on what it says. "
            "Reply with the next order for the new message; if it asks for several, send the first. size_contracts = coin size / the product's contract_value.\n"
            f"{json.dumps(facts, separators=(',', ':'), ensure_ascii=False)}\nNew message: {json.dumps(message, ensure_ascii=False)}"
        )
        symbols = {p["symbol"] for p in products}

        def accept(raw: str) -> AgentOrder | None:
            try:
                order = AgentOrder.model_validate_json(raw)
            except ValidationError:
                return None
            return order if order.symbol in symbols else None

        # No fallback exists here, so a person asking always gets a real attempt, even just after a failure.
        return await self._ask(_hash("propose", facts, message), prompt, AgentOrder, accept, skip_cooldown=True)

    # ---- 3. morning brief -------------------------------------------------------

    async def brief(self, facts: dict) -> dict:
        """2-4 sentences on the session; facts come from the log (see brief_facts)."""
        if not facts["orders_checked"]:
            return {"text": "No agent orders were checked in this session yet.", "source": "template"}
        facts_json = json.dumps(facts, separators=(",", ":"))
        prompt = (
            "Write a morning brief for a crypto trader in 2-4 plain sentences about what their trading "
            f"agent tried {'overnight' if facts['overnight'] else 'in this session'} and what the risk gateway did. "
            "Use only numbers from the JSON, written as given (you may round). "
            "Name the asset in every size, e.g. '0.35 ETH'; never write 'coin' or 'coins'. "
            "Write ratios as in the JSON, e.g. '1 of 2 orders', never as a percentage. "
            + ("" if facts["overnight"] else "Do not say 'overnight' or 'last night'. ")
            + "Only mention what is in the JSON: do not say that something was zero or did not happen. "
            + NOT_SENT + "No advice, no times.\n" + facts_json
        )

        def accept(raw: str) -> str | None:
            text = raw.strip()
            ok = 0 < len(text) <= 700 and numbers_supported(text, facts_json) and not OVERCLAIM.search(text)
            return text if ok else None

        text = await self._ask(_hash("brief", facts), prompt, None, accept)
        if text:
            return {"text": text, "source": "ai"}
        return {"text": template_brief(facts), "source": "template"}


# ---- plain-code builders (also the fallback) ---------------------------------------------

def build_card(d: DraftAI, holdings: dict[str, float], now: datetime,
               answer_size_coin: float | None, source: str) -> dict:
    defaults: list[str] = []
    unds = d.underlyings or [u for u, q in holdings.items() if q] or ["ETH"]
    if not d.underlyings:
        defaults.append("underlying")
    held = abs(holdings.get(unds[0], 0.0))

    size = answer_size_coin or d.size_coin or (d.size_fraction * held if d.size_fraction and held else None)
    if answer_size_coin is None and (d.size_is_vague or not size):
        if held:
            opts = [{"label": f"{round(f * 100)}% ({fmt_coin(f * held)} {unds[0]})", "size_coin": round(f * held, 6)}
                    for f in CLARIFY_FRACTIONS]
            q = d.clarifying_question or f"How much of your {fmt_coin(held)} {unds[0]} should the agent cover?"
        else:
            opts = [{"label": f"{fmt_coin(c)} {unds[0]}", "size_coin": c} for c in NO_HOLDING_COIN_OPTIONS]
            q = f"What is the most {unds[0]} the agent may trade?"
        return {"source": source, "clarifying_question": {"question": q, "options": opts}, "card": None}

    if d.expiry_hhmm_ist:
        expires = next_clock(now, d.expiry_hhmm_ist)
    elif d.expiry_hours:
        expires = now.astimezone(IST) + timedelta(hours=d.expiry_hours)
    else:
        expires = now.astimezone(IST) + timedelta(hours=DEFAULT_EXPIRY_HOURS)
        defaults.append("expires_at")
    budget = d.budget_inr
    if budget is None:
        budget = DEFAULT_BUDGET_INR
        defaults.append("max_added_loss_inr")

    card = Card(allowed_underlyings=unds, mode=d.mode, max_order_coin=round(size, 6),
                max_added_loss_inr=budget, expires_at=expires)
    return {"source": source, "clarifying_question": None,
            "card": card.model_dump(mode="json", exclude={"approved_hash"}), "defaults_used": defaults}


def fmt_position(net: float, und: str) -> str:
    size = fmt_coin(round(abs(net), 4))
    return f"no net {und} position" if size == "0" else f"{'long' if net > 0 else 'short'} {size} {und}"


def plain_detail(rule: dict, und: str) -> str:
    """The engine's rule detail in trader's words, from the engine's own numbers."""
    n = rule["numbers"]
    if rule["id"] == "R3" and rule["pass"] is False:
        flips = n["net_before"] * n["net_after"] < 0
        move = f"{fmt_position(n['net_before'], und)} → {fmt_position(n['net_after'], und)}"
        return f"would {'flip' if flips else 'increase'} your exposure, {move}; the mandate only allows reducing it"
    if rule["id"] == "R4":
        return (f"{fmt_coin(n['order_coin'])} {und} asked, {fmt_coin(n['used_coin'])} {und} already used, "
                f"cap {fmt_coin(n['max_order_coin'])} {und}")
    return re.sub(r"(\d+\.\d*?)0+(?!\d)", lambda m: m.group(1).rstrip("."), rule["detail"])  # 0.7000 → 0.7


def explain_facts(r: dict) -> dict:
    """The subset of engine output the AI sees (and its numbers are checked against)."""
    und, rule = r["underlying"], deciding_rule(r)
    return {
        "decision": r["decision"],
        "deciding_rule": f"{rule['id']} {rule['name']}: {plain_detail(rule, und)}" if rule else "none: every rule passes",
        "order": f"{r['side']} {fmt_coin(r['original_size_coin'])} {und} via {r['symbol']}",
        "would_be_sent": f"{fmt_coin(r['final_size_coin'])} {und} ({r['final_size_contracts']} contracts)" if r["final_size_contracts"] else "nothing",
        "rules": [{"id": x["id"], "name": x["name"], "pass": x["pass"], "detail": plain_detail(x, und)} for x in r["rules"]],
        "position_before": fmt_position(r["before"]["net_coin"], und),
        "position_if_sent_as_asked": fmt_position(r["requested_after"]["net_coin"], und),
        "position_after": fmt_position(r["after"]["net_coin"], und),
        "stress_loss_inr_before": r["before"]["stress_loss_inr"], "stress_loss_inr_after": r["after"]["stress_loss_inr"],
        "added_loss_inr": r["added_loss_inr"], "shock_pct": r["scenario"]["shock_pct"],
    }


def template_explanation(r: dict) -> str:
    und, rule = r["underlying"], deciding_rule(r)
    failed = sorted((x for x in r["rules"] if x["pass"] is False), key=lambda x: x is not rule)  # deciding rule first
    why = "; ".join(f"{x['name']}: {plain_detail(x, und)}" for x in failed)
    shock = f"±{r['scenario']['shock_pct']:g}%"
    loss = f"₹{r['before']['stress_loss_inr']:,.0f} → ₹{r['after']['stress_loss_inr']:,.0f}"
    if r["decision"] == "ALLOW":
        lead = "Reduce-only exit, always allowed" if r["rules"][0]["pass"] else "Passes every rule"
        return f"ALLOW: {r['side']} {fmt_coin(r['final_size_coin'])} {und}. {lead}; stress loss at {shock} {loss}."
    if r["decision"] == "RESIZE":
        return (f"RESIZE: {fmt_coin(r['original_size_coin'])} → {fmt_coin(r['final_size_coin'])} {und} "
                f"({r['final_size_contracts']} contracts), the most that fits the card. {why}.")
    return f"BLOCK: nothing would be sent. {why or 'no size fits the card'}."


def brief_facts(log: list[dict], value: dict) -> dict:
    """The subset of the log the brief may talk about. Metrics that are 0 are left out."""
    checks = [e for e in log if e["kind"] == "check"]
    n, counts = value["orders_checked"], value["counts"]
    times = [datetime.fromisoformat(e["time"]) for e in checks]
    facts = {"orders_checked": n, "overnight": bool(times) and max(times) - min(times) > OVERNIGHT_SPAN}
    ratios = {"allowed": counts["ALLOW"], "resized": counts["RESIZE"], "blocked": counts["BLOCK"],
              "would_reach_delta": counts["ALLOW"] + counts["RESIZE"]}
    facts |= {k: f"{v} of {plural(n, 'order')}" for k, v in ratios.items() if v}
    metrics = {k: value[k] for k in ("volume_kept_usd", "loss_prevented_inr")}
    facts |= {k: v for k, v in metrics.items() if round(v)}
    if value["fills"]:
        facts["fills"] = value["fills"]
    facts["orders"] = [
        {"order": f"{e['side']} {fmt_coin(e['asked_coin'])} {e['underlying']} via {e['symbol']}", "decision": e["decision"],
         **({"would_be_sent": f"{fmt_coin(e['sent_coin'])} {e['underlying']}"} if e["sent_coin"] else {})}
        for e in checks[-12:]]
    return facts


def plural(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


def template_brief(f: dict) -> str:
    when = " overnight" if f["overnight"] else ""
    outcomes = ", ".join(f"{f[k].split()[0]} {k}" for k in ("allowed", "resized", "blocked") if k in f)
    parts = [f"Your agent tried {plural(f['orders_checked'], 'order')}{when}: {outcomes}."]
    if "would_reach_delta" in f:
        parts.append(f"{f['would_reach_delta']} would reach Delta in a safe size.")
    if "volume_kept_usd" in f:
        parts.append(f"Resizing would keep ${f['volume_kept_usd']:,.0f} of volume that a plain reject would drop.")
    if "loss_prevented_inr" in f:
        parts.append(f"Worst-case loss avoided at the stress move: ₹{f['loss_prevented_inr']:,.0f}.")
    if "fills" in f:
        parts.append(f"Marked as filled: {plural(f['fills'], 'order')}.")
    if worst := next((o for o in reversed(f["orders"]) if o["decision"] == "BLOCK"), None):
        parts.append(f"Blocked example: {worst['order']}.")
    return " ".join(parts)
