// Modo Placa 3D: el mapa colorea los sismos por profundidad, la vista 3D los muestra bajo
// tierra (js/plate3d.js) y un corte oeste-este muestra cómo la placa de Nazca se hunde
// bajo el continente.
// Datos: GET /api/plate (resumen), /api/plate/points (vista 3D) y /api/plate/section?band=.

import { fmt, getJSON } from '../api.js';
import { DEPTH_STOPS } from '../map.js';
import { createPlate3DLayer } from '../plate3d.js';

const $ = (id) => document.getElementById(id);
const LAYERS = ['plate-events', 'plate-band-fill', 'plate-band-line'];
// Escalas fijas para las tres franjas, así se pueden comparar entre sí.
const X_DOMAIN = [-300, 650]; // km desde la costa (negativo = mar)
const Y_DOMAIN = [0, 450]; // km de profundidad
const M = { top: 22, right: 14, bottom: 26, left: 46 }; // márgenes del gráfico (px)

let map = null;
let band = 'norte';
let section = null; // datos del corte abierto
let points = []; // [{ px, py, i }] en coordenadas del canvas, para el tooltip
let view3d = false;
let layer3d = null; // capa WebGL de la vista 3D (solo mientras está activa)
let points3d = null; // columnas de /api/plate/points (se piden una vez)
let labels3d = null; // etiquetas de profundidad de la cortina
const DEFAULT_MAX_PITCH = 60;
const REGION_LINE = 'rgba(255,255,255,0.18)'; // como en map.js; en 3D se aclara para ver la superficie
// Cámara de la vista 3D: mira hacia el norte casi desde el horizonte, la costa a la izquierda.
// El margen deja la vista entre el título, el panel de la derecha y el del corte.
const CAMERA_3D = {
  center: [-69.3, -31], zoom: 4.5, pitch: 78, bearing: -12,
  padding: { top: 150, bottom: 160, left: 300, right: 340 },
};
const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

export function setupPlaca(m) {
  map = m;
  $('p-depth-ramp').innerHTML = DEPTH_STOPS.map(([, color]) => `<div class="flex-1" style="background:${color}"></div>`).join('');
  document.querySelectorAll('#p-bands [data-band]').forEach((b) => b.addEventListener('click', () => openBand(b.dataset.band)));
  $('p-3d').addEventListener('click', (ev) => { ev.preventDefault(); set3D(!view3d); });
  labels3d = document.createElement('div');
  labels3d.className = 'plate3d-labels';
  map.getContainer().appendChild(labels3d);
  const canvas = $('p-chart');
  canvas.addEventListener('mousemove', hover);
  canvas.addEventListener('mouseleave', () => $('p-tip').classList.add('hidden'));
  window.addEventListener('resize', () => { if (document.body.dataset.mode === 'placa3d' && section) drawChart(); });
  renderBands();
}

export async function enterPlaca() {
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
  LAYERS.forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
  fitPlate();
  const [summary] = await Promise.all([getJSON('/api/plate'), openBand(band)]);
  $('p-total').textContent = fmt.int(summary.events);
  $('p-shallow').textContent = fmt.int(summary.shallow);
  $('p-intermediate').textContent = fmt.int(summary.intermediate);
  $('p-deep').textContent = fmt.int(summary.deep);
  $('p-max').textContent = `${fmt.int(summary.max_depth_km)} km`;
}

export function exitPlaca() {
  if (view3d) set3D(false, { fit: false }); // antes de ocultar las capas: set3D vuelve a mostrar plate-events
  LAYERS.forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
  $('p-tip').classList.add('hidden');
}

// El mapa muestra de 17° a 45° S (el recorte del diseño) sobre el panel del corte.
function fitPlate() {
  const panel = $('p-section').getBoundingClientRect();
  const bottom = Math.max(140, window.innerHeight - panel.top + 16);
  map.fitBounds([[-76.5, -45], [-63.5, -17]], {
    padding: { top: 96, bottom, left: 380, right: 380 }, pitch: 0, bearing: 0, duration: 800,
  });
}

