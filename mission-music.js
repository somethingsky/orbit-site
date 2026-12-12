// Music belongs to the flight, so chapter changes never recreate the player.
export function setupMusic(root) {
  const toggle = root.querySelector('[data-music]');
  const status = root.querySelector('[data-music-status]');
  const clock = root.querySelector('[data-music-time]');
  const credit = '开启新征程 · 阿鲲';
  let enabled = true, started = false, track, frame, request = 0;

  function display(message = enabled ? credit : '') {
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.textContent = enabled ? '♫ 原声 开' : '♫ 原声 关';
    status.textContent = message;
    if (!enabled) clock.textContent = '';
  }

  function fadeTo(volume, duration) {
    cancelAnimationFrame(frame);
    const from = track.volume, start = performance.now();
    function fade(now) {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      track.volume = from + (volume - from) * t;
      if (t < 1) frame = requestAnimationFrame(fade);
      else if (!volume) track.pause();
    }
    frame = requestAnimationFrame(fade);
  }

  function release() {
    ++request;
    cancelAnimationFrame(frame);
    if (!track) return;
    track.onerror = track.ontimeupdate = null;
    track.pause();
    track.removeAttribute('src');
    track.load();
    track = null;
  }

  function failed() {
    release();
    enabled = false;
    display('原声未播放 · 点按重试');
  }

  async function play() {
    const id = ++request;
    cancelAnimationFrame(frame);
    display('原声加载中…');
    try {
      if (!track) {
        track = new Audio();
        track.loop = true;
        track.volume = 0;
        track.onerror = failed;
        track.ontimeupdate = () => {
          if (!enabled) return;
          const s = Math.floor(track.currentTime);
          clock.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
        };
        track.src = new URL('./soundtrack/new-journey.mp3', import.meta.url).href;
      }
      await track.play();
      if (request !== id) return;
      display();
      fadeTo(.42, 1400);
    } catch {
      if (request === id) failed();
    }
  }

  toggle.onclick = () => {
    enabled = !enabled;
    display();
    if (!started) return;
    if (enabled) return play();
    ++request;
    if (track.volume > 0) fadeTo(0, 260);
    else { cancelAnimationFrame(frame); track.pause(); }
  };
  display();
  return {
    start() {
      if (started) return;
      started = true;
      if (enabled) play();
    },
    stop() {
      toggle.onclick = null;
      release();
    },
  };
}
