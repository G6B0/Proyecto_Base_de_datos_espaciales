// Modo Replay: 120 años de sismos (1906–2026) en animación.
// Los sismos recientes brillan y los antiguos se apagan; los Mw >= 7 emiten una
// onda al aparecer. Datos: GET /api/replay (columnas lon, lat, mw, t = año decimal).

import { fmt, getJSON } from '../api.js';
import { fitChile } from '../map.js';

const $ = (id) => document.getElementById(id);
const START = 1906;
const SECONDS_PER_YEAR = { 1: 60, 10: 6, 100: 0.6 }; // 100× = 1 año cada 0,6 s (diseño)
const WAVE_MS = 2400; // duración de cada anillo, en tiempo real
const WAVE_DELAYS = [0, 650, 1300];
const BIG_YEARS = new Set([1906, 1922, 1939, 1943, 1960, 1985, 1995, 2010, 2014, 2015]);

let map = null;
let data = null; // { t: Float64Array, lon, lat, mw, big, end }
let now = START;
let playing = false;
let speed = 100;
let lastFrame = null;
let applied = null; // último "now" dibujado en el mapa
let waves = []; // { lon, lat, mw, start }
let bigIdx = []; // índices de los Mw >= 7 (para las ondas)
let shownYear = null;
let started = false;
let looping = false; // hay un bucle de requestAnimationFrame activo

// --- Datos -------------------------------------------------------------------------
async function load() {
  if (data) return data;
  const raw = await getJSON('/api/replay');
  const n = raw.t.length;
  const t = Float64Array.from(raw.t);
  const features = new Array(n);
  for (let i = 0; i < n; i += 1) {
    features[i] = { type: 'Feature', properties: { t: raw.t[i], mw: raw.mw[i] },
      geometry: { type: 'Point', coordinates: [raw.lon[i], raw.lat[i]] } };
    if (raw.mw[i] !== null && raw.mw[i] >= 7) bigIdx.push(i);
  }
  // Los grandes se dibujan encima: GeoJSON se pinta en el orden de las features.
  features.sort((a, b) => (a.properties.mw ?? 0) - (b.properties.mw ?? 0));
  map.getSource('replay').setData({ type: 'FeatureCollection', features });
  const big = raw.big.map((b) => ({ ...b, t: decimalYear(b.at) }));
  data = { t, lon: raw.lon, lat: raw.lat, mw: raw.mw, big, end: t[n - 1] + 0.002 };
  drawHistogram();
  drawBigList();
  return data;
}

function decimalYear(iso) {
  const d = new Date(iso);
  const y = d.getUTCFullYear();
  const a = Date.UTC(y, 0, 1);
  return y + (d - a) / (Date.UTC(y + 1, 0, 1) - a);
}

// Primer índice con t > x (los t vienen ordenados).
function upper(x) {
  let lo = 0;
  let hi = data.t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data.t[mid] <= x) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// --- Modo ----------------------------------------------------------------------------
