// Arranque de la interfaz y cambio de modo (Explorar / Replay / Placa 3D / Anatomía / Mi comuna).
// El modo y lo abierto quedan en la URL (#anatomia/23734, #micomuna/02201)
// para poder volver directo a una pantalla durante la presentación.

import './ui/icons.js';
import { getJSON } from './api.js';
import { createMap, fitChile, setSelected } from './map.js';
import { setupFilters } from './filters.js';
import { restoreHotspotDim, setupHotspotHover } from './hotspots.js';
import { enableClicks, loadHistogram, loadSummary, restoreSelection, selectedEvent, showEvent } from './modes/explorar.js';
import { enterAnatomia, exitAnatomia, openSequence, setupAnatomia, setupOmoriHover, showOmori } from './modes/anatomia.js';
import { currentCommune, enterMiComuna, exitMiComuna, openCommune, setupMiComuna, setupSearch } from './modes/micomuna.js';
import { enterReplay, exitReplay, setupReplay } from './modes/replay.js';
import { enterPlaca, exitPlaca, placaHome, placaZoom, setupPlaca } from './modes/placa.js';

const map = createMap();
const $ = (id) => document.getElementById(id);
const MODES = ['explorar', 'replay', 'placa3d', 'anatomia', 'micomuna'];
let mode = null;
let sequenceEvent = null; // sismo con que se abrió la última secuencia

$('btn-zoom-in').addEventListener('click', () => placaZoom(1.4) || map.zoomIn());
$('btn-zoom-out').addEventListener('click', () => placaZoom(1 / 1.4) || map.zoomOut());
$('btn-home').addEventListener('click', () => placaHome() || fitChile(map));

async function checkHealth() {
  try {
    await getJSON('/api/health');
  } catch {
    $('live-dot').classList.add('live-down');
    $('live-text').textContent = 'Base apagada';
  }
}

function renderNav() {
  document.querySelectorAll('button[data-mode]').forEach((b) => {
    const on = b.dataset.mode === mode;
    const ready = MODES.includes(b.dataset.mode);
    b.className = `px-5 py-2 rounded-full text-sm ${on ? 'bg-white text-black font-medium' : ready ? 'text-fg-2 hover:text-white' : 'text-fg-3 cursor-not-allowed'}`;
    if (!ready) b.title = 'Próximamente';
  });
}

async function setMode(next, { eventId, commune, speed, autoplay } = {}) {
  if (!MODES.includes(next)) return;
  const leaving = mode;
  mode = next;
  document.body.dataset.mode = next;
  MODES.forEach((m) => document.querySelectorAll(`.mode-${m}`).forEach((el) => el.classList.toggle('hidden', next !== m)));
  $('map-controls').classList.toggle('controls-raised', next === 'anatomia');
  ['gi-fill', 'gi-line'].forEach((id) => map.setLayoutProperty(id, 'visibility', next === 'explorar' ? 'visible' : 'none'));
  renderNav();

  if (leaving === 'micomuna' && next !== 'micomuna') {
    exitMiComuna();
    if (next === 'explorar') restoreSelection(map);
  }
  if (leaving === 'replay' && next !== 'replay') {
    exitReplay();
    if (next === 'explorar') restoreSelection(map);
  }
  if (leaving === 'placa3d' && next !== 'placa3d') {
    exitPlaca();
    if (next === 'explorar') restoreSelection(map);
  }

  if (next === 'replay') {
    if (leaving === 'anatomia') exitAnatomia();
    setSelected(map, null, null);
    history.replaceState(null, '', '#replay');
    await enterReplay({ speed, autoplay });
  } else if (next === 'placa3d') {
    if (leaving === 'anatomia') exitAnatomia();
    setSelected(map, null, null);
    history.replaceState(null, '', '#placa3d');
    if (leaving !== 'placa3d') await enterPlaca();
  } else if (next === 'micomuna') {
    if (leaving === 'anatomia') exitAnatomia();
    if (leaving !== 'micomuna') {
      enterMiComuna();
      setSelected(map, null, null);
    }
    const code = commune ?? currentCommune()?.code ?? '02201'; // Calama, como en el diseño
    try {
      const c = await openCommune(code);
      history.replaceState(null, '', `#micomuna/${c.code}`);
    } catch (error) {
      console.error(error);
      $('c-name').textContent = 'Comuna no encontrada';
    }
  } else if (next === 'anatomia') {
    if (leaving === 'micomuna') restoreSelection(map);
    if (leaving !== 'anatomia') enterAnatomia();
    const id = eventId ?? sequenceEvent ?? selectedEvent()?.id
      ?? (await getJSON('/api/events/largest?date=2010-02-27')).id;
    try {
      const seq = await openSequence(id);
      if (seq) {
        sequenceEvent = seq.mainshock.id;
        history.replaceState(null, '', `#anatomia/${seq.mainshock.id}`);
      }
    } catch (error) {
      console.error(error);
      history.replaceState(null, '', '#anatomia');
      $('a-subtitle').textContent = 'Ese sismo no forma parte de una secuencia.';
    }
    showOmori();
  } else {
    if (leaving === 'anatomia') {
      exitAnatomia();
      restoreSelection(map);
    }
    restoreHotspotDim(map); // Anatomía y Mi comuna cambian la opacidad de los sismos
    history.replaceState(null, '', location.pathname);
  }
}

map.on('load', async () => {
  // Los botones se conectan cuando el mapa ya cargó sus fuentes y capas.
  document.querySelectorAll('button[data-mode]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.mode !== mode) setMode(b.dataset.mode);
  }));
  $('d-anatomy').addEventListener('click', () => {
    const e = selectedEvent();
    if (e) setMode('anatomia', { eventId: e.id });
  });
  enableClicks(map);
  setupAnatomia(map, { onOpen: (id) => setMode('anatomia', { eventId: id }) });
  setupOmoriHover();
  setupHotspotHover(map);
  setupMiComuna(map, {
    onShowEvent: async (id) => { await setMode('explorar'); await showEvent(map, id); },
  });
  setupSearch({ onPick: (code) => setMode('micomuna', { commune: code }) });
  setupReplay(map);
  setupPlaca(map);
  // La línea de tiempo de Explorar lleva a Replay (play y velocidades).
  $('e-play').addEventListener('click', () => setMode('replay', { autoplay: true }));
  document.querySelectorAll('[data-e-speed]').forEach((b) => b.addEventListener('click', () => setMode('replay', { speed: Number(b.dataset.eSpeed), autoplay: true })));
  checkHealth();
  loadSummary().then((summary) => setupFilters(map, summary)).catch(console.error);
  loadHistogram().catch(console.error);

  const [, hashMode, hashId] = location.hash.match(/^#(\w+)(?:\/(\d+))?/) ?? [];
  // La ficha de Explorar se abre con el Maule 2010 seleccionado, como en el diseño.
  try {
    const { id } = await getJSON('/api/events/largest?date=2010-02-27');
    await showEvent(map, id);
  } catch (error) {
    console.error(error);
  }
  if (hashMode === 'anatomia') {
    setMode('anatomia', { eventId: hashId ? Number(hashId) : undefined });
  } else if (hashMode === 'replay') {
    setMode('replay');
  } else if (hashMode === 'placa3d') {
    setMode('placa3d');
  } else if (hashMode === 'micomuna') {
    setMode('micomuna', { commune: hashId });
  } else {
    setMode('explorar');
  }
});

window.sismosMap = map; // para depurar desde la consola
