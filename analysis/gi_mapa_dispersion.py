import csv
import re

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

csv.field_size_limit(10**9)
RUTA = "docs/analisis/"
LUGAR = {
    1833: "San Pedro de Atacama",
    1832: "a 23 km de San Pedro de Atacama (fuera de Chile)",
    1878: "a 40 km de San Pedro de Atacama (fuera de Chile)",
    1473: "a 115 km de Salamanca (fuera de Chile)",
    1584: "Calama",
    1585: "Pica",
}


def anillos(wkt):
    salida = []
    for r in re.findall(r"\(([^()]+)\)", wkt):
        pts = [tuple(map(float, p.split()[:2])) for p in r.split(",")]
        if len(pts) >= 3:
            salida.append(pts)
    return salida


# Sismos
lon, lat, prof, rol = [], [], [], []
for f in csv.DictReader(open(RUTA + "gi_eventos.csv", encoding="utf-8")):
    lon.append(float(f["lon"]))
    lat.append(float(f["lat"]))
    prof.append(float(f["depth_km"]) if f["depth_km"] else np.nan)
    rol.append(f["role"])
lon, lat, prof, rol = map(np.array, (lon, lat, prof, rol))
sin_rep = np.isin(rol, ["mainshock", "independent"])

# Regiones
chile = []
for f in csv.DictReader(open(RUTA + "gi_regiones.csv", encoding="utf-8")):
    chile += anillos(f["wkt"])

# Hexagonos con mayor z
hexes = {"completo": [], "sin_replicas": []}
for f in csv.DictReader(open(RUTA + "gi_top_hex.csv", encoding="utf-8")):
    hexes[f["version"]].append(f)

paneles = [
    ("Con réplicas (catálogo completo)", np.ones(len(lon), bool), "completo"),
    ("Sin réplicas (Gardner-Knopoff)", sin_rep, "sin_replicas"),
]

fig, axs = plt.subplots(1, 2, figsize=(11, 12), sharey=True)
for ax, (titulo, mascara, version) in zip(axs, paneles):
    for r in chile:
        xs, ys = zip(*r)
        ax.plot(xs, ys, lw=0.5, color="0.45", zorder=1)
    sc = ax.scatter(lon[mascara], lat[mascara], c=prof[mascara], s=2,
                    cmap="viridis_r", vmin=0, vmax=300, alpha=0.6,
                    linewidths=0, zorder=2)
    leyenda = []
    for i, h in enumerate(hexes[version], start=1):
        for r in anillos(h["wkt"]):
            xs, ys = zip(*(r + [r[0]]))
            ax.plot(xs, ys, color="red", lw=2.0 if i == 1 else 1.0, zorder=3)
            ax.text(np.mean(xs), np.mean(ys), str(i), color="red", fontsize=8,
                    ha="center", va="center", fontweight="bold", zorder=4,
                    bbox=dict(fc="white", ec="none", alpha=0.7, pad=0.5))
        leyenda.append(f"{i}: hexágono {h['hex_id']}, n={h['n']}, z={h['z']}\n    {LUGAR[int(h['hex_id'])]}")
    ax.text(0.03, 0.02, "Mayor puntaje Gi*\n" + "\n".join(leyenda),
            transform=ax.transAxes, fontsize=7, va="bottom",
            bbox=dict(fc="white", ec="0.6", alpha=0.85))
    ax.set_title(f"{titulo}\n{int(mascara.sum()):,} sismos".replace(",", "."), fontsize=10)
    ax.set_xlim(-77, -65)
    ax.set_ylim(-57, -16)
    ax.set_aspect(1 / np.cos(np.radians(37)))
    ax.set_xlabel("Longitud")
axs[0].set_ylabel("Latitud")

fig.colorbar(sc, ax=axs, shrink=0.5, label="Profundidad (km)")
fig.suptitle("Sismos Mw ≥ 4 desde 1960 y zonas con mayor puntaje Getis-Ord Gi*", fontsize=12)
fig.text(0.5, 0.01,
         "Fuente: Centro Sismológico Nacional (Universidad de Chile) y USGS. Límites: DPA 2023. "
         "Autorizada su circulación por Resolución Nº 87 del 2023 de la Dirección Nacional de "
         "Fronteras y Límites del Estado.", ha="center", fontsize=6)
fig.savefig(RUTA + "img/gi_mapa_dispersion.png", dpi=150, bbox_inches="tight")
print("Listo: docs/analisis/img/gi_mapa_dispersion.png")


