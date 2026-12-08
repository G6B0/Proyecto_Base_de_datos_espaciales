// Modo Mi comuna: buscador, ficha de la comuna y sus sismos por profundidad.
// Datos: GET /api/communes (lista) y GET /api/communes/{codigo} (ficha), versión
// con parámetros de las consultas 3, 14 y 15 más el cruce con Gi*.

import { fmt, getJSON } from '../api.js';
import { DEPTH_STOPS } from '../map.js';

const $ = (id) => document.getElementById(id);
const EMPTY = { type: 'FeatureCollection', features: [] };
const LAYERS = ['com-outline-fill', 'com-events', 'com-urban', 'com-outline'];
const PADDING = { top: 110, bottom: 150, left: 430, right: 430 };
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const GI_LABEL = { caliente_99: 'Caliente · 99 %', caliente_95: 'Caliente · 95 %', caliente_90: 'Caliente · 90 %',
  no_significativo: 'No significativa', fria_90: 'Fría · 90 %', fria_95: 'Fría · 95 %', fria_99: 'Fría · 99 %' };

let map = null;
let communes = null; // lista para el buscador
let current = null; // ficha abierta

// --- Buscador (barra superior; funciona desde cualquier modo) ---------------------
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function setupSearch({ onPick }) {
  const input = $('search');
  const menu = $('search-menu');
  let matches = [];
  let active = 0;

  const close = () => { menu.classList.add('hidden'); };
  const pick = (c) => { input.value = c.name; input.blur(); close(); onPick(c.code); };

  function render() {
    menu.innerHTML = matches.length
      ? matches.map((c, i) => `<button class="w-full text-left px-3 py-1.5 rounded-xl text-sm ${i === active ? 'bg-white text-black' : 'text-fg-2 hover:bg-white/10 hover:text-white'}" data-i="${i}">${c.name}<span class="${i === active ? 'text-black/50' : 'text-fg-3'} text-xs"> · ${c.region ?? ''}</span></button>`).join('')
      : '<div class="px-3 py-1.5 text-sm text-fg-3">Ninguna comuna con ese nombre</div>';
    menu.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('mousedown', (ev) => { ev.preventDefault(); pick(matches[Number(b.dataset.i)]); }));
    menu.classList.remove('hidden');
  }

  input.addEventListener('input', async () => {
    const q = fold(input.value.trim());
    if (!q) { close(); return; }
    communes ??= await getJSON('/api/communes');
    const starts = communes.filter((c) => fold(c.name).startsWith(q));
    const contains = communes.filter((c) => !fold(c.name).startsWith(q) && fold(c.name).includes(q));
    matches = [...starts, ...contains].slice(0, 8);
    active = 0;
    render();
  });
  input.addEventListener('keydown', (ev) => {
    if (menu.classList.contains('hidden') || !matches.length) return;
    if (ev.key === 'ArrowDown') { active = (active + 1) % matches.length; render(); ev.preventDefault(); }
    if (ev.key === 'ArrowUp') { active = (active - 1 + matches.length) % matches.length; render(); ev.preventDefault(); }
    if (ev.key === 'Enter') pick(matches[active]);
    if (ev.key === 'Escape') { close(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
}

// --- Modo ----------------------------------------------------------------------
export function setupMiComuna(m, { onShowEvent }) {
  map = m;
  $('c-depth-ramp').innerHTML = DEPTH_STOPS.map(([, color]) => `<div class="flex-1" style="background:${color}"></div>`).join('');
  $('c-largest-btn').addEventListener('click', () => { if (current?.largest) onShowEvent(current.largest.id); });
}

export function enterMiComuna() {
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
  LAYERS.forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
}

export function exitMiComuna() {
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
  LAYERS.forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
}

export async function openCommune(code) {
  $('c-name').textContent = '…';
  const c = await getJSON(`/api/communes/${code}`);
  current = c;
  map.getSource('com-outline').setData({ type: 'Feature', geometry: c.outline, properties: {} });
  map.getSource('com-urban').setData(c.urban.geojson ?? EMPTY);
  map.getSource('com-events').setData(c.events);
  const [w, s, e, n] = c.bbox;
  map.fitBounds([[w, s], [e, n]], { padding: PADDING, duration: 1100, maxZoom: 11 });
  renderPanel(c);
  return c;
}

export const currentCommune = () => current;

// --- Panel izquierdo -----------------------------------------------------------------
function regionLabel(region) {
  if (!region) return 'Mi comuna';
  const short = region
    .replace(/^Metropolitana de Santiago$/, 'Metropolitana')
    .replace(/^Libertador General Bernardo O'Higgins$/, "O'Higgins")
    .replace(/^Aysén del General Carlos Ibáñez del Campo$/, 'Aysén')
    .replace(/^Magallanes y de la Antártica Chilena$/, 'Magallanes');
  return short === 'Metropolitana' ? 'Mi comuna · Región Metropolitana' : `Mi comuna · Región de ${short}`;
}

function dmy(iso) {
  const d = new Date(iso);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
}

function renderPanel(c) {
  $('c-region').textContent = regionLabel(c.region);
  const name = $('c-name');
  name.textContent = c.name;
  // Nombres largos ("San Pedro de Atacama") bajan de tamaño para caber en una o dos líneas.
  name.style.fontSize = `${c.name.length <= 9 ? 80 : c.name.length <= 13 ? 60 : 48}px`;
  drawThumb(c);
  $('c-area').textContent = `${fmt.int(c.area_km2)} km²`;

  const urbanKm2 = c.urban.km2 ?? 0;
  const share = (urbanKm2 / c.area_km2) * 100;
  $('c-urban-share').textContent = !urbanKm2 ? '0 %' : share < 0.1 ? '< 0,1 %'
    : `${new Intl.NumberFormat('es-CL', { maximumFractionDigits: share < 10 ? 1 : 0 }).format(share)} %`;
  $('c-urban-text').innerHTML = urbanKm2
    ? `de la comuna es ciudad:<br><span class="font-mono text-white">${fmt.one(urbanKm2)} km²</span> · ${fmt.int(c.urban.population)} personas`
    : 'sin zona urbana en el Censo 2024';

  $('c-mw5').textContent = fmt.int(c.mw5.count);
  $('c-under').textContent = fmt.int(c.under_city.count);
  const u = c.under_city.largest;
  $('c-under-when').textContent = u ? `${u.at.slice(0, 4)} · Mw ${fmt.one(u.mw)}` : 'ninguno Mw ≥ 5';
  $('c-depth').textContent = c.mw5.avg_depth_km === null ? '—' : fmt.int(c.mw5.avg_depth_km);
  $('c-largest').textContent = c.largest ? fmt.one(c.largest.mw) : '—';
  $('c-largest-when').textContent = c.largest ? `${dmy(c.largest.at)} · ${fmt.int(c.largest.depth_km)} km` : 'sin sismos con Mw';
  $('c-largest-btn').disabled = !c.largest;
  $('c-note').textContent = note(c);

  renderActivity(c);
}

// Lectura en una frase, solo con lo que dicen los datos de la ficha.
function note(c) {
  if (!c.mw5.count) {
    return 'Ningún sismo Mw ≥ 5 tiene su epicentro dentro de la comuna: los que la sacuden ocurren en el mar o en comunas vecinas.';
  }
  const d = c.mw5.avg_depth_km;
  const depth = d < 70 ? 'superficiales (menos de 70 km)'
    : d < 300 ? 'de profundidad intermedia (70 a 300 km), dentro de la placa de Nazca' : 'profundos (más de 300 km)';
  const under = c.under_city.count
    ? `${fmt.int(c.under_city.count)} con epicentro bajo la propia ciudad`
    : 'ninguno bajo la ciudad';
  return `Sus ${fmt.int(c.mw5.count)} sismos Mw ≥ 5 son en promedio ${depth}; ${under}.`;
}

// Silueta de la comuna (equirectangular corregida por la latitud) con sus zonas urbanas.
function drawThumb(c) {
  const [w, s, e, n] = c.bbox;
  const k = Math.cos(((s + n) / 2) * Math.PI / 180);
  const scale = 100 / Math.max((e - w) * k, n - s);
  const ox = (120 - (e - w) * k * scale) / 2;
  const oy = (120 - (n - s) * scale) / 2;
  const pt = ([x, y]) => `${(ox + (x - w) * k * scale).toFixed(1)},${(oy + (n - y) * scale).toFixed(1)}`;
  const path = (geom) => {
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    return polys.map((rings) => rings.map((ring) => `M${ring.map(pt).join('L')}Z`).join('')).join('');
  };
  // Una ciudad de pocos km² mide menos de un píxel en la silueta: se marca con un cuadrado mínimo.
  const urban = (c.urban.geojson?.features ?? []).map((f) => {
    const pts = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2);
    const xs = pts.map(([x]) => x);
    const ys = pts.map(([, y]) => y);
    const size = Math.max((Math.max(...xs) - Math.min(...xs)) * k, Math.max(...ys) - Math.min(...ys)) * scale;
    if (size >= 5) return `<path d="${path(f.geometry)}" fill="#fff" fill-opacity=".9"/>`;
    const [cx, cy] = pt([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]).split(',').map(Number);
    return `<rect x="${(cx - 3).toFixed(1)}" y="${(cy - 3).toFixed(1)}" width="6" height="6" rx="1" fill="#fff"/>`;
  }).join('');
  $('c-thumb').innerHTML = `<path d="${path(c.outline)}" fill="#fff" fill-opacity=".06" stroke="#fff" stroke-opacity=".6" stroke-width="1" fill-rule="evenodd"/>${urban}`;
}

// --- Panel derecho -------------------------------------------------------------------
function bars(rows, { height, label, value, opacity, showValue }) {
  const max = Math.max(1, ...rows.map(value));
  return rows.map((r) => {
    const h = value(r) ? Math.max(3, Math.round((value(r) / max) * height)) : 0;
    return `<div class="flex-1 flex flex-col items-center gap-1" title="${label(r)}: ${fmt.int(value(r))}">
      ${showValue ? `<span class="font-mono text-[11px]">${fmt.int(value(r))}</span>` : ''}
      <div class="w-full rounded-t-md bg-white" style="height:${h}px;opacity:${opacity}"></div>
      <span class="${showValue ? 'text-[11px]' : 'font-mono text-[10px]'} text-fg-3">${label(r)}</span></div>`;
  }).join('');
}

function renderActivity(c) {
  const r = c.recent;
  $('c-recent-range').textContent = `${dmy(r.from).slice(0, 5)} → ${dmy(r.to)}`;
  $('c-recent').textContent = fmt.int(r.count);
  const days = (new Date(r.to) - new Date(r.from)) / 86400000;
  const perDay = r.count / days;
  const rate = perDay >= 1 ? `unos ${fmt.int(perDay)} por día` : perDay * 7 >= 1 ? `unos ${fmt.int(perDay * 7)} por semana` : null;
  $('c-recent-text').textContent = r.count
    ? ['sismos', rate, r.avg_depth_km !== null ? `${fmt.int(r.avg_depth_km)} km de profundidad media` : null].filter(Boolean).join(' · ')
    : 'ningún sismo con epicentro en la comuna';
  $('c-months').innerHTML = bars(r.months, {
    height: 80, opacity: 0.7, showValue: true, value: (m) => m.events,
    label: (m) => `${MONTHS[Number(m.month.slice(5, 7)) - 1]}${m.partial ? '*' : ''}`,
  });
  $('c-months-note').classList.toggle('invisible', !r.months.some((m) => m.partial));
  $('c-decades').innerHTML = bars(c.decades, {
    height: 64, opacity: 0.4, showValue: false, value: (d) => d.events, label: (d) => `${String(d.decade).slice(2)}s`,
  });

  const g = c.gi;
  $('c-gi').textContent = g.hexagons ? GI_LABEL[g.max_class] : 'fuera de la grilla';
  $('c-gi').className = `px-3 py-1 rounded-full text-xs whitespace-nowrap ${g.max_class?.startsWith('caliente') ? 'bg-white text-black font-medium' : 'border border-white/15 text-fg-2'}`;
  $('c-gi-text').textContent = g.hexagons
    ? `${fmt.int(g.hot_95)} de ${fmt.int(g.hexagons)} hexágonos calientes (95 %) · sin réplicas`
    : 'Hexágonos de 25 km sin réplicas';
}
