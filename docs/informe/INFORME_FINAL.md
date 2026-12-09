<!--
Informe final (entrega 3). Fuente del documento Word: scripts/build_informe.ps1 lo convierte
usando la portada y los estilos del informe del Hito 2.
Convenciones: "> PENDIENTE:" marca texto que falta (se resalta en amarillo en el Word).
Datos al 08-12-2026: CSN hasta el 11-11-2026, USGS hasta el 22-11-2026.
-->

# 1 Introducción y requerimientos

Chile presenta una alta actividad sísmica debido principalmente a la subducción de la placa de Nazca bajo la placa Sudamericana. El proyecto construye un sistema de base de datos espacial para almacenar, actualizar y analizar los sismos relacionados con Chile, con PostgreSQL y PostGIS como motor, QGIS para la visualización de trabajo y una aplicación web local para consultar y presentar los resultados. El sistema no busca predecir terremotos ni estimar daños, sino facilitar análisis descriptivos y reproducibles de eventos ya observados.

En el Hito 1 se definió el problema, el modelo conceptual y la obtención de los datos. En el Hito 2 se implementó el modelo lógico de 21 tablas y se cargaron la División Político Administrativa (DPA) y el Censo 2024, con lo que cada sismo quedó asociado a su comuna, a su zona urbana más cercana y a la población que vive cerca. Esta entrega final completa el sistema en cuatro frentes:

- **Datos completos y sin duplicados.** Se cargó el catálogo completo de USGS (31.007 sismos desde 1904) y se emparejaron los registros que publican el CSN y USGS: 29.219 pares, de modo que los 90.352 registros corresponden a 61.133 sismos distintos.
- **Algoritmos sobre la base.** Identificación de réplicas con dos métodos (Gardner-Knopoff y ST-DBSCAN) y zonas calientes con Getis-Ord Gi\*, todos escritos en SQL y guardados como ejecuciones comparables.
- **Análisis espacial.** Test de Knox para validar la identificación de réplicas, forma de las secuencias (elipse de desviación estándar y ley de Omori) y zonas calientes con y sin réplicas.
- **Interfaz.** Una aplicación web local conectada en vivo a PostGIS, con cinco modos: explorar el catálogo, reproducir 120 años de sismos, ver la profundidad de la placa, estudiar la anatomía de un terremoto y consultar la actividad de una comuna.

## Preguntas que responde el sistema

| Pregunta | Cómo se responde |
|---|---|
| ¿Dónde se concentran los sismos y en qué comuna o región ocurrió cada uno? | Asignación materializada de comuna (dentro o más cercana, con distancia) y jerarquía comuna–provincia–región |
| ¿Cuántos sismos hay, sin contar dos veces el mismo? | Emparejamiento CSN–USGS (`event_match`) y vista `v_event_location_unique` |
| ¿Cómo comparar magnitudes de escalas y fuentes distintas? | Conversión a magnitud de momento homogénea (Mw) con fórmulas guardadas como datos |
| ¿Este sismo es una réplica? ¿Cuántas réplicas tuvo cada terremoto? | Gardner-Knopoff y ST-DBSCAN (`declustering_run`, `seismic_sequence`, `event_sequence_role`) |
| ¿Los sismos se agrupan en espacio y tiempo? ¿Quitar réplicas elimina ese agrupamiento? | Test de Knox con permutaciones, antes y después de quitar réplicas |
| ¿Qué forma tiene cada secuencia y qué tan rápido decae? | Elipse de desviación estándar y ley de Omori, calculadas en SQL para todas las secuencias |
| ¿Dónde hay más sismicidad que la esperable? | Getis-Ord Gi\* en hexágonos de 25 km, con y sin réplicas |
| ¿Cuánta gente vive cerca de un epicentro o quedó expuesta a intensidad alta? | Zonas urbanas y manzanas del Censo 2024; contornos ShakeMap de USGS |

## Requerimientos del sistema

Los requerimientos se definieron en el Hito 1 y se ajustaron con los datos reales en el Hito 2. La tabla indica el estado de cada uno al cierre del proyecto.

| # | Requerimiento | Estado |
|---|---|---|
| RF1 | Almacenar los sismos del CSN y de USGS con su fuente, su fecha en UTC, su epicentro y su profundidad, y actualizarlos sin duplicar registros. | Cumplido: 90.352 registros; cargas idempotentes con UPSERT. |
| RF2 | Asignar cada sismo a una comuna, provincia y región, incluidos los que ocurren en el mar. | Cumplido: comuna dentro o más cercana, con su distancia. |
| RF3 | Expresar las magnitudes en una escala comparable. | Cumplido: Mw homogéneo en 46.733 de los 61.133 sismos (76 %). |
| RF4 | Contar cada sismo una sola vez aunque lo publiquen las dos fuentes. | Cumplido: 29.219 pares; 61.133 sismos únicos. |
| RF5 | Identificar réplicas y secuencias con más de un método y poder compararlos. | Cumplido: 4 ejecuciones (3 de Gardner-Knopoff y 1 de ST-DBSCAN). |
| RF6 | Relacionar los sismos con la población: ciudades, manzanas e intensidad del movimiento. | Cumplido: zonas urbanas, manzanas y franjas de intensidad ShakeMap de 1.165 sismos, con la población expuesta a cada nivel (secciones 3.6 y 5.4). |
| RF7 | Realizar análisis espaciales: agrupamiento en espacio y tiempo, forma de las secuencias y zonas calientes. | Cumplido: Knox, elipses, Omori y Gi\*. |
| RF8 | Consultar y visualizar los datos y los resultados. | Cumplido: 26 consultas SQL, proyecto QGIS e interfaz web con cinco modos. |
| RNF1 | Reproducible: cualquier integrante reconstruye la base desde cero con los scripts del repositorio. | Cumplido: todo el código versionado en GitHub. |
| RNF2 | Trazable: cada carga y cada ejecución de un algoritmo queda registrada con sus parámetros. | Cumplido: `ingestion_run` (31 cargas) y `declustering_run`. |
| RNF3 | Rendimiento interactivo: consultas en menos de 1 segundo. | Cumplido en la interfaz: cada petición, en menos de 0,7 s (sección 6.4). De las 29 consultas de `db/queries.sql`, 28 tardan menos de 0,25 s; la 23 tarda 6,2 s porque cruza en el momento las franjas de todos los terremotos con las 216.341 manzanas, y la interfaz no la usa. |
| RNF4 | Integridad: restricciones que impidan datos incoherentes. | Cumplido: llaves, CHECK, UNIQUE y validaciones de geometría (sección 2.6). |
| RNF5 | Funcionar sin internet durante la presentación. | Cumplido: base, API, mapa base, tipografías e íconos locales. |
| RNF6 | No exponer credenciales. | Cumplido: la contraseña vive en un archivo `.env` fuera del control de versiones; el proyecto QGIS no la guarda. |

El informe se organiza según la pauta: el modelo lógico y el sistema (sección 2), las fuentes y la carga (sección 3), los algoritmos (sección 4), los análisis (sección 5) y la interfaz (sección 6).

# 2 Modelo lógico y sistema

## 2.1 Sistema donde se almacenan y representan los datos

Todos los objetos del proyecto viven en el esquema `seismic` de la base `sismos_chile`.

| Componente | Versión | Rol en el sistema |
|---|---|---|
| PostgreSQL | 18.6 | Motor relacional: tablas, restricciones, transacciones e índices. |
| PostGIS | 3.6.2 | Tipos geometry y geography, funciones espaciales, índices GiST y teselas vectoriales (`ST_AsMVT`). |
| QGIS | 3.44 LTR | Visualización de trabajo conectada a la base. Su GDAL (ogr2ogr) importa el GeoParquet del censo. |
| Python 3 | 3.13 | Descarga de catálogos, test de Knox (NumPy y SciPy), gráficos (Matplotlib) y la API de la interfaz (FastAPI y psycopg). |
| MapLibre GL JS | 4.7.1 | Mapa de la interfaz web, dibujado en el navegador con WebGL. |
| shp2pgsql | 3.6.2 | Importación de los shapefiles de la DPA. |
| PowerShell | 5.1 | Orquesta las cargas: cada script ejecuta los pasos SQL en orden. |

La base corre en un clúster PostgreSQL propio, en 127.0.0.1:5433 y con sus datos fuera de carpetas sincronizadas. El script `start_local_postgis.ps1` crea el clúster si no existe y aplica `db/schema.sql`, que es idempotente: sobre una base existente solo agrega lo que falta. Todo el código está versionado en GitHub y la base completa se puede reconstruir con los mismos scripts o restaurar desde un respaldo (`pg_dump`, 539 MB).

**Representación espacial.** Todas las geometrías se guardan en WGS 84 (EPSG:4326) con el tipo geometry. Las fuentes en otros sistemas (la DPA en SIRGAS-Chile, EPSG:5360, y el censo en SIRGAS 2000, EPSG:4674) se transforman a 4326 durante la carga. Las distancias en kilómetros se miden sobre el elipsoide con geography. La grilla de hexágonos de Gi\* se construye en UTM 19S (EPSG:32719), para que todos los hexágonos tengan el mismo tamaño en metros, y luego se lleva a 4326.

## 2.2 Del modelo conceptual al modelo lógico

El modelo conceptual del Hito 1 tenía cinco entidades. Los cambios hechos al implementarlo se explicaron en el Hito 2 y se resumen aquí; la última fila es lo que se agregó en esta entrega.

