"""Modo Placa 3D: profundidad de los sismos, vista bajo tierra y cortes oeste-este.

Mismo recorte que el diseño (scripts/render_ui_modes.py, render_plate): sismos con
profundidad desde 1960, entre 17° y 45° S y entre 76,5° y 63,5° O.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from fastapi import APIRouter

from ..db import fetch_one

router = APIRouter()

BOX = """
    e.depth_km > 0
    AND e.occurred_at >= '1960-01-01'
    AND ST_X(e.geom) BETWEEN -76.5 AND -63.5
"""

# Franjas del diseño: (latitud sur, latitud norte, nombre, ciudad de referencia, su longitud).
BANDS = {
    "norte": (-24.0, -20.0, "Norte", "Calama", -68.93),
    "centro": (-35.0, -32.0, "Centro", "Santiago", -70.65),
    "sur": (-39.0, -36.0, "Sur", "Temuco", -72.59),
}


@router.get("/api/plate")
def plate_summary():
    return _summary()


@lru_cache(maxsize=1)
def _summary():
    return fetch_one(f"""
        SELECT count(*) AS events,
               count(*) FILTER (WHERE e.depth_km < 70) AS shallow,
               count(*) FILTER (WHERE e.depth_km >= 70 AND e.depth_km <= 300) AS intermediate,
               count(*) FILTER (WHERE e.depth_km > 300) AS deep,
               max(e.depth_km)::float AS max_depth_km
        FROM seismic.v_event_location_unique AS e
        WHERE {BOX} AND ST_Y(e.geom) BETWEEN -45 AND -17
    """)


@router.get("/api/plate/points")
def plate_points():
    return _points()


@lru_cache(maxsize=1)
def _points():
    """Todos los sismos del recorte en columnas, para la vista 3D bajo tierra.

    Ordenados del más profundo al más superficial: la vista los dibuja en ese orden,
    así los cercanos a la superficie (más cerca de la cámara) quedan encima.
    """
    row = fetch_one(f"""
        WITH ev AS (
            SELECT ST_X(e.geom) AS lon, ST_Y(e.geom) AS lat, e.depth_km::float AS depth,
                   e.mw_homogenized::float AS mw
            FROM seismic.v_event_location_unique AS e
            WHERE {BOX} AND ST_Y(e.geom) BETWEEN -45 AND -17
        )
        SELECT json_build_object(
            'count', count(*),
            'lon', json_agg(round(lon::numeric, 3) ORDER BY depth DESC),
            'lat', json_agg(round(lat::numeric, 3) ORDER BY depth DESC),
            'depth', json_agg(round(depth::numeric, 1) ORDER BY depth DESC),
            'mw', json_agg(round(mw::numeric, 1) ORDER BY depth DESC)
        ) AS data
        FROM ev
    """)
    return row["data"]


@router.get("/api/plate/outline")
def plate_outline():
    return _outline()


@lru_cache(maxsize=1)
def _outline():
    """Límites de las regiones como líneas, simplificados (~1 km) y recortados a la vista 3D."""
    row = fetch_one("""
        WITH b AS (
            SELECT ST_ClipByBox2D(ST_Simplify(ST_Boundary(a.geom), 0.01),
                                  ST_MakeEnvelope(-80, -47, -60, -15, 4326)) AS g
            FROM seismic.administrative_area AS a
            WHERE a.level = 'region'
        ),
        lines AS (
            SELECT (ST_Dump(g)).geom AS g FROM b WHERE NOT ST_IsEmpty(g)
        )
        SELECT json_agg(ST_AsGeoJSON(g, 3)::json -> 'coordinates') AS data
        FROM lines
        WHERE ST_GeometryType(g) = 'ST_LineString' AND ST_NPoints(g) >= 2
    """)
    return {"lines": row["data"] or []}


@router.get("/api/plate/section")
def plate_section(band: Literal["norte", "centro", "sur"] = "norte"):
    return _section(band)


@lru_cache(maxsize=3)
def _section(band: str):
    south, north, name, city, city_lon = BANDS[band]
    mid = (south + north) / 2
    # La costa y la frontera salen de cruzar la línea oeste-este del centro de la franja
    # con las regiones de la DPA (solo el continente: entre 76° y 66° O). La distancia
    # de cada sismo se mide en esa misma latitud, desde la costa, sobre el elipsoide.
    row = fetch_one(f"""
        WITH line AS (
            SELECT ST_SetSRID(ST_MakeLine(ST_MakePoint(-76, %(mid)s::float8), ST_MakePoint(-66, %(mid)s::float8)), 4326) AS g
        ),
        land AS (
            SELECT min(ST_XMin(x.g)) AS coast, max(ST_XMax(x.g)) AS border
            FROM line,
                 LATERAL (SELECT ST_Intersection(a.geom, line.g) AS g
                          FROM seismic.administrative_area AS a
                          WHERE a.level = 'region' AND ST_Intersects(a.geom, line.g)) AS x
        ),
        ev AS (
            SELECT ST_X(e.geom) AS lon, e.depth_km::float AS depth, e.mw_homogenized::float AS mw,
                   extract(year FROM e.occurred_at)::int AS year
            FROM seismic.v_event_location_unique AS e
            WHERE {BOX} AND ST_Y(e.geom) BETWEEN %(south)s::float8 AND %(north)s::float8
        ),
        pts AS (
            SELECT ev.*,
                   sign(ev.lon - land.coast)
                   * ST_Distance(ST_MakePoint(land.coast, %(mid)s::float8)::geography,
                                 ST_MakePoint(ev.lon, %(mid)s::float8)::geography) / 1000 AS x
            FROM ev, land
        )
        SELECT json_build_object(
            'band', %(band)s::text, 'name', %(name)s::text, 'south', %(south)s::float8, 'north', %(north)s::float8,
            'coast_lon', round(land.coast::numeric, 3), 'border_lon', round(land.border::numeric, 3),
            'border_km', round((ST_Distance(ST_MakePoint(land.coast, %(mid)s::float8)::geography,
                                            ST_MakePoint(land.border, %(mid)s::float8)::geography) / 1000)::numeric),
            'city', %(city)s::text,
            'city_km', round((sign(%(city_lon)s::float8 - land.coast)
                              * ST_Distance(ST_MakePoint(land.coast, %(mid)s::float8)::geography,
                                            ST_MakePoint(%(city_lon)s::float8, %(mid)s::float8)::geography) / 1000)::numeric),
            'count', (SELECT count(*) FROM pts),
            'max_depth_km', (SELECT max(depth) FROM pts),
            -- Columnas ordenadas por profundidad: los más profundos se dibujan encima.
            'x', (SELECT json_agg(round(x::numeric, 1) ORDER BY depth) FROM pts),
            'depth', (SELECT json_agg(round(depth::numeric, 1) ORDER BY depth) FROM pts),
            'mw', (SELECT json_agg(round(mw::numeric, 1) ORDER BY depth) FROM pts),
            'year', (SELECT json_agg(year ORDER BY depth) FROM pts)
        ) AS data
        FROM land
    """, {"mid": mid, "south": south, "north": north, "band": band, "name": name,
          "city": city, "city_lon": city_lon})
    return row["data"]
