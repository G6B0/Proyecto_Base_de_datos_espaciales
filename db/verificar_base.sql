WITH checks(orden, chequeo, obtenido, esperado, regla) AS (
  VALUES
  (1,  'Tablas en esquema seismic',
       (SELECT count(*) FROM information_schema.tables WHERE table_schema='seismic' AND table_type='BASE TABLE'), 21, 'ge'),
  (2,  'Sismos CSN',
       (SELECT count(*) FROM seismic.earthquake_event WHERE source_code='csn'), 59345, 'ge'),
  (3,  'Sismos USGS',
       (SELECT count(*) FROM seismic.earthquake_event WHERE source_code='usgs'), 31007, 'ge'),
  (4,  'Geometrias nulas o invalidas (sismos)',
       (SELECT count(*) FROM seismic.earthquake_event WHERE geom IS NULL OR NOT ST_IsValid(geom)), 0, 'eq'),
  (5,  'SRID distinto de 4326 (sismos)',
       (SELECT count(*) FROM seismic.earthquake_event WHERE ST_SRID(geom) <> 4326), 0, 'eq'),
  (6,  'Duplicados fuente + id',
       (SELECT count(*) FROM (SELECT 1 FROM seismic.earthquake_event GROUP BY source_code, source_event_id HAVING count(*)>1) d), 0, 'eq'),
  (7,  'DPA: regiones',
       (SELECT count(*) FROM seismic.administrative_area WHERE level='region'), 16, 'eq'),
  (8,  'DPA: provincias',
       (SELECT count(*) FROM seismic.administrative_area WHERE level='province'), 56, 'eq'),
  (9,  'DPA: comunas',
       (SELECT count(*) FROM seismic.administrative_area WHERE level='commune'), 345, 'eq'),
  (10, 'DPA: geometrias invalidas',
       (SELECT count(*) FROM seismic.administrative_area WHERE NOT ST_IsValid(geom)), 0, 'eq'),
  (11, 'Censo: zonas urbanas',
       (SELECT count(*) FROM seismic.urban_area), 592, 'eq'),
  (12, 'Censo: manzanas',
       (SELECT count(*) FROM seismic.census_block), 216341, 'eq'),
  (13, 'Sismos con zona urbana asignada',
       (SELECT count(*) FROM seismic.event_urban_area),
       (SELECT count(*) FROM seismic.earthquake_event), 'eq'),
  (14, 'Filas de exposicion poblacional (Mw>=5)',
       (SELECT count(*) FROM seismic.event_population_exposure), 1, 'ge'),
  (15, 'Resumenes de impacto USGS',
       (SELECT count(*) FROM seismic.event_impact_summary), 5321, 'ge'),
  (16, 'Sismos con ShakeMap',
       (SELECT count(*) FROM seismic.event_impact_summary WHERE has_shakemap), 1165, 'ge'),
  (17, 'Pares CSN-USGS (event_match)',
       (SELECT count(*) FROM seismic.event_match), 29219, 'ge'),
  (18, 'Sismos unicos (v_event_location_unique)',
       (SELECT count(*) FROM seismic.v_event_location_unique), 61133, 'ge')
)
SELECT orden, chequeo, obtenido, esperado,
       CASE WHEN (regla='eq' AND obtenido = esperado)
              OR (regla='ge' AND obtenido >= esperado)
            THEN 'OK' ELSE 'REVISAR' END AS estado
FROM checks
ORDER BY orden;
