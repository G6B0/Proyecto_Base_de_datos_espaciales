-- Carga de los contornos de intensidad ShakeMap y de la poblacion expuesta.
-- Pasos 6 y 7 del plan de la entrega 3 (docs/PLAN_ENTREGA3.md, secciones 6.2 y 6.3).
--
-- Lo ejecuta scripts/load_shakemaps_postgis.ps1 despues de dejar en el esquema
-- temporal shakemap_staging:
--   shakemap_staging.mi    poligonos de mi.shp de cada sismo (source_event_id,
--                          paramvalue, geom)
--   shakemap_staging.info  version del ShakeMap de cada sismo (info.json)
--
-- Reglas:
--   1. Los poligonos de mi.shp son franjas cada 0,2 de MMI que no se traslapan (la de
--      valor v cubre MMI de v a v + 0,2, con hoyos donde la intensidad sube). Se
--      agrupan por nivel entero de la escala (I a XII): contour_value = k es la
--      franja k <= MMI < k + 1, la union de sus cinco franjas.
--   2. El sismo se busca por source_code = 'usgs' y source_event_id.
--   3. Recargar no duplica: UNIQUE (sismo, metrica, valor, version). Si llega una
--      version nueva del ShakeMap de un sismo, se borran los contornos de las otras.
--   4. Poblacion expuesta (seismic.event_intensity_exposure): manzanas del Censo
--      2024 cuyo punto interior cae en una franja de nivel k o mayor, desde
--      MMI :min_mmi (por defecto IV, "se siente dentro de las casas"). Los
--      contornos se dividen en trozos (ST_Subdivide) para que el indice sirva.
--
-- Todo va en una transaccion: si algo falla, la carga anterior queda intacta.
--   psql ... -f db/load_shakemaps.sql
--   psql ... -v min_mmi=6 -f db/load_shakemaps.sql   (solo MMI >= VI, mas rapido)

\set ON_ERROR_STOP on
\if :{?min_mmi}
\else
\set min_mmi 4
\endif
\timing on

BEGIN;

-- 1. Validaciones del staging.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM shakemap_staging.mi) THEN
        RAISE EXCEPTION 'shakemap_staging.mi esta vacia: no hay contornos que cargar';
    END IF;
    IF EXISTS (SELECT 1 FROM shakemap_staging.mi m
               WHERE NOT EXISTS (SELECT 1 FROM shakemap_staging.info i
                                 WHERE i.source_event_id = m.source_event_id)) THEN
        RAISE EXCEPTION 'Hay contornos sin info.json (version del ShakeMap)';
    END IF;
END
$$;

-- 2. Auditoria de la carga.
INSERT INTO seismic.ingestion_run (source_code, received_events, status, details)
SELECT 'usgs', count(DISTINCT source_event_id), 'running',
       jsonb_build_object('product', 'shakemap', 'layer', 'mi.shp (MMI)',
                          'levels', 'franjas por nivel entero', 'polygons', count(*),
                          'min_mmi_exposure', :min_mmi,
                          'note', 'received_events cuenta sismos con ShakeMap')
FROM shakemap_staging.mi
RETURNING ingestion_run_id AS shakemap_run_id \gset

-- 3. Contornos de cada sismo del modelo.
CREATE TEMP TABLE sm AS
SELECT e.earthquake_event_id, i.shakemap_version, floor(m.paramvalue + 0.001)::int AS mmi,
       ST_MakeValid(ST_SetSRID(m.geom, 4326)) AS geom
FROM shakemap_staging.mi AS m
JOIN shakemap_staging.info AS i USING (source_event_id)
JOIN seismic.earthquake_event AS e
  ON e.source_code = 'usgs' AND e.source_event_id = m.source_event_id
WHERE m.paramvalue >= 1 AND m.paramvalue < 13;

CREATE TEMP TABLE loaded AS
SELECT DISTINCT earthquake_event_id, shakemap_version FROM sm;

