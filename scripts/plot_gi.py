"""Figuras de las zonas calientes Getis-Ord Gi* para el informe.

Lee seismic.hotspot_gi y seismic.hex_cell (db/hotspots_gi.sql) y escribe:
  docs/img/gi/01_mapa_gi.png        mapa de zonas calientes: completo vs sin réplicas
  docs/img/gi/02_conteo_gi.png      hexágonos calientes por nivel de confianza y corrección

    "C:\\Program Files\\QGIS 3.44.13\\bin\\python-qgis-ltr.bat" scripts\\plot_gi.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import psycopg2  # noqa: E402
from matplotlib.collections import PolyCollection  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "img" / "gi"

SURFACE, INK, INK_2, GRID = "#fcfcfb", "#0b0b0b", "#52514e", "#e6e5e1"
CATALOG_COLOR = {"completo": "#2a78d6", "sin_replicas": "#eb6834"}
CATALOG_LABEL = {"completo": "Catálogo completo", "sin_replicas": "Sin réplicas (Gardner-Knopoff)"}
# Rampa secuencial de un solo tono (claro -> oscuro) para la confianza.
CLASS_COLOR = {"no_significativo": "#ecebe7", "caliente_90": "#f7c4a6", "caliente_95": "#ee8452",
               "caliente_99": "#b4431a"}
CLASS_LABEL = {"caliente_99": "Caliente 99 %", "caliente_95": "Caliente 95 %", "caliente_90": "Caliente 90 %",
               "no_significativo": "No significativo"}


def env(name: str) -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip()
    raise KeyError(name)


def style():
    plt.rcParams.update({"figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
                         "axes.edgecolor": GRID, "axes.labelcolor": INK_2, "xtick.color": INK_2,
                         "ytick.color": INK_2, "font.size": 10, "axes.spines.top": False,
                         "axes.spines.right": False, "axes.titlepad": 10})


def rings(geometry: dict) -> list[np.ndarray]:
    polys = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    return [np.array(p[0]) for p in polys]


def map_figure(cur, out: Path):
    cur.execute("""
        SELECT g.catalog, g.class, g.bonferroni, ST_AsGeoJSON(h.geom, 4)
        FROM seismic.hotspot_gi AS g JOIN seismic.hex_cell AS h USING (hex_id)
    """)
    hexes = cur.fetchall()
    cur.execute("""
        SELECT ST_AsGeoJSON(ST_Simplify(geom, 0.03), 3)
        FROM seismic.administrative_area WHERE level = 'region'
    """)
    regions = [r for (g,) in cur.fetchall() for r in rings(json.loads(g))]

    fig, axes = plt.subplots(1, 2, figsize=(10, 11.5), sharey=True)
    lat0 = -33.0
    for ax, catalog in zip(axes, ("completo", "sin_replicas")):
        rows = [h for h in hexes if h[0] == catalog]
        for cls in ("no_significativo", "caliente_90", "caliente_95", "caliente_99"):
            polys = [r for h in rows if h[1] == cls for r in rings(json.loads(h[3]))]
            ax.add_collection(PolyCollection(polys, facecolors=CLASS_COLOR[cls], edgecolors=SURFACE,
                                             linewidths=0.3, zorder=2))
        strict = [r for h in rows if h[2] and h[1].startswith("caliente") for r in rings(json.loads(h[3]))]
        ax.add_collection(PolyCollection(strict, facecolors="none", edgecolors=INK, linewidths=0.7, zorder=3))
        ax.add_collection(PolyCollection(regions, facecolors="none", edgecolors=INK_2, linewidths=0.5,
                                         alpha=0.7, zorder=4))
        hot = sum(1 for h in rows if h[1] in ("caliente_95", "caliente_99"))
        bonf = sum(1 for h in rows if h[2] and h[1].startswith("caliente"))
        ax.set_title(f"{CATALOG_LABEL[catalog]}\n{hot} calientes al 95 % · {bonf} con Bonferroni",
                     loc="left", fontsize=11, fontweight="bold")
        ax.set_xlim(-77, -65)
        ax.set_ylim(-57, -16)
        ax.set_aspect(1 / math.cos(math.radians(lat0)))
        ax.set_xticks([-75, -70, -65], ["75° O", "70° O", "65° O"])
        ax.set_yticks(range(-55, -15, 5), [f"{-v}° S" for v in range(-55, -15, 5)])
        ax.grid(color=GRID, linewidth=0.6)
        ax.set_axisbelow(True)
    handles = [Patch(facecolor=CLASS_COLOR[c], edgecolor="none", label=CLASS_LABEL[c])
               for c in ("caliente_99", "caliente_95", "caliente_90", "no_significativo")]
    handles.append(Patch(facecolor="none", edgecolor=INK, linewidth=0.9, label="Significativo con Bonferroni"))
    fig.legend(handles=handles, loc="upper center", bbox_to_anchor=(0.5, 0.955), ncol=5, frameon=False,
               fontsize=9, handlelength=1.2, columnspacing=1.2)
    fig.suptitle("Gi*: sin réplicas se achican las zonas del Maule e Iquique y crecen las del norte y el centro",
                 x=0.06, ha="left", y=1.0, fontsize=13, fontweight="bold")
    fig.text(0.06, 0.972, "Sismos Mw ≥ 4 desde 1960 por hexágono de 25 km de lado; vecindad: hexágonos que se tocan "
                          "más el propio. Ningún hexágono resulta frío.", fontsize=9, color=INK_2)
    fig.tight_layout(rect=(0, 0, 1, 0.94))
    fig.savefig(out, dpi=150, bbox_inches="tight", pad_inches=0.25)
    plt.close(fig)


def count_figure(cur, out: Path):
    cur.execute("""
        SELECT catalog,
               count(*) FILTER (WHERE class LIKE 'caliente%%'),
               count(*) FILTER (WHERE class IN ('caliente_95', 'caliente_99')),
               count(*) FILTER (WHERE class = 'caliente_99'),
               count(*) FILTER (WHERE z > 0 AND fdr),
               count(*) FILTER (WHERE z > 0 AND bonferroni),
               round(stddev_pop(events), 1), max(events), sum(events)
        FROM seismic.hotspot_gi GROUP BY catalog ORDER BY catalog
    """)
    rows = {r[0]: r[1:] for r in cur.fetchall()}
    levels = ["90 %", "95 %", "99 %", "FDR 5 %", "Bonferroni 5 %"]
    fig, ax = plt.subplots(figsize=(9, 4.6))
    x = np.arange(len(levels))
    width = 0.38
    for k, catalog in enumerate(("completo", "sin_replicas")):
        values = rows[catalog][:5]
        bars = ax.bar(x + (k - 0.5) * width, values, width=width, color=CATALOG_COLOR[catalog],
                      edgecolor=SURFACE, linewidth=2, label=CATALOG_LABEL[catalog])
        for bar, value in zip(bars, values):
            ax.text(bar.get_x() + bar.get_width() / 2, value + 6, f"{value}", ha="center", va="bottom",
                    fontsize=9, color=INK)
    ax.set_xticks(x, levels)
    ax.set_ylabel("Hexágonos calientes (de 1.998)")
    ax.set_ylim(0, max(max(rows[c][:5]) for c in rows) * 1.12)
    ax.set_axisbelow(True)
    ax.grid(axis="y", color=GRID, linewidth=0.8)
    ax.legend(frameon=False, loc="upper right")
    sd = {c: str(rows[c][5]).replace(".", ",") for c in rows}
    ax.set_title("Quitar las réplicas casi duplica las zonas calientes", loc="left", fontsize=13,
                 fontweight="bold", pad=36)
    ax.text(0, 1.02, "Nivel de confianza o corrección por comparaciones múltiples.\n"
                     f"Desviación estándar de sismos por hexágono: {sd['completo']} con réplicas, "
                     f"{sd['sin_replicas']} sin réplicas.",
            transform=ax.transAxes, fontsize=9, color=INK_2)
    fig.tight_layout()
    fig.savefig(out, dpi=150, bbox_inches="tight", pad_inches=0.25)
    plt.close(fig)
    return rows


def main():
    style()
    OUT.mkdir(parents=True, exist_ok=True)
    connection = psycopg2.connect(host="127.0.0.1", port=int(env("POSTGRES_PORT")), dbname=env("POSTGRES_DB"),
                                  user=env("POSTGRES_USER"), password=env("POSTGRES_PASSWORD"))
    cur = connection.cursor()
    map_figure(cur, OUT / "01_mapa_gi.png")
    rows = count_figure(cur, OUT / "02_conteo_gi.png")
    connection.close()
    for catalog, values in rows.items():
        print(catalog, values)
    print("ok", OUT)


if __name__ == "__main__":
    main()
