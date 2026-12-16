"""Per-browser session state, in memory. Each judge's browser gets its own session id."""
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime

from mandate.engine import Card, Leg, Quote

MAX_SESSIONS = 500


@dataclass
class Session:
    legs: list[Leg] = field(default_factory=list)
    card: Card | None = None
    approved_at: datetime | None = None
    # Snapshot at approval: "added loss" is measured against this account at these prices.
    approval_legs: list[Leg] = field(default_factory=list)
    approval_market: dict[str, Quote] = field(default_factory=dict)
    used_coin: float = 0.0
    log: list[dict] = field(default_factory=list)  # hash-chained, see ledger.py


class SessionStore:
    def __init__(self, max_sessions: int = MAX_SESSIONS) -> None:
        self._data: OrderedDict[str, Session] = OrderedDict()
        self.max = max_sessions

    def get(self, sid: str) -> Session:
        s = self._data.get(sid)
        if s is None:
            s = self._data[sid] = Session()
            if len(self._data) > self.max:
                self._data.popitem(last=False)  # drop the least recently used
        self._data.move_to_end(sid)
        return s

    def reset(self, sid: str) -> Session:
        self._data[sid] = Session()
        return self._data[sid]