DELETE FROM seismic.shakemap_contour AS c
USING loaded AS l
WHERE c.earthquake_event_id = l.earthquake_event_id
  AND c.metric = 'mmi'
  AND c.shakemap_version <> l.shakemap_version;

INSERT INTO seismic.shakemap_contour (earthquake_event_id, metric, contour_value, shakemap_version, geom)
SELECT earthquake_event_id, 'mmi', mmi, shakemap_version,
       ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(geom)), 3))
FROM sm
GROUP BY earthquake_event_id, mmi, shakemap_version
ON CONFLICT ON CONSTRAINT shakemap_contour_unique
DO UPDATE SET geom = EXCLUDED.geom;

-- 4. Poblacion expuesta por nivel (acumulada: franjas de ese nivel o mayores).
DELETE FROM seismic.event_intensity_exposure
WHERE earthquake_event_id IN (SELECT earthquake_event_id FROM loaded);

CREATE TEMP TABLE pieces AS
SELECT c.earthquake_event_id, c.contour_value::int AS mmi, c.shakemap_version,
       ST_Subdivide(c.geom, 128) AS geom
FROM seismic.shakemap_contour AS c
JOIN loaded AS l USING (earthquake_event_id, shakemap_version)
WHERE c.metric = 'mmi' AND c.contour_value >= :min_mmi;
CREATE INDEX ON pieces USING gist (geom);
ANALYZE pieces;

-- Nivel de la franja donde cae cada manzana en cada sismo (max: los bordes compartidos).
CREATE TEMP TABLE block_mmi AS
SELECT p.earthquake_event_id, b.census_block_id, max(p.mmi) AS mmi
FROM pieces AS p
JOIN seismic.census_block AS b ON ST_Covers(p.geom, b.point)
GROUP BY p.earthquake_event_id, b.census_block_id;

INSERT INTO seismic.event_intensity_exposure
    (earthquake_event_id, mmi, shakemap_version, population, population_60_plus, dwellings_adobe, communes)
SELECT lv.earthquake_event_id, lv.mmi, lv.shakemap_version,
       coalesce(sum(b.population), 0),
       coalesce(sum(b.population_60_plus), 0),
       coalesce(sum(b.dwellings_adobe), 0),
       count(DISTINCT b.commune_area_id)
FROM (SELECT DISTINCT earthquake_event_id, mmi, shakemap_version FROM pieces) AS lv
LEFT JOIN block_mmi AS bm
  ON bm.earthquake_event_id = lv.earthquake_event_id AND bm.mmi >= lv.mmi
LEFT JOIN seismic.census_block AS b ON b.census_block_id = bm.census_block_id
GROUP BY lv.earthquake_event_id, lv.mmi, lv.shakemap_version;

-- 5. Verificaciones y cierre de la auditoria.
UPDATE seismic.ingestion_run
SET finished_at = now(),
    status = 'completed',
    inserted_events = (SELECT count(*) FROM loaded),
    details = details || jsonb_build_object(
        'events_loaded', (SELECT count(*) FROM loaded),
        'events_without_model_match', (SELECT count(DISTINCT source_event_id) FROM shakemap_staging.mi m
                                       WHERE NOT EXISTS (SELECT 1 FROM seismic.earthquake_event e
                                                         WHERE e.source_code = 'usgs'
                                                           AND e.source_event_id = m.source_event_id)),
        'contours', (SELECT count(*) FROM seismic.shakemap_contour c JOIN loaded l USING (earthquake_event_id)),
        'invalid_geometries', (SELECT count(*) FROM seismic.shakemap_contour c JOIN loaded l USING (earthquake_event_id)
                               WHERE NOT ST_IsValid(c.geom)),
        'exposure_rows', (SELECT count(*) FROM seismic.event_intensity_exposure x JOIN loaded l USING (earthquake_event_id))
    )
WHERE ingestion_run_id = :shakemap_run_id;

SELECT details FROM seismic.ingestion_run WHERE ingestion_run_id = :shakemap_run_id;

DROP SCHEMA shakemap_staging CASCADE;

COMMIT;
