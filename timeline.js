import { DAY, DEG, EARTH_RADIUS, helioPosition } from './astronomy-model.js';
import { SearchMoonPhase, SearchLunarApsis, NextLunarApsis, ApsisKind } from './vendor/astronomy.js';

const id = key => document.getElementById(key);
const minute = 60_000;
const toTime = stamp => new Date(stamp).toISOString().slice(0, 19).replace('T', ' ');

export function createTimeline({catalog, clock, selected, seek, showEvent}) {
  const range = id('history-range');
  const input = id('history-date');
  const chart = id('coverage');
  const spans = [...document.querySelectorAll('[data-span]')];
  let span = '90', offset = 0, windowStart, drawKey, lastObject, period;
  let latest, earliest;
  const format = stamp => toTime(+stamp + offset);
  const zone = () => offset ? '北京时间' : 'UTC';
  const now = () => clock.time(performance.now());
  function redraw(start, end, target) {
    chart.hidden = id('coverage-key').hidden = !target;
    if (!target) return;
    const width = chart.clientWidth * 2;
    const key = [target.id, catalog.archivedAt, width, Math.floor(start/minute), Math.floor(end/minute)].join('/');
    if (key === drawKey || !width) return;
    drawKey = key;
    chart.width = width;
    chart.height = 18;
    const ctx = chart.getContext('2d');
    ctx.fillStyle = '#402936';
    ctx.fillRect(0, 0, width, 18);
    const x = time => width * (time - start) / (end - start);
    for (const segment of catalog.coverage(target.id)) {
      if (segment.end < start || segment.start > end) continue;
      ctx.fillStyle = '#247f8e';
      ctx.fillRect(x(segment.start), 0, x(segment.end) - x(segment.start) + .3, 18);
      ctx.fillStyle = '#b3ffff';
      ctx.fillRect(Math.floor(x(segment.epoch)), 0, 1.5, 18);
    }
  }
  function update(date) {
    const stamp = +date;
    const target = selected();
    if (lastObject !== target) {
      lastObject = target;
      windowStart = period = undefined;
      if (!target && span === 'orbit') span = '1';
    }
    const state = target && catalog.states.get(target.id);
    if (state) period = Math.round(state.period * minute);
    const wall = Date.now();
    earliest = Math.ceil(Math.max(wall - 90 * DAY, catalog.historyStart) / minute) * minute;
    latest = Math.floor(wall / 1000) * 1000;
    const ready = earliest < latest;
    id('history-error').hidden = ready;
    range.disabled = input.disabled = !ready;
    for (const button of spans) {
      button.disabled = !ready || (button.dataset.span === 'orbit' && !period);
      button.setAttribute('aria-pressed', String(span === button.dataset.span));
    }
    id('prev-orbit').disabled = !ready || !period || stamp - period < earliest;
    id('next-orbit').disabled = !ready || !period || stamp + period > latest;
    if (!ready) return;
    const length = Math.min(latest - earliest, span === 'orbit' ? period || DAY : Number(span) * DAY);
    if (windowStart == null || stamp < windowStart || stamp > windowStart + length) {
      windowStart = Math.floor((stamp - length / 2) / 1000) * 1000;
    }
    windowStart = Math.max(earliest, Math.min(latest - length, windowStart));
    const end = windowStart + length;
    // Relative seconds keep native slider values small enough for keyboard and
    // accessibility clients. One arrow step is a second on the close-up timeline.
    range.min = '0';
    range.max = String(Math.floor(length / 1000));
    range.step = span === 'orbit' || span === '1' ? '1' : '60';
    range.value = String(Math.floor((stamp - windowStart) / 1000));
    range.setAttribute('aria-valuetext', format(stamp) + ' ' + zone());
    const local = ms => format(ms).slice(0, 16).replace(' ', 'T');
    input.min = local(earliest);
    input.max = local(latest);
    if (document.activeElement !== input) input.value = local(stamp);
    const label = t => format(t).slice(5, span === '90' ? 10 : 16);
    id('history-start').textContent = label(windowStart);
    id('history-end').textContent = end === latest ? '现在' : label(end);
    redraw(windowStart, end, target);
  }
  range.addEventListener('input', () => seek(windowStart + range.valueAsNumber * 1000));
  input.addEventListener('change', () => {
    if (Number.isFinite(input.valueAsNumber)) seek(input.valueAsNumber - offset);
  });
  for (const button of spans) button.onclick = () => {
    span = button.dataset.span;
    windowStart = undefined;
    update(now());
  };
  const shift = sign => {
    if (!period) return;
    windowStart = undefined;
    seek(now() + sign * period);
  };
  id('prev-orbit').onclick = () => shift(-1);
  id('next-orbit').onclick = () => shift(1);
  id('zone').onclick = () => {
    offset = offset ? 0 : 8 * 3600_000;
    id('zone').textContent = zone();
    id('jump-zone').textContent = '跳转 ' + zone();
    id('sim-time').textContent = format(now());
    if (!id('history-panel').hidden) update(now());
  };
  const dialog = id('moments');
  const list = id('event-list');
  let search = 0;
  dialog.onclose = () => { search++; };
  id('highlights').onclick = async () => {
    dialog.showModal();
    const ticket = ++search;
    list.textContent = '正在计算过境与光照…';
    const events = await findEvents(catalog, Date.now(), () => ticket !== search);
    if (ticket !== search) return;
    list.replaceChildren();
    for (const event of events) {
      const button = document.createElement('button');
      button.textContent = event.title;
      const time = document.createElement('time');
      time.textContent = format(event.at).slice(5, 16) + ' ' + zone() + ' · ' + event.speed + '×';
      button.append(time);
      button.onclick = () => {
        dialog.close();
        span = event.id ? 'orbit' : '7';
        windowStart = undefined;
        showEvent(event);
      };
      list.append(button);
    }
    if (!events.some(item => item.id)) {
      const note = document.createElement('p');
      note.textContent = '暂缺近期空间站根数，仍可观看月球事件。';
      list.append(note);
    }
  };
  return {update, format, zone};
}