// Vista 3D: la cámara se inclina casi hasta el horizonte (MapLibre permite hasta 85°) y
// mira hacia el norte, con la placa bajando hacia la derecha (el este).
async function set3D(on, { fit = true } = {}) {
  view3d = on;
  $('p-3d').classList.toggle('on', on);
  $('p-3d').setAttribute('aria-pressed', String(on));
  $('p-3d-hint').classList.toggle('hidden', !on);
  // En 3D el gráfico del corte se pliega (la cortina lo reemplaza) y la vista usa la pantalla.
  $('p-chart-wrap').classList.toggle('hidden', on);
  if (!on && section) drawChart();
  if (on) {
    points3d ??= await getJSON('/api/plate/points');
    if (!view3d || layer3d) return; // se apagó mientras cargaba, o ya está
    layer3d = createPlate3DLayer(points3d, labels3d);
    map.addLayer(layer3d);
    if (section) layer3d.setBand(section.south, section.north);
    map.setLayoutProperty('plate-events', 'visibility', 'none');
    map.setPaintProperty('regiones-line', 'line-color', 'rgba(255,255,255,0.4)');
    map.setMaxPitch(85);
    map.easeTo({ ...CAMERA_3D, duration: 1400 });
    return;
  }
  if (layer3d) map.removeLayer('plate-3d');
  layer3d = null;
  map.setPaintProperty('regiones-line', 'line-color', REGION_LINE);
  if (document.body.dataset.mode === 'placa3d') map.setLayoutProperty('plate-events', 'visibility', 'visible');
  map.once('moveend', () => { if (!view3d) map.setMaxPitch(DEFAULT_MAX_PITCH); });
  // El margen de la cámara 3D no debe quedar en los otros modos.
  if (fit) { map.setPadding(NO_PADDING); fitPlate(); } else map.easeTo({ pitch: 0, bearing: 0, padding: NO_PADDING, duration: 600 });
}

function renderBands() {
  document.querySelectorAll('#p-bands [data-band]').forEach((b) => {
    const on = b.dataset.band === band;
    b.className = `px-3 py-1 rounded-full text-xs ${on ? 'bg-white text-black' : 'text-fg-2 border border-white/15 hover:text-white'}`;
  });
}

async function openBand(name) {
  band = name;
  renderBands();
  section = await getJSON(`/api/plate/section?band=${name}`);
  if (band !== name) return; // llegó tarde: ya se eligió otra franja
  const s = section;
  layer3d?.setBand(s.south, s.north);
  map.getSource('plate-band').setData({
    type: 'Feature', properties: {},
    geometry: { type: 'Polygon', coordinates: [[[-76.5, s.south], [-63.5, s.south], [-63.5, s.north], [-76.5, s.north], [-76.5, s.south]]] },
  });
  $('p-band-label').textContent = `${-s.north}° a ${-s.south}° S`;
  $('p-section-text').textContent = describe(s);
  drawChart();
  return s;
}

// Frase con los datos. Se usa el 10 % más profundo (percentil 90) y no la mediana:
// tierra adentro abundan los sismos corticales superficiales bajo los Andes (en el
// Centro, la mediana a 200-300 km de la costa es 24 km), y la placa la marcan los profundos.
function describe(s) {
  const near = quantile(s.depth.filter((_, i) => s.x[i] >= 0 && s.x[i] < 100), 0.9);
  const far = quantile(s.depth.filter((_, i) => s.x[i] >= 200 && s.x[i] < 300), 0.9);
  const parts = [`${fmt.int(s.count)} sismos.`];
  if (near !== null && far !== null) {
    parts.push(`El 10 % más profundo está bajo los ${fmt.int(near)} km cerca de la costa (0–100 km) y bajo los ${fmt.int(far)} km tierra adentro (200–300 km)${far > near + 20 ? ': la placa baja hacia el este' : ''}.`);
  }
  parts.push(`El más profundo, a ${fmt.int(s.max_depth_km)} km.`);
  return parts.join(' ');
}

function quantile(values, p) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(p * (v.length - 1))];
}

// --- Gráfico del corte (canvas: 3 mil a 18 mil puntos) ---------------------------
function depthColor(d) {
  const stops = DEPTH_STOPS;
  if (d <= stops[0][0]) return stops[0][1];
  for (let k = 1; k < stops.length; k += 1) {
    if (d <= stops[k][0]) {
      const [d0, c0] = stops[k - 1];
      const [d1, c1] = stops[k];
      return mix(c0, c1, (d - d0) / (d1 - d0));
    }
  }
  return stops.at(-1)[1];
}

