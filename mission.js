import * as THREE from 'three';
import { createExodus } from './exodus.js';
import { setupMusic } from './mission-music.js';

import { flights, logbook, intro, flightFrame } from './flight-log.js';

const markup = `
  <header>
    <div class="ex-wordmark"><i></i> PROJECT <b>EXODUS</b><small>启航计划　 /　科幻模拟</small></div>
    <div class="ex-actions">
      <button data-auto hidden>暂停巡航</button>
      <button data-music aria-pressed="true" title="启动模拟时播放阿鲲《开启新征程》，可随时暂停或继续">♫ 原声 开</button>
      <button data-sound aria-pressed="false" title="发动机音效与普通话播报">音效 关</button>
      <button data-exit>退出模拟 <kbd>Esc</kbd></button>
    </div>
  </header>
  <div class="ex-terminal">
    <div class="ex-code">DEEP SPACE OBSERVATORY　 /　FILE 07</div>
    <h2>启航计划</h2>
    <p>太阳的异常活动，将改变一颗行星的航向。</p>
    <ol class="ex-prologue">
      <li><time>2026</time>观测站记录到异常太阳风暴</li>
      <li><time>2030</time>推动地球离开太阳系的方案启动</li>
      <li><time>2044</time>前传档案开启 · 赤道太空电梯</li>
    </ol>
    <button class="ex-primary" data-start>启动模拟　 →</button>
  </div>
  <aside class="ex-stats" hidden>
    <b>FLIGHT DATA　 /　航行参数</b>
    <div class="ex-grid"><span>发动机阵列</span><strong data-count>0 / 10,000</strong>
      <span>地球自转</span><strong data-spin>制动中</strong>
      <span>距日示意</span><strong data-distance>1.0 AU</strong>
      <span>太阳视直径</span><strong data-angle>0.533°</strong></div>
    <div class="ex-bar" aria-hidden="true"><i></i></div>
  </aside>
  <section class="ex-prompt" hidden>
    <div class="ex-code" data-step></div>
    <h2 data-title></h2><p data-subtitle></p>
    <button class="ex-primary" data-ignite hidden>确认点火　 ↑</button>
    <button data-skip>跳过运镜</button>
    <nav aria-label="按年份查看启航档案"></nav>
  </section>
  <footer>
    <span>虚构模拟 · 距离与航线为示意</span>
    <div class="ex-track"><span data-music-status role="status"></span><span data-music-time></span></div>
    <span data-help>观测时间已冻结</span>
  </footer>
`;

function soundscape() {
  let ctx, gain, rumble, voice, enabled = false, speaking = false;
  const speech = window.speechSynthesis;
  function stop() {
    if (speaking && speech) speech.cancel();
    speaking = false;
    if (ctx) {
      const audio = ctx;
      gain.gain.setTargetAtTime(0, ctx.currentTime, .04);
      setTimeout(() => audio.close().catch(() => {}), 240);
      ctx = null;
    }
    enabled = false;
  }
  function cue(phase) {
    if (!enabled || !ctx) return;
    const line = {standby:'已连接启航计划。', ready:'首批发动机已同步。请确认点火。',
      ignite:'应急点火。', depart:'推进阵列接力加速。'}[phase] ?? flights[phase].text;
    rumble.frequency.setTargetAtTime(phase === 'ignite' ? 73 : phase === 'depart' ? 53 : 37, ctx.currentTime, 1.5);
    gain.gain.setTargetAtTime(phase === 'ignite' ? .075 : .032, ctx.currentTime, .45);
    const tone = ctx.createOscillator(), vol = ctx.createGain();
    tone.frequency.value = phase === 'ignite' ? 150 : 630;
    vol.gain.setValueAtTime(.38, ctx.currentTime);
    vol.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .5);
    tone.connect(vol).connect(gain);
    tone.start();
    tone.stop(ctx.currentTime + .55);
    // Use a local Chinese voice only. Keep the caption on screen on other systems.
    if (speech && line) {
      voice = speech.getVoices().find(v => v.localService && /^zh[-_]CN/i.test(v.lang));
      if (!voice || (speech.speaking && !speaking)) return;
      if (speaking) speech.cancel();
      const message = new SpeechSynthesisUtterance(line);
      message.voice = voice;
      message.rate = .88;
      message.volume = .62;
      message.onend = message.onerror = () => { speaking = false; };
      speech.speak(message);
      speaking = true;
    }
  }
  function toggle(phase) {
    if (enabled) { stop(); return false; }
    try {
      ctx = new AudioContext();
      gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
      rumble = ctx.createOscillator();
      rumble.type = 'triangle';
      rumble.frequency.value = 36;
      rumble.connect(gain);
      rumble.start();
      const drone = ctx.createOscillator();
      drone.frequency.value = 56.1;
      drone.connect(gain);
      drone.start();
      ctx.resume().catch(() => {});
      enabled = true;
      cue(phase);
      return true;
    } catch { stop(); return null; }
  }
  return {cue, toggle, stop};
}

