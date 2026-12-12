import { Quaternion, Vector3 } from 'three';
import { DEG, EARTH_RADIUS, bodyRotation, helioPosition } from './astronomy-model.js';

// The station looks ahead of its ground track. Use exactly the same optical
// axis for picking archive scenes and for placing the real chase/window camera.
export function stationSight({position, velocityDirection}, lens, out, radial) {
  radial.copy(position).normalize();
  if (lens === 'chase') {
    return out.crossVectors(radial, velocityDirection).normalize().multiplyScalar(-.30)
      .addScaledVector(velocityDirection,.75).addScaledVector(radial,-.55).normalize();
  }
  const dip = Math.acos(Math.min(1, EARTH_RADIUS / position.length())) + .12;
  return out.copy(velocityDirection).multiplyScalar(Math.cos(dip)).addScaledVector(radial, -Math.sin(dip)).normalize();
}

export function stationFootprint(state, lens, date) {
  const {position} = state;
  const ray = stationSight(state, lens, new Vector3(), new Vector3());
  const b = -position.dot(ray);
  const d = b*b - position.lengthSq() + EARTH_RADIUS**2;
  if (b <= 0 || d < 0) return null;
  const point = ray.multiplyScalar(b - Math.sqrt(d)).add(position).normalize();
  const light = point.dot(helioPosition('Earth', date).normalize().negate());
  point.applyQuaternion(bodyRotation('Earth', date, new Quaternion()).invert());
  return {
    lat: Math.asin(point.y) / DEG,
    lon: Math.atan2(-point.z, point.x) / DEG,
    light,
  };
}
