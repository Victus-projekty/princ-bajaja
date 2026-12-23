// Tříhlavý drak ve 3D. Načasování útoků je dané v game.ts, tady se jen hýbou krky, křídla a čelisti.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { strikeTiming, type Actor } from '../game';
import { S, flame, glow } from './level';
import { Loft, type Ring } from './actors';
import { clamp, lerp, scales, smooth } from './textures';

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const GREEN = new THREE.Color('#3b7a3d'), DARK = new THREE.Color('#12301f'), BELLY = new THREE.Color('#c79a50');
/** Úhel 0 = vpředu/dole na břiše; hřbet tmavší. */
const paint = (_r: number, a: number) => { const b = smooth((-Math.cos(a) - 0.5) / 0.24), d = smooth((Math.cos(a) - 0.05) / 0.8); return GREEN.clone().lerp(DARK, d).lerp(BELLY, b); };
const tooth = (h: number, r: number) => new THREE.ConeGeometry(r, h, 7);

interface Head { g: THREE.Group; jaw: THREE.Group; eyes: THREE.MeshStandardMaterial; fire: THREE.Sprite; flames: THREE.Mesh[]; stars: THREE.Group; neck: Loft; rings: Ring[]; spikes: THREE.Mesh[] }

export class Dragon {
  root = new THREE.Group();
  /** kde právě svítí tlama a jak moc */
  light = { x: 0, y: 0, z: 0, power: 0 };
  private g = new THREE.Group();
  private skin: THREE.MeshStandardMaterial;
  private body: Loft; private bodyR: Ring[]; private tail: Loft; private tailR: Ring[]; private tip: THREE.Mesh;
  private wings: THREE.Group[] = []; private legs: THREE.Group[] = [];
  private heads: Head[] = [];
  private torso = new THREE.Group();

