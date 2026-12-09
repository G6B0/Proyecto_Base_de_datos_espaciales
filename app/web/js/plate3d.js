// Vista 3D bajo tierra del modo Placa 3D: una capa WebGL propia dentro de MapLibre
// (type 'custom') que dibuja cada sismo a su profundidad, bajo el mapa, sin librerías
// externas. Los puntos se ven a través del mapa (como rayos X); la profundidad va
// exagerada para que la placa se distinga a la escala de todo Chile.
//
// También dibuja una "cortina" vertical en la latitud del corte elegido, con líneas cada
// 100 km de profundidad y sus etiquetas, para leer la vista junto al gráfico del corte.

import { DEPTH_STOPS } from './map.js';

export const EXAGGERATION = 3; // la profundidad se dibuja 3 veces más larga que la distancia
const DEPTHS = [0, 100, 200, 300, 400]; // líneas de la cortina (km)
const WEST = -76.5;
const EAST = -63.5;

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
  v_color = vec4(a_color, mix(0.2, 0.92, inside));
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

function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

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

// Coordenada de MapLibre (Mercator 0..1, z en las mismas unidades) de un punto bajo tierra.
function under(lon, lat, depthKm) {
  const p = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], -depthKm * 1000 * EXAGGERATION);
  return [p.x, p.y, p.z];
}

/**
 * Crea la capa. `data` son las columnas de GET /api/plate/points; `labels` es un
 * contenedor HTML sobre el mapa donde van las etiquetas de profundidad de la cortina.
 */
export function createPlate3DLayer(data, labels) {
  let map = null;
  let glRef = null;
  let points = null;
  let lines = null;
  let pointBuffer = null;
  let lineBuffer = null;
  let band = [0, 0];
  let curtain = []; // [{ text, xyz }] anclas de las etiquetas
  let lineCount = 0;

  function buildCurtain(gl, south, north) {
    const mid = (south + north) / 2;
    const v = [];
    curtain = [];
    for (const d of DEPTHS) {
      v.push(...under(WEST, mid, d), ...under(EAST, mid, d));
      curtain.push({ text: d === 0 ? 'superficie' : `${d} km`, xyz: under(WEST, mid, d) });
    }
    const bottom = DEPTHS.at(-1);
    for (let lon = WEST; lon <= EAST + 1e-9; lon += 1) v.push(...under(lon, mid, 0), ...under(lon, mid, bottom));
    lineCount = v.length / 3;
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    labels.innerHTML = curtain.map((c) => `<div class="plate3d-label">${c.text}</div>`).join('');
  }

  function placeLabels(matrix) {
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const nodes = labels.children;
    curtain.forEach((c, i) => {
      const [x, y, z] = c.xyz;
      const cx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
      const cy = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
      const cw = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
      const node = nodes[i];
      if (!node) return;
      if (cw <= 0) { node.style.display = 'none'; return; }
      node.style.display = '';
      node.style.transform = `translate(${((cx / cw + 1) / 2) * w}px, ${((1 - cy / cw) / 2) * h}px)`;
    });
  }

  return {
    id: 'plate-3d',
    type: 'custom',
    renderingMode: '3d',

    onAdd(m, gl) {
      map = m;
      glRef = gl;
      points = compile(gl, POINT_VS, POINT_FS);
      lines = compile(gl, LINE_VS, LINE_FS);
      // Por punto: x, y, z, r, g, b, tamaño (px), latitud.
      const n = data.lon.length;
      const v = new Float32Array(n * 8);
      for (let i = 0; i < n; i += 1) {
        const [x, y, z] = under(data.lon[i], data.lat[i], data.depth[i]);
        const [r, g, b] = depthRGB(data.depth[i]);
        const mw = Math.max(data.mw[i] ?? 3, 3);
        v.set([x, y, z, r, g, b, 2 * (0.9 + 0.6 + 0.18 * (mw - 3) ** 2), data.lat[i]], i * 8);
      }
      pointBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
      lineBuffer = gl.createBuffer();
      buildCurtain(gl, band[0], band[1]);
    },

    onRemove(m, gl) {
      gl.deleteBuffer(pointBuffer);
      gl.deleteBuffer(lineBuffer);
      gl.deleteProgram(points);
      gl.deleteProgram(lines);
      labels.innerHTML = '';
    },

    // Franja del corte: sus sismos se resaltan y la cortina se mueve a su latitud media.
    setBand(south, north) {
      band = [south, north];
      if (glRef && lineBuffer) {
        buildCurtain(glRef, south, north);
        map.triggerRepaint();
      }
    },

    render(gl, matrix) {
      gl.disable(gl.DEPTH_TEST); // rayos X: los sismos se ven a través del mapa
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // Cortina del corte.
      gl.useProgram(lines);
      gl.uniformMatrix4fv(gl.getUniformLocation(lines, 'u_matrix'), false, matrix);
      gl.uniform4f(gl.getUniformLocation(lines, 'u_color'), 1, 1, 1, 0.16);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
      const lp = gl.getAttribLocation(lines, 'a_pos');
      gl.enableVertexAttribArray(lp);
      gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 12, 0);
      gl.drawArrays(gl.LINES, 0, lineCount);
      gl.disableVertexAttribArray(lp);

      // Sismos.
      gl.useProgram(points);
      gl.uniformMatrix4fv(gl.getUniformLocation(points, 'u_matrix'), false, matrix);
      const zoom = map.getZoom();
      gl.uniform1f(gl.getUniformLocation(points, 'u_scale'), (window.devicePixelRatio || 1) * Math.max(0.8, 1 + 0.45 * (zoom - 4)));
      gl.uniform2f(gl.getUniformLocation(points, 'u_band'), band[0], band[1]);
      gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffer);
      const attrs = [['a_pos', 3, 0], ['a_color', 3, 12], ['a_size', 1, 24], ['a_lat', 1, 28]];
      const locs = attrs.map(([name, size, offset]) => {
        const loc = gl.getAttribLocation(points, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 32, offset);
        return loc;
      });
      gl.drawArrays(gl.POINTS, 0, data.lon.length);
      locs.forEach((loc) => gl.disableVertexAttribArray(loc));

      placeLabels(matrix);
    },
  };
}
