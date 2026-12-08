import { Matrix4, Vector3 } from 'three';
import {
  GeoMoon, HelioVector, Illumination, Observer, ObserverVector, RotationAxis,
} from './vendor/astronomy.js';

export const KM_PER_UNIT = 1000;
export const AU_KM = 149597870.7;
export const DAY = 86_400_000;
export const DEG = Math.PI / 180;

export const BODIES = {
  Sun: { name: '太阳', radius: 695700, color: '#ffd38c' },
  Mercury: { name: '水星', radius: 2439.4, color: '#c7ae9c' },
  Venus: { name: '金星', radius: 6051.8, color: '#f0ca91' },
  Earth: { name: '地球', radius: 6371.0084, color: '#6cbcff' },
  Moon: { name: '月球', radius: 1737.4, color: '#d1d4dd' },
  Mars: { name: '火星', radius: 3389.5, color: '#ed9b7e' },
  Jupiter: { name: '木星', radius: 69911, color: '#e5baa0' },
  Saturn: { name: '土星', radius: 58232, color: '#e4cc92' },
  Uranus: { name: '天王星', radius: 25362, color: '#99d5da' },
  Neptune: { name: '海王星', radius: 24622, color: '#8ba8f6' },
};
export const DISTANT_BODIES = Object.keys(BODIES).filter(name => name !== 'Earth' && name !== 'Moon');
export const EARTH_RADIUS = BODIES.Earth.radius / KM_PER_UNIT;
export const MOON_RADIUS = BODIES.Moon.radius / KM_PER_UNIT;
export const MOON_PERIOD = 27.3217 * DAY;

const greenwich = new Observer(0, 0, 0);
const basis = new Matrix4();
const au = AU_KM / KM_PER_UNIT;

// EQJ uses Z for north. This mapping preserves handedness with Y up in Three.js.
export function equatorialToScene(vector, scale, out = new Vector3()) {
  return out.set(vector.x * scale, vector.z * scale, -vector.y * scale);
}

export function helioPosition(name, date, out) {
  return equatorialToScene(HelioVector(name, date), au, out);
}

export function moonPosition(date, out) {
  return equatorialToScene(GeoMoon(date), au, out);
}

export function bodyRotation(name, date, out) {
  const axis = RotationAxis(name, date);
  const north = equatorialToScene(axis.north, 1).normalize();
  let prime;
  if (name === 'Earth') {
    prime = equatorialToScene(ObserverVector(date, greenwich, false), 1).normalize();
  } else {
    const ra = axis.ra * 15 * DEG;
    prime = new Vector3(-Math.sin(ra), 0, -Math.cos(ra));
    prime.applyAxisAngle(north, (axis.spin % 360) * DEG);
  }
  return out.setFromRotationMatrix(basis.makeBasis(prime, north, prime.clone().cross(north).normalize()));
}

export function lunarPath(date) {
  return Array.from({ length: 193 }, (_, index) =>
    moonPosition(new Date(+date + (index / 192 - .5) * MOON_PERIOD)));
}

export function lunarIllumination(date) {
  return Illumination('Moon', date).phase_fraction;
}
