// Módulo de intensidad del modo Anatomía: franjas MMI del ShakeMap de USGS y población
// expuesta a MMI ≥ VI (pasos 6 y 7 del plan; contrato en docs/PLAN_ENTREGA3.md, 6.5).
// Datos: GET /api/intensity/{id} (app/api/routes/intensity.py).

import { fmt, getJSON } from './api.js';
import { MMI_COLORS, ROMAN } from './modes/explorar.js';

const SOURCE = 'intensity';
const LAYERS = ['intensity-fill', 'intensity-line'];
const CENSUS_POPULATION = 16_185_953; // personas en las 216.341 manzanas del Censo 2024
const COLOR = ['match', ['get', 'mmi'], ...Object.entries(MMI_COLORS).flatMap(([k, c]) => [Number(k), c]), '#ffffff'];
let request = 0; // para descartar respuestas que llegan tarde

function baseMarkup(container) {
  container.innerHTML = `
    <div class="text-[13px] uppercase tracking-[.08em] text-fg-3">Población expuesta a MMI ≥ VI</div>
    <div class="text-xs text-fg-2 mt-2 leading-relaxed" id="a-intensity-status">—</div>`;
}

export function clearIntensity(map) {
  request += 1;
  LAYERS.forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
  if (map.getSource(SOURCE)) map.removeSource(SOURCE);
}

export async function showIntensity(map, eventId, container) {
  const mine = ++request;
  const data = await getJSON(`/api/intensity/${eventId}`);
  if (mine !== request) return true; // ya se eligió otra secuencia
  baseMarkup(container);
  if (!data.available) return false;

  map.addSource(SOURCE, { type: 'geojson', data: data.bands });
  // Debajo de la ventana y de las réplicas.
  map.addLayer({
    id: 'intensity-fill', type: 'fill', source: SOURCE,
    paint: { 'fill-color': COLOR, 'fill-opacity': 0.12 },
  }, 'seq-window');
  map.addLayer({
    id: 'intensity-line', type: 'line', source: SOURCE,
    paint: { 'line-color': COLOR, 'line-opacity': 0.55, 'line-width': 0.8 },
  }, 'seq-window');

  const byLevel = Object.fromEntries(data.exposure.map((x) => [x.mmi, x]));
  const levels = data.bands.features.map((f) => f.properties.mmi).filter((k) => k >= 4);
  const six = byLevel[6]?.population ?? 0;
  const share = (100 * six) / CENSUS_POPULATION;
  const ring = data.rings?.population_100km;
  // Comparación con el anillo de 100 km del Hito 2: la distancia no mide la sacudida.
  const compare = ring && six >= 1.5 * ring ? `${fmt.one(six / ring)} veces la población a 100 km del epicentro.` : '';
  const communes = data.top_communes.slice(0, 2).map((c) => c.name).join(' y ');
  const legend = levels.map((k) => `
    <div class="flex items-center gap-1.5" title="MMI ≥ ${ROMAN[k]}: ${byLevel[k] ? fmt.int(byLevel[k].population) + ' personas' : 'sin dato'}">
      <span class="w-3 h-3 rounded-sm" style="background:${MMI_COLORS[Math.min(10, k)]}"></span>
      <span class="font-mono text-xs">${ROMAN[k]}</span>
    </div>`).join('');

  container.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="text-[13px] uppercase tracking-[.08em] text-fg-3">Población expuesta a MMI ≥ VI</div>
    </div>
    <div class="font-instrument text-6xl leading-none tracking-tight mt-2">${six ? fmt.people(six) : '0'}</div>
    <div class="text-xs text-fg-2 mt-2">${six
      ? `personas del Censo 2024 · ${fmt.one(share)} % de la población en manzanas`
      : 'ninguna manzana del Censo 2024 alcanzó intensidad VI'}</div>
    <div class="mt-3 h-2 rounded-full bg-white/10 overflow-hidden"><div class="h-full rounded-full" style="width:${Math.max(share, six ? 0.8 : 0)}%;background:${MMI_COLORS[6]}"></div></div>
    <div class="flex flex-wrap items-center gap-3 mt-4">${legend}</div>
    <div class="text-xs text-fg-2 mt-3 leading-relaxed pr-10" id="a-intensity-status"
      title="ShakeMap ${data.shakemap_version} de USGS; manzanas del Censo 2024 por su punto interior">${[
      compare,
      communes ? `Más expuestas: ${communes}.` : '',
    ].filter(Boolean).join(' ')}</div>`;
  return true;
}
