import { MakeTime, RotateVector, Rotation_EQD_EQJ, SiderealTime, Vector } from './vendor/astronomy.js';
import { eciToGeodetic, gstime, json2satrec, propagate } from './vendor/satellite.es.js';
import { DAY, DEG, KM_PER_UNIT, equatorialToScene } from './astronomy-model.js';

export const ORBITS = {
  LEO: { color: '#69deeb', label: '低地轨道' },
  MEO: { color: '#a4aaff', label: '中地轨道' },
  GEO: { color: '#ffca87', label: '地球同步轨道' },
};

const groups = {
  STATIONS: [
    [25544, '国际空间站', 'ISS', 'LEO'], [48274, '中国空间站', '天宫', 'LEO'],
  ],
  WEATHER: [
    [37849, 'Suomi NPP', 'Suomi NPP', 'LEO'], [41335, 'Sentinel-3A', 'Sentinel-3A', 'LEO'],
    [43013, 'NOAA-20', 'NOAA-20', 'LEO'], [43689, 'Metop-C', 'Metop-C', 'LEO'],
    [49008, '风云三号 E', 'FY-3E', 'LEO'], [54234, 'NOAA-21', 'NOAA-21', 'LEO'],
    [55973, '天目一号 03', 'Tianmu-1 03', 'LEO'], [56232, '风云三号 G', 'FY-3G', 'LEO'],
    [57490, '风云三号 F', 'FY-3F', 'LEO'], [59051, 'Meteor-M2 4', 'Meteor-M2 4', 'LEO'],
    [65159, 'Metop-SG A1', 'Metop-SG A1', 'LEO'],
    [41836, '向日葵 9 号', 'Himawari-9', 'GEO'], [41882, '风云四号 A', 'FY-4A', 'GEO'],
    [43823, 'GEO-KOMPSAT-2A', 'GK-2A', 'GEO'], [51850, 'GOES-18', 'GOES-18', 'GEO'],
    [54743, 'Meteosat-12', 'Meteosat-12', 'GEO'], [60133, 'GOES-19', 'GOES-19', 'GEO'],
  ],
  'GPS-OPS': [
    [43873, 'GPS III-1', 'GPS III-1', 'MEO'], [44506, 'GPS III-2', 'GPS III-2', 'MEO'],
    [45854, 'GPS III-3', 'GPS III-3', 'MEO'], [46826, 'GPS III-4', 'GPS III-4', 'MEO'],
    [48859, 'GPS III-5', 'GPS III-5', 'MEO'], [55268, 'GPS III-6', 'GPS III-6', 'MEO'],
    [62339, 'GPS III-7', 'GPS III-7', 'MEO'], [64202, 'GPS III-8', 'GPS III-8', 'MEO'],
    [67588, 'GPS III-9', 'GPS III-9', 'MEO'], [68791, 'GPS III-10', 'GPS III-10', 'MEO'],
  ],
};

export const SATELLITES = Object.entries(groups).flatMap(([group, entries]) =>
  entries.map(([id, name, label, orbit]) => ({ id, name, label, orbit, group })));
const byId = new Map(SATELLITES.map(object => [object.id, object]));

const INPUTS = [
  'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER',
  'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT',
];
const REFRESH = 2 * 60 * 60_000;
const WEEK = 7 * DAY;
const HISTORICAL_LEO_MAX_AGE = 3 * DAY;
// Weekly elements can already be a few days past their epoch when collected.
const WEEKLY_ELEMENT_MAX_AGE = WEEK + 3 * DAY;
const SERVER_MAX_AGE = WEEK + DAY;
const cacheKey = group => 'space-3d-lab-gp-v1-' + group;

function readCache(group) {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey(group)));
    return Number.isFinite(data?.attemptedAt) ? data : {};
  } catch {
    return {};
  }
}

function writeCache(group, data) {
  try {
    localStorage.setItem(cacheKey(group), JSON.stringify(data));
  } catch {
    // In-memory data continues to work when storage is unavailable.
  }
}

