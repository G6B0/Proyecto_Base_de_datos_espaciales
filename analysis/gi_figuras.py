import csv
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

filas = list(csv.DictReader(open("docs/analisis/gi_comparacion.csv", encoding="utf-8")))
nombres = [f["version"] for f in filas]
z196 = [int(f["z196"]) for f in filas]
bonf = [int(f["bonferroni"]) for f in filas]

x = range(len(nombres))
plt.figure(figsize=(6, 4))
plt.bar([i - 0.2 for i in x], z196, 0.4, label="z ≥ 1,96")
plt.bar([i + 0.2 for i in x], bonf, 0.4, label="Bonferroni (z ≥ 4,2)")
plt.xticks(list(x), nombres)
plt.ylabel("Hexágonos calientes")
plt.title("Zonas calientes Gi*: catálogo completo vs sin réplicas")
plt.legend()
plt.tight_layout()
plt.savefig("docs/analisis/img/gi_comparacion.png", dpi=150)