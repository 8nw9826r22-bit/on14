// Draws what lights.js has switched on: glowing lenses, beams on the road, glare, and the day and night scenes.
// Working in real units (candela, lux) divided by one exposure for day and one for night, so a tail lamp that is
// plain at night is hard to see in sunshine, and headlights make no visible pool of light at noon.
import * as THREE from './three.module.min.js';
import { beam, filament } from './lights.js';
import { clamp } from './physics.js';

const RED = [1, 0.004, 0.002], AMBER = [1, 0.33, 0.0];
const refresh = s => s.traverse(o => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
export const UNIT = { day: 30000, night: 2 }; // cd/m^2 shown as mid-bright white
const HALF = 34 * Math.PI / 180, V3 = THREE.Vector3;

export class LampView {
  constructor(scene, renderer, lights) {
    this.scene = scene; this.renderer = renderer; this.lights = lights; const L = lights.L; this.night = false; this.u = UNIT.day;
    this.warm = filament(L.headTemp); this.bulb = filament(L.bulbTemp); this.root = new THREE.Group();
    const col = c => new THREE.Color(c[0], c[1], c[2]);
    // beam patterns as pictures projected by two spotlights
    const tex = lobes => { const n = 512, d = new Uint16Array(n * n * 4), tn = Math.tan(HALF); let pk = 0; const a = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n * 2 - 1) * tn, y = ((j + 0.5) / n * 2 - 1) * tn, v = beam(lobes, Math.atan2(y, Math.hypot(1, x)) * 57.2958, Math.atan(x) * 57.2958); a[j * n + i] = v; if (v > pk) pk = v; }
      const h = THREE.DataUtils.toHalfFloat; for (let k = 0; k < n * n; k++) { const v = h(a[k] / pk); d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; d[k * 4 + 3] = 15360; }
      const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return { t, pk }; };
    this.pat = { low: tex(L.lowBeam), high: tex(L.highBeam) };
    this.heads = [1, -1].map(s => { const l = new THREE.SpotLight(col(this.warm), 0, 0, HALF, 0.15, 2); l.map = this.pat.low.t; l.position.set(s * 0.5155, 0.385, 1.77); l.target.position.set(s * 0.5155, 0.385, 11.77); l.shadow.mapSize.set(512, 512); l.shadow.camera.near = 0.05; l.shadow.camera.far = 6000; this.root.add(l, l.target); return l; });
    // the small lamps only light the road (added in roadShader), so they cannot shine through the bodywork
    this.small = [[1, 'rear'], [-1, 'rear'], [1, 'fr'], [-1, 'fr'], [1, 'rev'], [-1, 'rev']].map(([s, k]) => ({ s, k, c: k === 'rear' ? RED : k === 'fr' ? AMBER : this.bulb, p: new V3(s * 0.549, k === 'rear' ? 0.41 : k === 'fr' ? 0.603 : 0.347, k === 'fr' ? 1.49 : -1.61), d: k === 'fr' ? 1 : -1 }));
    this.uni = { uLp: { value: this.small.map(() => new V3()) }, uLc: { value: this.small.map(() => new V3()) }, uLd: { value: this.small.map(() => new V3()) } };
    // glare spots seen by the eye
    const gc = document.createElement('canvas'); gc.width = gc.height = 128; const g = gc.getContext('2d'), im = g.createImageData(128, 128);
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) { const r = Math.hypot(i - 63.5, j - 63.5) / 63.5, x = 0.05 * (1 / (r * r + 0.002) - 1), v = r >= 1 ? 0 : x / (1 + x) * (1 - r), k = (j * 128 + i) * 4; im.data[k] = im.data[k + 1] = im.data[k + 2] = 255; im.data[k + 3] = Math.round(255 * v); }
    g.putImageData(im, 0, 0); this.glareTex = new THREE.CanvasTexture(gc);
    this.zones = {}; this.glares = []; this.mats = {};
    const zone = (n, x, y, z, dir, c, cd, area) => { this.zones[n] = { p: new V3(x, y, z), dir, c, cd, area, mats: [] }; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glareTex, color: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false, fog: false, transparent: true })); s.visible = false; scene.add(s); this.zones[n].glare = s; };
    for (const s of [1, -1]) { const k = s > 0 ? 'L' : 'R'; zone('head' + k, s * 0.5155, 0.385, 1.781, 1, this.warm, 0, 0.0205); zone('front' + k, s * 0.523, 0.603, 1.487, 1, AMBER, 0, 0.0028);
      zone('turn' + k, s * 0.549, 0.452, -1.555, -1, RED, L.rearTurn, 0.0035); zone('tail' + k, s * 0.549, 0.398, -1.60, -1, RED, 0, 0.0052); zone('rev' + k, s * 0.549, 0.347, -1.622, -1, this.bulb, L.reverse, 0.0042); }
    this.dash = null;
  }

  // Take over a lamp part of the car model. Returns the pieces to add to the car, or null if it is not a lamp.
  take(geo, mat, split) {
    const n = mat.name, c = geo.boundingBox.getCenter(new V3()), out = [], front = c.z > 0;
    const piece = (keep, zoneName, make) => { const g = split(geo, keep); if (!g.index.count) return; const m = make(this.zones[zoneName]); m.userData.zone = zoneName; this.zones[zoneName].mats.push(m); out.push([g, m]); };
    if (n.includes('Lights')) {
      const make = head => z => { const m = mat.clone(); m.emissiveMap = head ? mat.emissiveMap : mat.map; m.emissive = new THREE.Color(...z.c); m.emissiveIntensity = 0; return m; };
      for (const s of [1, -1]) { const k = s > 0 ? 'L' : 'R', on = x => x * s > 0;
        if (front) { piece((x, a, y, z) => on(x) && y < 0.5, 'head' + k, make(true)); piece((x, a, y) => on(x) && y >= 0.5, 'front' + k, make(false)); }
        else { piece((x, a, y) => on(x) && y >= 0.425, 'turn' + k, make(false)); piece((x, a, y) => on(x) && y < 0.425 && y >= 0.369, 'tail' + k, make(false)); piece((x, a, y) => on(x) && y < 0.369, 'rev' + k, make(false)); } }
    } else if (/red_glass|orange_glass/.test(n)) {
      const red = n[0] === 'r', make = z => new THREE.MeshStandardMaterial({ color: red ? 0x8c0503 : 0xc25a08, transparent: true, opacity: red ? 0.62 : 0.55, roughness: 0.12, metalness: 0, side: THREE.DoubleSide, depthWrite: false, emissive: new THREE.Color(...z.c), emissiveIntensity: 0 });
      for (const s of [1, -1]) { const k = s > 0 ? 'L' : 'R'; if (red) { piece((x, a, y) => x * s > 0 && y >= 0.425, 'turn' + k, make); piece((x, a, y) => x * s > 0 && y < 0.425, 'tail' + k, make); } else piece(x => x * s > 0, 'front' + k, make); }
    } else return null;
    return out;
  }
  // Speedometer: lit numerals and the four warning lamps at the bottom of the dial
  setDial(mesh, parent, centre, normal) {
    const m = mesh.material; m.emissiveMap = m.map; m.emissive = new THREE.Color(0.75, 0.95, 0.72); m.emissiveIntensity = 0; this.dash = m;
    const up = new V3(0, 1, 0).addScaledVector(normal, -normal.y).normalize(), right = new V3().crossVectors(up, normal).normalize(); this.tells = {};
    [['high', 0x2a5cff], ['oil', 0x18d060], ['turn', 0x18d060], ['gen', 0xff1a08]].forEach(([k, c], i) => { const d = new THREE.Mesh(new THREE.CircleGeometry(0.0034, 16), new THREE.MeshBasicMaterial({ color: c, toneMapped: false })); d.position.copy(centre).addScaledVector(normal, 0.004).addScaledVector(up, -0.041 + 0.0025 * Math.abs(i - 1.5)).addScaledVector(right, (i - 1.5) * 0.0098); d.quaternion.setFromUnitVectors(new V3(0, 0, 1), normal); parent.add(d); this.tells[k] = d; });
  }

  setNight(on, env) {
    this.renderer.toneMapping = on ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping; refresh(this.scene);
    this.night = on; const u = this.u = on ? UNIT.night : UNIT.day; const { sun, hemi, sky, scene } = env;
    // clear moonlit night: about 0.25 lux from the moon; day: bright sun
    sun.intensity = on ? 0.25 / u : 2.6; sun.color.set(on ? 0xc9d8ff : 0xfff1dc); hemi.intensity = on ? 0.05 / u : 1.5; scene.environmentIntensity = on ? 0.010 : 0.7;
    sky.uniforms.night.value = on ? 1 : 0; scene.fog.color.set(on ? 0x05070b : 0xc3ced3);
    for (const l of this.heads) l.visible = on; this.env = env; if (!on) for (const c of this.uni.uLc.value) c.set(0, 0, 0);
  }

  update(cam, carUp, dt = 0.016) {
    const o = this.lights.out, L = this.lights.L, night = this.night;
    if (night) { // the eye adapts: dark roads become visible by moonlight a few seconds after the headlights go off
      const to = Math.max(o.low, o.high) > 0.1 ? UNIT.night : o.reverse > 0.1 ? 1.5 : o.stop > 0.1 ? 0.8 : o.tail > 0.1 ? 0.4 : 0.14; this.u *= (to / this.u) ** (1 - Math.exp(-dt / (to > this.u ? 0.4 : 2.5)));
      const e = this.env; e.sun.intensity = 0.25 / this.u; e.hemi.intensity = 0.05 / this.u; e.scene.environmentIntensity = 0.02 / this.u; e.sky.uniforms.gain.value = UNIT.night / this.u; e.scene.fog.color.setRGB(0.0022 * 2 / this.u, 0.0028 * 2 / this.u, 0.0046 * 2 / this.u);
    }
    const u = this.u, white = night ? 1.5 * u : 20000;
    const useHigh = o.high > o.low, pat = useHigh ? this.pat.high : this.pat.low, lev = Math.max(o.high, o.low);
    for (const l of this.heads) { l.map = pat.t; l.intensity = lev * pat.pk / u; l.shadow.camera.up.copy(carUp); }
    const rear = s => o.tail * L.tail + o.stop * L.stop + (s > 0 ? o.turnL : o.turnR) * L.rearTurn, fr = s => o.park * L.park + (s > 0 ? o.turnL : o.turnR) * L.frontTurn;
    if (night) this.small.forEach((q, i) => { const cd = (q.k === 'rear' ? rear(q.s) : q.k === 'fr' ? fr(q.s) : o.reverse * L.reverse) / u; this.uni.uLc.value[i].set(q.c[0] * cd, q.c[1] * cd, q.c[2] * cd);
      this.root.localToWorld(this.uni.uLp.value[i].copy(q.p)).applyMatrix4(cam.matrixWorldInverse); this.uni.uLd.value[i].set(0, 0, q.d).transformDirection(this.root.matrixWorld).transformDirection(cam.matrixWorldInverse); });
    const cp = cam.position, w = new V3(), d = new V3(), fwd = new V3(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion())), rightV = new V3().crossVectors(fwd, carUp).normalize();
    for (const n in this.zones) {
      const z = this.zones[n], s = n.endsWith('L') ? 1 : -1; let cd = 0;
      this.root.localToWorld(w.copy(z.p)); d.subVectors(cp, w); const dist = Math.max(d.length(), 0.3); d.divideScalar(dist); const face = d.dot(fwd) * z.dir;
      if (n.startsWith('head')) { const up = Math.asin(clamp(d.dot(carUp), -1, 1)) * 57.3, rt = Math.atan2(d.dot(rightV), Math.max(d.dot(fwd), 1e-3)) * 57.3; cd = face > 0 ? Math.max(o.low * beam(L.lowBeam, up, rt), o.high * beam(L.highBeam, up, rt), 25 * lev * face) : 0; }
      else { const axis = n.startsWith('front') ? fr(s) : n.startsWith('turn') ? (s > 0 ? o.turnL : o.turnR) * L.rearTurn : n.startsWith('tail') ? o.tail * L.tail + o.stop * L.stop : o.reverse * L.reverse; cd = axis * Math.max(0, face) ** 1.5; z.axis = axis; }
      // lens brightness: luminance = candela / lens area, relative to what the eye now sees as white
      const lum = (n.startsWith('head') ? Math.max(cd, 160 * lev) : z.axis) / z.area / white, top = z.c === RED ? 0.75 : z.c === AMBER ? 1.1 : 2.2, e = top * (night ? lum / (lum + 0.8) : Math.min(1, lum));
      for (const m of z.mats) m.emissiveIntensity = m.transparent ? e * 0.8 : e;
      // glare: veiling brightness = 10 x illuminance / angle^2 (Stiles-Holladay), drawn out to where it fades from view
      const E = cd / (dist * dist), th = clamp(Math.sqrt(10 * E / (0.05 * white)), 0, 11), sp = z.glare; sp.visible = th > 0.5 && face > 0.03;
      if (sp.visible) { sp.position.copy(w); sp.scale.setScalar(2 * dist * Math.tan(th / 57.3)); const k = Math.min(1, th / 2); sp.material.color.setRGB(z.c[0] * k, z.c[1] * k, z.c[2] * k); }
    }
    if (this.dash) { this.dash.emissiveIntensity = night ? 0.55 * o.dash * Math.min(2.5, 2 / u) ** 0.3 : 0; for (const k in this.tells) this.tells[k].visible = this.lights.tell[k]; }
  }
}