| Hito 1 (conceptual) | Modelo lógico | Motivo |
|---|---|---|
| FUENTE, EJECUCION_INGESTA, EVENTO_SISMICO | `data_source`, `ingestion_run`, `earthquake_event` | Se mantienen. |
| AREA_ADMINISTRATIVA | `administrative_area` con `level` y `parent_area_id` | Región, provincia y comuna se generalizan en una tabla con autorrelación. |
| ASIGNACION_EVENTO_AREA (con ST_Covers) | `event_administrative_area` materializada, con método y distancia | El 59 % de los epicentros está en el mar: se asigna la comuna más cercana y se guarda la distancia. |
| — | `magnitude_type`, `magnitude_conversion`, `magnitude_conversion_rule`, `magnitude_estimate` | Hacer comparables magnitudes de escalas distintas y conservar todas las publicadas. |
| — | `urban_area`, `census_block`, `event_urban_area`, `event_population_exposure` | Relacionar los sismos con ciudades y población, no solo con comunas. |
| — | `event_match`, `declustering_run`, `seismic_sequence`, `event_sequence_role`, `event_impact_summary`, `shakemap_contour`, `event_intensity_exposure` | Tablas de análisis: duplicados entre fuentes, réplicas e intensidad. |
| — (entrega 3) | `hex_cell`, `hotspot_gi` y seis vistas | Grilla de hexágonos y resultados de Gi\*; vistas para el catálogo sin duplicados, el rol de referencia de cada sismo y la forma de las secuencias. |

## 2.3 Diagrama del modelo lógico

El modelo tiene 24 tablas y 6 vistas en el esquema `seismic`. La figura 1 muestra las tablas que guardan los datos cargados y la figura 2 las tablas de análisis conectadas a `earthquake_event`. Las dos tablas de Gi\* (`hex_cell` y `hotspot_gi`), agregadas en esta entrega, no se relacionan con los sismos mediante llaves sino mediante una operación espacial (qué sismos caen en cada hexágono), y por eso no aparecen en el diagrama; se describen en la sección 2.4. Tampoco aparece `event_intensity_exposure`, agregada al final para guardar la población expuesta a cada nivel de intensidad (sección 3.6). El diagrama editable está en `docs/modelo_logico.drawio` y la lista completa de columnas en `db/schema.sql`.

![Modelo lógico: tablas con los datos cargados](../img/modelo_logico_datos.png)

![Modelo lógico: tablas de análisis](../img/modelo_logico_analisis.png)

## 2.4 Descripción de las tablas

Todas las tablas del Hito 2 están ahora llenas. La tabla indica las filas al 8 de diciembre de 2026.

| Tabla | Geometría | Filas | Contenido |
|---|---|---|---|
| `data_source` | — | 5 | Fuentes de datos (CSN, USGS, ISC, DPA, INE) con su cita obligatoria. |
| `ingestion_run` | — | 31 | Una fila por carga: fuente, fechas y registros recibidos, insertados y actualizados. |
| `earthquake_event` | Point | 90.352 | Un sismo por fuente: fecha UTC, magnitud publicada y su tipo, Mw homogéneo, profundidad y epicentro. |
| `magnitude_type` | — | 14 | Escalas de magnitud: familia, si ya es Mw y dónde se satura. |
| `magnitude_conversion` | — | 7 | Fórmulas lineales a Mw con su rango válido (se agregó la de Mlv calibrada). |
| `magnitude_conversion_rule` | — | 14 | Qué fórmula se aplica a cada combinación de fuente y escala. |
| `magnitude_estimate` | — | 135.043 | Todas las magnitudes publicadas de cada sismo, con su agencia y si es medida o convertida. |
| `administrative_area` | MultiPolygon | 417 | Regiones, provincias y comunas de la DPA 2023, con código CUT y padre. |
| `administrative_area_part` | Polygon | 86.819 | Técnica: comunas divididas en trozos de 255 vértices o menos. |
| `event_administrative_area` | — | 90.352 | Comuna de cada sismo, método (covers o nearest) y distancia en km. |
| `urban_area` | MultiPolygon | 592 | Ciudades y pueblos del Censo 2024 con población, hogares y viviendas. |
| `urban_area_part` | Polygon | 7.259 | Técnica: zonas urbanas divididas en trozos. |
| `census_block` | MultiPolygon y Point | 216.341 | Manzanas con población y su punto interior. |
| `event_urban_area` | — | 669.393 | Relación N:M sismo–zona urbana, con distancias epicentral e hipocentral. |
| `event_population_exposure` | — | 10.668 | Para cada sismo Mw ≥ 5: personas a 25, 50 y 100 km. |
| `event_match` | — | 29.219 | Pares CSN–USGS que son el mismo sismo, con diferencia de tiempo, distancia y puntaje. |
| `event_impact_summary` | — | 5.321 | Intensidad máxima (MMI y CDI) y alerta PAGER publicadas por USGS. |
| `declustering_run` | — | 4 | Cada ejecución de un método de réplicas, con sus parámetros en JSON. |
| `seismic_sequence` | Polygon | 12.735 | Secuencias de todas las ejecuciones: principal, precursores, réplicas, duración y zona. |
| `event_sequence_role` | — | 157.600 | Rol de cada sismo en cada ejecución: principal, precursor, réplica o independiente. |
| `shakemap_contour` | MultiPolygon | 4.278 | Franjas de intensidad ShakeMap: una por sismo y nivel MMI entero (sección 3.6). |
| `event_intensity_exposure` | — | 2.460 | Para cada sismo con ShakeMap y nivel MMI desde IV: personas, mayores de 60, viviendas de adobe y comunas con esa intensidad o más. |
| `hex_cell` | Polygon | 1.998 | Grilla de hexágonos de 25 km de lado a 200 km o menos del territorio. |
| `hotspot_gi` | — | 3.996 | Gi\* de cada hexágono en cada catálogo (completo y sin réplicas): conteo, z, p y clase. |

| Vista | Contenido |
|---|---|
| `v_event_location` | Cada registro con su comuna, provincia, región y Mw homogéneo (capa para QGIS). |
| `v_event_location_unique` | Un registro por sismo: el del CSN si existe; los de USGS solo cuando no tienen par. 61.133 sismos. |
| `v_event_role` | Rol de cada sismo en la ejecución de referencia (Gardner-Knopoff sobre el catálogo sin duplicados). |
| `v_sequence_ellipse` | Elipse de desviación estándar de las réplicas de cada secuencia, como polígono. |
| `v_sequence_omori_bins`, `v_sequence_omori` | Tasa de réplicas en intervalos logarítmicos y ajuste de la ley de Omori de cada secuencia. |

## 2.5 Decisiones de representación

- **Epicentro en dos dimensiones.** Cada sismo es un Point en 4326 y la profundidad es un atributo (`depth_km`). Cuando importa la profundidad se usa la distancia hipocentral, o se proyecta como coordenada (corte de la placa, sección 6).
- **Una tabla para los tres niveles administrativos,** con la jerarquía en `parent_area_id`. Solo se asigna la comuna; la provincia y la región se obtienen subiendo por la jerarquía.
- **Asignación materializada con distancia.** Dentro de una comuna (covers) la distancia es 0; en el mar o en otro país (nearest) se guarda la distancia geodésica a la comuna más cercana.
- **Polígonos subdivididos** con `ST_Subdivide`, para que el índice espacial descarte rápido los candidatos.
- **Fórmulas de magnitud como datos.** Cambiar una calibración es un UPDATE y un recálculo; cada Mw guarda la fórmula que lo produjo.
- **Duplicados vinculados, no borrados.** `event_match` une los registros de las dos fuentes sin eliminar ninguno. La vista `v_event_location_unique` elige uno por sismo, y las consultas y la interfaz cuentan sobre ella.
- **Resultados de análisis separados de los datos.** Que un sismo sea réplica depende del método y sus parámetros: cada clasificación es una ejecución de `declustering_run`, y una vista fija cuál es la de referencia. Así se comparan métodos sin tocar los datos.
- **Hexágonos y no comunas para Gi\*.** Las comunas tienen tamaños muy distintos (problema de la unidad de área modificable); una grilla regular de celdas iguales hace comparables los conteos.

## 2.6 Restricciones de integridad e índices

Se mantienen las doce restricciones del Hito 2 (unicidad de la pareja fuente–identificador, rangos de coordenadas y profundidad, una comuna por sismo, coherencia entre Mw y su fórmula, población monótona a 25, 50 y 100 km, geometrías válidas, una magnitud preferida por sismo, un rol por sismo y ejecución). Con las tablas nuevas se agregaron:

1. En `event_match`, un registro no puede emparejarse consigo mismo, la diferencia de tiempo y la distancia no son negativas y el puntaje está entre 0 y 1. Que cada registro participe en a lo más un par lo garantiza el algoritmo de asignación (sección 4.2).
2. En `declustering_run`, el método pertenece a una lista cerrada (entre ellos `gardner_knopoff_1974` y `st_dbscan`), y una ejecución corre o sobre una fuente (con su código) o sobre el catálogo sin duplicados (sin código). Los parámetros se guardan como JSON para reproducir la ejecución.
3. En `hotspot_gi`, la pareja (catálogo, hexágono) es la llave, el catálogo es `completo` o `sin_replicas`, la clase pertenece a una lista cerrada (calientes y fríos al 90, 95 y 99 %, o no significativo) y solo el catálogo sin réplicas apunta a una ejecución de réplicas.

Cada tabla con geometría tiene un índice GiST, y hay índices B-tree sobre fechas, magnitudes, llaves foráneas y la jerarquía administrativa. Las 26 consultas de `db/queries.sql` se ejecutan en 1,7 segundos en total; la más lenta tarda 0,27 s.

