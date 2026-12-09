"""Sismos Chile · Observatorio — API y servidor de la interfaz.

    app\\.venv\\Scripts\\python -m uvicorn app.api.main:app --host 127.0.0.1 --port 8000

Sirve la API (/api/..., /tiles/...) y los archivos de app/web/ en la raíz.
Requiere la base local encendida (scripts/start_local_postgis.ps1).
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .db import fetch_one, pool
from .routes import areas, communes, events, hotspots, intensity, plate, replay, sequences

WEB = Path(__file__).resolve().parents[1] / "web"


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open(wait=True, timeout=15)
    yield
    pool.close()


app = FastAPI(title="Sismos Chile · Observatorio", lifespan=lifespan)
app.include_router(events.router)
app.include_router(areas.router)
app.include_router(sequences.router)
app.include_router(hotspots.router)
app.include_router(communes.router)
app.include_router(replay.router)
app.include_router(plate.router)
app.include_router(intensity.router)


@app.get("/api/health")
def health():
    row = fetch_one("SELECT postgis_lib_version() AS postgis, current_setting('server_version') AS postgres")
    return {"status": "ok", **row}


class RevalidatedStaticFiles(StaticFiles):
    """Archivos de app/web/ con Cache-Control: no-cache.

    Sin esa cabecera el navegador puede reutilizar un JavaScript viejo de su
    caché después de un cambio; así siempre pregunta (y recibe 304 si no cambió).
    """

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


# Al final: todo lo que no es API se busca en app/web/ (index.html en "/").
app.mount("/", RevalidatedStaticFiles(directory=WEB, html=True), name="web")
