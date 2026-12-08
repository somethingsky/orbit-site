import * as THREE from 'three';
import {
  BODIES, DISTANT_BODIES, EARTH_RADIUS, KM_PER_UNIT, MOON_RADIUS, bodyRotation, helioPosition,
} from './astronomy-model.js';

const surfaceVertex = `
  varying vec2 texUV;
  varying vec3 norm;
  varying vec3 world;
  void main() {
    texUV = uv;
    world = (modelMatrix * vec4(position, 1.)).xyz;
    norm = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  }`;
const output = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

function surface(fragment, sun, uniforms = {}, options = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: fragment,
    uniforms: { sun: { value: sun }, ...uniforms },
    ...options,
  });
}

function makePlanetTexture(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const palettes = {
    mercury: ['#8d8982', '#5d5a57', '#c0b9aa'],
    venus: ['#d8bd8d', '#a77c4e', '#f0d8aa'],
    mars: ['#b85e3d', '#713c32', '#e49a65'],
    jupiter: ['#c9a982', '#795b4a', '#ead4b2'],
    saturn: ['#d5bd91', '#8d7559', '#f0dfb8'],
    uranus: ['#7cb9c0', '#4c8998', '#b0d9d7'],
    neptune: ['#315fa8', '#193c83', '#5f9cdb'],
  };
  const colors = palettes[kind];
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, colors[2]);
  gradient.addColorStop(.48, colors[0]);
  gradient.addColorStop(1, colors[1]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let seed = kind.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 17);
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  if (['jupiter', 'saturn', 'uranus', 'neptune', 'venus'].includes(kind)) {
    const rows = kind === 'jupiter' ? 34 : kind === 'saturn' ? 28 : 22;
    for (let i = 0; i < rows; i++) {
      const y = i / rows * canvas.height;
      const h = canvas.height / rows * (.25 + rand() * .95);
      ctx.globalAlpha = .08 + rand() * (kind === 'jupiter' ? .25 : .15);
      ctx.fillStyle = i % 2 ? colors[1] : colors[2];
      ctx.fillRect(0, y, canvas.width, h);
      if (kind === 'jupiter' && i % 6 === 2) {
        ctx.globalAlpha = .35;
        ctx.fillStyle = '#a95743';
        ctx.beginPath();
        ctx.ellipse(180 + rand() * 420, y + h * .6, 26 + rand() * 40, 8 + rand() * 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (kind === 'venus') {
      for (let i = 0; i < 18; i++) {
        ctx.globalAlpha = .06 + rand() * .08;
        ctx.strokeStyle = '#fff0c9';
        ctx.lineWidth = 5 + rand() * 18;
        ctx.beginPath();
        const y = rand() * canvas.height;
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(190, y - 20, 490, y + 30, canvas.width, y - 8);
        ctx.stroke();
      }
    }
  } else {
    for (let i = 0; i < (kind === 'mercury' ? 150 : 75); i++) {
      const x = rand() * canvas.width, y = rand() * canvas.height;
      const r = (kind === 'mercury' ? 2 : 3) + rand() * (kind === 'mercury' ? 11 : 18);
      ctx.globalAlpha = .08 + rand() * .22;
      ctx.fillStyle = rand() > .5 ? colors[1] : colors[2];
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha *= .7;
      ctx.strokeStyle = colors[1];
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x - r * .12, y - r * .1, r * .72, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  for (let i = 0; i < 4200; i++) {
    ctx.globalAlpha = rand() * .075;
    ctx.fillStyle = rand() > .5 ? '#ffffff' : '#1b1b1b';
    ctx.fillRect(rand() * canvas.width, rand() * canvas.height, 1 + rand() * 2, 1 + rand() * 2);
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,248,220,1)');
  g.addColorStop(.12, 'rgba(255,220,150,.82)');
  g.addColorStop(.34, 'rgba(255,151,75,.28)');
  g.addColorStop(1, 'rgba(255,110,35,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSunTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const base = ctx.createLinearGradient(0, 0, 0, canvas.height);
  base.addColorStop(0, '#fff1b8');
  base.addColorStop(.3, '#ffc66f');
  base.addColorStop(.68, '#f58a36');
  base.addColorStop(1, '#d95b26');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let seed = 81721;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 125; i++) {
    const x = rand() * canvas.width, y = rand() * canvas.height;
    const rx = 8 + rand() * 48, ry = 3 + rand() * 17;
    ctx.globalAlpha = .035 + rand() * .11;
    ctx.fillStyle = rand() > .5 ? '#fff4ca' : '#9e3c20';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * .5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 48; i++) {
    const y = rand() * canvas.height;
    ctx.globalAlpha = .04 + rand() * .08;
    ctx.strokeStyle = '#fff0bd';
    ctx.lineWidth = 1 + rand() * 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(180, y + rand() * 24 - 12, 520, y + rand() * 28 - 14, canvas.width, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createGlobe(scene, sun, day, night, cloud) {
  const geometry = new THREE.SphereGeometry(EARTH_RADIUS, 72, 48);
  const earth = new THREE.Mesh(geometry, surface(`
    uniform sampler2D day, night, cloud;
    uniform vec3 sun;
    varying vec2 texUV;
    varying vec3 norm, world;
    void main(){
      vec3 n=normalize(norm);
      vec3 v=normalize(cameraPosition-world);
      float light=dot(n,sun);
      float dayWeight=smoothstep(-.17,.19,light);
      vec3 dayRgb=texture2D(day,texUV).rgb;
      vec3 nightRgb=texture2D(night,texUV).rgb;
      float cloudMask=smoothstep(.12,.78,texture2D(cloud,texUV).r);
      float cloudShadow=1.0-cloudMask*.20;
      vec3 daylight=dayRgb*(.12+1.78*max(light,0.))*cloudShadow;
      vec3 dark=dayRgb*vec3(.018,.035,.085)+nightRgb*vec3(1.18,.91,.68)*2.05;
      float ocean=smoothstep(.025,.13,dayRgb.b-dayRgb.r);
      vec3 halfVector=normalize(sun+v);
      float specular=pow(max(dot(n,halfVector),0.),52.)*ocean*max(light,0.)*.22;
      float limb=pow(1.-max(dot(n,v),0.),4.4);
      float dusk=exp(-abs(light+.018)*13.)*limb;
      vec3 twilight=dusk*vec3(.086,.027,.009);
      vec3 color=mix(dark,daylight,dayWeight)+twilight+specular*vec3(.72,.88,1.);
      gl_FragColor=vec4(color,1.);
      ${output}
    }`, sun, { day: { value: day }, night: { value: night }, cloud: { value: cloud } }));
  const cloudMaterial = surface(`
    uniform sampler2D cloud;
    uniform vec3 sun;
    uniform float opacity;
    varying vec2 texUV;
    varying vec3 norm;
    void main(){
      float d=dot(normalize(norm),sun);
      float density=smoothstep(.09,.66,texture2D(cloud,texUV).r);
      float lit=smoothstep(-.28,.48,d);
      vec3 rgb=mix(vec3(.035,.055,.10),vec3(.78,.88,1.),lit);
      float silverLining=pow(max(1.-abs(d),0.),5.)*.24;
      rgb+=silverLining*vec3(.35,.62,.9);
      gl_FragColor=vec4(rgb,density*opacity);
      ${output}
    }`, sun, { cloud: { value: cloud }, opacity: { value: .58 } },
    { transparent: true, depthWrite: false });
  const clouds = new THREE.Mesh(geometry, cloudMaterial);
  clouds.scale.setScalar(1.0025);
  const globe = new THREE.Group();
  globe.add(earth, clouds);
  scene.add(globe);

  const outerScale = 1.045;
  const atmosphere = new THREE.Mesh(geometry, surface(`
    uniform vec3 sun;
    uniform float groundRadius, outerRadius;
    varying vec3 world;
    void main() {
      vec3 eye = cameraPosition;
      float eyeSquared = dot(eye, eye);
      bool withinAir = eyeSquared < outerRadius * outerRadius;
      if (gl_FrontFacing == withinAir) discard;

      vec3 ray = normalize(world - eye);
      float projection = dot(eye, ray);
      float closestSquared = max(0., eyeSquared - projection * projection);
      float shell = sqrt(max(0., outerRadius * outerRadius - closestSquared));
      float begin = max(0., -projection - shell);
      float end = -projection + shell;
      float ground = groundRadius * groundRadius - closestSquared;
      if (ground > 0.) end = min(end, -projection - sqrt(ground));
      float stepSize = max(0., end - begin) / 10.;
      if (stepSize <= 0.) discard;

      float blue = 0., amber = 0., dark = 0.;
      for (int index = 0; index < 10; ++index) {
        vec3 p = eye + ray * (begin + (float(index) + .5) * stepSize);
        float radius = length(p);
        float height = max(0., radius - groundRadius);
        float incidence = dot(p / radius, sun);
        float horizon = -sqrt(max(0., 1. - pow(groundRadius / radius, 2.)));
        float lit = smoothstep(horizon - .035, horizon + .075, incidence);
        float air = exp(-height / .024) + .22 * exp(-height / .063);
        blue += air * lit * (.53 + .47 * smoothstep(-.02, .65, incidence));
        amber += exp(-height / .018) * lit * exp(-abs(incidence - horizon - .018) * 18.);
        dark += air * (1. - lit);
      }
      float phase = .77 + .23 * pow(abs(dot(ray, sun)), 2.);
      float optical = blue * stepSize * phase;
      float glow = 1. - exp(-1.8 * optical);
      float warmth = (1. - exp(-1.28 * amber * stepSize)) * .80;
      float night = (1. - exp(-.52 * dark * stepSize)) * .10;
      vec3 color = (vec3(.07,.37,1.) * glow + vec3(1.,.28,.042) * warmth +
        vec3(.019,.057,.20) * night) / max(.001, glow + warmth + night);
      gl_FragColor = vec4(color, min(.92, glow + warmth + night));
      ${output}
    }`, sun, { groundRadius: { value: EARTH_RADIUS }, outerRadius: { value: EARTH_RADIUS * outerScale } }, {
    side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    forceSinglePass: true, toneMapped: false,
  }));
  atmosphere.scale.setScalar(outerScale);
  atmosphere.renderOrder = 2;
  scene.add(atmosphere);

  return globe;
}

export function createMoon(scene, texture) {
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(MOON_RADIUS, 56, 40),
    new THREE.MeshStandardMaterial({ map: texture, roughness: 1 }),
  );
  scene.add(moon);
  return moon;
}

export function createSolarScene() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 2000, 5_200_000);
  const worldSun = new THREE.Vector3();
  const heliocentricEarth = new THREE.Vector3();
  const bodies = new Map();

  for (const name of DISTANT_BODIES) {
    const radius = BODIES[name].radius / KM_PER_UNIT;
    const geometry = new THREE.SphereGeometry(radius, 32, 24);
    const material = name === 'Sun'
      ? new THREE.MeshBasicMaterial({ map: makeSunTexture(), toneMapped: false })
      : surface(`
          uniform vec3 sun;
          uniform sampler2D map;
          varying vec2 texUV;
          varying vec3 norm, world;
          void main() {
            float incident = max(dot(normalize(norm), normalize(sun - world)), 0.);
            gl_FragColor = vec4(texture2D(map, texUV).rgb * (.024 + 1.3 * pow(incident, .7)), 1.);
            ${output}
          }`, worldSun, { map: { value: makePlanetTexture(name.toLowerCase()) } });
    const mesh = new THREE.Mesh(geometry, material);
    if (name === 'Saturn') {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(74.5, 140.2, 96),
        new THREE.MeshBasicMaterial({
          color: 0xcdbb9c, side: THREE.DoubleSide, transparent: true, opacity: .58, depthWrite: false,
        }),
      );
      ring.rotation.x = Math.PI / 2;
      mesh.add(ring);
    }
    mesh.userData.helio = new THREE.Vector3();
    scene.add(mesh);
    bodies.set(name, mesh);
  }

  const glare = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture(), transparent: true, opacity: .66, toneMapped: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glare.scale.set(8600, 8600, 1);
  scene.add(glare);

  let positionedAt = -Infinity;
  return {
    camera, bodies, worldSun,
    update(date, sunDirection) {
      helioPosition('Earth', date, heliocentricEarth);
      worldSun.copy(heliocentricEarth).negate();
      sunDirection.copy(worldSun).normalize();
      bodies.get('Sun').position.copy(worldSun);
      glare.position.copy(worldSun);

      if (Math.abs(date - positionedAt) >= 60_000) {
        for (const [name, body] of bodies) {
          if (name !== 'Sun') helioPosition(name, date, body.userData.helio);
          bodyRotation(name, date, body.quaternion);
        }
        positionedAt = +date;
      }
      // Translate heliocentric coordinates at render time to center the frame on Earth.
      for (const [name, body] of bodies) {
        if (name === 'Sun') continue;
        body.position.copy(body.userData.helio).sub(heliocentricEarth);
      }
    },
    resize(view) {
      camera.fov = view.fov;
      camera.aspect = view.aspect;
      camera.updateProjectionMatrix();
    },
    render(renderer, view) {
      camera.position.copy(view.position);
      camera.quaternion.copy(view.quaternion);
      renderer.render(scene, camera);
    },
  };
}
