// Screen, controls and cameras. All car behaviour is in physics.js; this file only reads it.
import * as THREE from './three.module.min.js';
import { GLTFLoader } from './GLTFLoader.js';
import { Beetle, DT, clamp, quatToMat } from './physics.js';
import { AutoDriver } from './driver.js';
import { Road } from './road.js';
import { Lights } from './lights.js';
import { LampView, roadShader } from './lamps.js';

const $ = id => document.getElementById(id), MPH = 2.236936;
const isTouch = matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');
if (isTouch) { document.body.classList.add('touch'); $('touch').hidden = false; }
const fail = e => { console.error(e); $('load').hidden = false; $('loadText').textContent = 'Could not start: ' + (e.message || e) + '. If you opened the file directly, use GitHub Pages or a local web server instead.'; };

// physics axes (x forward, y left, z up) to three.js axes (x left, y up, z forward)
const V = p => new THREE.Vector3(p[1], p[2], p[0]);

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.75 : 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene(), HAZE = 0xc3ced3;
scene.fog = new THREE.Fog(HAZE, 500, 5200);
const cam = new THREE.PerspectiveCamera(50, 1, 0.12, 5000);
const HALF = 1500;
let road, lights, lamps;

const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  uniforms: { night: { value: 0 }, gain: { value: 1 } },
  fragmentShader: `uniform float night; uniform float gain; varying vec3 d;
    float rnd(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    void main(){ vec3 n = normalize(d); float h = max(n.y, 0.); vec3 c = mix(vec3(.60,.69,.73), vec3(.16,.33,.52), pow(h,.55));
      if (night > .5) { c = gain * mix(vec3(.0044,.0056,.0092), vec3(.0013,.0019,.0040), pow(h,.4)); vec3 q = n * 230., g = floor(q); float s = rnd(g); if (s > .9965) c += vec3(.75,.8,1.) * smoothstep(.42, .0, length(fract(q) - .5)) * (.15 + 1.1 * rnd(g + 3.)) * smoothstep(.02, .2, h); }
      gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
const sky = new THREE.Mesh(new THREE.SphereGeometry(4200, 24, 12), skyMat); sky.frustumCulled = false; scene.add(sky);
const hemi = new THREE.HemisphereLight(0xdfeaf0, 0x55544e, 1.5); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 40 }); scene.add(sun, sun.target);

function makeEnv() { // soft surroundings for reflections in the chrome and paint
  const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: skyMat.vertexShader,
    fragmentShader: 'varying vec3 d; void main(){ float h=normalize(d).y; vec3 c=h>0.?mix(vec3(.85,.9,.93),vec3(.35,.5,.7),pow(h,.6)):mix(vec3(.45),vec3(.12),pow(-h,.5)); gl_FragColor=vec4(c*1.2,1.); }' })));
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.02).texture; p.dispose(); return t;
}
scene.environment = makeEnv(); scene.environmentIntensity = 0.7;

function makeGround() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'), im = g.createImageData(512, 512); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const r = s / 2147483647, v = 118 + 44 * (r - 0.5) + (r > 0.985 ? 45 : 0) - (r < 0.02 ? 40 : 0); im.data[i] = v; im.data[i + 1] = v; im.data[i + 2] = v * 1.01; im.data[i + 3] = 255; }
  g.putImageData(im, 0, 0); const tx = new THREE.CanvasTexture(c); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(1200, 1200); tx.anisotropy = renderer.capabilities.getMaxAnisotropy(); tx.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ map: tx, color: 0x9a9b9a, roughness: 0.95, metalness: 0, envMapIntensity: 0.35 }), lens = road.lanes.map(l => l.len.toFixed(1)).join(','), n = road.lanes.length;
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 gp;').replace('#include <begin_vertex>', '#include <begin_vertex>\n gp = position.xy;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 gp;\nconst float LEN[${n}] = float[${n}](${lens});\nfloat ln(vec2 p,float s,float w){ vec2 q=abs(fract(p/s-.5)-.5)*s, f=fwidth(p)+1e-4; vec2 a=clamp((w*.5+f*.5-q)/f,0.,1.)*clamp(w/f,0.,1.); return max(a.x,a.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
 float X = -gp.y, Y = gp.x; int li = int(floor((-40. - Y) / 11. + .5)); bool area = X > 60. && X < 300. && Y < -34. && Y > ${(-40 - 11 * n + 5).toFixed(1)};
 if (li >= 0 && li < ${n} && abs(Y + 40. + 11. * float(li)) < ${road.half.toFixed(2)} && X > 80. && X < 80. + LEN[li]) discard; // the test lanes are drawn separately
 float paint = area ? 0. : max(ln(gp,10.,.06)*.32, ln(gp,100.,.14)*.8); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.80,.78,.70), paint);`);
    roadShader(sh, lights.L, lamps.uni);
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2), m); mesh.rotation.x = -Math.PI / 2; mesh.receiveShadow = true; scene.add(mesh); return tx;
}
// The suspension test lanes, drawn from the same height function the tyres roll over
function makeLanes(asphalt) {
  const tx = asphalt.clone(); tx.repeat.set(1, 1); tx.needsUpdate = true;
  const mat = (color, sett, hump) => { const m = new THREE.MeshStandardMaterial({ map: tx, color, roughness: 0.95, metalness: 0, envMapIntensity: 0.35 });
    m.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 lp; varying vec2 vp;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vp = lp;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vp;').replace('#include <map_fragment>', `#include <map_fragment>
 float paint = smoothstep(${(road.half - .13).toFixed(2)}, ${(road.half - .12).toFixed(2)}, abs(vp.y)) * .9; ${sett ? `vec2 c = vec2(vp.x / ${sett[1].toFixed(3)}, 0.); float rw = floor(c.x); c.y = (vp.y + mod(rw, 2.) * ${(sett[0] / 2).toFixed(3)} + 50.) / ${sett[0].toFixed(3)}; vec2 e = abs(fract(c) - .5) * 2.; float jn = max(smoothstep(.80, .97, e.x), smoothstep(.86, .98, e.y)); diffuseColor.rgb *= mix(.85 + .5 * fract(sin(dot(floor(c), vec2(12.9, 78.2))) * 43758.5), .28, jn * smoothstep(60., 15., length(vViewPosition)));` : ''}
 ${hump ? hump.map(([c, h, r]) => `{ float s = (vp.x - ${(c - h).toFixed(2)}) / ${r.toFixed(2)}, w = .42 * (1. - s), d = abs(abs(abs(vp.y) - .85) - .45), a = fwidth(vp.y); if (s > 0. && s < 1.) paint = max(paint, .9 * (1. - smoothstep(w * .9 - a, w * .9 + a, d))); }`).join('') : ''}
 diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.80,.78,.70), paint);`); roadShader(sh, lights.L, lamps.uni); }; m.customProgramCacheKey = () => 'lane' + (sett ? 1 : hump ? 2 : 0); return m; };
  const plain = mat(0x8b8c8e), pave = mat(0xa9a39a, road.K.paveSett), H = road.half, hl = road.K.humpLength / 2, ft = road.K.flatTop;
  for (const l of road.lanes) {
    let xs = [], ys = [-H, -H + .12, -H + .24, -H + .35];
    if (l.paint === 'POTHOLES') { const f = []; for (let i = 0; i < 10; i++) { const t = (i % 5) / 4, c = 8 + i * (l.len - 16) / 9, q = (road.K.holeLength[0] + (road.K.holeLength[1] - road.K.holeLength[0]) * t) / 2; f.push(c - q - .031, c - q - .001, c - q + .031, c + q - .031, c + q + .001, c + q + .031); } xs = [0, ...f, l.len]; for (const s of [-1, 1]) for (const d of [-.481, -.45, -.42, .42, .45, .481]) ys.push(s * .75 + d); }
    else if (l.covers) xs = [0, .3, l.len - .3, l.len]; else { const n = Math.round(l.len / l.dx); for (let i = 0; i <= n; i++) xs.push(i / n * l.len); }
    if (!l.covers && l.paint !== 'POTHOLES') for (let i = 1; i < l.ny; i++) ys.push(-H + .35 + (2 * H - .7) * i / l.ny); ys.push(H - .35, H - .24, H - .12, H); ys.sort((a, b) => a - b);
    const pos = [], uv = [], lp = [], idx = [], ny = ys.length;
    for (const x of xs) for (const y of ys) { pos.push(l.y + y, l.covers ? 0 : road.at(l, x, y), l.x0 + x); uv.push(y / 2.5, x / 2.5); lp.push(x, y); }
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ny - 1; j++) { const a = i * ny + j; idx.push(a, a + ny, a + 1, a + 1, a + ny, a + ny + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('lp', new THREE.Float32BufferAttribute(lp, 2)); g.setIndex(idx); g.computeVertexNormals();
    const me = new THREE.Mesh(g, l.pave ? pave : l.humpAt ? mat(0x8b8c8e, null, l.humpAt.map((c, i) => i < 3 ? [c, hl, hl * .85] : [c, ft[0] / 2, ft[1]])) : plain); me.receiveShadow = true; scene.add(me);
    if (l.covers) { const cg = new THREE.CylinderGeometry(road.K.coverDia / 2, road.K.coverDia / 2 + .01, road.K.coverHeight, 40), cm = new THREE.MeshStandardMaterial({ color: 0x55585a, roughness: 0.55, metalness: 0.7 }); for (const [cx, cy] of l.covers) { const d = new THREE.Mesh(cg, cm); d.position.set(l.y + cy, road.K.coverHeight / 2, l.x0 + cx); d.receiveShadow = true; scene.add(d); } }
    // lane name painted on the approach, stretched like real road lettering
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512; const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; const words = l.paint.split(' '); const lines = [...(words.length > 1 && l.paint.length > 10 ? words : [l.paint]), `${l.mph} MPH`];
    lines.forEach((t, i) => { c.save(); c.translate(256, 512 * (i + .5) / lines.length); let f = 210; c.font = `700 ${f}px Arial,sans-serif`; const w = c.measureText(t).width; c.scale(Math.min(1, 480 / w), 400 / lines.length / 210 * 1.15); c.fillText(t, 0, 0); c.restore(); });
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const dm = new THREE.MeshStandardMaterial({ map: t, color: 0xdcd8c8, transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false }); dm.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n float paint = 1.;'); roadShader(sh, lights.L, lamps.uni); };
    const q = new THREE.BufferGeometry(), x0 = l.x0 - 12, x1 = l.x0 - 3; q.setAttribute('position', new THREE.Float32BufferAttribute([l.y + 1.6, .004, x0, l.y - 1.6, .004, x0, l.y - 1.6, .004, x1, l.y + 1.6, .004, x1], 3)); q.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); q.setIndex([0, 2, 1, 0, 3, 2]); q.computeVertexNormals(); const qm = new THREE.Mesh(q, dm); qm.receiveShadow = true; scene.add(qm);
  }
}
function makeWalls() { // solid walls; numbered boards every 100 m, on the walls only
  const H = 11, cell = 256, cv = document.createElement('canvas'); cv.width = 2048; cv.height = 1024; const g = cv.getContext('2d');
  g.fillStyle = '#f3efe4'; g.fillRect(0, 0, 2048, 1024); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1b2022';
  for (let i = 0; i < 31; i++) { const x = (i % 8) * cell, y = Math.floor(i / 8) * cell; g.font = `700 ${i > 9 ? 112 : 136}px "Avenir Next Condensed","Arial Narrow",Arial,sans-serif`; g.fillText(String(i * 100), x + cell / 2, y + cell / 2 + 6, cell - 14); }
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const names = [['North', 0x3f6f8f, 0], ['East', 0xa8503c, -Math.PI / 2], ['South', 0xb58a2f, Math.PI], ['West', 0x4f7d55, Math.PI / 2]];
  const board = new THREE.MeshStandardMaterial({ map: tx, roughness: 0.9 });
  for (const [n, col, rot] of names) {
    const w = new THREE.Group(); w.rotation.y = rot; scene.add(w);
    const body = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2 + 4, H, 2), new THREE.MeshStandardMaterial({ color: col, roughness: 0.95 })); body.position.set(0, H / 2, HALF + 1); w.add(body);
    const pos = [], uv = [], idx = [];
    for (let i = 0; i < 31; i++) { // read left to right when facing the wall
      const x = clamp(HALF - i * 100, -HALF + 5, HALF - 5), u = (i % 8) / 8, v = 1 - Math.floor(i / 8) / 4, k = pos.length / 3;
      pos.push(x + 5, 0.5, HALF - 0.05, x - 5, 0.5, HALF - 0.05, x - 5, 10.5, HALF - 0.05, x + 5, 10.5, HALF - 0.05); uv.push(u, v - .25, u + .125, v - .25, u + .125, v, u, v); idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ge.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); ge.setIndex(idx); ge.computeVertexNormals(); w.add(new THREE.Mesh(ge, board));
  }
}
makeWalls();

// ---------- car model ----------
// The file is 1/100 scale with y up and the nose along +z. Rims, drums and hubs are separate parts but each
// axle's two tyres are one mesh, so tyres are split left/right here. The steering wheel is cut out of the interior mesh.
const carRoot = new THREE.Group(); scene.add(carRoot);
const wheels = [0, 1, 2, 3].map(() => { const g = new THREE.Group(), spin = new THREE.Group(); g.matrixAutoUpdate = false; g.add(spin); scene.add(g); return { g, spin, ang: 0 }; });
let handwheel = null, carBody = null, MS = 1; const WZ = [1.3271, -1.0832], WY = 0.1073, WX = 0.669;

function split(geo, keep) { // geometry made of the triangles for which keep(triangle centre, vertex id) is true
  const src = geo.index.array, p = geo.attributes.position, out = [];
  for (let i = 0; i < src.length; i += 3) { const [a, b, c] = [src[i], src[i + 1], src[i + 2]]; if (keep((p.getX(a) + p.getX(b) + p.getX(c)) / 3, a, (p.getY(a) + p.getY(b) + p.getY(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3)) out.push(a, b, c); }
  const g = geo.clone(); g.setIndex(out); return g;
}
function islands(geo) { // label connected pieces, joining vertices at the same place
  const p = geo.attributes.position, n = p.count, par = new Int32Array(n), map = new Map(); const f = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let i = 0; i < n; i++) { par[i] = i; const k = [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1e4)).join(); if (map.has(k)) par[i] = f(map.get(k)); else map.set(k, i); }
  const t = geo.index.array; for (let i = 0; i < t.length; i += 3) { const a = f(t[i]); par[f(t[i + 1])] = a; par[f(t[i + 2])] = f(a); }
  const box = {}; for (let i = 0; i < n; i++) { const r = f(i), b = box[r] || (box[r] = new THREE.Box3()); b.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, i)); } return { f, box };
}
function setupModel(gltf, car) {
  MS = car.P.geom.wheelbase / (WZ[0] - WZ[1]);
  const mats = new Map(), fix = m => { if (mats.has(m)) return mats.get(m); let r = m;
    if (m.name.includes('Glass')) r = new THREE.MeshStandardMaterial({ color: 0x9fb0b4, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });
    else { if (m.transmission) m.transmission = 0; if (m.name === 'llanta') { m.roughness = 0.95; m.envMapIntensity = 0.3; } } mats.set(m, r); return r; };
  const body = new THREE.Group(); carRoot.add(body);
  body.scale.setScalar(MS); body.position.set(0, car.hub0[0][2] - WY * MS, -WZ[0] * MS);
  body.add(lamps.root); carBody = body;
  const list = []; gltf.scene.traverse(o => { if (o.isMesh) list.push(o); });
  for (const o of list) {
    // chain of transforms up to, but not including, the 1/100 scale root
    const M = new THREE.Matrix4(); for (let n = o; n && n.name !== 'RootNode'; n = n.parent) { n.updateMatrix(); M.premultiply(n.matrix); }
    const geo = o.geometry.clone().applyMatrix4(M), mat = fix(o.material), nm = o.name + (o.parent ? o.parent.name : ''); geo.computeBoundingBox();
    const c = geo.boundingBox.getCenter(new THREE.Vector3());
    const add = (g, parent) => { const m = new THREE.Mesh(g, mat); m.castShadow = !mat.transparent; m.receiveShadow = !mat.transparent; parent.add(m); return m; };
    const taken = lamps.take(geo, o.material, split); if (taken) { for (const [g, m] of taken) { const q = new THREE.Mesh(g, m); body.add(q); } continue; }
    const toWheel = (g, i) => { g.computeBoundingBox(); const sd = i & 1 ? -1 : 1; g.translate(-sd * WX, -WY, -WZ[i >> 1]); g.scale(MS, MS, MS); add(g, wheels[i].spin); };
    if (/llanta/.test(nm)) for (const sd of [0, 1]) { const i = (c.z > 0 ? 0 : 2) + sd; toWheel(split(geo, x => sd ? x < 0 : x > 0), i); }
    else if (/SM_(Hub|Disk)/.test(nm)) toWheel(geo, (c.z > 0 ? 0 : 2) + (c.x < 0 ? 1 : 0));
    else if (/Details_INT/.test(nm)) { // instruments: the dial is lit at night
      const C = new THREE.Vector3(0.2625, 0.701, 0.675), near = (x, a, y, z) => Math.hypot(x - C.x, y - C.y) < 0.062 && Math.abs(z - C.z) < 0.06, d = split(geo, near); add(split(geo, (...k) => !near(...k)), body);
      if (d.index.count) { const dm = add(d, body); dm.material = mat.clone(); const p = d.attributes.position, n = new THREE.Vector3(), c = new THREE.Vector3(), t = d.index.array, A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(); let w = 0;
        for (let i = 0; i < t.length; i += 3) { A.fromBufferAttribute(p, t[i]); B.fromBufferAttribute(p, t[i + 1]); D.fromBufferAttribute(p, t[i + 2]); const q = B.clone().sub(A).cross(D.clone().sub(A)), ar = q.length(); if (q.z > 0) q.negate(); n.add(q); c.addScaledVector(A.add(B).add(D), ar / 3); w += ar; }
        lamps.setDial(dm, body, c.divideScalar(w), n.normalize()); } }
    else if (/Interior/.test(nm) && /MAT_127/.test(nm)) {
      const { f, box } = islands(geo), hub = new THREE.Vector3(0.2625, 0.673, 0.511), own = new Set();
      for (const k in box) { const b = box[k], q = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()); if (q.distanceTo(hub) < 0.075 && s.x > 0.2 && s.x < 0.45 && s.z < 0.25) own.add(+k); }
      if (own.size) {
        const sw = split(geo, (x, a) => own.has(f(a))), rest = split(geo, (x, a) => !own.has(f(a))); add(rest, body);
        const piv = new THREE.Group(); piv.position.copy(hub); body.add(piv); sw.translate(-hub.x, -hub.y, -hub.z);
        handwheel = add(sw, piv);
      } else add(geo, body);
    } else add(geo, body);
  }
  // column axis: normal of the steering wheel rim, found from its shape (perpendicular to the widest fore-aft spread)
  if (handwheel) { const p = handwheel.geometry.attributes.position, id = new Set(handwheel.geometry.index.array); let a = 0, b = 0, c = 0; for (const i of id) { const y = p.getY(i), z = p.getZ(i); if (Math.hypot(p.getX(i), y, z) < 0.15) continue; a += y * y; b += y * z; c += z * z; } const th = 0.5 * Math.atan2(2 * b, a - c); handwheel.userData.axis = new THREE.Vector3(0, -Math.sin(th), Math.cos(th)).normalize(); }
}

// ---------- state ----------
let car, auto, mode = 'auto', view = 0, hudOn = true, handbrake = true, holdStart = false, started = false, night = false;
const inp = { t: 0, b: 0, c: 0, h: 1 }, tch = { t: null, b: null, c: null, s: null }, key = {}; let steerT = 0, steerHold = 0, sel = 'D', gearWant = 0;
const START = { x: 5, y: 5, yaw: 0 };

function setMode(m) {
  mode = m; document.body.classList.toggle('auto', m === 'auto');
  if (m === 'auto') { sel = gearWant < 0 ? 'R' : 'D'; auto = new AutoDriver(car); auto.select(sel); }
  else { gearWant = car.lever; inp.c = car.controls.clutch; }
  $('mode').textContent = m === 'auto' ? 'Automatic' : 'Manual'; $('tMode').textContent = m === 'auto' ? 'Automatic' : 'Manual'; drawGate(); drawKeys();
}
function setGear(g) { if (mode === 'auto') { sel = g > 0 ? 'D' : g < 0 ? 'R' : 'N'; auto.select(sel); } else gearWant = g; drawGate(); }
function stepGear(d) { if (mode === 'auto') { const o = ['R', 'N', 'D'], i = clamp(o.indexOf(sel) + d, 0, 2); setGear(i - 1); } else setGear(clamp(gearWant + d, -1, 4)); }
function drawGate() {
  const g = $('gate'), items = mode === 'auto' ? [['R', -1], ['N', 0], ['D', 1]] : [['1', 1], ['3', 3], ['N', 0], ['R', -1], ['2', 2], ['4', 4]]; g.textContent = '';
  for (const [t, v] of items) { const b = document.createElement('button'); b.textContent = t; if (mode === 'auto' ? sel === t : gearWant === v) b.className = 'on'; tap(b, () => setGear(v)); g.append(b); }
}
function reset() { car.reset({ ...START, running: car.running }); handbrake = true; steerT = 0; gearWant = 0; inp.t = inp.b = 0; setMode(mode); snap = true; hist.length = 0; }
// Jump to the start of a test lane, far enough back to reach its suggested speed
function goLane(l) { Object.assign(START, { x: l.x0 - 20 - 0.13 * l.mph * l.mph, y: l.y, yaw: 0 }); reset(); Object.assign(START, { x: 5, y: 5, yaw: 0 }); pop(null); }
function setNight(on) { night = on; lamps.setNight(on, { sun, hemi, sky: skyMat, scene }); $('tNight').textContent = on ? 'Day' : 'Night'; }
const tap = (el, fn) => el.addEventListener('pointerdown', e => { e.preventDefault(); fn(e); });

// ---------- keyboard ----------
const KEYS = () => [['W or ↑', 'Throttle'], ['S or ↓', 'Brake'], ['A D or ← →', 'Steer. Let go and the tyres centre it'], ['X', 'Hold the wheel straight'], ['H', 'Handbrake on or off'], ['F', 'Hold to start the engine'],
  ...(mode === 'auto' ? [['E and Q', 'Selector up, down: R N D'], ['1, N, R', 'Forward, neutral, reverse']] : [['Space', 'Clutch down. Let go and it comes up slowly'], ['Z', 'Hold to bring the clutch up faster'], ['E and Q', 'Gear up, down'], ['1 2 3 4', 'Choose a gear'], ['N or 0, R', 'Neutral, reverse']]),
  ['M', 'Manual or automatic'], ['V', 'Camera'], ['T', 'Hide or show the readout'], ['P', 'Wheel loads, slip and g'], ['Backspace', 'Back to the middle'], ['K', 'This list']];
const KEYS_EXTRA = [['L', 'Light switch: off, side lights, headlights'], ['B', 'Dip or main beam'], [', and .', 'Indicate left, right'], ['J', 'Hazard lights'], ['C', 'Day or night'], ['G', 'Suspension test lanes']];
function drawKeys() { $('keys').innerHTML = '<dl>' + [...KEYS(), ...KEYS_EXTRA].map(([k, d]) => `<dt>${k}</dt><dd>${d}</dd>`).join('') + '</dl><p>Car model: “1968 Volkswagen Beetle” by Ddiaz Design, Sketchfab, CC BY-NC-SA 4.0, adapted here.</p>'; }
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || !car) return; const k = e.code;
  if (/^(Arrow|Space|Backspace)/.test(k)) e.preventDefault(); if (e.repeat) return; key[k] = true;
  const d = /^(?:Digit|Numpad)([0-4])$/.exec(k); if (d) setGear(+d[1]);
  ({ KeyE: () => stepGear(1), KeyQ: () => stepGear(-1), KeyN: () => setGear(0), KeyR: () => setGear(-1), KeyM: () => setMode(mode === 'auto' ? 'manual' : 'auto'), KeyV: camera, KeyT: hud, KeyP: panel, KeyK: keys, KeyL: () => { lights.cycle(); drawLights(); }, KeyB: () => { lights.high = !lights.high; drawLights(); }, Comma: () => lights.indicate(1), Period: () => lights.indicate(-1), KeyJ: () => { lights.hazard = !lights.hazard; drawLights(); }, KeyC: () => setNight(!night), KeyG: () => pop('tests'), KeyH: () => { handbrake = !handbrake; }, Backspace: reset }[k] || (() => {}))();
});
addEventListener('keyup', e => { key[e.code] = false; }); addEventListener('blur', () => { for (const k in key) key[k] = false; holdStart = false; });
function camera() { view = 1 - view; snap = true; }
function hud() { hudOn = !hudOn; $('hud').hidden = !hudOn; $('tHud').textContent = hudOn ? 'Hide' : 'Show'; }
function panel() { if (!hudOn) hud(); $('panel').hidden = !$('panel').hidden; $('tPanel').classList.toggle('on', !$('panel').hidden); }
const POPS = { keys: 'tKeys', lamps: 'tLamps', tests: 'tTests' };
function pop(id) { for (const k in POPS) { const show = k === id && $(k).hidden; $(k).hidden = !show; $(POPS[k]).classList.toggle('on', show); } }
function keys() { pop('keys'); }
function drawLights() {
  const box = $('lamps'); box.textContent = ''; const row = (name, items) => { const d = document.createElement('div'); d.className = 'row'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', name); const s = document.createElement('span'); s.textContent = name; d.append(s); for (const [t, on, fn] of items) { const b = document.createElement('button'); b.textContent = t; if (on) b.className = 'on'; tap(b, () => { fn(); drawLights(); }); d.append(b); } box.append(d); };
  row('Switch', [['Off', lights.knob === 0, () => { lights.knob = 0; }], ['Side', lights.knob === 1, () => { lights.knob = 1; }], ['Head', lights.knob === 2, () => { lights.knob = 2; }]]);
  row('Beam', [['Dip', !lights.high, () => { lights.high = false; }], ['Main', lights.high, () => { lights.high = true; }]]);
  row('Signal', [['Left', lights.stalk === 1, () => lights.indicate(1)], ['Hazard', lights.hazard, () => { lights.hazard = !lights.hazard; }], ['Right', lights.stalk === -1, () => lights.indicate(-1)]]);
}
function drawTests() { const b = $('tests'); b.innerHTML = '<p>Pick a surface. The car is placed back far enough to reach the suggested speed.</p>'; for (const l of road.lanes) { const e = document.createElement('button'); e.innerHTML = `<b>${l.name}</b><i>${l.mph} mph. ${l.info}</i>`; e.addEventListener('click', () => goLane(l)); b.append(e); } }
for (const [id, fn] of [['tMode', () => setMode(mode === 'auto' ? 'manual' : 'auto')], ['tCam', camera], ['tPanel', panel], ['tHud', hud], ['tReset', reset], ['tKeys', keys], ['tLamps', () => pop('lamps')], ['tTests', () => pop('tests')], ['tNight', () => setNight(!night)]]) { $(id).addEventListener('click', e => { fn(); e.currentTarget.blur(); }); }

// ---------- touch ----------
function slider(el, k) {
  const set = e => { const r = el.getBoundingClientRect(); tch[k] = clamp((r.bottom - 14 - e.clientY) / (r.height - 30), 0, 1); }; let id = null;
  el.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); set(e); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, e => { if (e.pointerId === id) { id = null; tch[k] = null; } });
}
slider($('sT'), 't'); slider($('sB'), 'b'); slider($('sC'), 'c');
{ // steering strip: slide from where you touch; fine near the middle, full lock at the ends. Letting go frees the wheel.
  const el = $('wheel'); let id = null, x0 = 0, s0 = 0; const inv = s => Math.sign(s) * Math.pow(Math.abs(s), 1 / 1.7), cur = x => Math.sign(x) * Math.pow(Math.abs(x), 1.7);
  el.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); x0 = e.clientX; s0 = inv(car.handAngle / car.handMax); tch.s = cur(s0); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) tch.s = cur(clamp(s0 - (e.clientX - x0) / (el.clientWidth * 0.5), -1, 1)); });
  for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, e => { if (e.pointerId === id) { id = null; tch.s = null; } });
}
$('bStart').addEventListener('pointerdown', e => { e.preventDefault(); holdStart = true; }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) $('bStart').addEventListener(n, () => { holdStart = false; });
tap($('bHand'), () => { handbrake = !handbrake; });
for (const n of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu']) document.addEventListener(n, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (!e.target.closest('#keys, #tests')) e.preventDefault(); }, { passive: false });

// Turn keys and fingers into pedal positions at human speeds. These are the driver's limbs, not driving aids.
function controls(dt) {
  const c = car.controls, go = (v, to, up, dn) => v + clamp(to - v, -dn * dt, up * dt), K = (...a) => a.some(k => key[k]);
  inp.t = tch.t !== null ? go(inp.t, tch.t, 8, 8) : go(inp.t, K('KeyW', 'ArrowUp') ? 1 : 0, 1.7, 4);
  inp.b = tch.b !== null ? go(inp.b, tch.b, 6, 8) : go(inp.b, K('KeyS', 'ArrowDown') ? 1 : 0, 1.5, 4);
  inp.h = go(inp.h, handbrake ? 1 : 0, 4, 6);
  if (tch.c !== null) inp.c = go(inp.c, tch.c, 8, 8); else inp.c = K('Space') ? go(inp.c, 1, 6, 6) : go(inp.c, 0, 0, K('KeyZ') ? 2.2 : 0.42);
  const L = K('KeyA', 'ArrowLeft'), R = K('KeyD', 'ArrowRight');
  if (tch.s !== null) { steerT = go(steerT, tch.s, 2.4, 2.4); c.hands = true; }
  else if (L !== R) { // hands move slowly at first, then faster, and more gently at speed
    if (!steerHold) steerT = car.handAngle / car.handMax; steerHold += dt; const dir = L ? 1 : -1, against = steerT * dir < 0 ? 1.8 : 1;
    const rate = (0.28 + 1.5 * Math.min(1, steerHold / 0.7)) * against / (1 + Math.abs(car.speed) / 9); steerT = clamp(steerT + dir * rate * dt, -1, 1); c.hands = true;
  } else { steerHold = 0; if (K('KeyX')) { steerT = go(steerT, 0, 1.2, 1.2); c.hands = true; } else { c.hands = false; steerT = car.handAngle / car.handMax; } }
  c.steer = steerT; c.handbrake = inp.h; c.starter = K('KeyF') || holdStart;
  if (mode === 'auto') { // the simulated driver also turns the key and lets off the handbrake when you ask to go
    const key0 = c.starter; if (!car.running && !started && inp.t < 0.02 && !auto.crank) { auto.ped = 1; c.clutch = 1; c.throttle = 0; c.brake = inp.b; return; }
    if (inp.t > 0.05 && sel !== 'N') handbrake = false; auto.update(inp.t, inp.b, dt); c.starter ||= key0; } else { c.throttle = inp.t; c.brake = inp.b; c.clutch = inp.c; c.gear = gearWant; }
}

// ---------- cameras ----------
let snap = true; const chase = { yaw: 0, p: new THREE.Vector3() };
function place(dt) {
  const R = quatToMat(car.q), T = car.tel, ex = acc; // carry the picture forward by the unused part of a step
  const o = car.pos.map((p, i) => p + car.vel[i] * ex), base = [0, 1, 2].map(i => o[i] - (R[i * 3] * car.cg[0] + R[i * 3 + 1] * car.cg[1] + R[i * 3 + 2] * car.cg[2]));
  carRoot.position.copy(V(base));
  const X = V([R[1], R[4], R[7]]), Y = V([R[2], R[5], R[8]]), Z = V([R[0], R[3], R[6]]); carRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  for (let i = 0; i < 4; i++) { const w = wheels[i]; if (!T.hubs[i]) continue;
    const a = V(T.axles[i]).normalize(), up = Math.abs(a.y) > 0.9 ? Y : new THREE.Vector3(0, 1, 0), z = new THREE.Vector3().crossVectors(a, up).normalize(), y = new THREE.Vector3().crossVectors(z, a), h = V(T.hubs[i].map((p, k) => p + car.vel[k] * ex));
    if (z.dot(Z) < 0) { z.negate(); y.negate(); }
    w.g.matrix.makeBasis(a, y, z).setPosition(h); w.ang = (w.ang + car.ws[i] * dt) % (2 * Math.PI); w.spin.rotation.x = w.ang; }
  if (handwheel) handwheel.quaternion.setFromAxisAngle(handwheel.userData.axis, -car.handAngle);
  const c = V(o); sun.position.copy(c).add(new THREE.Vector3(7, 13, -6)); sun.target.position.copy(c); sky.position.copy(cam.position);
  if (view === 1) { // driver's eye
    const eye = new THREE.Vector3(0.262, 0.905, 0.02), f = $('view').clientWidth / $('view').clientHeight; cam.fov = f > 1.9 ? 52 : 60;
    eye.multiplyScalar(MS).add(new THREE.Vector3(0, car.hub0[0][2] - WY * MS, -WZ[0] * MS)); carRoot.updateMatrixWorld(); cam.position.copy(carRoot.localToWorld(eye)); cam.quaternion.copy(carRoot.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.055, Math.PI, 0)));
  } else {
    let yaw = Math.atan2(R[3], R[0]); const v = car.speed, sp = Math.hypot(car.vel[0], car.vel[1]);
    if (sp > 4 && v > 0) { const vy = Math.atan2(car.vel[1], car.vel[0]); yaw += 0.55 * Math.atan2(Math.sin(vy - yaw), Math.cos(vy - yaw)); }
    if (snap) chase.yaw = yaw; chase.yaw += Math.atan2(Math.sin(yaw - chase.yaw), Math.cos(yaw - chase.yaw)) * (1 - Math.exp(-dt * 5));
    const cy = Math.cos(chase.yaw), sy = Math.sin(chase.yaw), lim = HALF - 1; cam.fov = 46;
    const at = [base[0] - R[0] * 1.2, base[1] - R[3] * 1.2]; cam.position.copy(V([clamp(at[0] - cy * 6.4, -lim, lim), clamp(at[1] - sy * 6.4, -lim, lim), 2.05])); cam.lookAt(V([at[0] + cy * 4, at[1] + sy * 4, 0.95]));
  }
  snap = false; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); carRoot.updateMatrixWorld(); lamps.update(cam, Y, dt);
}

// ---------- readout ----------
const W = ['Front left', 'Front right', 'Rear left', 'Rear right']; $('wheels').innerHTML = W.map(n => `<tr><td>${n}</td>${'<td></td>'.repeat(7)}</tr>`).join(''); const cells = [...$('wheels').rows].map(r => [...r.cells].slice(1));
let ht = 0;
function trace() { // suspension movement over the last six seconds, up = compressed
  const c = $('trace'), g = c.getContext('2d'), w = c.width, h = c.height; g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(243,239,228,.25)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); g.lineWidth = 2;
  ['#8fb3c9', '#e2a63b', '#7fb685', '#d9604c'].forEach((col, i) => { g.strokeStyle = col; g.beginPath(); hist.forEach((t, k) => { const x = w - (hist.length - k) * w / 300, y = h / 2 - t[i] / 0.11 * h / 2; k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }); g.lineWidth = 1;
}
function readout(dt) {
  if (isTouch) { $('sT').firstChild.style.height = inp.t * 100 + '%'; $('sB').firstChild.style.height = inp.b * 100 + '%'; $('sC').firstChild.style.height = inp.c * 100 + '%'; $('wheel').firstChild.style.left = 50 - 40 * Math.sign(car.handAngle) * Math.pow(Math.abs(car.handAngle / car.handMax), 1 / 1.7) + '%'; }
  if ((ht += dt) < 0.066) return; ht = 0; const T = car.tel, c = car.controls, g = car.gear === 0 ? 'N' : car.gear < 0 ? 'R' : car.gear;
  $('spd').textContent = Math.round(Math.abs(car.speed) * MPH); $('rpm').textContent = Math.max(0, Math.round(car.rpm / 10) * 10); $('gear').textContent = mode === 'auto' && sel !== 'N' ? `${sel}${sel === 'D' && car.gear > 0 ? car.gear : ''}` : g;
  $('revbar').firstChild.style.width = clamp(car.rpm / 55, 0, 100) + '%'; $('bC').style.width = c.clutch * 100 + '%'; $('bB').style.width = c.brake * 100 + '%'; $('bT').style.width = c.throttle * 100 + '%'; $('bS').style.left = `calc(${50 - 47 * car.handAngle / car.handMax}% - 2px)`;
  if (!$('panel').hidden) { for (let i = 0; i < 4; i++) [T.Fz[i].toFixed(0), (T.slip[i] * 100).toFixed(1), T.alpha[i].toFixed(1), (T.travel[i] * 1000).toFixed(0), T.camber[i].toFixed(1), Math.round(T.use[i] * 100) + '%', (car.Tdrum[i] - 273).toFixed(0)].forEach((t, k) => { cells[i][k].textContent = t; });
    $('gs').textContent = `Sideways ${(Math.abs(T.acc[1])).toFixed(2)} g ${Math.abs(T.acc[1]) < 0.02 ? '' : T.acc[1] > 0 ? 'left' : 'right'}   ${T.acc[0] < 0 ? 'Braking' : 'Forward'} ${Math.abs(T.acc[0]).toFixed(2)} g   Up ${T.acc[2].toFixed(2)} g   Clutch ${Math.abs(T.clutchT).toFixed(0)} N m`; trace(); }
  for (const k of ['turn', 'high', 'gen', 'oil']) $('k_' + k).classList.toggle('lit', lights.tell[k]);
  $('bHand').className = handbrake ? 'warn' : ''; const st = isTouch ? 'hold Start' : 'hold F'; let m = '';
  if (!car.running) m = T.cranking ? 'Starting…' : mode === 'auto' && sel !== 'N' ? (started ? '' : isTouch ? 'Press Throttle to start and drive' : 'Press W to start and drive') : started ? `Engine stalled: ${st}` : `Engine off: ${st}`; else { started = true; if (car.grind > 0) m = 'Gears crunching: clutch down'; else if (handbrake && (inp.t > 0.05)) m = isTouch ? 'Handbrake is on' : 'Handbrake is on: press H'; else if (mode === 'auto' && sel === 'N' && inp.t > 0.05) m = isTouch ? 'In neutral: choose D' : 'In neutral: press 1 for D'; }
  if ($('msg').textContent !== m) $('msg').textContent = m;
}

// ---------- loop ----------
let acc = 0, last = 0;
function size() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
const hist = []; let ha = 0;
function advance(dt) { acc += dt; while (acc >= DT) { controls(DT); car.step(DT); lights.update(DT, car); acc -= DT; if ((ha += DT) >= 0.02) { ha = 0; hist.push(car.tel.travel.slice()); if (hist.length > 300) hist.shift(); } } }
function frame(t) { const dt = Math.min(0.1, (t - last) / 1000 || 0); last = t; try { advance(dt); place(dt); readout(dt); renderer.render(scene, cam); } catch (e) { fail(e); return; } if (!window.__hold) requestAnimationFrame(frame); }
addEventListener('resize', size); addEventListener('orientationchange', () => setTimeout(size, 250));

try {
  const [data, gltf] = await Promise.all([fetch('./car-data.json').then(r => { if (!r.ok) throw new Error('car-data.json ' + r.status); return r.json(); }), new GLTFLoader().loadAsync('./beetle.glb', e => { if (e.total) $('loadText').textContent = `Loading the car… ${Math.round(e.loaded / e.total * 100)}%`; })]);
  road = new Road(data); lights = new Lights(data); lamps = new LampView(scene, renderer, lights); makeLanes(makeGround());
  car = new Beetle(data, { wallHalf: HALF, road }); car.reset({ ...START, running: false }); setupModel(gltf, car); setMode('auto'); setNight(false); drawLights(); drawTests(); size(); if (!isTouch) keys(); $('load').hidden = true;
  window.sim = { get car() { return car; }, get auto() { return auto; }, road, lights, lamps, setNight, goLane, pop, key, tch, setGear, setMode, camera, hud, panel, reset, advance, draw: dt => { place(dt || 0.016); ht = 1; readout(0.1); renderer.render(scene, cam); }, wheels, cam, get handwheel() { return handwheel; }, set handbrake(v) { handbrake = v; } };
  requestAnimationFrame(frame);
} catch (e) { fail(e); }