function parseCsv(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const keys = header.replace(/^\uFEFF/, '').split(',');
  if (!keys.includes('NORAD_CAT_ID') || !keys.includes('EPOCH')) throw new Error('Missing GP columns');
  return lines.map(line => {
    const cells = Array.from(line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g), match =>
      match[1].trim().replace(/^"|"$/g, '').replace(/""/g, '"'));
    return Object.fromEntries(keys.map((key, index) => [key, cells[index]]));
  });
}

function epochOf(row) {
  const value = row?.EPOCH;
  return typeof value === 'string' ? Date.parse(value.endsWith('Z') ? value : value + 'Z') : NaN;
}

function validRows(group, rows) {
  if (!Array.isArray(rows)) return [];
  const ids = new Set(groups[group].map(([id]) => id));
  return rows.filter(row => ids.has(Number(row?.NORAD_CAT_ID)) && Number.isFinite(epochOf(row)) &&
    Number(row.MEAN_MOTION) > 0 && Number(row.ECCENTRICITY) >= 0 && Number(row.ECCENTRICITY) < 1 &&
    INPUTS.every(key => row[key] != null && row[key] !== '' && Number.isFinite(Number(row[key]))));
}

function frameAt(date) {
  const time = MakeTime(date);
  const gmst = gstime(date);
  const angle = SiderealTime(time) * 15 * DEG - gmst;
  return { time, gmst, sin: Math.sin(angle), cos: Math.cos(angle), rotation: Rotation_EQD_EQJ(time) };
}

function positionInScene(position, frame) {
  // SGP4 returns TEME. Rotate first to the true equator/equinox of date, then to EQJ.
  const ofDate = new Vector(
    frame.cos * position.x - frame.sin * position.y,
    frame.sin * position.x + frame.cos * position.y,
    position.z, frame.time,
  );
  return equatorialToScene(RotateVector(frame.rotation, ofDate), 1 / KM_PER_UNIT);
}

function stateAt(satrec, date, frame) {
  const state = propagate(satrec, date);
  if (!state?.position || !state.velocity) return null;
  const position = positionInScene(state.position, frame);
  const geodetic = eciToGeodetic(state.position, frame.gmst);
  const speed = Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z);
  if (!Number.isFinite(position.lengthSq()) || !Number.isFinite(geodetic.height) || geodetic.height < 0 ||
      !Number.isFinite(speed) || !speed) return null;
  return {
    position, geodetic, speed, velocityDirection: positionInScene(state.velocity, frame).normalize(),
    period: Math.PI * 2 / satrec.no,
  };
}

function atOrBefore(series, time) {
  let low = 0;
  let high = series.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (series[middle].epoch <= time) low = middle + 1;
    else high = middle;
  }
  return series[low - 1];
}

function readSeries(object, rows) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(fields => {
    if (!Array.isArray(fields) || fields.length !== INPUTS.length + 2) return [];
    const [epoch, ...values] = fields;
    if (!Number.isFinite(epoch) || Math.abs(epoch) > 8.64e15 || !values.slice(0, -1).every(Number.isFinite) ||
        values[0] <= 0 || values[1] < 0 || values[1] >= 1) return [];
    const row = { NORAD_CAT_ID: object.id, EPOCH: new Date(epoch).toISOString() };
    INPUTS.forEach((field, index) => { row[field] = values[index]; });
    return [{ epoch, row, source: values.at(-1) === 'satchecker' ? 'satchecker' : 'archive' }];
  }).sort((a, b) => a.epoch - b.epoch);
}

export class SatelliteCatalog {
  records = new Map();
  states = new Map();
  history = new Map();
  latest = new Map();
  historyStart = Infinity;
  archivedAt = 0;
  feeds = {};
  loading = false;
  live = new Set();
  revision = 0;
  coverageCache = new Map();
  sampleRecords = new WeakMap();

