import * as THREE from 'three';
import { createEarthDetail, detailShader, makeFinePattern } from './earth-detail.js';
import {
  BODIES, DAY, DISTANT_BODIES, EARTH_RADIUS, KM_PER_UNIT, MOON_RADIUS, bodyRotation, helioPosition,
} from './astronomy-model.js';

const surfaceVertex = `
  varying vec2 texUV;
  varying vec3 localNormal;
  varying vec3 norm;
  varying vec3 world;
  void main() {
    texUV = uv;
    localNormal = normal;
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

// Displace the cloud deck and the corresponding ground shadow in the same UV frame.
// Drift is tied to the observation date, so seeking the archive is repeatable.
const cloudFlow = `
  uniform float drift;
  vec2 cloudCoord(vec2 uv) {
    float jet = sin(uv.y * 27. + drift * 12.56637) * .004 * sin(uv.y * 3.14159);
    return vec2(uv.x - drift - jet, uv.y);
  }
`;

// Vertical sheets give the auroral oval depth when looking along Earth's limb.
// This is a visual effect, not a space-weather measurement.
function addAuroras(globe, sun, clock) {
  const curtain = new THREE.PlaneGeometry(1, 1, 224, 4);
  curtain.boundingSphere = new THREE.Sphere(new THREE.Vector3(), EARTH_RADIUS + .5);
  return [1, -1].map(pole => {
    const mesh = new THREE.Mesh(curtain, new THREE.ShaderMaterial({
      uniforms: {
        pole: { value: pole }, radius: { value: EARTH_RADIUS }, sun: { value: sun }, clock,
      },
      side: THREE.DoubleSide, depthWrite: false, transparent: true, forceSinglePass: true,
      toneMapped: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float clock, pole, radius;
        uniform vec3 sun;
        varying float longitude, altitude, darkness;
        void main() {
          float angle = uv.x * 6.283185;
          float t = clock * .24;
          float fold = .035 * sin(angle * 5. + t)
                     + .021 * cos(angle * 11. - t * 1.6)
                     + .009 * sin(angle * 24. + t * 3.);
          float lat = 1.17 + .11 * cos(angle + 1.3 * pole) + fold + .043 * uv.y;
          vec3 radial = vec3(cos(angle) * cos(lat), pole * sin(lat), sin(angle) * cos(lat));
          float h = .086 + (.23 + .055 * sin(angle * 7. + t)) * uv.y;
          longitude = angle;
          altitude = uv.y;
          darkness = 1. - smoothstep(-.42, .06, dot(mat3(modelMatrix) * radial, sun));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(radial * (radius + h), 1.);
        }`,
      fragmentShader: `
        uniform float clock;
        varying float longitude, altitude, darkness;
        void main() {
          float a = longitude + sin(longitude * 13. + clock * .3) * .017;
          float ray = .72 + .19 * sin(a * 94. + clock * 1.4)
                          + .09 * sin(a * 193. - clock * 1.9);
          float wave = .58 + .26 * sin(a * 6. + clock * .51)
                           + .16 * cos(a * 16. - clock * .45);
          float fade = smoothstep(0., .10, altitude) * (1. - smoothstep(.14, 1., altitude));
          vec3 color = mix(vec3(.025, 1., .42), vec3(.55, .14, .96), smoothstep(.23, .75, altitude));
          gl_FragColor = vec4(color, darkness * wave * ray * fade * .68);
          #include <colorspace_fragment>
        }`,
    }));
    mesh.renderOrder = 3;
    globe.add(mesh);
    return mesh;
  });
}