# 3 Fuentes y carga de datos

## 3.1 Datos considerados

Todos los datos provienen de fuentes oficiales. La tabla resume lo cargado al cierre del proyecto.

| Dato | Fuente y formato | Período o versión | SRID original | Registros |
|---|---|---|---|---|
| Catálogo histórico de sismos | CSN, CSV | 1513 a 23-06-2025 | 4326 | 44.691 |
| Sismos diarios | CSN, páginas HTML por día | 24-06-2025 a 11-11-2026 | 4326 | 14.654 |
| Catálogo de sismos | USGS ComCat, API GeoJSON | 1904 a 22-11-2026; M ≥ 4 más una muestra reciente M ≥ 2,5 | 4326 | 31.007 |
| Intensidad y alerta | USGS ComCat (mmi, cdi, alert) | Mismos sismos | — | 5.321 |
| Contornos de intensidad | USGS ShakeMap | 1.165 sismos con ShakeMap | 4326 | 4.278 franjas |
| Regiones, provincias y comunas | DPA 2023 (SUBDERE / IDE Chile), shapefile | 03-08-2023 | 5360 | 417 |
| Zonas urbanas | Censo 2024 (INE), GeoParquet | 16-12-2025 | 4674 | 592 |
| Manzanas con población | Censo 2024 (INE), GeoParquet | 16-12-2025 | 4674 | 216.341 |

**Volumen.** La base ocupa 1.065 MB. Además de los datos de origen, el sistema genera 90.352 asignaciones de comuna, 669.393 vínculos sismo–zona urbana, 10.668 resúmenes de población, 29.219 pares CSN–USGS, 157.600 roles de sismos en secuencias y los resultados de Gi\* de 1.998 hexágonos.

**Cita de las fuentes.** El CSN, el INE y la DPA exigen cita. Todo mapa que muestre la DPA lleva la leyenda: "Autorizada su circulación por Resolución Nº 87 del 2023 de la Dirección Nacional de Fronteras y Límites del Estado". La interfaz muestra las fuentes al pie del mapa.

## 3.2 Proceso de carga

La figura 3 resume las cadenas de carga. Cada fuente se importa primero a un esquema temporal tal como viene; luego un script SQL la valida, la transforma a 4326 y la inserta en el modelo. Los pasos nuevos de esta entrega (emparejamiento, réplicas y Gi\*) corren después, sobre los datos ya cargados.

![Flujo de carga de los datos](../img/informe/flujo_carga.png)

| Paso | Script | Qué hace | Tiempo |
|---|---|---|---|
| 1. Sismos | `load_catalogs_postgis.ps1` | Carga los CSV del CSN y USGS con UPSERT, calcula el Mw homogéneo, registra todas las magnitudes, llena `event_impact_summary` y empareja las fuentes (`match_events.sql`). | ≈ 1 min |
| 2. DPA | `load_dpa_postgis.ps1` | Importa, reproyecta y repara los shapefiles; genera los trozos y asigna cada sismo a una comuna. | ≈ 2 min |
| 3. Censo | `load_ine_manzanas_postgis.ps1` | Lee el GeoParquet, reproyecta, verifica los códigos de comuna e inserta zonas urbanas y manzanas. | ≈ 30 s |
| 4. Cercanía | `assign_urban_exposure.sql` | Zona urbana más cercana a cada sismo y población a 25, 50 y 100 km de cada sismo Mw ≥ 5. | 10–12 min completo; segundos en modo incremental |
| 5. Réplicas | `decluster_gardner_knopoff.sql`, `decluster_st_dbscan.sql` | Una ejecución por método y parámetros (sección 4). | 3–6 s y 16 s |
| 6. Zonas calientes | `hotspots_gi.sql` | Grilla de hexágonos y Gi\* para los dos catálogos (sección 4.5). | ≈ 10 s |

## 3.3 Catálogo completo de USGS

En el Hito 2, USGS era una muestra de 189 sismos. El descargador se extendió para pedir el catálogo completo en tramos de menos de 20.000 eventos (el límite de la API) y para guardar, sin pedir sismo por sismo, la intensidad máxima del ShakeMap (`mmi`), la intensidad reportada por la gente (`cdi`), la alerta PAGER y los productos disponibles. El resultado son 31.007 sismos USGS: 30.998 de magnitud 4 o más desde 1904, más la muestra reciente. De ellos, 5.321 tienen algún dato de impacto: 1.165 tienen ShakeMap, 4.594 tienen encuestas "¿Lo sentiste?" (DYFI) y 384 tienen alerta PAGER. Los conteos coinciden con los que entrega la misma API al filtrar por cada tipo de producto.

## 3.4 Idempotencia, trazabilidad y actualización

- **Transacciones.** Cada paso SQL corre en una transacción: si un control falla, la base queda como estaba.
- **Idempotencia.** Las cargas usan UPSERT sobre llaves naturales. La segunda carga completa de USGS insertó 0 sismos, recalculó 0 Mw y agregó 0 vínculos de cercanía. Repetir una ejecución de réplicas con los mismos parámetros reemplaza la anterior en vez de duplicarla.
- **Trazabilidad.** Cada carga queda en `ingestion_run` (31 registradas) y cada ejecución de un algoritmo en `declustering_run`, con sus parámetros en JSON.
- **Actualización.** Cuando llegan sismos nuevos, `load_catalogs_postgis.ps1` calcula su Mw, su comuna y su cercanía en modo incremental y vuelve a emparejar las fuentes (1,8 s).

## 3.5 Verificaciones realizadas

| Verificación | Resultado |
|---|---|
| Áreas y reproyección de la DPA | 16 regiones, 56 provincias y 345 comunas; superficies iguales a las oficiales al km². |
| Asignación de comunas | Todos los sismos con exactamente una comuna. Casos de control: Maule 2010 en Cobquecura (en el mar, a 2,6 km), Illapel 2015 en Canela, Valdivia 1960 dentro de Tirúa. |
| Catálogo USGS | Conteos por producto iguales a los de la API. |
| Emparejamiento | La regla está en una meseta: entre 30 y 60 s no cambia ningún par y duplicar la distancia solo suma 55 (sección 4.2). |
| Calibración de Mlv | La diferencia media entre nuestro Mw y el de USGS en los mismos sismos pasó de +0,09 a −0,001 (210 pares). |
| Réplicas | La diferencia media entre el sismo principal y su mayor réplica es 1,19 (ley de Båth: alrededor de 1,2). |
| Gi\* | La versión integrada al modelo reproduce exactamente los z de la versión original en los 1.998 hexágonos de los dos catálogos. |
| Respaldo | El respaldo del esquema (539 MB) se restauró en una base vacía con los mismos conteos en todas las tablas. |
| Censo | Población de las zonas urbanas igual a la suma de sus manzanas (15.777.741). |

## 3.6 Contornos de intensidad ShakeMap

El ShakeMap de USGS estima la intensidad MMI en una grilla regular a partir de las estaciones, los reportes de la gente y modelos de atenuación (Wald et al., 1999; Worden et al., 2020). Ignacio Barría planificó esta parte; se completó al cierre del proyecto.

**Descarga.** `scripts/download_usgs_shakemaps.py` pide a la API de USGS los sismos con ShakeMap en el rectángulo de Chile (1.165) y, de cada uno, el ShakeMap preferido. Su `shape.zip` trae también PGA, PGV y aceleraciones espectrales (el del Maule pesa 21,5 MB), y solo se necesita la capa de intensidad (`mi.shp`). Como el servidor acepta pedidos parciales (HTTP Range), el script lee el índice del zip y baja solo los archivos `mi.*`: en el Maule, 4,5 MB en vez de 21,5 (2,2 GB en total para los 1.165 sismos). Guarda la versión de cada ShakeMap y un archivo de control con el tamaño y la fecha, y no repite lo ya descargado.

**Carga.** `scripts/load_shakemaps_postgis.ps1` une todas las capas en una sola con un VRT de GDAL (con el id del sismo como columna), la importa con `ogr2ogr` a un esquema temporal y ejecuta `db/load_shakemaps.sql`, que la pasa al modelo en una transacción registrada en `ingestion_run`. El sismo se busca por su id de USGS en `earthquake_event`.

**Una verificación cambió el diseño.** El plan suponía polígonos anidados (el de MMI 6 conteniendo a los de mayor intensidad). La carga de prueba mostró que no: en 29 casos el polígono de un nivel no quedaba dentro del nivel anterior, las áreas no bajaban al subir la intensidad y casi todos los polígonos tenían hoyos. Los polígonos de `mi.shp` son franjas cada 0,2 de MMI que no se traslapan, con hoyos donde la intensidad sube. Por eso `shakemap_contour` guarda una franja por nivel entero de la escala (`contour_value` = k cubre k ≤ MMI < k + 1), la unión de sus cinco franjas, y la población con MMI ≥ VI se calcula con las franjas de nivel 6 o más.

**Población expuesta.** Para cada sismo y nivel desde IV, `event_intensity_exposure` guarda las personas, los mayores de 60, las viviendas de adobe y las comunas de las manzanas cuyo punto interior cae en una franja de ese nivel o mayor. Las franjas se dividen con `ST_Subdivide` para que el cruce `ST_Covers` use el índice GiST de los puntos de las manzanas.

