import * as THREE from 'three';

export function createSky(stars, galaxy, reducedMotion) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, .1, 4);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2, 64, 40), new THREE.ShaderMaterial({
    uniforms: { skyMap: { value: stars }, galaxyMap: { value: galaxy } },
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
        gl_FragColor = vec4(vec3(.0014, .0026, .0058) + stars * 1.08 + galaxy * .16, 1.);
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
    render(renderer, view, time) {
      camera.quaternion.copy(view.quaternion);
      if (enabled && !meteor && time >= next) {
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
        streak.visible = progress > 0 && progress < 1;
        if (progress >= 1) {
          meteor = null;
          next = time + 6.8 + Math.random() * 8.8;
        } else {
          const fade = Math.sin(Math.PI * progress);
          const { x, y, dx, dy, distance } = meteor;
          const head = uniforms.head.value.set(x + dx * distance * progress, y + dy * distance * progress);
          const length = distance * .48 * fade;
          uniforms.tail.value.set(head.x - dx * length, head.y - dy * length);
          uniforms.alpha.value = .85 * fade ** .8;
        }
      }
      renderer.render(scene, camera);
    },
  };
}
