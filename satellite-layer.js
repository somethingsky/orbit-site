import * as THREE from 'three';
import { ORBITS, SATELLITES } from './satellites.js';
import { EARTH_RADIUS } from './astronomy-model.js';
import { createStation } from './station-models.js';

const REPRESENTATIVE = [25544, 48274, 43013, 43873, 48859, 51850];
const SELECTED_COLOR = new THREE.Color('#ffcd92');
const SURFACE_RADIUS = EARTH_RADIUS * 1.004;
const DEFAULT_SUN = new THREE.Vector3(1, 0, 0);
const MODEL_DISTANCE = .004;

function orbitLine(layer, light, color, opacity, selected = false) {
  // Cache more than one orbit so the solid/dashed transition can advance
  // without rebuilding the line every frame, even at high playback rates.
  const steps = selected ? 240 : 112;
  const halfSpan = selected ? .8 : .5;
  const points = new THREE.BufferAttribute(new Float32Array((steps + 1) * 3), 3);
  points.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry().setAttribute('position', points);
  const phase = Array.from({ length: steps + 1 }, (_, i) => (2 * i / steps - 1) * halfSpan);
  geometry.setAttribute('phase', new THREE.Float32BufferAttribute(phase, 1));
  const uniforms = {
    sun: { value: light }, tint: { value: new THREE.Color(color) },
    alpha: { value: opacity }, offset: { value: 0 }, radius: { value: EARTH_RADIUS },
  };
  const track = new THREE.Line(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, uniforms,
    defines: selected ? { SELECTED_TRACK: 1 } : {},
    vertexShader: `
      attribute float phase;
      varying float f;
      varying vec3 world;
      void main() {
        world=(modelMatrix*vec4(position,1.)).xyz;
        f=phase;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec3 tint,sun;
      uniform float alpha,offset,radius;
      varying float f;
      varying vec3 world;
      void main() {
        float a=alpha;
        #ifdef SELECTED_TRACK
          float dt=f-offset;
          if(abs(dt)>.5) discard;
          if(dt<=0.) {
            a*=.14+.86*pow(max(0.,1.+dt*2.),1.45);
          } else {
            float dash=dt*116.;
            float width=clamp(fwidth(dash),.02,.32);
            a*=.78*(1.-smoothstep(.30-width*.5,.30+width*.5,abs(fract(dash)-.5)));
          }
        #endif
        float behind=min(dot(world,sun),0.);
        float clearance=length(world-sun*behind)-radius;
        float lit=behind<0. ? smoothstep(-.035,.035,clearance) : 1.;
        gl_FragColor=vec4(mix(tint*vec3(.56,.74,1.),tint,lit),a*mix(.42,1.,lit));
        #include <colorspace_fragment>
      }`,
  }));
  track.frustumCulled = false;
  track.visible = false;
  layer.add(track);
  let baseTime = -Infinity, builtAt = -Infinity, lastElement = null;
  return {
    track,
    update(catalog, id, date, now, faded = false, ground = false) {
      const period = catalog.states.get(id).period * 60_000;
      const element = catalog.records.get(id)?.element;
      const drift = Math.abs(+date - baseTime);
      const due = drift >= (selected ? .075 * period : 600_000);
      if (!track.visible || lastElement !== element || (due && now - builtAt >= (selected ? 65 : 320)) ||
          (selected && drift >= period * .29)) {
        const positions = catalog.path(id, date, -halfSpan, halfSpan, steps, ground ? SURFACE_RADIUS : 0);
        track.visible = positions.length > 0;
        if (!track.visible) return;
        positions.forEach((point, i) => points.setXYZ(i, point.x, point.y, point.z));
        points.needsUpdate = true;
        baseTime = +date;
        builtAt = now;
        lastElement = element;
      }
      uniforms.offset.value = (+date - baseTime) / period;
      uniforms.alpha.value = opacity * (faded ? .42 : 1);
    },
  };
}