export function createGlobe(scene, sun, day, night, cloud, economy = false, anisotropy = 4) {
  // Share the mesh across the three shells to keep their silhouettes aligned.
  const geometry = new THREE.SphereGeometry(EARTH_RADIUS, 160, 96);
  let closeGeometry;
  const pages = createEarthDetail(economy, anisotropy);
  for (const map of [cloud, day, night]) {
    map.wrapS = THREE.RepeatWrapping;
    map.needsUpdate = true;
  }
  const effects = {
    ...pages.uniforms, finePattern: { value: makeFinePattern() },
    cloud: { value: cloud }, drift: { value: 0 }, clock: { value: 0 },
    ice: { value: 0 }, ignition: { value: 0 }, lowPower: { value: false }, sunlight:{value:1},
  };
  const localSun = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const earth = new THREE.Mesh(geometry, surface(`
    uniform sampler2D day, night, cloud;
    uniform vec3 sun, localSun;
    uniform float clock, ice, ignition, sunlight;
    uniform bool lowPower;
    varying vec2 texUV;
    varying vec3 norm, world, localNormal;
    ${cloudFlow}
    ${detailShader}

    void main() {
      vec3 n = normalize(norm);
      vec3 v = normalize(cameraPosition - world);
      vec3 p = normalize(localNormal);
      float light = dot(n, sun);
      float lit = smoothstep(-.14, .18, light);
      float limb = pow(clamp(1. - dot(n, v), 0., 1.), 3.);
      vec3 dayRgb = texture2D(day, texUV).rgb;
      float ocean = smoothstep(.02, .13, dayRgb.b - dayRgb.r);
      float weight = 0., intensity = 0., surfaceGrain = 0.;
      if (detail > 0.) {
        vec4 raster = page(landAtlas, landPages, texUV, 900., 6., weight);
        // Blue Marble uses near-black open water. Restore the blue of the
        // distant globe while retaining the actual coast and shallow shelf.
        float deep = 1. - smoothstep(.002, .013, raster.r + raster.g);
        float water = max(deep, smoothstep(.006, .067, raster.b - raster.r));
        vec3 terrain = raster.rgb * 1.17 + sqrt(raster.rgb) * .095 + vec3(.003, .006, .012);
        vec3 sea = vec3(.006, .031, .094) + raster.rgb * vec3(.44, .96, 1.07);
        surfaceGrain = structure(texUV);
        dayRgb = mix(dayRgb, mix(terrain, sea, water), weight);
        dayRgb *= 1. + surfaceGrain * detail * mix(.072, .026, water);
        ocean = mix(ocean, water, weight);
        intensity = raster.a;
      }

      // Project each shadow towards the sun at the height of the cloud deck.
      float parallel = max(length(p.xz), .05);
      vec3 east = vec3(p.z, 0., -p.x) / parallel;
      vec3 north = cross(p, east);
      vec2 angular = vec2(dot(east, localSun) / parallel, 2. * dot(north, localSun));
      vec2 shadowUV = texUV + angular * (.0025 / 6.283185) / max(light, .13);
      float cloudMask = smoothstep(.044, .60, weather(shadowUV));
      float cloudShadow = 1. - cloudMask * (.30 - ice * .14);

      // Wide mip levels of the night map act as local, warm light spill.
      vec3 lights = texture2D(night, texUV).rgb;
      vec3 spill = lowPower ? lights : texture2D(night, texUV, 2.15).rgb;
      vec3 city = (lights * 2.28 + max(spill - vec3(.004), 0.) * .83) * vec3(1.22, .91, .61);
      if (weight > 0.) {
        float hubs = max(0., intensity - .023);
        vec3 streets = vec3(1., .50, .18) * hubs * hubs * 1.24;
        streets += vec3(.27, .30, .38) * pow(hubs, 6.);
        city = mix(city, streets + vec3(.0013, .0027, .009), weight);
      }
      vec3 dark = dayRgb * vec3(.016, .029, .076) + city * (1. - smoothstep(.04, .83, ice));
      float frost = 0.;
      if (ice > 0.) {
        // The ice front advances from both poles, broken up by the existing weather texture.
        float grain = texture2D(cloud, vec2(texUV.x * 3., texUV.y)).r;
        float snow = texture2D(cloud, vec2(1. - texUV.x, texUV.y)).r;
        float field = abs(p.y) * .77 + grain * .12 + snow * .10;
        frost = smoothstep(1. - ice * 1.21, 1.19 - ice * 1.21, field);
        vec3 shelf = mix(vec3(.53, .68, .80), vec3(.055, .17, .32), ocean);
        shelf += vec3(.17, .21, .24) * (grain + snow) + dayRgb * .14;
        dayRgb = mix(dayRgb, shelf, frost);
        dark = mix(dark, shelf * vec3(.053, .093, .18), frost);
      }

      vec3 daylight = dayRgb * (.106 + 1.65 * max(light, 0.)) * cloudShadow * sunlight;
      daylight += vec3(.008,.064,.19) * ignition * smoothstep(.44, .87, light);
      float nh = clamp(dot(n, normalize(sun + v + vec3(.00001))), 0., 1.);
      float swell = .82 + .10 * sin(262. * p.x + clock * .95) + .08 * cos(412. * p.z - clock);
      swell += surfaceGrain * detail;
      float glint = .15 * pow(nh, 44.) + .33 * pow(nh, 300.) * swell;
      glint *= ocean * (1. - .85 * frost) * cloudShadow * smoothstep(0., .5, light);
      float dawn = exp(-abs(light + .022) * 20.) * (.12 + .88 * limb);
      vec3 color = mix(dark, daylight, lit) + dawn * vec3(.24, .056, .012)
                  + glint * vec3(.85, .94, 1.) * sunlight;
      gl_FragColor = vec4(color, 1.);
      ${output}
    }`, sun, { ...effects, day: { value: day }, night: { value: night }, localSun: { value: localSun } }));

  const cloudMaterial = surface(`
    uniform sampler2D cloud;
    uniform vec3 sun;
    uniform float ice, ignition, sunlight;
    varying vec2 texUV;
    varying vec3 norm;
    ${cloudFlow}
    ${detailShader}
    void main() {
      float d = dot(normalize(norm), sun);
      float density = smoothstep(.052, .65, weather(texUV));
      float lit = smoothstep(-.15, .47, d);
      vec3 rgb = mix(vec3(.023, .036, .073), vec3(.81, .89, 1.), lit);
      rgb *= 1. + detail * (.25 * (density - .7) + .32 * structure(cloudCoord(texUV)));
      rgb += exp(-abs(d + .01) * 14.) * vec3(.35, .146, .06);
      rgb += smoothstep(.45, .86, d) * ignition * vec3(.018, .15, .49);
      gl_FragColor = vec4(rgb * sunlight, density * (.62 - .24 * ice));
      ${output}
    }`, sun, effects, { transparent: true, depthWrite: false });
  const clouds = new THREE.Mesh(geometry, cloudMaterial);
  clouds.scale.setScalar(1.0025);
  const globe = new THREE.Group();
  globe.add(earth, clouds);
  const auroras = addAuroras(globe, sun, effects.clock);
  scene.add(globe);

  // Integrate only the illuminated part of the ray through the atmosphere.
  // A cross product keeps near-tangent rays stable even in the lunar overview.
  const outerScale = 1.052;
  const atmosphere = new THREE.Mesh(geometry, surface(`
    uniform vec3 sun;
    uniform float groundRadius, outerRadius, sunlight, detail;
    uniform bool lowPower;
    varying vec3 world;
    void main() {
      vec3 eye = cameraPosition;
      bool withinAir = dot(eye, eye) < outerRadius * outerRadius;
      if (gl_FrontFacing == withinAir) discard;
      vec3 ray = normalize(world - eye);
      float projection = dot(eye, ray);
      vec3 radial = cross(eye, ray);
      float closestSquared = dot(radial, radial);
      float shell = sqrt(max(0., outerRadius * outerRadius - closestSquared));
      float begin = max(0., -projection - shell);
      float end = -projection + shell;
      float ground = groundRadius * groundRadius - closestSquared;
      if (ground > 0.) end = min(end, -projection - sqrt(ground));
      int steps = lowPower ? 6 : 12;
      float stepSize = max(0., end - begin) / float(steps);
      if (stepSize <= 0.) discard;

      float blue = 0., amber = 0., dark = 0.;
      for (int i = 0; i < 12; ++i) {
        if (i >= steps) break;
        vec3 p = eye + ray * (begin + (float(i) + .5) * stepSize);
        float radius = length(p);
        float height = max(0., radius - groundRadius);
        float incidence = dot(p, sun) / radius;
        float horizon = -sqrt(max(0., 1. - groundRadius * groundRadius / (radius * radius)));
        float lit = smoothstep(-.042, .063, incidence - horizon);
        float air = exp(-height / .023) + .18 * exp(-height / .074);
        float twilight = exp(-abs(incidence - horizon - .024) * 15.);
        blue += air * lit * (1. - .78 * twilight) * (.57 + .43 * smoothstep(-.04, .6, incidence));
        amber += exp(-height / .028) * lit * twilight;
        dark += air * (1. - lit);
      }
      float angle = clamp(dot(ray, sun), -1., 1.);
      float forward = pow(max(angle, 0.), 12.);
      float phase = .82 + .18 * angle * angle;
      float glow = 1. - exp(-2.21 * blue * stepSize * phase);
      float warm = (1. - exp(-(2.14 + forward * 2.3) * amber * stepSize));
      float night = (1. - exp(-.75 * dark * stepSize)) * .124;
      vec3 haze = mix(vec3(.051, .31, 1.), vec3(.43, .71, 1.), forward * .63);
      vec3 gold = mix(vec3(1., .18, .019), vec3(1., .56, .21), forward * .89);
      vec3 color = (haze * glow + gold * warm + vec3(.055, .13, .55) * night)
                 / max(.001, glow + warm + night);
      // A faint high-altitude night band defines the limb on dark ocean passes.
      float band = (sqrt(closestSquared) - groundRadius - .087) / .017;
      float airglow = detail * exp(-band * band) * smoothstep(.006, .034, night);
      color += vec3(.14, .37, .19) * airglow;
      gl_FragColor = vec4(color, min(.96, (glow + warm) * sqrt(sunlight) + night));
      ${output}
    }`, sun, {
      groundRadius: { value: EARTH_RADIUS }, outerRadius: { value: EARTH_RADIUS * outerScale },
      lowPower: effects.lowPower, sunlight:effects.sunlight, detail:effects.detail,
    }, {
      side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      forceSinglePass: true, toneMapped: false,
    }));
  atmosphere.scale.setScalar(outerScale);
  atmosphere.renderOrder = 2;
  scene.add(atmosphere);

  globe.userData.update = ({ date, elapsed = 0, ice = 0, ignition = 0, aurora = true, lowPower = false, detailCamera, solarAU = 1 }) => {
    localSun.copy(sun).applyQuaternion(inverse.copy(globe.quaternion).invert());
    effects.drift.value = (+date % (24 * DAY)) / (24 * DAY);
    pages.update(detailCamera, inverse, effects.drift.value);
    const near = effects.detail.value > 0;
    if (near && !closeGeometry) closeGeometry = new THREE.SphereGeometry(EARTH_RADIUS, 384, 224);
    earth.geometry = clouds.geometry = atmosphere.geometry = near ? closeGeometry : geometry;
    effects.clock.value = elapsed;
    effects.ice.value = ice;
    // Cinematic auto-exposure preserves the ice and engine light in deep space.
    effects.sunlight.value = .08 + .92 / solarAU;
    effects.ignition.value = ignition;
    effects.lowPower.value = lowPower;
    for (const mesh of auroras) mesh.visible = aurora && ice < .02;
  };
  return globe;
}

export function createMoon(scene, texture, sun) {
  const material = new THREE.MeshStandardMaterial({
    map: texture, bumpMap: texture, bumpScale: .45, roughness: 1,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(MOON_RADIUS, 96, 64), material);
  // Use the visible fraction of sunlit Earth to tint the Earth-facing lunar hemisphere.
  // The albedo map only approximates relief. It is not a terrain elevation model.
  if (sun) material.onBeforeCompile = shader => {
    shader.uniforms.moonPosition = { value: moon.position };
    shader.uniforms.sunDirection = { value: sun };
    shader.fragmentShader = 'uniform vec3 moonPosition, sunDirection;\n' +
      shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        vec3 towardEarth = -normalize(moonPosition);
        float earthPhase = .5 - .5 * dot(towardEarth, sunDirection);
        float facingEarth = max(0., dot(normal, mat3(viewMatrix) * towardEarth));
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.022, .041, .076)
                                         * earthPhase * facingEarth;
      `);
  };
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
