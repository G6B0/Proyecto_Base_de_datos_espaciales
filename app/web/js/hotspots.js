// Capa de zonas calientes Getis-Ord Gi* (modo Explorar).
// Cálculo: db/hotspots_gi.sql (versión original de Ignacio Barría).
// Sigue al filtro "Ocultar réplicas": con él se ve el catálogo sin réplicas,
// sin él el completo, para comparar en vivo cómo las réplicas cambian las zonas.

import { fmt, getJSON } from './api.js';
import { GI_OPACITY, OPACITY } from './map.js';

const $ = (id) => document.getElementById(id);
const EMPTY = { type: 'FeatureCollection', features: [] };
const CLASS_LABEL = { caliente_90: 'Caliente · 90 %', caliente_95: 'Caliente · 95 %', caliente_99: 'Caliente · 99 %',
  fria_90: 'Fría · 90 %', fria_95: 'Fría · 95 %', fria_99: 'Fría · 99 %' };
const cache = {};

// Con la capa activa los sismos se atenúan para que se lean los hexágonos.
function dimEvents(map, on) {
  map.setPaintProperty('events', 'circle-opacity', on ? ['*', 0.35, OPACITY] : OPACITY);
  map.setPaintProperty('events-halo', 'circle-opacity', on ? 0.04 : 0.12);
}
let popup = null;
let current = null; // catálogo dibujado

const fetchCatalog = (catalog) => {
  cache[catalog] ??= getJSON(`/api/hotspots?catalog=${catalog}`);
  return cache[catalog];
};

export async function showHotspots(map, catalog) {
  current = catalog;
  const data = await fetchCatalog(catalog);
  if (current !== catalog) return; // se apagó o cambió mientras cargaba
  map.getSource('gi').setData(data);
  dimEvents(map, true);
  renderLegend(data.summary, catalog);
}

// Al volver a Explorar desde otro modo, que la opacidad de los sismos siga a la capa.
export function restoreHotspotDim(map) {
  dimEvents(map, current !== null);
}

export function hideHotspots(map) {
  current = null;
  map.getSource('gi').setData(EMPTY);
  dimEvents(map, false);
  popup?.remove();
  $('f-gi-legend').classList.add('hidden');
}

function renderLegend(s, catalog) {
  const swatch = (op) => `<span class="inline-block w-3.5 h-3.5 rounded-[3px]" style="background:rgba(255,255,255,${op})"></span>`;
  $('f-gi-legend').innerHTML = `
    <div class="flex items-center gap-3 text-[11px] text-fg-2">
      <span class="flex items-center gap-1">${swatch(GI_OPACITY.caliente_90)}90</span>
      <span class="flex items-center gap-1">${swatch(GI_OPACITY.caliente_95)}95</span>
      <span class="flex items-center gap-1">${swatch(GI_OPACITY.caliente_99)}99 %</span>
      <span class="flex items-center gap-1 ml-auto"><span class="inline-block w-3.5 h-3.5 rounded-[3px] border-[1.5px] border-white"></span>Bonferroni</span>
    </div>
    <div class="font-mono text-[11px] text-fg-3 mt-2 leading-relaxed">
      ${catalog === 'sin_replicas' ? 'Sin réplicas' : 'Con réplicas'} · ${fmt.int(s.hot_95)} de ${fmt.int(s.hexagons)} calientes (95 %)<br>
      ${fmt.int(s.hot_bonferroni)} con Bonferroni · ${s.cold ? `${fmt.int(s.cold)} fríos` : 'ninguno frío'}
    </div>`;
  $('f-gi-legend').classList.remove('hidden');
}

export function setupHotspotHover(map) {
  popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, maxWidth: '280px' });
  map.on('mousemove', 'gi-fill', (ev) => {
    if (document.body.dataset.mode !== 'explorar') return;
    // Sobre un sismo manda la ficha del sismo, no el hexágono.
    if (map.queryRenderedFeatures(ev.point, { layers: ['events'] }).length) { popup.remove(); return; }
    const p = ev.features[0].properties;
    const pText = p.p < 0.0001 ? '< 0,0001' : `= ${p.p.toFixed(4).replace('.', ',')}`;
    popup.setLngLat(ev.lngLat).setHTML(`
      <div class="font-medium">${CLASS_LABEL[p.class]}${p.bonferroni ? ' · Bonferroni' : p.fdr ? ' · FDR' : ''}</div>
      <div class="font-mono text-[11px] text-fg-2 mt-1">z = ${String(p.z).replace('.', ',')} · p ${pText}</div>
      <div class="font-mono text-[11px] text-fg-3">${fmt.int(p.events)} sismos en el hexágono · ${fmt.int(p.neighbor_events)} con sus vecinos</div>`).addTo(map);
  });
  map.on('mouseleave', 'gi-fill', () => popup.remove());
}