**Resultado.** 4.278 franjas de 1.165 sismos, sin geometrías inválidas, y todos encontraron su registro de USGS. Los 55 ShakeMap más antiguos (ids `usb…` y `usc…`, entre ellos Iquique 2014) llaman `VALUE` a la intensidad en vez de `PARAMVALUE`; el script lo detecta en el `.dbf` y lo renombra en el VRT, porque la primera carga los había dejado fuera sin error. La carga completa, con la población expuesta, tarda unos 22 minutos (1.313 s): 16 en unir las franjas de 0,2 en niveles enteros, 2 en la importación y 2 en el cruce con las manzanas. Control: para el Maule 2010, la población con MMI ≥ VI calculada en SQL (12.782.981 personas) difiere en 0,24 % de un cálculo independiente en Python (12.813.134), que no descontaba los hoyos de los polígonos.

## 3.7 Calidad y limitaciones de los datos

- Los epicentros anteriores a ~1960 pueden tener errores de decenas de kilómetros; por eso los algoritmos de réplicas y Gi\* usan sismos desde 1960.
- Hay 14.400 sismos sin Mw homogéneo (24 %), casi todos sismos pequeños de las páginas diarias del CSN, porque las fórmulas no se extrapolan fuera de su rango.
- El catálogo de USGS es completo solo desde magnitud 4. Los sismos más pequeños vienen casi todos del CSN, así que los análisis se hacen con Mw ≥ 4.
- La población es la del Censo 2024 también para sismos antiguos: describe a quienes hoy viven cerca de un epicentro, no a quienes vivían ese año, y no es una estimación de daño.
- Los ShakeMap de los sismos anteriores a las redes instrumentales modernas (antes de ~1970) son reconstrucciones del modelo, no mediciones, y USGS solo publica ShakeMap de sismos con cierta magnitud o que se sintieron: casi no hay bajo Mw 5.
- Los datos llegan al 11 de noviembre de 2026 (CSN) y al 22 de noviembre de 2026 (USGS).

# 4 Algoritmos

Todos los algoritmos se ejecutan dentro de la base, en SQL, y dejan sus resultados en tablas. Así se pueden consultar, cruzar con el resto del modelo y comparar entre ejecuciones. El único cálculo fuera de la base es el test de Knox (sección 5.1), que necesita miles de permutaciones.

## 4.1 Magnitud homogénea

Las magnitudes publicadas mezclan escalas (Mw, Ml, Mlv, mb), que no son comparables. Como se explicó en el Hito 2, cada sismo recibe un Mw homogéneo calculado con fórmulas lineales guardadas en `magnitude_conversion`, cada una con su rango válido. En esta entrega se calibró la fórmula de Mlv, que era provisional, con los sismos que publican las dos fuentes. Comparando Mlv y Ml contra la misma referencia de USGS, Mlv resultó 0,09 ± 0,02 unidades mayor que Ml, y la fórmula quedó Mw = 0,9575 · Mlv + 0,1512. Con ella, la diferencia media contra USGS bajó de +0,09 a −0,001. La fórmula provisional se conserva como historial.

## 4.2 Emparejamiento CSN–USGS

Muchos sismos los publican las dos fuentes, y contarlos por separado los duplica. `db/match_events.sql` decide qué registros son el mismo sismo:

1. **Candidatos:** un registro del CSN y uno de USGS a 60 segundos o menos y a 100 km o menos (distancia geodésica entre epicentros).
2. **Puntaje** entre 0 y 1 que premia la cercanía: puntaje = 1 − 0,5 · Δt / 60 s − 0,5 · distancia / 100 km.
3. **Asignación uno a uno, voraz:** se recorren los candidatos de mayor a menor puntaje y se acepta un par si ninguno de sus dos registros fue tomado.

Para elegir la regla se probaron varias combinaciones:

| Regla | Pares |
|---|---|
| 10 s y 25 km | 25.301 |
| 10 s y 50 km | 28.616 |
| 30 s y 100 km | 29.219 |
| **60 s y 100 km (la usada)** | **29.219** |
| 120 s y 200 km | 29.274 |

La regla elegida está en una meseta: entre 30 y 60 segundos no cambia nada, y duplicar la distancia solo agrega 55 pares. En los pares aceptados, la diferencia media es de 1,1 s y 12,8 km. El proceso tarda 1,8 s. La vista `v_event_location_unique` deja un registro por sismo (el del CSN, fuente principal del proyecto): 61.133 sismos únicos.

La consulta 16 muestra para qué sirve tener las dos fuentes: de los sismos Mw ≥ 4,5, antes de 1970 la mayoría solo está en el CSN (por ejemplo, 703 de 886 en la década de 1960), y desde 1970 la mayoría está en ambas. La consulta 19 muestra que los 1.788 sismos que solo publica USGS están cerca de Chile: 572 dentro de una comuna y 848 a 100 km o menos de una.

## 4.3 Réplicas con Gardner-Knopoff

Un gran terremoto va seguido de cientos de réplicas. Si no se separan, cualquier análisis de dónde se concentran los sismos mide las secuencias y no la actividad de fondo. El método de Gardner y Knopoff (1974) define alrededor de cada sismo una ventana de distancia y de tiempo que crece con su magnitud M. Se usan los coeficientes de van Stiphout et al. (2012):

- distancia: L(M) = 10^(0,1238 M + 0,983) km;
- tiempo: T(M) = 10^(0,5409 M − 0,547) días si M < 6,5, y T(M) = 10^(0,032 M + 2,7389) días si M ≥ 6,5.

Para un Mw 4 la ventana es de 30 km y 41 días; para el Maule (Mw 8,8), de 118 km y 1.048 días.

`db/decluster_gardner_knopoff.sql` recorre los sismos de mayor a menor Mw. El primero sin clasificar es un sismo principal; los sismos sin clasificar dentro de su ventana posterior son sus réplicas, y los que ocurrieron hasta 30 días antes, sus precursores. Si nadie cae en su ventana, el sismo es independiente. Cada secuencia se guarda en `seismic_sequence` con su zona de réplicas (polígono) y cada sismo en `event_sequence_role`.

El script recibe parámetros (catálogo, Mw mínimo, fecha de inicio, ventana de precursores) y cada combinación queda como una ejecución distinta. La de referencia usa el catálogo sin duplicados, Mw ≥ 4 y sismos desde 1960. La ventana de precursores de 30 días corrige un problema del borrador del Hito 2, que usaba la ventana T(M) completa también hacia atrás (hasta tres años) y marcaba como precursores 12.864 sismos.

## 4.4 Réplicas con ST-DBSCAN

Como alternativa se implementó ST-DBSCAN (Birant y Kut, 2007), que agrupa por densidad en espacio y tiempo. La función `ST_ClusterDBSCAN` de PostGIS solo considera el espacio, así que el método se escribió en SQL (`db/decluster_st_dbscan.sql`):

1. **Vecinos:** pares de sismos a 40 km o menos (distancia geodésica) y a 10 días o menos.
2. **Núcleos:** sismos con al menos 5 sismos en su vecindad, contándose a sí mismos.
3. **Grupos:** componentes conectadas de núcleos vecinos, calculadas propagando la etiqueta mínima hasta que no cambie.
4. **Borde y ruido:** un sismo que no es núcleo pero es vecino de uno se une al grupo de su núcleo más cercano en el tiempo; el resto es ruido.

En cada grupo, el sismo de mayor Mw es el principal; los anteriores son precursores y los posteriores, réplicas. A diferencia de Gardner-Knopoff, las ventanas no dependen de la magnitud: el grupo crece encadenando sismos cercanos.

## 4.5 Comparación de las ejecuciones

| Ejecución | Principales | Réplicas | Precursores | Independientes | Quedan sin réplicas |
|---|---|---|---|---|---|
| **Gardner-Knopoff, sin duplicados, precursores 30 días (referencia)** | 5.156 | 24.489 | 3.840 | 11.465 | 37,0 % |
| Gardner-Knopoff, ventana simétrica (borrador) | 4.358 | 18.970 | 12.864 | 8.758 | 29,2 % |
| Gardner-Knopoff, solo USGS | 2.562 | 11.911 | 1.907 | 6.370 | 39,3 % |
| ST-DBSCAN (40 km, 10 días, 5 vecinos) | 659 | 9.265 | 2.291 | 32.735 | 74,3 % |

Los dos métodos difieren mucho. Gardner-Knopoff deja el 37 % del catálogo (16.621 de 44.950 sismos Mw ≥ 4 desde 1960); ST-DBSCAN deja el 74 %. En el Maule 2010, Gardner-Knopoff encuentra 942 réplicas y ST-DBSCAN 1.975: el círculo de 118 km no alcanza los extremos de una ruptura de unos 500 km, mientras ST-DBSCAN encadena las réplicas a lo largo de ella (figura 4). Por otro lado, ST-DBSCAN deja como independientes las réplicas de sismos chicos y las tardías. El test de Knox (sección 5.1) mide cuál de los dos errores es más grave.

Como control físico se usó la **ley de Båth**: la mayor réplica suele ser unas 1,2 unidades de magnitud menor que el sismo principal. Con Gardner-Knopoff, en 122 secuencias, la diferencia es 1,19 de media y 1,23 de mediana (consulta 27).

![Maule 2010: ventana circular de Gardner-Knopoff (118 km) y secuencia de ST-DBSCAN](../img/replicas/06_maule.png)

![Sismos Mw ≥ 4 acumulados desde 1960, con y sin réplicas](../img/replicas/01_acumulado.png)

La figura 5 muestra el efecto del método de referencia: en el catálogo completo, los grandes terremotos son saltos en la curva acumulada; sin réplicas, la curva se acerca a una tasa constante.

## 4.6 Zonas calientes con Getis-Ord Gi\*

