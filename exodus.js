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

// A thin, inclined band left in the 2058 archive. It fades astern before
// the outward leg. The real Moon mesh is never scaled, damaged or reparented.
function lunarDust(frame, lowPower) {
  const count = lowPower ? 260 : 720;
  const mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({color:0xc8c3b8, roughness:.9, transparent:true, depthWrite:false}), count);
  const rock = new THREE.Object3D();
  const random = i => THREE.MathUtils.euclideanModulo(Math.sin(i*18.1263) * 6523.73, 1);
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996;
    const r = 10.3 + random(i + 2) * 2.6;
    const size = .012 + .14 * Math.pow(random(i+3), 6);
    rock.position.copy(frame(r*Math.sin(a), 3.6*Math.cos(a) + random(i+5)*.74, r*Math.cos(a)));
    rock.rotation.set(a, i*.78, i*.37);
    rock.scale.set(size, size*.58, size*.85);
    rock.updateMatrix();
    mesh.setMatrixAt(i, rock.matrix);
  }
  mesh.name = '2058 / lunar debris';
  return mesh;
}

// A self-contained, deliberately compressed miniature. Never write back to
// the simulation clock, archive, solar coordinates or the selected satellite.
export function createExodus({ scene, globe, moon, sun, camera, controls, reduced, lowPower }) {
  const before = {
    moon: moon.position.clone(), min: controls.minDistance, max: controls.maxDistance,
    moonVisible: moon.visible,
  };
  // +a is always sunward. Exhaust leaves on this side, thrust and the
  // leading course marker point toward -a. The lighting uses the same sun.
  const sunward = sun.clone().normalize();
  const east = sunward.clone().cross(up).normalize();
  const north = east.clone().cross(sunward).normalize();
  const frame = (e, n, a) => east.clone().multiplyScalar(e).addScaledVector(north,n).addScaledVector(sunward,a);
  const group = new THREE.Group();
  scene.add(group);
  const engines = propulsion(globe, sunward, east, north, lowPower);
  const course = plotCourse(frame);
  // The mission starts on a terminal screen, before the first update.
  engines.field.visible = course.root.visible = false;
  group.add(course.root);
  const stationPos = frame(1, .24, -.25).setLength(9.6);
  const stationView = frame(.84, -.46, .42).normalize();
  const axis = up.clone().applyQuaternion(globe.quaternion);
  const cable = frame(1, 0, .53).projectOnPlane(axis).normalize();
  const cableView = frame(.14, .60, .77).normalize();
  const focus = vector(), eye = vector();
  let previousPhase, previousT, previousAspect, startTime, startEye, startFocus;
  let station, tower, gas, star, dust;

  // Populate the optional encounters only on demand.
  function visit(phase) {
    if ((phase === 'ignite' || phase === 'depart') && !dust) {
      dust = lunarDust(frame, lowPower);
      group.add(dust);
    }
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
    const scale = Math.max(1, .75 / camera.aspect);
    const h = Math.tan(camera.fov * Math.PI / 360);
    // Preserve room for the tip of the plume on square and portrait screens.
    const launchScale = Math.max(scale, .49 / (camera.aspect * h));
    focus.set(0, 0, 0);
    controls.minDistance = EARTH_RADIUS + .59;
    controls.maxDistance = Math.max(100, 54 * scale);
    switch (phase) {
      case 'lunar':
      case 'ready':
        focus.copy(sunward).multiplyScalar(1.44);
        eye.copy(frame(.79, .24, .86)).setLength(31.5 * scale);
        break;
      case 'ignite':
        focus.copy(sunward).multiplyScalar(2.03);
        eye.copy(frame(1, -.03, .32)).setLength(31 * launchScale);
        break;
      case 'station':
        focus.copy(stationPos);
        eye.copy(stationView).multiplyScalar(6.08 * scale);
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
      case 'centuries': {
        // Look back *from ahead* of the outbound Earth. Compose the Sun
        // above the limb at its real direction, even on a narrow screen.
        const later = phase === 'centuries';
        eye.copy(frame((later ? .62 : .56) * Math.min(1.6, camera.aspect) * h,
          (later ? .52 : .48) * h, -1)).setLength((later ? 53 : 39) * scale);
        break;
      }
      default:
        eye.copy(frame(1, -.19, .19)).setLength(38 * scale);
    }
    // Compose above the timeline, leaving the planet clear of the year.
    right.crossVectors(up, eye).normalize();
    top.crossVectors(eye, right).normalize();
    const lift = camera.aspect < 1 ? .055 : .175;
    focus.addScaledVector(top, -eye.length() * h * lift);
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
  }
  function update({ phase, t, elapsed, free, ignition, solarRadius, au }) {
    const changed = phase !== previousPhase || t < previousT;
    if (changed) {
      startEye = camera.position.clone();
      startFocus = controls.target.clone();
      startTime = elapsed;
      visit(phase);
    }
    shot(phase);
    if (!free || changed || previousAspect !== camera.aspect) {
      placeCamera(free || phase === 'ready' || (phase === 'voyage' && previousPhase === 'depart') ? 1 : t);
    } else if (camera.position.length() < EARTH_RADIUS + .18) {
      camera.position.setLength(EARTH_RADIUS + .18);
    }
    const time = reduced ? 0 : elapsed;
    const age = reduced ? 0 : elapsed - startTime;
    const departure = phase === 'depart' ? ease(t) : phase === 'voyage' ? 1 : 0;
    const hardware = phase === 'station' || phase === 'elevator';
    engines.update(time, ignition, hardware ? .15 : 1);
    course.update(departure, time);
    moon.visible = phase === 'lunar' || phase === 'ready';
    if (moon.visible) {
      const approach = phase === 'ready' ? 1 : ease(t);
      backdrop(moon, 81 - 42*approach, .67 - .08*approach, .52 - .12*approach);
    }
    if (dust) {
      dust.visible = phase === 'ignite' || phase === 'depart';
      if (dust.visible) {
        dust.material.opacity = phase === 'ignite' ? 1 : 1 - ease(t*1.6);
        dust.quaternion.setFromAxisAngle(north, .042*time);
      }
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
        gas.lookAt(eye);
        gas.rotateZ(-.19);
        gas.material.uniforms.clock.value = time;
        gas.material.uniforms.fade.value = free ? 1 : ease(t*1.35);
      }
    }
    if (star) {
      star.visible = phase === 'solar' || phase === 'centuries';
      if (star.visible) {
        const distant = 1500;
        const halo = .085;
        const energy = Math.min(1, 8.4 / au);
        star.position.copy(camera.position).addScaledVector(sunward, distant);
        star.lookAt(camera.position);
        star.scale.setScalar(distant * halo);
        const uniforms = star.material.uniforms;
        uniforms.radius.value = Math.tan(solarRadius) / halo;
        uniforms.clock.value = time;
        uniforms.alert.value = phase === 'solar' ? 1 : 0;
        uniforms.gain.value = (free ? 1 : ease(t*1.6)) * (.09 + .91 * energy);
      }
    }
    previousPhase = phase;
    previousT = t;
    previousAspect = camera.aspect;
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
