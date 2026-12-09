"""Descarga los polígonos de intensidad (MMI) de los ShakeMap de USGS para Chile.

Paso 5 del plan de la entrega 3 (docs/PLAN_ENTREGA3.md, sección 6.1).

Qué hace:
  1. Pide a la API FDSN de USGS los sismos con ShakeMap en el rectángulo de Chile
     (1.165 al 22-11-2026).
  2. De la ficha de cada sismo toma el ShakeMap preferido (products.shakemap[0]) y,
     dentro de su download/shape.zip, extrae solo la capa de intensidad mi.* (mi.shp,
     mi.dbf, mi.shx, mi.prj, mi.cpg). El zip completo pesa hasta 21 MB porque trae
     también PGA, PGV y aceleraciones espectrales; con pedidos HTTP parciales (Range)
     se baja solo el índice del zip y los archivos mi.*, unas diez veces menos.
  3. Guarda cada sismo en data/raw/usgs_shakemap/<id>/ junto con info.json (versión
     del ShakeMap) y escribe data/raw/usgs_shakemap/control.csv (id, versión, tamaño,
     fecha de descarga). Si la carpeta ya tiene mi.shp, no la vuelve a bajar.

Uso:
  app\\.venv\\Scripts\\python.exe scripts\\download_usgs_shakemaps.py
  app\\.venv\\Scripts\\python.exe scripts\\download_usgs_shakemaps.py --min-magnitude 7 --limit 5
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "raw" / "usgs_shakemap"
USER_AGENT = "chile-spatial-earthquake-project/1.0"  # el mismo de download_usgs_earthquakes.py
QUERY = "https://earthquake.usgs.gov/fdsnws/event/1/query"
CHILE = {"minlongitude": -76, "minlatitude": -56, "maxlongitude": -66, "maxlatitude": -17}
LAYER = ("mi.shp", "mi.shx", "mi.dbf", "mi.prj", "mi.cpg")
PAUSE = 0.2  # segundos entre sismos


def get(url: str, headers: dict | None = None, tries: int = 4) -> bytes:
    for attempt in range(tries):
        try:
            with urlopen(Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})}), timeout=90) as r:
                return r.read()
        except (HTTPError, URLError, TimeoutError) as exc:
            if isinstance(exc, HTTPError) and exc.code == 404:
                raise
            if attempt == tries - 1:
                raise
            time.sleep(2 * (attempt + 1))
    raise RuntimeError("inalcanzable")


class RemoteFile(io.RawIOBase):
    """Archivo remoto de solo lectura que se lee por tramos con Range (para zipfile)."""

    def __init__(self, url: str, size: int):
        self.url, self.size, self.pos, self.fetched = url, size, 0, 0
        self.cache: tuple[int, bytes] | None = None

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = 0) -> int:
        self.pos = {0: offset, 1: self.pos + offset, 2: self.size + offset}[whence]
        return self.pos

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            n = self.size - self.pos
        n = min(n, self.size - self.pos)
        if n <= 0:
            return b""
        if self.cache:  # zipfile lee muchos trozos chicos seguidos: se sirven del último tramo
            start, data = self.cache
            if start <= self.pos and self.pos + n <= start + len(data):
                out = data[self.pos - start:self.pos - start + n]
                self.pos += n
                return out
        length = max(n, 64 * 1024)
        end = min(self.size, self.pos + length) - 1
        data = get(self.url, {"Range": f"bytes={self.pos}-{end}"})
        self.fetched += len(data)
        self.cache = (self.pos, data)
        out = data[:n]
        self.pos += len(out)
        return out

    def readinto(self, b) -> int:
        data = self.read(len(b))
        b[:len(data)] = data
        return len(data)


def list_events(min_magnitude: float) -> list[dict]:
    params = {"format": "geojson", "starttime": "1900-01-01", **CHILE, "minmagnitude": min_magnitude,
              "eventtype": "earthquake", "producttype": "shakemap", "orderby": "magnitude"}
    data = json.loads(get(f"{QUERY}?{urlencode(params)}"))
    return [{"id": f["id"], "mag": f["properties"]["mag"], "detail": f["properties"]["detail"]}
            for f in data["features"]]


def download(event: dict) -> dict:
    folder = OUT / event["id"]
    row = {"event_id": event["id"], "magnitude": event["mag"], "version": "", "source": "",
           "bytes": 0, "status": "", "downloaded_at": ""}
    if (folder / "mi.shp").exists() and (folder / "info.json").exists():
        info = json.loads((folder / "info.json").read_text(encoding="utf-8")) if (folder / "info.json").exists() else {}
        row.update(version=info.get("version", ""), source=info.get("source", ""), status="ya estaba",
                   bytes=sum(p.stat().st_size for p in folder.glob("mi.*")))
        return row
    detail = json.loads(get(event["detail"]))
    product = detail["properties"]["products"]["shakemap"][0]
    contents = product["contents"]
    version = str(product["properties"].get("version", ""))
    row.update(version=version, source=product.get("source", ""))
    zinfo = contents.get("download/shape.zip")
    if not zinfo:
        row["status"] = "sin shape.zip"
        return row
    remote = RemoteFile(zinfo["url"], int(zinfo["length"]))
    with zipfile.ZipFile(io.BufferedReader(remote, buffer_size=64 * 1024)) as z:
        names = {Path(n).name: n for n in z.namelist()}
        if "mi.shp" not in names:
            row["status"] = "zip sin mi.shp"
            return row
        folder.mkdir(parents=True, exist_ok=True)
        for name in LAYER:
            if name in names:
                (folder / name).write_bytes(z.read(names[name]))
    info = {"event_id": event["id"], "code": product.get("code"), "source": product.get("source"),
            "version": version, "update_time": product.get("updateTime"),
            "shape_zip_url": zinfo["url"], "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (folder / "info.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    row.update(status="descargado", bytes=remote.fetched, downloaded_at=info["retrieved_at"])
    return row


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--min-magnitude", type=float, default=4.0)
    parser.add_argument("--limit", type=int, default=0, help="solo los N sismos más grandes (prueba)")
    args = parser.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    events = list_events(args.min_magnitude)
    if args.limit:
        events = events[:args.limit]
    print(f"{len(events)} sismos con ShakeMap (M >= {args.min_magnitude})")
    control = OUT / "control.csv"
    previous = {}
    if control.exists():
        with control.open(encoding="utf-8", newline="") as f:
            previous = {r["event_id"]: r for r in csv.DictReader(f)}
    t0 = time.time()
    total = 0
    for i, event in enumerate(events, 1):
        try:
            row = download(event)
        except Exception as exc:  # se anota y se sigue: una ficha rota no detiene la descarga
            row = {"event_id": event["id"], "magnitude": event["mag"], "version": "", "source": "",
                   "bytes": 0, "status": f"error: {exc}"[:200], "downloaded_at": ""}
        if row["status"] == "ya estaba" and event["id"] in previous:
            row = {**previous[event["id"]], "status": previous[event["id"]]["status"]}
        previous[event["id"]] = row
        total += int(row["bytes"] or 0)
        if row["status"] not in ("ya estaba", "descargado") or i % 50 == 0 or i == len(events):
            print(f"  {i}/{len(events)} {event['id']} M{event['mag']}: {row['status']} "
                  f"({total / 1e6:.0f} MB, {time.time() - t0:.0f} s)")
        if row["status"] == "descargado":
            time.sleep(PAUSE)
    with control.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["event_id", "magnitude", "version", "source", "bytes", "status", "downloaded_at"])
        w.writeheader()
        w.writerows(sorted(previous.values(), key=lambda r: -float(r["magnitude"] or 0)))
    counts: dict[str, int] = {}
    for r in previous.values():
        key = r["status"] if not r["status"].startswith("error") else "error"
        counts[key] = counts.get(key, 0) + 1
    print("Resumen:", counts, f"| control: {control.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