El estadístico Gi\* (Getis y Ord, 1992) compara la suma de una variable en la vecindad de cada celda con lo esperable si los valores estuvieran repartidos al azar. Ignacio Barría lo programó y luego se integró al modelo (`db/hotspots_gi.sql`), todo en SQL:

1. **Grilla:** hexágonos de 25 km de lado construidos con `ST_HexagonGrid` en UTM 19S y llevados a 4326. Se conservan los que están a 200 km o menos de alguna región: 1.998 hexágonos en `hex_cell`.
2. **Variable:** sismos Mw ≥ 4 desde 1960 en cada hexágono (`ST_Intersects`), en dos catálogos: completo (41.261 sismos caen en la grilla) y sin réplicas según la ejecución de referencia (14.520).
3. **Vecindad:** binaria; los hexágonos que se tocan (a 1 m o menos en UTM, con `ST_DWithin`) más el propio, que es lo que indica el asterisco de Gi\*.
4. **Estadístico:** Gi\* = (Σ xⱼ − x̄ · k) / (S · √((n · k − k²) / (n − 1))), con k el número de vecinos incluido el propio, y x̄ y S la media y la desviación estándar de los conteos de los n hexágonos.
5. **Significancia:** valor p bilateral calculado en SQL como erfc(|z| / √2), y clases al 90, 95 y 99 %. Como se prueban 1.998 hexágonos a la vez, se calculan también dos correcciones por comparaciones múltiples: Bonferroni (p · n ≤ 0,05) y la tasa de falsos descubrimientos (FDR) de Benjamini y Hochberg (1995).

Los resultados quedan en `hotspot_gi`, uno por hexágono y catálogo. Se analizan en la sección 5.3.

## 4.7 Consultas

`db/queries.sql` reúne 29 consultas que se ejecutan en 7,8 segundos en total, 6,2 de ellos en la consulta 23. Las 15 del Hito 2 se mantienen, ahora contando sobre el catálogo sin duplicados (por ejemplo, la comuna de Calama pasó de 586 a 564 sismos en los últimos tres meses, porque el mayor de ellos estaba dos veces). Las nuevas son:

| # | Pregunta | Técnica | Resultado destacado |
|---|---|---|---|
| 16 | Cobertura de cada fuente por década (Mw ≥ 4,5) | `event_match` | Antes de 1970, la mayoría solo en el CSN; desde 1970, la mayoría en ambas. |
| 17 | Calidad del emparejamiento | Diferencias de tiempo y distancia | Media de 1,1 s y 12,8 km; solo 5 pares sobre 10 s. |
| 18 | Validación cruzada del Mw por fórmula | Pares CSN–USGS | Diferencia media de −0,001 en Mlv calibrada. |
| 19 | Dónde están los sismos que solo publica USGS | Asignación de comuna | 1.788 sismos, casi todos a 100 km o menos de una comuna. |
| 20 | Población con MMI ≥ VI en los terremotos Mw ≥ 7, frente a la que vive a 100 km | `event_intensity_exposure` | Maule 2010: 12,8 millones, 9,5 veces la población a 100 km. |
| 21 | Zonas calientes por catálogo y nivel de confianza | `hotspot_gi` | Sin réplicas: 363 hexágonos calientes al 95 %, 143 con Bonferroni. |
| 22 | Las zonas calientes más fuertes sin réplicas | `ST_ClosestPoint` + geography | Subducción plana bajo San Juan (z hasta 10,0) y precordillera de Tarapacá y Antofagasta (z hasta 9,3). |
| 23 | Comunas sacudidas con MMI ≥ VI en al menos la mitad de su población | `ST_Covers` sobre `ST_Subdivide` | Cañete (18 terremotos), Lumaco (17), La Ligua, Purén, Papudo y Contulmo (16). |
| 24 | Intensidad máxima según magnitud y profundidad | `event_impact_summary` | A Mw 6,0–6,5: MMI 5,8 en sismos superficiales y 4,8 en los profundos. |
| 25 | Resumen de cada ejecución de réplicas | `event_sequence_role` | Tabla de la sección 4.5. |
| 26 | Los grandes terremotos según cada método | `seismic_sequence` | Maule: 942 réplicas con Gardner-Knopoff y 1.975 con ST-DBSCAN. |
| 27 | Ley de Båth | Mayor réplica de cada secuencia | 1,19 de media en 122 secuencias. |
| 28 | Forma de las secuencias de los grandes terremotos | `v_sequence_ellipse`, `v_sequence_omori` | Tabla de la sección 5.2. |
| 29 | Ley de Omori en todas las secuencias | `regr_slope` sobre intervalos logarítmicos | Mediana de p = 0,72. |

La consulta 22 ilustra una decisión de rendimiento. La primera versión medía la distancia sobre geography entre cada hexágono y los polígonos de las comunas (2,3 millones de vértices) y tardaba 208 s. La versión final busca primero, en el plano, el punto del polígono más cercano al centro del hexágono (`ST_ClosestPoint`) y mide sobre el elipsoide solo la distancia entre esos dos puntos: tarda 0,1 s.

# 5 Análisis

## 5.1 Test de Knox: interacción en espacio y tiempo

Si quitar réplicas funciona, los sismos que quedan no deberían estar cerca en espacio y tiempo más de lo que daría el azar. El test de Knox (1964) lo mide así:

1. Para cada par de sismos a δ km o menos se mira si además están a τ días o menos; el número de esos pares es el estadístico X.
2. Bajo la hipótesis nula de que no hay interacción, se barajan las fechas entre los epicentros. Así se conserva dónde ocurren los sismos y cuántos hay cada año, pero se rompe la relación entre lugar y momento.
3. Con 999 permutaciones se obtienen el valor esperado de X, la razón observado / esperado y el valor p.

Se usaron tres distancias (10, 25 y 50 km) y tres tiempos (1, 10 y 100 días), sobre los sismos Mw ≥ 4 desde 1960: el catálogo completo (44.950), sin réplicas según Gardner-Knopoff (16.621) y sin réplicas según ST-DBSCAN (33.394). Los pares cercanos se buscan con un árbol k-d (`scripts/knox_test.py`); el catálogo completo tiene 15 millones de pares a 50 km o menos.

| δ | τ | Completo | Sin réplicas (Gardner-Knopoff) | Sin réplicas (ST-DBSCAN) |
|---|---|---|---|---|
| 10 km | 1 día | 22,2 | 0,0 | 12,6 |
| 10 km | 10 días | 11,0 | 0,0 | 3,2 |
| 10 km | 100 días | 4,6 | 0,8 | 1,7 |
| 25 km | 1 día | 15,0 | 0,0 | 5,3 |
| 25 km | 10 días | 8,5 | 0,0 | 1,9 |
| 25 km | 100 días | 3,9 | 0,7 | 1,4 |
| 50 km | 1 día | 10,8 | 1,00 (p = 0,52) | 2,8 |
| 50 km | 10 días | 6,8 | 0,7 | 1,4 |
| 50 km | 100 días | 3,4 | 0,9 | 1,3 |

Todas las razones son significativas con p ≤ 0,001, salvo Gardner-Knopoff a 50 km y 1 día, que es indistinguible del azar. Con 27 pruebas, la corrección de Bonferroni exige p ≤ 0,0019, y la cumplen todas las significativas salvo una (Gardner-Knopoff a 10 km y 1 día, p = 0,010).

![Test de Knox: razón entre pares observados y esperados](../img/replicas/07_knox.png)

**Lectura.**

1. **El catálogo completo tiene una interacción muy fuerte:** hay 22 veces más pares a 10 km y 1 día de lo esperable, y la razón decrece con la distancia y el tiempo, como se espera de las réplicas.
2. **ST-DBSCAN queda corto:** deja interacción significativa en todas las escalas (de 12,6 a 1,3). Encadena bien las secuencias grandes, pero con 40 km y 10 días fijos deja réplicas sin agrupar.
3. **Gardner-Knopoff elimina la interacción e incluso la invierte** (razón menor que 1). Hay que leerlo con cuidado: sus ventanas son más grandes que varias escalas del test, así que vacían esas vecindades por construcción. Lo informativo es que la interacción no reaparece en ninguna escala, y que a 50 km y 1 día, donde el método no fuerza nada para la mayoría de los sismos, el resultado es exactamente el azar (1,00).
4. **Gardner-Knopoff tiende a quitar de más:** con razón menor que 1, el catálogo queda más espaciado que un proceso al azar. Es una crítica conocida del método.

Los dos métodos dejan el catálogo a los dos lados del azar. Para estudiar la sismicidad de fondo se usa Gardner-Knopoff, el estándar sismológico, que además cumple la ley de Båth, sabiendo que es conservador. Como el resultado depende de las escalas elegidas, se reportan las nueve combinaciones y no una sola.

## 5.2 Forma y decaimiento de las secuencias

Para cada secuencia con 5 réplicas o más se calcula en SQL la **elipse de desviación estándar** de sus réplicas (vista `v_sequence_ellipse`):

1. Las coordenadas se pasan a km con la latitud media de la secuencia.
2. La matriz de covarianza 2×2 se obtiene con los agregados `var_samp` y `covar_samp`.
3. Los valores propios dan los ejes (2√λ) y el ángulo del eje mayor, que se informa como azimut desde el norte.
4. El polígono se arma con 64 puntos para verlo en QGIS y en la interfaz.

Para las secuencias con 20 réplicas o más se ajusta la **ley de Omori**, n(t) ∝ t^−p (vistas `v_sequence_omori_bins` y `v_sequence_omori`). La tasa de réplicas se cuenta en 20 intervalos logarítmicos desde 0,01 días (14 minutos) y p es menos la pendiente de la recta log(tasa) contra log(t), calculada con `regr_slope`. Así se obtienen 2.051 elipses y 476 ajustes de Omori, de todas las ejecuciones.

