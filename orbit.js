import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import {
  AU_KM, BODIES, DAY, DEG, EARTH_RADIUS, KM_PER_UNIT, MOON_RADIUS,
  bodyRotation, lunarIllumination, lunarPath, moonPosition,
} from './astronomy-model.js';
import { createGlobe, createMoon, createSolarScene } from './bodies.js';
import { createSatelliteLayer } from './satellite-layer.js';
import { ORBITS, SATELLITES, SatelliteCatalog } from './satellites.js';
import { createTimeline } from './timeline.js';
import { setupObserverTools } from './observatory.js';
import { createSky } from './sky.js';

const byId = id => document.getElementById(id);
const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };
const pressed = (element, enabled) => element.setAttribute('aria-pressed', String(enabled));
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const up = new THREE.Vector3(0, 1, 0);
const origin = new THREE.Vector3();
const MINUTE = 60_000;
const HISTORY_WINDOW = 90 * DAY;
const ARCHIVE_URL = './data/satellite-history.json';

function litView(direction, target = new THREE.Vector3()) {
  const east = new THREE.Vector3().crossVectors(up, direction).normalize();
  const north = new THREE.Vector3().crossVectors(direction, east).normalize();
  return target.copy(direction).multiplyScalar(.67).addScaledVector(east, -.72)
    .addScaledVector(north, .28).normalize();
}

function simulationClock() {
  let base = Date.now();
  let start = performance.now();
  let rate = 1;
  let replay = false;
  let paused = false;
  function reset() {
    rate = 1;
    paused = false;
    replay = false;
  }
  function time(now) {
    const wall = Date.now();
    if (!replay) return paused ? Math.min(base, wall) : wall;
    const observed = base + (paused ? 0 : Math.max(0, now - start) * rate);
    if (!paused && observed >= wall) reset();
    return Math.min(observed, wall);
  }
  return {
    time, reset,
    suspend() {
      const instant = time(performance.now());
      const playing = !paused;
      base = instant;
      paused = true;
      return () => {
        start = performance.now();
        paused = !playing;
      };
    },
    get paused() { return paused; },
    get replay() { return replay; },
    get rate() { return rate; },
    seek(value) {
      if (!replay) rate = 600;
      base = Math.min(value, Date.now());
      start = performance.now();
      replay = true;
      paused = true;
    },
    setRate(value) {
      const now = performance.now();
      base = time(now);
      start = now;
      if (replay) rate = value;
    },
    toggle() {
      const now = performance.now();
      if (!paused) base = time(now);
      start = now;
      paused = !paused;
    },
  };
}