function mix(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(',')})`;
}

function drawChart() {
  const canvas = $('p-chart');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = section;
  const sx = (x) => M.left + ((x - X_DOMAIN[0]) / (X_DOMAIN[1] - X_DOMAIN[0])) * (w - M.left - M.right);
  const sy = (d) => M.top + ((d - Y_DOMAIN[0]) / (Y_DOMAIN[1] - Y_DOMAIN[0])) * (h - M.top - M.bottom);

  // Grilla y ejes (recesivos).
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let d = 0; d <= Y_DOMAIN[1]; d += 100) {
    ctx.beginPath(); ctx.moveTo(M.left, sy(d) + 0.5); ctx.lineTo(w - M.right, sy(d) + 0.5); ctx.stroke();
    ctx.fillText(`${d}`, M.left - 8, sy(d));
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let x = -300; x <= 500; x += 100) { // sin 600: ahí va el título del eje
    ctx.beginPath(); ctx.moveTo(sx(x) + 0.5, M.top); ctx.lineTo(sx(x) + 0.5, h - M.bottom); ctx.stroke();
    ctx.fillText(`${x}`, sx(x), h - M.bottom + 8);
  }
  ctx.save();
  ctx.translate(12, M.top + (h - M.top - M.bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText('Profundidad (km)', 0, 0);
  ctx.restore();
  ctx.textAlign = 'right';
  ctx.fillText('km desde la costa →', w - M.right, h - M.bottom + 8);
  // Exageración vertical: px por km en profundidad / px por km en distancia.
  const exaggeration = ((h - M.top - M.bottom) / (Y_DOMAIN[1] - Y_DOMAIN[0])) / ((w - M.left - M.right) / (X_DOMAIN[1] - X_DOMAIN[0]));

  // Referencias: costa, ciudad y frontera.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '11px Inter, system-ui, sans-serif';
  for (const [label, x] of [['Mar', null], ['Costa', 0], [s.city, s.city_km], ['Frontera', s.border_km]]) {
    if (x === null) {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillText(label, sx(X_DOMAIN[0]) + 6, M.top - 8);
      continue;
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(sx(x) + 0.5, M.top - 4); ctx.lineTo(sx(x) + 0.5, h - M.bottom); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(label, sx(x) + 5, M.top - 8);
  }

  // Sismos: ya vienen ordenados por profundidad (los profundos encima).
  points = new Array(s.x.length);
  for (let i = 0; i < s.x.length; i += 1) {
    const px = sx(s.x[i]);
    const py = sy(s.depth[i]);
    points[i] = { px, py };
    if (px < M.left || px > w - M.right || py > h - M.bottom) continue;
    const mw = s.mw[i] ?? 3;
    const r = Math.max(1.2, 0.6 + 0.18 * (Math.max(mw, 3) - 3) ** 2) * 0.9;
    ctx.globalAlpha = mw >= 4 ? 0.8 : 0.45;
    ctx.fillStyle = depthColor(s.depth[i]);
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  // Con escalas fijas la profundidad queda comprimida (o exagerada) respecto de la distancia: se avisa.
  const scale = exaggeration < 1 ? `profundidad comprimida ×${fmt.one(exaggeration)}` : `profundidad exagerada ×${fmt.one(exaggeration)}`;
  ctx.fillText(scale, w - M.right - 4, h - M.bottom - 8);
}

function hover(ev) {
  if (!section) return;
  const box = $('p-chart').getBoundingClientRect();
  const x = ev.clientX - box.left;
  const y = ev.clientY - box.top;
  let best = -1;
  let bestD = 64; // 8 px al cuadrado
  for (let i = 0; i < points.length; i += 1) {
    const dx = points[i].px - x;
    const dy = points[i].py - y;
    const d = dx * dx + dy * dy;
    if (d < bestD || (d === bestD && (section.mw[i] ?? 0) > (section.mw[best] ?? 0))) { bestD = d; best = i; }
  }
  const tip = $('p-tip');
  if (best < 0) { tip.classList.add('hidden'); return; }
  const s = section;
  const km = s.x[best];
  const where = km < 0 ? `${fmt.int(-km)} km mar adentro` : `${fmt.int(km)} km al este de la costa`;
  tip.innerHTML = `<b>${s.mw[best] === null ? 'Mw —' : `Mw ${fmt.one(s.mw[best])}`}</b> · ${s.year[best]}<br>${fmt.int(s.depth[best])} km de profundidad · ${where}`;
  tip.style.left = `${points[best].px}px`;
  tip.style.top = `${points[best].py}px`;
  tip.classList.remove('hidden');
}