| Terremoto | Réplicas | Elipse (km) | Orientación | p | R² |
|---|---|---|---|---|---|
| Maule 2010, Mw 8,8 | 942 | 117 × 71 | N18°E | 0,84 | 0,98 |
| Illapel 2015, Mw 8,3 | 822 | 102 × 49 | N17°E | 0,94 | 0,99 |
| Iquique 2014, Mw 8,1 | 463 | 61 × 53 | N11°O | 0,96 | 0,99 |
| Valparaíso 1985, Mw 8,0 | 306 | 91 × 47 | N16°E | 0,77 | 0,96 |
| Antofagasta 1995, Mw 8,0 | 141 | 78 × 59 | N5°E | 0,99 | 0,94 |

**Lectura.**

1. **Las réplicas dibujan la ruptura de subducción.** En los grandes terremotos el eje mayor es casi paralelo a la costa (entre N11°O y N18°E): la ruptura se extiende a lo largo de la fosa. El alargamiento es claro en el Maule, Illapel y Valparaíso; Iquique 2014 sale casi circular, así que su orientación pesa poco.
2. **La ventana circular recorta la ruptura.** Con Gardner-Knopoff, el eje mayor del Maule mide 117 km; con ST-DBSCAN, 330 km, más cerca de los ~500 km de la ruptura real. Es la misma conclusión del test de Knox, vista desde la geometría.
3. **El exponente p es algo menor que el típico.** En la literatura suele estar entre 0,9 y 1,5; los grandes terremotos dan entre 0,76 y 1,06 (mediana 0,94 en los 18 terremotos Mw ≥ 7,5 desde 1960 con ajuste). Dos causas aplanan la curva: el catálogo pierde réplicas en las primeras horas tras un gran sismo, y las ventanas largas de Gardner-Knopoff suman sismicidad de fondo al final. Las secuencias pequeñas, con pocas réplicas, son menos confiables (R² medio 0,78).

Las secuencias que entrega el algoritmo son físicamente coherentes: están alineadas con la fosa y decaen según Omori (R² ≥ 0,94 en los grandes terremotos). El modo Anatomía de la interfaz (sección 6) muestra estos resultados para cualquier secuencia.

## 5.3 Zonas calientes

| | Completo | Sin réplicas |
|---|---|---|
| Sismos en la grilla | 41.261 | 14.520 |
| Desviación estándar por hexágono | 59,0 | 12,3 |
| Máximo en un hexágono | 913 | 93 |
| Calientes al 95 % | 189 | 363 |
| Calientes al 99 % | 138 | 277 |
| Calientes con FDR al 5 % | 118 | 261 |
| Calientes con Bonferroni al 5 % | 80 | 143 |
| Fríos | 0 | 0 |

![Zonas calientes Gi\*: catálogo completo y sin réplicas](../img/gi/01_mapa_gi.png)

**Lectura.**

1. **Las réplicas fabrican zonas calientes locales.** Donde dominan las secuencias (Maule 2010, Iquique 2014), las zonas calientes se achican al quitarlas: en la zona del Maule pasan de 26 a 16 hexágonos calientes al 95 %. Lo que parecía una zona activa era, en buena parte, una sola secuencia.
2. **Sin réplicas hay casi el doble de zonas calientes.** Parece contradictorio y no lo es: Gi\* compara cada vecindad con la media y la desviación estándar de todo el país. Con réplicas, unos pocos hexágonos acumulan cientos de sismos y la desviación estándar sube a 59, lo que baja el z de los demás. Sin réplicas baja a 12,3 y la sismicidad de fondo del norte y del centro se vuelve significativa.
3. **La sismicidad de fondo tiene dos núcleos,** ambos significativos incluso con Bonferroni (consulta 22): la subducción plana bajo San Juan y Coquimbo (31–32° S, z hasta 10,0) y la precordillera de Tarapacá y Antofagasta, bajo Calama, Pica y San Pedro de Atacama (z hasta 9,3), con sismicidad de profundidad intermedia. Las réplicas dicen dónde fue el último gran terremoto; la sismicidad de fondo dice dónde la placa está activa todo el tiempo.
4. **No hay zonas frías.** Con conteos muy asimétricos, el z de un hexágono vacío no llega a −1,645: con esta escala, la ausencia de sismos no se distingue del azar.
5. **El patrón no es un artefacto de las comparaciones múltiples.** Al 95 % sin corrección se esperarían unos 50 falsos positivos entre 1.998 hexágonos; con Bonferroni, que es muy estricta, igual quedan 143 zonas calientes sin réplicas.
6. **No toda "réplica" viene de un gran terremoto.** El hexágono con más sismos del catálogo completo (1832, a 24,2° S y 67,3° O, bajo Salta, en Argentina) tiene 913 sismos, de los cuales 720 son réplicas y 114 precursores. No pertenecen a una sola secuencia: se reparten en 101 secuencias entre 1964 y 2026, a 195 km de profundidad media. Es un nido de sismos de profundidad intermedia que se repite en el mismo lugar, y Gardner-Knopoff, con ventanas fijas, lo trata como réplicas. Es el mismo sesgo que mostró el test de Knox (sección 5.1): el método quita algo más que réplicas.
7. **La mitad de las zonas calientes está fuera de Chile continental.** De los 363 hexágonos calientes sin réplicas, 174 tienen su centro en una región de Chile, 82 en el mar y 107 en Argentina o Bolivia (al este del punto más cercano de Chile). La sismicidad de la placa no sigue el límite: los núcleos de profundidad intermedia están bajo la cordillera y más al este (Pardo et al., 2002; Anderson et al., 2007).

La figura 8, de Ignacio Barría, muestra los sismos por profundidad y los hexágonos de mayor Gi\* con y sin réplicas: con réplicas dominan los nidos profundos del borde con Argentina; sin ellas, la subducción plana bajo San Juan y la precordillera de Calama y Pica.

![Sismos Mw ≥ 4 desde 1960 por profundidad y hexágonos con mayor Gi\*, con y sin réplicas (Ignacio Barría)](../img/gi/04_gi_ignacio.png)

## 5.4 Población expuesta a intensidad MMI ≥ VI

La pregunta es cuántas personas viven donde la sacudida fue fuerte: MMI VI, cuando la sienten todos, caen objetos y puede haber daño leve. Se cruzan las franjas ShakeMap de nivel 6 o más con los puntos interiores de las manzanas del Censo 2024 (sección 3.6) y se compara con la población a 100 km del epicentro que el sistema ya calculaba en el Hito 2 (consulta 20).

| Terremoto | Mw | Prof. (km) | MMI ≥ VI | MMI ≥ VII | Comunas con MMI ≥ VI | A 100 km del epicentro |
|---|---|---|---|---|---|---|
| Maule, 27-02-2010 | 8,8 | 23 | 12.782.981 | 9.780.020 | 231 | 1.348.093 |
| Valparaíso, 03-03-1985 | 8,0 | 33 | 10.193.215 | 1.268.834 | 145 | 1.861.389 |
| La Ligua, 09-07-1971 | 7,8 | 61 | 8.822.191 | 1.610.130 | 93 | 3.343.069 |
| Valparaíso, 17-08-1906 | 8,2 | 35 | 7.902.144 | 94.041 | 86 | 1.607.455 |
| La Ligua, 28-03-1965 | 7,4 | 68 | 6.998.653 | 381.454 | 82 | 1.880.099 |
| Valdivia, 22-05-1960 | 9,5 | 25 | 3.441.039 | 2.485.472 | 132 | 655.660 |
| Illapel, 16-09-2015 | 8,3 | 22 | 1.005.641 | 209.884 | 35 | 128.929 |

![Terremotos Mw ≥ 7 con más población expuesta a MMI ≥ VI, frente a la población a 100 km del epicentro](../img/intensidad/01_expuestos.png)

![Maule 2010: franjas de intensidad del ShakeMap y población con cada nivel o más](../img/intensidad/02_maule.png)

**Lectura.**

1. **La distancia al epicentro no mide la sacudida.** El Maule 2010 expuso a MMI ≥ VI a 12,8 millones de personas (79 % de la población en manzanas), 9,5 veces las que viven a 100 km del epicentro. La ruptura tuvo unos 500 km (sección 5.2) y la sacudida llegó fuerte a Santiago y Valparaíso, a más de 300 km (figura 10): las comunas más expuestas son Puente Alto, Maipú y Santiago.
2. **La exposición depende de dónde está la población, no solo de la magnitud.** El terremoto más grande registrado, Valdivia 1960 (Mw 9,5), expone hoy a 3,4 millones, menos que Valparaíso 1985 (Mw 8,0, 10,2 millones), porque la zona central concentra la población. Por la misma razón, cinco de los seis primeros de la tabla son terremotos de la zona central.
3. **Lo contrario también pasa.** En algunos sismos Mw 7 a 7,5 cercanos a Santiago, como el de 1931 frente a Navidad, viven más personas a 100 km (6,1 millones) que con MMI ≥ VI (4,3 millones): no todos los que viven cerca sintieron una sacudida fuerte.
4. **Las comunas que más se repiten** con MMI ≥ VI en al menos la mitad de su población (consulta 23) son comunas pequeñas de dos zonas: Arauco y Malleco (Cañete, 18 terremotos; Lumaco, 17; Purén y Contulmo, 16) y la costa norte de Valparaíso (La Ligua y Papudo, 16; Quintero y Zapallar, 15). Parte de Cañete quedó con MMI ≥ VI en siete sismos de la secuencia de 1960, en el Maule 2010 y cinco de sus réplicas, y en el de 2011; parte de La Ligua, en los de 1906, 1943, 1965, 1971, 1985, 2010, 2015 y 2017. En una ciudad grande es más difícil que la mitad de la población quede con MMI ≥ VI en el mismo sismo.

