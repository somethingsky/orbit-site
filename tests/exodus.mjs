// node --test tests/exodus.mjs  (Node 24, no browser or external requests)
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve(id, context, next) {
    if (id !== 'three') return next(id, context);
    return { shortCircuit: true, url: new URL('../vendor/three.module.js', import.meta.url).href };
  },
});
const THREE = await import('three');
const { createExodus } = await import('../exodus.js');
const { flightFrame, flights, logbook, intro } = await import('../flight-log.js');
const { EARTH_RADIUS, bodyRotation, helioPosition, moonPosition } = await import('../astronomy-model.js');

function setup({ mobile = false, reduced = false, lowPower = false, season } = {}) {
  const scene = new THREE.Scene();
  const globe = new THREE.Group(), moon = new THREE.Mesh();
  scene.add(globe, moon);
  const camera = new THREE.PerspectiveCamera(mobile ? 60 : 43, mobile ? 390 / 844 : 16 / 9, .08, 2700);
  const controls = { target: new THREE.Vector3(), minDistance: .62, maxDistance: 1650 };
  const date = new Date(season ?? (mobile ? '2026-06-19T04:30Z' : '2026-12-12T16:00Z'));
  const sun = helioPosition('Earth', date).negate().normalize();
  bodyRotation('Earth', date, globe.quaternion);
  moonPosition(date, moon.position);
  camera.position.copy(moon.position).addScalar(6);
  controls.target.copy(moon.position);
  const sceneArgs = { scene, globe, moon, camera, controls, sun, reduced, lowPower };
  let elapsed = 0;
  const stage = createExodus(sceneArgs);
  function update(phase, t, free = false) {
    elapsed += .05;
    const frame = flightFrame(phase, t * (intro[phase]?.[0] ?? 3.5));
    stage.update({...frame, free, elapsed});
    scene.updateMatrixWorld();
  }
  return { ...sceneArgs, stage, update };
}

const places = logbook;
for (const flags of [{}, { mobile: true, lowPower: true }, { mobile: true, reduced: true }]) {
  const mode = flags.lowPower ? 'mobile economy' : flags.reduced ? 'reduced motion' : 'desktop';
  test('all cinematic transitions keep a finite pose outside Earth, ' + mode, () => {
    const { scene, camera, controls, moon, sun, stage, update } = setup(flags);
    for (const phase of ['elevator', 'lunar', 'ready', 'ignite', 'depart', ...places, 'voyage']) {
      for (let i = 0; i <= 40; i++) {
        update(phase, i / 40, places.includes(phase) && (flags.reduced || i === 40));
        assert.ok(camera.position.length() > EARTH_RADIUS);
        assert.ok(camera.position.distanceTo(controls.target) > camera.near);
        assert.ok(camera.matrixWorldInverse.elements.every(Number.isFinite));
        scene.traverseVisible(o => assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
      }
      if (phase === 'voyage' || phase === 'lunar') {
        const lunar = phase === 'lunar';
        const point = (lunar ? moon.position.clone() : sun.clone().multiplyScalar(13.4)).project(camera);
        assert.ok(Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && Math.abs(point.z) < 1);
        assert.equal(moon.visible, lunar);
        if (lunar) {
          const sight = moon.position.clone().sub(camera.position).normalize();
          assert.ok(sight.cross(camera.position).length() > EARTH_RADIUS);
        }
      }
    }
    stage.dispose();
  });
}

test('skipping to flight enables all 10,000 surface nozzles and releases camera control', () => {
  const { scene, globe, sun, stage, update, camera } = setup({ lowPower: true });
  const visible = () => {
    const batches = [];
    scene.traverseVisible(o => {
      if (o.geometry?.isInstancedBufferGeometry) batches.push(o);
    });
    return batches;
  };
  assert.equal(visible().length, 0);
  update('ready', 1);
  assert.equal(visible().length, 0);
  update('voyage', 1, true);
  const jets = visible().find(mesh => mesh.geometry.instanceCount === 10000);
  assert.ok(jets);
  assert.equal(jets.material.uniforms.firing.value, 1);
  const site = jets.geometry.attributes.site;
  const p = new THREE.Vector3();
  for (let i = 0; i < site.count; i++) {
    p.fromBufferAttribute(site, i).applyQuaternion(globe.quaternion);
    assert.ok(Math.abs(p.length() - 1) < 1e-6 && p.dot(sun) > .5);
  }
  camera.position.set(15, 14, 17);
  update('voyage', 1, true);
  assert.deepEqual(camera.position.toArray(), [15, 14, 17]);
  stage.dispose();
});

test('leaving after every encounter frees shared GPU resources once and restores the lunar scene', () => {
  const { scene, globe, moon, controls, stage, update } = setup();
  const position = moon.position.clone(), rotation = globe.quaternion.clone();
  for (const phase of places) update(phase, 1, true);
  const resources = new Set();
  scene.traverse(o => {
    if (o === moon) return;
    if (o.isInstancedMesh) resources.add(o);
    if (o.geometry) resources.add(o.geometry);
    if (o.material) resources.add(o.material);
  });
  const disposed = [];
  for (const value of resources) value.addEventListener('dispose', () => disposed.push(value));
  stage.dispose();
  assert.equal(disposed.length, resources.size);
  assert.equal(new Set(disposed).size, resources.size);
  assert.equal(globe.children.length, 0);
  assert.deepEqual(scene.children, [globe, moon]);
  assert.ok(moon.visible && moon.position.equals(position) && globe.quaternion.equals(rotation));
  assert.equal(controls.minDistance, .62);
  assert.equal(controls.maxDistance, 1650);
});

test('the manual stop separates the 2058 emergency start from full outward thrust', () => {
  assert.deepEqual(logbook.map(id => flights[id].year), [2044, 2058, 2058, 2065, 2070, 2075, 2078, 2165]);
  assert.equal(intro.lunar[1], 'ready');
  assert.equal(intro.ready, undefined);
  assert.equal(flightFrame('ready', 90).ignition, 0);
  assert.equal(flightFrame('ignite', 7).ignition, .7);
  assert.equal(flightFrame('depart', 0).ignition, .7);
  assert.equal(flightFrame('depart', 7).ignition, 1);
  const frames = logbook.map(id => flightFrame(id, 4, true));
  frames.push(flightFrame('centuries', 40, true));
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i].au >= frames[i-1].au);
    assert.ok(frames[i].solarRadius <= frames[i-1].solarRadius);
  }
  assert.ok(frames[6].solarRadius * 360 / Math.PI < .064);
  assert.equal(flightFrame('centuries', 60, true, true).year, 2165);
});

