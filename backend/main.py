"""Mandate API. Serves /api/* and the built React app from frontend/dist."""
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

load_dotenv()

DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

app = FastAPI(title="Mandate")


@app.get("/api/hello")
def hello() -> dict:
    return {"app": "mandate", "message": "hello from FastAPI"}


# Mounted last so /api routes take precedence.
if DIST.is_dir():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
