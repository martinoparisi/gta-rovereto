// Cielo procedurale (gradiente, sole, luna, stelle, nuvole), ciclo giorno/notte, meteo con pioggia e temporali.
import * as THREE from 'three';
import { G } from './g.js';
import { clamp, lerp, smoothstep, damp } from './util.js';
import { snowU } from './terrain.js';
const NIGHT_AMB = new THREE.Color(0.2, 0.25, 0.4); // luce ambiente minima di notte: si vede ancora qualcosa

const skyVert = `varying vec3 vDir;
void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const skyFrag = `uniform vec3 sunDir, moonDir, zenith, horizon, sunCol; uniform float night, clouds, time, flash;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(horizon, zenith, pow(h, 0.45));
  if (d.y < 0.0) col = horizon * mix(1.0, 0.75, min(-d.y * 3.0, 1.0));
  float sd = max(dot(d, sunDir), 0.0);
  col += sunCol * (pow(sd, 1200.0) * 40.0 + pow(sd, 14.0) * 0.4 + pow(sd, 3.0) * 0.12) * (1.0 - clouds * 0.7);
  if (night > 0.0 && d.y > 0.0) {
    vec3 cell = floor(d * 260.0);
    float s = step(0.9972, hash(cell));
    col += vec3(s) * night * (0.6 + 0.6 * hash(cell + 3.1)) * smoothstep(0.0, 0.25, d.y) * (1.0 - clouds);
    float md = dot(d, moonDir);
    col += vec3(0.85, 0.9, 1.0) * (smoothstep(0.99955, 0.9997, md) * 2.0 + pow(max(md, 0.0), 60.0) * 0.08) * night;
  }
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.9 + vec2(time * 0.0025, time * 0.0012);
    float c = fbm(uv * 1.3);
    c = smoothstep(0.95 - clouds * 0.75, 1.25 - clouds * 0.55, c + clouds * 0.25) * smoothstep(0.0, 0.18, d.y);
    vec3 cc = mix(vec3(1.0), horizon * 1.1, 0.35) * mix(1.0, 0.12, night) * mix(1.0, 0.62, clouds) + sunCol * pow(sd, 6.0) * 0.6 * (1.0 - night);
    col = mix(col, cc, c);
  }
  col += vec3(0.8, 0.85, 1.0) * flash;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const C = (h) => new THREE.Color(h);
const K = {
  zN: C('#050c1c'), zD: C('#2c69bd'), hN: C('#101c33'), hD: C('#b3d0e8'), hDusk: C('#f09d5a'), zDusk: C('#3b4c7c'),
  sLow: C('#ff9550'), sHigh: C('#fff2de'), moon: C('#a8bcff'), grey: C('#8f979e'), greyH: C('#aeb4b9'),
};
const WEATHER = {
  sereno: { clouds: 0.22, fog: 0.00011, rain: 0, grey: 0 },
  nuvoloso: { clouds: 0.62, fog: 0.00019, rain: 0, grey: 0.45 },
  pioggia: { clouds: 0.86, fog: 0.00055, rain: 1, grey: 0.75 },
  nebbia: { clouds: 0.5, fog: 0.0021, rain: 0, grey: 0.6 },
  temporale: { clouds: 0.95, fog: 0.0007, rain: 1.4, grey: 0.88, storm: 1 },
  neve: { clouds: 0.85, fog: 0.0011, rain: 0, grey: 0.6, snow: 1 },
};
export const weather = { name: 'sereno', cur: { ...WEATHER.sereno, storm: 0, snow: 0 }, timer: 420 };
export const sun = new THREE.DirectionalLight(0xffffff, 3);
export const hemi = new THREE.HemisphereLight(0xbcd4ec, 0x5a5646, 1.1);
export const sunDir = new THREE.Vector3();
let sky, skyMat, rain, rainMat, pmrem, envScene, envTex = null, envKey = -99, flash = 0, flashT = 5;

