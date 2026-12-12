import * as THREE from 'three';
import { createExodus } from './exodus.js';

const stages = {
  standby: ['启航计划', '检测到未归档的时间坐标'],
  freeze: ['漫长的冬夜', '城市电网陆续关闭，地表进入冰封期'],
  ready: ['等待点火指令', '推进阵列已完成同步'],
  ignite: ['行星发动机点火', '分区点火中，正将推力传递至地壳'],
  depart: ['轨道分离', '橙色虚线为原轨道，蓝色为离航方向'],
  voyage: ['这是人类第一次，带着故乡出发。', '航行第 0001 天'],
  elevator: ['太空电梯', '赤道上空 · 载人升降舱正在运行'],
  station: ['深空环站', '居住环自转中 · 轴心泊位开放'],
  jupiter: ['木星近遇', '观测窗正对风暴带，云层间有放电'],
  solar: ['太阳异常', '日冕活动增强 · 向阳面已进入遮蔽状态'],
  centuries: ['漫长航行', '我们回首的地方，太阳已经成为一颗星。'],
};
const durations = {freeze:7, ignite:10, depart:9};
const sequence = {freeze:'ready', ignite:'depart', depart:'voyage'};
const locations = {voyage:'启航', elevator:'太空电梯', station:'深空环站', jupiter:'木星近遇', solar:'太阳异常', centuries:'百年航行'};
const markup = `
  <header>
    <div class="ex-wordmark"><i></i> PROJECT <b>EXODUS</b><small>2075.02.15　 /　科幻模拟</small></div>
    <div class="ex-actions">
      <button data-sound aria-pressed="false">声音 关</button>
      <button data-exit>退出模拟 <kbd>Esc</kbd></button>
    </div>
  </header>
  <div class="ex-terminal">
    <div class="ex-code">DEEP SPACE OBSERVATORY　 /　FILE 07</div>
    <h2>启航计划</h2>
    <p>检测到未归档的时间坐标</p>
    <strong>2075<span>.</span>02<span>.</span>15</strong>
    <div class="ex-signal"></div>
    <p>地球正驶向漫长的冬夜。<br>行星推进系统等待接管。</p>
    <button class="ex-primary" data-start>启动模拟　 →</button>
  </div>
  <aside class="ex-stats" hidden>
    <b>PROPULSION　 /　01</b>
    <div class="ex-grid"><span>发动机阵列</span><strong data-count>0 / 10,000</strong>
      <span>推进功率</span><strong data-power>0%</strong>
      <span>地球自转</span><strong data-spin>制动中</strong>
      <span>航行目标</span><strong>深空航道</strong></div>
    <div class="ex-bar"><i></i></div>
  </aside>
  <section class="ex-prompt" hidden>
    <div class="ex-code" data-step></div>
    <h2 data-title></h2><p data-subtitle></p>
    <button class="ex-primary" data-ignite hidden>确认点火　 ↑</button>
    <button data-skip>跳过运镜</button>
    <nav aria-label="探索科幻场景"></nav>
  </section>
  <footer><span>虚构模拟 · 距离、尺寸与时间均为艺术演绎</span><span data-help>观测时间已冻结</span></footer>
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
    const line = {standby:'已连接启航计划。',freeze:'行星推进系统已接管。',ready:'全球发动机阵列已同步。请确认点火。',
      ignite:'点火。',depart:'轨道分离完成，航向深空。',voyage:stages.voyage[0]}[phase];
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
    css.href = new URL('./mission.css', import.meta.url);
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
  const nav = el('nav');
  let phase, age = 0, elapsed = 0, active = true, free = false;
  const buttons = Object.entries(locations).map(([key, text]) => {
    const button = document.createElement('button');
    button.textContent = text;
    button.onclick = () => go(key);
    nav.append(button);
    return [key,button];
  });
  function go(key, skip = false) {
    phase = key;
    age = skip ? 4 : 0;
    free = false;
    controls.enabled = false;
    const arrival = key in locations;
    root.dataset.phase = key;
    el('.ex-terminal').hidden = key !== 'standby';
    el('.ex-stats').hidden = el('.ex-prompt').hidden = key === 'standby';
    el('[data-title]').textContent = stages[key][0];
    el('[data-subtitle]').textContent = stages[key][1];
    el('[data-step]').textContent = arrival ? 'FLIGHT LOG　 /　0' + (Object.keys(locations).indexOf(key) + 1) :
      ({freeze:'01　/　CRYOSPHERE',ready:'02　/　STANDBY',ignite:'03　/　IGNITION', depart:'04　/　ESCAPE'})[key] || '';
    el('[data-ignite]').hidden = key !== 'ready';
    el('[data-skip]').hidden = !durations[key];
    nav.hidden = !arrival;
    for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(key === name));
    if (key === 'ready') el('[data-ignite]').focus({preventScroll:true});
    audio.cue(key);
  }
  function keydown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(); }
  }
  document.addEventListener('keydown', keydown, true);
  el('[data-exit]').onclick = leave;
  el('[data-sound]').onclick = event => {
    const on = audio.toggle(phase);
    event.currentTarget.textContent = on == null ? '声音不可用' : on ? '声音 开' : '声音 关';
    event.currentTarget.setAttribute('aria-pressed', String(!!on));
  };
  el('[data-start]').onclick = () => go('freeze');
  el('[data-ignite]').onclick = () => go('ignite');
  el('[data-skip]').onclick = () => go(phase === 'freeze' ? 'ready' : 'voyage', true);
  go('standby');
  el('[data-start]').focus({preventScroll:true});
  return {
    update(dt) {
      elapsed += dt;
      age += dt;
      if (sequence[phase] && age >= durations[phase]) go(sequence[phase], phase === 'depart');
      const t = Math.min(1, age / (durations[phase] || 4));
      const ice = phase === 'standby' ? 0 : phase === 'freeze' ? THREE.MathUtils.smoothstep(t, .05, 1) : 1;
      const ignition = ['standby','freeze','ready'].includes(phase) ? 0 : phase === 'ignite' ? t : 1;
      if (phase !== 'standby') {
        const roaming = phase in locations && (reduced || t >= 1);
        stage.update({phase,t,elapsed,free:roaming,ice,ignition});
        if (roaming) {
          controls.enabled = true;
          controls.update(dt);
        }
        if (free !== roaming) free = roaming;
        el('[data-help]').textContent = free ? '拖动旋转 · 滚动缩放' : '观测时间已冻结';
        el('[data-count]').textContent = Math.floor(10000 * ignition).toLocaleString('en-US') + ' / 10,000';
        el('[data-power]').textContent = (87.4 * ignition).toFixed(1) + '%';
        el('[data-spin]').textContent = ice === 1 ? '已制动' : '制动中';
        el('.ex-bar i').style.transform = 'scaleX(' + (ignition || ice * .035) + ')';
        if (phase === 'centuries') el('[data-step]').textContent = 'FLIGHT LOG　 /　航行第 ' + Math.min(500, 1 + Math.floor(age * 12)) + ' 年';
      }
      globe.userData.update({date,elapsed,ice,ignition,aurora:false,lowPower});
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
      root.remove();
      audio.stop();
      post?.dispose();
      stage.dispose();
    },
  };
}
