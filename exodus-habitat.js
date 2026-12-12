import * as THREE from 'three';
import { EARTH_RADIUS } from './astronomy-model.js';

const full = Math.PI * 2;

function kit() {
  const metal = (color, shininess = 35) => new THREE.MeshPhongMaterial({
    color, shininess, specular: 0x8195b2, emissive: color, emissiveIntensity: .12,
  });
  const light = color => new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(2), toneMapped: false,
  });
  const bone = metal(0xd9e1ea);
  const iron = metal(0x374459);
  const copper = metal(0xe28437);
  const panel = metal(0x174377, 79);
  const blue = light(0x66edff);
  const amber = light(0xff9138);
  function part(parent, geometry, material, a = 0, b = 0, c = 0) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(a, b, c);
    parent.add(mesh);
    return mesh;
  }
  const ring = (parent, radius, width, mat, depth) =>
    part(parent, new THREE.TorusGeometry(radius, width, 8, 112), mat, 0, 0, depth);
  const tube = (parent, radius, height, mat, at) =>
    part(parent, new THREE.CylinderGeometry(radius, radius, height, 18), mat, 0, at, 0);
  const box = (parent, size, mat, ...pos) => part(parent, new THREE.BoxGeometry(...size), mat, ...pos);
  // Repeated windows, radiator segments and trusses are a single draw call each.
  function repeat(parent, size, mat, n, set) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(...size), mat, n);
    const stamp = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      set(stamp, i, full * i / n);
      stamp.updateMatrix();
      mesh.setMatrixAt(i, stamp.matrix);
    }
    parent.add(mesh);
  }
  return { bone, iron, copper, blue, amber, panel, repeat, tube, ring, box };
}

// A two-wheel, counter-rotating habitat around a fixed docking spindle.
export function habitat() {
  const { bone, iron, copper, blue, amber, panel, repeat, tube, ring, box } = kit();
  const root = new THREE.Group();
  const spindle = new THREE.Group();
  spindle.rotation.x = Math.PI / 2;
  root.add(spindle);
  tube(spindle, .105, 1.12, iron, 0);
  tube(spindle, .134, .58, bone, .052);
  tube(spindle, .121, .11, copper, .44);
  tube(spindle, .053, .32, bone, .642);
  tube(spindle, .093, .016, blue, .79);
  for (const s of [-1, 1]) {
    box(root, [.042, 1.72, .036], iron, 0, s * .86, -.45);
    repeat(root, [.34, .089, .024], panel, 24, (o, i) => {
      o.position.set(i % 2 ? -.21 : .21, s * (.61 + Math.floor(i / 2) * .096), -.45);
    });
    box(root, [.031, .036, .048], amber, 0, 1.76 * s, -.45);
  }
  const rings = [1, .66].map((r, idx) => {
    const hub = new THREE.Group();
    root.add(hub);
    hub.position.z = idx ? .23 : -.09;
    const circle = (size, mat, n, dist, depth) => repeat(hub, size, mat, n, (o, i, a) => {
      o.position.set(Math.cos(a) * dist, Math.sin(a) * dist, depth);
      o.rotation.z = a;
    });
    ring(hub, r, .063, iron, 0);
    ring(hub, r - .055, .006, blue, .056);
    ring(hub, r + .068, .009, copper, -.028);
    circle([.135, .122 * r, .131], bone, 40, r, .009);
    circle([.029, .031 * r, .012], blue, 80, r, .077);
    circle([.162, .027, .155], copper, 8, r, .007);
    circle([r - .14, .04, .055], iron, 8, (r + .14) * .5, 0);
    circle([r - .15, .012, .012], bone, 8, (r + .14) * .5, .035);
    circle([.029, .027, .03], amber, 8, r + .075, .06);
    return hub;
  });
  return {
    root,
    update(time) {
      rings[0].rotation.z = time * .098;
      rings[1].rotation.z = -time * .145;
      amber.color.setRGB(2.1, .44, .08).multiplyScalar(.69 + .31 * Math.cos(3.3 * time));
    },
  };
}

// The shaft follows the equator to the geostationary ring. The vehicle and
// cable widths are deliberately exaggerated so they read at planetary scales.
export function skyhook() {
  const { bone, iron, copper, blue, amber, panel, repeat, tube, ring, box } = kit();
  const root = new THREE.Group();
  const length = 42.164 - EARTH_RADIUS;
  tube(root, .009, length + 3, blue, length / 2 + 1.5);
  for (const s of [-1, 1]) {
    tube(root, .016, length + 3, iron, length / 2 + 1.5).position.x = .095 * s;
  }
  repeat(root, [.222, .017, .032], bone, 176, (o, i) => o.position.set(0, .218 * i, 0));
  repeat(root, [.235, .018, .04], amber, 44, (o, i) => o.position.set(0, .872 * i, 0));
  tube(root, .41, .085, bone, .028);
  tube(root, .32, .128, iron, .116);
  tube(root, .29, .026, amber, .178);
  tube(root, .20, .25, copper, .293);
  tube(root, .54, .32, iron, length);
  ring(root, 1.15, .093, bone, 0).rotateX(Math.PI / 2).position.y = length;
  box(root, [2.24, .09, .09], copper, 0, length, 0);
  tube(root, .18, 1.22, bone, length + 3);
  const car = new THREE.Group();
  root.add(car);
  tube(car, .159, .54, bone, 0);
  tube(car, .178, .24, iron, 0);
  for (const s of [-1, 1]) {
    tube(car, .177, .032, amber, s * .255);
    tube(car, .179, .022, blue, s * .081);
    tube(car, .138, .088, copper, s * .312);
    box(car, [.06, .83, .066], iron, s * .235, 0, 0);
    box(car, [.691, .038, .042], bone, s * .41, 0, 0);
    repeat(car, [.081, .415, .023], panel, 6, (o, i) => o.position.set(s * (.31 + i * .093), 0, .021));
    box(car, [.039, .021, .044], blue, s * .236, .405, 0);
  }
  return {
    root,
    update(time) {
      // Staggered lift and return in the near-surface staging zone.
      car.position.y = 2.35 - 1.37 * Math.cos(time * .23 - .68);
      car.rotation.y = .1 * Math.sin(time * .18);
    },
  };
}