// Search the rolling archive on demand. Never substitute a later element in a gap.
export async function findEvents(catalog, now, cancelled = () => false) {
  const events = [];
  const first = Math.max(now - 90 * DAY, catalog.historyStart);
  const since = new Date(now - 33 * DAY);
  let apsis = SearchLunarApsis(since);
  while (apsis.time.date <= now) {
    if (apsis.kind === ApsisKind.Pericenter) addLunar('月球抵达近地点', apsis.time.date, 'system');
    apsis = NextLunarApsis(apsis);
  }
  const full = SearchMoonPhase(180, since, 33);
  if (full) addLunar('日地月排列 · 满月', full.date, 'moon');
  function addLunar(title, time, view) {
    if (+time > now - 60_000 || +time < now - 90 * DAY + DAY) return;
    const old = events.findIndex(e => e.title === title);
    if (old >= 0) events.splice(old, 1);
    events.push({title, at: +time, start: +time - DAY, speed: 3600, view});
  }
  const result = new Map();
  // Centre the flight near a city instead of inferring national borders from a rectangle.
  const cities = [['北京',39.9,116.4], ['上海',31.2,121.5], ['成都',30.6,104.1], ['西安',34.3,108.9], ['武汉',30.6,114.3]];
  const shade = (point, dir) => point.dot(dir) < 0 && point.clone().cross(dir).length() < EARTH_RADIUS;
  for (const station of [48274,25544]) {
    let later = null;
    let count = 0;
    for (const {start,end} of catalog.coverage(station).reverse()) {
      if (end < first || cancelled()) break;
      const stop = Math.max(first, now - 90 * DAY, start);
      for (let time = Math.min(end - 1, now - minute); time >= stop; time -= minute) {
        if (!(++count % 140)) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (cancelled()) return [];
        }
        if (count > 5800) break;
        const sample = catalog.sample(station, new Date(time));
        if (!sample) { later = null; continue; }
        const offer = (key, title, follow, at = time) => {
          if (result.has(key) || at - 3 * minute < first || !catalog.sample(station, at - 3 * minute)) return;
          result.set(key, {title, id: station, at, start: at - 3 * minute, speed: 60, follow});
        };
        if (station === 48274) {
          const {latitude,longitude} = sample.geodetic;
          for (const [name, lat, lon] of cities) {
            if (Math.hypot(latitude / DEG - lat, (longitude / DEG - lon) * Math.cos(latitude)) < 1.4) {
              offer('city', '天宫飞越' + name + '附近', 'ground');
              break;
            }
          }
        } else {
          const shadow = shade(sample.position, helioPosition('Earth', new Date(time)).negate().normalize());
          if (later && later.time - time <= minute && shadow !== later.shadow) {
            let low = time, high = later.time;
            while (high - low > 1000) {
              const midpoint = Math.floor((low + high) / 2);
              const middle = catalog.sample(station, midpoint);
              if (!middle) break;
              if (shade(middle.position, helioPosition('Earth', new Date(midpoint)).negate().normalize()) === shadow) low = midpoint;
              else high = midpoint;
            }
            offer(shadow ? 'rise' : 'set', shadow ? '国际空间站迎接日出' : '国际空间站进入地影', 'chase', low);
          }
          later = {time, shadow};
        }
        if (station === 48274 ? result.has('city') : result.has('rise') && result.has('set')) break;
      }
      if (count > 5800 || (station === 48274 ? result.has('city') : result.has('rise') && result.has('set'))) break;
    }
  }
  return [...result.values(), ...events];
}
