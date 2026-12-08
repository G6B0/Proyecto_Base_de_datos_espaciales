DROP TABLE IF EXISTS scratch_gi.hex_gi_nr, scratch_gi.hex_count_nr;

CREATE TABLE scratch_gi.hex_count_nr AS
SELECT g.hex_id, g.geom_utm, g.geom, count(e.earthquake_event_id) AS n
FROM scratch_gi.hex_grid g
LEFT JOIN scratch_gi.v_sin_replicas e ON ST_Intersects(g.geom, e.geom)
GROUP BY g.hex_id, g.geom_utm, g.geom;

CREATE TABLE scratch_gi.hex_gi_nr AS
WITH stats AS (
  SELECT count(*) AS nn, avg(n) AS xbar,
         sqrt(avg(n::numeric*n) - avg(n)^2) AS s
  FROM scratch_gi.hex_count_nr
), nb AS (
  SELECT a.hex_id, count(*) AS k, sum(b.n) AS sum_x
  FROM scratch_gi.hex_count_nr a
  JOIN scratch_gi.hex_count_nr b ON ST_DWithin(a.geom_utm, b.geom_utm, 1)
  GROUP BY a.hex_id
)
SELECT c.hex_id, c.n, nb.k, nb.sum_x, c.geom,
       (nb.sum_x - st.xbar*nb.k) /
       (st.s * sqrt((st.nn*nb.k - nb.k^2)/(st.nn-1))) AS z
FROM scratch_gi.hex_count_nr c
JOIN nb USING (hex_id) CROSS JOIN stats st;

CREATE INDEX ON scratch_gi.hex_gi_nr USING gist (geom);

SELECT sum(n) AS sismos_en_grilla, max(n) AS max_por_hexagono,
       count(*) FILTER (WHERE n = 0) AS hexagonos_vacios
FROM scratch_gi.hex_count_nr;