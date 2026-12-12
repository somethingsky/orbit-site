import * as THREE from 'three';
import { EARTH_RADIUS } from './astronomy-model.js';

// Use continuous derivatives even across a page boundary. Gutters preserve
// the neighbouring texels for mip filtering. Fade a missing neighbour into
// the old globe over the edge, never into a black rectangle.
export const detailShader = `
  uniform float detail;
  uniform sampler2D landPages, cloudPages, finePattern;
  uniform highp sampler2DArray landAtlas, cloudAtlas;

  vec4 page(highp sampler2DArray atlas, sampler2D pages, vec2 uv, float innerSize, float margin, out float blend) {
    ivec2 grid = textureSize(pages, 0);
    vec2 continuous = vec2(uv.x, 1. - uv.y) * vec2(grid);
    vec2 gradX = dFdx(continuous), gradY = dFdy(continuous);
    vec2 key = vec2(fract(uv.x), clamp(1. - uv.y, .0, .999999)) * vec2(grid);
    ivec2 index = ivec2(key);
    vec2 f = fract(key);
    vec2 info = texelFetch(pages, index, 0).rg;
    blend = detail * info.g;
    if (blend <= 0.) return vec4(0.);
    vec2 edge = min(f, 1. - f);
    if (edge.x < .08) {
      int x = (index.x + (f.x < .5 ? grid.x - 1 : 1)) % grid.x;
      float other = texelFetch(pages, ivec2(x, index.y), 0).g;
      blend *= mix(other, 1., smoothstep(0., .08, edge.x));
    }
    if (edge.y < .08) {
      int y = clamp(index.y + (f.y < .5 ? -1 : 1), 0, grid.y-1);
      float other = texelFetch(pages, ivec2(index.x, y), 0).g;
      blend *= mix(other, 1., smoothstep(0., .08, edge.y));
    }
    float side = innerSize + 2. * margin;
    vec2 at = (f * innerSize + margin) / side;
    float layer = floor(info.r * 255. + .5) - 1.;
    return textureGrad(atlas, vec3(at, layer), gradX * (innerSize/side), gradY * (innerSize/side));
  }

  // All frequencies are tied to a surface, never to the camera. The fine
  // component is an optical effect, not extra satellite observations.
  float structure(vec2 uv) {
    vec2 p = uv * vec2(32., 16.);
    float a = texture2D(finePattern, p).r;
    float b = texture2D(finePattern, vec2(-p.y, p.x) * 3.).r;
    float c = texture2D(finePattern, p * 9.).r;
    return .43 * a + .35 * b + .22 * c - .5;
  }
  float weather(vec2 uv) {
    vec2 coord = cloudCoord(uv);
    float base = texture2D(cloud, coord).r;
    if (detail <= 0.) return base;
    float alpha;
    float sampleValue = page(cloudAtlas, cloudPages, coord, 512., 8., alpha).r;
    float density = mix(base, pow(sampleValue, 2.2), alpha);
    float folds = structure(coord);
    return clamp(density + (1. - abs(2.*density - 1.)) * folds * detail * .92, 0., 1.);
  }
`;

