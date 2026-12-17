**Live demo: <https://reunion-shriek-sapling.ngrok-free.dev>** — click **Visit Site**, then **▶ Guided tour** (2 min, six steps).

# Mandate

**Delta's [official MCP server](https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp) warns a Trading key "can place real orders with no size cap… no confirmation step". Mandate adds the cap: per task, in rupees, with an expiry.**

- A pre-trade check for AI agents and bots on Delta Exchange.
- You sign a few limits; every order is checked on Delta's live prices and gets **PASS, RESIZE or BLOCK**, with the reason.
- A concept for a page inside Delta's own UI (AlgoHub → Mandates), not a Delta product.

<img src="docs/delta-skin/resize.png" width="49%" alt="Mandates page after signing: the agent asks for 100 contracts and Mandate allows 35"> <img src="docs/delta-skin/agent-inbox.png" width="49%" alt="Agent inbox: a scam message makes the AI ask for 500 contracts and Mandate blocks it">

## Why traders need this

- **Zerodha, 14 May 2024:** an algo trader [reported](https://kite.trade/forum/discussion/comment/46973) 152 trades in five minutes, far from the coded strategy.
- **Lobstar Wilde, Feb 2026:** an AI agent [sent away tokens worth about $440,000](https://www.kucoin.com/news/flash/ai-agent-lobstar-wilde-loses-440-000-in-solana-transfer-error) after misjudging an amount.
- **Knight Capital, 2012:** faulty code [lost $440M](https://www.bloomberg.com/news/articles/2012-08-14/knight-440-million-loss-sealed-by-new-rules-on-canceling-trades) in 45 minutes; the [SEC](https://www.sec.gov/news/press-release/2013-222) faulted its risk controls.

## How the flow works

```mermaid
flowchart LR
  T["Trader writes a task<br/>'Hedge my ETH a bit till morning'"] --> D["Gemini drafts limits<br/>asks one question if vague"]
  D --> S["Trader edits R1–R5<br/>and holds to sign (sha256)"]
  S --> A["Agent or bot<br/>sends an order"]
  A --> E{"Mandate engine<br/>plain code, live Delta prices"}
  E -->|fits| P["PASS"]
  E -->|too big| R["RESIZE to the largest size that fits"]
  E -->|breaks a limit at any size| B["BLOCK"]
  P --> L["Hash-chained log<br/>+ POST /v2/orders body"]
  R --> L
  B --> L
```

1. **Task.** The trader types one sentence for the agent, e.g. "Hedge my ETH a bit till morning".
2. **Draft.** Gemini turns it into limits. If the size is vague, it asks one question (25%, 50% or 75%) instead of guessing.
3. **Sign.** The trader checks the five rules as editable chips and holds to sign. The card gets a sha256 hash, so no limit can change silently.
4. **Order.** The agent (or a bot, or the trader) sends an order. The real Gemini agent in **Agent inbox** can be fed a fake "Delta support" message to try to talk it into a big order.
5. **Check.** Plain code checks the order against the card on Delta's live prices. No AI decides.
6. **Verdict.** **PASS** goes through; **RESIZE** keeps the trade but cuts it to fit (e.g. 100 → 35 contracts); **BLOCK** stops it (e.g. uncovered calls, unlimited loss).
7. **Record.** Every verdict goes into a hash-chained log with the exact `POST /v2/orders` body that would be sent.
8. **End.** At expiry, or with **Revoke now**, new risk is blocked; closing orders still pass.
9. **Review.** A morning brief sums up the night; **Impact for Delta** shows volume kept and loss prevented.

## The rules

- **R0 Exit:** a reduce-only close always passes, even after expiry.
- **R1 Expiry:** no new risk after the card expires or is revoked.
- **R2 Coin:** only coins on the card (e.g. ETH only).
- **R3 Hedge only:** may shrink net exposure, never grow or flip it.
- **R4 Size cap:** adds up across all orders, so small "drip" orders can't beat it.
- **R5 Loss budget:** added loss in a ±10% move stays within budget; uncovered short calls always block.
- If only R3–R5 fail, Mandate finds the largest size that passes (RESIZE), or blocks if none does.
- **Retries can't quietly double an order:** the `client_order_id` comes from the signed card, the order and the size already used, so a retry after a lost reply carries the same id.

## Where the AI fits

- **Gemini drafts, asks, explains, briefs and plays the trading agent; it never decides.**
- Any AI reply containing a number that isn't in the engine's output is discarded.
- If Gemini fails, plain-code templates take over (except the agent, which has no stand-in). Every text is tagged `ai` or `template`.

## Real vs simulated

- **Real:** Delta's live prices, contract specs and greeks; Gemini; the engine's decisions.
- **Simulated:** the trader's position.
- **Not sent:** orders. Each decision shows the exact request body instead.
- **No Delta key needed:** market data comes from Delta's public endpoints. A Read Data key is optional and only proves the key works.

## How Delta ships it

- A raw Trading key bypasses any outside gate, so Mandate ships as a new key permission: **"Trading under a mandate"**, next to Read Data and Trading.
- Orders from such a key pass this check before `POST /v2/orders`. The one new piece is enforcing it on Delta's side.
- **Value for Delta:** RESIZE keeps volume a plain reject would lose; traders who aren't wiped out keep trading. The Impact tab measures this per session; its projection uses editable assumptions (1,000 agent traders, 20 orders a day, 0.05% fee, not Delta's published rate).

## Tech

- One FastAPI service serves the API and the React app; `backend/mandate/engine.py` decides.
- Stress loss is the worse of a ±10% move: perps are linear; options use delta and gamma, bounded by the move itself.
- Delta APIs (production India): `/v2/products`, `/v2/tickers`; signed `/v2/wallet/balances` only if a key is set.
- Hosted on AWS Lightsail behind a fixed ngrok address.

## Run locally

- Needs Python 3.11+ and Node 20.19+ or 22.12+.

```bash
cp .env.example .env            # Gemini key; a Delta Read Data key is optional
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app      # http://127.0.0.1:8000
.venv/bin/pytest                # 103 offline tests; add "-m live" for 6 against Delta and Gemini
```

## Limits

- Option risk is an approximation (one shock size), weakest close to expiry.
- State is in memory per browser session; a server restart clears it.
- The live strip under the order button is a browser preview of the same rules; the backend engine decides on submit.