// Road surfaces send headlight back toward the driver far better than a matt surface would. This adds that
// measured behaviour (retroreflected luminance, cd/m^2 per lux) for the headlamps only.
export function roadShader(sh, L, uni) {
  Object.assign(sh.uniforms, uni);
  sh.fragmentShader = 'uniform vec3 uLp[6]; uniform vec3 uLc[6]; uniform vec3 uLd[6];\n' + sh.fragmentShader;
  const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const parts = THREE.ShaderChunk.lights_fragment_begin.split(call); // point, spot, directional
  const src = parts[0] + call + parts[1] + call + `\n{ float rv = max(0., dot(geometryViewDir, directLight.direction)); reflectedLight.directDiffuse += directLight.color * mix(${L.roadRL.toFixed(4)}, ${L.paintRL.toFixed(4)}, paint) * rv * rv; }\n` + parts.slice(2).join(call);
  // tail, brake, signal and reversing lamps: spread-out light, weaker away from straight ahead
  const small = `\nfor (int k = 0; k < 6; k ++) { if (uLc[k].r > 0.) { vec3 v = uLp[k] - geometryPosition; float d2 = dot(v, v); vec3 l = v / sqrt(d2); float a = max(0., dot(-l, uLd[k])), g = max(0., dot(geometryNormal, l)); reflectedLight.directDiffuse += uLc[k] * (.85 * a + .15 * smoothstep(0., .4, a)) * g / max(d2, .02) * diffuseColor.rgb * RECIPROCAL_PI; } }\n`;
  sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', src + small);
}