export function setupReplay(m) {
  map = m;
  $('r-play').addEventListener('click', () => (playing ? pause() : play()));
  document.querySelectorAll('#r-speeds [data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
  $('r-track').addEventListener('click', (ev) => {
    const box = $('r-track').getBoundingClientRect();
    seek(START + ((ev.clientX - box.left) / box.width) * (data.end - START));
  });
  document.addEventListener('keydown', (ev) => {
    if (document.body.dataset.mode !== 'replay' || ev.target.tagName === 'INPUT') return;
    if (ev.code === 'Space') { ev.preventDefault(); if (playing) pause(); else play(); }
  });
  renderSpeeds();
}

export async function enterReplay({ speed: s, autoplay = false } = {}) {
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
  ['replay', 'replay-recent', 'replay-waves'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
  fitChile(map);
  if (s) setSpeed(s);
  await load();
  applied = null;
  render(true);
  // La primera vez parte sola desde 1906; si ya terminó, vuelve a empezar. Desde los
  // controles de la línea de tiempo de Explorar, sigue donde iba.
  if (!started || now >= data.end) { started = true; seek(START); play(); } else if (autoplay) play();
}

export function exitReplay() {
  pause();
  waves = [];
  map.getSource('replay-waves').setData({ type: 'FeatureCollection', features: [] });
  ['events', 'events-halo'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'visible'));
  ['replay', 'replay-recent', 'replay-waves'].forEach((l) => map.setLayoutProperty(l, 'visibility', 'none'));
}

function play() {
  if (!data || playing) return; // un segundo bucle de cuadros duplicaría el trabajo
  if (now >= data.end) seek(START);
  playing = true;
  lastFrame = null;
  $('r-play-icon').setAttribute('name', 'pause');
  $('r-state').textContent = 'Reproduciendo';
  if (!looping) { looping = true; requestAnimationFrame(frame); }
}

function pause() {
  playing = false;
  $('r-play-icon').setAttribute('name', 'play');
  $('r-state').textContent = now >= (data?.end ?? Infinity) ? 'Fin' : 'En pausa';
}

function setSpeed(s) {
  speed = s;
  renderSpeeds();
  const sec = SECONDS_PER_YEAR[s];
  $('r-speed-text').textContent = `el tiempo avanza 1 año cada ${sec >= 1 ? fmt.int(sec) : String(sec).replace('.', ',')} s`;
}

function renderSpeeds() {
  document.querySelectorAll('#r-speeds [data-speed]').forEach((b) => {
    const on = Number(b.dataset.speed) === speed;
    b.className = `px-2.5 py-1 rounded-full text-xs font-mono ${on ? 'bg-white text-black' : 'text-fg-2 border border-white/15 hover:text-white'}`;
  });
}

function seek(year) {
  now = Math.max(START, Math.min(data.end, year));
  waves = []; // un salto no dispara ondas
  render(true);
}

function frame(ts) {
  if (document.body.dataset.mode !== 'replay' || (!playing && !waves.length)) { looping = false; return; }
  if (playing && lastFrame !== null) {
    const dt = Math.min(0.1, (ts - lastFrame) / 1000); // si la pestaña se durmió, no saltar años
    const prev = now;
    now = Math.min(data.end, now + dt / SECONDS_PER_YEAR[speed]);
    spawnWaves(prev, now, ts);
    if (now >= data.end) pause();
  }
  lastFrame = playing ? ts : null;
  render(false, ts);
  if (playing || waves.length) requestAnimationFrame(frame); else looping = false;
}

// --- Dibujo -----------------------------------------------------------------------
function spawnWaves(prev, next, ts) {
  for (const i of bigIdx) {
    if (data.t[i] > prev && data.t[i] <= next) waves.push({ lon: data.lon[i], lat: data.lat[i], mw: data.mw[i], start: ts });
  }
}

// El mapa va en dos capas. Cambiar el filtro o la opacidad de la capa grande (61 mil
// sismos) obliga a MapLibre a reprocesarla entera en el worker (~0,25 s), así que eso se
// hace a lo más cada OLD_EVERY_MS y solo con los sismos de hace más de RECENT años. Los
// más nuevos (desde ese corte hasta "ahora") van en una capa chica que se rehace en cada
// cuadro con su edad ya calculada: ahí está el brillo de lo que acaba de pasar.
const RECENT = 1;
const OLD_EVERY_MS = 500;
let oldCut = null; // los sismos con t <= oldCut están en la capa grande
let oldAt = 0;

function render(force, ts = performance.now()) {
  const target = now - RECENT;
  if (force || oldCut === null || target < oldCut || (ts - oldAt > OLD_EVERY_MS && target - oldCut > 0.01)) {
    oldCut = target;
    oldAt = ts;
    map.setFilter('replay', ['<=', ['get', 't'], oldCut]);
    map.setPaintProperty('replay', 'circle-opacity',
      ['interpolate', ['linear'], ['-', now, ['get', 't']], 1, 0.55, 5, 0.35, 20, 0.2, 60, 0.12]);
    applied = null;
  }
  // 1/500 de año ≈ 17 h: a 1× son unos 7 cuadros por segundo; a 100×, todos.
  if (force || applied === null || Math.abs(now - applied) > 0.002) {
    applied = now;
    drawRecent();
  }
  drawWaves(ts);
  renderPanels();
}

function drawRecent() {
  const lo = upper(oldCut);
  const hi = upper(now);
  const features = new Array(Math.max(0, hi - lo));
  for (let i = lo; i < hi; i += 1) {
    features[i - lo] = { type: 'Feature', geometry: { type: 'Point', coordinates: [data.lon[i], data.lat[i]] },
      properties: { mw: data.mw[i], a: now - data.t[i] } };
  }
  // Los grandes encima.
  features.sort((a, b) => (a.properties.mw ?? 0) - (b.properties.mw ?? 0));
  map.getSource('replay-recent').setData({ type: 'FeatureCollection', features });
}

function drawWaves(ts) {
  const features = [];
  waves = waves.filter((w) => ts - w.start < WAVE_DELAYS.at(-1) + WAVE_MS);
  for (const w of waves) {
    const maxR = 40 + 45 * (w.mw - 7); // Mw 7: 40 px · Mw 9,5: 150 px
    for (const delay of WAVE_DELAYS) {
      const p = (ts - w.start - delay) / WAVE_MS;
      if (p < 0 || p > 1) continue;
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
        properties: { r: 6 + p * maxR, o: 0.75 * (1 - p) } });
    }
  }
  map.getSource('replay-waves').setData({ type: 'FeatureCollection', features });
}

