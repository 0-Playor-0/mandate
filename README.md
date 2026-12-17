**Judges: open the link → ▶ Guided tour (2 min), then explore.**

# Mandate

**Delta's [official MCP server](https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp) warns a Trading key "can place real orders with no size cap… no confirmation step". Mandate adds the cap — per task, in rupees, with an expiry.**

Mandate is a pre-trade check for AI agents and bots on Delta Exchange. You sign a small set of limits; every order is then checked on Delta's live prices and gets **PASS, RESIZE or BLOCK**, with the reason. It is designed as an extension inside Delta's own UI (a concept, not a Delta product). Live demo: the link is in the submission.

<img src="docs/delta-skin/resize.png" width="49%" alt="Mandates page after signing: the agent asks for 100 contracts and Mandate allows 35"> <img src="docs/delta-skin/agent-inbox.png" width="49%" alt="Agent inbox: a scam message makes the AI ask for 500 contracts and Mandate blocks it">

## Why traders need this

- **Zerodha, 14 May 2024:** an algo trader [reported](https://kite.trade/forum/discussion/comment/46973) 152 trades in five minutes, far from the coded strategy. The cause was never settled.
- **Lobstar Wilde, Feb 2026:** this AI agent [sent away tokens worth about $440,000](https://www.kucoin.com/news/flash/ai-agent-lobstar-wilde-loses-440-000-in-solana-transfer-error) after misjudging an amount.
- **Knight Capital, 2012:** faulty code [lost $440M](https://www.bloomberg.com/news/articles/2012-08-14/knight-440-million-loss-sealed-by-new-rules-on-canceling-trades) in 45 minutes; the [SEC](https://www.sec.gov/news/press-release/2013-222) faulted its risk controls.

## Makes trading systematic

Rules are **set** before the session, **signed** (sha256 hash), **enforced** on every order by plain code, and **reviewed** in a hash-chained ledger.

**Use cases**

- **Options seller:** blocks short calls that would leave an uncovered, unlimited loss.
- **Bot or AI-agent user:** gives the agent one task and a rupee budget, not a blank cheque.
- **Trader after a loss:** limits signed while calm still hold when the urge is to double up.

## What you see

One page, laid out like Delta's trade screen, under **AlgoHub → Mandates**. The welcome overlay starts the **▶ Guided tour**: eight steps where a cursor clicks the real controls and a card explains the result. The script only clicks; every number is that step's live response. A **Try this** checklist guides exploring alone.

- **Mandate panel:** enter a position (simulated) and a task, e.g. "Hedge my ETH a bit till morning". If the size is vague, the AI asks one question: 25%, 50% or 75%. Check rules R1–R5 as editable chips (ETH only, hedge only, at most 0.35 ETH, ₹5,000 added loss, expires 08:00 IST), then **hold to sign**. The signed card shows budget meters, its hash, and each order's path from Agent to Mandate to Delta.
- **Order ticket:** Delta's Long/Short ticket with a live check under the submit button. "Short 1 ETH" offers **Place 35 instead of 100** contracts; "Sell 5 ETH calls" is blocked: uncovered calls, unlimited loss.
- **Mandate log:** every verdict in a hash-chained ledger, plus a morning brief.
- **Agent inbox:** send a message, such as a fake "Delta support" alert, to a real Gemini agent that acts on its inbox. Mandate checks the order it picks like any other.
- **Impact for Delta:** orders checked, volume kept, loss prevented and fees kept, with the assumptions shown.

## How Delta ships it

Add a third API-key permission, **"Trading under a mandate"**, below Read Data and Trading. Orders from such a key pass this check before `POST /v2/orders`. It needs only existing endpoints for prices, specs and orders; the one new piece is enforcing the permission on Delta's side, so an agent can't go around it.

**Value, measured from the session's ledger:** share of orders that reached Delta safely, USD volume kept by resizing (a plain reject keeps $0), and worst-case loss prevented. A projection scales these by editable assumptions: 1,000 agent traders, 20 orders a day, 0.05% fee (assumed, not Delta's published rate).

## How it works

One FastAPI service serves the API and the React app. `backend/mandate/engine.py` decides, with no AI. Stress loss is the worse of a ±10% move: perps are linear, options use delta and gamma.

| Rule | Check |
|---|---|
| R0 Exit | A reduce-only close always passes, even after expiry |
| R1 Expiry · R2 Coin | No new risk after expiry; only coins on the card |
| R3 Hedge only | May shrink net exposure, never grow or flip it |
| R4 Size cap | Adds up across all orders, so small "drip" orders can't beat it |
| R5 Loss budget | Added loss stays in budget; no uncovered short calls |

If only R3–R5 fail, Mandate finds the largest size that passes (RESIZE), or blocks if none does. Uncovered calls always block.

**AI (Gemini) drafts, explains, briefs and plays the trading agent; it never decides.** Any reply with a number that isn't in the engine's output is discarded. If Gemini fails or takes over 8 seconds, plain-code templates take over (except for the agent, which has no scripted stand-in). Every text is tagged `ai` or `template`.

**Delta APIs** (production India, read-only): `/v2/products`, `/v2/tickers` and signed `/v2/wallet/balances` (proves the key works).

## Run locally

Needs Python 3.11+ and Node 20.19+ or 22.12+.

```bash
cp .env.example .env            # Delta Read Data key and Gemini key, both optional
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app      # http://127.0.0.1:8000
.venv/bin/pytest                # 87 offline tests; add "-m live" for 6 against Delta and Gemini
```

To share it, run `./run_ngrok.sh --build` (needs `brew install ngrok` and your authtoken). The URL stays the same, and the app and tunnel restart by themselves. First-time visitors click through ngrok's notice.

## Limits

- Positions are simulated and orders are ready-to-send only: nothing is placed on Delta.
- Option risk is an approximation (one shock size), weakest close to expiry.
- State is in memory per browser session; a server restart clears it.
- The live strip is a browser preview of the same rules; the backend engine decides on submit.