test('a warning affects brightness only, Sun direction and apparent radius agree with the HUD', () => {
  for (const season of ['2026-03-20','2026-06-21','2026-09-22','2026-12-21']) {
    for (const mobile of [false, true]) {
      const {scene, stage, update, camera, moon, sun} = setup({season, mobile, lowPower:mobile});
      for (const phase of ['solar', 'centuries']) {
        update(phase, 1, true);
        assert.equal(moon.visible, false);
        const star = scene.getObjectByName('Sun / distant observer');
        const offset = star.position.clone().sub(camera.position);
        const radius = star.material.uniforms.radius.value * star.scale.x;
        const angle = Math.atan2(radius, offset.length());
        assert.ok(Math.abs(angle - flightFrame(phase, 3.5).solarRadius) < 1e-8);
        assert.ok(offset.normalize().distanceTo(sun) < 1e-8);
        assert.ok(offset.clone().cross(camera.position).length() > EARTH_RADIUS);
        const point = star.position.clone().project(camera);
        assert.ok(Math.abs(point.x) < .94 && Math.abs(point.y) < .75 && Math.abs(point.z) < 1);
        assert.ok(camera.position.dot(sun) < 0);
      }
      stage.dispose();
    }
  }
});

test('flight leg goes away from the Sun and no departure lines are left a century later', () => {
  const {scene, stage, sun, update} = setup();
  update('voyage', 1, true);
  const courses = [];
  scene.traverseVisible(o => { if (o.isLine && !o.material.isLineDashedMaterial) courses.push(o); });
  assert.equal(courses.length, 1);
  const vertices = courses[0].geometry.attributes.position;
  let radius = 0;
  for (let i = 1; i < vertices.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(vertices, i);
    assert.ok(p.dot(sun) < radius);
    radius = p.dot(sun);
  }
  update('centuries', 1, true);
  scene.traverseVisible(o => assert.ok(!o.isLine && o.name !== '2058 / lunar debris'));
  stage.dispose();
});
