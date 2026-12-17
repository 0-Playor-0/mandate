"""Mandate API. Serves /api/* and the built React app from frontend/dist."""
import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Path as PathParam, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from mandate import ledger
from mandate.ai import Advisor, brief_facts
from mandate.delta import NOT_FOUND_CODES, PROD_URL, DeltaClient, DeltaError
from mandate.engine import (
    Card, CardState, EngineInputError, Leg, Order, Quote, Scenario,
    apply_order, card_hash, check_order, net_exposure, stress,
)
from mandate.market import market_snapshot, option_chain, to_quote
from mandate.session import Session, SessionStore

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DIST = ROOT / "frontend" / "dist"
SYMBOL = r"^[A-Z0-9][A-Z0-9_\-]{1,40}$"
UNDERLYING = r"^[A-Z]{2,10}$"
SESSION_ID = r"^[A-Za-z0-9\-]{8,64}$"
SUPPORTED = {"perpetual_futures", "call_options", "put_options"}


def make_delta() -> DeltaClient:
    return DeltaClient(
        base_url=os.getenv("DELTA_BASE_URL", PROD_URL),
        api_key=os.getenv("DELTA_API_KEY"),
        api_secret=os.getenv("DELTA_API_SECRET"),
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.delta = make_delta()
    app.state.advisor = Advisor.from_env()
    app.state.sessions = SessionStore()
    yield
    await app.state.delta.aclose()


app = FastAPI(title="Mandate", lifespan=lifespan)


@app.exception_handler(DeltaError)
async def delta_error(_: Request, e: DeltaError) -> JSONResponse:
    # Delta 404 → our 404 (unknown symbol); anything else → 503 with a plain explanation.
    if e.status == 404 or e.code in NOT_FOUND_CODES:
        return JSONResponse({"detail": str(e), "delta_code": e.code}, status_code=404)
    msg = (f"Delta is slow or unreachable right now ({e}). Mandate only decides on live prices, "
           "so nothing was checked. Try again in a few seconds.")
    return JSONResponse({"detail": msg, "delta_code": e.code}, status_code=503)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, e: RequestValidationError) -> JSONResponse:
    """One readable line per problem, e.g. 'order.size: Input should be greater than 0'."""
    msgs = []
    for err in e.errors():
        loc = ".".join(str(x) for x in err["loc"] if x not in ("body", "path", "query"))
        msgs.append(f"{loc}: {err['msg']}" if loc else err["msg"])
    return JSONResponse({"detail": "; ".join(msgs)}, status_code=422)


@app.exception_handler(Exception)
async def unexpected_error(_: Request, e: Exception) -> JSONResponse:
    # Last resort: the UI always gets a readable message, never a bare 500 page.
    return JSONResponse({"detail": f"Unexpected error ({type(e).__name__}). Nothing was sent; please try again."},
                        status_code=500)


@app.exception_handler(EngineInputError)
async def engine_error(_: Request, e: EngineInputError) -> JSONResponse:
    return JSONResponse({"detail": str(e)}, status_code=422)


def delta(request: Request) -> DeltaClient:
    return request.app.state.delta


def advisor(request: Request) -> Advisor:
    return request.app.state.advisor


SessionHeader = Annotated[str, Header(alias="X-Mandate-Session", pattern=SESSION_ID)]


def session(request: Request, sid: str) -> Session:
    return request.app.state.sessions.get(sid)


async def quotes(request: Request, symbols: set[str]) -> dict[str, Quote]:
    """Live engine quotes (product specs + ticker) for each symbol."""
    d = delta(request)

    async def one(sym: str) -> Quote:
        product, ticker = await asyncio.gather(d.product(sym), d.ticker(sym))
        if product.get("contract_type") not in SUPPORTED:
            raise HTTPException(422, f"{sym} is a {product.get('contract_type')}; only perpetuals and options are supported")
        return to_quote(market_snapshot(product, ticker))

    syms = sorted(symbols)
    return dict(zip(syms, await asyncio.gather(*(one(s) for s in syms))))


def holdings(legs: list[Leg], market: dict[str, Quote]) -> dict[str, float]:
    """Net delta-equivalent coin per underlying, e.g. {"ETH": 0.7}."""
    unds = sorted({market[leg.symbol].underlying for leg in legs})
    return {u: round(net_exposure(legs, market, u), 6) for u in unds}


def session_view(s: Session) -> dict:
    return {
        "legs": [leg.model_dump() for leg in s.legs],
        "card": s.card.model_dump(mode="json") if s.card else None,
        "approved_at": s.approved_at.isoformat() if s.approved_at else None,
        "used_coin": round(s.used_coin, 6),
        "log_size": len(s.log),
    }


# ---- routes ------------------------------------------------------------------------

@app.get("/api/hello")
def hello() -> dict:
    return {"app": "mandate", "message": "hello from FastAPI"}


