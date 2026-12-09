# Interfaz: del diseño a la aplicación

**Fecha:** 2026-11-22
**Diseño:** proyecto "Sismos Chile · Observatorio" en Superdesign ([canvas](https://superdesign.dev/teams/f3a38209-a57f-4aa7-b872-ecf0d1493eb9/projects/562da62f-78e2-42c5-a41f-a573b77052ac)).
**Presentación:** 11-12-2026, en vivo en el computador de Gabriel, con la base local.

---

## 1. Qué hay en el repositorio

| Archivo | Qué es |
|---|---|
| `.superdesign/design-system.md` | Sistema de diseño: producto, los cinco modos, colores (la interfaz es monocroma; el color es dato), tipografías, componentes de vidrio y movimiento. Es la referencia para todo lo visual. |
| `docs/design/01_explorar.html` … `05_mi_comuna.html` | Las cinco pantallas aprobadas, exportadas de Superdesign. Se abren en el navegador. Los fondos son imágenes; en la aplicación se reemplazan por el mapa vivo (sección 3). |
| `scripts/render_ui_basemap.py` | Renderiza con datos de PostGIS el fondo de "Explorar" (60.846 sismos únicos coloreados por Mw). |
| `scripts/render_ui_modes.py` | Renderiza los fondos y gráficos de Replay, Placa 3D, Anatomía (incluye la población expuesta a MMI ≥ VI con el ShakeMap del Maule) y Mi comuna, e imprime sus cifras. |

Los dos scripts se ejecutan con el Python de QGIS y dejan las imágenes en `.superdesign/tmp/` (fuera de Git). Sirven para regenerar el diseño y para las figuras del informe.

---

## 2. Arquitectura

```text
Navegador (http://127.0.0.1:8000)
  app/web/                HTML + CSS del diseño, JavaScript por modo
    MapLibre GL JS        mapa 2D: tierra, comunas, sismos, contornos
    capa WebGL propia     vista 3D de la Placa (sismos a su profundidad, js/plate3d.js)
        │  fetch JSON / teselas vectoriales
        ▼
  app/api/  (FastAPI)     consultas SQL parametrizadas → GeoJSON / MVT / JSON
        │  psycopg
        ▼
  PostgreSQL 18 + PostGIS (127.0.0.1:5433, la misma base del proyecto)
```

- **Un solo comando para la demo:** FastAPI sirve la API **y** los archivos de `app/web/`, así que basta `uvicorn` y abrir el navegador.
- **Funciona sin internet:** no usamos mapas de terceros. La tierra, las regiones y las comunas salen de nuestra base (y los países vecinos, del mapa mundial que trae QGIS, exportado una vez a `app/web/data/`). Las librerías JavaScript se guardan en `app/web/vendor/` en vez de cargarlas desde un CDN. Así el laboratorio no depende de la red.
- **Sin paso de compilación:** HTML, CSS y JavaScript simples (módulos ES). Tailwind se reemplaza por un CSS propio con los tokens del sistema de diseño, para no depender de su CDN.

---

## 3. Cómo se pasa cada parte del diseño

### 3.1 Lo que se copia casi igual

La "cáscara" de las cinco pantallas es HTML y CSS que ya funciona: barra superior con los modos, paneles de vidrio (`.liquid-glass`), tipografías, leyendas, línea de tiempo. Se copia de `docs/design/` a `app/web/index.html` y `app/web/css/observatorio.css`, y los números escritos a mano se cambian por elementos que llena el JavaScript con lo que devuelve la API.

### 3.2 Lo que se reemplaza por datos vivos

| En el diseño (imagen fija) | En la aplicación | Endpoint de la API |
|---|---|---|
| Fondo con los sismos coloreados por Mw | Capa `circle` de MapLibre con estilo según el dato: radio y color interpolados por `mw` con la misma rampa del sistema de diseño | `GET /tiles/events/{z}/{x}/{y}.pbf` (teselas vectoriales con `ST_AsMVT`, filtros por año, Mw, profundidad, región y fuente) |
| Tierra, regiones y comunas | Capas `fill` y `line` de MapLibre | `GET /api/areas?level=region` (GeoJSON simplificado) |
| Ficha del sismo seleccionado | Clic en un sismo → panel lleno con la ficha | `GET /api/events/{id}`: `v_event_location_unique`, zona urbana más cercana, población a 25/50/100 km, papel en la secuencia, impacto USGS |
| Histograma de la línea de tiempo | Barras generadas con los conteos reales | `GET /api/stats/years?mw_min=4` |
| **Replay** (hecho el 08-12) | Animación con `requestAnimationFrame` en dos capas: los sismos de hace más de un año en una capa con los 61 mil (su filtro y opacidad cambian a lo más cada 0,5 s, porque cada cambio la reprocesa entera en el worker de MapLibre) y los del último año en una capa chica que se rehace en cada cuadro con la edad ya calculada (brillan y se apagan). Los Mw ≥ 7 disparan tres anillos; tarjeta "Ahora" y lista de los 10 grandes terremotos (clic = saltar) | `GET /api/replay` (`app/api/routes/replay.py`): columnas lon, lat, mw y año decimal exacto en UTC de los 60.921 sismos desde 1906 (unos 2 MB, 0,5 s, en caché) y, para cada gran terremoto, el mayor sismo del día con su comuna o la distancia a la costa |
| **Placa 3D** (mapa por profundidad 08-12; vista 3D 09-12) | Sismos desde 1960 coloreados por profundidad (capa `circle` sobre las mismas teselas, los profundos encima). El interruptor "Ver bajo tierra (3D)" abre un visor WebGL propio sobre el mapa (`js/plate3d.js`, sin librerías externas) que dibuja cada sismo a su profundidad, exagerada ×3, con una cámara orbital libre: se arrastra para girar en cualquier ángulo, también por debajo de la superficie (la cámara de MapLibre no baja de los 85° de inclinación), clic derecho para mover y rueda o botones +/− para acercar; hay vistas rápidas Inicio, Arriba, Del sur y Desde abajo. La superficie se dibuja con los límites regionales, los países vecinos y diez ciudades. Los sismos se ven a través de la superficie; los de la franja del corte se resaltan y una cortina vertical marca su latitud con líneas cada 100 km. El gráfico del corte se pliega mientras dura la vista 3D | `GET /api/plate` (`app/api/routes/plate.py`: totales del diseño, 56.672 sismos, 27.285 / 29.350 / 37 por rango, máximo 436 km) `GET /api/plate/points` (columnas lon, lat, profundidad y Mw de los 56.672 sismos, 1,4 MB, en caché) y `GET /api/plate/outline` (límites regionales como líneas simplificadas a ~1 km, 124 KB, en caché) |
| Corte de la placa | Gráfico en `<canvas>` con escalas fijas para comparar las franjas Norte (20–24° S), Centro (32–35° S) y Sur (36–39° S); tooltip por sismo | `GET /api/plate/section?band=norte\|centro\|sur`: la costa y la frontera salen de cruzar la línea oeste-este del centro de la franja con las regiones de la DPA; la distancia de cada sismo a la costa se mide en el elipsoide (`geography`) |
| **Anatomía**: réplicas, elipse y Omori | Réplicas como capa; la elipse se calcula en SQL con la covarianza de las coordenadas; Omori con conteos en intervalos logarítmicos | `GET /api/sequences/{event_id}` (necesita el paso 3 del plan: réplicas) |
| **Anatomía**: franjas MMI y población expuesta (hecho 09-12) | Capas `fill`/`line` con los colores oficiales del USGS, bajo las réplicas. El panel muestra la población con MMI ≥ VI, la leyenda de los niveles presentes, cuántas veces supera a la que vive a 100 km del epicentro y las comunas más expuestas | `GET /api/intensity/{event_id}` (`app/api/routes/intensity.py`: franjas de `shakemap_contour` simplificadas a ~1 km, `event_intensity_exposure` y las comunas con `ST_Covers`; usa el par USGS si el sismo es del CSN; en caché) |
| **Mi comuna** (hecho el 08-12) | Buscador → zoom a la comuna, su contorno, su ciudad y sus sismos coloreados por profundidad | `GET /api/communes` (lista para el buscador) y `GET /api/communes/{codigo}` (`app/api/routes/communes.py`: versión con parámetros de las consultas 3, 14 y 15, más el cruce con Gi\*) |
| Zonas calientes Gi\* | Capa de hexágonos activable (hecha el 08-12; `app/web/js/hotspots.js`) | `GET /api/hotspots?catalog=completo\|sin_replicas` (`app/api/routes/hotspots.py`, lee las tablas del paso 8) |

**Por qué teselas vectoriales para los sismos:** mandar los 61.133 sismos como GeoJSON pesa varios MB en cada filtro. Con `ST_AsMVT` PostGIS entrega solo lo que se ve en cada nivel de zoom, ya recortado y comprimido. Además es un buen ejemplo para el informe de cómo la base espacial sirve directamente a la interfaz.

---

## 4. Estructura de carpetas

```text
app/
  api/
    main.py               FastAPI: monta la API y sirve app/web/
    db.py                 conexión (lee .env, igual que los scripts)
    routes/
      events.py           sismos, ficha, teselas, histograma        (Gabriel)
      areas.py            regiones, comunas, búsqueda               (Gabriel)
      sequences.py        réplicas, elipse, Omori                   (Gabriel)
      intensity.py        franjas ShakeMap y población expuesta     (Gabriel, a partir del plan de Ignacio)
  web/
    index.html            la cáscara del diseño
    css/observatorio.css  tokens y componentes del sistema de diseño
    js/
      map.js              MapLibre: estilo propio sin internet      (Gabriel)
      modes/explorar.js, replay.js, placa.js, anatomia.js, micomuna.js  (Gabriel)
      plate3d.js          visor WebGL de la vista 3D bajo tierra    (Gabriel)
      intensity.js        franjas MMI y panel de población expuesta (Gabriel, a partir del plan de Ignacio)
    vendor/               maplibre-gl, tailwind y tipografías (copias locales)
    data/                 países vecinos (GeoJSON exportado una vez)
  requirements.txt        fastapi, uvicorn, psycopg[binary]
```

Para correrla (con la base encendida):

```powershell
PowerShell -ExecutionPolicy Bypass -File .\app\run.ps1
```

La primera vez crea `app\.venv` e instala `app\requirements.txt`; después abre http://127.0.0.1:8000.

---

## 5. Orden de construcción

Cada paso deja algo que se ve en el navegador:

1. **Esqueleto** (hecho el 22-11): FastAPI sirviendo `index.html` con la cáscara del diseño; mapa con tierra y regiones desde la base; los sismos por teselas vectoriales con la rampa de colores. Ya se ve "Explorar".
2. **Explorar completo** (hecho el 22-11; "Ocultar réplicas" y el papel de cada sismo en su secuencia desde el 23-11; capa de zonas calientes Gi\* desde el 08-12, que sigue a "Ocultar réplicas" para comparar con y sin réplicas): filtros conectados, ficha del sismo al hacer clic, histograma real.
3. **Replay** (hecho el 08-12): animación 1906–2026 a 1×, 10× o 100× (1 año cada 60, 6 o 0,6 s), pausa con la barra espaciadora, clic en el histograma para saltar a un año. Parte solo la primera vez; el botón de reproducir y las velocidades de la línea de tiempo de Explorar abren Replay reproduciendo. La URL es `#replay`. Valdivia 1960 aparece como Mw 9,6 (en la base, 9,55).
4. **Anatomía** (hecho el 24-11, antes de lo planeado): secuencias destacadas o cualquier sismo de una secuencia (botón "Ver anatomía" de la ficha o clic en el mapa), réplicas que se pueden reproducir en el tiempo (escala logarítmica), ventana de Gardner-Knopoff, elipse, comparación con ST-DBSCAN y curva de Omori con tooltip. La URL guarda la secuencia (`#anatomia/23734`). **Intensidad hecha el 09-12** (`intensity.js`, contrato en el plan, sección 6.5): franjas MMI del ShakeMap y población expuesta a MMI ≥ VI (Maule 2010: 12,78 millones).
5. **Placa 3D y Mi comuna** (4–5 dic). **Mi comuna hecho el 08-12:** buscador en la barra superior (cualquier modo; filtra las 345 comunas en el navegador, sin tildes), ficha con la ciudad, los Mw ≥ 5, el mayor sismo, los últimos 3 meses, las décadas y la clase Gi\*; sismos de la comuna coloreados por profundidad. La URL guarda la comuna (`#micomuna/02201`). **Placa 3D hecho el 08-12 (mapa por profundidad) y el 09-12 (vista 3D bajo tierra con un visor WebGL propio y cámara libre, sin deck.gl):** mapa por profundidad, vista 3D y corte oeste-este en tres franjas; la frase del corte usa el percentil 90 de la profundidad (cerca de la costa y a 200–300 km), porque tierra adentro abundan los sismos corticales superficiales. La URL es `#placa3d`.
6. **Ensayo de la demo** (6–9 dic): sin internet, en el computador de la presentación, con capturas de respaldo. Desde el 08-12 la interfaz no pide nada fuera de localhost: tipografías en `app/web/vendor/fonts/` (`css/fonts.css`) e íconos Lucide en SVG (`js/ui/icons.js`, elemento `<ui-icon>`). Para la demo, levantar el servidor con `app/run.ps1` (sin `--reload`, que a veces no recoge un cambio y deja corriendo código viejo).

Si un estado nuevo de la interfaz necesita diseño (por ejemplo, el panel de comparación de métodos de réplicas), se diseña primero en el mismo proyecto de Superdesign y se exporta a `docs/design/`.
