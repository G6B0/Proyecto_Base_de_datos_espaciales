// Vista 3D bajo tierra del modo Placa 3D: un visor WebGL propio, sin librerías.
//
// La cámara de MapLibre no puede bajar de la superficie (se inclina hasta 85°), así que
// la vista 3D usa su propio lienzo sobre el mapa, con una cámara orbital libre: se puede
// girar alrededor de la placa, mirarla de lado y también desde abajo. La superficie se
// dibuja con los contornos de las regiones y de los países vecinos, y algunas ciudades.
//
// Coordenadas en km alrededor de (70° O, 31° S): x hacia el este, y hacia el norte,
// z hacia arriba; la profundidad va exagerada (EXAGGERATION) para que la placa se lea
// a la escala de todo Chile. Los sismos se ven a través de la superficie (rayos X).

import { DEPTH_STOPS } from './map.js';

export const EXAGGERATION = 3;
const LON0 = -70;
const LAT0 = -31;
const DEPTHS = [0, 100, 200, 300, 400]; // líneas de la cortina del corte (km)
const WEST = -76.5;
const EAST = -63.5;
const BOX = [-80, -47, -60, -15]; // recorte de los contornos de países
const DEG = Math.PI / 180;

// Referencias en la superficie.
const PLACES = [
  ['Arica', -70.31, -18.48], ['Iquique', -70.14, -20.21], ['Calama', -68.93, -22.46],
  ['Antofagasta', -70.40, -23.65], ['Copiapó', -70.33, -27.37], ['La Serena', -71.25, -29.90],
  ['Santiago', -70.65, -33.45], ['Concepción', -73.05, -36.83], ['Temuco', -72.59, -38.74],
  ['Puerto Montt', -72.94, -41.47],
];
const AREAS = [['ARGENTINA', -65.5, -31], ['BOLIVIA', -65.5, -19.5], ['OCÉANO PACÍFICO', -77.5, -27]];

// Vistas predefinidas: yaw = hacia dónde mira la cámara (0 = norte), elev = ángulo sobre
// el horizonte (negativo = desde abajo), dist en km.
const TARGET = [0, 0, -120 * EXAGGERATION];
export const PRESETS = {
  inicio: { yaw: -14, elev: 16, dist: 4400, target: TARGET },
  arriba: { yaw: 0, elev: 88, dist: 4200, target: TARGET },
  sur: { yaw: 0, elev: 2, dist: 3400, target: TARGET },
  lado: { yaw: 90, elev: 4, dist: 3000, target: TARGET }, // desde el oeste, mirando al este
  abajo: { yaw: -14, elev: -24, dist: 4000, target: TARGET },
};

export function toLocal(lon, lat, depthKm = 0) {
  return [(lon - LON0) * 111.32 * Math.cos(lat * DEG), (lat - LAT0) * 110.57, -depthKm * EXAGGERATION];
}

