// Mapa base propio (sin servicios externos): océano, países vecinos, regiones
// de la DPA desde PostGIS y sismos como teselas vectoriales generadas con ST_AsMVT.

const CHILE_BOUNDS = [[-76.5, -56.5], [-66.0, -17.0]];
const PADDING = { top: 96, bottom: 136, left: 380, right: 380 };

// Rampa de magnitud y tamaños del sistema de diseño (igual que scripts/render_ui_basemap.py).
const MW = ['coalesce', ['get', 'mw'], 3];
export const MW_COLOR = ['interpolate', ['linear'], MW,
  3, '#3b1c4a', 4, '#8a2be2', 5, '#c2185b', 5.6, '#f4511e',
  6.5, '#ffa726', 7.5, '#ffe082', 8.5, '#fffde7', 9.6, '#ffffff'];
// radio base (px) = 0,6 + 0,18 * (Mw - 3)^2   -> Mw 5: 1,3 · Mw 8: 5,1
const BASE_RADIUS = ['+', 0.6, ['*', 0.18, ['^', ['-', ['max', MW, 3], 3], 2]]];
// MapLibre solo acepta ['zoom'] en el nivel superior: cada factor va dentro de la interpolación.
// k puede ser un número o una expresión (Replay agranda los sismos del último año).
const times = (a, k) => (typeof k === 'number' ? a * k : ['*', a, k]);
const radius = (k) => ['interpolate', ['linear'], ['zoom'],
  3, ['*', BASE_RADIUS, times(1.0, k)], 6, ['*', BASE_RADIUS, times(2.0, k)], 9, ['*', BASE_RADIUS, times(3.5, k)]];
const RADIUS = radius(1);
export const OPACITY = ['step', MW, 0.25, 4, 0.45, 5, 0.7, 6, 0.92];
export { radius };
// Zonas calientes Gi*: rampa secuencial de un solo tono (blanco sobre el mapa
// oscuro) para que los sismos conserven su color.
export const GI_OPACITY = { caliente_90: 0.12, caliente_95: 0.24, caliente_99: 0.4 };
// Profundidad (modo Mi comuna), del diseño: celeste superficial → violeta profundo.
export const DEPTH_STOPS = [[0, '#7dd3fc'], [70, '#38bdf8'], [150, '#6366f1'], [300, '#a855f7']];
const DEPTH_COLOR = ['interpolate', ['linear'], ['coalesce', ['get', 'd'], 0], ...DEPTH_STOPS.flat()];
const EMPTY = { type: 'FeatureCollection', features: [] };

export function eventTilesUrl(filters = {}) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== null && v !== undefined && v !== ''));
  const query = params.toString();
  return `${location.origin}/tiles/events/{z}/{x}/{y}.pbf${query ? `?${query}` : ''}`;
}