Como la población es la del Censo 2024, la tabla describe a quiénes viven hoy donde ese terremoto sacudió fuerte, no a la población de cada año; y los ShakeMap anteriores a ~1970 son reconstrucciones (sección 3.7). Es una medida de exposición, no de daño.

## 5.5 Intensidad según magnitud y profundidad

Esta sección resume el análisis de Ignacio Barría sobre la intensidad máxima de los 1.165 sismos con ShakeMap (`event_impact_summary`, consulta 24). La magnitud mide la energía liberada y es una sola por sismo; la intensidad MMI mide la sacudida en cada lugar y baja al alejarse del epicentro.

| Mw | Superficiales (< 30 km) | Interfaz (30–70 km) | Profundos (≥ 70 km) |
|---|---|---|---|
| 5,5–6,0 | 5,1 (200) | 4,8 (269) | 4,1 (116) |
| 6,0–6,5 | 5,8 (94) | 5,9 (124) | 4,8 (61) |
| 6,5–7,0 | 6,3 (57) | 6,7 (33) | 5,6 (15) |
| 7,0–7,5 | 6,7 (11) | 6,9 (24) | 5,9 (4) |

*MMI máxima media del ShakeMap y, entre paréntesis, cantidad de sismos.*

![Intensidad máxima de los sismos con ShakeMap: mapa, magnitud contra MMI según profundidad e intensidad modelada contra reportada (Ignacio Barría)](../img/intensidad/03_mmi_magnitud.png)

**Lectura.**

1. **La intensidad sube con la magnitud y la profundidad la atenúa.** A igual magnitud, los sismos de profundidad intermedia (≥ 70 km) se sienten alrededor de un grado menos en superficie que los superficiales y los de interfaz. Por eso los epicentros con mayor intensidad están en la costa (figura 11, izquierda).
2. **La intensidad reportada por la gente se dispersa mucho.** De los 438 sismos que tienen ShakeMap y encuestas "¿Lo sentiste?" (DYFI), las dos intensidades no siguen bien la diagonal: las encuestas dependen de quiénes y cuántos responden. Sirven de contraste, no de verdad.
3. **No es una lista de todos los sismos importantes,** sino de los que tienen ShakeMap: USGS los genera para sismos con cierta magnitud o que se sintieron, así que casi no hay bajo Mw 5. Los 1.165 cubren de 1906 a 2026, con el máximo de Valdivia 1960 (Mw 9,5) y del Maule 2010 (Mw 8,8).

# 6 Interfaz

## 6.1 Arquitectura

La interfaz es una aplicación web local que consulta la base en vivo: cada número y cada mapa sale de una consulta a PostGIS en el momento. Se presenta en el computador de Gabriel, sin internet.

- **Servidor (API):** FastAPI en Python (`app/api/`), con un pool de conexiones psycopg. Cada ruta ejecuta una consulta SQL parametrizada (nunca texto pegado) y devuelve JSON, GeoJSON o teselas vectoriales. Las consultas tienen un límite de 30 s y corren en UTC. Las respuestas que no cambian durante la presentación se guardan en memoria.
- **Navegador:** HTML y JavaScript sin paso de compilación (`app/web/`), con MapLibre GL JS para el mapa. El mapa base es propio: océano, países vecinos y regiones de la DPA servidas desde la base. Las tipografías, los íconos y las librerías están copiados en el proyecto, así que nada depende de internet.
- **Diseño:** la interfaz se diseñó primero como pantallas fijas (`docs/design/`), con un sistema de diseño propio (paleta de magnitud y de profundidad, tipografías y componentes), y luego se implementó modo por modo.

Para la presentación el servidor se levanta con `app/run.ps1`, que crea el entorno de Python la primera vez y abre http://127.0.0.1:8000. La dirección guarda el modo y lo abierto (por ejemplo, `#anatomia/23734` o `#micomuna/02201`), para volver directo a una pantalla.

## 6.2 Cómo usa PostGIS

| Técnica | Dónde se usa |
|---|---|
| Teselas vectoriales con `ST_AsMVT` y `ST_AsMVTGeom` | Los sismos del mapa: PostGIS entrega solo los de cada tesela, ya recortados y comprimidos, con los filtros aplicados en el WHERE. Mandar los 61 mil sismos como GeoJSON pesaría varios MB en cada filtro. |
| `ST_AsGeoJSON` y `ST_Simplify` con tolerancia según el tamaño | Regiones, contorno de cada comuna y zonas urbanas. |
| Distancias sobre geography (`ST_Distance`, `ST_DWithin`) | Ficha de cada sismo (zona urbana más cercana, población a 25, 50 y 100 km), distancia a la costa y corte de la placa. |
| `ST_Intersects` y `ST_Covers` | Sismos dentro de una comuna o bajo una ciudad; clase Gi\* de los hexágonos que tocan una comuna. |
| `ST_Intersection` de una línea con la DPA | Costa y frontera de cada franja del corte de la placa. |
| Vistas de análisis | Secuencias, elipses y Omori (Anatomía); rol de cada sismo ("Ocultar réplicas"); Gi\* (capa de zonas calientes). |
| Agregaciones con `json_agg` y `generate_series` | Histogramas por año, por mes y por década, y las columnas compactas de Replay. |

## 6.3 Modos

**Explorar** (figuras 12 y 13). Mapa de los 61.133 sismos sin duplicados, coloreados y dimensionados por Mw. Filtros de años, magnitud, profundidad, región y fuente; cada cambio pide teselas nuevas a PostGIS y actualiza el conteo y el histograma por año. Al hacer clic en un sismo se abre su ficha: comuna (o distancia a la costa), zona urbana más cercana, población a 25, 50 y 100 km, magnitud publicada y homogénea, intensidad de USGS y su papel en la secuencia. El interruptor "Ocultar réplicas" deja solo los sismos principales e independientes de la ejecución de referencia, y "Zonas calientes (Gi\*)" superpone los hexágonos significativos del catálogo correspondiente, con su resumen y la opción de mostrar solo los que pasan Bonferroni.

![Modo Explorar: catálogo completo y ficha del Maule 2010](../img/interfaz/01_explorar.jpg)

![Modo Explorar sin réplicas y con las zonas calientes Gi\*](../img/interfaz/02_explorar_gi.jpg)

**Replay** (figura 14). Animación de los 60.921 sismos desde 1906 a 1×, 10× o 100× (un año cada 60, 6 o 0,6 segundos). Los sismos recientes brillan y se apagan con los años; los Mw ≥ 7 emiten una onda. Una tarjeta presenta el gran terremoto en curso con su comuna o su distancia a la costa, calculada en la base. La API entrega todos los sismos en columnas compactas (unos 2 MB, en 0,35 s). Para que la animación sea fluida, el mapa usa dos capas: los sismos de más de un año, que se actualizan a lo más cada medio segundo, y los del último año, en una capa pequeña que se rehace en cada cuadro.

![Modo Replay detenido en junio de 1960, tras el terremoto de Valdivia](../img/interfaz/03_replay.jpg)

**Placa 3D** (figuras 15 y 16). Los sismos desde 1960 coloreados por profundidad muestran cómo la placa de Nazca se hunde hacia el este. El panel inferior es un corte oeste–este en tres franjas (norte, centro y sur), con la distancia a la costa medida sobre el elipsoide y la costa y la frontera obtenidas al cruzar una línea con las regiones de la DPA. En la franja norte (20–24° S), el 10 % más profundo de los sismos está bajo los 105 km cerca de la costa y bajo los 240 km a 200–300 km tierra adentro.

![Modo Placa 3D: sismos por profundidad y corte oeste–este entre 20° y 24° S](../img/interfaz/04_placa.jpg)

La vista "bajo tierra" (figura 16) dibuja los 56.672 sismos a su profundidad, exagerada tres veces para que la placa se distinga a la escala de todo Chile, y se puede recorrer con una cámara libre: arrastrar gira alrededor de la zona (también por debajo de la superficie), el clic derecho desplaza y la rueda acerca. Botones fijos llevan a las vistas de inicio, desde arriba, desde el sur y desde abajo. MapLibre no permite mirar el mapa desde abajo, así que la vista es un visor WebGL propio, sin otra librería: cada sismo se convierte a coordenadas locales con su profundidad como altura negativa, y la superficie se dibuja con los límites de las regiones (simplificados en la base con `ST_Simplify` y `ST_ClipByBox2D`, 124 KB), la costa de los países vecinos, ciudades de referencia y una grilla con líneas cada 100 km de profundidad. Los sismos de la franja del corte se resaltan y una cortina vertical marca su latitud. La API entrega los sismos en columnas (1,4 MB). Desde abajo se ve que la placa entra por la costa y baja hacia el este hasta unos 300 km bajo Argentina y Bolivia.

![Vista bajo tierra del modo Placa 3D, desde abajo: la placa entra por la costa y baja hacia el este](../img/interfaz/04b_placa3d.jpg)

