import * as THREE from 'three';

// Fade across the angular width of the solar disk at the limb of an occulting body.
function visibleSun(toBody, radius, direction) {
  const distance = toBody.length();
  if (!radius || distance <= radius || toBody.dot(direction) <= 0) return 1;
  const separation = Math.acos(Math.min(1, toBody.dot(direction) / distance));
  const offset = separation - Math.asin(radius / distance);
  return THREE.MathUtils.smoothstep(offset, -.00465, .00465);
}

export function createSky(stars, galaxy, reducedMotion) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, .1, 4);
  const solarRay = new THREE.Vector3(1, 0, 0);
  const scratch = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const lighting = {
    sun: { value: solarRay }, glare: { value: 0 }, exposure: { value: 1 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2, 64, 40), new THREE.ShaderMaterial({
    uniforms: { skyMap: { value: stars }, galaxyMap: { value: galaxy }, ...lighting },
    side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 texUV;
      varying vec3 direction;
      void main() {
        texUV = uv;
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D skyMap, galaxyMap;
      uniform vec3 sun;
      uniform float glare, exposure;
      varying vec2 texUV;
      varying vec3 direction;
      void main() {
        vec3 d = normalize(direction);
        vec3 stars = texture2D(skyMap, vec2(1. - texUV.x, texUV.y)).rgb;
        vec3 center = vec3(.7384, .6597, -.1393);
        vec3 east = vec3(-.1854, 0., -.9827);
        vec3 north = normalize(cross(center, east));
        vec2 uv = vec2(dot(d,east) / .092, dot(d,north) / .060) + .5;
        float edge = 1. - smoothstep(.30, .49, max(abs(uv.x - .5), abs(uv.y - .5)));
        vec3 galaxy = texture2D(galaxyMap, clamp(uv, 0., 1.)).rgb;
        galaxy *= edge * step(.98, dot(d, center));
        float nearSun = max(0., 1. - dot(d, sun));
        float halo = glare * (.083 * exp(-nearSun * 480.) + .008 * exp(-nearSun * 37.));
        vec3 space = vec3(.0014, .0026, .0058) + stars * 1.08 + galaxy * .16;
        gl_FragColor = vec4(space * exposure + halo * vec3(1., .73, .42), 1.);
        #include <colorspace_fragment>
      }`,
  }));
  scene.add(sky);

  // Render the reference site's short, blue-white streak behind all opaque bodies.
  const uniforms = {
    resolution: { value: new THREE.Vector2(1, 1) },
    head: { value: new THREE.Vector2() },
    tail: { value: new THREE.Vector2() },
    alpha: { value: 0 },
  };
  const streak = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 texUV;
      void main() { texUV = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      uniform vec2 resolution, head, tail;
      uniform float alpha;
      varying vec2 texUV;
      void main() {
        vec2 p = vec2(texUV.x, 1. - texUV.y) * resolution;
        vec2 segment = head - tail;
        float t = clamp(dot(p - tail, segment) / max(dot(segment, segment), .01), 0., 1.);
        float edge = length(p - (tail + segment * t));
        float core = (1. - smoothstep(.25, 1.15, edge));
        float halo = (1. - smoothstep(.4, 3.2, edge)) * .16;
        vec3 color = mix(vec3(.08, .32, .74), vec3(.8, .94, 1.), pow(t, 3.));
        gl_FragColor = vec4(color, (core + halo) * pow(t, 1.5) * alpha);
        #include <colorspace_fragment>
      }`,
  }));
  streak.frustumCulled = false;
  streak.visible = false;
  scene.add(streak);

  let enabled = !reducedMotion;
  let meteor = null;
  let next = 4.5;
  return {
    setMeteors(value, time) {
      enabled = value;
      meteor = null;
      streak.visible = false;
      next = time + .9;
    },
    resize(view, width, height) {
      camera.fov = view.fov;
      camera.aspect = view.aspect;
      camera.updateProjectionMatrix();
      uniforms.resolution.value.set(width, height);
      meteor = null;
      streak.visible = false;
    },
    render(renderer, view, time, {
      sun, worldSun, showSolar = true, earthRadius, moonPosition, moonRadius, exodus = false,
    } = {}) {
      camera.quaternion.copy(view.quaternion);
      let glare = 0;
      if (showSolar && sun && !exodus) {
        if (worldSun) solarRay.subVectors(worldSun, view.position).normalize();
        else solarRay.copy(sun).normalize();
        // A smooth border avoids exposure jumps as the sun enters the viewport.
        scratch.copy(solarRay).applyQuaternion(inverse.copy(view.quaternion).invert());
        const height = -scratch.z * Math.tan(view.fov * Math.PI / 360);
        const margin = Math.min(height - Math.abs(scratch.y), height * view.aspect - Math.abs(scratch.x));
        glare = THREE.MathUtils.smoothstep(margin, -.09, .07);
        if (glare > 0) {
          glare *= visibleSun(scratch.copy(view.position).negate(), earthRadius, solarRay);
          if (moonPosition) glare *= visibleSun(scratch.subVectors(moonPosition, view.position), moonRadius, solarRay);
        }
      }
      lighting.glare.value = glare;
      lighting.exposure.value = exodus ? .65 : 1. - .77 * glare;
      if (enabled && !exodus && !meteor && time >= next) {
        const { x: width, y: height } = uniforms.resolution.value;
        const angle = .35 + Math.random() * .3;
        meteor = {
          start: time, duration: .95 + Math.random() * .4,
          x: width * (.44 + Math.random() * .28), y: height * (.10 + Math.random() * .22),
          dx: -Math.cos(angle), dy: Math.sin(angle), distance: width * (.14 + Math.random() * .13),
        };
      }
      if (meteor) {
        const progress = (time - meteor.start) / meteor.duration;
        streak.visible = !exodus && progress > 0 && progress < 1;
        if (progress >= 1) {
          meteor = null;
          next = time + 6.8 + Math.random() * 8.8;
        } else {
          const fade = Math.sin(Math.PI * progress);
          const { x, y, dx, dy, distance } = meteor;
          const head = uniforms.head.value.set(x + dx * distance * progress, y + dy * distance * progress);
          const length = distance * .48 * fade;
          uniforms.tail.value.set(head.x - dx * length, head.y - dy * length);
          uniforms.alpha.value = .85 * fade ** .8 * (1. - .65 * glare);
        }
      }
      renderer.render(scene, camera);
    },
  };
}