export function createMap() {
  const map = new maplibregl.Map({
    container: 'map',
    attributionControl: false,
    renderWorldCopies: false,
    bounds: CHILE_BOUNDS,
    fitBoundsOptions: { padding: PADDING },
    minZoom: 2.5,
    maxZoom: 12,
    style: {
      version: 8,
      sources: {
        paises: { type: 'geojson', data: '/data/paises.geojson' },
        regiones: { type: 'geojson', data: '/api/areas?level=region' },
        events: { type: 'vector', tiles: [eventTilesUrl()], minzoom: 0, maxzoom: 10 },
        selected: { type: 'geojson', data: EMPTY },
        // Zonas calientes Gi* (js/hotspots.js): solo los hexágonos significativos.
        gi: { type: 'geojson', data: EMPTY },
        // Modo Mi comuna: contorno, zonas urbanas y sismos de la comuna.
        'com-outline': { type: 'geojson', data: EMPTY },
        'com-urban': { type: 'geojson', data: EMPTY },
        'com-events': { type: 'geojson', data: EMPTY },
        // Modo Replay: todos los sismos desde 1906 (t = año decimal) y las ondas de los Mw >= 7.
        replay: { type: 'geojson', data: EMPTY },
        'replay-recent': { type: 'geojson', data: EMPTY },
        'replay-waves': { type: 'geojson', data: EMPTY },
        // Modo Placa 3D: sismos con profundidad desde 1960 (teselas) y la franja del corte.
        plate: { type: 'vector', tiles: [eventTilesUrl({ year_min: 1960, depth_min: 0.1 })], minzoom: 0, maxzoom: 10 },
        'plate-band': { type: 'geojson', data: EMPTY },
        // Modo Anatomía: miembros de la secuencia, ventana de Gardner-Knopoff y elipse.
        'seq-events': { type: 'geojson', data: EMPTY },
        'seq-window': { type: 'geojson', data: EMPTY },
        'seq-ellipse': { type: 'geojson', data: EMPTY },
      },
      layers: [
        { id: 'ocean', type: 'background', paint: { 'background-color': '#030405' } },
        { id: 'paises-fill', type: 'fill', source: 'paises', paint: { 'fill-color': '#0b0d10' } },
        { id: 'paises-line', type: 'line', source: 'paises', paint: { 'line-color': 'rgba(255,255,255,0.08)', 'line-width': 0.6 } },
        { id: 'regiones-fill', type: 'fill', source: 'regiones', paint: { 'fill-color': '#111419' } },
        { id: 'regiones-line', type: 'line', source: 'regiones', paint: { 'line-color': 'rgba(255,255,255,0.18)', 'line-width': 0.6 } },
        {
          id: 'gi-fill', type: 'fill', source: 'gi',
          paint: {
            'fill-color': '#ffffff',
            'fill-opacity': ['match', ['get', 'class'],
              'caliente_99', GI_OPACITY.caliente_99, 'caliente_95', GI_OPACITY.caliente_95, 'caliente_90', GI_OPACITY.caliente_90, 0.06],
          },
        },
        {
          id: 'gi-line', type: 'line', source: 'gi',
          paint: {
            'line-color': '#ffffff',
            'line-opacity': ['case', ['get', 'bonferroni'], 0.85, 0.18],
            'line-width': ['case', ['get', 'bonferroni'], 1.2, 0.5],
          },
        },
        {
          id: 'events-halo', type: 'circle', source: 'events', 'source-layer': 'events',
          filter: ['>=', MW, 7.5],
          paint: { 'circle-color': MW_COLOR, 'circle-radius': radius(3), 'circle-opacity': 0.12, 'circle-blur': 0.8 },
        },
        {
          id: 'events', type: 'circle', source: 'events', 'source-layer': 'events',
          paint: { 'circle-color': MW_COLOR, 'circle-radius': RADIUS, 'circle-opacity': OPACITY },
        },
        {
          id: 'seq-window', type: 'line', source: 'seq-window',
          paint: { 'line-color': 'rgba(255,255,255,0.35)', 'line-width': 1, 'line-dasharray': [1, 3] },
        },
        {
          id: 'seq-events', type: 'circle', source: 'seq-events',
          paint: {
            'circle-color': ['case', ['==', ['get', 'role'], 'foreshock'], 'rgba(0,0,0,0)', MW_COLOR],
            'circle-radius': radius(1.7),
            'circle-opacity': 0.9,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': ['case', ['==', ['get', 'role'], 'foreshock'], 1.2, 0],
            'circle-stroke-opacity': 0.9,
          },
        },
        {
          id: 'seq-ellipse', type: 'line', source: 'seq-ellipse',
          paint: { 'line-color': '#ffffff', 'line-width': 1.8, 'line-dasharray': [3, 2] },
        },
        { id: 'com-outline-fill', type: 'fill', source: 'com-outline', layout: { visibility: 'none' }, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.04 } },
        {
          id: 'com-events', type: 'circle', source: 'com-events', layout: { visibility: 'none' },
          paint: {
            'circle-color': DEPTH_COLOR, 'circle-radius': radius(0.6), 'circle-opacity': 0.8,
            'circle-stroke-color': '#030405', 'circle-stroke-width': 0.4,
          },
        },
        // La ciudad va sobre los sismos: es pequeña (Calama: 0,2 % de la comuna) y es lo que se busca.
        { id: 'com-urban', type: 'fill', source: 'com-urban', layout: { visibility: 'none' }, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.75 } },
        { id: 'com-outline', type: 'line', source: 'com-outline', layout: { visibility: 'none' }, paint: { 'line-color': '#ffffff', 'line-width': 1.6, 'line-opacity': 0.85 } },
        // Replay en dos capas (ver js/modes/replay.js): 'replay' tiene los 61 mil sismos y solo
        // cambia de filtro cada medio segundo (cada cambio reprocesa todo en el worker);
        // 'replay-recent' tiene los del último año, con su edad (a) ya calculada en cada cuadro.
        {
          id: 'replay', type: 'circle', source: 'replay', layout: { visibility: 'none' },
          filter: ['<=', ['get', 't'], 0],
          paint: { 'circle-color': MW_COLOR, 'circle-radius': RADIUS, 'circle-opacity': 0.5 },
        },
        {
          id: 'replay-recent', type: 'circle', source: 'replay-recent', layout: { visibility: 'none' },
          paint: {
            'circle-color': MW_COLOR,
            'circle-radius': radius(['case', ['<', ['get', 'a'], 0.5], 1.6, 1]),
            'circle-opacity': ['interpolate', ['linear'], ['get', 'a'], 0, 0.95, 0.25, 0.8, 1, 0.55, 5, 0.35],
          },
        },
        {
          id: 'replay-waves', type: 'circle', source: 'replay-waves', layout: { visibility: 'none' },
          paint: {
            'circle-radius': ['get', 'r'], 'circle-color': 'rgba(0,0,0,0)',
            'circle-stroke-color': '#fffde7', 'circle-stroke-width': 1.5, 'circle-stroke-opacity': ['get', 'o'],
            'circle-pitch-alignment': 'map',
          },
        },
        // Placa 3D: los más profundos encima (circle-sort-key), para que se vea la placa bajo la costa.
        {
          id: 'plate-events', type: 'circle', source: 'plate', 'source-layer': 'events', layout: { visibility: 'none', 'circle-sort-key': ['get', 'depth'] },
          paint: {
            'circle-color': ['interpolate', ['linear'], ['get', 'depth'], ...DEPTH_STOPS.flat()],
            // Vista lejana (zoom < 3, por el panel del corte): un piso de ~1 px para que los Mw 3 se vean.
            'circle-radius': ['interpolate', ['linear'], ['zoom'],
              3, ['+', 0.9, BASE_RADIUS], 6, ['+', 1.2, ['*', BASE_RADIUS, 2]], 9, ['+', 1.5, ['*', BASE_RADIUS, 3.5]]],
            'circle-opacity': 0.75,
          },
        },
        { id: 'plate-band-fill', type: 'fill', source: 'plate-band', layout: { visibility: 'none' }, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.05 } },
        { id: 'plate-band-line', type: 'line', source: 'plate-band', layout: { visibility: 'none' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.6, 'line-width': 1, 'line-dasharray': [3, 3] } },
        {
          id: 'selected-outer', type: 'circle', source: 'selected',
          paint: { 'circle-radius': 28, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': 'rgba(255,255,255,0.25)', 'circle-stroke-width': 1 },
        },
        {
          id: 'selected-ring', type: 'circle', source: 'selected',
          paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
        },
      ],
    },
  });
  return map;
}

export function fitChile(map) {
  map.fitBounds(CHILE_BOUNDS, { padding: PADDING, duration: 900 });
}

export function setSelected(map, lon, lat) {
  map.getSource('selected').setData({
    type: 'FeatureCollection',
    features: lon === null ? [] : [{ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: {} }],
  });
}
