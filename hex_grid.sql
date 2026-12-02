DROP TABLE IF EXISTS hex_reg;
DROP TABLE IF EXISTS hex_grid;

CREATE TEMP TABLE hex_reg AS
SELECT ST_Transform(
         ST_ClipByBox2D(
           ST_SimplifyPreserveTopology(geom, 0.1),
           ST_MakeEnvelope(-77,-57,-65,-16,4326)),
         32719) AS g
FROM seismic.administrative_area
WHERE level = 'region';

CREATE INDEX ON hex_reg USING gist (g);

CREATE TEMP TABLE hex_grid AS
WITH rect AS (
  SELECT ST_Transform(ST_MakeEnvelope(-77,-57,-65,-16,4326), 32719) AS r
)
SELECT row_number() OVER () AS hex_id,
       h.geom                    AS geom_utm,
       ST_Transform(h.geom,4326) AS geom
FROM rect, LATERAL ST_HexagonGrid(25000, rect.r) AS h
WHERE EXISTS (SELECT 1 FROM hex_reg r WHERE ST_DWithin(r.g, h.geom, 200000));

CREATE INDEX ON hex_grid USING gist (geom_utm);
CREATE INDEX ON hex_grid USING gist (geom);
ANALYZE hex_grid;

SELECT count(*) AS hexagonos FROM hex_grid;
