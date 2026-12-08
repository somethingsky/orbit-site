import * as THREE from 'three';
import { ORBITS, SATELLITES } from './satellites.js';

const REPRESENTATIVE = [25544, 48274, 43013, 43873, 48859, 51850];
const SELECTED_COLOR = new THREE.Color('#ffcd92');

function line(steps, options) {
  const points = new THREE.BufferAttribute(new Float32Array((steps + 1) * 3), 3);
  points.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry().setAttribute('position', points);
  const track = new THREE.Line(geometry, new THREE.LineBasicMaterial({
    transparent: true, depthWrite: false, ...options,
  }));
  track.frustumCulled = false;
  track.visible = false;
  return {
    track, geometry, steps,
    fill(positions) {
      geometry.setDrawRange(0, positions.length);
      positions.forEach((point, index) => points.setXYZ(index, point.x, point.y, point.z));
      points.needsUpdate = true;
    },
    anchor(index, point) {
      points.setXYZ(index, point.x, point.y, point.z);
      points.needsUpdate = true;
    },
  };
}

export function createSatelliteLayer(scene, catalog, pixelRatio) {
  const positions = new THREE.BufferAttribute(new Float32Array(SATELLITES.length * 3), 3);
  const styles = new THREE.BufferAttribute(new Float32Array(SATELLITES.length), 1);
  positions.setUsage(THREE.DynamicDrawUsage);
  styles.setUsage(THREE.DynamicDrawUsage);
  const colors = SATELLITES.flatMap(object => new THREE.Color(ORBITS[object.orbit].color).toArray());
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', positions)
    .setAttribute('style', styles)
    .setAttribute('tint', new THREE.Float32BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { pixelRatio: { value: pixelRatio }, markerScale: { value: 1 } },
    vertexShader: `
      uniform float pixelRatio, markerScale;
      attribute float style;
      attribute vec3 tint;
      varying float mark;
      varying vec3 color;
      void main() {
        mark = style;
        color = tint;
        gl_PointSize = (mark > 2.5 ? 22. : mark > 1.5 ? 16. : 11.) * pixelRatio * markerScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying float mark;
      varying vec3 color;
      void main() {
        if (mark < .5) discard;
        vec2 uv = (gl_PointCoord - .5) * 2.;
        float r = length(uv);
        float core = 1. - smoothstep(.16, .36, r);
        float halo = .20 * (1. - smoothstep(.14, .91, r));
        vec3 ink = color;
        if (mark > 1.5) {
          float edge = abs(uv.x) + abs(uv.y);
          float diamond = smoothstep(.41, .52, edge) * (1. - smoothstep(.61, .76, edge));
          core = max(core * .8, diamond);
          ink = vec3(1., .61, .30);
        }
        gl_FragColor = vec4(mix(ink, vec3(1., .98, .93), core * .5), min(1., core + halo));
        #include <colorspace_fragment>
      }`,
  }));
  points.frustumCulled = false;
  points.renderOrder = 3;
  scene.add(points);

  const representatives = SATELLITES.filter(object => REPRESENTATIVE.includes(object.id)).map(object => {
    const path = line(100, { color: ORBITS[object.orbit].color, opacity: object.orbit === 'LEO' ? .27 : .19 });
    scene.add(path.track);
    return { object, path };
  });
  const guide = line(100, { color: SELECTED_COLOR, opacity: .42 });
  const past = line(30, { opacity: .85, vertexColors: true });
  const fade = Array.from({ length: past.steps + 1 }, (_, i) =>
    SELECTED_COLOR.clone().multiplyScalar(.10 + .90 * (i / past.steps) ** 1.2).toArray()).flat();
  past.geometry.setAttribute('color', new THREE.Float32BufferAttribute(fade, 3));
  scene.add(guide.track, past.track);

  let filter = 'all';
  let selected = null;
  let tracks = true;
  let overview = false;
  let previous = -Infinity;
  let selectionAt = -Infinity;
  let revision = -1;
  let updatedAt = -Infinity;
  let dirty = true;
  const matches = object => filter === 'all' || object.orbit === filter;
  const visible = object => matches(object) && catalog.states.has(object.id);

  return {
    matches, visible,
    setFilter(value) { filter = value; previous = -Infinity; dirty = true; },
    select(object) { selected = object; selectionAt = -Infinity; dirty = true; },
    setTracks(value) { tracks = value; previous = -Infinity; selectionAt = -Infinity; dirty = true; },
    setOverview(value) {
      overview = value;
      points.material.uniforms.markerScale.value = overview ? .54 : 1;
      dirty = true;
    },
    update(date) {
      if (!dirty && +date === updatedAt && revision === catalog.revision) return;
      updatedAt = +date;
      dirty = false;
      SATELLITES.forEach((object, index) => {
        const state = catalog.states.get(object.id);
        const shown = state && matches(object);
        if (shown) positions.setXYZ(index, state.position.x, state.position.y, state.position.z);
        styles.setX(index, shown ? object === selected ? 3 : object.group === 'STATIONS' ? 2 : 1 : 0);
      });
      positions.needsUpdate = true;
      styles.needsUpdate = true;
      const newElements = revision !== catalog.revision;
      revision = catalog.revision;
      const rebuild = newElements || Math.abs(date - previous) >= 600_000;
      for (const { object, path } of representatives) {
        const relevant = overview || filter !== 'all' || object.orbit === 'LEO';
        if (tracks && relevant && visible(object) && object !== selected) {
          if (rebuild || !path.track.visible) path.fill(catalog.path(object.id, date, -.35, .65, path.steps));
          path.track.visible = true;
        } else {
          path.track.visible = false;
        }
      }
      if (rebuild) previous = +date;
      const state = selected && catalog.states.get(selected.id);
      if (tracks && state && matches(selected)) {
        const step = Math.min(120_000, state.period * 240);
        if (newElements || Math.abs(date - selectionAt) >= step || !guide.track.visible) {
          guide.fill(catalog.path(selected.id, date, -1, -.14, guide.steps));
          past.fill(catalog.path(selected.id, date, -.14, 0, past.steps));
          selectionAt = +date;
        }
        past.anchor(past.steps, state.position);
        guide.track.visible = true;
        past.track.visible = true;
      } else {
        guide.track.visible = false;
        past.track.visible = false;
      }
    },
  };
}
