import * as THREE from 'three';
import { EARTH_RADIUS } from './astronomy-model.js';
import { propulsion, giant, stellarFlare } from './exodus-effects.js';
import { habitat, skyhook } from './exodus-habitat.js';

const vector = (x, y, z) => new THREE.Vector3(x, y, z);
const up = vector(0, 1, 0);
const ease = t => THREE.MathUtils.smoothstep(t, 0, 1);

function release(group) {
  const resources = new Set();
  group.removeFromParent();
  group.traverse(item => {
    if (item.isInstancedMesh) item.dispose();
    if (item.geometry) resources.add(item.geometry);
    if (item.material) resources.add(item.material);
  });
  for (const obj of resources) obj.dispose();
}

function plotCourse(frame) {
  // The old path rolls out of the picture. The new track branches from it,
  // opposite the exhaust vector, with a moving waypoint on the leading edge.
  const oldPath = [], newPath = [];
  for (let i = 0; i <= 180; i++) {
    const x = (i - 90) / 90;
    oldPath.push(frame(12*x, -12*x*x - 5*x, 63*x));
    if (x >= 0) newPath.push(frame(-x*9, -7*x+29*x*x, -64*x));
  }
  const root = new THREE.Group();
  function track(path, color, dashed) {
    const options = { color, transparent: true, depthWrite: false, toneMapped: false };
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path),
      dashed ? new THREE.LineDashedMaterial({ ...options, dashSize: .41, gapSize: .36 })
        : new THREE.LineBasicMaterial(options));
    if (dashed) line.computeLineDistances();
    root.add(line);
    return line;
  }
  const old = track(oldPath, 0xffba80, true);
  const next = track(newPath, 0x65eaff, false);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(.061, 8, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.31, 2, 2.2), toneMapped: false }));
  root.add(beacon);
  return {
    root,
    update(amount, time) {
      root.visible = amount > .001;
      old.material.opacity = amount * .49;
      next.material.opacity = amount * .75;
      next.geometry.setDrawRange(0, Math.round(newPath.length*amount));
      const f = amount * (.102 + (time * .036) % .72);
      beacon.position.copy(frame(-f*9, -7*f+29*f*f, -64*f));
    },
  };
}