**Anatomía** (figura 17). Para cualquier sismo que pertenezca a una secuencia: sus réplicas, que se pueden reproducir en el tiempo en escala logarítmica, la ventana de Gardner-Knopoff, la elipse de las réplicas, la comparación con ST-DBSCAN y la curva de Omori con su ajuste. Explica también casos particulares, como la réplica Mw 7,4 frente a Lebu, que quedó como secuencia aparte porque está a 282 km del epicentro del Maule. El panel derecho muestra la intensidad: las franjas MMI del ShakeMap bajo las réplicas y la población expuesta a MMI ≥ VI, con cuántas veces supera a la que vive a 100 km y las comunas más expuestas (`GET /api/intensity/{id}`, que usa el registro de USGS si el sismo es del CSN).

![Modo Anatomía: secuencia del Maule 2010](../img/interfaz/05_anatomia.jpg)

**Mi comuna** (figura 18). Un buscador de las 345 comunas lleva a la ficha de cada una, que sale de las consultas 3, 14 y 15 parametrizadas. Muestra el contorno de la comuna, su ciudad, sus sismos coloreados por profundidad, los Mw ≥ 5, el mayor sismo, cuántos epicentros cayeron bajo la ciudad, la actividad de los últimos tres meses, las décadas y la clase Gi\* de sus hexágonos. En Calama: 215 sismos Mw ≥ 5 con epicentro en la comuna, a 112 km de profundidad media, y solo uno bajo la ciudad.

![Modo Mi comuna: Calama](../img/interfaz/06_micomuna.jpg)

## 6.4 Rendimiento

Tiempos medidos con el servidor recién iniciado, sin caché:

| Petición | Tiempo | Tamaño |
|---|---|---|
| Ficha de un sismo (`/api/events/{id}`) | 0,03 s | 1 KB |
| Histograma por año | 0,10 s | 3 KB |
| Tesela de sismos de todo Chile (zoom 4) | 0,23 s | 1,0 MB |
| Tesela de sismos de una región (zoom 6) | 0,13 s | 0,4 MB |
| Zonas calientes Gi\* | 0,02 s | 0,2 MB |
| Secuencia del Maule (Anatomía) | 0,34 s | 0,2 MB |
| Intensidad del Maule: franjas y población (Anatomía) | 0,68 s | 0,35 MB |
| Ficha de Calama (Mi comuna) | 0,19 s | 0,6 MB |
| Todos los sismos desde 1906 (Replay) | 0,35 s | 2,1 MB |
| Corte de la placa, franja norte | 0,22 s | 0,4 MB |
| Sismos de la vista bajo tierra (Placa 3D) | 0,51 s | 1,4 MB |

Varias respuestas empezaron siendo lentas y se corrigieron en la base. El histograma por año tardaba entre 1,5 y 2,8 s porque cruzaba cada año con todos los sismos; agregando primero por año y uniendo después con la serie de años bajó a 0,24 s (0,10 s con la base en memoria). La ficha de Natales tardaba 7 s porque simplificaba el polígono dentro de la condición del cruce, lo que repetía la simplificación para cada sismo candidato.

## 6.5 Proyecto QGIS

El proyecto QGIS del Hito 2 (`qgis/sismos_chile_v2.qgs`) sigue siendo la herramienta de trabajo para revisar los datos y componer mapas. Se genera con un script y no guarda la contraseña de la base.

![Composición del proyecto QGIS: sismos Mw ≥ 5 y zonas urbanas](../img/informe/qgis_composicion.png)

# 7 Conclusiones

El sistema cumple los objetivos del proyecto. La base contiene 90.352 registros de sismos del CSN y de USGS, que corresponden a 61.133 sismos distintos, junto con la división político-administrativa completa y las 216.341 manzanas del Censo 2024, y las franjas de intensidad de 1.165 ShakeMap de USGS, bajo un modelo lógico de 24 tablas y 6 vistas con sus restricciones e índices. Las 29 consultas responden en 7,8 segundos en total (28 de ellas en menos de 0,25 s), y una aplicación web local permite explorar todo en vivo.

La primera lección es que **los datos de varias fuentes hay que reconciliarlos antes de analizarlos.** Sin el emparejamiento, casi la mitad de los sismos (29.219 de 61.133) se contaba dos veces; sin la magnitud homogénea, un cambio de producto del CSN parecía una caída del 28 % en la actividad. Guardar las fórmulas y los pares como datos, y no borrar ningún registro, permitió corregir sin perder trazabilidad.

La segunda es que **sin quitar las réplicas, los métodos de agrupamiento miden las secuencias y no la actividad de la placa.** El catálogo completo tiene 22 veces más pares cercanos en espacio y tiempo que el azar, y las zonas calientes del Maule y de Iquique se achican al quitar sus réplicas. Al mismo tiempo, ningún método de réplicas es neutro: ST-DBSCAN deja réplicas sin agrupar y Gardner-Knopoff recorta las rupturas largas y quita algunos sismos independientes. Guardar cada método como una ejecución comparable permitió medir esos sesgos con el test de Knox, las elipses y la ley de Båth en vez de suponerlos.

La tercera es que **la geografía real obliga a adaptar las operaciones espaciales.** La mayoría de los epicentros está en el mar, las comunas del norte son enormes y los polígonos oficiales tienen millones de vértices. Asignar la comuna más cercana con su distancia, subdividir los polígonos, medir sobre el elipsoide solo cuando hace falta y generar teselas vectoriales en la base fueron las decisiones que hicieron posible consultar todo en menos de un segundo.

Con la sismicidad de fondo a la vista, el resultado más claro del análisis es que la placa está activa todo el tiempo en dos lugares que no coinciden con los grandes terremotos recientes: la precordillera del norte y la subducción plana bajo San Juan y Coquimbo.

La intensidad completa la otra mitad de la pregunta: **muchos sismos no es lo mismo que mucha población en riesgo, y la distancia al epicentro no mide la sacudida.** El Maule 2010 sacudió con MMI VI o más a 12,8 millones de personas, 9,5 veces las que viven a 100 km de su epicentro, y el mayor terremoto registrado, Valdivia 1960, expone hoy a menos personas que Valparaíso 1985, porque la población está en la zona central. Cruzar los polígonos de intensidad con las manzanas del censo, y no círculos alrededor del epicentro, es lo que permite medirlo.

**Limitaciones y trabajo futuro.** La exposición usa la población de 2024 también para los terremotos antiguos, y sus ShakeMap son reconstrucciones. El sistema podría actualizarse de forma automática con una tarea programada, registrar también las cargas fallidas, estimar daño a partir de la intensidad y del tipo de vivienda (adobe), y comparar Gardner-Knopoff con otros métodos de réplicas, como el de Reasenberg.

# 8 Referencias

Anderson, M., Alvarado, P., Zandt, G. y Beck, S. (2007). Geometry and brittle deformation of the subducting Nazca Plate, Central Chile and Argentina. *Geophysical Journal International*, 171(1), 419–434.

Båth, M. (1965). Lateral inhomogeneities of the upper mantle. *Tectonophysics*, 2(6), 483–514.

Benjamini, Y. y Hochberg, Y. (1995). Controlling the false discovery rate: a practical and powerful approach to multiple testing. *Journal of the Royal Statistical Society, Series B*, 57(1), 289–300.

Birant, D. y Kut, A. (2007). ST-DBSCAN: An algorithm for clustering spatial–temporal data. *Data & Knowledge Engineering*, 60(1), 208–221.

Centro Sismológico Nacional de la Universidad de Chile. Catálogo histórico público y sismos por día. https://www.sismologia.cl/. Consultado el 11 de noviembre de 2026.

Gardner, J. K. y Knopoff, L. (1974). Is the sequence of earthquakes in Southern California, with aftershocks removed, Poissonian? *Bulletin of the Seismological Society of America*, 64(5), 1363–1367.

Getis, A. y Ord, J. K. (1992). The analysis of spatial association by use of distance statistics. *Geographical Analysis*, 24(3), 189–206.

Instituto Nacional de Estadísticas (2025). Censo de Población y Vivienda 2024: Base Cartográfica Censal. https://censo2024.ine.gob.cl/resultados/.

Knox, E. G. (1964). The detection of space-time interactions. *Journal of the Royal Statistical Society, Series C (Applied Statistics)*, 13(1), 25–30.

MapLibre. MapLibre GL JS 4.7. https://maplibre.org/.

PostGIS Project. PostGIS 3.6 Manual. https://postgis.net/docs/.

Pardo, M., Comte, D. y Monfret, T. (2002). Seismotectonic and stress distribution in the central Chile subduction zone. *Journal of South American Earth Sciences*, 15(1), 11–22.

SUBDERE, IGM, DIFROL e INE (2023). División Político Administrativa 2023. Infraestructura de Datos Geoespaciales de Chile. Autorizada su circulación por Resolución Nº 87 del 2023 de la Dirección Nacional de Fronteras y Límites del Estado.

United States Geological Survey. Earthquake Catalog API (ComCat) y ShakeMap. https://earthquake.usgs.gov/fdsnws/event/1/.

Utsu, T., Ogata, Y. y Matsu'ura, R. S. (1995). The centenary of the Omori formula for a decay law of aftershock activity. *Journal of Physics of the Earth*, 43(1), 1–33.

van Stiphout, T., Zhuang, J. y Marsan, D. (2012). Seismicity declustering. *Community Online Resource for Statistical Seismicity Analysis*. doi:10.5078/corssa-52382934.

Wald, D. J., Quitoriano, V., Heaton, T. H., Kanamori, H., Scrivner, C. W. y Worden, C. B. (1999). TriNet "ShakeMaps": rapid generation of peak ground motion and intensity maps for earthquakes in southern California. *Earthquake Spectra*, 15(3), 537–555.

Worden, C. B. et al. (2020). ShakeMap Manual. U.S. Geological Survey.
