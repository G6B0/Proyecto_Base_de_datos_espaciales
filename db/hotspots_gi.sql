-- Zonas calientes con Getis-Ord Gi* en una grilla de hexagonos.
-- Version original: Ignacio Barria (rama gi-hotspots, 01-12-2026).
-- Diapositivas 34 a 44 de la materia (Spatial Autocorrelation & Hot Spots).
--
-- Responde: donde se concentra la sismicidad mas de lo esperable.
--
--   psql ... -v ON_ERROR_STOP=1 -f db/hotspots_gi.sql
--   (opcionales: -v side_km=25 -v buffer_km=200)
--
-- Pasos:
--   1. Grilla de hexagonos de lado :side_km en UTM 19S (metros) sobre el
--      rectangulo de Chile, solo los hexagonos a :buffer_km o menos de una
--      region. Se guarda en seismic.hex_cell (en UTM y en 4326).
--   2. Sismos Mw >= 4 desde 1960 por hexagono, en dos catalogos:
--        completo     = v_event_location_unique (sin duplicados CSN-USGS)
--        sin_replicas = los de papel 'mainshock' o 'independent' en la
--                       ejecucion de referencia (vista v_event_role)
--   3. Gi* con vecindad binaria: los hexagonos que se tocan mas el propio.
--        Gi* = (sum_j x_j - xbar * k) / (S * sqrt((n * k - k^2) / (n - 1)))
--      con k = vecinos (incluido el propio), xbar y S = media y desviacion
--      estandar (poblacional) de los conteos de todos los hexagonos.
--   4. p bilateral = erfc(|z| / sqrt(2)); clase por confianza (90/95/99 %);
--      correccion por comparaciones multiples al 5 %: Bonferroni (p * n) y
--      FDR de Benjamini-Hochberg.
-- Todo en una transaccion: si algo falla, quedan los resultados anteriores.

\if :{?side_km}
\else
\set side_km 25
\endif
\if :{?buffer_km}
\else
\set buffer_km 200
\endif

BEGIN;

-- 1. Grilla --------------------------------------------------------------
CREATE TEMP TABLE hex_region ON COMMIT DROP AS
SELECT ST_Transform(
           ST_ClipByBox2D(ST_SimplifyPreserveTopology(geom, 0.1),
                          ST_MakeEnvelope(-77, -57, -65, -16, 4326)), 32719) AS geom
FROM seismic.administrative_area
WHERE level = 'region';
CREATE INDEX ON hex_region USING gist (geom);

DELETE FROM seismic.hotspot_gi;
DELETE FROM seismic.hex_cell;

INSERT INTO seismic.hex_cell (hex_id, side_km, geom_utm, geom)
SELECT row_number() OVER (ORDER BY h.i, h.j), :side_km, h.geom, ST_Transform(h.geom, 4326)
FROM ST_HexagonGrid(:side_km * 1000.0,
                    ST_Transform(ST_MakeEnvelope(-77, -57, -65, -16, 4326), 32719)) AS h
WHERE EXISTS (SELECT 1 FROM hex_region AS r WHERE ST_DWithin(r.geom, h.geom, :buffer_km * 1000.0));

-- Vecindad: hexagonos que se tocan, incluido el propio.
CREATE TEMP TABLE hex_neighbor ON COMMIT DROP AS
SELECT a.hex_id, b.hex_id AS neighbor_id
FROM seismic.hex_cell AS a
JOIN seismic.hex_cell AS b ON ST_DWithin(a.geom_utm, b.geom_utm, 1);
CREATE INDEX ON hex_neighbor (hex_id);

-- 2. Conteos por hexagono y catalogo ---------------------------------------
CREATE TEMP TABLE hex_events ON COMMIT DROP AS
WITH catalog_events AS (
    SELECT 'completo'::text AS catalog, e.earthquake_event_id, e.geom
    FROM seismic.v_event_location_unique AS e
    WHERE e.mw_homogenized >= 4 AND e.occurred_at >= '1960-01-01'
    UNION ALL
    SELECT 'sin_replicas', e.earthquake_event_id, e.geom
    FROM seismic.v_event_location_unique AS e
    JOIN seismic.v_event_role AS r USING (earthquake_event_id)
    WHERE r.role IN ('mainshock', 'independent')
)
SELECT c.catalog, h.hex_id,
       count(e.earthquake_event_id)::integer AS events,
       CASE WHEN c.catalog = 'sin_replicas'
            THEN (SELECT declustering_run_id FROM seismic.v_event_role LIMIT 1) END AS run_id
