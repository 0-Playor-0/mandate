# Mandate

Live demo: https://reunion-shriek-sapling.ngrok-free.dev (click Visit Site, then Guided tour. It takes about 2 minutes.)

Delta's own [MCP docs](https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp) say a Trading key "can place real orders with no size cap… no confirmation step". If you hand that key to an AI agent or a bot, nothing stops it from placing a huge order by mistake, or because someone tricked it.

Mandate is the missing limit. Before the agent starts, you give it one task and a few limits ("hedge my ETH till morning, at most 0.35 ETH, don't risk more than ₹5,000"). After that, every order it sends is checked against those limits on Delta's live prices, and is either passed, cut down to fit, or blocked.

It's built as a page inside Delta's own UI (AlgoHub → Mandates). It's a concept for Delta, not a Delta product.

<img src="docs/delta-skin/resize.png" width="49%" alt="The agent asks for 100 contracts and Mandate allows 35"> <img src="docs/delta-skin/agent-inbox.png" width="49%" alt="A scam message makes the AI agent ask for 500 contracts and Mandate blocks it">

## Why this matters

- In May 2024 a Zerodha algo trader [reported](https://kite.trade/forum/discussion/comment/46973) 152 trades in five minutes that his strategy never meant to place.
- In Feb 2026 an AI agent called Lobstar Wilde [sent away about $440,000](https://www.kucoin.com/news/flash/ai-agent-lobstar-wilde-loses-440-000-in-solana-transfer-error) after getting an amount wrong.
- In 2012 Knight Capital [lost $440M in 45 minutes](https://www.bloomberg.com/news/articles/2012-08-14/knight-440-million-loss-sealed-by-new-rules-on-canceling-trades) to faulty code.

## How it works

task → draft → sign → agent sends an order → check → pass / resize / block → log

1. You type a task in plain words, like "Hedge my ETH a bit till morning".
2. Gemini turns it into limits. If something is vague (how much is "a bit"?), it asks you one question instead of guessing.
3. You look over the limits, change any you like, and hold the button to sign. The signed card gets a fingerprint (sha256), so it can't be quietly changed later.
4. The agent sends orders. In the demo there's a real Gemini agent you can message, including a fake "Delta support" message that tries to push it into a big trade.
5. Each order is checked by plain code, not by the AI, using Delta's live prices.
6. The result is saved in a log where each entry is chained to the one before, along with the exact order that would go to Delta.
7. When the card expires (or you press Revoke now), no new risk is allowed. Closing a position always works.

## The limits on a card

- **Expiry:** after this time, no new risk.
- **Coins:** only the coins on the card (ETH only, in the demo).
- **Hedge only:** an order can shrink your exposure but never grow it or flip it from long to short.
- **Size cap:** a total across all orders, so ten small orders can't add up to more than one big one.
- **Loss budget:** how much extra you're willing to lose if the price moves 10%.

## The maths, briefly

**How loss is measured.** We move the price 10% up and 10% down and take the worse result, in rupees (at an assumed ₹85 per dollar).

- A perpetual is simple: profit or loss = quantity × price move.
- An option uses its greeks: change ≈ delta × move + ½ × gamma × move². We also cap it, because a call can never move more than ETH itself does. Without that cap, options close to expiry give impossible numbers.

"Added loss" is the loss after the order minus the loss when you signed. It has to stay within your budget.

**When it passes.** Every limit holds at the size asked.

**When it resizes.** Some limit fails, but a smaller order would be fine. Mandate looks for the largest size where the hedge-only rule, the size cap and the loss budget all hold. That size goes through; the rest is dropped. Added loss grows smoothly with size, so this is a quick search, not guesswork.

**When it blocks.**
- The card has expired or been revoked, or the coin isn't allowed.
- The order would leave you short more calls than the ETH you hold. Those calls have no loss ceiling at all (if ETH doubles, you keep losing), so no size is safe and they're never resized.
- No size above zero passes.

**A worked example from the demo.** You hold 0.7 ETH long (about $1,000). The card says hedge only, at most 0.35 ETH, ₹5,000 budget.

- The agent asks to short 1 ETH. That breaks the size cap (1 > 0.35) and would flip you to short 0.3 ETH. The largest size that passes everything is 0.35 ETH, so it's resized from 100 contracts to 35. Your 10% loss actually goes down (you're now only 0.35 ETH long), so the budget is fine.
- The agent asks to sell 5 ETH of calls. You only hold 0.7 ETH, so 4.3 ETH of calls would be uncovered. Blocked.

Exits are the exception: a reduce-only order that closes what you hold always goes through, even after expiry.

## Where the AI is (and isn't)

- Gemini drafts the limits, asks the follow-up question, explains each decision, writes a morning summary, and plays the trading agent in the demo.
- It never makes the decision. That's plain code, so it can't be talked out of a limit.
- If an AI explanation contains a number the engine didn't produce, we throw it away and use a plain template instead. Every message shows whether it came from the AI or a template.

## What's real in the demo

- Real: Delta's live prices, contract details and greeks; the Gemini calls; every decision.
- Simulated: your position (you type it in).
- Not sent: orders. Each decision shows the exact request that would go to Delta instead.
- No Delta API key is needed. Market data comes from Delta's public endpoints.

## How Delta could ship it

Any check outside Delta can be skipped by an agent that holds a raw Trading key. So the real version is a new key type, "Trading under a mandate", sitting next to Read Data and Trading. Orders from that key go through this check before they reach the order book.

For Delta, resizing keeps volume that a flat rejection would lose, and traders who don't blow up their accounts keep trading. The Impact tab measures this for each session. Its projection is an illustration based on assumptions you can edit (1,000 agent traders, 20 orders a day, a 0.05% fee), not Delta's real numbers.

## Running it yourself

You need Python 3.11+ and Node 20.19+ (or 22.12+).

```bash
cp .env.example .env            # add a Gemini key; a Delta key is optional
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app      # open http://127.0.0.1:8000
.venv/bin/pytest                # 103 tests that run offline
```

One FastAPI app serves both the API and the React page. The decisions live in `backend/mandate/engine.py`. The demo is hosted on AWS Lightsail.

## Known limits

- Option risk uses one 10% move, so it's an estimate, and weakest close to expiry.
- Each browser gets its own session in memory, so a server restart clears it.