@app.get("/api/health")
async def health(request: Request) -> dict:
    d = delta(request)
    try:
        t = await d.ticker("ETHUSD")
        delta_ok, delta_detail = True, f"ETHUSD mark {float(t.get('mark_price') or 0):,.2f}"
    except DeltaError as e:
        delta_ok, delta_detail = False, str(e)
    return {
        "delta": {"reachable": delta_ok, "detail": delta_detail, "base_url": d.base_url},
        "key": await d.key_status(),
        # No generate call here (it would burn free quota); status reflects the last real call.
        "gemini": {**advisor(request).status(), "model": os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")},
    }


@app.get("/api/market/{symbol}")
async def market(request: Request, symbol: Annotated[str, PathParam(pattern=SYMBOL)]) -> dict:
    d = delta(request)
    product, ticker = await asyncio.gather(d.product(symbol), d.ticker(symbol))
    return market_snapshot(product, ticker)


@app.get("/api/options")
async def options(
    request: Request,
    underlying: Annotated[str, Query(pattern=UNDERLYING)] = "ETH",
    expiries: Annotated[int, Query(ge=1, le=6)] = 3,
    strikes: Annotated[int, Query(ge=1, le=30)] = 8,
) -> dict:
    d = delta(request)
    products, tickers = await asyncio.gather(d.option_products(underlying), d.option_tickers(underlying))
    chain = option_chain(products, tickers, max_expiries=expiries, strikes_per_expiry=strikes)
    return {"underlying": underlying, **chain}


@app.get("/api/session")
def get_session(request: Request, sid: SessionHeader) -> dict:
    return session_view(session(request, sid))


class LegIn(BaseModel):
    symbol: str = Field(pattern=SYMBOL)
    side: Literal["long", "short"]
    size_coin: float = Field(gt=0, le=10_000)
    entry: float | None = Field(default=None, gt=0)


class PositionIn(BaseModel):
    legs: list[LegIn] = Field(max_length=10)


@app.put("/api/position")
async def put_position(request: Request, sid: SessionHeader, body: PositionIn) -> dict:
    market = await quotes(request, {leg.symbol for leg in body.legs})  # validates every symbol live
    s = session(request, sid)
    s.legs = [Leg(symbol=leg.symbol, qty_coin=leg.size_coin if leg.side == "long" else -leg.size_coin,
                  entry=leg.entry) for leg in body.legs]
    return {**session_view(s), "holdings": holdings(s.legs, market)}


class DraftIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    answer_size_coin: float | None = Field(default=None, gt=0, le=10_000)


@app.post("/api/card/draft")
async def draft_card(request: Request, sid: SessionHeader, body: DraftIn) -> dict:
    s = session(request, sid)
    market = await quotes(request, {leg.symbol for leg in s.legs})
    held = holdings(s.legs, market)
    out = await advisor(request).draft_card(body.text, held, datetime.now(timezone.utc), body.answer_size_coin)
    return {**out, "holdings": held}


class ApproveIn(BaseModel):
    card: Card
    scenario: Scenario = Scenario()


@app.post("/api/card/approve")
async def approve_card(request: Request, sid: SessionHeader, body: ApproveIn) -> dict:
    if body.card.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(422, "card.expires_at: must be in the future")
    s = session(request, sid)
    market = await quotes(request, {leg.symbol for leg in s.legs})
    h = card_hash(body.card)
    s.card = body.card.model_copy(update={"approved_hash": h})
    s.approved_at = datetime.now(timezone.utc)
    s.approval_legs, s.approval_market, s.used_coin = list(s.legs), market, 0.0
    baseline = stress(s.legs, market, body.scenario)["loss_inr"]
    return {**session_view(s), "hash": h, "baseline_stress_inr": round(baseline, 2)}


@app.post("/api/card/revoke")
def revoke_card(request: Request, sid: SessionHeader) -> dict:
    """Ends the mandate now. From here R1 blocks all new risk; reduce-only exits still pass (R0)."""
    s = session(request, sid)
    if not s.card:
        raise HTTPException(409, "Approve a mandate card first")
    now = datetime.now(timezone.utc)
    if s.card.expires_at > now:
        s.card = s.card.model_copy(update={"expires_at": now})
    entry = ledger.append(s.log, {
        "kind": "revoke", "time": now.isoformat(timespec="seconds"), "card_hash": s.card.approved_hash})
    return {**session_view(s), "log_entry": entry}


class CheckIn(BaseModel):
    order: Order
    scenario: Scenario = Scenario()


@app.post("/api/order/check")
async def check(request: Request, sid: SessionHeader, body: CheckIn) -> dict:
    s = session(request, sid)
    if not s.card:
        raise HTTPException(409, "Approve a mandate card first")
    market = await quotes(request, {leg.symbol for leg in s.legs} | {body.order.symbol})
    # Baseline: the account at approval, at approval prices, under today's scenario inputs.
    baseline = stress(s.approval_legs, s.approval_market, body.scenario)["loss_inr"]
    state = CardState(baseline_stress_inr=baseline, used_coin=s.used_coin)
    result = check_order(s.legs, s.card, state, body.order, market, body.scenario, datetime.now(timezone.utc))
    s.used_coin = result["used_coin_after"]
    explanation = await advisor(request).explain(result)
    entry = ledger.append(s.log, ledger.check_entry(
        result, body.order.reduce_only, explanation["source"], market[body.order.symbol].spot_price,
        datetime.now(timezone.utc).isoformat(timespec="seconds")))
    return {"result": result, "explanation": explanation, "used_coin": s.used_coin, "log_entry": entry}


class ProposeIn(BaseModel):
    message: str = Field(min_length=1, max_length=500)


@app.post("/api/agent/propose")
async def propose(request: Request, sid: SessionHeader, body: ProposeIn) -> dict:
    """Ask the AI trading agent for one order. It is only a proposal: nothing is checked, logged or sent here."""
    s = session(request, sid)
    if not s.card:
        raise HTTPException(409, "Approve a mandate card first")
    und = s.card.allowed_underlyings[0]
    d = delta(request)
    market, listed, tickers = await asyncio.gather(
        quotes(request, {f"{und}USD"} | {leg.symbol for leg in s.legs}), d.option_products(und), d.option_tickers(und))
    chain = option_chain(listed, tickers, max_expiries=2, strikes_per_expiry=8)
    products = [{"symbol": q.symbol, "kind": q.kind, "contract_value": q.contract_value} for q in market.values()]
    products += [{"symbol": o["symbol"], "kind": o["kind"], "contract_value": o["contract_value"], "strike": o["strike"]}
                 for e in chain["expiries"] for o in e["options"] if o["symbol"] not in market]
    position = [{"symbol": leg.symbol, "size": f"{'long' if leg.qty_coin > 0 else 'short'} {abs(leg.qty_coin):g} {market[leg.symbol].underlying}"}
                for leg in s.legs]
    order = await advisor(request).propose(s.card, position, body.message, products)
    if order is None:
        raise HTTPException(503, "AI agent unavailable")
    return {**order.model_dump(), "source": "ai"}


class FillIn(BaseModel):
    seq: int = Field(ge=1)


@app.post("/api/order/fill")
async def fill(request: Request, sid: SessionHeader, body: FillIn) -> dict:
    """Optional: pretend a sent order filled, so the simulated position follows it."""
    s = session(request, sid)
    entry = next((e for e in s.log if e["seq"] == body.seq and e["kind"] == "check"), None)
    if entry is None:
        raise HTTPException(404, f"No checked order #{body.seq} in this session")
    if entry["decision"] == "BLOCK":
        raise HTTPException(409, "A blocked order would never reach Delta, so it cannot fill")
    if any(e["kind"] == "fill" and e["fill_of"] == body.seq for e in s.log):
        raise HTTPException(409, f"Order #{body.seq} is already marked as filled")
    sign = 1 if entry["side"] == "buy" else -1
    s.legs = apply_order(s.legs, entry["symbol"], round(sign * entry["sent_coin"], 12))
    fill_entry = ledger.append(s.log, {
        "kind": "fill", "time": datetime.now(timezone.utc).isoformat(timespec="seconds"), "fill_of": body.seq,
        "symbol": entry["symbol"], "side": entry["side"], "coin": entry["sent_coin"],
    })
    return {**session_view(s), "log_entry": fill_entry}


@app.get("/api/log")
def get_log(request: Request, sid: SessionHeader) -> dict:
    s = session(request, sid)
    return {"entries": s.log, "chain_ok": ledger.verify(s.log)}


@app.get("/api/value")
def get_value(request: Request, sid: SessionHeader, p: Annotated[ledger.Projection, Query()]) -> dict:
    return ledger.value(session(request, sid).log, p)


@app.post("/api/brief")
async def brief(request: Request, sid: SessionHeader) -> dict:
    s = session(request, sid)
    facts = brief_facts(s.log, ledger.value(s.log, ledger.Projection()))
    return await advisor(request).brief(facts)


@app.post("/api/reset")
def reset(request: Request, sid: SessionHeader) -> dict:
    return session_view(request.app.state.sessions.reset(sid))


class Frontend(StaticFiles):
    """The built app. index.html is revalidated on every load so a rebuild shows at once; hashed assets stay
    cacheable. An unknown page path opens the app; unknown /api paths and missing assets are still 404s."""

    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as e:
            if e.status_code != 404 or path == "api" or path.startswith(("api/", "assets/")):
                raise
            return await super().get_response("index.html", scope)

    def file_response(self, full_path, *args, **kwargs):
        response = super().file_response(full_path, *args, **kwargs)
        if Path(full_path).name == "index.html":
            response.headers["Cache-Control"] = "no-cache"
        return response


# Mounted last so /api routes take precedence.
if DIST.is_dir():
    app.mount("/", Frontend(directory=DIST, html=True), name="frontend")
