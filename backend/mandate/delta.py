"""Thin async client for Delta Exchange India REST API.

Public reads + signed GET (read-only key) with small in-memory TTL caches.
Order sending is guarded so it can only ever target testnet.
"""
from __future__ import annotations

import hashlib
import hmac
import time
from typing import Any
from urllib.parse import urlencode

import httpx

PROD_URL = "https://api.india.delta.exchange"
TESTNET_URL = "https://cdn-ind.testnet.deltaex.org"
USER_AGENT = "mandate/0.1"

PRODUCT_TTL = 3600.0  # contract specs change rarely
TICKER_TTL = 3.0
KEY_CHECK_TTL = 60.0


NOT_FOUND_CODES = {"not_found", "invalid_contract"}  # Delta: 400 invalid_contract for unknown symbols


class DeltaError(Exception):
    """Delta call failed. `status` is the HTTP status (0 for network errors)."""

    def __init__(self, message: str, status: int = 0, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


def sign(secret: str, method: str, timestamp: str, path: str, query_string: str = "", body: str = "") -> str:
    """Hex HMAC-SHA256 of method + timestamp + path + query_string + body.

    ASSUMPTION: query_string includes the leading '?' (as in Delta's docs examples).
    """
    message = method + timestamp + path + query_string + body
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def ensure_testnet(base_url: str) -> None:
    """Hard rule: orders may only ever go to testnet."""
    if base_url.rstrip("/") != TESTNET_URL:
        raise PermissionError("Order sending is testnet-only; refusing base_url " + base_url)


class TTLCache:
    def __init__(self) -> None:
        self._data: dict[str, tuple[float, Any]] = {}

    def get(self, key: str) -> Any | None:
        hit = self._data.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        return None

    def set(self, key: str, value: Any, ttl: float) -> None:
        self._data[key] = (time.monotonic() + ttl, value)

    def clear(self) -> None:
        self._data.clear()


class DeltaClient:
    def __init__(
        self,
        base_url: str = PROD_URL,
        api_key: str | None = None,
        api_secret: str | None = None,
        timeout: float = 8.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key or None
        self.api_secret = api_secret or None
        self.cache = TTLCache()
        self._http = httpx.AsyncClient(
            base_url=self.base_url,
            timeout=timeout,
            headers={"User-Agent": USER_AGENT},
            transport=transport,
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    # ---- low level -------------------------------------------------------

    async def _request(self, method: str, path: str, params: dict | None = None, headers: dict | None = None) -> Any:
        query = "?" + urlencode(params) if params else ""
        try:
            r = await self._http.request(method, path + query, headers=headers)
        except httpx.TimeoutException as e:
            raise DeltaError(f"Delta timed out on {path}") from e
        except httpx.HTTPError as e:
            raise DeltaError(f"Delta unreachable: {type(e).__name__}") from e
        try:
            data = r.json()
        except ValueError:
            raise DeltaError(f"Delta returned non-JSON ({r.status_code}) on {path}", r.status_code)
        if r.status_code >= 400 or not data.get("success", False):
            err = data.get("error") or {}
            code = err.get("code") if isinstance(err, dict) else str(err)
            raise DeltaError(f"Delta error on {path}: {code or r.status_code}", r.status_code, code)
        return data

    async def get_public(self, path: str, params: dict | None = None, ttl: float = 0.0) -> Any:
        key = path + "?" + urlencode(params or {})
        if ttl and (hit := self.cache.get(key)) is not None:
            return hit
        data = await self._request("GET", path, params)
        if ttl:
            self.cache.set(key, data, ttl)
        return data

    async def get_signed(self, path: str, params: dict | None = None) -> Any:
        if not (self.api_key and self.api_secret):
            raise DeltaError("No Delta API key configured", code="no_key")
        ts = str(int(time.time()))
        query = "?" + urlencode(params) if params else ""
        headers = {
            "api-key": self.api_key,
            "timestamp": ts,
            "signature": sign(self.api_secret, "GET", ts, path, query),
        }
        return await self._request("GET", path, params, headers)

    # ---- domain calls ----------------------------------------------------

    async def product(self, symbol: str) -> dict:
        return (await self.get_public(f"/v2/products/{symbol}", ttl=PRODUCT_TTL))["result"]

    async def ticker(self, symbol: str) -> dict:
        result = (await self.get_public(f"/v2/tickers/{symbol}", ttl=TICKER_TTL))["result"]
        if result is None:  # Delta answers unknown tickers with success + null
            raise DeltaError(f"Unknown symbol {symbol}", 404, "not_found")
        return result

    async def option_tickers(self, underlying: str) -> list[dict]:
        params = {"contract_types": "call_options,put_options", "underlying_asset_symbols": underlying}
        return (await self.get_public("/v2/tickers", params, ttl=TICKER_TTL))["result"]

    async def option_products(self, underlying: str) -> list[dict]:
        """All live option products for one underlying (paginated, cached 1 h)."""
        key = f"option_products:{underlying}"
        if (hit := self.cache.get(key)) is not None:
            return hit
        out: list[dict] = []
        params: dict[str, Any] = {"contract_types": "call_options,put_options", "states": "live", "page_size": 500}
        for _ in range(10):  # hard stop; ~1.2k options across all underlyings today
            data = await self._request("GET", "/v2/products", params)
            out += [p for p in data["result"] if (p.get("underlying_asset") or {}).get("symbol") == underlying]
            after = (data.get("meta") or {}).get("after")
            if not after:
                break
            params["after"] = after
        self.cache.set(key, out, PRODUCT_TTL)
        return out

    async def key_status(self) -> dict:
        """One signed read proves the key works. Never raises; never exposes secrets."""
        if (hit := self.cache.get("key_status")) is not None:
            return hit
        if not (self.api_key and self.api_secret):
            status = {"connected": False, "label": "public data only", "reason": "no key configured"}
        else:
            try:
                await self.get_signed("/v2/wallet/balances")
                status = {"connected": True, "label": "Delta key connected", "reason": None}
            except DeltaError as e:
                status = {"connected": False, "label": "public data only", "reason": e.code or str(e)}
        self.cache.set("key_status", status, KEY_CHECK_TTL)
        return status

    async def send_order(self, order: dict) -> Any:
        """Stretch goal placeholder. Refuses anything but testnet before doing any work."""
        ensure_testnet(self.base_url)
        raise NotImplementedError("testnet sending is a stretch goal")