async function glow(renderer, lowPower) {
  if (lowPower || !renderer.extensions.has('EXT_color_buffer_float')) return null;
  const [{UnrealBloomPass}, {OutputPass}] = await Promise.all([
    import('./vendor/postprocessing/UnrealBloomPass.js'), import('./vendor/postprocessing/OutputPass.js'),
  ]);
  const target = new THREE.WebGLRenderTarget(1, 1, {type:THREE.HalfFloatType});
  const bloom = new UnrealBloomPass(new THREE.Vector2(128,128), .38, .48, 1.12);
  const output = new OutputPass();
  output.renderToScreen = true;
  function resize() {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const factor = Math.min(1, 1920 / Math.max(size.x,size.y));
    const w = Math.max(64, Math.round(size.x * factor)), h = Math.max(64, Math.round(size.y * factor));
    target.setSize(w,h);
    bloom.setSize(w,h);
  }
  resize();
  return {
    resize,
    start() { renderer.setRenderTarget(target); },
    finish() {
      bloom.render(renderer, null, target, 0, false);
      output.render(renderer, null, target);
    },
    dispose() { renderer.setRenderTarget(null); target.dispose(); bloom.dispose(); output.dispose(); },
  };
}

export async function openMission(options) {
  const {scene, camera, controls, renderer, globe, date, lowPower, reduced, leave, drawSky} = options;
  if (!document.getElementById('mission-style')) {
    const css = document.createElement('link');
    css.id = 'mission-style';
    css.href = new URL('./mission.css?v=15', import.meta.url);
    css.rel = 'stylesheet';
    document.head.append(css);
    await new Promise((resolve, reject) => {
      css.onload = resolve;
      css.onerror = () => { css.remove(); reject(new Error('Mission CSS')); };
    });
  }
  const post = await glow(renderer, lowPower).catch(() => null);
  const stage = createExodus(options);
  const audio = soundscape();
  const root = document.createElement('div');
  root.id = 'mission';
  root.innerHTML = markup;
  document.getElementById('viewport').append(root);
  const el = sel => root.querySelector(sel);
  const music = setupMusic(root);
  const write = (sel, text) => {
    const element = el(sel);
    if (element.textContent !== text) element.textContent = text;
  };
  const nav = el('nav');
  let phase, age = 0, elapsed = 0, active = true, exploring = false, automatic = false;
  const buttons = logbook.map(key => {
    const button = document.createElement('button');
    const chapter = flights[key];
    button.innerHTML = '<time>' + chapter.year + '</time>' + chapter.title;
    button.onclick = () => { setAutomatic(false); go(key); };
    nav.append(button);
    return [key,button];
  });

  function setAutomatic(value) {
    automatic = value && !reduced;
    el('[data-auto]').textContent = automatic ? '暂停巡航' : '继续巡航';
    el('[data-auto]').setAttribute('aria-pressed', String(automatic));
  }
  function go(key, jump = false) {
    // Before the first manual ignition the timeline stops at the command.
    // Once unlocked, the same earlier chapters can be revisited independently.
    if (!exploring && key === 'voyage') {
      exploring = true;
      setAutomatic(!jump);
    }
    phase = key;
    age = jump ? 3.5 : 0;
    controls.enabled = false;
    root.dataset.phase = key;
    el('.ex-terminal').hidden = key !== 'standby';
    el('.ex-stats').hidden = el('.ex-prompt').hidden = key === 'standby';
    el('[data-title]').textContent = flights[key].title;
    el('[data-subtitle]').textContent = flights[key].text;
    el('[data-ignite]').hidden = key !== 'ready';
    el('[data-skip]').hidden = exploring || !intro[key];
    el('[data-skip]').textContent = ['lunar','elevator'].includes(key) ? '跳至点火' : '直接进入航行';
    nav.hidden = !exploring;
    el('[data-auto]').hidden = !exploring || reduced || key === 'centuries';
    if (key === 'centuries') setAutomatic(false);
    for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(key === name));
    if (key === 'ready') el('[data-ignite]').focus({preventScroll:true});
    audio.cue(key);
  }
  el('[data-auto]').onclick = () => setAutomatic(!automatic);
  function manualCamera() { if (exploring) setAutomatic(false); }
  controls.addEventListener('start', manualCamera);
  function keydown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(); }
  }
  document.addEventListener('keydown', keydown, true);
  el('[data-exit]').onclick = leave;
  el('[data-sound]').onclick = event => {
    const on = audio.toggle(phase);
    event.currentTarget.textContent = on == null ? '音效不可用' : on ? '音效 开' : '音效 关';
    event.currentTarget.setAttribute('aria-pressed', String(!!on));
  };
  el('[data-start]').onclick = () => { music.start(); go('elevator'); };
  el('[data-ignite]').onclick = () => go('ignite');
  el('[data-skip]').onclick = () => go(['lunar','elevator'].includes(phase) ? 'ready' : 'voyage', true);
  go('standby');
  el('[data-start]').focus({preventScroll:true});
  return {
    update(dt) {
      elapsed += dt;
      age += dt;
      if (!exploring && intro[phase] && age >= intro[phase][0]) {
        go(intro[phase][1]);
      } else if (exploring && automatic && age >= 12) {
        const next = logbook[logbook.indexOf(phase) + 1];
        if (next) go(next);
      }
      const frame = flightFrame(phase, age, exploring, reduced);
      const { t, year, ice, ignition, au, solarRadius } = frame;
      if (phase !== 'standby') {
        const free = exploring && t >= 1;
        // Hold the composed view long enough to see the lift and lunar approach.
        const move = exploring ? t : Math.min(1, t * 1.65);
        stage.update({...frame, t:move, elapsed, free});
        if (free) {
          controls.enabled = true;
          controls.update(dt);
        }
        const status = phase === 'station' ? '虚构支线' :
          phase === 'solar' || phase === 'centuries' ? '远日回望' :
          phase === 'jupiter' ? '木星危机' : year <= 2058 ? '前传档案' : '离日航行';
        if (phase === 'centuries') write('[data-subtitle]', '离开原轨道第 ' + (year - 2065) + ' 年，太阳渐渐融入星群。');
        write('[data-help]', free ? '拖动旋转 · 滚动缩放' : '观测时间已冻结');
        write('[data-step]', year + ' 年　 /　' + status);
        write('[data-count]', Math.round(10000 * ignition).toLocaleString('en-US') + ' / 10,000');
        write('[data-spin]', year < 2065 ? '制动中' : '已停止');
        write('[data-distance]', au.toFixed(1) + ' AU');
        const angle = solarRadius * 360 / Math.PI;
        write('[data-angle]', angle.toFixed(angle < .01 ? 4 : 3) + '°');
        el('.ex-bar i').style.transform = 'scaleX(' + ignition + ')';
      }
      globe.userData.update({date,elapsed,ice,ignition,aurora:false,lowPower,solarAU:au});
      post?.start();
      renderer.clear();
      drawSky();
      renderer.clearDepth();
      renderer.render(scene,camera);
      post?.finish();
    },
    resize() { post?.resize(); },
    exit: leave,
    dispose() {
      if (!active) return;
      active = false;
      document.removeEventListener('keydown', keydown, true);
      controls.removeEventListener('start', manualCamera);
      music.stop();
      root.remove();
      audio.stop();
      post?.dispose();
      stage.dispose();
    },
  };
}