export function initSky(scene, renderer, q) {
  skyMat = new THREE.ShaderMaterial({
    vertexShader: skyVert, fragmentShader: skyFrag, depthWrite: false, side: THREE.BackSide,
    uniforms: {
      sunDir: { value: new THREE.Vector3() }, moonDir: { value: new THREE.Vector3() }, zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
      sunCol: { value: new THREE.Color() }, night: { value: 0 }, clouds: { value: 0.2 }, time: { value: 0 }, flash: { value: 0 },
    },
  });
  sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0xb3d0e8, 0.00011);
  sun.castShadow = q.shadows > 0;
  if (q.shadows) {
    sun.shadow.mapSize.set(q.shadows, q.shadows);
    const c = sun.shadow.camera;
    c.left = c.bottom = -75;
    c.right = c.top = 75;
    c.near = 1;
    c.far = 900;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
  }
  scene.add(sun, sun.target, hemi);
  // pioggia: segmenti che cadono attorno alla camera
  const N = 5000, pos = new Float32Array(N * 6), end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const x = Math.random() * 60, y = Math.random() * 30, z = Math.random() * 60;
    pos.set([x, y, z, x, y, z], i * 6);
    end[i * 2 + 1] = 1;
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  rg.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  rainMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time: { value: 0 }, cam: { value: new THREE.Vector3() }, amt: { value: 0 }, snow: { value: 0 } },
    // pioggia: righe veloci; neve (snow = 1): puntini lenti che ondeggiano
    vertexShader: `attribute float aEnd; uniform float time; uniform vec3 cam; uniform float snow;
      void main(){ vec3 p = position; float f = mod(p.y - time * mix(24.0, 1.7, snow), 30.0);
      vec3 w = vec3(cam.x + mod(p.x - cam.x, 60.0) - 30.0, cam.y - 12.0 + f + aEnd * mix(0.9, 0.06, snow), cam.z + mod(p.z - cam.z, 60.0) - 30.0);
      w.x += aEnd * 0.12 * (1.0 - snow) + sin(time * 1.1 + p.z * 0.7) * 0.6 * snow; w.z += cos(time * 0.8 + p.x * 0.6) * 0.6 * snow;
      gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
    fragmentShader: `uniform float amt; uniform float snow; void main(){ gl_FragColor = vec4(mix(vec3(0.72, 0.76, 0.82), vec3(1.0), snow), mix(0.32, 0.95, snow) * amt); }`,
  });
  rain = new THREE.LineSegments(rg, rainMat);
  rain.frustumCulled = false;
  rain.visible = false;
  scene.add(rain);
  pmrem = new THREE.PMREMGenerator(renderer);
  envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(sky.geometry, skyMat));
}
export function setWeather(name) {
  weather.name = name;
  weather.timer = 300 + Math.random() * 500;
}
const _z = new THREE.Color(), _h = new THREE.Color(), _s = new THREE.Color();
export function updateSky(dt, camera, focus) {
  G.clock = (G.clock + dt * G.timeSpeed) % 86400;
  weather.timer -= dt;
  if (weather.timer < 0) {
    const r = Math.random();
    setWeather(r < 0.42 ? 'sereno' : r < 0.64 ? 'nuvoloso' : r < 0.77 ? 'pioggia' : r < 0.85 ? 'nebbia' : r < 0.91 ? 'temporale' : 'neve');
  }
  const tgt = WEATHER[weather.name], cw = weather.cur;
  for (const k of ['clouds', 'fog', 'rain', 'grey', 'snow']) cw[k] = damp(cw[k] || 0, tgt[k] || 0, 0.08, dt);
  // la neve si posa in un paio di minuti e si scioglie piano
  snowU.value = damp(snowU.value, cw.snow > 0.5 ? 1 : 0, cw.snow > 0.5 ? 0.012 : 0.006, dt);
  G.snowCover = snowU.value;
  cw.storm = tgt.storm || 0;

  const hour = G.clock / 3600, ph = ((hour - 7) / 24) * Math.PI * 2;
  const el = Math.sin(ph), elA = Math.asin(clamp(el * 0.88, -1, 1));
  sunDir.set(Math.cos(ph) * Math.cos(elA), Math.sin(elA), Math.sin(ph) * Math.cos(elA)).normalize();
  const tDay = smoothstep(-0.02, 0.3, el), tDusk = smoothstep(-0.16, 0.0, el) * (1 - smoothstep(0.04, 0.32, el));
  const tNight = 1 - smoothstep(-0.2, -0.02, el);
  G.night = 1 - smoothstep(-0.1, 0.07, el);
  _z.copy(K.zN).lerp(K.zD, tDay).lerp(K.zDusk, tDusk * 0.5);
  _h.copy(K.hN).lerp(K.hD, tDay).lerp(K.hDusk, tDusk * 0.8);
  const g = cw.grey, dayish = Math.max(tDay, 0.12);
  _z.lerp(_s.copy(K.grey).multiplyScalar(dayish), g * 0.85);
  _h.lerp(_s.copy(K.greyH).multiplyScalar(dayish), g * 0.8);
  _s.copy(K.sLow).lerp(K.sHigh, smoothstep(0, 0.45, el));

  // lampi
  flash = Math.max(0, flash - dt * 6);
  if (cw.storm && cw.rain > 0.6) {
    flashT -= dt;
    if (flashT < 0) {
      flash = 1;
      flashT = 6 + Math.random() * 14;
      G.onThunder?.();
    }
  }
  const u = skyMat.uniforms;
  u.sunDir.value.copy(sunDir);
  u.moonDir.value.set(-sunDir.x, Math.abs(sunDir.y) * 0.8 + 0.15, -sunDir.z * 0.6 + 0.3).normalize();
  u.zenith.value.copy(_z);
  u.horizon.value.copy(_h);
  u.sunCol.value.copy(_s);
  u.night.value = tNight;
  u.clouds.value = cw.clouds;
  u.time.value = G.time;
  u.flash.value = flash * 0.6;
  sky.position.copy(camera.position);

  G.scene.fog.color.copy(_h).multiplyScalar(0.92);
  G.scene.fog.density = cw.fog;
  const sunUp = smoothstep(-0.03, 0.12, el);
  const lightDir = sunUp > 0.01 ? sunDir : u.moonDir.value;
  sun.color.copy(sunUp > 0.01 ? _s : K.moon);
  sun.intensity = (sunUp > 0.01 ? 3.1 * sunUp : 0.45 * tNight) * (1 - g * 0.72) + flash * 2;
  hemi.color.copy(_h).lerp(_z, 0.4).lerp(NIGHT_AMB, tNight * 0.55);
  hemi.groundColor.setRGB(0.32, 0.3, 0.24).multiplyScalar(0.3 + tDay * 0.7);
  hemi.intensity = lerp(0.55, 1.35, tDay) + g * 0.35 + flash * 1.5;
  G.renderer.toneMappingExposure = lerp(1.35, 1.0, tDay);
  // ombre che seguono il giocatore, agganciate alla griglia dei texel per non tremolare
  const snap = 150 / (sun.shadow.mapSize.x || 1024);
  const fx = Math.round(focus.x / snap) * snap, fz = Math.round(focus.z / snap) * snap;
  sun.target.position.set(fx, focus.y, fz);
  sun.position.set(fx + lightDir.x * 400, focus.y + Math.max(lightDir.y, 0.15) * 400, fz + lightDir.z * 400);
  sun.target.updateMatrixWorld();

  rain.visible = cw.rain > 0.05 || cw.snow > 0.05;
  rainMat.uniforms.amt.value = Math.max(cw.rain, cw.snow);
  rainMat.uniforms.snow.value = cw.snow > cw.rain ? 1 : 0;
  rainMat.uniforms.time.value = G.time;
  rainMat.uniforms.cam.value.copy(camera.position);

  // riflessi del cielo per auto e acqua: aggiornati di rado
  const key = Math.round(el * 20) + Math.round(g * 5) * 100;
  if (key !== envKey) {
    envKey = key;
    const old = envTex;
    envTex = pmrem.fromScene(envScene, 0.04).texture;
    G.scene.environment = envTex;
    old?.dispose();
  }
}
