import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { setupMusic } from '../mission-music.js';

// Exercise the browser controls without requesting or bundling the recording.
function cockpit(t) {
  const tracks = [], frames = new Map();
  let now = 0, id = 0;
  t.mock.method(performance, 'now', () => now);
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  globalThis.Audio = class {
    paused = true;
    volume = 1;
    currentTime = 0;
    constructor() { tracks.push(this); }
    play() {
      this.paused = false;
      this.pending = Promise.withResolvers();
      return this.pending.promise;
    }
    pause() { this.paused = true; }
    removeAttribute(key) { delete this[key]; }
    load() {}
  };
  t.after(() => {
    delete globalThis.Audio;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const button = {textContent:'片尾原声', setAttribute(key, value) { this[key] = String(value); }};
  const status = {textContent:''};
  const time = {textContent:''};
  const elements = {'[data-music]':button, '[data-music-status]':status, '[data-music-time]':time};
  const music = setupMusic({querySelector: key => elements[key]});
  async function advance() {
    await setImmediate();
    now += 3000;
    for (const [key, fn] of [...frames]) if (frames.delete(key)) fn(now);
  }
  async function playing() {
    const track = tracks.at(-1);
    track.pending.resolve();
    await advance();
    return track;
  }
  return {button, status, time, music, tracks, frames, advance, playing};
}

test('muting before launch skips the audio request', t => {
  const {tracks, button, music} = cockpit(t);
  button.onclick();
  music.start();
  assert.equal(button['aria-pressed'], 'false');
  assert.equal(tracks.length, 0);
});

test('soundtrack loads from the site on launch and stops on exit', async t => {
  const {tracks, frames, playing, music, button, time, advance} = cockpit(t);
  assert.equal(tracks.length, 0);
  music.start();
  const track = await playing();
  assert.equal(track.src, new URL('../soundtrack/new-journey.mp3', import.meta.url).href);
  assert.equal(track.loop, true);
  assert.equal(track.paused, false);
  assert.ok(track.volume > 0);
  assert.equal(button['aria-pressed'], 'true');
  track.currentTime = 63.5;
  track.ontimeupdate();
  assert.equal(time.textContent, '1:03');
  music.stop();
  await advance();
  assert.equal(track.paused, true);
  assert.ok(!track.src);
  assert.equal(frames.size, 0);
});

test('rapid toggles cannot leave overlapping tracks or a stale fade', async t => {
  const {tracks, music, button, playing, advance} = cockpit(t);
  music.start();
  await playing();
  button.onclick();
  button.onclick();
  const current = await playing();
  await advance();
  assert.equal(tracks.filter(track => !track.paused).length, 1);
  assert.equal(current.paused, false);
  assert.ok(current.volume > 0);
  button.onclick();
  await advance();
  assert.ok(tracks.every(track => track.paused));
});

test('a failed play resets the control and allows retry', async t => {
  const {button, music, tracks, playing, status, advance} = cockpit(t);
  music.start();
  tracks.at(-1).pending.reject(new Error('network unavailable'));
  await advance();
  assert.equal(button['aria-pressed'], 'false');
  assert.ok(status.textContent);
  button.onclick();
  const track = await playing();
  assert.equal(button['aria-pressed'], 'true');
  track.onerror();
  assert.ok(track.paused && !track.src);
});

test('late playback completion after exit cannot restart a fade', async t => {
  const {music, tracks, advance, frames} = cockpit(t);
  music.start();
  music.stop();
  tracks[0].pending.resolve();
  await advance();
  assert.equal(tracks[0].paused, true);
  assert.equal(frames.size, 0);
});
