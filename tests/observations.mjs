// Run with Node 24: node --test tests/observations.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const file = path => new URL('../' + path, import.meta.url);
const json = path => JSON.parse(readFileSync(file(path), 'utf8'));
registerHooks({
  resolve(id, context, next) {
    if (id === 'three') return { shortCircuit: true, url: file('vendor/three.module.js').href };
    return next(id, context);
  },
});
const THREE = await import('three');
const { DAY, EARTH_RADIUS, bodyRotation, helioPosition } = await import('../astronomy-model.js');
const { SatelliteCatalog, SATELLITES } = await import('../satellites.js');
const { createSatelliteLayer } = await import('../satellite-layer.js');
const { findEvents } = await import('../timeline.js');
const { stationFootprint } = await import('../station-view.js');
const archive = json('data/satellite-history.json');
const catalog = () => new SatelliteCatalog(json('assets/satellites.json'), archive, { serverOnly: true });
const date = new Date('2026-11-25T23:24:00Z');

test('replay sampling respects all element changes and leaves the displayed state intact', () => {
  const c = catalog();
  c.update(date, true);
  const records = JSON.stringify([...c.records]);
  for (const { id } of SATELLITES) {
    const state = c.states.get(id);
    assert.ok(state.position.distanceTo(c.sample(id, date).position) < 1e-10);
    assert.ok(Math.abs(state.velocityDirection.length() - 1) < 1e-10);
    const intervals = c.coverage(id);
    assert.equal(intervals.length, archive.objects[id].length);
    for (const [i, { start, end, epoch }] of intervals.entries()) {
      assert.equal(start, epoch);
      assert.ok(start < end && (!i || intervals[i - 1].end <= start));
      assert.equal(c.elementAt(id, start, true).epoch, epoch);
      assert.equal(c.elementAt(id, end - 1, true).epoch, epoch);
      assert.equal(c.elementAt(id, end, true)?.epoch, intervals[i + 1]?.start === end ? end : undefined);
    }
  }
  assert.equal(JSON.stringify([...c.records]), records);
});

test('a history gap stays empty until the next epoch, including the weekly expiry boundary', () => {
  const id = 48274, epoch = +date;
  const row = archive.objects[id][0].slice(1, -1);
  const objects = { [id]: [[epoch, ...row, 'satchecker'], [epoch + 5 * DAY, ...row, 'celestrak']] };
  const c = new SatelliteCatalog(null, { ...archive, objects }, { serverOnly: true });
  assert.equal(c.sample(id, epoch - 1), null);
  assert.ok(c.sample(id, epoch + 3 * DAY));
  assert.equal(c.sample(id, epoch + 3 * DAY + 1), null);
  assert.ok(c.sample(id, epoch + 5 * DAY));
  assert.ok(c.sample(id, epoch + 15 * DAY));
  assert.equal(c.sample(id, epoch + 15 * DAY + 1), null);
});

test('both stations switch between metre-scale models, orbital and rotating ground tracks', () => {
  const c = catalog();
  c.update(date, true);
  const scene = new THREE.Scene(), globe = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  const sun = helioPosition('Earth', date).negate().normalize();
  bodyRotation('Earth', date, globe.quaternion);
  const layer = createSatelliteLayer(scene, c, 1);
  const root = scene.getObjectByName('Satellites');
  const update = mode => { layer.setMode(mode); layer.update(date, { camera, sun, globe }); };
  const lines = () => root.children.filter(item => item.visible && item.isLine);
  for (const [id, name, span] of [[25544, 'ISS', 108.5], [48274, 'Tiangong', 55.8]]) {
    const { position } = c.states.get(id);
    layer.select(SATELLITES.find(o => o.id === id));
    camera.position.copy(position).addScalar(.0001);
    update('chase');
    const model = scene.getObjectByName(name);
    assert.ok(model.visible && layer.modelVisible());
    assert.equal(lines().length, 0);
    const box = new THREE.Box3();
    for (const part of model.children) {
      part.geometry.computeBoundingBox();
      box.union(part.geometry.boundingBox);
    }
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(model.scale.x * 1e6);
    assert.ok(Math.abs(Math.max(size.x, size.z) - span) < .5);
    update('window');
    assert.ok(!model.visible && !layer.modelVisible());
    camera.position.copy(position).setLength(18);
    update('ground');
    const marker = root.children.find(item => item.visible && item.isMesh);
    assert.ok(marker.position.clone().normalize().distanceTo(position.clone().normalize()) < .004);
    assert.ok(lines().some(line => line.material.isLineDashedMaterial));
    const ground = lines().find(line => line.quaternion.equals(globe.quaternion));
    const path = ground.geometry.attributes.position;
    const nadir = new THREE.Vector3().fromBufferAttribute(path, (path.count - 1) / 2);
    assert.ok(nadir.applyQuaternion(globe.quaternion).distanceTo(marker.position) < .00001);
    update('track');
    assert.ok(!marker.visible && lines().some(line => line.material.defines.SELECTED_TRACK));
    layer.setTracks(false);
    update('track');
    assert.equal(lines().length, 0);
    layer.setTracks(true);
  }
  layer.setEnabled(false);
  assert.equal(root.visible, false);
});

test('highlights select sunlit coast and night views, a city, both shadow transitions and lunar events', async () => {
  const c = catalog(), now = Date.parse('2026-12-08T16:00:00Z');
  const events = await findEvents(c, now);
  assert.equal(events.length, 7);
  assert.deepEqual(events.filter(e => !e.id).map(e => e.view).sort(), ['moon', 'system']);
  assert.equal(events.find(e => e.follow === 'ground').id, 48274);
  assert.deepEqual(events.slice(0,2).map(e => e.follow), ['window','chase']);
  for (const {id, at, start, speed, follow} of events.slice(0,2)) {
    assert.equal(speed, 1);
    assert.equal(at - start, 15000);
    const spot = stationFootprint(c.sample(id, at), follow, new Date(at));
    assert.ok(follow === 'window' ? spot.light >= .32 : spot.light <= -.32);
  }
  const shadow = time => {
    const { position } = c.sample(25544, time);
    const sun = helioPosition('Earth', new Date(time)).negate().normalize();
    return position.dot(sun) < 0 && position.cross(sun).length() < EARTH_RADIUS;
  };
  const transitions = [];
  for (const e of events) {
    assert.ok(e.start < e.at && e.at <= now && e.start >= now - 90 * DAY && e.speed > 0);
    if (!e.id) continue;
    for (let t = e.start; t <= e.at; t += 60_000) assert.ok(c.sample(e.id, t));
    if (e.id === 25544 && e.speed === 60) {
      assert.notEqual(shadow(e.at), shadow(e.at + 1000));
      transitions.push(shadow(e.at));
    }
  }
  assert.deepEqual(transitions.sort(), [false, true]);
});
