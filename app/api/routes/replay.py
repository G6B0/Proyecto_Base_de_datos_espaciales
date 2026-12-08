"""Modo Replay: todos los sismos únicos desde 1906 con su fecha, y los grandes terremotos.

Los sismos van en columnas (lon, lat, mw, t) en vez de GeoJSON: son unos 61.000
y así la respuesta pesa la mitad. t es el año decimal exacto (año + fracción
transcurrida de ese año en UTC), para que floor(t) sea el año calendario.
"""

from __future__ import annotations

from functools import lru_cache

from fastapi import APIRouter, Response

from ..db import fetch_one

router = APIRouter()

# Los diez grandes terremotos del diseño (docs/design/02_replay.html). Cada uno
# se busca en la base como el sismo de mayor Mw de ese día (UTC) o el siguiente.
BIG = [
    ("Valparaíso", "1906-08-17", None),
    ("Vallenar", "1922-11-11", None),
    ("Chillán", "1939-01-25", None),
    ("Illapel", "1943-04-06", None),
    ("Valdivia", "1960-05-22", "El mayor terremoto registrado en el mundo."),
    ("Valparaíso", "1985-03-03", None),
    ("Antofagasta", "1995-07-30", None),
    ("Maule", "2010-02-27", None),
    ("Iquique", "2014-04-01", None),
    ("Illapel", "2015-09-16", None),
]


@lru_cache(maxsize=1)
def _replay() -> str:
    # Una fila de VALUES por terremoto: (orden, día, nombre, nota), siempre como parámetros.
    values = ", ".join(["(%s, %s::date, %s::text, %s::text)"] * len(BIG))
    params = [x for i, (name, day, note) in enumerate(BIG) for x in (i, day, name, note)]
    row = fetch_one(f"""
        WITH ev AS (
            SELECT e.geom, e.mw_homogenized AS mw, e.occurred_at,
                   extract(year FROM e.occurred_at)
                   + extract(epoch FROM e.occurred_at - date_trunc('year', e.occurred_at))
                     / extract(epoch FROM date_trunc('year', e.occurred_at) + interval '1 year' - date_trunc('year', e.occurred_at))
                   AS t
            FROM seismic.v_event_location_unique AS e
            WHERE e.occurred_at >= '1906-01-01'
        ),
        big(ord, day, name, note) AS (VALUES {values})
        SELECT json_build_object(
            'lon', (SELECT json_agg(round(ST_X(geom)::numeric, 3) ORDER BY t) FROM ev),
            'lat', (SELECT json_agg(round(ST_Y(geom)::numeric, 3) ORDER BY t) FROM ev),
            'mw', (SELECT json_agg(round(mw, 1) ORDER BY t) FROM ev),
            't', (SELECT json_agg(round(t::numeric, 5) ORDER BY t) FROM ev),
            'big', (SELECT json_agg(json_build_object(
                        'id', e.earthquake_event_id, 'name', big.name, 'note', big.note,
                        'at', e.occurred_at, 'mw', round(e.mw_homogenized, 1), 'depth_km', round(e.depth_km),
                        'lon', round(ST_X(e.geom)::numeric, 3), 'lat', round(ST_Y(e.geom)::numeric, 3),
                        'commune', e.commune_name, 'region', e.region_name,
                        'offshore', e.assignment_method = 'nearest', 'km', round(e.distance_km)) ORDER BY big.ord)
                    FROM big
                    CROSS JOIN LATERAL (
                        SELECT * FROM seismic.v_event_location_unique AS e
                        WHERE e.occurred_at >= big.day AND e.occurred_at < big.day + 2
                        ORDER BY e.mw_homogenized DESC NULLS LAST LIMIT 1
                    ) AS e)
        )::text AS replay
    """, params)
    return row["replay"]


@router.get("/api/replay")
def replay():
    return Response(content=_replay(), media_type="application/json")
