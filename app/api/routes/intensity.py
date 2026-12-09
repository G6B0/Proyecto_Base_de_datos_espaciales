"""Intensidad ShakeMap de un sismo (modo Anatomía): franjas MMI y población expuesta.

Datos: seismic.shakemap_contour (una franja por nivel MMI entero, de
db/load_shakemaps.sql), seismic.event_intensity_exposure (población con MMI >= k)
y seismic.event_population_exposure (anillos de 25, 50 y 100 km, para comparar).
El ShakeMap pertenece al registro de USGS: si el sismo es del CSN, se usa su par
de event_match.
"""

from __future__ import annotations

from functools import lru_cache

from fastapi import APIRouter

from ..db import fetch_all, fetch_one

router = APIRouter()


@router.get("/api/intensity/{event_id}")
def intensity(event_id: int):
    return _intensity(event_id)


@lru_cache(maxsize=64)
def _intensity(event_id: int) -> dict:
    head = fetch_one("""
        SELECT coalesce(pair.usgs_event_id, e.earthquake_event_id) AS usgs_id
        FROM seismic.earthquake_event AS e
        LEFT JOIN seismic.event_match AS pair ON pair.csn_event_id = e.earthquake_event_id
        WHERE e.earthquake_event_id = %(id)s
    """, {"id": event_id})
    if not head:
        return {"available": False}
    usgs_id = head["usgs_id"]
    # Franjas simplificadas a ~1 km (la grilla del ShakeMap es de ~1,8 km).
    bands = fetch_all("""
        SELECT contour_value::int AS mmi, shakemap_version,
               ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.01), 3)::json AS geometry
        FROM seismic.shakemap_contour
        WHERE earthquake_event_id = %(id)s AND metric = 'mmi'
        ORDER BY contour_value
    """, {"id": usgs_id})
    if not bands:
        return {"available": False}
    exposure = fetch_all("""
        SELECT mmi, population, population_60_plus, dwellings_adobe, communes
        FROM seismic.event_intensity_exposure
        WHERE earthquake_event_id = %(id)s
        ORDER BY mmi
    """, {"id": usgs_id})
    rings = fetch_one("""
        SELECT population_25km, population_50km, population_100km
        FROM seismic.event_population_exposure
        WHERE earthquake_event_id = %(id)s
    """, {"id": event_id}) or fetch_one("""
        SELECT population_25km, population_50km, population_100km
        FROM seismic.event_population_exposure
        WHERE earthquake_event_id = %(id)s
    """, {"id": usgs_id})
    # Comunas con más población en MMI >= VI (trozos de ST_Subdivide para usar el índice).
    communes = fetch_all("""
        WITH pieces AS (
            SELECT ST_Subdivide(geom, 128) AS geom
            FROM seismic.shakemap_contour
            WHERE earthquake_event_id = %(id)s AND metric = 'mmi' AND contour_value >= 6
        ),
        blocks AS (
            SELECT DISTINCT b.census_block_id, b.commune_area_id, b.population
            FROM pieces AS p
            JOIN seismic.census_block AS b ON ST_Covers(p.geom, b.point)
        )
        SELECT a.name, sum(blocks.population)::bigint AS population
        FROM blocks
        JOIN seismic.administrative_area AS a ON a.administrative_area_id = blocks.commune_area_id
        GROUP BY a.name
        ORDER BY population DESC
        LIMIT 5
    """, {"id": usgs_id})
    return {
        "available": True,
        "shakemap_version": bands[0]["shakemap_version"],
        "bands": {
            "type": "FeatureCollection",
            "features": [{"type": "Feature", "properties": {"mmi": b["mmi"]}, "geometry": b["geometry"]}
                         for b in bands],
        },
        "exposure": exposure,
        "rings": rings,
        "top_communes": communes,
    }
