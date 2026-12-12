import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

registerHooks({
  resolve(id, ctx, next) {
    if (id !== 'three') return next(id, ctx);
    return {shortCircuit:true, url:new URL('../vendor/three.module.js', import.meta.url).href};
  },
});
const THREE = await import('three');
const {createEarthDetail, pageId, visiblePages} = await import('../earth-detail.js');
const {EARTH_RADIUS} = await import('../astronomy-model.js');
const identity = new THREE.Quaternion();

function overhead() {
  const camera = new THREE.PerspectiveCamera(43, 16/9, .008, 2700);
  camera.position.set(EARTH_RADIUS + .42, 0, 0);
  camera.lookAt(0, 0, 0);
  return camera;
}

test('both packed grids are complete, with the expected non-transparent WebP layout', () => {
  const path = new URL('../assets/earth/', import.meta.url);
  assert.equal(readdirSync(path).length, 1280);
  for (const [prefix, count, width, height] of [['s',1152,912,1824],['c',128,528,528]]) {
    for (let i = 0; i < count; i++) {
      const name = prefix+i+'.webp';
      const data = readFileSync(new URL(name, path));
      assert.equal(data.toString('ascii',0,4),'RIFF',name);
      assert.equal(data.readUInt32LE(4)+8, data.length,name);
      assert.equal(data.toString('ascii',8,16),'WEBPVP8 ',name);
      assert.equal(data.readUInt16LE(26) & 16383,width,name);
      assert.equal(data.readUInt16LE(28) & 16383,height,name);
    }
  }
});

test('geographic indexing matches the globe at both poles and across the date line', () => {
  assert.equal(pageId(1,1,48), 0);
  assert.equal(pageId(-.00001,1,48), 47);
  assert.equal(pageId(.99999,0,48), 1151);
  const camera = overhead();
  const west = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), Math.PI);
  const {surface} = visiblePages(camera, west, 0);
  assert.deepEqual(new Set(surface.map(id => id%48)), new Set([47,0]));
});

test('requests track the window sightline, clouds drift independently, space needs no pages', () => {
  const camera = overhead();
  camera.lookAt(EARTH_RADIUS + .42 - .43, 0, -.90);
  const a = visiblePages(camera, identity, 0);
  const b = visiblePages(camera, identity, .5);
  assert.ok(a.surface.length > 0 && a.surface.length < 25);
  assert.deepEqual(a.surface, b.surface);
  assert.notDeepEqual(a.clouds, b.clouds);
  assert.ok(a.surface.some(id => id%48 > 24));
  camera.lookAt(10,0,0);
  assert.deepEqual(visiblePages(camera, identity, 0), {surface:[],clouds:[]});
});

test('a missing tile can never hide the base globe, retries are bounded, exit aborts stale work', async t => {
  const detail = createEarthDetail(true, 4);
  const {uniforms} = detail;
  let requests = 0, now = 100;
  const signals = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, {signal}) => {
    assert.match(url.pathname, /\/assets\/earth\/[cs]\d+\.webp$/);
    requests++;
    if (requests === 1) return {ok:false, status:404};
    signals.push(signal);
    return new Promise((_,reject) => signal.addEventListener('abort', () => reject(Error('abort'))));
  });
  const camera = overhead();
  detail.update(null, identity, 0);
  assert.equal(requests, 0);
  detail.update(camera, identity, 0);
  await setImmediate();
  assert.equal(requests, 4); // 2 ground + 1 cloud loading, 1 failed
  now += 300;
  detail.update(camera, identity, 0);
  assert.equal(requests, 4);
  assert.equal(uniforms.landAtlas.value, null);
  assert.ok(uniforms.landPages.value.image.data.every(value => !value));
  camera.position.set(20,0,0);
  detail.update(camera, identity, 0);
  assert.equal(uniforms.detail.value, 0);
  assert.ok(signals.every(signal => signal.aborted));
  await setImmediate();
  assert.equal(requests, 4);
});
