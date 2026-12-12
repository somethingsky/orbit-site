import * as THREE from 'three';
import { EARTH_RADIUS, KM_PER_UNIT } from './astronomy-model.js';

// Original, schematic meshes, built in metres. The solar wing spans follow
// NASA's Integrated Truss Structure and CMSA's Wentian specifications.
const WHITE = 0xf0f4f8, PEARL = 0xbcc7d3, STEEL = 0x536379, GOLD = 0xd59846;
const INK = 0x162739, BLUE = 0x3664aa, RED = 0xbe4738;
const xAxis = new THREE.Vector3(1, 0, 0);
const yAxis = new THREE.Vector3(0, 1, 0);
const zAxis = new THREE.Vector3(0, 0, 1);
const unitBox = new THREE.BoxGeometry();
const unitTube = new THREE.CylinderGeometry(1, 1, 1, 20);
const unitSphere = new THREE.SphereGeometry(1, 20, 12);
const sides = [-1, 1];

// Bake the many cabin rings, struts and solar cells into two draw calls per
// station. The second batch pivots on its own solar-array bearing.
class Parts {
  vertices = [];
  normals = [];
  colors = [];
  panels = [];
  indices = [];

  add(shape, center, size, color, rotation, panel = false) {
    const { position, normal, uv } = shape.attributes;
    const offset = this.vertices.length / 3;
    const transform = new THREE.Matrix4().compose(new THREE.Vector3(...center),
      rotation ?? new THREE.Quaternion(), new THREE.Vector3(...size));
    const normalTransform = new THREE.Matrix3().getNormalMatrix(transform);
    const vector = new THREE.Vector3();
    const tint = new THREE.Color(color);
    for (let i = 0; i < position.count; ++i) {
      vector.fromBufferAttribute(position, i).applyMatrix4(transform);
      this.vertices.push(vector.x, vector.y, vector.z);
      vector.fromBufferAttribute(normal, i).applyNormalMatrix(normalTransform);
      this.normals.push(vector.x, vector.y, vector.z);
      this.colors.push(tint.r, tint.g, tint.b);
      this.panels.push(uv.getX(i), uv.getY(i), panel ? 1 : 0);
    }
    for (const index of shape.index.array) this.indices.push(offset + index);
  }

  box(center, size, color, solar = false) {
    this.add(unitBox, center, size, color, null, solar);
  }

  tube(center, axis, radius, length, color) {
    this.add(unitTube, center, [radius, length, radius], color,
      new THREE.Quaternion().setFromUnitVectors(yAxis, axis));
  }

  link(from, to, radius, color) {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
    const center = a.clone().lerp(b, .5);
    const direction = b.sub(a);
    this.tube(center.toArray(), direction.clone().normalize(), radius, direction.length(), color);
  }

  cabin(center, axis, length, radius, stripe, base = WHITE) {
    const at = d => new THREE.Vector3(...center).addScaledVector(axis, d).toArray();
    this.tube(center, axis, radius, length, base);
    for (const s of sides) {
      this.tube(at(s * (length / 2 - .21)), axis, radius * 1.025, .36, STEEL);
      this.tube(at(s * (length / 2 - .74)), axis, radius * 1.017, .36, stripe);
      this.tube(at(s * length / 2), axis, radius * .76, .68, PEARL);
      this.tube(at(s * (length / 2 + .35)), axis, radius * .53, .16, INK);
    }
    for (let d = -length / 2 + 1.75; d < length / 2 - 1; d += 1.65) {
      this.tube(at(d), axis, radius * 1.01, .065, PEARL);
    }
  }

  // Each wing is a pair of photovoltaic blankets with a central boom.
  wing(x, sign, halfSpan, width, cellColor) {
    const begin = 2.2, length = halfSpan - begin, middle = sign * (begin + length / 2);
    this.box([x, 0, middle], [width, .085, length], cellColor, true);
    this.box([x, 0, sign * halfSpan / 2], [.28, .34, halfSpan], GOLD);
    for (const s of sides) {
      this.box([x + s * width / 2, 0, middle], [.12, .16, length], PEARL);
      this.box([x, 0, middle + s * length / 2], [width + .2, .18, .18], WHITE);
    }
  }