function renderPanels() {
  const year = Math.floor(now);
  $('r-year').textContent = year;
  $('r-state-year').textContent = year;
  $('r-year-label').textContent = `En ${year}`;
  const total = upper(now);
  $('r-total').textContent = fmt.int(total);
  $('r-in-year').textContent = fmt.int(total - upper(year - 1e-9));
  $('r-day').textContent = dayLabel(now);
  $('r-cursor').style.left = `${((now - START) / (data.end - START)) * 100}%`;
  if (year !== shownYear) {
    shownYear = year;
    $('r-histogram').querySelectorAll('[data-year]').forEach((bar) => {
      const y = Number(bar.dataset.year);
      bar.style.opacity = y > year ? 0.14 : BIG_YEARS.has(y) ? 0.95 : 0.6;
    });
  }
  renderNow();
}

function dayLabel(x) {
  const y = Math.floor(x);
  const a = Date.UTC(y, 0, 1);
  const d = new Date(a + (x - y) * (Date.UTC(y + 1, 0, 1) - a));
  return new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
}

// Tarjeta "Ahora" y lista: el gran terremoto más reciente, durante 3 años de animación.
function renderNow() {
  const current = [...data.big].reverse().find((b) => b.t <= now && now - b.t < 3);
  const card = $('r-now');
  card.classList.toggle('opacity-0', !current);
  if (current) {
    const age = now - current.t;
    $('r-now-label').textContent = age < 0.5 ? 'Ahora' : `${current.at.slice(0, 4)}`;
    $('r-now-name').textContent = current.name;
    $('r-now-mw').textContent = `Mw ${fmt.one(current.mw)} · ${fmt.int(current.depth_km)} km de profundidad`;
    const where = current.offshore
      ? `Epicentro en el mar, a ${fmt.int(current.km)} km de ${current.commune} (${current.region}).`
      : `Epicentro en la comuna de ${current.commune} (${current.region}).`;
    $('r-now-text').textContent = [current.note, where].filter(Boolean).join(' ');
  }
  $('r-big').querySelectorAll('[data-i]').forEach((row) => {
    const b = data.big[Number(row.dataset.i)];
    const state = b === current ? 'now' : b.t <= now ? 'past' : 'future';
    if (row.dataset.state === state) return;
    row.dataset.state = state;
    row.className = `flex items-center gap-3 py-2 text-left rounded-2xl -mx-3 px-3 ${state === 'now' ? 'bg-white/10 text-white font-medium' : state === 'past' ? 'text-fg-2 hover:bg-white/5' : 'text-white/25 hover:bg-white/5'}`;
    row.querySelector('.dot').innerHTML = state === 'now'
      ? '<span class="w-2.5 h-2.5 rounded-full c-mw-8 block" style="box-shadow:0 0 12px 3px rgba(255,253,231,.6)"></span>'
      : state === 'past' ? '<span class="w-1.5 h-1.5 rounded-full bg-white/60 block"></span>'
        : '<span class="w-1.5 h-1.5 rounded-full border border-white/25 block"></span>';
  });
}

function drawBigList() {
  $('r-big').innerHTML = data.big.map((b, i) => `
    <button class="flex items-center gap-3 py-2" data-i="${i}" title="Saltar a ${b.name} ${b.at.slice(0, 4)}">
      <span class="w-4 flex justify-center dot"></span>
      <span class="font-mono text-sm w-12">${b.at.slice(0, 4)}</span>
      <span class="flex-1 text-sm">${b.name}</span>
      <span class="font-mono text-sm">Mw ${fmt.one(b.mw)}</span>
    </button>`).join('');
  $('r-big').querySelectorAll('[data-i]').forEach((row) => row.addEventListener('click', () => {
    const b = data.big[Number(row.dataset.i)];
    seek(b.t - 0.25); // un trimestre antes, para ver llegar la onda
    play();
  }));
}

// Histograma: sismos Mw >= 4 por año (como la línea de tiempo de Explorar).
function drawHistogram() {
  const last = Math.floor(data.end);
  const counts = new Array(last - START + 1).fill(0);
  for (let i = 0; i < data.t.length; i += 1) {
    if (data.mw[i] !== null && data.mw[i] >= 4) counts[Math.floor(data.t[i]) - START] += 1;
  }
  const peak = Math.sqrt(Math.max(...counts));
  $('r-histogram').innerHTML = counts.map((c, k) => {
    const h = c ? Math.max(3, Math.round((Math.sqrt(c) / peak) * 100)) : 0;
    return `<div class="flex-1 rounded-t-sm bg-white" data-year="${START + k}" style="height:${h}%;opacity:.14" title="${START + k}: ${fmt.int(c)} sismos Mw ≥ 4"></div>`;
  }).join('');
  const span = data.end - START;
  $('r-ticks').innerHTML = [START, 1930, 1960, 1990, last].map((y) => {
    const pct = ((y - START) / span) * 100;
    const tr = y === START ? 'translateX(0)' : y === last ? 'translateX(-100%)' : 'translateX(-50%)';
    return `<span class="absolute font-mono text-[10px] text-fg-3" style="left:${pct.toFixed(2)}%;transform:${tr}">${y}</span>`;
  }).join('');
  shownYear = null;
}
