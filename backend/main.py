"""Mandate API. Serves /api/* and the built React app from frontend/dist."""
import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from dotenv import load_dotenv
from fastapi import FastAPI, Path as PathParam, Query, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from mandate.ai import Advisor
from mandate.delta import NOT_FOUND_CODES, PROD_URL, DeltaClient, DeltaError
from mandate.market import market_snapshot, option_chain

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DIST = ROOT / "frontend" / "dist"
SYMBOL = r"^[A-Z0-9][A-Z0-9_\-]{1,40}$"
UNDERLYING = r"^[A-Z]{2,10}$"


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
    yield
    await app.state.delta.aclose()


app = FastAPI(title="Mandate", lifespan=lifespan)


@app.exception_handler(DeltaError)
async def delta_error(_: Request, e: DeltaError) -> JSONResponse:
    # Delta 404 → our 404 (unknown symbol); anything else → 502 (upstream problem).
    status = 404 if e.status == 404 or e.code in NOT_FOUND_CODES else 502
    return JSONResponse({"detail": str(e), "delta_code": e.code}, status_code=status)


def delta(request: Request) -> DeltaClient:
    return request.app.state.delta


@app.get("/api/hello")
def hello() -> dict:
    return {"app": "mandate", "message": "hello from FastAPI"}


@app.get("/api/health")
async def health(request: Request) -> dict:
    d = delta(request)
    try:
        t = await d.ticker("ETHUSD")
        delta_ok, delta_detail = True, f"ETHUSD mark {t.get('mark_price')}"
    except DeltaError as e:
        delta_ok, delta_detail = False, str(e)
    return {
        "delta": {"reachable": delta_ok, "detail": delta_detail, "base_url": d.base_url},
        "key": await d.key_status(),
        # No generate call here (it would burn free quota); status reflects the last real call.
        "gemini": {**request.app.state.advisor.status(), "model": os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")},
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


# Mounted last so /api routes take precedence.
if DIST.is_dir():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