  mesh(material) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.vertices, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('tint', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('panel', new THREE.Float32BufferAttribute(this.panels, 3));
    geometry.setIndex(this.indices);
    return new THREE.Mesh(geometry, material);
  }
}

function buildISS(hull, wings) {
  // 94 m centre truss with exposed triangular bracing and equipment racks.
  for (const s of sides) {
    for (const z of sides) {
      hull.box([0, s * 1.36, z * 1.38], [94, .24, .24], PEARL);
    }
    for (let n = 0; n < 24; ++n) {
      const a = -47 + n * 94 / 24, b = a + 94 / 24;
      const h = n % 2 ? 1.32 : -1.32;
      hull.link([a, h, s * 1.34], [b, -h, s * 1.34], .12, WHITE);
      hull.link([a, s * 1.34, h], [b, s * 1.34, -h], .11, PEARL);
    }
    for (const x of [4.5, 11, 17, 24, 32, 46]) {
      hull.box([s * x, 0, 0], [2.6, 3.2, 3.4], x === 24 ? GOLD : PEARL);
      hull.box([s * x, 1.76, 0], [2.2, .34, 2.7], STEEL);
    }
    for (const x of [31.6, 47.8]) {
      hull.tube([s * x, 0, 0], xAxis, 1.26, 11.8, WHITE);
      for (const side of sides) wings.wing(s * x, side, 36.5, 12.7, 0x55426a);
    }
    // Coolant radiators and auxiliary arrays on the service modules.
    for (let i = 0; i < 3; ++i) {
      const x = s * (9.1 + 5.4 * i);
      for (let j = 0; j < 7; ++j) {
        hull.box([x, -.8, -3.5 - 2.4 * j], [4.65, .19, 2.25], j % 2 ? WHITE : PEARL);
      }
      hull.box([x, -.92, -9.8], [.23, .3, 17], STEEL);
    }
    hull.cabin([s * 6, -3.6, 11], xAxis, 8.4, 2.12, BLUE);
    hull.box([s * 8, -3.6, -17], [12, .13, 3.2], 0x244b94, true);
    hull.link([0, -3.8, s * 4], [s * 7, 0, 0], .24, PEARL);
  }
  for (const [z, length, radius, band] of [
    [-21, 8.6, 2.0, GOLD], [-11.4, 9.8, 2.1, RED], [-3.8, 4.9, 2.2, STEEL],
    [3.7, 9.2, 2.2, BLUE], [11.4, 5.3, 2.2, STEEL], [17.3, 5.7, 1.85, GOLD],
  ]) hull.cabin([0, -3.6, z], zAxis, length, radius, band);
  hull.add(unitSphere, [0, -5.8, 10.8], [1.6, 1.35, 1.6], INK);
  hull.cabin([0, -7.9, -6.3], yAxis, 5.9, 1.5, GOLD);
  hull.link([5, 1.5, 0], [8, 6.7, -1], .31, WHITE);
  hull.link([8, 6.7, -1], [4, 7.3, 6.8], .26, WHITE);
  hull.add(unitSphere, [8, 6.7, -1], [.59, .59, .59], STEEL);
}

