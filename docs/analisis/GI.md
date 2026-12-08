# Zonas calientes con Getis-Ord Gi\*

**Autores:** Ignacio Barría (cálculo original, rama `gi-hotspots`, 01-12-2026) y Gabriel (integración al modelo, 08-12-2026)
**Script:** `db/hotspots_gi.sql` · **Tablas:** `seismic.hex_cell`, `seismic.hotspot_gi` · **Consultas:** 21 y 22 de `db/queries.sql` · **Figuras:** `scripts/plot_gi.py` → `docs/img/gi/`

## Para qué

Responder **dónde se concentra la sismicidad más de lo esperable** (diapositivas 34 a 44 de la materia), y ver cómo cambia la respuesta al quitar las réplicas.

## Método

1. **Unidad espacial:** grilla de hexágonos de **25 km de lado** construida en UTM 19S (EPSG:32719, en metros) con `ST_HexagonGrid` y llevada a 4326 para cruzarla con los sismos. Se usan los hexágonos a 200 km o menos de alguna región: **1.998 hexágonos**. Se usan hexágonos y no comunas porque las comunas tienen tamaños muy distintos (problema de la unidad de área modificable, MAUP).
2. **Variable:** sismos Mw ≥ 4 desde 1960 por hexágono, en dos catálogos:
   - **completo:** `v_event_location_unique`, sin duplicados CSN–USGS (41.261 sismos caen en la grilla);
   - **sin réplicas:** los de papel `mainshock` o `independent` en la ejecución de referencia de Gardner-Knopoff (`v_event_role`; 14.520 en la grilla).
3. **Vecindad:** binaria, los hexágonos que se tocan más el propio (por eso Gi\* lleva asterisco).
4. **Estadístico:** Gi\* = (Σⱼ xⱼ − x̄·k) / (S·√((n·k − k²)/(n − 1))), con k = número de vecinos (incluido el propio), y x̄ y S = media y desviación estándar de los conteos de los n hexágonos.
5. **Significancia:** valor p bilateral = erfc(|z|/√2), calculado en SQL. Clases al 90, 95 y 99 % (|z| ≥ 1,645, 1,96 y 2,576). Para los falsos positivos por probar 1.998 hexágonos a la vez (diapositiva 40), se calculan las dos correcciones al 5 %: **Bonferroni** (p·n ≤ 0,05, equivale a z ≥ 4,2) y **FDR de Benjamini-Hochberg**.

La integración al modelo reproduce exactamente los z de la versión original en los 1.998 hexágonos de los dos catálogos.

## Resultados (consulta 21)

| | Completo | Sin réplicas |
|---|---:|---:|
| Sismos en la grilla | 41.261 | 14.520 |
| Desviación estándar por hexágono | 59,0 | 12,3 |
| Máximo en un hexágono | 913 | 93 |
| Calientes al 95 % | 189 | 363 |
| Calientes al 99 % | 138 | 277 |
| Calientes con FDR 5 % | 118 | 261 |
| Calientes con Bonferroni 5 % | 80 | 143 |
| Fríos | 0 | 0 |

Por zona, hexágonos calientes al 95 %:

| Zona | Completo | Sin réplicas |
|---|---:|---:|
| Maule (34,5–38,5° S, costa) | 26 | 16 |
| Iquique mar adentro | 8 | 5 |
| Norte (resto, al norte de 26° S) | 70 | 174 |
| Centro (26–34,5° S) | 85 | 160 |
| Sur | 0 | 8 |

Las 20 zonas más fuertes sin réplicas (consulta 22) forman dos núcleos, todas significativas con Bonferroni:

- **Bajo San Juan, Argentina (31–32° S, 68–70° O):** z hasta 10,0. Es la zona de subducción plana ("flat slab") bajo Coquimbo y San Juan, con mucha sismicidad de profundidad intermedia. Los hexágonos más fuertes están a 29–194 km de la comuna chilena más cercana (Salamanca, Vicuña, Monte Patria). La costa de Los Vilos y La Ligua también aparece.
- **Precordillera de Tarapacá y Antofagasta (20,5–23,9° S):** z hasta 9,3, bajo Calama, Pica, Ollagüe, Pozo Almonte y San Pedro de Atacama: sismicidad intraplaca de profundidad intermedia.

## Lectura

1. **Las réplicas fabrican zonas calientes locales.** Donde dominan las secuencias (Maule 2010, Iquique 2014), las zonas calientes se achican al quitar las réplicas: lo que parecía una zona activa era, en buena parte, una sola secuencia.
2. **Pero en total, sin réplicas hay casi el doble de zonas calientes.** Parece contradictorio y no lo es: Gi\* compara cada vecindad con la media y la desviación estándar **de todo el país**. Con réplicas, unos pocos hexágonos acumulan cientos de sismos (hasta 913) y la desviación estándar sube a 59: el denominador crece y el z de los demás hexágonos baja. Sin réplicas la desviación baja a 12,3 y la sismicidad de fondo del norte y el centro se vuelve significativa.
3. **La sismicidad de fondo se concentra en la profundidad intermedia del norte y en la subducción plana bajo San Juan**, no en las zonas de los grandes terremotos recientes. Es la lectura útil para el riesgo de largo plazo: las réplicas dicen dónde fue el último gran terremoto, la sismicidad de fondo dice dónde la placa está activa todo el tiempo.
4. **No hay zonas frías.** Con conteos muy asimétricos (la mayoría de los hexágonos con 0 a pocos sismos), el z de un hexágono vacío no llega a −1,645 (el más bajo es −0,93 con réplicas y −1,57 sin ellas). La ausencia de sismos no se puede distinguir del azar con esta escala.
5. **Comparaciones múltiples:** al 95 % sin corrección se esperarían unos 50 falsos positivos entre 1.998 hexágonos (aproximadamente). Con Bonferroni, que es muy estricta, igual quedan 143 zonas calientes sin réplicas, así que el patrón no es un artefacto.

## Conclusión para el informe

Gi\* sobre el catálogo sin réplicas muestra la sismicidad de fondo: dos núcleos robustos, incluso con Bonferroni (la precordillera de Tarapacá y Antofagasta, y la subducción plana bajo San Juan y Coquimbo). Con el catálogo completo, las secuencias del Maule e Iquique crean zonas calientes que en parte desaparecen al quitarlas, y su peso en la desviación estándar oculta el resto. Es la misma lección del test de Knox: sin quitar las réplicas, los métodos de agrupamiento miden las secuencias y no la actividad de la placa.