  constructor(snapshot, archive, { serverOnly = false } = {}) {
    this.snapshot = snapshot ?? {};
    this.serverOnly = serverOnly;
    this.cache = Object.fromEntries(Object.keys(groups).map(group => [group, serverOnly ? {} : readCache(group)]));
    if (!this.setArchive(archive)) this.merge();
  }

  setArchive(archive) {
    const generated = Date.parse(archive?.generatedAt);
    if (archive?.version !== 1 || !archive.objects || !(generated > this.archivedAt)) return false;
    const history = new Map(SATELLITES.map(object => [object.id, readSeries(object, archive.objects[object.id])]));
    const start = Math.min(...[...history.values()].map(series => series[0]?.epoch ?? Infinity));
    if (!Number.isFinite(start)) return false;
    this.history = history;
    this.historyStart = start;
    this.archivedAt = generated;
    this.feeds = archive.feeds ?? {};
    this.merge();
    return true;
  }

  recentServerFeed(group, now = Date.now()) {
    const feed = this.feeds[group];
    return Array.isArray(feed?.ids) && now - Date.parse(feed.time) < SERVER_MAX_AGE;
  }

  merge() {
    this.coverageCache.clear();
    for (const group of Object.keys(groups)) {
      const bundled = new Map(validRows(group, this.snapshot[group]).map(row => [Number(row.NORAD_CAT_ID), row]));
      for (const row of validRows(group, this.cache[group].rows)) {
        const id = Number(row.NORAD_CAT_ID);
        if (!bundled.has(id) || epochOf(row) >= epochOf(bundled.get(id))) bundled.set(id, row);
      }
      const cached = new Set(validRows(group, this.cache[group].rows));
      for (const [id] of groups[group]) {
        const row = bundled.get(id);
        const past = this.history.get(id)?.at(-1);
        const server = past?.source === 'archive' && this.recentServerFeed(group) &&
          this.feeds[group].ids.map(Number).includes(id);
        const paired = row && {
          row, epoch: epochOf(row), source: cached.has(row) ? this.live.has(id) ? 'online' : 'cache' : 'snapshot',
        };
        const preferArchive = server || (this.serverOnly && past?.source === 'archive');
        const usePast = past && (!paired || past.epoch > paired.epoch || (preferArchive && past.epoch === paired.epoch));
        const record = usePast ? { ...past, source: server ? 'server' : past.source } : paired;
        if (!record) {
          this.latest.delete(id);
          continue;
        }
        const previous = this.latest.get(id);
        if (previous?.row !== record.row || previous.source !== record.source) this.latest.set(id, record);
      }
    }
    this.revision++;
  }

  async refresh() {
    if (this.serverOnly || this.loading) return;
    const now = Date.now();
    const pending = Object.keys(groups).filter(group =>
      !this.recentServerFeed(group, now) &&
      (!this.cache[group].attemptedAt || now - this.cache[group].attemptedAt >= REFRESH));
    if (!pending.length) return;
    this.loading = true;
    await Promise.all(pending.map(async group => {
      const saved = this.cache[group];
      const rows = new Map(validRows(group, saved.rows).map(row => [Number(row.NORAD_CAT_ID), row]));
      for (const [id] of groups[group]) this.live.delete(id);
      try {
        const query = new URLSearchParams({ GROUP: group, FORMAT: 'CSV' });
        const response = await fetch('https://celestrak.org/NORAD/elements/gp.php?' + query, {
          signal: AbortSignal.timeout(8500),
        });
        if (!response.ok) throw new Error('GP HTTP ' + response.status);
        for (const row of validRows(group, parseCsv(await response.text()))) {
          const id = Number(row.NORAD_CAT_ID);
          if (!rows.has(id) || epochOf(row) >= epochOf(rows.get(id))) {
            rows.set(id, row);
            this.live.add(id);
          }
        }
      } catch {
        // The timestamp also limits retries after network or provider errors.
      }
      this.cache[group] = { attemptedAt: now, rows: [...rows.values()] };
      writeCache(group, this.cache[group]);
    }));
    this.loading = false;
    this.merge();
  }

