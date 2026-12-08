"""Zonas calientes Getis-Ord Gi* (db/hotspots_gi.sql) para la capa del modo Explorar.

Solo se envían los hexágonos significativos (unos 200 a 400 de los 1.998):
los demás no se dibujan. Los resultados son estáticos hasta que se vuelva a
correr el script, así que se guardan en memoria.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, Response

from ..db import fetch_one

router = APIRouter()


@lru_cache(maxsize=2)
def _hotspots_geojson(catalog: str) -> str:
    row = fetch_one("""
        WITH cat AS (
            SELECT * FROM seismic.hotspot_gi WHERE catalog = %(catalog)s
        )
        SELECT json_build_object(
            'type', 'FeatureCollection',
            'summary', (SELECT json_build_object(
                'hexagons', count(*),
                'side_km', (SELECT max(side_km) FROM seismic.hex_cell),
                'events', sum(events),
                'hot_90', count(*) FILTER (WHERE class LIKE 'caliente%%'),
                'hot_95', count(*) FILTER (WHERE class IN ('caliente_95', 'caliente_99')),
                'hot_99', count(*) FILTER (WHERE class = 'caliente_99'),
                'hot_fdr', count(*) FILTER (WHERE z > 0 AND fdr),
                'hot_bonferroni', count(*) FILTER (WHERE z > 0 AND bonferroni),
                'cold', count(*) FILTER (WHERE class LIKE 'fria%%'),
                'stddev', round(stddev_pop(events), 1)) FROM cat),
            'features', coalesce((SELECT json_agg(json_build_object(
                'type', 'Feature',
                'id', cat.hex_id,
                'properties', json_build_object(
                    'events', cat.events, 'neighbor_events', cat.neighbor_events,
                    'z', cat.z, 'p', cat.p_value, 'class', cat.class,
                    'bonferroni', cat.bonferroni, 'fdr', cat.fdr),
                'geometry', ST_AsGeoJSON(hex.geom, 4)::json
            ) ORDER BY cat.z)
            FROM cat JOIN seismic.hex_cell AS hex USING (hex_id)
            WHERE cat.class <> 'no_significativo'), '[]'::json)
        )::text AS geojson
    """, {"catalog": catalog})
    return row["geojson"]


@router.get("/api/hotspots")
def hotspots(catalog: Literal["completo", "sin_replicas"] = "sin_replicas"):
    """Hexágonos significativos de Gi* y el resumen del catálogo."""
    return Response(content=_hotspots_geojson(catalog), media_type="application/geo+json")
