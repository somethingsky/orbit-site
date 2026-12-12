import * as THREE from 'three';
import { EARTH_RADIUS } from './astronomy-model.js';

// Local radiance is kept even without the optional full-resolution compositor.
const additive = {
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
};
const turbulence = `
  float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y)*q.z);
  }
  float noise2(vec2 p) {
    vec2 q=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash21(q),hash21(q+vec2(1,0)),f.x),
               mix(hash21(q+vec2(0,1)),hash21(q+vec2(1)),f.x), f.y);
  }
  float fbm(vec2 p) {
    mat2 twist=mat2(1.72,-1.19,1.19,1.72);
    return .57*noise2(p)+.28*noise2(twist*p)+.15*noise2(twist*twist*p);
  }`;

// Each launch field has 80 individually phased nozzles. The high-altitude
// plumes merge in groups, so their fill cost stays bounded even at ignition.
export function propulsion(globe, sunward, east, north, lowPower) {
  const local = globe.quaternion.clone().invert();
  const field = new THREE.Group();
  globe.add(field);
  const tips = [], plumes = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const count = 125;
  for (let i = 0; i < count; i++) {
    const y = 1 - .427 * (i + .5) / count;
    const r = Math.sqrt(1 - y * y);
    const normal = sunward.clone().multiplyScalar(y)
      .addScaledVector(east, r * Math.cos(golden * i))
      .addScaledVector(north, r * Math.sin(golden * i)).applyQuaternion(local);
    const tangent = new THREE.Vector3().crossVectors(normal, north.clone().applyQuaternion(local)).normalize();
    const cross = new THREE.Vector3().crossVectors(tangent, normal);
    const phase = i / count;
    const power = .55 + .29 * Math.cos(72.9 * i) + .24 * (1 - i / count);
    plumes.push(normal, phase, power, i);
    for (let j = 0; j < 80; j++) {
      const d = .046 * Math.sqrt(j / 80);
      const angle = golden * (j + i);
      const n = normal.clone().addScaledVector(tangent, d * Math.cos(angle))
        .addScaledVector(cross, d * Math.sin(angle)).normalize();
      tips.push(n, phase + j / (80 * count), power * (.75 + .25 * Math.cos(19.13 * j)), j + i * 80);
    }
  }
  const uniforms = {
    clock: { value: 0 }, firing: { value: 0 }, axis: { value: sunward.clone().applyQuaternion(local) },
    radius: { value: EARTH_RADIUS + .023 }, visibility: { value: 1 },
  };
  const header = `
    uniform float clock, firing, radius, visibility;
    uniform vec3 axis;
    attribute vec3 site, timing;
    varying vec2 p;
    varying float lum, seed;
    void main(){
      seed=timing.z;
      float lit=smoothstep(timing.x, min(1., timing.x + .032), firing);
      vec3 base=site*radius;
      vec3 center=(modelViewMatrix*vec4(base,1.)).xyz;
      lum=visibility*lit;
      p=vec2(uv.x*2.-1.,uv.y);
  `;
  function batch(data, vertex, fragment, segments = 1) {
    const plane = new THREE.PlaneGeometry(1, 1, 1, segments);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.attributes.position);
    geometry.setAttribute('uv', plane.attributes.uv);
    const n = data.length / 4;
    const sites = new Float32Array(n * 3);
    const timings = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      data[i * 4].toArray(sites, i * 3);
      timings[i * 3] = data[i * 4 + 1];
      timings[i * 3 + 1] = data[i * 4 + 2];
      timings[i * 3 + 2] = data[i * 4 + 3];
    }
    geometry.instanceCount = n;
    geometry.setAttribute('site', new THREE.InstancedBufferAttribute(sites, 3));
    geometry.setAttribute('timing', new THREE.InstancedBufferAttribute(timings, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      ...additive, uniforms, side: THREE.DoubleSide, forceSinglePass: true,
      vertexShader: header + vertex + '\n gl_Position=projectionMatrix*vec4(center,1.); }',
      fragmentShader: `
        varying vec2 p;
        varying float lum, seed;
        uniform float clock;
        void main(){
          ${fragment}
          #include <colorspace_fragment>
        }`,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    field.add(mesh);
  }

  // Soft light spills into the ice and onto the underside of the cloud deck.
  batch(plumes, `
    vec3 u=normalize(cross(site,vec3(0.,1.,0.)));
    vec3 v=cross(u,site);
    center+=mat3(modelViewMatrix)*((uv.x-.5)*u+(uv.y-.5)*v)*1.52;
    lum*=.7+.3*timing.y;
  `, `
    float d=length(vec2(p.x,p.y*2.-1.));
    gl_FragColor=vec4(.028,.36,1.18,lum*.61*pow(max(0.,1.-d),2.));
  `);
  batch(tips, `
    center.xy+=position.xy*.092;
    lum*=.82+.18*sin(seed*9.2+clock*4.);
  `, `
    float d=length(vec2(p.x,p.y*2.-1.));
    float core=1.-smoothstep(.09,.33,d);
    gl_FragColor=vec4(mix(vec3(.06,.57,1.5),vec3(1.5,2.1,2.6),core),
                      min(1.,core+.47*max(0.,1.-d))*lum);
  `);

  // The ribbons rotate about their physical 3-D axes to avoid edge-on popping.
  // The opaque globe's depth naturally masks jets on the far side.
  const ribbon = `
    vec3 flow=normalize(mat3(modelViewMatrix)*mix(axis,site,.24));
    vec3 x=cross(flow,normalize(-center));
    float factor=length(x);
    vec3 side=x/max(.0001,factor);
    lum*=smoothstep(.01,.19,factor);
  `;
  if (!lowPower) {
    batch(tips, ribbon + `
      center+=flow*p.y*(.08+timing.y*1.42)*lit+side*p.x*(.012+.009*p.y);
      lum*=.48;
    `, `
      float ray=1.-smoothstep(.03,.94,abs(p.x));
      gl_FragColor=vec4(.27,.78,1.25,ray*lum*(1.-p.y));
    `);
  }
  batch(plumes, ribbon + `
    float advance=p.y*(1.45+6.84*timing.y)*lit;
    advance*=1.+.024*sin(3.*clock+seed)+.018*sin(1.3*clock+seed*.3);
    float sway=.04*p.y*p.y*sin(7.*p.y-2.*clock+seed);
    center+=flow*advance+side*(sway+p.x*(.26+.63*p.y));
  `, `
    float d=abs(p.x+.024*p.y*sin(25.*p.y-3.*clock+seed));
    float ripples=.80+.12*sin(44.*p.y-6.*clock+seed)+.08*sin(6.*seed+94.*p.y-11.*clock+19.*p.x);
    float core=exp(-d*16.)*(1.-smoothstep(.03,.9,p.y));
    float sheath=exp(-d*4.7)*.48;
    float veil=.084*(1.-smoothstep(.04,.95,d));
    float fade=pow(1.-p.y,1.35)*smoothstep(.0,.12,p.y);
    vec3 tint=mix(vec3(.017,.28,1.18),vec3(.45,1.15,1.85),core);
    gl_FragColor=vec4(tint,(core+sheath+veil)*lum*fade*ripples*.64);
  `, lowPower ? 2 : 6);
  return {
    field,
    update(time, ignition, visibility) {
      field.visible = ignition > .001 && visibility > 0;
      uniforms.clock.value = time;
      uniforms.firing.value = ignition;
      uniforms.visibility.value = visibility;
    },
  };
}

