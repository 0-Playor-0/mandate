# Mandate

A trader gives an AI agent one task and a rupee budget. Before any agent order reaches Delta Exchange, Mandate checks it against Delta's live prices and contract specs and returns **ALLOW, RESIZE or BLOCK**.

## Run locally
```bash
cp .env.example .env                       # fill in keys
cd backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm install && npm run build
cd ../backend && .venv/bin/uvicorn main:app --reload   # http://127.0.0.1:8000
```
Dev with hot reload: run uvicorn as above and `npm run dev` in `frontend/` (proxies `/api`).

Tests: `cd backend && .venv/bin/pytest` (offline) · `.venv/bin/pytest -m live` (read-only calls to Delta India production)

## Share it publicly (Cloudflare quick tunnel)
```bash
brew install cloudflared      # once
./run_public.sh --build       # builds the frontend, starts uvicorn (1 worker) + tunnel, prints the https URL
```
The URL is random and changes on every start; keep the terminal open (the Mac stays awake while it runs).