// A self-contained, deliberately compressed miniature. Never write back to
// the simulation clock, archive, solar coordinates or the selected satellite.
export function createExodus({ scene, globe, moon, sun, camera, controls, reduced, lowPower }) {
  const before = {
    moon: moon.position.clone(), min: controls.minDistance, max: controls.maxDistance,
    moonVisible: moon.visible,
  };
  const night = sun.clone().normalize().negate();
  const east = night.clone().cross(up).normalize();
  const north = east.clone().cross(night).normalize();
  const frame = (e, n, a) => east.clone().multiplyScalar(e).addScaledVector(north,n).addScaledVector(night,a);
  const group = new THREE.Group();
  scene.add(group);
  const engines = propulsion(globe, night, east, north, lowPower);
  const course = plotCourse(frame);
  // The mission starts on a terminal screen, before the first update.
  engines.field.visible = course.root.visible = false;
  group.add(course.root);
  const stationPos = frame(1, .24, -.25).setLength(9.6);
  const stationView = frame(.84, -.46, .42).normalize();
  const axis = up.clone().applyQuaternion(globe.quaternion);
  const cable = frame(1, 0, -.53).projectOnPlane(axis).normalize();
  const cableView = frame(.14, .60, -.77).normalize();
  const focus = vector(), eye = vector();
  let previousPhase, previousT, startTime, startEye, startFocus;
  let station, tower, gas, star;

  // Populate the optional encounters only on demand.
  function visit(phase) {
    if (phase === 'elevator' && !tower) {
      tower = skyhook();
      tower.root.position.copy(cable).multiplyScalar(EARTH_RADIUS);
      const right = cable.clone().cross(cableView).normalize();
      tower.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
        right, cable, right.clone().cross(cable),
      ));
      group.add(tower.root);
    }
    if (phase === 'station' && !station) {
      station = habitat();
      station.root.position.copy(stationPos);
      station.root.lookAt(stationPos.clone().add(stationView));
      station.root.rotateY(.6);
      station.root.rotateZ(-.5);
      group.add(station.root);
    }
    if (phase === 'jupiter' && !gas) {
      gas = giant(reduced);
      group.add(gas);
    }
    if ((phase === 'solar' || phase === 'centuries') && !star) {
      star = stellarFlare();
      group.add(star);
    }
  }

  function shot(phase) {
    const scale = Math.max(1, .89 / camera.aspect);
    // Preserve room for the tip of the plume on square and portrait screens.
    const launchScale = Math.max(scale, .52 / (camera.aspect * Math.tan(camera.fov * Math.PI / 360)));
    focus.set(0, 0, 0);
    controls.minDistance = EARTH_RADIUS + .59;
    controls.maxDistance = 100;
    switch (phase) {
      case 'freeze':
      case 'ready':
        focus.copy(night).multiplyScalar(1.44);
        eye.copy(frame(.79, .24, .86)).setLength(19.6 * scale);
        break;
      case 'ignite':
        focus.copy(night).multiplyScalar(2.03);
        eye.copy(frame(1, -.03, .32)).setLength(26.1 * launchScale);
        break;
      case 'station':
        focus.copy(stationPos);
        eye.copy(stationView).multiplyScalar(5.32 * scale);
        controls.minDistance = 2.03;
        break;
      case 'elevator':
        focus.copy(cable).multiplyScalar(EARTH_RADIUS + 2.35);
        eye.copy(cableView).multiplyScalar(6.65 * scale);
        controls.minDistance = 1.52;
        break;
      case 'jupiter':
        eye.copy(frame(1, .14, .18)).setLength(45 * scale);
        break;
      case 'solar':
        eye.copy(frame(.61, .07, .94)).setLength(36 * scale);
        break;
      case 'centuries':
        eye.copy(frame(.78, -.18, .71)).setLength(58 * scale);
        break;
      default:
        eye.copy(frame(1, -.19, .19)).setLength(38 * scale);
    }
    eye.add(focus);
  }

  function placeCamera(t) {
    // Interpolate the view on a sphere about Earth, avoiding a chord through
    // the globe when entering from a ground, lunar or first-person camera.
    const fraction = reduced ? 1 : ease(t);
    const from = startEye.clone().normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(from, eye.clone().normalize());
    const radius = Math.exp(THREE.MathUtils.lerp(Math.log(Math.max(6.55, startEye.length())),
      Math.log(eye.length()), fraction));
    camera.position.copy(from).applyQuaternion(new THREE.Quaternion().slerp(turn, fraction)).setLength(radius);
    // When moving in from a lunar perspective the Earth-relative eye radius
    // shrinks exponentially. Keep the original target from passing behind it.
    controls.target.lerpVectors(startFocus, focus, fraction);
    if (startFocus.length() > 40) {
      controls.target.clampLength(0, Math.max(focus.length(), radius * .94));
    }
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
  }

  const right = vector(), top = vector(), behind = vector();
  function backdrop(object, distance, x, y) {
    // Relative to the authored end pose, never locked to a free camera.
    const h = Math.tan(camera.fov * Math.PI / 360) * distance;
    behind.copy(focus).sub(eye).normalize();
    right.crossVectors(behind, up).normalize();
    top.crossVectors(right, behind);
    object.position.copy(eye).addScaledVector(behind, distance)
      .addScaledVector(right, x*h*Math.min(1.56, camera.aspect)).addScaledVector(top, y*h);
    object.lookAt(eye);
    return h;
  }
  function update({ phase, t, elapsed, free, ignition }) {
    const changed = phase !== previousPhase || t < previousT;
    if (changed) {
      startEye = camera.position.clone();
      startFocus = controls.target.clone();
      startTime = elapsed;
      visit(phase);
    }
    shot(phase);
    if (!free || changed) {
      placeCamera(free || phase === 'ready' || (phase === 'voyage' && previousPhase === 'depart') ? 1 : t);
    } else if (camera.position.length() < EARTH_RADIUS + .18) {
      camera.position.setLength(EARTH_RADIUS + .18);
    }
    const time = reduced ? 0 : elapsed;
    const age = reduced ? 0 : elapsed - startTime;
    const wide = phase === 'voyage' || phase === 'depart' || phase === 'centuries';
    const departure = phase === 'depart' ? ease(t) : wide ? 1 : 0;
    const hardware = phase === 'station' || phase === 'elevator';
    engines.update(time, ignition, hardware ? .15 : phase === 'solar' ? .47 : 1);
    course.update(departure, time);
    // A slow arc behind the globe peeks into view as the camera pulls back.
    moon.visible = !hardware && phase !== 'solar' && phase !== 'jupiter';
    if (moon.visible) {
      const offset = Math.min(1, camera.aspect);
      moon.position.copy(frame(-124, 63, -27 - 35*offset))
        .applyAxisAngle(north, .055 * Math.sin(time*.034));
    }
    if (station) {
      station.root.visible = phase === 'station';
      if (station.root.visible) station.update(time);
    }
    if (tower) {
      tower.root.visible = phase === 'elevator';
      if (tower.root.visible) tower.update(age);
    }
    if (gas) {
      gas.visible = phase === 'jupiter';
      if (gas.visible) {
        backdrop(gas, 188, -.43, .16);
        gas.rotateZ(-.19);
        gas.material.uniforms.clock.value = time;
        gas.material.uniforms.fade.value = free ? 1 : ease(t*1.35);
      }
    }
    if (star) {
      star.visible = phase === 'solar' || phase === 'centuries';
      if (star.visible) {
        const close = phase === 'solar';
        const h = backdrop(star, 301, close ? -.32 : -.54, close ? .33 : .46);
        star.scale.setScalar(h * (close ? 1.28 : .052 + .53 * Math.exp(-age*.29)));
        star.material.uniforms.clock.value = time;
        star.material.uniforms.gain.value = free ? 1 : ease(t*1.35);
      }
    }
    previousPhase = phase;
    previousT = t;
  }
  return {
    update,
    dispose() {
      release(group);
      release(engines.field);
      controls.minDistance = before.min;
      controls.maxDistance = before.max;
      moon.position.copy(before.moon);
      moon.visible = before.moonVisible;
    },
  };
}
