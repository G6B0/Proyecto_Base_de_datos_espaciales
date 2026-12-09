"""Gráficos de intensidad ShakeMap y población expuesta para el informe.

Lee seismic.shakemap_contour y seismic.event_intensity_exposure (los llena
db/load_shakemaps.sql) y genera en docs/img/intensidad/:

  01_expuestos.png   Terremotos Mw >= 7: población con MMI >= VI frente a la que
                     vive a 100 km del epicentro (consulta 20).
  02_maule.png       Maule 2010: franjas MMI del ShakeMap sobre las regiones, con
                     la población expuesta por nivel.

Colores MMI: los oficiales de USGS (los mismos de la interfaz).

    "C:\\Program Files\\QGIS 3.44.13\\bin\\python-qgis-ltr.bat" scripts\\plot_intensity.py
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import psycopg2  # noqa: E402
from matplotlib.patches import PathPatch, Patch  # noqa: E402
from matplotlib.path import Path as MplPath  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "img" / "intensidad"

SURFACE, INK, INK_2, INK_3 = "#fcfcfb", "#0b0b0b", "#52514e", "#8a8984"
GRID = "#e6e5e1"
BLUE, NEUTRAL = "#2a78d6", "#b9b8b3"
MMI_COLORS = {1: "#ffffff", 2: "#bfccff", 3: "#bfccff", 4: "#a0e6ff", 5: "#80ffff", 6: "#7aff93",
              7: "#ffff00", 8: "#ffc800", 9: "#ff9100", 10: "#ff0000"}
ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"]
MAULE = "official20100227063411530_30"
SOURCE_NOTE = ("Fuente: USGS ShakeMap; Censo 2024 (INE); DPA 2023. Autorizada su circulación por Resolución "
               "Nº 87 del 2023 de la Dirección Nacional de Fronteras y Límites del Estado.")

plt.rcParams.update({
    "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
    "axes.edgecolor": GRID, "axes.labelcolor": INK_2, "text.color": INK,
    "xtick.color": INK_2, "ytick.color": INK_2, "font.size": 10,
    "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.8,
    "axes.titlesize": 13, "axes.titleweight": "bold", "axes.titlelocation": "left", "axes.titlepad": 26,
})


def env(name: str) -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip()
    raise KeyError(name)


def connect():
    return psycopg2.connect(host="127.0.0.1", port=int(env("POSTGRES_PORT")), dbname=env("POSTGRES_DB"),
                            user=env("POSTGRES_USER"), password=env("POSTGRES_PASSWORD"))


def millions(v: float) -> str:
    return f"{v / 1e6:.1f} M".replace(".", ",") if v >= 1e6 else f"{v / 1e3:.0f} mil"


def subtitle(ax, text: str):
    ax.text(0, 1.02, text, transform=ax.transAxes, color=INK_2, fontsize=9.5, va="bottom")


def save(fig, name: str):
    OUT.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT / name, dpi=150, bbox_inches="tight", pad_inches=0.25)
    plt.close(fig)
    print("ok", name)


def plot_exposed(cur):
    cur.execute("""
        SELECT e.occurred_at::date, e.mw_homogenized::float, city.name,
               x6.population, ring.population_100km
        FROM seismic.earthquake_event AS e
        JOIN seismic.event_intensity_exposure AS x6 ON x6.earthquake_event_id = e.earthquake_event_id AND x6.mmi = 6
        LEFT JOIN seismic.event_match AS pair ON pair.usgs_event_id = e.earthquake_event_id
        LEFT JOIN seismic.event_population_exposure AS ring
               ON ring.earthquake_event_id = coalesce(pair.csn_event_id, e.earthquake_event_id)
        LEFT JOIN seismic.event_urban_area AS near ON near.earthquake_event_id = e.earthquake_event_id AND near.distance_rank = 1
        LEFT JOIN seismic.urban_area AS city ON city.urban_area_id = near.urban_area_id
        WHERE e.mw_homogenized >= 7
        ORDER BY x6.population DESC
        LIMIT 12
    """)
    rows = cur.fetchall()[::-1]
    labels = [f"{d:%d-%m-%Y} · {(c or '').title()} · Mw {str(round(m, 1)).replace('.', ',')}" for d, m, c, _, _ in rows]
    six = np.array([r[3] for r in rows], float)
    ring = np.array([r[4] or 0 for r in rows], float)
    y = np.arange(len(rows))
    fig, ax = plt.subplots(figsize=(9.5, 6.2))
    h = 0.36
    ax.barh(y + h / 2, six, h, color=BLUE, label="Con intensidad MMI ≥ VI (ShakeMap)", zorder=3)
    ax.barh(y - h / 2, ring, h, color=NEUTRAL, label="A 100 km o menos del epicentro", zorder=3)
    for yi, v in zip(y, six):
        ax.text(v + 1.5e5, yi + h / 2, millions(v), va="center", fontsize=8.5, color=INK)
    ax.set_yticks(y, labels, fontsize=9)
    ax.set_xlabel("Personas (Censo 2024, manzanas por su punto interior)")
    ax.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f"{v / 1e6:.0f} M"))
    ax.grid(axis="y", visible=False)
    ax.set_xlim(0, six.max() * 1.12)
    ax.set_title("Cuántas personas sintieron una sacudida fuerte")
    subtitle(ax, "Terremotos Mw ≥ 7 con ShakeMap: población con MMI ≥ VI frente a la que vive cerca del epicentro")
    ax.legend(loc="lower right", frameon=False, fontsize=9)
    fig.text(0, -0.13, SOURCE_NOTE, fontsize=6.5, color=INK_3, transform=ax.transAxes, va="top")
    save(fig, "01_expuestos.png")


def rings_to_path(geometry: dict) -> MplPath:
    polys = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    verts, codes = [], []
    for poly in polys:
        for ring in poly:  # exterior y hoyos: el relleno respeta los hoyos (regla par-impar)
            ring = np.asarray(ring)
            verts.extend(ring.tolist())
            codes.extend([MplPath.MOVETO] + [MplPath.LINETO] * (len(ring) - 2) + [MplPath.CLOSEPOLY])
    return MplPath(verts, codes) if verts else None


def plot_maule(cur):
    box = (-76.5, -40.5, -68.0, -30.5)
    cur.execute("""
        SELECT c.contour_value::int, ST_AsGeoJSON(ST_SimplifyPreserveTopology(c.geom, 0.01), 4),
               ST_X(e.geom), ST_Y(e.geom)
        FROM seismic.shakemap_contour c JOIN seismic.earthquake_event e USING (earthquake_event_id)
        WHERE e.source_code = 'usgs' AND e.source_event_id = %s AND c.metric = 'mmi'
        ORDER BY c.contour_value
    """, (MAULE,))
    bands = cur.fetchall()
    cur.execute("""
        SELECT x.mmi, x.population FROM seismic.event_intensity_exposure x
        JOIN seismic.earthquake_event e USING (earthquake_event_id)
        WHERE e.source_code = 'usgs' AND e.source_event_id = %s ORDER BY x.mmi
    """, (MAULE,))
    exposure = dict(cur.fetchall())
    cur.execute("""
        SELECT ST_AsGeoJSON(ST_SimplifyPreserveTopology(ST_ClipByBox2D(geom, ST_MakeEnvelope(%s, %s, %s, %s, 4326)), 0.01), 4)
        FROM seismic.administrative_area WHERE level = 'region'
    """, box)
    regions = [json.loads(r[0]) for r in cur.fetchall() if r[0]]

    fig, ax = plt.subplots(figsize=(7.2, 8.4))
    ax.grid(False)
    for mmi, geo, _, _ in bands:
        path = rings_to_path(json.loads(geo))
        if mmi < 3 or path is None:
            continue
        ax.add_patch(PathPatch(path, facecolor=MMI_COLORS[min(mmi, 10)], edgecolor="none", alpha=0.85, zorder=2))
    for geo in regions:
        path = rings_to_path(geo) if geo["type"] in ("Polygon", "MultiPolygon") else None
        if path is not None:
            ax.add_patch(PathPatch(path, facecolor="none", edgecolor=INK_2, linewidth=0.5, zorder=3))
    lon, lat = bands[0][2], bands[0][3]
    ax.plot(lon, lat, marker="*", markersize=16, color=INK, markeredgecolor=SURFACE, zorder=5)
    ax.annotate("Epicentro\n27-02-2010, Mw 8,8", (lon, lat), xytext=(-74, 14), textcoords="offset points",
                fontsize=8.5, color=INK, arrowprops={"arrowstyle": "-", "color": INK_2, "lw": 0.7})
    for name, x, y in [("Santiago", -70.65, -33.45), ("Concepción", -73.05, -36.83), ("Talca", -71.66, -35.43),
                       ("Valparaíso", -71.62, -33.05), ("Temuco", -72.59, -38.74)]:
        ax.plot(x, y, "o", markersize=3.5, color=INK, zorder=5)
        ax.text(x + 0.12, y, name, fontsize=8.5, va="center", zorder=5)
    ax.set_xlim(box[0], box[2])
    ax.set_ylim(box[1], box[3])
    ax.set_aspect(1 / np.cos(np.radians(-35.5)))
    ax.tick_params(labelsize=8)
    levels = [k for k, *_ in bands if k >= 3]
    handles = [Patch(facecolor=MMI_COLORS[min(k, 10)], edgecolor=GRID,
                     label=f"{ROMAN[k]}" + (f" · {millions(exposure[k])} con MMI ≥ {ROMAN[k]}" if k in exposure and k >= 5 else ""))
               for k in levels]
    ax.legend(handles=handles[::-1], title="Intensidad MMI", loc="lower left", fontsize=8, title_fontsize=8.5,
              frameon=True, facecolor=SURFACE, edgecolor=GRID)
    ax.set_title("Maule 2010: intensidad y población expuesta")
    subtitle(ax, f"Franjas MMI del ShakeMap (USGS). Con MMI ≥ VI: {millions(exposure.get(6, 0))} de personas")
    fig.text(0, -0.06, SOURCE_NOTE, fontsize=6.5, color=INK_3, transform=ax.transAxes, va="top", wrap=True)
    save(fig, "02_maule.png")


def main():
    connection = connect()
    with connection, connection.cursor() as cur:
        plot_exposed(cur)
        plot_maule(cur)
    connection.close()


if __name__ == "__main__":
    main()