// --- Álgebra mínima (matrices 4x4 por columnas, como WebGL) ------------------------
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function lookAt(eye, center, up) {
  const z = norm(sub(eye, center));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// --- Shaders -------------------------------------------------------------------------
const POINT_VS = `
uniform mat4 u_matrix;
uniform float u_scale;
uniform vec2 u_band;
attribute vec3 a_pos;
attribute vec3 a_color;
attribute float a_size;
attribute float a_lat;
varying vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.0);
  gl_PointSize = a_size * u_scale;
  float inside = step(u_band.x, a_lat) * step(a_lat, u_band.y);
  v_color = vec4(a_color, mix(0.22, 0.92, inside));
}`;
const POINT_FS = `
precision mediump float;
varying vec4 v_color;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = dot(c, c);
  if (r > 0.25) discard;
  float a = v_color.a * (1.0 - smoothstep(0.16, 0.25, r));
  gl_FragColor = vec4(v_color.rgb * a, a);
}`;
const LINE_VS = `
uniform mat4 u_matrix;
attribute vec3 a_pos;
void main() { gl_Position = u_matrix * vec4(a_pos, 1.0); }`;
const LINE_FS = `
precision mediump float;
uniform vec4 u_color;
void main() { gl_FragColor = vec4(u_color.rgb * u_color.a, u_color.a); }`;

function compile(gl, vs, fs) {
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return program;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function depthRGB(d) {
  if (d <= DEPTH_STOPS[0][0]) return rgb(DEPTH_STOPS[0][1]);
  for (let k = 1; k < DEPTH_STOPS.length; k += 1) {
    const [d1, c1] = DEPTH_STOPS[k];
    if (d <= d1) {
      const [d0, c0] = DEPTH_STOPS[k - 1];
      const t = (d - d0) / (d1 - d0);
      const a = rgb(c0);
      const b = rgb(c1);
      return a.map((v, i) => v + (b[i] - v) * t);
    }
  }
  return rgb(DEPTH_STOPS.at(-1)[1]);
}

// Polilíneas [[lon, lat], ...] → pares de vértices para gl.LINES (en la superficie).
function segments(lines, clip) {
  const v = [];
  const inside = ([lon, lat]) => lon >= clip[0] && lon <= clip[2] && lat >= clip[1] && lat <= clip[3];
  for (const line of lines) {
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      if (clip && !inside(a) && !inside(b)) continue;
      v.push(...toLocal(a[0], a[1]), ...toLocal(b[0], b[1]));
    }
  }
  return v;
}

function countryLines(geojson) {
  const lines = [];
  for (const f of geojson.features) {
    const g = f.geometry;
    if (!g) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    polys.forEach((rings) => rings.forEach((ring) => lines.push(ring)));
  }
  return lines;
}

/**
 * Crea el visor dentro de `host` (el contenedor del mapa). `data`: columnas de
 * GET /api/plate/points; `regions`: líneas de GET /api/plate/outline; `countries`:
 * GeoJSON de los países vecinos. Devuelve los controles del visor.
 */
export function createPlateViewer(host, { data, regions, countries }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'plate3d-canvas';
  const labels = document.createElement('div');
  labels.className = 'plate3d-labels';
  host.append(canvas, labels);
  const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: true });

  const pointsProgram = compile(gl, POINT_VS, POINT_FS);
  const linesProgram = compile(gl, LINE_VS, LINE_FS);

  // Sismos: dos copias, del más profundo al más superficial y al revés. Se dibuja primero
  // lo más lejano a la cámara: desde arriba, los profundos; desde abajo, los superficiales.
  const n = data.lon.length;
  const v = new Float32Array(n * 8);
  for (let i = 0; i < n; i += 1) {
    const [x, y, z] = toLocal(data.lon[i], data.lat[i], data.depth[i]);
    const [r, g, b] = depthRGB(data.depth[i]);
    const mw = Math.max(data.mw[i] ?? 3, 3);
    v.set([x, y, z, r, g, b, 2 * (0.9 + 0.6 + 0.18 * (mw - 3) ** 2), data.lat[i]], i * 8);
  }
  const reversed = new Float32Array(n * 8);
  for (let i = 0; i < n; i += 1) reversed.set(v.subarray(i * 8, i * 8 + 8), (n - 1 - i) * 8);
  const deepFirst = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, deepFirst);
  gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  const shallowFirst = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, shallowFirst);
  gl.bufferData(gl.ARRAY_BUFFER, reversed, gl.STATIC_DRAW);

  // Superficie: países (tenues) y regiones de Chile.
  const countryV = segments(countryLines(countries), BOX);
  const regionV = segments(regions, null);
  const surface = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, surface);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...countryV, ...regionV]), gl.STATIC_DRAW);
  const countryCount = countryV.length / 3;
  const regionCount = regionV.length / 3;

  // Cortina del corte (se rehace al cambiar de franja).
  const curtainBuffer = gl.createBuffer();
  let curtainCount = 0;
  let band = [0, 0];

  // Etiquetas: lugares de la superficie y profundidades de la cortina.
  const anchors = [
    ...PLACES.map(([name, lon, lat]) => ({ text: name, cls: 'place', xyz: toLocal(lon, lat) })),
    ...AREAS.map(([name, lon, lat]) => ({ text: name, cls: 'area', xyz: toLocal(lon, lat) })),
  ];
  let curtainAnchors = [];
  function renderLabels() {
    labels.innerHTML = [...anchors, ...curtainAnchors]
      .map((a) => `<div class="plate3d-label ${a.cls}">${a.text}</div>`).join('');
  }

  // --- Cámara orbital -----------------------------------------------------------------
  const cam = { ...PRESETS.inicio, target: [...PRESETS.inicio.target] };
  let anim = null; // { from, to, t0, ms }
  let drawPending = false;
  let alive = true;

  function setBand(south, north) {
    band = [south, north];
    const mid = (south + north) / 2;
    const c = [];
    curtainAnchors = [];
    for (const d of DEPTHS) {
      c.push(...toLocal(WEST, mid, d), ...toLocal(EAST, mid, d));
      curtainAnchors.push({ text: d === 0 ? 'superficie' : `${d} km`, cls: 'depth', xyz: toLocal(WEST, mid, d) });
    }
    for (let lon = WEST; lon <= EAST + 1e-9; lon += 1) c.push(...toLocal(lon, mid, 0), ...toLocal(lon, mid, DEPTHS.at(-1)));
    curtainCount = c.length / 3;
    gl.bindBuffer(gl.ARRAY_BUFFER, curtainBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(c), gl.STATIC_DRAW);
    renderLabels();
    requestDraw();
  }

  function eye() {
    const f = [Math.sin(cam.yaw * DEG) * Math.cos(cam.elev * DEG), Math.cos(cam.yaw * DEG) * Math.cos(cam.elev * DEG), -Math.sin(cam.elev * DEG)];
    return { f, pos: [cam.target[0] - f[0] * cam.dist, cam.target[1] - f[1] * cam.dist, cam.target[2] - f[2] * cam.dist] };
  }

  function matrix() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    const { pos } = eye();
    const m = multiply(perspective(32 * DEG, w / h, cam.dist * 0.02, cam.dist * 6 + 4000), lookAt(pos, cam.target, [0, 0, 1]));
    // El centro de la escena va al espacio libre entre los paneles, no al centro de la pantalla.
    const [ox, oy] = [-160 / w, 60 / h].map((v) => v * 2);
    for (let c = 0; c < 4; c += 1) { m[c * 4] += ox * m[c * 4 + 3]; m[c * 4 + 1] += oy * m[c * 4 + 3]; }
    return m;
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function drawLines(m, buffer, first, count, color) {
    if (!count) return;
    gl.useProgram(linesProgram);
    gl.uniformMatrix4fv(gl.getUniformLocation(linesProgram, 'u_matrix'), false, m);
    gl.uniform4f(gl.getUniformLocation(linesProgram, 'u_color'), ...color);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const loc = gl.getAttribLocation(linesProgram, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 12, 0);
    gl.drawArrays(gl.LINES, first, count);
    gl.disableVertexAttribArray(loc);
  }

  function draw(ts) {
    drawPending = false;
    if (!alive) return;
    if (anim) {
      const t = Math.min(1, (ts - anim.t0) / anim.ms);
      const k = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; // ease in-out
      const lerp = (a, b) => a + (b - a) * k;
      const dyaw = ((anim.to.yaw - anim.from.yaw) % 360 + 540) % 360 - 180; // por el lado corto
      cam.yaw = anim.from.yaw + dyaw * k;
      cam.elev = lerp(anim.from.elev, anim.to.elev);
      cam.dist = Math.exp(lerp(Math.log(anim.from.dist), Math.log(anim.to.dist)));
      cam.target = anim.from.target.map((a, i) => lerp(a, anim.to.target[i]));
      if (t >= 1) anim = null;
    }
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.012, 0.016, 0.02, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const m = matrix();

    drawLines(m, surface, 0, countryCount, [1, 1, 1, 0.14]);
    drawLines(m, surface, countryCount, regionCount, [1, 1, 1, 0.34]);
    drawLines(m, curtainBuffer, 0, curtainCount, [1, 1, 1, 0.16]);

    gl.useProgram(pointsProgram);
    gl.uniformMatrix4fv(gl.getUniformLocation(pointsProgram, 'u_matrix'), false, m);
    const zoomScale = Math.min(3, Math.max(0.7, (3600 / cam.dist) ** 0.6));
    gl.uniform1f(gl.getUniformLocation(pointsProgram, 'u_scale'), (window.devicePixelRatio || 1) * zoomScale);
    gl.uniform2f(gl.getUniformLocation(pointsProgram, 'u_band'), band[0], band[1]);
    gl.bindBuffer(gl.ARRAY_BUFFER, cam.elev >= 0 ? deepFirst : shallowFirst);
    const attrs = [['a_pos', 3, 0], ['a_color', 3, 12], ['a_size', 1, 24], ['a_lat', 1, 28]];
    const locs = attrs.map(([name, size, offset]) => {
      const loc = gl.getAttribLocation(pointsProgram, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 32, offset);
      return loc;
    });
    gl.drawArrays(gl.POINTS, 0, n);
    locs.forEach((loc) => gl.disableVertexAttribArray(loc));

    placeLabels(m);
    if (anim) requestDraw();
  }

  function placeLabels(m) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const nodes = labels.children;
    [...anchors, ...curtainAnchors].forEach((a, i) => {
      const node = nodes[i];
      if (!node) return;
      const [x, y, z] = a.xyz;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= 0) { node.style.display = 'none'; return; }
      node.style.display = '';
      node.style.transform = `translate(${((cx / cw + 1) / 2) * w}px, ${((1 - cy / cw) / 2) * h}px)`;
    });
  }

  function requestDraw() {
    if (!drawPending && alive) { drawPending = true; requestAnimationFrame(draw); }
  }

  function flyTo(preset, ms = 900) {
    const to = PRESETS[preset];
    if (!to) return;
    anim = { from: { ...cam, target: [...cam.target] }, to, t0: performance.now(), ms };
    requestDraw();
  }

  // --- Interacción: arrastrar = girar; clic derecho o Shift = desplazar; rueda = acercar.
  let drag = null;
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  canvas.addEventListener('pointerdown', (ev) => {
    anim = null;
    drag = { x: ev.clientX, y: ev.clientY, pan: ev.button === 2 || ev.shiftKey };
    canvas.setPointerCapture(ev.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    if (drag.pan) {
      const { f } = eye();
      const right = norm(cross(f, [0, 0, 1]));
      const up = cross(right, f);
      const k = cam.dist * 0.0011;
      cam.target = cam.target.map((t, i) => t - right[i] * dx * k + up[i] * dy * k);
    } else {
      cam.yaw -= dx * 0.3;
      cam.elev = Math.max(-88, Math.min(88, cam.elev - dy * 0.3)); // arrastrar hacia arriba lleva la cámara por debajo
    }
    requestDraw();
  });
  const endDrag = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    anim = null;
    cam.dist = Math.max(250, Math.min(14000, cam.dist * Math.exp(ev.deltaY * 0.0012)));
    requestDraw();
  }, { passive: false });
  const observer = new ResizeObserver(requestDraw);
  observer.observe(canvas);

  renderLabels();
  requestDraw();

  return {
    setBand,
    flyTo,
    zoom(factor) { anim = null; cam.dist = Math.max(250, Math.min(14000, cam.dist / factor)); requestDraw(); },
    get camera() { return { yaw: cam.yaw, elev: cam.elev, dist: cam.dist, target: [...cam.target] }; },
    destroy() {
      alive = false;
      observer.disconnect();
      [deepFirst, shallowFirst, surface, curtainBuffer].forEach((b) => gl.deleteBuffer(b));
      gl.deleteProgram(pointsProgram);
      gl.deleteProgram(linesProgram);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
      labels.remove();
    },
  };
}