export function createSatelliteLayer(scene, catalog, pixelRatio) {
  const layer = new THREE.Group();
  layer.name = 'Satellites';
  scene.add(layer);
  const light = DEFAULT_SUN.clone();
  const models = new Map();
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
  layer.add(points);

  const representatives = SATELLITES.filter(object => REPRESENTATIVE.includes(object.id)).map(object => {
    const path = orbitLine(layer, light, ORBITS[object.orbit].color, object.orbit === 'LEO' ? .34 : .25);
    return { object, path };
  });
  const guide = orbitLine(layer, light, SELECTED_COLOR, .99, true);
  const ground = orbitLine(layer, light, '#93ffdc', .98, true);
  const nadir = new THREE.Mesh(new THREE.RingGeometry(.018, .029, 32),
    new THREE.MeshBasicMaterial({ color: '#a7ffe3', side: THREE.DoubleSide, toneMapped: false }));
  const vertical = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineDashedMaterial({ color: '#abffe1', transparent: true, opacity: .68, depthWrite: false }));
  vertical.geometry.setAttribute('lineDistance', new THREE.Float32BufferAttribute([0, 0], 1));
  vertical.frustumCulled = false;
  vertical.visible = nadir.visible = false;
  layer.add(vertical, nadir);
  const normal = new THREE.Vector3(), face = new THREE.Vector3(0, 0, 1);

  let filter = 'all';
  let selected = null;
  let tracks = true;
  let overview = false, mode = 'track', close = false;
  let revision = -1;
  let updatedAt = -Infinity;
  let dirty = true;
  const matches = object => filter === 'all' || object.orbit === filter;
  const visible = object => matches(object) && catalog.states.has(object.id);

  return {
    matches, visible,
    setFilter(value) { filter = value; dirty = true; },
    select(object) {
      if (selected !== object) guide.track.visible = ground.track.visible = false;
      selected = object;
      dirty = true;
    },
    setTracks(value) { tracks = value; dirty = true; },
    setMode(value) { mode = value; dirty = true; },
    setEnabled(value) { layer.visible = value; dirty = true; },
    modelVisible() { return close && layer.visible; },
    setOverview(value) {
      overview = value;
      points.material.uniforms.markerScale.value = overview ? .54 : 1;
      dirty = true;
    },
    update(date, { camera, sun = DEFAULT_SUN, globe } = {}) {
      if (!layer.visible) return;
      const now = performance.now();
      light.copy(sun);
      const state = selected && matches(selected) && catalog.states.get(selected.id);
      const windowView = mode === 'window' && Boolean(state);
      const near = Boolean(state && !windowView && selected.group === 'STATIONS' && camera &&
        camera.position.distanceTo(state.position) < MODEL_DISTANCE);
      if (near && !models.has(selected.id)) {
        const model = createStation(selected.id);
        models.set(selected.id, model);
        layer.add(model.model);
      }
      for (const [id, station] of models) {
        station.model.visible = near && id === selected.id;
        if (station.model.visible) station.update(state, sun);
      }
      if (dirty || close !== near || +date !== updatedAt || revision !== catalog.revision) {
        updatedAt = +date;
        dirty = false;
        close = near;
        revision = catalog.revision;
        SATELLITES.forEach((object, index) => {
          const current = catalog.states.get(object.id);
          const shown = current && matches(object) && !(object === selected && (close || windowView));
          if (shown) positions.setXYZ(index, current.position.x, current.position.y, current.position.z);
          styles.setX(index, shown ? object === selected ? 3 : object.group === 'STATIONS' ? 2 : 1 : 0);
        });
        positions.needsUpdate = true;
        styles.needsUpdate = true;
      }
      const showLines = tracks && !close && !windowView;
      for (const { object, path } of representatives) {
        const relevant = overview || filter !== 'all' || object.orbit === 'LEO';
        if (showLines && relevant && visible(object) && object !== selected) {
          path.update(catalog, object.id, date, now, Boolean(state));
        } else path.track.visible = false;
      }
      if (showLines && state) guide.update(catalog, selected.id, date, now, mode === 'ground');
      else guide.track.visible = false;

      vertical.visible = nadir.visible = Boolean(state && mode === 'ground' && globe && showLines);
      if (nadir.visible) {
        ground.track.quaternion.copy(globe.quaternion);
        ground.update(catalog, selected.id, date, now, false, true);
        const { latitude, longitude } = state.geodetic;
        const r = Math.cos(latitude);
        normal.set(r * Math.cos(longitude), Math.sin(latitude), -r * Math.sin(longitude))
          .applyQuaternion(globe.quaternion);
        nadir.position.copy(normal).multiplyScalar(SURFACE_RADIUS);
        nadir.quaternion.setFromUnitVectors(face, normal);
        const { position, lineDistance } = vertical.geometry.attributes;
        nadir.position.toArray(position.array);
        state.position.toArray(position.array, 3);
        position.needsUpdate = true;
        const altitude = nadir.position.distanceTo(state.position);
        lineDistance.setX(1, altitude);
        lineDistance.needsUpdate = true;
        const step = Math.max(.008, altitude / 38);
        vertical.material.dashSize = step * .55;
        vertical.material.gapSize = step * .45;
      } else ground.track.visible = false;
    },
  };
}