  constructor() {
    const sc = scales();
    this.skin = new THREE.MeshStandardMaterial({ map: sc.map, normalMap: sc.normalMap, roughnessMap: sc.roughnessMap, roughness: 1, vertexColors: true, metalness: 0.05 });
    const flat = new THREE.MeshStandardMaterial({ color: '#3c7440', map: sc.map, normalMap: sc.normalMap, roughness: 0.6 });
    flat.map = sc.map.clone(); flat.normalMap = sc.normalMap.clone(); for (const t of [flat.map, flat.normalMap]) { t.repeat.set(1.6, 1.6); t.needsUpdate = true; }
    const horn = new THREE.MeshStandardMaterial({ color: '#cdbf98', roughness: 0.45 }), red = new THREE.MeshStandardMaterial({ color: '#a8402c', roughness: 0.7 });
    const rs = (n: number): Ring[] => Array.from({ length: n }, () => ({ c: v3(), f: 1, b: 1, s: 1, side: v3(0, 0, 1) }));
    this.body = new Loft(12, 32, this.skin, true, paint); this.bodyR = rs(12);
    this.tail = new Loft(16, 18, this.skin, true, (r, q) => paint(r, q + Math.PI)); this.tailR = rs(16);
    this.torso.add(this.body.mesh, this.tail.mesh);
    this.tip = new THREE.Mesh(new THREE.OctahedronGeometry(12).scale(1.5, 1, 0.22), red); this.torso.add(this.tip);
    // nohy
    for (const [x, z] of [[-34, 24], [-34, -24], [36, 22], [36, -22]]) {
      const l = new THREE.Group();
      const hind = x < 0;
      const leg = Loft.shape(hind ? [[-4, 54, 0, 23, 14], [6, 36, 0, 19, 12], [2, 22, 0, 10.5, 8.5], [-10, 13, 0, 7.6, 7], [0, 5, 0, 7.4, 8.4], [14, 3.4, 0, 5, 10.5]] : [[2, 54, 0, 18, 12], [-4, 36, 0, 13.5, 10], [-7, 23, 0, 9.4, 8], [-1, 11, 0, 7.4, 7], [5, 5, 0, 7, 8.6], [16, 3.4, 0, 4.8, 10.5]], flat, 22, 18);
      const cl: THREE.BufferGeometry[] = []; for (let i = -1; i <= 1; i++) cl.push(tooth(12, 2.6).rotateZ(-Math.PI / 2 - 0.35).translate(22, 3.4, i * 6.5));
      l.add(leg, new THREE.Mesh(mergeGeometries(cl)!, horn)); l.position.set(x, 0, z); this.legs.push(l); this.g.add(l);
    }
    // křídla: kosti a blána
    const membrane = new THREE.MeshStandardMaterial({ color: '#7a2f28', roughness: 0.62, side: THREE.DoubleSide, normalMap: sc.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), emissive: '#3a0d08', emissiveIntensity: 0.5 });
    for (const sd of [1, -1]) {
      const w = new THREE.Group(), P = { s: [0, 0], e: [-26, 58], t: [-50, 108], a: [-118, 84], b: [-126, 34], c: [-86, 0], d: [-44, -14] } as Record<string, number[]>;
      const sh = new THREE.Shape(); sh.moveTo(P.s[0], P.s[1]); sh.lineTo(P.e[0], P.e[1]); sh.lineTo(P.t[0], P.t[1]);
      sh.quadraticCurveTo(-78, 84, P.a[0], P.a[1]); sh.quadraticCurveTo(-98, 58, P.b[0], P.b[1]); sh.quadraticCurveTo(-94, 26, P.c[0], P.c[1]); sh.quadraticCurveTo(-64, 12, P.d[0], P.d[1]); sh.closePath();
      const mg = new THREE.ShapeGeometry(sh, 10), mp = mg.attributes.position; for (let i = 0; i < mp.count; i++) mp.setZ(i, sd * Math.sin(clamp(-mp.getX(i) / 126) * 3.1) * 16);
      mg.computeVertexNormals(); w.add(new THREE.Mesh(mg, membrane));
      const bones: THREE.BufferGeometry[] = [], bone = (a: number[], b: number[], r: number) => { const d = v3(b[0] - a[0], b[1] - a[1], 0), q = new THREE.CylinderGeometry(r * 0.45, r, d.length(), 9); q.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d.clone().normalize())); const zz = (x: number) => sd * Math.sin(clamp(-x / 126) * 3.1) * 16; bones.push(q.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (zz(a[0]) + zz(b[0])) / 2 + sd)); };
      bone(P.s, P.e, 6); bone(P.e, P.t, 4.6); for (const q of [P.a, P.b, P.c]) bone(P.e, q, 2.8);
      w.add(new THREE.Mesh(mergeGeometries(bones)!, flat)); const cw = new THREE.Mesh(tooth(16, 3).translate(P.t[0], P.t[1] + 7, sd * 14), horn); w.add(cw);
      w.position.set(-2, 84, sd * 22); this.wings.push(w); this.torso.add(w);
    }
    // tři krky a hlavy
    for (let i = 0; i < 3; i++) {
      const neck = new Loft(16, 18, this.skin, false, paint), rings = rs(16), g = new THREE.Group(), jaw = new THREE.Group();
      this.torso.add(neck.mesh);
      const tint = [0.86, 1, 1.12][i], hm = flat.clone(); hm.color.multiplyScalar(tint);
      const sk = new THREE.SphereGeometry(1, 30, 22), p = sk.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), y = p.getY(k), z = p.getZ(k), sn = smooth((x + 0.15) / 0.75);
        p.setXYZ(k, x * lerp(15, 36, clamp(x + 0.2)), (y > 0 ? y * lerp(12, 6.4, sn) : y * 4) + Math.exp(-(((x - 0.86) / 0.12) ** 2)) * 2.4 * (y > 0 ? 1 : 0), z * lerp(11.5, 7, sn));
      }
      sk.computeVertexNormals(); g.add(new THREE.Mesh(sk, hm));
      const jg = new THREE.SphereGeometry(1, 24, 14).scale(17, 4, 7).translate(15, -2, 0); jaw.add(new THREE.Mesh(jg, hm), new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8).scale(13, 1.6, 4.4).translate(14, 1.3, 0), new THREE.MeshStandardMaterial({ color: '#b23a4a', roughness: 0.35 })));
      jaw.position.set(-1, -2.5, 0);
      const up: THREE.BufferGeometry[] = [], lo: THREE.BufferGeometry[] = [];
      for (let q = 0; q < 6; q++) for (const s of [1, -1]) { const h = q === 5 ? 7.5 : 5; up.push(tooth(h, 1.2).rotateX(Math.PI).translate(9 + q * 4.2, -h / 2 - 1.2, s * (6.4 - q * 0.45))); lo.push(tooth(4.4, 1).translate(10 + q * 3.7, 3, s * (5.4 - q * 0.4))); }
      g.add(new THREE.Mesh(mergeGeometries(up)!, horn), jaw); jaw.add(new THREE.Mesh(mergeGeometries(lo)!, horn));
      const hn: THREE.BufferGeometry[] = [];
      for (const s of [1, -1]) {
        g.add(Loft.shape([[-6, 7, s * 5, 3.6], [-15, 12.5, s * 7.5, 2.9], [-25, 15.5, s * 10, 2], [-34, 21.5, s * 11, 1.1], [-38, 30, s * 10.5, 0.25]], horn, 16, 10));
        hn.push(tooth(9, 1.6).rotateZ(1.2).translate(-13, 1, s * 10), tooth(7, 1.3).rotateZ(1.5).translate(-11, -3, s * 9));
      }
      g.add(new THREE.Mesh(mergeGeometries(hn)!, horn), new THREE.Mesh(mergeGeometries([1, -1].map((s) => new THREE.SphereGeometry(1, 10, 8).scale(7, 1.6, 2.4).rotateZ(-0.25).translate(8, 8, s * 7.6)))!, hm));
      const eyes = new THREE.MeshStandardMaterial({ color: '#201405', emissive: '#ffc22e', emissiveIntensity: 2.2 });
      g.add(new THREE.Mesh(mergeGeometries([1, -1].map((s) => new THREE.SphereGeometry(2.5, 12, 10).scale(1.2, 0.9, 0.6).translate(8.4, 5.6, s * 8.6)))!, eyes), new THREE.Mesh(mergeGeometries([1, -1].map((s) => new THREE.SphereGeometry(1, 8, 6).scale(0.6, 2, 0.5).translate(9, 5.6, s * 10)))!, new THREE.MeshBasicMaterial({ color: '#080402' })));
      const fire = glow('#ff7a22', 70, 2.2); fire.position.set(14, -2, 0); g.add(fire);
      const flames = [0, 1, 2].map((q) => { const f = flame(34, 74, q * 7 + i); f.rotation.z = -Math.PI / 2 - 0.25 + (q - 1) * 0.16; f.position.set(26, -2, (q - 1) * 3); f.visible = false; g.add(f); return f; });
      const stars = new THREE.Group(); for (let q = 0; q < 3; q++) { const st = new THREE.Mesh(new THREE.OctahedronGeometry(2.4), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe08a').multiplyScalar(2) })); stars.add(st); } g.add(stars);
      const spikes: THREE.Mesh[] = []; for (let q = 0; q < 6; q++) { const m = new THREE.Mesh(tooth(11 - q * 0.9, 3.2), red); this.torso.add(m); spikes.push(m); }
      this.torso.add(g); this.heads.push({ g, jaw, eyes, fire, flames, stars, neck, rings, spikes });
    }
    this.g.add(this.torso); this.g.scale.setScalar(S); this.root.add(this.g);
    this.root.traverse((o) => { if (o instanceof THREE.Mesh && !(o.material instanceof THREE.ShaderMaterial)) o.castShadow = o.receiveShadow = true; });
  }

  update(a: Actor, f: number) {
    const dead = a.st === 'dead', k = dead ? smooth(a.deadT / 55) : 0, live = 1 - k;
    const br = dead ? 0 : Math.sin(f / 24), { hit, end } = strikeTiming('drak');
    const strike = a.st === 'recoil' ? Math.max(0, 1 - a.t / 7) : a.st !== 'strike' ? 0
      : a.t < hit - 7 ? -Math.sin(clamp(a.t / 22) * 1.57) : a.t < hit ? -1 + 2 * ((a.t - hit + 7) / 7) ** 2 : a.t < end - 12 ? 1 : Math.max(0, (end - a.t) / 12);
    const dazed = a.st === 'recoil' ? Math.min(1, a.t / 5, (62 - a.t) / 12) : 0, flinch = a.hitFlash > 0 ? a.hitFlash / 12 : 0;
    const active = a.combo % 3, reach = clamp(a.landDur - 6, 40, 104);
    this.g.position.set((a.x - a.dir * 120) * S, -a.y * S, -0.42); this.g.rotation.y = a.dir > 0 ? -0.1 : Math.PI + 0.1;
    const by = 60 - k * 30 + br * 1.2;
    this.bodyR.forEach((r, i) => {
      const t = i / 11, q = Math.sin(Math.PI * (0.1 + t * 0.82)); r.c.set(-68 + t * 134, by + Math.sin(t * Math.PI) * 6 + t * 10, 0);
      r.b = q * 39 + 3 + br * q; r.f = q * 33 + 3; r.s = q * (33 + k * 6) + 3 + br * q * 0.6;
    });
    this.body.update(this.bodyR);
    this.tailR.forEach((r, i) => { const t = i / 15, w = (Math.sin(f / 30 + t * 3) * 12 * t) * live; r.c.set(-48 - t * 128, lerp(by + 2, 9, smooth(t * 1.5)) + t * t * 26 * live + w * 0.7, -t * 14 + Math.sin(f / 38 + t * 4) * 9 * t * live); const q = lerp(26, 2.6, Math.pow(t, 0.75)); r.f = r.b = r.s = q; });
    this.tail.update(this.tailR);
    this.tip.position.copy(this.tailR[15].c); this.tip.rotation.z = -0.3;
    this.legs.forEach((l) => { l.scale.y = 1 - k * 0.35; l.position.y = 0; });
    const gust = a.st === 'block' ? (a.t < 14 ? -Math.sin((a.t / 14) * 1.57) : a.t < 20 ? -1 + (a.t - 14) / 3 : 1 - (a.t - 20) / 14) : 0;
    this.wings.forEach((w, i) => { const s = i ? -1 : 1, fl = Math.sin(f / 28) * 0.1 * live; w.position.y = by + 22; w.rotation.set(s * (0.62 + fl + gust * 0.75 + k * 0.65), 0, -gust * 0.18 + k * 0.35); w.scale.setScalar(0.92); });
    this.light.power = 0;
    for (const i of [0, 1, 2]) {
      const h = this.heads[i], act = i === active ? strike : 0, daze = i === active ? dazed : 0, wind = Math.max(0, -act), bite = Math.max(0, act);
      const sway = Math.sin(f / 21 + i * 2.1) * 6 * live, open = Math.max(daze, a.st === 'strike' && a.t > hit ? bite : 0);
      const o = [-12, 6, 14][i], rest = [156, 120, 86][i], zz = [-15, 16, 0][i];
      const hx = 96 + o - wind * 9 + bite * (reach - 10 - o) + daze * 22 - flinch * 7 + Math.cos(f / 27 + i) * 4 * live + k * 20;
      const hy = rest + (56 - rest) * bite + (36 - rest) * daze - wind * 8 - sway * (1 - open * 0.7) - Math.sin(f / 5) * wind * 1.4 + k * (12 - rest + i * 2);
      const hz = lerp(zz * (1.25 + k * 0.8), 14, Math.max(bite, daze, wind * 0.6)) + Math.sin(f / 33 + i * 2) * 4 * live;
      const sx = 42 - i * 3, sy = by + 14 - i * 5, sz = zz * 0.7;
      const c1 = v3(sx + 38, sy + 30 + (2 - i) * 18 - k * 60, sz * 1.2), c2 = v3(hx - 48, hy + 6 - (i === 0 ? 10 : 0), hz), a0 = v3(sx, sy, sz), b0 = v3(hx - 7, hy, hz);
      h.rings.forEach((r, q) => { const t = q / 15, u = 1 - t; r.c.set(0, 0, 0).addScaledVector(a0, u * u * u).addScaledVector(c1, 3 * u * u * t).addScaledVector(c2, 3 * u * t * t).addScaledVector(b0, t * t * t); const w = lerp(16, 8.6, smooth(t * 1.15)); r.f = w; r.b = w; r.s = w * 0.92; });
      h.neck.update(h.rings);
      h.spikes.forEach((m, q) => { const n = 2 + q * 2, r = h.rings[n], d = tmp.subVectors(h.rings[n + 1].c, h.rings[n - 1].c).normalize(), up = tmp2.set(-d.y, d.x, 0).normalize(); m.position.copy(r.c).addScaledVector(up, r.b + 2.5); m.quaternion.setFromUnitVectors(UP, up); });
      h.g.position.set(hx, hy, hz);
      h.g.rotation.set(0, daze * 0.35 - 0.12 * (1 - bite), -(0.08 - wind * 0.3 + bite * 0.2 + daze * (0.35 + Math.sin(f / 7) * 0.12) + k * 0.25), 'YXZ');
      const snap = a.st === 'strike' && a.t >= hit ? 0.25 : 1;
      h.jaw.rotation.z = -(0.1 + bite * 0.6 * snap + wind * 0.55 + daze * 0.35 + k * 0.1 + Math.max(0, Math.sin(f / 40 + i * 2)) * 0.07 * live);
      h.fire.material.opacity = dead ? 0 : wind; h.fire.visible = wind > 0.02;
      h.eyes.emissiveIntensity = dead ? 0 : daze > 0.3 ? 0.3 : 2.2 + wind * 4; h.eyes.emissive.set(wind > 0.4 ? '#ff3a10' : '#ffc22e');
      const burn = act > 0.2 && a.t < hit + 6 && a.st === 'strike';
      h.flames.forEach((m) => { m.visible = burn; (m.material as THREE.ShaderMaterial).uniforms.t.value = f / 26; });
      h.stars.visible = daze > 0.3; h.stars.children.forEach((s, q) => { const an = f / 9 + q * 2.1; s.position.set(2 + Math.cos(an) * 17, 22, Math.sin(an) * 14); s.rotation.y = f / 6; });
      if (wind > 0 || burn) { h.g.updateWorldMatrix(true, false); tmp.set(24, 0, 10).applyMatrix4(h.g.matrixWorld); this.light.x = tmp.x; this.light.y = tmp.y; this.light.z = tmp.z + 0.4; this.light.power = Math.max(wind * 0.75, burn ? 1.7 : 0); }
    }
    const fl = a.hitFlash > 6 ? (a.hitFlash - 6) / 6 : 0; this.skin.emissive.setRGB(fl * 0.2, fl * 0.05, fl * 0.03);
  }
}
const tmp = v3(), tmp2 = v3(), UP = v3(0, 1, 0);