FROM (VALUES ('completo'), ('sin_replicas')) AS c (catalog)
CROSS JOIN seismic.hex_cell AS h
LEFT JOIN catalog_events AS e ON e.catalog = c.catalog AND ST_Intersects(h.geom, e.geom)
GROUP BY c.catalog, h.hex_id;
CREATE INDEX ON hex_events (catalog, hex_id);

-- 3 y 4. Gi*, valor p, clase y correcciones --------------------------------
INSERT INTO seismic.hotspot_gi (catalog, hex_id, declustering_run_id, events, neighbors,
                                neighbor_events, z, p_value, class, bonferroni, fdr)
WITH stats AS (
    SELECT catalog, count(*) AS n, avg(events) AS xbar,
           sqrt(avg(events::numeric * events) - avg(events) ^ 2) AS s
    FROM hex_events
    GROUP BY catalog
),
local_sum AS (
    SELECT x.catalog, x.hex_id, count(*) AS k, sum(y.events) AS sum_x
    FROM hex_events AS x
    JOIN hex_neighbor AS nb ON nb.hex_id = x.hex_id
    JOIN hex_events AS y ON y.catalog = x.catalog AND y.hex_id = nb.neighbor_id
    GROUP BY x.catalog, x.hex_id
),
scored AS (
    SELECT x.catalog, x.hex_id, x.run_id, x.events, l.k, l.sum_x, st.n,
           ((l.sum_x - st.xbar * l.k)
            / (st.s * sqrt((st.n * l.k - l.k ^ 2)::numeric / (st.n - 1))))::float8 AS z
    FROM hex_events AS x
    JOIN local_sum AS l USING (catalog, hex_id)
    JOIN stats AS st USING (catalog)
),
tested AS (
    SELECT s.*, erfc(abs(s.z) / sqrt(2)) AS p,
           row_number() OVER (PARTITION BY s.catalog ORDER BY erfc(abs(s.z) / sqrt(2))) AS rank_p
    FROM scored AS s
),
fdr_cut AS (
    -- Benjamini-Hochberg: el mayor rango i con p_(i) <= i / n * 0,05.
    SELECT catalog, max(rank_p) FILTER (WHERE p <= rank_p::float8 / n * 0.05) AS last_rank
    FROM tested
    GROUP BY catalog
)
SELECT t.catalog, t.hex_id, t.run_id, t.events, t.k, t.sum_x, round(t.z::numeric, 3), t.p,
       CASE
           WHEN t.z >= 2.576 THEN 'caliente_99'
           WHEN t.z >= 1.960 THEN 'caliente_95'
           WHEN t.z >= 1.645 THEN 'caliente_90'
           WHEN t.z <= -2.576 THEN 'fria_99'
           WHEN t.z <= -1.960 THEN 'fria_95'
           WHEN t.z <= -1.645 THEN 'fria_90'
           ELSE 'no_significativo'
       END,
       t.p * t.n <= 0.05,
       t.rank_p <= coalesce(f.last_rank, 0)
FROM tested AS t
JOIN fdr_cut AS f USING (catalog);

COMMIT;

ANALYZE seismic.hex_cell;
ANALYZE seismic.hotspot_gi;

-- Resumen (igual a la consulta 21 de db/queries.sql).
SELECT catalog AS catalogo,
       count(*) AS hexagonos,
       sum(events) AS sismos_en_grilla,
       count(*) FILTER (WHERE class LIKE 'caliente%') AS calientes_90,
       count(*) FILTER (WHERE class IN ('caliente_95', 'caliente_99')) AS calientes_95,
       count(*) FILTER (WHERE z > 0 AND fdr) AS calientes_fdr,
       count(*) FILTER (WHERE z > 0 AND bonferroni) AS calientes_bonferroni,
       count(*) FILTER (WHERE class LIKE 'fria%') AS frias_90
FROM seismic.hotspot_gi
GROUP BY catalog
ORDER BY catalog;
