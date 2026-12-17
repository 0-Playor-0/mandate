# Mandate

Live demo: https://reunion-shriek-sapling.ngrok-free.dev (click Visit Site, then Guided tour. About 2 minutes.)

Delta already invites AI agents to trade: it has an [official MCP server](https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp). But its own docs warn that a Trading key "can place real orders with no size cap… no confirmation step". Most traders won't hand that to an AI. Mandate is what makes it safe enough to say yes.

You give the agent one task and a few limits ("hedge my ETH till morning, at most 0.35 ETH, don't risk more than ₹5,000"). Every order it sends is checked against those limits on Delta's live prices and is passed, cut down to fit, or blocked.

It's built as a page inside Delta's own UI (AlgoHub → Mandates). It's a concept for Delta, not a Delta product.

<img src="docs/delta-skin/resize.png" width="49%" alt="The agent asks for 100 contracts and Mandate allows 35"> <img src="docs/delta-skin/agent-inbox.png" width="49%" alt="A scam message makes the AI agent ask for 500 contracts and Mandate blocks it">

## What Delta gets

**1. More traders letting agents trade, which means more volume.** Agent trading only grows if people trust it. Right now the choice is "give the AI full control" or "don't use it". Mandate adds a middle option that people will actually turn on, and every agent order that goes through pays Delta a fee.

**2. Fees that a plain "rejected" would throw away.** Most risk checks only say yes or no. Mandate cuts an oversized order down to the largest safe size. In the demo, the agent asks for 100 contracts and 35 go through. A hard block would have earned Delta nothing on that order; the resize keeps 35% of it, and the trader stays safe.

**3. Customers who stay.** A trader whose bot wipes out their account usually leaves, and tells others. Stopping one bad order (an uncovered call sale, a runaway loop, an agent tricked by a fake "support" message) keeps that account trading for months.

**4. Fewer disputes and support tickets.** Every decision is logged with the limits the trader signed, so "my bot did this, not me" has a clear, tamper-evident answer.

**5. Cheap to ship.** Delta adds one new key permission and runs this check before `POST /v2/orders`. The decision engine is about 400 lines of plain Python with no AI in it.

The **Impact for Delta** tab measures all of this for the current session: volume kept by resizes, fees on that volume, and loss prevented. It also projects it across users. That projection uses assumptions you can edit (1,000 agent traders, 20 orders a day, a 0.05% fee) and isn't based on Delta's real numbers.

## What's new here

- **Limits per task, not per account.** Exchanges already have account-wide limits. A mandate is like a short power of attorney: one job, one budget in rupees, one expiry. When the job ends, so does the permission.
- **Plain words in, enforceable rules out.** The trader writes a sentence. The AI turns it into limits, and asks one question if something is vague, instead of guessing.
- **The AI never decides.** Gemini drafts and explains, but plain code makes every decision. A manipulated agent can't talk its way past a limit, because the check never reads the agent's messages. The demo shows this live, with a fake "Delta support" message.
- **Resize, not just reject.** Mandate works out the largest order that still fits every limit, using live prices and option greeks.
- **Proof, not trust.** The signed card has a fingerprint (sha256), and each log entry is chained to the one before, so nobody can quietly loosen a limit or edit a verdict afterwards.
- **Safe retries.** If an agent resends an order after a lost reply, it carries the same order id, so it can be matched instead of filled twice.
- **Shipped as a key permission.** Any check outside Delta can be skipped by an agent holding a raw Trading key. A new key type, "Trading under a mandate", next to Read Data and Trading, closes that gap.

## How it works

task → draft → sign → agent sends an order → check → pass / resize / block → log

1. You type a task, like "Hedge my ETH a bit till morning".
2. Gemini turns it into limits and asks one question if needed ("how much is a bit?").
3. You review the limits, change anything, and hold to sign.
4. The agent sends orders. Each one is checked by plain code on Delta's live prices.
5. Every result is logged with the exact order that would go to Delta.
6. When the card expires (or you press Revoke now), no new risk is allowed. Closing a position always works.

The limits on a card: an expiry time, allowed coins, hedge-only (can shrink exposure, never grow or flip it), a total size cap across all orders, and a loss budget.

## How it decides (standard methods)

- **Loss: stress testing.** The price is moved 10% up and down and the worse result is taken, in rupees. It's the same price-scan idea SPAN margining uses.
- **Options: delta-gamma approximation** (a second-order Taylor expansion): change ≈ Δ·move + ½·Γ·move², bounded by no-arbitrage limits so an option never moves more than ETH itself.
- **Hedge-only: delta-adjusted exposure.** Each option counts as quantity × delta. Net delta may shrink but never grow or change sign.
- **Loss budget:** stressed loss after the order − stressed loss at signing ≤ budget.
- **Resize: binary search.** The size cap and hedge rule only get stricter as size grows, and added loss is convex in size, so bisection (with a ternary search for the loss minimum) finds the largest size that passes everything.
- **Block: naked-call rule.** Short calls beyond the ETH held have unlimited upside risk, so they're never resized. Expired cards, disallowed coins, or no passing size also block.
- **Exits:** a reduce-only order that closes what you hold always passes, even after expiry.

## What's real in the demo

- Real: Delta's live prices, contract details and greeks; the Gemini calls; every decision.
- Simulated: your position (you type it in).
- Not sent: orders. Each decision shows the exact request instead.
- No Delta API key needed. Market data comes from Delta's public endpoints.
- If Gemini is slow or down, plain templates fill in, and every message says which one you're seeing.

## Running it yourself

You need Python 3.11+ and Node 20.19+ (or 22.12+).

```bash
cp .env.example .env            # add a Gemini key; a Delta key is optional
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app      # open http://127.0.0.1:8000
.venv/bin/pytest                # 103 tests that run offline
```

One FastAPI app serves the API and the React page. Decisions live in `backend/mandate/engine.py`. The demo runs on AWS Lightsail.

## Known limits

- Option risk uses one 10% move, so it's an estimate, and weakest close to expiry.
- Sessions live in memory, so a server restart clears them.
