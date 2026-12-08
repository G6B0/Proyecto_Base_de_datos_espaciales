CREATE SCHEMA IF NOT EXISTS scratch_gi;
DROP TABLE IF EXISTS scratch_gi.hex_gi, scratch_gi.hex_count, scratch_gi.hex_grid;
DROP TABLE IF EXISTS hex_reg;

-- 1. Regiones recortadas al rectangulo continental, en metros (UTM 19S)
CREATE TEMP TABLE hex_reg AS
SELECT ST_Transform(
         ST_ClipByBox2D(ST_SimplifyPreserveTopology(geom, 0.1),
                        ST_MakeEnvelope(-77,-57,-65,-16,4326)), 32719) AS g
FROM seismic.administrative_area WHERE level = 'region';
CREATE INDEX ON hex_reg USING gist (g);

-- 2. Grilla de hexagonos de 25 km a 200 km o menos de las regiones
CREATE TABLE scratch_gi.hex_grid AS
WITH rect AS (SELECT ST_Transform(ST_MakeEnvelope(-77,-57,-65,-16,4326), 32719) AS r)
SELECT row_number() OVER () AS hex_id, h.geom AS geom_utm,
       ST_Transform(h.geom,4326) AS geom
FROM rect, LATERAL ST_HexagonGrid(25000, rect.r) AS h
WHERE EXISTS (SELECT 1 FROM hex_reg r WHERE ST_DWithin(r.g, h.geom, 200000));
CREATE INDEX ON scratch_gi.hex_grid USING gist (geom_utm);
CREATE INDEX ON scratch_gi.hex_grid USING gist (geom);

-- 3. Sismos Mw>=4 desde 1960 por hexagono (catalogo completo, sin duplicados)
CREATE TABLE scratch_gi.hex_count AS
SELECT g.hex_id, g.geom_utm, g.geom, count(e.earthquake_event_id) AS n
FROM scratch_gi.hex_grid g
LEFT JOIN seismic.v_event_location_unique e
       ON e.mw_homogenized >= 4 AND e.occurred_at >= '1960-01-01'
      AND ST_Intersects(g.geom, e.geom)
GROUP BY g.hex_id, g.geom_utm, g.geom;

-- 4. Getis-Ord Gi* (vecinos que se tocan + el propio)
CREATE TABLE scratch_gi.hex_gi AS
WITH stats AS (
  SELECT count(*) AS nn, avg(n) AS xbar,
         sqrt(avg(n::numeric*n) - avg(n)^2) AS s
  FROM scratch_gi.hex_count
), nb AS (
  SELECT a.hex_id, count(*) AS k, sum(b.n) AS sum_x
  FROM scratch_gi.hex_count a
  JOIN scratch_gi.hex_count b ON ST_DWithin(a.geom_utm, b.geom_utm, 1)
  GROUP BY a.hex_id
)
SELECT c.hex_id, c.n, nb.k, nb.sum_x, c.geom,
       (nb.sum_x - st.xbar*nb.k) /
       (st.s * sqrt((st.nn*nb.k - nb.k^2)/(st.nn-1))) AS z
FROM scratch_gi.hex_count c
JOIN nb USING (hex_id) CROSS JOIN stats st;
CREATE INDEX ON scratch_gi.hex_gi USING gist (geom);