function buildTiangong(hull, wings) {
  hull.add(unitSphere, [0, 0, 0], [2.3, 2.3, 2.3], PEARL);
  hull.cabin([0, 0, -5.1], zAxis, 6.7, 1.76, RED);
  hull.cabin([0, 0, -12], zAxis, 6.7, 2.1, RED);
  hull.cabin([0, 0, -20.5], zAxis, 8.7, 1.64, GOLD, PEARL);
  hull.cabin([0, 0, 4.7], zAxis, 5.5, 1.37, STEEL);
  hull.add(unitSphere, [0, 0, 7.65], [1.3, 1.3, 1.45], WHITE);
  for (const s of sides) {
    hull.cabin([s * 6.7, 0, 0], xAxis, 9.15, 2.1, RED);
    hull.cabin([s * 14.65, 0, 0], xAxis, 6.2, 1.57, BLUE, PEARL);
    hull.tube([s * 19.3, 0, 0], xAxis, 1.24, 3.45, GOLD);
    hull.tube([s * 20.8, 0, 0], zAxis, .88, 4.5, PEARL);
    for (const side of sides) wings.wing(s * 20.8, side, 27.8, 5.4, 0x2451a6);
    hull.box([s * 6, 0, -21.4], [9, .1, 2.04], 0x214994, true);
    hull.box([s * 4.3, 0, 4.7], [6, .12, 1.75], 0x3662a0, true);
    hull.box([s * 9.4, 1.82, -.34], [3, .92, 2], STEEL);
    hull.box([s * 9.4, 2.36, -.34], [2.9, .26, 1.97], PEARL);
    hull.link([s * 2, .6, -12], [s * 3.3, 2.8, -9.5], .14, GOLD);
    hull.add(unitSphere, [s * 3.3, 2.8, -9.5], [1.03, .22, 1.03], WHITE);
  }
  hull.link([3.6, 1.8, 0], [5.6, 4, -4.5], .21, WHITE);
  hull.link([5.6, 4, -4.5], [1.8, 4.2, -8.1], .18, WHITE);
  hull.add(unitSphere, [5.6, 4, -4.5], [.4, .4, .4], BLUE);
}

function stationMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { sun: { value: new THREE.Vector3() }, daylight: { value: 1 } },
    vertexShader: `
      attribute vec3 tint, panel;
      varying vec3 coating, cell, norm, eye;
      void main() {
        coating=tint; cell=panel;
        norm=normalize(normalMatrix*normal);
        vec4 p=modelViewMatrix*vec4(position,1.);
        eye=-p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      varying vec3 coating, cell, norm, eye;
      uniform vec3 sun;
      uniform float daylight;
      void main() {
        vec3 n=normalize(norm), v=normalize(eye), l=mat3(viewMatrix)*sun;
        float cosine=max(dot(n,l),0.);
        float sheen=pow(max(dot(n,normalize(v+l)),0.),34.);
        vec3 paint=coating;
        if(cell.z>.5) {
          vec2 grid=cell.xy*vec2(6.,23.);
          vec2 seam=abs(fract(grid+.5)-.5);
          vec2 width=clamp(fwidth(grid)*.6,.012,.46);
          vec2 g=1.-smoothstep(vec2(0.),width,seam);
          paint+=vec3(.45,.31,.18)*max(g.x,g.y)*min(1.,.055/max(width.x,width.y));
          paint+=vec3(.055,.13,.32)*pow(1.-abs(dot(n,v)),2.);
          sheen*=1.7;
        }
        vec3 fill=vec3(.20,.30,.50)*(.78+.22*n.y);
        vec3 light=vec3(1.,.91,.74)*daylight;
        vec3 rgb=paint*(fill+light*1.65*cosine)+light*sheen;
        rgb+=vec3(.065,.11,.18)*pow(1.-abs(dot(n,v)),3.);
        gl_FragColor=vec4(rgb,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createStation(id) {
  const hull = new Parts(), wings = new Parts();
  if (id === 25544) buildISS(hull, wings);
  else buildTiangong(hull, wings);
  const model = new THREE.Group();
  const material = stationMaterial();
  const panels = wings.mesh(material);
  model.add(hull.mesh(material), panels);
  model.name = id === 25544 ? 'ISS' : 'Tiangong';
  model.scale.setScalar(1 / (1000 * KM_PER_UNIT));
  const basis = new THREE.Matrix4(), radial = new THREE.Vector3();
  const cross = new THREE.Vector3(), forward = new THREE.Vector3();
  return {
    model,
    update(state, sun) {
      model.position.copy(state.position);
      radial.copy(state.position).normalize();
      cross.crossVectors(radial, state.velocityDirection).normalize();
      forward.crossVectors(cross, radial);
      model.quaternion.setFromRotationMatrix(basis.makeBasis(cross, radial, forward));
      panels.rotation.x = .3 * forward.dot(sun);
      material.uniforms.sun.value.copy(sun);
      const along = state.position.dot(sun);
      const clearance = Math.sqrt(Math.max(0, state.position.lengthSq() - along * along)) - EARTH_RADIUS;
      material.uniforms.daylight.value = along >= 0 ? 1 : THREE.MathUtils.smoothstep(clearance, -.025, .025);
    },
  };
}