  maxAge(orbit, element, replay) {
    const weekly = this.serverOnly && (element.source === 'server' || element.source === 'archive');
    return weekly ? WEEKLY_ELEMENT_MAX_AGE : replay && orbit === 'LEO' ? HISTORICAL_LEO_MAX_AGE : WEEK;
  }

  elementAt(id, time, replay) {
    const latest = this.latest.get(id);
    let element = latest;
    if (replay) {
      const archived = atOrBefore(this.history.get(id) ?? [], time);
      element = latest && latest.epoch <= time && (!archived || latest.epoch > archived.epoch) ? latest : archived;
    }
    if (!element || Math.abs(time - element.epoch) > this.maxAge(byId.get(id).orbit, element, replay)) return null;
    return element;
  }

  // Half-open intervals in Unix milliseconds. Preserve every element change,
  // including adjacent records, so the timeline can show each update.
  coverage(id) {
    if (this.coverageCache.has(id)) return this.coverageCache.get(id).slice();
    const object = byId.get(id);
    if (!object) return [];
    const records = [...(this.history.get(id) ?? [])];
    const latest = this.latest.get(id);
    if (latest && (!records.length || latest.epoch > records.at(-1).epoch)) records.push(latest);
    const spans = records.map((element, index) => {
      const start = element.epoch;
      const expires = start + this.maxAge(object.orbit, element, true) + 1;
      return { start, end: Math.min(expires, records[index + 1]?.epoch ?? Infinity), epoch: start };
    }).filter(span => span.end > span.start);
    this.coverageCache.set(id, spans);
    return spans.slice();
  }

  // SGP4 writes scratch values to its satrec. Never share the playback record
  // with searches for highlights running at unrelated instants.
  sample(id, date) {
    if (!Number.isFinite(+date)) return null;
    const element = this.elementAt(id, +date, true);
    if (!element) return null;
    let satrec = this.sampleRecords.get(element);
    if (!satrec) {
      satrec = json2satrec(element.row);
      if (satrec.error || !Number.isFinite(satrec.no)) return null;
      this.sampleRecords.set(element, satrec);
    }
    const instant = date instanceof Date ? date : new Date(date);
    return stateAt(satrec, instant, frameAt(instant));
  }

  update(date, replay = false) {
    this.states.clear();
    const time = +date;
    const frame = frameAt(date);
    for (const { id } of SATELLITES) {
      const element = this.elementAt(id, time, replay);
      if (!element) {
        if (this.records.delete(id)) this.revision++;
        continue;
      }
      let record = this.records.get(id);
      if (record?.element !== element) {
        const satrec = json2satrec(element.row);
        if (satrec.error || !Number.isFinite(satrec.no)) {
          if (this.records.delete(id)) this.revision++;
          continue;
        }
        record = { ...element, satrec, element };
        this.records.set(id, record);
        this.revision++;
      }
      const state = stateAt(record.satrec, date, frame);
      if (state) this.states.set(id, state);
    }
  }

  path(id, date, start, end, steps, groundRadius = 0) {
    const record = this.records.get(id);
    const state = this.states.get(id);
    if (!record || !state) return [];
    const frame = groundRadius ? null : frameAt(date);
    const points = [];
    for (let step = 0; step <= steps; step++) {
      const fraction = start + (end - start) * step / steps;
      const sample = new Date(+date + fraction * state.period * 60_000);
      const result = propagate(record.satrec, sample);
      if (!result?.position) return [];
      let position;
      if (groundRadius) {
        // Earth-fixed coordinates at each sample. The layer rotates this
        // polyline with the globe at display time, including during replay.
        const { latitude, longitude } = eciToGeodetic(result.position, gstime(sample));
        const r = groundRadius * Math.cos(latitude);
        position = state.position.clone().set(r * Math.cos(longitude),
          groundRadius * Math.sin(latitude), -r * Math.sin(longitude));
      } else {
        position = positionInScene(result.position, frame);
      }
      if (!Number.isFinite(position.lengthSq())) return [];
      points.push(position);
    }
    return points;
  }
}
