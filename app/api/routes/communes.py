"""Modo Mi comuna: lista para el buscador y ficha de una comuna.

La ficha es la versión con parámetros de las consultas 3, 14 y 15 de
db/queries.sql, más el cruce con las zonas calientes Gi* (sin réplicas).
"""

from __future__ import annotations

from functools import lru_cache

from fastapi import APIRouter, HTTPException, Response

from ..db import fetch_all, fetch_one

router = APIRouter()


@lru_cache(maxsize=1)
def _communes() -> list[dict]:
    return fetch_all("""
        SELECT commune.official_code AS code, commune.name, region.name AS region
        FROM seismic.administrative_area AS commune
        LEFT JOIN seismic.administrative_area AS province ON province.administrative_area_id = commune.parent_area_id
        LEFT JOIN seismic.administrative_area AS region ON region.administrative_area_id = province.parent_area_id
        WHERE commune.level = 'commune'
        ORDER BY commune.name
    """)


@router.get("/api/communes")
def communes():
    """Las 345 comunas con su región (el buscador filtra en el navegador)."""
    return _communes()


# Notas de rendimiento:
# - El cruce con los hexágonos usa el polígono original: con ST_Simplify en la
#   condición del JOIN se simplificaba una vez por hexágono candidato (5,6 s en
#   Natales, 2,3 millones de vértices); así tarda 0,8 s y es exacto.
# - Últimos 3 meses: la ventana termina en el sismo CSN más reciente cargado,
#   igual que la consulta 15.
COMMUNE_SQL = """
WITH c AS (
    SELECT a.administrative_area_id AS id, a.official_code AS code, a.name, a.official_area_km2 AS area_km2,
           a.geom, region.name AS region_name
    FROM seismic.administrative_area AS a
    LEFT JOIN seismic.administrative_area AS province ON province.administrative_area_id = a.parent_area_id
    LEFT JOIN seismic.administrative_area AS region ON region.administrative_area_id = province.parent_area_id
    WHERE a.level = 'commune' AND a.official_code = %(code)s
),
ev AS (
    SELECT e.* FROM seismic.v_event_location_unique AS e
    WHERE e.commune_code = %(code)s AND e.assignment_method = 'covers'
),
bounds AS (
    SELECT max(occurred_at) AS hasta, max(occurred_at) - interval '3 months' AS desde
    FROM seismic.earthquake_event WHERE source_code = 'csn'
),
recent AS (
    SELECT ev.* FROM ev, bounds WHERE ev.occurred_at > bounds.desde AND ev.occurred_at <= bounds.hasta
),
under_city AS (
    SELECT ev.occurred_at, ev.mw_homogenized AS mw, urban.name AS urban_name
    FROM ev
    JOIN seismic.event_urban_area AS link
      ON link.earthquake_event_id = ev.earthquake_event_id AND link.epicentral_distance_km = 0
    JOIN seismic.urban_area AS urban USING (urban_area_id)
    WHERE ev.mw_homogenized >= 5
),
hex AS (
    SELECT gi.z, gi.class
    FROM c
    JOIN seismic.hex_cell AS h ON ST_Intersects(h.geom, c.geom)
    JOIN seismic.hotspot_gi AS gi ON gi.hex_id = h.hex_id AND gi.catalog = 'sin_replicas'
)
SELECT json_build_object(
    'code', c.code, 'name', c.name, 'region', c.region_name, 'area_km2', round(c.area_km2, 1),
    'bbox', json_build_array(ST_XMin(c.geom), ST_YMin(c.geom), ST_XMax(c.geom), ST_YMax(c.geom)),
    -- Tolerancia según el tamaño: Natales (fiordos) pesaba 1,5 MB con 0,004 fija.
    'outline', ST_AsGeoJSON(ST_Simplify(c.geom, greatest(0.002,
        (ST_XMax(c.geom) - ST_XMin(c.geom) + ST_YMax(c.geom) - ST_YMin(c.geom)) / 600), true), 4)::json,
    'urban', (SELECT json_build_object(
                  'km2', round(sum(u.area_km2), 1), 'population', sum(u.population), 'count', count(*),
                  'geojson', json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
                      'type', 'Feature', 'properties', json_build_object('name', u.name, 'population', u.population),
                      'geometry', ST_AsGeoJSON(ST_Simplify(u.geom, 0.0005, true), 5)::json)), '[]'::json)))
              FROM seismic.urban_area AS u WHERE u.commune_area_id = c.id),
    'mw5', (SELECT json_build_object('count', count(*), 'avg_depth_km', round(avg(depth_km)))
            FROM ev WHERE mw_homogenized >= 5),
    'largest', (SELECT json_build_object('id', earthquake_event_id, 'mw', mw_homogenized, 'at', occurred_at, 'depth_km', round(depth_km))
                FROM ev WHERE mw_homogenized IS NOT NULL ORDER BY mw_homogenized DESC, occurred_at LIMIT 1),
    'under_city', (SELECT json_build_object('count', count(*),
                       'largest', (SELECT json_build_object('mw', mw, 'at', occurred_at, 'urban', urban_name)
                                   FROM under_city ORDER BY mw DESC LIMIT 1)) FROM under_city),
    'recent', (SELECT json_build_object(
                   'from', b.desde, 'to', b.hasta, 'count', (SELECT count(*) FROM recent),
                   'avg_depth_km', (SELECT round(avg(depth_km)) FROM recent),
                   'months', (SELECT json_agg(json_build_object(
                                  'month', to_char(m, 'YYYY-MM'),
                                  'events', (SELECT count(*) FROM recent
                                             WHERE date_trunc('month', recent.occurred_at AT TIME ZONE 'UTC') = m),
                                  'partial', (m = date_trunc('month', b.desde AT TIME ZONE 'UTC') AND b.desde AT TIME ZONE 'UTC' > m)
                                             OR m = date_trunc('month', b.hasta AT TIME ZONE 'UTC')) ORDER BY m)
                              FROM generate_series(date_trunc('month', b.desde AT TIME ZONE 'UTC'),
                                                   date_trunc('month', b.hasta AT TIME ZONE 'UTC'), interval '1 month') AS m))
               FROM bounds AS b),
    'decades', (SELECT json_agg(json_build_object('decade', d, 'events',
                    (SELECT count(*) FROM ev WHERE mw_homogenized >= 4
                       AND occurred_at >= make_date(d, 1, 1) AND occurred_at < make_date(d + 10, 1, 1))) ORDER BY d)
                FROM generate_series(1960, 2020, 10) AS d),
    'gi', (SELECT json_build_object('hexagons', count(*),
                                    'hot_95', count(*) FILTER (WHERE class IN ('caliente_95', 'caliente_99')),
                                    'max_z', max(z), 'max_class', (SELECT class FROM hex ORDER BY z DESC LIMIT 1))
           FROM hex),
    'events', json_build_object('type', 'FeatureCollection', 'features', coalesce((
        SELECT json_agg(json_build_object(
            'type', 'Feature', 'id', ev.earthquake_event_id,
            'properties', json_build_object('mw', ev.mw_homogenized, 'd', ev.depth_km),
            'geometry', ST_AsGeoJSON(ev.geom, 4)::json) ORDER BY ev.mw_homogenized NULLS FIRST)
        FROM ev), '[]'::json))
)::text AS ficha
FROM c
"""


@lru_cache(maxsize=32)
def _commune(code: str) -> str | None:
    row = fetch_one(COMMUNE_SQL, {"code": code})
    return row["ficha"] if row else None


@router.get("/api/communes/{code}")
def commune(code: str):
    """Ficha de una comuna (código DPA de 5 dígitos), con sus sismos y su ciudad."""
    if not (len(code) == 5 and code.isdigit()):
        raise HTTPException(400, "El código de comuna tiene 5 dígitos (por ejemplo 02201)")
    ficha = _commune(code)
    if ficha is None:
        raise HTTPException(404, "Comuna no encontrada")
    return Response(content=ficha, media_type="application/json")