// The gas giant uses a planet-fixed flow field with a winding anticyclone.
export function giant(reduced) {
  const uniforms = { clock: { value: 0 }, fade: { value: 0 } };
  const object = new THREE.Mesh(new THREE.SphereGeometry(69.91, 80, 48), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec3 surface;
      void main(){
        surface=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 surface;
      uniform float clock,fade;
      ${turbulence}
      void main(){
        vec3 n=normalize(surface);
        vec2 p=vec2(atan(n.x,n.z),asin(clamp(n.y,-1.,1.)));
        vec2 a=(p-vec2(-.32,-.20))*vec2(3.1,5.5);
        float r=length(a);
        float storm=1.-smoothstep(.74,1.12,r);
        float swirl=3.*exp(-r*r);
        float drift=clock*.006;
        p+=vec2(a.y,-a.x)*swirl*.092+vec2(drift,0.);
        float tide=fbm(p*vec2(8.,20.)+vec2(drift*3.,0.));
        float belt=p.y+.068*(tide-.5)+.013*(noise2(p*vec2(26.,95.))-.5);
        float clouds=fbm(vec2(p.x*9.,belt*143.));
        float streak=.45+.18*sin(belt*30.)+.15*cos(belt*11.)+.075*cos(belt*83.)+.73*(clouds-.5);
        vec3 rock=mix(vec3(.078,.028,.021),vec3(.55,.254,.122),smoothstep(.04,.57,streak));
        vec3 gas=mix(rock,vec3(1.30,.99,.69),smoothstep(.39,.95,streak));
        float vortex=.5+.5*sin(33.*r+swirl*4.+tide*9.+clock*.12);
        gas=mix(gas,mix(vec3(.25,.055,.02),vec3(.96,.265,.084),clouds*.8+vortex*.27),storm);
        float lit=smoothstep(-.16,.93,dot(n,normalize(vec3(-.68,.61,.32))));
        vec3 color=gas*(.043+.89*lit)+vec3(.042,.049,.084)*pow(1.-abs(n.z),3.);
        ${reduced ? '' : `
        float tick=floor(clock*.67);
        vec2 cell=vec2(.45,.18)+.87*(vec2(hash21(vec2(6.,tick)),hash21(vec2(1.,tick)))-.5);
        float flash=pow(max(0.,sin(clock*4.21)),16.);
        float fork=abs(p.x-cell.x+.058*(noise2(vec2(p.y*62.,tick))-.5));
        float glow=exp(-19.*length(p-cell))*(.8+1.6*exp(-260.*fork));
        color+=vec3(.29,.57,1.1)*flash*glow;
        `}
        gl_FragColor=vec4(color,fade);
        #include <colorspace_fragment>
      }`,
  }));
  object.renderOrder = -8;
  return object;
}

// A far-field direction, with an angular photosphere and a separate optical
// halo. A warning changes exposure, not the apparent radius or world position.
export function stellarFlare() {
  const uniforms = { clock:{value:0}, gain:{value:0}, radius:{value:0}, alert:{value:0} };
  const object = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    ...additive, uniforms,
    vertexShader: `
      varying vec2 p;
      void main() {
        p = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform float clock, gain, radius, alert;
      void main() {
        float r = length(p);
        float px = max(.000001, fwidth(p.x));
        float disk = 1. - smoothstep(max(0., radius - px*.6), radius + px*.6, r);
        float signal = alert * (.55 + .45 * sin(clock * 1.28));
        float angle = atan(p.y, p.x + .000001);
        float spikes = pow(abs(cos(angle * 5. + .13)), 32.) * exp(-16.*r);
        float streak = exp(-abs(p.y)*380. - abs(p.x)*4.);
        float falloff = .0038 / (.001 + r*r);
        vec3 glow = vec3(1., .48, .17) * (falloff + .10 * spikes + .10 * streak);
        glow += vec3(.88, .25, .047) * signal * (.28*exp(-r*6.) + .64*streak + .50*spikes);
        vec3 core = vec3(3.2, 2.84, 2.35) * disk;
        gl_FragColor = vec4(core + glow * (1. + .75 * signal), gain * (1. - smoothstep(.5, 1., r)));
        #include <colorspace_fragment>
      }`,
  }));
  object.name = 'Sun / distant observer';
  object.renderOrder = -7;
  return object;
}