async function fetchJson(url) {
  try {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(8000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function init() {
  const host = byId('viewport');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const responsiveHud = matchMedia('(max-width: 800px), (max-height: 560px)');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const canvas = renderer.domElement;
  const lowPower = matchMedia('(pointer: coarse)').matches || navigator.hardwareConcurrency <= 4;
  const dpr = Math.min(devicePixelRatio || 1, lowPower ? 1.15 : 1.6);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.autoClear = false;
  host.prepend(canvas);

  const loader = new THREE.TextureLoader();
  async function texture(file) {
    const map = await loader.loadAsync(file);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return map;
  }
  const archiveReady = fetchJson(ARCHIVE_URL);
  // History and distant detail should never hold up the first interactive frame.
  const lunar = new THREE.Texture();
  const galaxy = new THREE.Texture();
  for (const [map, path] of [[lunar, './vendor/moon_1024.jpg'], [galaxy, './assets/andromeda.webp']]) {
    map.colorSpace = THREE.SRGBColorSpace;
    texture(path).then(loaded => { map.image = loaded.image; map.needsUpdate = true; })
      .catch(() => console.warn('纹理暂不可用', path));
  }
  const [day, night, cloud, stars, elements] = await Promise.all([
    ...['earth-day-4k.jpg', 'earth-night.jpg', 'earth-clouds.jpg'].map(file => texture('./vendor/' + file)),
    texture('./assets/stars.webp'), fetchJson('./assets/satellites.json'),
  ]);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(43, 1, .08, 2700);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = .085;
  controls.enablePan = false;
  controls.rotateSpeed = .62;
  controls.zoomSpeed = .85;
  controls.autoRotateSpeed = .48;
  controls.maxDistance = 1650;
  controls.minPolarAngle = .01;
  controls.maxPolarAngle = Math.PI - .01;

  const sun = new THREE.Vector3();
  const globe = createGlobe(scene, sun, day, night, cloud);
  const moon = createMoon(scene, lunar, sun);
  const light = new THREE.DirectionalLight(0xffecd9, 2.35);
  scene.add(light, new THREE.HemisphereLight(0xd5e3ff, 0x282b42, .24));
  const moonOrbit = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
    color: '#80afcf', transparent: true, opacity: .39, depthWrite: false,
  }));
  scene.add(moonOrbit);

  const sky = createSky(stars, galaxy, reduced);
  const solar = createSolarScene();
  const serverOnly = document.querySelector('meta[name="satellite-data"]')?.content === 'server';
  const catalog = new SatelliteCatalog(elements, null, { serverOnly });
  const satellites = createSatelliteLayer(scene, catalog, dpr);
  const clock = simulationClock();

  const views = [...document.querySelectorAll('[data-view]')];
  const filters = [...document.querySelectorAll('[data-orbit]')];
  const stations = [...document.querySelectorAll('[data-satellite]')];
  const picker = byId('satellite-picker');
  for (const object of SATELLITES.filter(item => item.group !== 'STATIONS')) {
    const option = new Option(object.name + ' · ' + object.orbit, String(object.id));
    picker.add(option);
  }

  let mode = 'earth';
  let selected = null;
  let transition = null;
  const followAt = new THREE.Vector3();
  let showLabels = true;
  let showSolar = true;
  let showTracks = true;
  let fxTime = 0;
  let canvasWidth = 1;
  let canvasHeight = 1;
  let lastHud = -Infinity;
  let lastLunarPath = -Infinity;
  let lastPositions = -Infinity;
  let catalogRevision = -1;
  let followMode = 'track', gap = false, aurora = true, movie = false, movieAt = 0;
  let mission = null, missionPending = false, requestedView = null;
  let recenterAfterSeek = false;
  const pendingDirection = new THREE.Vector3();
  const targetOffset = new THREE.Vector3();
  const targetRotation = new THREE.Quaternion();
  const travel = new THREE.Quaternion();
  const previousRadial = new THREE.Vector3();
  const nextRadial = new THREE.Vector3();
  let autoOrbit = false;

  let toastTimer;
  function toast(message) {
    clearTimeout(toastTimer);
    byId('toast').textContent = message;
    byId('toast').hidden = false;
    toastTimer = setTimeout(() => { byId('toast').hidden = true; }, 3200);
  }
  const cinematic = enabled => {
    movie = enabled;
    movieAt = performance.now();
    pressed(byId('cinema'), movie);
    if (enabled) {
      autoOrbit = false;
      pressed(byId('auto-orbit'), false);
      chooseView('earth', null, false, true);
    }
  };
  const closeup = () => selected?.group === 'STATIONS' && followMode === 'chase' && !gap;
  const radial = new THREE.Vector3(), crossTrack = new THREE.Vector3(), aim = new THREE.Vector3();
  function projection(near) {
    if (Math.abs(camera.near - near) > 1e-8) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }
  function focusPoint() {
    if (gap) return origin;
    if (selected && followMode === 'ground') {
      return aim.copy(catalog.states.get(selected.id).position).setLength(EARTH_RADIUS);
    }
    if (mode === 'moon') return moon.position;
    if (mode === 'system') return pendingDirection.copy(moon.position).multiplyScalar(.5);
    if (mode === 'satellite') return catalog.states.get(selected.id)?.position ?? origin;
    return origin;
  }

  function viewOffset() {
    const narrow = canvasWidth < canvasHeight;
    if (mode === 'system') {
      const halfWidth = Math.tan(camera.fov * DEG / 2) * camera.aspect;
      const separation = moon.position.length();
      const safe = responsiveHud.matches ? .7 : (canvasWidth - 2 * (byId('readouts').offsetWidth + canvasWidth * .03 + 46)) / canvasWidth;
      const widthFraction = THREE.MathUtils.clamp(safe, .25, narrow ? .69 : .51);
      const distance = Math.min(controls.maxDistance, separation / (2 * halfWidth * widthFraction));
      return targetOffset.crossVectors(moon.position, up).normalize()
        .addScaledVector(up, .16).normalize().multiplyScalar(distance);
    }
    if (mode === 'satellite') {
      if (gap) return litView(sun, targetOffset).multiplyScalar(27);
      const {position, velocityDirection} = catalog.states.get(selected.id);
      if (followMode === 'chase') {
        radial.copy(position).normalize();
        crossTrack.crossVectors(radial, velocityDirection).normalize();
        const distance = closeup() ? (selected.id === 25544 ? .00024 : .00018) : .65;
        return targetOffset.copy(velocityDirection).multiplyScalar(-.75).addScaledVector(radial,.55)
          .addScaledVector(crossTrack,.30).setLength(distance * (narrow ? 1.5 : 1));
      }
      if (followMode === 'ground') return targetOffset.copy(position).setLength(13);
      return targetOffset.copy(position).normalize().addScaledVector(up, .18).normalize()
        .multiplyScalar(selected.orbit === 'LEO' ? 9.5 : 17);
    }
    if (mode === 'moon') return litView(sun, targetOffset).multiplyScalar(narrow ? 10 : 8.3);
    const distance = narrow ? 31 : canvasWidth < 1260 ? 30 : 27;
    return litView(sun, targetOffset).multiplyScalar(distance);
  }

  function chooseView(view, object = null, immediate = false, keepMovie = false) {
    if (mission || missionPending) return;
    if (!keepMovie && movie) cinematic(false);
    if (selected !== object) followMode = 'track';
    if (closeup() || followMode === 'window' || camera.near < .001) immediate = true;
    camera.up.copy(up);
    gap = !!object && !catalog.states.has(object.id);
    satellites.setMode(followMode);
    const offset = camera.position.clone().sub(controls.target);
    mode = view;
    selected = object;
    satellites.select(selected);
    satellites.setOverview(mode === 'system');
    moonOrbit.visible = showTracks && mode === 'system';
    byId('follow').hidden = !selected;
    paintFollow();
    const focus = focusPoint();
    const nextOffset = viewOffset();
    controls.minDistance = closeup() ? .00010 : mode === 'earth' ? EARTH_RADIUS + .27 :
      mode === 'moon' ? MOON_RADIUS + .16 : mode === 'system' ? 20 : followMode === 'chase' ? .02 : 1.4;
    if (immediate || reduced || offset.lengthSq() < .001) {
      transition = null;
      controls.target.copy(focus);
      camera.position.copy(focus).add(nextOffset);
      controls.update();
    } else {
      transition = {
        started: performance.now(), target: controls.target.clone(), distance: offset.length(),
        direction: offset.normalize(),
      };
    }
    followAt.copy(focus);
    for (const button of views) pressed(button, button.dataset.view === mode);
    lastHud = -Infinity;
  }

  function paintFollow() {
    for (const button of document.querySelectorAll('[data-follow]')) pressed(button, button.dataset.follow === followMode);
    byId('porthole').hidden = followMode !== 'window' || gap;
    byId('gap').hidden = !gap;
    controls.enabled = followMode !== 'window' || gap;
    byId('auto-orbit').disabled = !controls.enabled;
  }
  function setFollow(value) {
    if (!selected || gap) return;
    followMode = value;
    autoOrbit = false;
    pressed(byId('auto-orbit'), false);
    chooseView('satellite', selected, true);
  }
  for (const button of document.querySelectorAll('[data-follow]')) {
    button.addEventListener('click', () => setFollow(button.dataset.follow));
  }

  function updateCamera(now, dt) {
    if (selected && !gap && followMode === 'window') {
      const {position, velocityDirection} = catalog.states.get(selected.id);
      radial.copy(position).normalize();
      camera.position.copy(position);
      const dip = Math.acos(Math.min(1, EARTH_RADIUS / position.length())) + .12;
      controls.target.copy(position).addScaledVector(velocityDirection, Math.cos(dip)).addScaledVector(radial, -Math.sin(dip));
      camera.up.copy(radial);
      camera.lookAt(controls.target);
      projection(.008);
      camera.updateMatrixWorld();
      return;
    }
    if (movie) {
      const t = (now - movieAt) / 1000;
      const east = radial.crossVectors(up, sun).normalize();
      const north = crossTrack.crossVectors(sun, east).normalize();
      const angle = -1.48 + .66 * Math.sin(t * .15);
      const distance = (canvasWidth < canvasHeight ? 24 : 21) + 8 * Math.cos(.23 * t);
      const dest = targetOffset.copy(sun).multiplyScalar(Math.cos(angle))
        .addScaledVector(east, Math.sin(angle)).addScaledVector(north, .34 * Math.sin(.17 * t)).setLength(distance);
      camera.position.lerp(dest, 1 - Math.exp(-dt * 1.3));
      controls.target.set(0,0,0);
      camera.lookAt(origin);
      projection(.08);
      camera.updateMatrixWorld();
      transition = null;
      return;
    }
    const focus = focusPoint();
    if (transition) {
      const t = Math.min(1, (now - transition.started) / 780);
      const smooth = t * t * (3 - 2 * t);
      const offset = viewOffset();
      const distance = offset.length();
      targetRotation.setFromUnitVectors(transition.direction, offset.normalize());
      travel.identity().slerp(targetRotation, smooth);
      controls.target.lerpVectors(transition.target, focus, smooth);
      camera.position.copy(transition.direction).applyQuaternion(travel)
        .multiplyScalar(THREE.MathUtils.lerp(transition.distance, distance, smooth)).add(controls.target);
      if (t === 1) transition = null;
    } else if (mode === 'satellite' && !gap && followAt.lengthSq() > 0) {
      previousRadial.copy(followAt).normalize();
      nextRadial.copy(focus).normalize();
      travel.setFromUnitVectors(previousRadial, nextRadial);
      camera.position.sub(followAt).applyQuaternion(travel).add(focus);
      controls.target.sub(followAt).applyQuaternion(travel).add(focus);
    } else {
      const delta = targetOffset.subVectors(focus, followAt);
      camera.position.add(delta);
      controls.target.add(delta);
    }
    followAt.copy(focus);
    controls.autoRotate = !transition && autoOrbit;
    controls.update(dt);
    for (const [center, radius] of [[origin, EARTH_RADIUS], [moon.position, MOON_RADIUS]]) {
      const radial = targetOffset.subVectors(camera.position, center);
      if (radial.lengthSq() < (radius + .12) ** 2) {
        if (!radial.lengthSq()) radial.copy(sun);
        camera.position.copy(center).add(radial.setLength(radius + .12));
        camera.lookAt(controls.target);
      }
    }
    projection(Math.min(.08, Math.max(.000025, camera.position.distanceTo(controls.target) * .1)));
    camera.updateMatrixWorld();
  }

  const markerLayer = byId('markers');
  const markers = new Map();
  function registerMarker(id, name, color, kind) {
    const element = document.createElement('div');
    element.className = 'marker';
    element.dataset.kind = kind;
    element.style.setProperty('--marker-color', color);
    element.hidden = true;
    const text = document.createElement('span');
    text.textContent = name;
    element.append(text);
    markerLayer.append(element);
    markers.set(id, { element, name });
  }
  for (const [name, body] of Object.entries(BODIES)) {
    registerMarker(name, body.name, body.color, solar.bodies.has(name) ? 'distant' : 'local');
  }
  for (const object of SATELLITES) registerMarker(object.id, object.label, ORBITS[object.orbit].color, 'satellite');

  const projected = new THREE.Vector3();
  const toward = new THREE.Vector3();
  const sight = new THREE.Vector3();
  function blocked(position, except) {
    toward.subVectors(position, camera.position);
    for (const [name, center, radius] of [['Earth', origin, EARTH_RADIUS], ['Moon', moon.position, MOON_RADIUS]]) {
      if (name === except) continue;
      sight.subVectors(center, camera.position);
      const fraction = sight.dot(toward) / toward.lengthSq();
      if (fraction > 0 && fraction < 1 && sight.addScaledVector(toward, -fraction).lengthSq() < radius ** 2) return true;
    }
    return false;
  }
  const stationObjects = SATELLITES.filter(object => object.group === 'STATIONS');
  function updateMarkers() {
    if (!showLabels) return;
    const placed = [];
    if (!host.classList.contains('clean')) {
      for (const panel of document.querySelectorAll('#hud .hud-panel, .masthead, .mobile-control, .scale, .navigation-hint')) {
        const rect = panel.getBoundingClientRect();
        if (rect.width) placed.push({left:rect.left-5, right:rect.right+5, top:rect.top-4, bottom:rect.bottom+4});
      }
    }
    const labeled = new Set();
    const focal = canvasHeight / (2 * Math.tan(camera.fov * DEG / 2));
    function place(id, point, view, radius, active = false) {
      const { element, name } = markers.get(id);
      projected.copy(point).project(view);
      if (Math.abs(projected.x) > .98 || Math.abs(projected.y) > .97 || Math.abs(projected.z) > 1 || blocked(point, id)) return;
      const x = (projected.x * .5 + .5) * canvasWidth;
      const y = (.5 - projected.y * .5) * canvasHeight;
      const labelWidth = 36 + name.length * 12;
      const bodyOffset = Math.min(34, radius / camera.position.distanceTo(point) * focal);
      const candidates = [x + bodyOffset + 5, x - bodyOffset - 5 - labelWidth];
      const left = candidates.find(l => l >= 5 && l + labelWidth < canvasWidth - 5 &&
        placed.every(box => l + labelWidth <= box.left || l >= box.right || y + 13 < box.top || y - 13 > box.bottom));
      if (left == null) return;
      placed.push({ left, right: left + labelWidth, top:y-13, bottom:y+13 });
      const reversed = left < x;
      element.classList.toggle('reverse', reversed);
      element.style.width = labelWidth + 'px';
      labeled.add(id);
      element.hidden = false;
      element.toggleAttribute('data-selected', active);
      if (element.dataset.kind === 'local') {
        element.style.setProperty('--anchor', (x - left) + 'px');
        element.style.setProperty('--reticle', Math.max(9, bodyOffset * 2 + 5) + 'px');
      }
      element.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(y) + 'px) translateY(-50%)';
    }

    if (selected && satellites.visible(selected) && followMode !== 'window' && !satellites.modelVisible()) {
      place(selected.id, catalog.states.get(selected.id).position, camera, 0, true);
    }
    if (mode === 'system') {
      place('Earth', origin, camera, EARTH_RADIUS);
    } else {
      for (const object of stationObjects) {
        if (object !== selected && satellites.visible(object)) place(object.id, catalog.states.get(object.id).position, camera, 0);
      }
    }
    if (mode !== 'moon') place('Moon', moon.position, camera, MOON_RADIUS);
    if (showSolar) {
      for (const [name, body] of solar.bodies) place(name, body.position, solar.camera, BODIES[name].radius / KM_PER_UNIT);
    }
    for (const [id, { element }] of markers) if (!labeled.has(id)) element.hidden = true;
  }

  const ray = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  const earthSphere = new THREE.Sphere(origin, EARTH_RADIUS);
  const moonSphere = new THREE.Sphere(moon.position, MOON_RADIUS);
  function pick(x, y, tolerance) {
    let closest = tolerance;
    let object = null;
    for (const candidate of SATELLITES) {
      if (!satellites.visible(candidate)) continue;
      if (candidate === selected && (satellites.modelVisible() || followMode === 'window')) continue;
      const { position } = catalog.states.get(candidate.id);
      projected.copy(position).project(camera);
      if (Math.abs(projected.z) > 1) continue;
      const distance = Math.hypot(x - (projected.x + 1) * canvasWidth / 2, y - (1 - projected.y) * canvasHeight / 2);
      if (distance >= closest || blocked(position)) continue;
      closest = distance;
      object = candidate;
    }
    if (object) return object;

    pointerNdc.set(2 * x / canvasWidth - 1, 1 - 2 * y / canvasHeight);
    ray.setFromCamera(pointerNdc, camera);
    const earthHit = ray.ray.intersectSphere(earthSphere, hit) ? hit.distanceTo(camera.position) : Infinity;
    const moonHit = ray.ray.intersectSphere(moonSphere, hit) ? hit.distanceTo(camera.position) : Infinity;
    return moonHit < earthHit ? 'moon' : earthHit < Infinity ? 'earth' : null;
  }

  const frame = byId('sim-time');
  const play = byId('play-toggle');
  const rate = byId('time-speed');
  const historyToggle = byId('history-toggle');
  const historyPanel = byId('history-panel');
  const timeline = createTimeline({catalog, clock, selected: () => selected, seek: seekTime, showEvent});
  const layers = byId('layers-toggle');
  const readouts = byId('readouts-toggle');
  function openHistory(enabled) {
    historyToggle.setAttribute('aria-expanded', String(enabled));
    historyPanel.hidden = !enabled;
    if (enabled) {
      if (responsiveHud.matches) {
        openReadouts(false);
        layers.setAttribute('aria-expanded', 'false');
      }
      timeline.update(new Date(clock.time(performance.now())));
    }
  }
  function openReadouts(enabled, restoreFocus = false) {
    readouts.setAttribute('aria-expanded', String(enabled));
    if (enabled) {
      layers.setAttribute('aria-expanded', 'false');
      openHistory(false);
    }
    if (restoreFocus) readouts.focus();
  }
  function chooseSatellite(id) {
    const object = SATELLITES.find(candidate => candidate.id === id);
    if (!object || !satellites.visible(object)) return;
    chooseView('satellite', object);
  }
  for (const button of views) button.addEventListener('click', () => chooseView(button.dataset.view));
  for (const button of filters) button.addEventListener('click', () => {
    filters.forEach(item => pressed(item, item === button));
    satellites.setFilter(button.dataset.orbit);
    if (selected && !satellites.matches(selected)) chooseView('earth');
    lastHud = -Infinity;
  });
  for (const button of stations) button.addEventListener('click', () => chooseSatellite(Number(button.dataset.satellite)));
  picker.addEventListener('change', () => {
    if (picker.value) chooseSatellite(Number(picker.value));
    else if (selected) chooseView('earth');
  });
  byId('clear-track').addEventListener('click', () => {
    chooseView('earth');
    (responsiveHud.matches ? byId('readouts-close') : picker).focus();
  });

  function toggle(id, action, initial = true) {
    const button = byId(id);
    pressed(button, initial);
    button.addEventListener('click', () => {
      const enabled = button.getAttribute('aria-pressed') !== 'true';
      pressed(button, enabled);
      action(enabled);
    });
  }
  toggle('orbit-toggle', enabled => {
    showTracks = enabled;
    satellites.setTracks(enabled);
    moonOrbit.visible = enabled && mode === 'system';
  });
  toggle('labels-toggle', enabled => {
    showLabels = enabled;
    markerLayer.hidden = !enabled;
  });
  toggle('celestial-toggle', enabled => { showSolar = enabled; });
  toggle('meteor-toggle', enabled => sky.setMeteors(enabled, fxTime), !reduced);
  toggle('auto-orbit', enabled => { cinematic(false); autoOrbit = enabled; }, false);
  toggle('aurora-toggle', enabled => { aurora = enabled; });
  byId('cinema').onclick = () => {
    cinematic(!movie);
    if (movie) {
      layers.setAttribute('aria-expanded', 'false');
      openReadouts(false);
      tools.clean(true);
    }
  };

  function syncPlay() {
    play.toggleAttribute('data-paused', clock.paused);
    play.setAttribute('aria-label', clock.paused ? '播放时间' : '暂停时间');
    play.querySelector('span').textContent = clock.paused ? '播放' : '暂停';
    rate.disabled = !clock.replay;
    rate.value = String(clock.rate);
    lastHud = -Infinity;
  }

  function seekTime(value) {
    if (!Number.isFinite(value)) return;
    clock.seek(THREE.MathUtils.clamp(value, Date.now() - HISTORY_WINDOW, Date.now()));
    recenterAfterSeek = mode !== 'earth';
    syncPlay();
  }

  function showEvent(event) {
    openHistory(false);
    openReadouts(false);
    layers.setAttribute('aria-expanded', 'false');
    filters[0].click();
    autoOrbit = controls.autoRotate = false;
    pressed(byId('auto-orbit'), false);
    seekTime(event.start);
    const date = new Date(event.start);
    updatePositions(date);
    catalog.update(date, true);
    chooseView(event.view || 'satellite', SATELLITES.find(o => o.id === event.id) || null, true);
    if (event.follow) setFollow(event.follow);
    if (event.view === 'moon') {
      // For the full-moon highlight, look at the near side from Earth's direction.
      camera.position.copy(moon.position).setLength(moon.position.length() - (canvasWidth < canvasHeight ? 10 : 8.3));
      controls.update();
    }
    recenterAfterSeek = false;
    clock.setRate(event.speed);
    clock.toggle();
    syncPlay();
    toast(event.title + ' · ' + timeline.format(event.at) + ' ' + timeline.zone());
  }

  play.addEventListener('click', () => { clock.toggle(); syncPlay(); });
  rate.addEventListener('change', () => clock.setRate(Number(rate.value)));
  historyToggle.addEventListener('click', () => openHistory(historyPanel.hidden));
  byId('time-now').addEventListener('click', () => {
    clock.reset();
    recenterAfterSeek = mode !== 'earth';
    syncPlay();
  });
  byId('sources-button').addEventListener('click', () => byId('sources-dialog').showModal());
  readouts.addEventListener('click', () => openReadouts(readouts.getAttribute('aria-expanded') !== 'true'));
  byId('readouts-close').addEventListener('click', () => openReadouts(false, true));
  layers.addEventListener('click', () => {
    const enabled = layers.getAttribute('aria-expanded') !== 'true';
    layers.setAttribute('aria-expanded', String(enabled));
    if (enabled) {
      openReadouts(false);
      openHistory(false);
    }
  });

  let pointer = null;
  controls.addEventListener('start', () => {
    if (mission) return;
    cinematic(false);
    transition = null;
    autoOrbit = false;
    pressed(byId('auto-orbit'), false);
  });
  canvas.addEventListener('pointerdown', event => {
    if (mission || !event.isPrimary) {
      pointer = null;
      return;
    }
    if (event.button === 0) pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 6) pointer = null;
    if (event.buttons || mission || host.classList.contains('clean')) { byId('hover-card').hidden = true; return; }
    if (event.pointerType !== 'mouse') return;
    const rect = canvas.getBoundingClientRect();
    const object = pick(event.clientX - rect.left, event.clientY - rect.top, 12);
    canvas.classList.toggle('has-target', !!object);
    const card = byId('hover-card');
    const state = object && catalog.states.get(object.id);
    card.hidden = !state;
    if (state) {
      card.textContent = object.name + '\n' + number.format(state.geodetic.height) + ' km  ·  ' + state.speed.toFixed(2) + ' km/s';
      card.style.left = Math.max(5, Math.min(innerWidth - card.offsetWidth - 8, event.clientX + 14)) + 'px';
      card.style.top = Math.max(5, event.clientY - card.offsetHeight - 8) + 'px';
    }
  });
  canvas.addEventListener('pointerleave', () => {
    canvas.classList.remove('has-target');
    byId('hover-card').hidden = true;
  });
  canvas.addEventListener('pointercancel', () => { pointer = null; });
  canvas.addEventListener('pointerup', event => {
    const clicked = pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <= 6;
    pointer = null;
    if (!clicked || mission) return;
    byId('hover-card').hidden = true;
    if (host.classList.contains('clean')) { tools.clean(false); return; }
    if (followMode === 'window') return;
    const rect = canvas.getBoundingClientRect();
    const result = pick(event.clientX - rect.left, event.clientY - rect.top, event.pointerType === 'touch' ? 19 : 12);
    if (typeof result === 'string') chooseView(result);
    else if (result) {
      chooseView('satellite', result);
      if (responsiveHud.matches) openReadouts(true);
    }
  });

  const sourceLabels = {
    online: 'CelesTrak 在线根数', cache: 'CelesTrak 浏览器缓存', snapshot: 'CelesTrak 内置快照',
    satchecker: 'IAU CPS SatChecker 历史根数', archive: 'CelesTrak 历史存档', server: 'CelesTrak · VPS 周度采集',
  };
  const degrees = (angle, positive, negative) => (Math.abs(angle) / DEG).toFixed(1) + '°' + (angle < 0 ? negative : positive);

  function updateHud(date) {
    const time = timeline.format(date);
    setText(frame, time);
    frame.dateTime = date.toISOString();
    if (!historyPanel.hidden) timeline.update(date);
    const active = SATELLITES.filter(object => catalog.states.has(object.id));
    const filteredCount = active.filter(satellites.matches).length;
    const online = active.filter(object => catalog.records.get(object.id).source === 'online').length;
    const fromServer = active.filter(object => catalog.records.get(object.id).source === 'server' &&
      catalog.recentServerFeed(object.group)).length;
    const hasCache = active.some(object => catalog.records.get(object.id).source === 'cache');
    const dataStatus = clock.replay ? '历史回放' :
      catalog.loading ? '正在同步根数' : !active.length ? '轨道数据不可用' :
      fromServer ? fromServer === active.length ? 'VPS 周度根数' : 'VPS 部分更新' :
      serverOnly && catalog.archivedAt ? 'VPS 历史档案' :
      online === active.length ? 'CelesTrak 在线' : online ? '部分在线根数' :
      hasCache ? '浏览器缓存' : '内置轨道档案';
    setText(byId('feed-status'), dataStatus);
    byId('feed-light').dataset.state = clock.replay ? 'history' :
      fromServer || (online && online === active.length) ? 'online' : active.length ? 'cached' : 'empty';
    setText(byId('track-count'), filteredCount + ' 个目标');

    for (const button of stations) {
      const id = Number(button.dataset.satellite);
      button.disabled = !catalog.states.has(id);
      pressed(button, selected?.id === id);
    }
    document.querySelector('.station-list').hidden = !satellites.matches(stationObjects[0]);
    for (const option of Array.from(picker.options).slice(1)) {
      const object = SATELLITES.find(item => item.id === Number(option.value));
      option.disabled = !satellites.visible(object);
      option.hidden = option.disabled;
    }
    picker.disabled = ![...picker.options].some(option => option.value && !option.disabled);
    const value = selected && selected.group !== 'STATIONS' ? String(selected.id) : '';
    if (picker.value !== value) picker.value = value;

    const message = byId('orbit-message');
    const unavailable = clock.replay ? '这段时间缺少有效根数。' : '暂未取得可用的卫星轨道根数。';
    const note = gap ? '已保留 ' + selected.name + '，可在时间轴查找有效区间。' : active.length ? '' : unavailable;
    message.hidden = !note;
    setText(message, note);

    byId('system-telemetry').hidden = Boolean(selected) && !gap;
    byId('satellite-telemetry').hidden = !selected || gap;
    byId('clear-track').hidden = !selected;
    setText(byId('telemetry-title'), selected && !gap ? '轨道推算' : '地月遥测');
    if (selected && !gap) {
      const record = catalog.records.get(selected.id);
      const state = catalog.states.get(selected.id);
      const { geodetic } = state;
      setText(byId('track-name'), selected.name);
      setText(byId('track-id'), 'NORAD ' + selected.id + ' · ' + ORBITS[selected.orbit].label);
      setText(byId('track-altitude'), number.format(geodetic.height));
      setText(byId('track-speed'), state.speed.toFixed(2) + ' km/s');
      setText(byId('track-period'), state.period.toFixed(1) + ' min');
      setText(byId('track-location'), degrees(geodetic.latitude, 'N', 'S') + ' / ' + degrees(geodetic.longitude, 'E', 'W'));
      setText(byId('track-source'), sourceLabels[record.source]);
      const epoch = new Date(record.epoch);
      const hours = Math.floor(Math.abs(date - epoch) / 3600_000);
      byId('track-age').classList.toggle('old', hours >= 72);
      setText(byId('track-age'), '距根数历元 ' + Math.floor(hours / 24) + ' 天 ' + hours % 24 + ' 小时');
      setText(byId('track-epoch'), '历元 ' + timeline.format(epoch) + ' ' + timeline.zone());
      byId('track-epoch').dateTime = epoch.toISOString();
    } else {
      setText(byId('moon-distance'), number.format(moon.position.length() * KM_PER_UNIT));
      setText(byId('moon-light'), (lunarIllumination(date) * 100).toFixed(1) + '%');
      setText(byId('sun-distance'), (solar.worldSun.length() * KM_PER_UNIT / AU_KM).toFixed(4) + ' AU');
    }

    const kmPerPixel = camera.position.distanceTo(controls.target) * KM_PER_UNIT *
      2 * Math.tan(camera.fov * DEG / 2) / canvasHeight;
    const unit = 10 ** Math.floor(Math.log10(kmPerPixel * 95));
    const scale = [1, 2, 5].reduce((best, value) => value * unit / kmPerPixel <= 112 ? value : best, 1) * unit;
    setText(byId('scale-value'), scale < 1 ? number.format(scale * 1000) + ' m' : number.format(scale) + ' km');
    byId('scale-line').style.width = (scale / kmPerPixel).toFixed(1) + 'px';
  }

  function resize() {
    canvasWidth = Math.max(1, host.clientWidth);
    canvasHeight = Math.max(1, host.clientHeight);
    renderer.setSize(canvasWidth, canvasHeight, false);
    camera.aspect = canvasWidth / canvasHeight;
    camera.fov = camera.aspect < 1 ? 48 + (1 - camera.aspect) * 22 : 43;
    camera.updateProjectionMatrix();
    solar.resize(camera);
    sky.resize(camera, canvasWidth, canvasHeight);
    if (!mission && mode === 'system') chooseView('system', null, true);
    mission?.resize();
    lastHud = -Infinity;
  }

  function updatePositions(date) {
    solar.update(date, sun);
    light.position.copy(sun).multiplyScalar(1000);
    moonPosition(date, moon.position);
    bodyRotation('Moon', date, moon.quaternion);
    bodyRotation('Earth', date, globe.quaternion);
    if (Math.abs(date - lastLunarPath) >= 21_600_000) {
      moonOrbit.geometry.setFromPoints(lunarPath(date));
      moonOrbit.geometry.computeBoundingSphere();
      lastLunarPath = +date;
    }
  }

  const flags = ['orbit-toggle','labels-toggle','celestial-toggle','meteor-toggle','aurora-toggle'];
  function capture() {
    const vector = v => v.toArray().map(value => Number(value.toFixed(9))).join(',');
    return new URLSearchParams({
      view:mode, at:new Date(lastPositions).toISOString(), id:selected?.id || '', lens:followMode,
      name:selected?.name || {earth:'地球', moon:'月球', system:'地月全景'}[mode],
      eye:vector(camera.position), focus:vector(controls.target),
      layers:flags.map(key => byId(key).getAttribute('aria-pressed') === 'true' ? '1' : '0').join(''),
    });
  }
  function restore(params) {
    const view = params.get('view');
    const object = SATELLITES.find(o => o.id === Number(params.get('id')));
    const stamp = Date.parse(params.get('at'));
    if (!Number.isFinite(stamp) || stamp < Date.now() - HISTORY_WINDOW || stamp > Date.now() + MINUTE ||
        !['earth','moon','system','satellite'].includes(view) || (view === 'satellite' && !object)) {
      toast('链接无效或已超出 90 天回放窗口');
      return;
    }
    cinematic(false);
    autoOrbit = false;
    pressed(byId('auto-orbit'), false);
    filters[0].click();
    const layerBits = params.get('layers');
    if (/^[01]{5}$/.test(layerBits)) flags.forEach((key,i) => {
      if ((byId(key).getAttribute('aria-pressed') === 'true') !== (layerBits[i] === '1')) byId(key).click();
    });
    requestedView = {view, object, params};
    seekTime(stamp);
    recenterAfterSeek = true;
    openReadouts(false);
    openHistory(false);
  }
  function applyView() {
    const {view, object, params} = requestedView;
    requestedView = null;
    chooseView(view, view === 'satellite' ? object : null, true);
    const lens = params.get('lens');
    if (selected && ['track','chase','window','ground'].includes(lens)) setFollow(lens);
    if (gap || followMode === 'window') return;
    const coords = key => (params.get(key) || '').split(',').map(Number);
    const eye = coords('eye'), target = coords('focus');
    if ([eye,target].every(a => a.length === 3 && a.every(x => Number.isFinite(x) && Math.abs(x) <= 2500))) {
      const center = new THREE.Vector3(...target);
      if (center.distanceTo(controls.target) > .05) return;
      camera.position.fromArray(eye).sub(center).add(controls.target);
      controls.update();
    }
  }
  function drawSky(exodus) {
    sky.render(renderer, camera, fxTime, {
      sun, showSolar, worldSun: solar.worldSun, earthRadius: EARTH_RADIUS,
      moonPosition: moon.position, moonRadius: MOON_RADIUS, exodus,
    });
  }
  async function enterMission() {
    if (missionPending || mission) return;
    missionPending = true;
    const resume = clock.suspend();
    const saved = {
      eye:camera.position.clone(), target:controls.target.clone(), up:camera.up.clone(),
      near:camera.near, enabled:controls.enabled, auto:controls.autoRotate, at:performance.now(),
    };
    controls.enabled = controls.autoRotate = false;
    transition = null;
    host.classList.remove('idle');
    byId('hud').hidden = markerLayer.hidden = byId('porthole').hidden = byId('hover-card').hidden = true;
    byId('status').hidden = false;
    byId('status').lastElementChild.textContent = '正在载入 2075 年模拟档案';
    satellites.setEnabled(false);
    moonOrbit.visible = false;
    const date = new Date(lastPositions);
    const leave = () => {
      mission?.dispose();
      mission = null;
      missionPending = false;
      resume();
      projection(saved.near);
      camera.up.copy(saved.up);
      camera.position.copy(saved.eye);
      controls.target.copy(saved.target);
      camera.lookAt(controls.target);
      controls.enabled = saved.enabled;
      controls.autoRotate = saved.auto;
      movieAt += performance.now() - saved.at;
      byId('hud').hidden = false;
      byId('status').hidden = true;
      markerLayer.hidden = !showLabels;
      satellites.setEnabled(true);
      moonOrbit.visible = showTracks && mode === 'system';
      paintFollow();
      lastHud = lastPositions = -Infinity;
    };
    try {
      const {openMission} = await import('./mission.js');
      camera.up.copy(up);
      projection(.08);
      mission = await openMission({scene, camera, controls, sun, moon, globe, renderer, reduced, lowPower,
        date, leave, drawSky:() => drawSky(true)});
      byId('status').hidden = true;
      missionPending = false;
    } catch (error) {
      console.error(error);
      leave();
      toast('模拟资源暂不可用，已恢复观测');
    }
  }

  const tools = setupObserverTools({host, capture, restore, onSecret: enterMission, isSecret: () => !!mission || missionPending, toast});
  const start = new Date(clock.time(performance.now()));
  resize();
  updatePositions(start);
  chooseView('earth', null, true);
  new ResizeObserver(resize).observe(host);
  byId('hud').hidden = false;
  byId('status').hidden = true;
  archiveReady.then(archive => {
    catalog.setArchive(archive);
    lastHud = -Infinity;
    tools.readHash();
  });
  let archiveChecked = Date.now();
  async function refreshFeed() {
    if (document.hidden) return;
    if (Date.now() - archiveChecked >= 15 * MINUTE) {
      archiveChecked = Date.now();
      const updated = await fetchJson(ARCHIVE_URL);
      if (catalog.setArchive(updated)) lastHud = -Infinity;
    }
    await catalog.refresh();
  }
  refreshFeed();
  document.addEventListener('visibilitychange', refreshFeed);
  setInterval(refreshFeed, 60_000);

  let previous = performance.now(), lastRender = -Infinity, invalidated = true;
  controls.addEventListener('change', () => { invalidated = true; });
  host.addEventListener('click', () => { invalidated = true; });
  renderer.setAnimationLoop(now => {
    const elapsed = Math.max(0, (now - previous) / 1000);
    previous = now;
    if (missionPending || document.hidden) return;
    if (mission) {
      try { mission.update(Math.min(.25, elapsed)); }
      catch (error) { console.error(error); mission.exit(); toast('模拟中断，已恢复观测'); }
      return;
    }
    if (clock.paused && !invalidated && !movie && !transition && !autoOrbit && !recenterAfterSeek &&
        catalogRevision === catalog.revision && now - lastRender < 250) return;
    lastRender = now;
    invalidated = false;
    if (!clock.paused) fxTime += Math.min(.25, elapsed);
    const replay = clock.replay;
    const date = new Date(clock.time(now));
    const reachedPresent = replay !== clock.replay;
    if (reachedPresent) syncPlay();
    if (+date !== lastPositions || catalogRevision !== catalog.revision || recenterAfterSeek || reachedPresent) {
      updatePositions(date);
      catalog.update(date, clock.replay);
      const lost = !!selected && !catalog.states.has(selected.id);
      if (lost !== gap || (recenterAfterSeek && mode !== 'earth')) chooseView(mode, selected, true);
      if (requestedView) applyView();
      recenterAfterSeek = false;
      lastPositions = +date;
      catalogRevision = catalog.revision;
    }

    updateCamera(now, Math.min(.05, elapsed));
    satellites.update(date, {camera, sun, globe});
    globe.userData.update({date, elapsed:fxTime, ice:0, ignition:0, aurora, lowPower});
    renderer.clear();
    drawSky(false);
    if (showSolar) {
      renderer.clearDepth();
      solar.render(renderer, camera);
    }
    renderer.clearDepth();
    renderer.render(scene, camera);
    updateMarkers();
    if (now - lastHud >= 220) {
      updateHud(date);
      lastHud = now;
    }
  });
}

init().catch(error => {
  console.error(error);
  byId('status').textContent = '星图加载失败。请刷新页面，并检查浏览器的 WebGL 2 支持。';
});