export function makeFinePattern() {
  // Mips suppress shimmer where the ground meets the horizon.
  const bytes = new Uint8Array(256 * 256);
  let seed = 3703;
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }
  const map = new THREE.DataTexture(bytes, 256, 256, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Both grids start at 180°W, 90°N. Colour and night lights travel together.
// A cloud has its own longitude, shifted by the date-dependent jet stream.
const land = { prefix:'s', columns:48, size:900, border:6, channels:4 };
const sky = { prefix:'c', columns:16, size:512, border:8, channels:1 };
const tau = 2 * Math.PI;
const wrap = x => x - Math.floor(x);
const clamp = (x, max) => Math.min(max, Math.max(0, x));

export function pageId(u, v, columns) {
  return Math.floor(wrap(u) * columns) + columns * clamp(Math.floor((1-v) * columns/2), columns/2 - 1);
}

// Sample the actual viewing frustum, not just the sub-satellite point. The
// window looks hundreds of kilometres ahead and chase can face any direction.
export function visiblePages(camera, inverse, drift) {
  const surface = new Map(), clouds = new Map();
  const sample = new THREE.Vector3();
  const eye = camera.position;
  const h = Math.tan(camera.fov * Math.PI / 360);
  const c = eye.lengthSq() - EARTH_RADIUS ** 2;
  const vote = (map, id, weight) => map.set(id, (map.get(id) ?? 0) + weight);
  for (let i = -10; i <= 10; i++) {
    for (let j = -7; j <= 7; j++) {
      const x = i / 10, y = j / 7;
      sample.set(x * h * camera.aspect, y * h, -1).normalize().applyQuaternion(camera.quaternion);
      const b = -eye.dot(sample), d = b*b - c;
      if (b <= 0 || d < 0) continue;
      const distance = b - Math.sqrt(d);
      sample.multiplyScalar(distance).add(eye).applyQuaternion(inverse);
      const u = .5 + Math.atan2(-sample.z, sample.x) / tau;
      const v = .5 + Math.asin(THREE.MathUtils.clamp(sample.y / EARTH_RADIUS, -1, 1)) / Math.PI;
      const jet = Math.sin(v * 27 + drift * tau*2) * .004 * Math.sin(v * Math.PI);
      const weight = 1 / ((.1 + distance) * (1 + x*x + y*y));
      vote(surface, pageId(u, v, land.columns), weight);
      vote(clouds, pageId(u - drift - jet, v, sky.columns), weight);
    }
  }
  const priority = map => [...map.keys()].sort((a,b) => map.get(b) - map.get(a));
  return { surface:priority(surface), clouds:priority(clouds) };
}

async function unpack(grid, id, signal) {
  const url = new URL('./assets/earth/' + grid.prefix + id + '.webp', import.meta.url);
  const response = await fetch(url, { signal, cache:'force-cache' });
  if (!response.ok) throw Error('Tile ' + response.status);
  const bitmap = await createImageBitmap(await response.blob());
  const side = grid.size + 2 * grid.border;
  try {
    if (bitmap.width !== side || bitmap.height !== side * (grid === land ? 2 : 1)) {
      throw Error('Tile dimensions');
    }
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    context.drawImage(bitmap, 0, 0);
    const {data} = context.getImageData(0, 0, side, bitmap.height);
    const length = side * side;
    if (grid === sky) {
      const red = new Uint8Array(length);
      for (let i = 0; i < length; i++) red[i] = data[4*i];
      return red;
    }
    // Never premultiply the day colour by the intensity of night lights.
    for (let i = 0; i < 4*length; i += 4) data[i+3] = data[i + 4*length];
    return data.subarray(0, 4*length);
  } finally { bitmap.close(); }
}

function createCache(grid, capacity, parallel, anisotropy) {
  const {columns, size, border, channels} = grid;
  const side = size + border * 2, stride = side * side * channels;
  const bytes = new Uint8Array(4 * columns * columns / 2);
  const lookup = new THREE.DataTexture(bytes, columns, columns / 2);
  lookup.needsUpdate = true;
  const atlas = { value:null };
  const resident = new Map(), pending = new Map(), failed = new Map();
  let wanted = [];
  function allocate() {
    const pages = new THREE.DataArrayTexture(new Uint8Array(stride * capacity), side, side, capacity);
    if (channels === 1) pages.format = THREE.RedFormat;
    else pages.colorSpace = THREE.SRGBColorSpace;
    pages.generateMipmaps = true;
    pages.anisotropy = Math.min(8, anisotropy);
    pages.minFilter = THREE.LinearMipmapLinearFilter;
    pages.magFilter = THREE.LinearFilter;
    atlas.value = pages;
  }
  function insert(id, pixels) {
    if (!atlas.value) allocate();
    let slot = resident.size;
    if (slot === capacity) {
      const victim = [...resident.keys()].find(key => !wanted.includes(key));
      if (victim === undefined) return;
      slot = resident.get(victim).slot;
      resident.delete(victim);
      bytes.fill(0, victim*4, victim*4+4);
    }
    atlas.value.image.data.set(pixels, slot * stride);
    atlas.value.addLayerUpdate(slot);
    atlas.value.needsUpdate = true;
    resident.set(id, {slot, start:performance.now()});
    bytes[4*id] = slot + 1;
    lookup.needsUpdate = true;
  }
  function pump() {
    for (const id of wanted) {
      if (pending.size >= parallel) break;
      if (resident.has(id) || pending.has(id) || failed.get(id) > performance.now()) continue;
      const controller = new AbortController();
      pending.set(id, controller);
      // A slow or missing layer never blocks the base globe or the other layers.
      const timeout = setTimeout(() => controller.abort(), 15000);
      unpack(grid, id, controller.signal).then(pixels => {
        if (wanted.includes(id) && !controller.signal.aborted) insert(id, pixels);
      }).catch(() => {
        if (wanted.includes(id)) failed.set(id, performance.now() + 60000);
      }).finally(() => {
        clearTimeout(timeout);
        pending.delete(id);
        pump();
      });
    }
  }
  function request(list) {
    wanted = list.slice(0, capacity);
    for (const [id, request] of pending) if (!wanted.includes(id)) request.abort();
    pump();
  }
  function fade(now) {
    for (const [id, page] of resident) {
      const index = id * 4 + 1;
      if (bytes[index] === 255) continue;
      bytes[index] = clamp(Math.round((now - page.start) * 255 / 360), 255);
      lookup.needsUpdate = true;
    }
  }
  function clear() {
    request([]);
    atlas.value?.dispose();
    atlas.value = null;
    resident.clear();
    bytes.fill(0);
    lookup.needsUpdate = true;
  }
  return { atlas, lookup:{value:lookup}, request, fade, clear };
}

export function createEarthDetail(lowPower, anisotropy) {
  const ground = createCache(land, lowPower ? 6 : 12, lowPower ? 2 : 3, anisotropy);
  const cloud = createCache(sky, lowPower ? 4 : 6, 1, anisotropy);
  const detail = {value:0};
  let next = 0, last = 0, active = false;
  return {
    uniforms: { detail, landAtlas:ground.atlas, landPages:ground.lookup,
      cloudAtlas:cloud.atlas, cloudPages:cloud.lookup },
    update(camera, inverse, drift) {
      const now = performance.now();
      const height = camera ? camera.position.length() - EARTH_RADIUS : Infinity;
      detail.value = 1 - THREE.MathUtils.smoothstep(height, .78, 1.65);
      if (detail.value === 0) {
        if (active) { ground.request([]); cloud.request([]); active = false; }
        if (last && now - last > 15000) { ground.clear(); cloud.clear(); last = 0; }
        return;
      }
      if (!active || now >= next) {
        const pages = visiblePages(camera, inverse, drift);
        ground.request(pages.surface);
        cloud.request(pages.clouds);
        next = now + 240;
      }
      active = true;
      last = now;
      ground.fade(now);
      cloud.fade(now);
    },
  };
}
