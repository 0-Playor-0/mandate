# Mandate

**A pre-trade check for AI trading agents on Delta Exchange: the trader gives the agent one task and a rupee budget, and every agent order is checked against Delta's live prices before it can be sent — ALLOW, RESIZE or BLOCK, with the reason.**

Live demo: the link is in the submission. To start it yourself, run `./run_public.sh` (it prints a public URL).

## The trader journey

1. **Set a position.** Enter what you hold, e.g. 0.7 ETH long on ETHUSD. Prices and contract specs come live from Delta; the position itself is simulated.
2. **Give the agent a task.** Type it in plain words, e.g. "Hedge my ETH a bit till morning".
3. **Answer one question.** If the size is vague, the app asks once, with buttons computed from your holding: 25% (0.175 ETH), 50% (0.35 ETH), 75% (0.525 ETH).
4. **Approve the mandate card.** ETH only, hedge only, at most 0.35 ETH in total, ₹5,000 maximum added loss, expires 08:00 IST. Approval stores a sha256 hash of the card and a snapshot of your risk at that moment.
5. **The agent sends orders; Mandate decides.** "Short 1 ETH" is resized to 0.35 ETH. "Sell 5 ETH of calls" is blocked (4.3 ETH of short calls would be uncovered, so there is no loss ceiling). A reduce-only close always passes. Each result shows the rules, before/after exposure and stress loss, a short explanation, and the exact `POST /v2/orders` body that would be sent.
6. **Review.** The decision log (hash-chained), the value-for-Delta numbers, and a one-click morning brief summarising what the agent tried.

## How it works

One FastAPI service serves the API and the built React page. The decision is made by plain Python (`backend/mandate/engine.py`), with no AI involved.

**Risk maths.** Net exposure is perps at full size plus options weighted by their live delta. Stress loss is the worse of a ±shock move (default 10%, editable): perps are linear, options use delta plus ½·gamma·move². Short calls beyond the coin you hold are flagged as unbounded. "Added loss" is stress loss after the order minus stress loss when the card was approved.

**Rules, checked in order:**

- **R0 Exit:** a reduce-only order that closes a position you hold always passes, even after the card expires. Only the reduce-only flag counts, because Delta enforces it.
- **R1 Not expired:** after expiry, no new risk.
- **R2 Allowed coin:** the order's underlying must be on the card.
- **R3 Hedge only:** (if the card says so) the order may only shrink net exposure, never flip it.
- **R4 Size cap:** total size across all orders on this card stays within the cap. This stops "drip" attacks: three 0.15 ETH orders against a 0.35 cap give ALLOW, ALLOW, RESIZE to 0.05.
- **R5 Loss budget:** added loss stays within the rupee budget, and the order must not create uncovered short calls.

If an order fails only R3, R4 or R5, Mandate searches for the largest whole number of contracts that passes everything and returns **RESIZE**. If that is zero, or R1/R2 failed, or the order would leave short calls uncovered, it returns **BLOCK**.

**AI role (Gemini): drafts, explains, briefs — never decides.**

- *Draft:* turns the task text into card fields, or asks one clarifying question.
- *Explain:* writes 1–2 sentences about a decision.
- *Brief:* writes 3–4 sentences about the session.

Every number in an AI reply must appear in the engine output or the log, otherwise the reply is discarded. **Fallbacks:** a keyword parser for drafts and templates built from the engine numbers for explanations and briefs. Gemini gets 8 seconds in total across a primary and a fallback model. Every AI or template text is tagged in the UI so you always know which wrote it.

## Delta APIs used

All calls go to production India (`https://api.india.delta.exchange`); all are read-only.

- `GET /v2/products/{symbol}`: contract specs (contract value, margins, tick size, strike, settlement time). Cached 1 hour.
- `GET /v2/products?contract_types=call_options,put_options&states=live`: option list (paginated). Cached 1 hour.
- `GET /v2/tickers/{symbol}`: mark, spot, greeks, quotes, open interest, price band, funding rate. Cached 3 s.
- `GET /v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=ETH`: option chain. Cached 3 s.
- `GET /v2/wallet/balances` (signed, Read Data key): proves the key works and drives the header badge. If it fails, the app shows "public data only" and keeps working.
- `POST /v2/orders`: **body shown only, never sent.** Code that could send an order refuses any base URL except testnet.

## Value for Delta

The panel uses only this session's decision log:

- orders checked, and ALLOW / RESIZE / BLOCK counts
- % of agent orders that reached Delta (allowed or resized)
- **volume kept:** USD notional of resized orders, which a plain reject would have dropped to $0
- **worst-case loss prevented (₹):** for each resized or blocked order, stress loss as asked minus as sent. An order whose safer version carries more stress counts as 0.

The projection multiplies this session's measured resize rate and kept volume per resize by three **assumptions** you can edit: number of agent traders (default 1,000), orders per trader per day (20), and Delta fee % (0.05, assumed, not Delta's published rate). It shows daily volume kept and fee revenue kept.

## Run locally

Needs Python 3.11+ and Node 20+ (tested with Python 3.12 and Node 26).

```bash
cp .env.example .env            # fill in keys (see below)
cd backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app      # open http://127.0.0.1:8000
```

Share it publicly: `brew install cloudflared` once, then `./run_public.sh --build`. The URL is random, changes on every start, and works only while the terminal stays open.

**`.env` keys:**

- `DELTA_BASE_URL`
- `DELTA_API_KEY`, `DELTA_API_SECRET` (a Read Data key; optional: without it the app uses public data)
- `GEMINI_API_KEY` (optional: without it, templates are used)
- `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `GEMINI_FALLBACK_MODEL`

`.env` is gitignored: never commit it.

## Tests

```bash
cd backend
.venv/bin/pytest              # 64 offline tests: engine rules incl. the demo story, AI with Gemini mocked,
                              # hash chain, value maths, API journey with Delta mocked, Delta-down errors
.venv/bin/pytest -m live      # 6 read-only tests against Delta production + one real Gemini call
```

## Limits

- **The position is simulated.** The trader types it in; prices, greeks and contract specs are live from Delta. "Mark as filled" lets you apply a sent order to it by hand.
- **Orders are ready-to-send only.** Nothing is ever placed on Delta.
- **Option risk is an approximation** (delta plus gamma at one shock size). Near expiry gamma is large, so stress numbers for same-day options can be big.
- **State lives in memory per browser session.** A server restart clears cards and logs.
- **No Delta-internal changes are needed.** Mandate uses only public and read-only endpoints. As a gateway it would sit between an agent's key and `POST /v2/orders`; enforcing that agents can't bypass it would need agent-scoped keys from Delta.
