// Postavy ve 3D. Kostra a animace jsou společné s figure.ts, tady dostává objem, materiál a hloubku.
// Místní osy postavy: x = dopředu, y = nahoru, z = do strany (pravá ruka má kladné z). Jednotky jsou herní body.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { strikeTiming, type Actor } from '../game';
import { BAJAJA, RYTIR, STRAZ, joints, type Look, type Pt, type Rig, type Snapshot } from '../figure';
import { S, gold, steel, BACK } from './level';
import { clamp, cloth, lerp, metal, smooth } from './textures';

type V = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tA = v3(), tF = v3(), tS = v3(), tP = v3();

/** Prstenec těla: střed, poloměr vpřed, vzad a do stran. */
export interface Ring { c: V; f: number; b: number; s: number; side?: V }

/** Měkké těleso natažené přes prstence; tvar se přepočítává každý snímek. */
export class Loft {
  /** Nehybné těleso podél lomené čáry [x, y, z, poloměr, poloměr do stran]. */
  static shape(pts: number[][], mat: THREE.Material, rings = 14, segs = 16): THREE.Mesh {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => v3(p[0], p[1], p[2]))), l = new Loft(rings, segs, mat), n = pts.length - 1;
    l.update(Array.from({ length: rings }, (_, i) => { const u = i / (rings - 1), k = Math.min(n - 1, Math.floor(u * n)), q = smooth(u * n - k), r = lerp(pts[k][3], pts[k + 1][3], q); return { c: curve.getPoint(u), f: r, b: r, s: lerp(pts[k][4] ?? pts[k][3], pts[k + 1][4] ?? pts[k + 1][3], q) }; }));
    l.mesh.frustumCulled = true; l.mesh.geometry.computeBoundingSphere();
    return l.mesh;
  }
  mesh: THREE.Mesh;
  private pos: Float32Array; private nor: Float32Array;
  constructor(readonly rings: number, readonly segs: number, mat: THREE.Material, readonly caps = true, paint?: (ring: number, a: number) => THREE.Color) {
    const R = rings + (caps ? 4 : 0), n = R * (segs + 1);
    this.pos = new Float32Array(n * 3); this.nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2), idx: number[] = [], col = paint ? new Float32Array(n * 3) : null;
    for (let i = 0; i < R; i++) for (let j = 0; j <= segs; j++) {
      const k = i * (segs + 1) + j;
      uv[k * 2] = (j / segs) * 5; uv[k * 2 + 1] = (i / R) * 6;
      if (col) { const c = paint!(clamp(caps ? i - 2 : i, 0, rings - 1), (j / segs) * Math.PI * 2); col.set([c.r, c.g, c.b], k * 3); }
      if (i < R - 1 && j < segs) idx.push(k, k + 1, k + segs + 1, k + 1, k + segs + 2, k + segs + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }
  update(r: Ring[]) {
    const n = this.rings, m = this.segs + 1;
    let o = 0;
    const emit = (i: number, shrink: number, push: number, capN: number) => {
      const q = r[i];
      tA.subVectors(r[Math.min(n - 1, i + 1)].c, r[Math.max(0, i - 1)].c).normalize();
      tS.copy(q.side ?? Z);
      tF.crossVectors(tS, tA).normalize();
      tS.crossVectors(tA, tF);
      // sklon povrchu podél osy pro správné nasvícení
      const a = r[Math.max(0, i - 1)], b = r[Math.min(n - 1, i + 1)], len = a.c.distanceTo(b.c) || 1;
      const slope = -((b.f + b.b + b.s) - (a.f + a.b + a.s)) / 3 / len;
      for (let j = 0; j < m; j++) {
        const an = (j / this.segs) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an), f = c > 0 ? q.f : q.b;
        tP.copy(q.c).addScaledVector(tF, c * f * shrink).addScaledVector(tS, s * q.s * shrink).addScaledVector(tA, push);
        this.pos[o] = tP.x; this.pos[o + 1] = tP.y; this.pos[o + 2] = tP.z;
        tP.set(0, 0, 0).addScaledVector(tF, c / Math.max(0.2, f)).addScaledVector(tS, s / Math.max(0.2, q.s)).normalize().multiplyScalar(1 - Math.abs(capN)).addScaledVector(tA, capN + slope * (1 - Math.abs(capN))).normalize();
        this.nor[o] = tP.x; this.nor[o + 1] = tP.y; this.nor[o + 2] = tP.z;
        o += 3;
      }
    };
    const cap = (i: number, d: number) => (Math.min(r[i].f + r[i].b, r[i].s * 2) / 2) * 0.62 * d;
    if (this.caps) { emit(0, 0.001, cap(0, -1), -1); emit(0, 0.72, cap(0, -0.7), -0.6); }
    for (let i = 0; i < n; i++) emit(i, 1, 0, 0);
    if (this.caps) { emit(n - 1, 0.72, cap(n - 1, 0.7), 0.6); emit(n - 1, 0.001, cap(n - 1, 1), 1); }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true;
  }
}
const Z = v3(0, 0, 1);

/** Bod na dvoučlánkovém údu (0–1 horní, 1–2 dolní) se zaobleným kloubem. */
function onLimb(a: V, b: V, c: V, t: number, out: V): V {
  const w = 0.2;
  if (t < 1 - w) return out.lerpVectors(a, b, t);
  if (t > 1 + w) return out.lerpVectors(b, c, t - 1);
  const k = (t - 1 + w) / (2 * w);
  const p = tP.lerpVectors(a, b, 1 - w).clone(), q = tF.lerpVectors(b, c, w).clone();
  return out.copy(p).multiplyScalar((1 - k) ** 2).addScaledVector(b, 2 * k * (1 - k)).addScaledVector(q, k * k);
}
type Prof = [number, number, number, number][];
class Limb {
  loft: Loft; private rings: Ring[];
  constructor(private prof: Prof, segs: number, mat: THREE.Material) {
    this.loft = new Loft(prof.length, segs, mat);
    this.rings = prof.map(([, f, b, s]) => ({ c: v3(), f, b, s }));
  }
  set(a: V, b: V, c: V) {
    this.prof.forEach(([t], i) => onLimb(a, b, c, t, this.rings[i].c));
    this.loft.update(this.rings);
  }
}
const ARM: Prof = [[0, 5, 5, 5], [0.18, 5.1, 5.1, 5], [0.4, 4.6, 4.8, 4.5], [0.65, 4.1, 4.3, 4], [0.85, 3.8, 4, 3.8], [1, 3.8, 4.1, 3.7], [1.15, 4, 3.9, 3.8], [1.35, 3.8, 3.6, 3.6], [1.55, 3.3, 3.2, 3.3], [1.74, 2.8, 2.7, 2.9]];
const CUFF: Prof = [[1.52, 3.7, 3.6, 3.7], [1.58, 3.9, 3.8, 3.9], [1.7, 3.3, 3.3, 3.4], [1.78, 3.1, 3, 3.2]];
const LEG: Prof = [[-0.05, 5.6, 5.4, 5], [0.12, 6.7, 6.5, 6], [0.3, 6.9, 6.4, 6.1], [0.5, 6.4, 5.8, 5.6], [0.72, 5.5, 4.9, 4.9], [0.9, 5.2, 4.3, 4.6], [1, 5.1, 4, 4.5], [1.12, 4.5, 4.4, 4.3], [1.3, 3.9, 5.4, 4.3], [1.5, 3.5, 4.8, 3.9], [1.7, 3, 3.6, 3.2]];
const BOOT: Prof = [[1.3, 4.9, 6.3, 5.3], [1.33, 5.1, 6.5, 5.5], [1.42, 4.7, 6, 5], [1.45, 4.2, 5.4, 4.6], [1.62, 3.8, 4.6, 4.1], [1.82, 3.5, 3.8, 3.7], [2, 3.7, 4, 3.8]];

// ── ruce ────────────────────────────────────────────────────────
const cap = (a: V, b: V, r: number) => {
  const d = b.clone().sub(a), g = new THREE.CapsuleGeometry(r, d.length(), 4, 8);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d.clone().normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};
/** Pěst kolem jílce: osa jílce je y, zápěstí přichází z −x. */
const FIST = (() => {
  const p: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1, 14, 12).scale(3, 3.7, 1.7).translate(-1.3, -0.2, 1.7), new THREE.SphereGeometry(1, 12, 10).scale(2.6, 2.5, 2.3).translate(-3.6, -0.4, 0.8)];
  for (let i = 0; i < 4; i++) {
    const y = 2.6 - i * 1.75, r = [0.92, 0.98, 0.95, 0.82][i];
    const pts = [[-0.2, 2.6], [2.1, 2], [2.7, -0.3], [1.1, -2.1], [-0.7, -1.9]].map(([x, z]) => v3(x, y - Math.abs(x) * 0.05, z));
    for (let k = 0; k < 4; k++) p.push(cap(pts[k], pts[k + 1], r));
  }
  p.push(cap(v3(-2.2, 1.4, -0.6), v3(-0.4, 3, -2), 1.15), cap(v3(-0.4, 3, -2), v3(1.8, 3.9, -1.5), 1));
  return mergeGeometries(p)!;
})();
/** Volná ruka: prsty míří do +x, palec dopředu (+y); curl = pokrčení k dlani (−z). */
const hand = (curl: number, fan: number) => {
  const p: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1, 14, 12).scale(3.6, 2.9, 1.5).translate(-1.4, 0, 0), new THREE.SphereGeometry(1, 10, 8).scale(2.3, 2.1, 1.9).translate(-4.2, 0, 0)];
  for (let i = 0; i < 4; i++) {
    const y = 2 - i * 1.35, L = [2.3, 2.7, 2.5, 1.9][i], q = (1.5 - i) * fan, c1 = curl * 0.45, c2 = curl * 1.2, c3 = curl * 1.7;
    const a = v3(1.2, y, 0), d = (c: number) => v3(Math.cos(c) * Math.cos(q), Math.sin(q), -Math.sin(c));
    const b = a.clone().addScaledVector(d(c1), L), c = b.clone().addScaledVector(d(c2), L * 0.75), e = c.clone().addScaledVector(d(c3), L * 0.55);
    p.push(cap(a, b, 0.86), cap(b, c, 0.78), cap(c, e, 0.68));
  }
  const t = v3(-2.4, 2, -0.4), t2 = v3(-0.5, 3.4 + fan * 3, -1.2), t3 = v3(1.5, 3.6 + fan * 6, -1.6 - curl);
  p.push(cap(t, t2, 1.05), cap(t2, t3, 0.88));
  return mergeGeometries(p)!;
};
const RELAXED = hand(0.55, 0.05), SPREAD = hand(0.12, 0.2), HOOK = hand(1.05, 0.03);

// ── meč ─────────────────────────────────────────────────────────
/** Čepel míří do +y, počátek je v přední dlani. Vrací skupinu v herních bodech. */
export function makeSword(blade: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const s = new THREE.Shape(); s.moveTo(-1.9, 4.5); s.lineTo(1.9, 4.5); s.lineTo(1.35, 38); s.lineTo(0, 44.5); s.lineTo(-1.35, 38);
  // čepel s hřbetem uprostřed
  const P = [[-1.9, 4.5, 0], [0, 4.5, 0.62], [1.9, 4.5, 0], [0, 4.5, -0.62], [-1.35, 38, 0], [0, 38, 0.45], [1.35, 38, 0], [0, 38, -0.45], [0, 44.5, 0]];
  const F = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], tri: number[] = [];
  for (const [a, b, c, d] of F) tri.push(...P[a], ...P[b], ...P[c], ...P[a], ...P[c], ...P[d]);
  for (const [a, b] of [[4, 5], [5, 6], [6, 7], [7, 4]]) tri.push(...P[a], ...P[b], ...P[8]);
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); bg.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((tri.length / 3) * 2).fill(0.3), 2)); bg.computeVertexNormals();
  (blade as THREE.MeshStandardMaterial).normalMap = null; (blade as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  const b = new THREE.Mesh(bg, blade);
  const guard = new THREE.Mesh(mergeGeometries([
    new THREE.CapsuleGeometry(0.95, 11, 4, 10).rotateZ(Math.PI / 2).translate(0, 4.4, 0), new THREE.SphereGeometry(1.35, 10, 8).translate(-6.6, 4.4, 0), new THREE.SphereGeometry(1.35, 10, 8).translate(6.6, 4.4, 0), new THREE.SphereGeometry(2, 14, 10).scale(1, 1, 0.7).translate(0, -11.4, 0),
  ])!, gold());
  const gm: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(1.15, 1.05, 14, 10).translate(0, -3, 0)];
  for (let i = 0; i < 7; i++) gm.push(new THREE.TorusGeometry(1.15, 0.2, 5, 12).rotateX(Math.PI / 2 + 0.25).translate(0, -9 + i * 1.9, 0));
  const grip = new THREE.Mesh(mergeGeometries(gm)!, new THREE.MeshStandardMaterial({ color: '#4a2817', roughness: 0.75 }));
  g.add(b, guard, grip);
  for (const m of [b, guard, grip]) m.castShadow = true;
  return g;
}

// ── hlava ───────────────────────────────────────────────────────
const bump = (y: number, z: number, y0: number, z0: number, wy: number, wz: number) => Math.exp(-(((y - y0) / wy) ** 2) - ((z - z0) / wz) ** 2);
/** Vymodelovaný obličej: čelo, oční důlky, nos, lícní kosti, rty, brada. */
export function headGeometry(fem = false): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 64, 52), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const dx = p.getX(i), dy = p.getY(i), dz = p.getZ(i);
    let x = dx * 6.6, y = dy * 8.4, z = dz * 5.7;
    const low = smooth(-dy * 1.15 - 0.05);
    z *= 1 - low * (fem ? 0.44 : 0.34);
    if (dx < 0) { x *= 1.12 - low * 0.42; } else x *= 1 - low * 0.04;
    if (dx > 0.1) {
      const k = smooth((dx - 0.1) * 2.2);
      const az = Math.abs(z);
      x += k * (bump(y, z, -1.9, 0, 1.0, 1.15) * 1.55 + bump(y, z, -0.5, 0, 1.9, 0.85) * 1.05 + bump(y, az, -2.1, 1.05, 0.7, 0.6) * 0.45 // nos
        + bump(y, az, 2.2, 2, 0.8, 1.7) * (fem ? 0.3 : 0.62) - bump(y, az, 0.7, 2.3, 1.05, 1.35) * 1.15 // nadočnice a důlky
        + bump(y, az, -1.3, 3.2, 1.3, 1.1) * 0.55 // lícní kosti
        + bump(y, z, -3.75, 0, 0.42, 1.6) * 0.62 + bump(y, z, -4.65, 0, 0.45, 1.35) * 0.66 - bump(y, z, -4.2, 0, 0.18, 1.7) * 0.35 // rty
        + bump(y, z, -6.8, 0, 1.2, 1.7) * (fem ? 0.6 : 1.1)); // brada
    }
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}
const HEAD = headGeometry(), HEAD_F = headGeometry(true);
const EAR = (() => { const e = (s: number) => new THREE.SphereGeometry(1, 12, 10).scale(1.1, 1.75, 0.55).rotateY(s * 0.4).translate(-0.5, -0.6, s * 5.5); return mergeGeometries([e(1), e(-1)])!; })();

export function makeFace(skin: THREE.Material, hair: string, fem = false) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(fem ? HEAD_F : HEAD, skin), new THREE.Mesh(EAR, skin));
  const white = new THREE.MeshStandardMaterial({ color: '#cfc6ba', roughness: 0.3 }), iris = new THREE.MeshStandardMaterial({ color: fem ? '#2c5f8f' : '#3a2414', roughness: 0.12 });
  const eyes = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.SphereGeometry(1.15, 16, 12).translate(4.42, 0.6, s * 2.25)))!, white);
  const ir = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.SphereGeometry(0.6, 12, 10).scale(0.45, 1, 1).rotateY(-s * 0.12).translate(5.42, 0.6, s * 2.2)))!, iris);
  const lids = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => mergeGeometries([new THREE.SphereGeometry(1.27, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.41).rotateZ(-0.2), new THREE.SphereGeometry(1.25, 18, 10, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38).rotateZ(0.08)])!.translate(4.42, 0.6, s * 2.25)))!, skin);
  const shut = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.SphereGeometry(1.28, 14, 10).translate(4.42, 0.6, s * 2.25)))!, skin); shut.visible = false;
  const brows = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.CapsuleGeometry(fem ? 0.22 : 0.42, 2.1, 3, 6).rotateX(Math.PI / 2 + s * 0.16).translate(5.85, 2.35, s * 2.2)))!, new THREE.MeshStandardMaterial({ color: hair, roughness: 0.9 }));
  const lips = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8).scale(0.42, 0.42, 1.45).translate(5.62, -4.2, 0), new THREE.MeshStandardMaterial({ color: fem ? '#b8403f' : '#9c5546', roughness: 0.55 }));
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8).scale(0.6, 0.9, 1.15).translate(5.6, -4.4, 0), new THREE.MeshStandardMaterial({ color: '#30090a', roughness: 0.6 })); mouth.visible = false;
  g.add(eyes, ir, lids, shut, brows, lips, mouth);
  return { g, shut, mouth, lips, brows };
}
const mat = (color: string, roughness = 0.85, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...o });
const fabric = (color: string) => mat(color, 0.92, { normalMap: cloth().normalMap, normalScale: new THREE.Vector2(0.3, 0.3) });
const hide = (color: string) => mat(color, 0.62, { normalMap: metal().normalMap, roughnessMap: metal().roughnessMap });

function hairMesh(color: string): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 72, 48), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), an = Math.atan2(z, -x), lock = Math.sin(an * 9 + y * 1.4) * 0.26 + Math.sin(an * 23 + y * 2) * 0.13, down = smooth(-y * 1.2 + 0.1);
    let X = x * (7.1 + lock) * (x < 0 ? 1.14 : 1) - down * 0.7, Y = y * 8.9 - down * (0.7 + lock * 2), Z = z * (6.35 + lock);
    // za linií vlasů se plocha zanoří do hlavy, takže okraj zůstane hladký
    const line = 0.9 + clamp(Y - 1, 0, 7) * 0.62 - clamp(-Y - 1, 0, 6) * 0.42 + Math.sin(Y * 2.6) * 0.18 - X, k = 0.7 + 0.3 * smooth(line / 1.1 + 0.5);
    X *= k; Y *= k; Z *= k;
    p.setXYZ(i, X, Y, Z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat(color, 0.6));
}

/** Bota: podrážka je plochá, svršek klenutý. Řezy [x, půlšířka, výška]. */
function shoeGeometry(cuts: [number, number, number][], bottom: number): THREE.BufferGeometry {
  const n = 20, pos: number[] = [], idx: number[] = [], uv: number[] = [];
  const ring = (x: number, w: number, h: number) => { for (let j = 0; j <= n; j++) { const a = (j / n) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a); pos.push(x, q > 0 ? q ** 0.85 * h : -(Math.abs(q) ** 0.35) * Math.abs(bottom), Math.sign(c) * Math.abs(c) ** 0.8 * w); uv.push(x / 6, j / 6); } };
  const [f, l] = [cuts[0], cuts[cuts.length - 1]];
  ring(f[0], 0.01, 0.01); cuts.forEach((c) => ring(...c)); ring(l[0] + 0.05, 0.01, 0.01);
  const R = cuts.length + 2;
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < n; j++) { const k = i * (n + 1) + j; idx.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function hat(): THREE.Group {
  const g = new THREE.Group(), felt = fabric('#5d4427');
  const crown = new THREE.LatheGeometry([[6.9, 0], [6.7, 2.5], [6, 6], [4.4, 8.4], [2.2, 9.1], [0, 8.6]].map(([a, b]) => new THREE.Vector2(a, b)), 32).scale(1.08, 1, 0.95);
  const brim = new THREE.RingGeometry(5, 11.4, 40, 4).rotateX(-Math.PI / 2), p = brim.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z); p.setY(i, (Math.abs(z) / 11) ** 2 * 3.4 - ((r - 5) / 6) * 0.5 * (x > 0 ? 1.6 : 0.2)); if (x > 0) p.setX(i, x * 1.12); }
  brim.computeVertexNormals();
  const bm = felt.clone(); bm.side = THREE.DoubleSide;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(6.85, 7.05, 1.9, 32, 1, true).scale(1.09, 1, 0.96).translate(0, 1.2, 0), fabric('#c02a2e'));
  const f = new THREE.PlaneGeometry(4.2, 17, 6, 16), q = f.attributes.position;
  for (let i = 0; i < q.count; i++) { const u = q.getX(i) / 2.1, t = q.getY(i) / 17 + 0.5, w = Math.sin(Math.PI * (0.1 + t * 0.88)) ** 0.7; q.setXYZ(i, -t * t * 11 - 1 + u * w * 0.8, t * 12.5 + 1 + u * w * 1.7, 5.4 + Math.abs(u) * 0.4 + t * 1.6); }
  f.computeVertexNormals();
  g.add(new THREE.Mesh(crown, felt), new THREE.Mesh(brim, bm), band, new THREE.Mesh(f, mat('#c9c2b2', 0.8, { side: THREE.DoubleSide })));
  g.position.set(-0.7, 3.5, 0); g.rotation.z = 0.05;
  return g;
}
function kettle(look: Look): THREE.Group {
  const g = new THREE.Group(), m = steel(look.metal, 0.5);
  const dome = new THREE.LatheGeometry([[7.3, -1], [7.5, 1], [7, 4.6], [5.2, 8], [2.4, 10.4], [0, 11.6]].map(([a, b]) => new THREE.Vector2(a, b)), 32).scale(1.06, 1, 0.94);
  const neck = new THREE.CylinderGeometry(7.4, 8.6, 7, 28, 1, true, Math.PI * 1.5 - 1.75, 3.5).translate(0, -4, 0);
  const mm = m.clone(); mm.side = THREE.DoubleSide;
  g.add(new THREE.Mesh(dome, m), new THREE.Mesh(neck, mm), new THREE.Mesh(new THREE.BoxGeometry(0.9, 6.4, 1.6).translate(7.7, -2.4, 0), m),
    new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.6, 8, 36).rotateX(Math.PI / 2).scale(1.06, 1, 0.94), gold()));
  g.position.set(-0.4, 2.2, 0);
  return g;
}
function greatHelm(look: Look): THREE.Group {
  const g = new THREE.Group(), m = steel(look.metal, 0.45);
  const body = new THREE.LatheGeometry([[6.6, -9], [7.3, -5], [7.6, 1], [7, 6], [5, 8.6], [0, 9.6]].map(([a, b]) => new THREE.Vector2(a, b)), 32).scale(1.1, 1, 0.92), p = body.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getX(i) > 0) p.setX(i, p.getX(i) * (1 + 0.2 * (1 - Math.abs(p.getZ(i)) / 7.2)));
  body.computeVertexNormals();
  const slit = new THREE.Mesh(new THREE.BoxGeometry(6, 1.3, 11.4).translate(6.4, 1.2, 0), mat('#050406', 1));
  const eyes = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.SphereGeometry(0.62, 8, 6).translate(9.35, 1.2, s * 2.3)))!, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff5a1e').multiplyScalar(3.4) }));
  const holes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) holes.push(new THREE.SphereGeometry(0.4, 6, 5).translate(8.7 - i * 0.35, -2.4 - (i % 2) * 1.5, s * (1.6 + i * 1)));
  const cross = new THREE.Mesh(mergeGeometries([new THREE.BoxGeometry(0.7, 15, 1.2).translate(9, -0.4, 0)])!, gold());
  const plume: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) { const t = i / 8; plume.push(new THREE.SphereGeometry(1, 10, 8).scale(3.1 - t * 1, 3.6 - t * 1.6, 1.5 - t * 0.5).translate(2 - t * 15, 11.2 + Math.sin(t * 2.6) * 3.6 - t * t * 9, 0)); }
  const pm = new THREE.Mesh(mergeGeometries(plume)!, fabric(look.crest!));
  g.add(new THREE.Mesh(body, m), slit, eyes, new THREE.Mesh(mergeGeometries(holes)!, mat('#050406', 1)), cross, pm);
  return g;
}

/** Pás látky (šátek, plášť) nebo stopa čepele; body jsou v souřadnicích světa. */
class Ribbon {
  mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute; private col: THREE.BufferAttribute | null = null;
  constructor(readonly n: number, m: THREE.Material, colors = false) {
    const g = new THREE.BufferGeometry(), idx: number[] = [], uv: number[] = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 6), 3); g.setAttribute('position', this.pos);
    for (let i = 0; i < n; i++) { uv.push(0, i / 3, 1, i / 3); if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (colors) { this.col = new THREE.BufferAttribute(new Float32Array(n * 6), 3); g.setAttribute('color', this.col); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false;
  }
  set(i: number, a: V, b: V, c = 0) {
    this.pos.setXYZ(i * 2, a.x, a.y, a.z); this.pos.setXYZ(i * 2 + 1, b.x, b.y, b.z);
    if (this.col) { this.col.setXYZ(i * 2, 0, 0, 0); this.col.setXYZ(i * 2 + 1, c * 0.75, c * 0.88, c); }
  }
  done(normals = true) { this.pos.needsUpdate = true; if (this.col) this.col.needsUpdate = true; if (normals) this.mesh.geometry.computeVertexNormals(); }
}

/** Natočení postavy k hráči: mírný tříčtvrteční pohled ukáže obličej i hloubku. */
const LEAN_OUT = 0.3;
export const yawOf = (face: number, k = 1) => -lerp(LEAN_OUT * k, Math.PI - LEAN_OUT * k, Math.acos(clamp(face, -1, 1)) / Math.PI);

const TORSO: [number, number, number, number][] = [[-0.34, 6.4, 7.2, 8.2], [0.1, 6.6, 7.4, 8.4], [0.6, 6, 6.4, 7.6], [1, 5.8, 5.6, 7.3], [1.25, 6.9, 6.2, 8.2], [1.5, 7.9, 6.9, 9.4], [1.7, 7.6, 7.2, 10], [1.86, 6.3, 6.6, 9.4], [1.96, 4.6, 5, 6.6], [2.05, 3.5, 3.8, 3.8]];

export class Human {
  root = new THREE.Group();
  private body = new THREE.Group();
  private world = new THREE.Group();
  private look: Look;
  private limbs: Record<'armF' | 'armB' | 'cuffF' | 'cuffB' | 'legF' | 'legB' | 'bootF' | 'bootB', Limb>;
  private torso: Loft; private tr: Ring[];
  private skirt: Loft; private sr: Ring[];
  private belt: Loft; private br: Ring[];
  private neck: Limb;
  private head = new THREE.Group();
  private face: ReturnType<typeof makeFace> | null = null;
  private feet: { g: THREE.Group; toe: THREE.Group }[] = [];
  private hands: THREE.Mesh[] = [];
  private sword: THREE.Group; private blade: THREE.MeshStandardMaterial;
  private chest = new THREE.Group(); private hipG = new THREE.Group();
  private wounds: THREE.Mesh[] = [];
  private pads: THREE.Group[] = []; private knees: THREE.Mesh[] = [];
  private sheath: THREE.Group | null = null; private hilt: THREE.Object3D | null = null;
  private cape: Ribbon; private trail: Ribbon;
  private bottle: THREE.Mesh; private bottleM = mat('#fff', 0.2);
  private flash: THREE.MeshStandardMaterial[] = [];

  constructor(readonly kind: Actor['kind']) {
    const L = (this.look = kind === 'hrac' ? BAJAJA : kind === 'rytir' ? RYTIR : STRAZ);
    const plate = L.head === 'hrnec', hero = kind === 'hrac';
    const sleeve = plate ? steel(L.sleeve, 0.6) : hero ? fabric('#b3aa9a') : mat(L.sleeve, 0.6, { metalness: 0.6, normalMap: cloth().normalMap, normalScale: new THREE.Vector2(1.1, 1.1) });
    const legs = plate ? steel(L.legs, 0.6) : fabric(hero ? '#3d2a20' : L.legs), boots = plate ? steel(L.boots, 0.6) : hide(L.boots), cuff = hero ? hide('#5a3520') : hide(L.cuff);
    const torso = plate ? steel(L.torso, 0.5) : fabric(hero ? '#2f5e3c' : L.torso), skin = mat(L.skin, 0.58), glove = plate ? steel(L.glove, 0.5) : L.glove ? hide(L.glove) : skin;
    const trim = hero || !plate ? gold() : mat(L.trim, 0.6);
    this.limbs = {
      armF: new Limb(ARM, 16, sleeve), armB: new Limb(ARM, 16, sleeve), cuffF: new Limb(CUFF, 16, cuff), cuffB: new Limb(CUFF, 16, cuff),
      legF: new Limb(LEG, 18, legs), legB: new Limb(LEG, 18, legs), bootF: new Limb(BOOT, 18, boots), bootB: new Limb(BOOT, 18, boots),
    };
    for (const l of Object.values(this.limbs)) this.body.add(l.loft.mesh);
    this.torso = new Loft(TORSO.length, 28, torso); this.tr = TORSO.map(([, f, b, s]) => ({ c: v3(), f: b, b: f, s, side: v3(0, 0, 1) }));
    const sk = plate ? fabric('#5e1c22') : torso.clone(); (sk as THREE.MeshStandardMaterial).side = THREE.DoubleSide; if (!plate) (sk as THREE.MeshStandardMaterial).color.multiplyScalar(0.7);
    this.skirt = new Loft(6, 32, sk, false); this.sr = Array.from({ length: 6 }, () => ({ c: v3(), f: 1, b: 1, s: 1 }));
    this.belt = new Loft(3, 28, hide('#2e2019'), false); this.br = Array.from({ length: 3 }, () => ({ c: v3(), f: 1, b: 1, s: 1, side: v3(0, 0, 1) }));
    this.neck = new Limb([[0.2, 3.9, 3.7, 3.8], [0.9, 3.7, 3.3, 3.4], [1.3, 3.8, 3.3, 3.4], [1.8, 3.8, 3.2, 3.4]], 14, plate ? steel(L.metal, 0.5) : skin);
    this.body.add(this.torso.mesh, this.skirt.mesh, this.belt.mesh, this.neck.loft.mesh);
    // hlava
    if (!plate) {
      this.face = makeFace(skin, L.hair); this.head.add(this.face.g, hairMesh(L.hair));
      this.head.add(hero ? hat() : kettle(L));
    } else this.head.add(greatHelm(L));
    this.head.scale.setScalar(0.94);
    this.body.add(this.head);
    // chodidla
    const rear = shoeGeometry([[-4.1, 1.7, 1.2], [-3.7, 2.7, 3], [-2, 3.2, 4.6], [0.5, 3.2, 4.9], [2.6, 3.2, 3.6], [4.8, 3.5, 2.2], [7.4, 3.7, 1.2]], -2.5), front = shoeGeometry([[-0.6, 3.7, 1.95], [1.4, 3.6, 1.6], [3.4, 3, 1.1], [4.8, 2, 0.6], [5.4, 1, 0.2]], -1.8);
    const sole = mat('#1c130d', 0.9), rearS = shoeGeometry([[-4.4, 1.9, 0.1], [-3.7, 3, 0.1], [0, 3.3, 0.1], [4.8, 3.7, 0.1], [7.4, 3.9, 0.1]], -0.8).translate(0, -2, 0), frontS = shoeGeometry([[-0.6, 3.9, 0.1], [1.6, 3.8, 0.1], [3.6, 3.2, 0.1], [5.1, 2.1, 0.1], [5.8, 1, 0.1]], -0.8).translate(0, -1.3, 0);
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group(), toe = new THREE.Group();
      toe.position.set(7.2, -0.7, 0); toe.add(new THREE.Mesh(front, boots), new THREE.Mesh(frontS, sole)); g.add(new THREE.Mesh(rear, boots), new THREE.Mesh(rearS, sole), toe);
      this.body.add(g); this.feet.push({ g, toe });
    }
    for (let i = 0; i < 2; i++) { const h = new THREE.Mesh(RELAXED, glove); this.body.add(h); this.hands.push(h); }
    this.blade = steel('#aeb8c6', 0.36);
    this.sword = makeSword(this.blade); this.body.add(this.sword);
    // ozdoby na hrudi
    if (hero) {
      const b: THREE.BufferGeometry[] = []; for (let i = 0; i < 5; i++) b.push(new THREE.SphereGeometry(0.72, 8, 6).translate(7.6 - Math.abs(i - 2.6) * 0.45, 13.4 - i * 3.9, 0));
      this.chest.add(new THREE.Mesh(mergeGeometries(b)!, trim));
      const lap = new THREE.Mesh(mergeGeometries([-1, 1].map((s) => new THREE.TorusGeometry(9, 0.42, 5, 18, 1.75).rotateY(-Math.PI / 2 + s * 0.42).rotateZ(0.05).translate(-1.4, 6.4, s * 1.6)))!, trim); lap.visible = false;
      this.chest.add(lap);
    } else if (!plate) {
      const e = new THREE.Mesh(mergeGeometries([new THREE.BoxGeometry(0.7, 8, 1.5).translate(8, 7, 0), new THREE.BoxGeometry(0.7, 1.5, 6).translate(8, 8.6, 0)])!, trim); this.chest.add(e);
    } else {
      const e = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20, Math.PI * 0.5, Math.PI).rotateY(Math.PI).scale(9, 11, 10).translate(0.2, 7.5, 0), steel(L.metal, 0.42)); this.chest.add(e);
      this.chest.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 16, 0.9).translate(9, 7.5, 0), mat(L.trim, 0.5)));
    }
    for (const [x, y, z, r] of [[6.8, 9, 3, 2.6], [6.4, 4, -3.4, 2.4], [5.6, 12, 5.6, 2.2], [6, 1.5, 2, 2.5]]) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8).scale(r * 0.62, r * 1.5, r), mat('#6d060b', 0.28)); m.position.set(x, y, z); this.wounds.push(m); this.chest.add(m);
    }
    const buckle = new THREE.Mesh(new THREE.TorusGeometry(2, 0.5, 6, 4).rotateZ(Math.PI / 4).rotateY(Math.PI / 2).translate(6.8, 0, 0), gold()); this.hipG.add(buckle);
    this.body.add(this.chest, this.hipG);
    if (L.metal) for (let i = 0; i < 2; i++) {
      const g = new THREE.Group(), m = steel(L.metal, 0.45);
      for (const [y, r] of [[0.6, 6.4], [-2.4, 5.9], [-5, 5.3]]) { const q = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 9, 0, Math.PI * 2, 0, Math.PI * 0.42), m); q.position.y = y - r * 0.4; g.add(q); }
      this.body.add(g); this.pads.push(g);
      if (plate) { const k = new THREE.Mesh(new THREE.SphereGeometry(5.6, 14, 10).scale(0.8, 1, 0.95), m); this.body.add(k); this.knees.push(k); }
    }
    if (hero) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.CapsuleGeometry(1.7, 33, 4, 10).scale(1.25, 1, 0.7).translate(0, -18, 0), hide('#6b3b2a')), new THREE.Mesh(mergeGeometries([new THREE.CylinderGeometry(2.3, 2.3, 2.4, 12).scale(1.2, 1, 0.8).translate(0, -1, 0), new THREE.CylinderGeometry(2, 1.2, 3.4, 12).scale(1.2, 1, 0.8).translate(0, -35, 0)])!, gold()));
      const h = makeSword(steel('#dfe7f2', 0.4)); h.children[0].visible = false; h.rotation.z = Math.PI; h.position.y = 5; g.add(h);
      this.sheath = g; this.hilt = h; this.body.add(g);
    }
    this.bottle = new THREE.Mesh(new THREE.LatheGeometry([[0, -4], [3.2, -3.4], [3.6, -0.6], [1.4, 2.4], [1.2, 5.4], [0, 5.4]].map(([a, b]) => new THREE.Vector2(a, b)), 16), this.bottleM); this.body.add(this.bottle);
    this.body.scale.setScalar(S);
    const cm = fabric(L.cloth); cm.side = THREE.DoubleSide;
    this.cape = new Ribbon(11, cm); this.cape.mesh.castShadow = this.cape.mesh.receiveShadow = true;
    const kn = new THREE.Mesh(new THREE.TorusGeometry(4.6, 1.9, 10, 22).rotateX(Math.PI / 2).scale(1.05, 0.9, 1.12), cm); kn.position.y = 16.8; kn.name = 'uzel'; this.chest.add(kn);
    this.trail = new Ribbon(20, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), true);
    this.world.add(this.cape.mesh, this.trail.mesh);
    this.root.add(this.body, this.world);
    this.body.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = o.receiveShadow = true; const m = o.material as THREE.MeshStandardMaterial; if (m.isMeshStandardMaterial && !this.flash.includes(m)) this.flash.push(m); } });
  }

  private j: Record<string, V> = {};
  private at(k: string, q: Pt, z: number): V { return (this.j[k] ??= v3()).set(q.x, -q.y, z); }

  update(a: Actor, rig: Rig, k: number) { this.pose(rig.at(k), a, rig); }

  pose(s: Snapshot, a: Actor, rig: Rig) {
    const p = s.pose, J = joints(0, 0, 1, p), at = (n: string, q: Pt, z: number) => this.at(n, q, z);
    const armed = (a.sword && ['draw', 'fight', 'fstep', 'strike', 'block', 'hurt', 'recoil'].includes(a.st) && !(a.st === 'draw' && a.t < 5)) || (a.st === 'drink' && a.aux === 47 && a.t > 20 && a.t < 50);
    const lying = clamp((Math.abs(p.lean) - 0.9) / 0.5), hook = clamp(p.hw);
    const hipF = at('hipF', J.hipF, 4.6), hipB = at('hipB', J.hipB, -4.6);
    const wide = lerp(5.4, 7.4, clamp((44 - p.hipY) / 12)) - (a.st === 'run' ? 2.6 : 0);
    const kF = at('kF', J.kneeF, lerp(4.6, wide, 0.7) + 0.6), kB = at('kB', J.kneeB, -lerp(4.6, wide, 0.7) - 0.6), fF = at('fF', J.footF, wide), fB = at('fB', J.footB, -wide);
    const shF = at('shF', J.shF, 9.6), shB = at('shB', J.shB, -9.6);
    // ruce: na jílci se sbíhají před tělem, volné visí podél boků
    const gr = armed ? p.grip : 0, hzF = lerp(lerp(12, 7, hook), 2.2, armed ? Math.max(gr, 0.55) : 0), hzB = -lerp(lerp(12, 7, hook), 0.8, gr);
    const hF = at('hF', J.handF, hzF), hB = at('hB', J.handB, hzB), eF = at('eF', J.elbF, lerp(13, 11.5, hook)), eB = at('eB', J.elbB, -lerp(13, 11.5, hook));
    const hip = at('hip', J.hip, 0), waist = at('waist', J.waist, 0), neck = at('neck', J.neck, 0), head = at('head', J.head, 0);
    const L = this.limbs;
    L.armF.set(shF, eF, hF); L.cuffF.set(shF, eF, hF); L.armB.set(shB, eB, hB); L.cuffB.set(shB, eB, hB);
    L.legF.set(hipF, kF, fF); L.bootF.set(hipF, kF, fF); L.legB.set(hipB, kB, fB); L.bootB.set(hipB, kB, fB);
    // trup: pánev a ramena se protáčejí proti sobě
    const sHip = tmp1.subVectors(hipF, hipB).normalize(), sSh = tmp2.subVectors(shF, shB).normalize();
    TORSO.forEach(([t], i) => { const r = this.tr[i]; if (t < 1) r.c.lerpVectors(hip, waist, t); else r.c.lerpVectors(waist, neck, (t - 1) * 0.96); r.side!.lerpVectors(sHip, sSh, clamp(t / 1.7)).normalize(); });
    this.torso.update(this.tr);
    this.br.forEach((r, i) => { r.c.lerpVectors(hip, waist, 0.5 + i * 0.16); r.side!.copy(sHip); r.f = 7; r.b = 7.2; r.s = 8.5; });
    this.belt.update(this.br);
    // šos se pokládá přes stehna
    const tFwd = tmp3.lerpVectors(hipF, kF, 0.5), tBk = tmp4.lerpVectors(hipB, kB, 0.5), cx = (tFwd.x + tBk.x) / 2, cy = (tFwd.y + tBk.y) / 2, ext = Math.abs(tFwd.x - tBk.x) / 2;
    this.sr.forEach((r, i) => { const t = i / 5, e = t * (0.6 + 0.4 * t); r.c.set(lerp(lerp(hip.x, waist.x, 0.5), cx, e), lerp(lerp(hip.y, waist.y, 0.5), cy, t), 0); r.f = lerp(6.9, ext + 11, Math.sqrt(e)); r.b = lerp(7.3, ext + 10, Math.sqrt(e)); r.s = lerp(8.8, 14.4, Math.sqrt(e)); });
    this.skirt.update(this.sr);
    const ha = p.lean * 0.55 + p.head * 0.6;
    this.neck.set(neck, tmp5.lerpVectors(neck, head, 0.45), head);
    this.head.position.copy(head); this.head.rotation.set(0, (p.tw * -0.12 + 0.05) * (1 - lying), -ha, 'ZYX');
    const lean = Math.atan2(neck.x - waist.x, neck.y - waist.y);
    this.chest.position.copy(waist); this.chest.rotation.set(0, Math.atan2(sSh.x, sSh.z), -lean, 'ZYX');
    this.hipG.position.lerpVectors(hip, waist, 0.66); this.hipG.rotation.set(0, Math.atan2(sHip.x, sHip.z), -p.lean * 0.6, 'ZYX');
    [[fF, p.fFr], [fB, p.fBr]].forEach(([q, r], i) => { const f = this.feet[i]; f.g.position.copy(q as V); f.g.rotation.set(0, i ? 0.16 : -0.16, -(r as number), 'ZYX'); f.toe.rotation.z = clamp(r as number, 0, 0.9) * 0.85; });
    this.pads.forEach((g, i) => { const sh = i ? shB : shF, el = i ? eB : eF; g.position.copy(sh); g.quaternion.setFromUnitVectors(UP, tmp5.subVectors(sh, el).normalize()); });
    this.knees.forEach((g, i) => { g.position.copy(i ? kB : kF); g.position.x += 1; });

    // meč a prsty
    const ang = p.shF + p.elF + p.sword, dir = tmp5.set(Math.sin(ang), -Math.cos(ang), 0);
    this.sword.visible = armed;
    const showB = armed && gr > 0.55;
    this.fist(this.hands[0], hF, eF, armed || (a.st === 'drink' && a.t >= 20 && a.t < 48) ? dir : null, 1, p.open, hook);
    if (armed) { this.sword.position.copy(hF); this.sword.quaternion.copy(this.hands[0].quaternion); }
    this.fist(this.hands[1], showB ? tmp6.copy(hF).addScaledVector(dir, -6.6) : hB, eB, showB ? dir : null, -1, p.open, hook);
    const bl = clamp(rig.bloody);
    this.blade.color.set('#aeb8c6').lerp(RED, bl * 0.62);
    if (this.sheath) {
      this.sheath.visible = a.sword; this.hilt!.visible = !armed && a.st !== 'dead';
      this.sheath.position.lerpVectors(hip, waist, 0.55); this.sheath.position.z = -9.6; this.sheath.position.x += 1;
      this.sheath.rotation.z = -0.75 - p.lean * 0.6 + (fB.x - fF.x) * 0.004 - lying * Math.sign(p.lean) * 0.35;
    }
    const drinking = a.st === 'drink' && a.t >= 20 && a.t < 48 && a.aux !== 47;
    this.bottle.visible = drinking;
    if (drinking) { this.bottle.position.copy(hF); this.bottle.rotation.z = 1.9; this.bottleM.color.set(a.aux === 43 ? '#e0303e' : a.aux === 38 ? '#3ccf5a' : '#4a6cff'); this.bottleM.emissive.copy(this.bottleM.color).multiplyScalar(0.5); }
    // výraz
    if (this.face) {
      const { hit } = strikeTiming(a.kind), shout = (a.st === 'strike' && a.t > hit - 5 && a.t < hit + 8) || a.st === 'hurt' || (a.st === 'fall' && a.vy > 7);
      this.face.mouth.visible = shout; this.face.lips.visible = !shout;
      this.face.shut.visible = a.st === 'dead' ? a.deadT > 30 : rig.blinking || (a.st === 'hurt' && a.t < 8);
      this.face.brows.position.y = armed ? -0.55 : 0;
    }
    const wn = this.kind === 'hrac' ? Math.min(rig.wounds, a.maxHp - a.hp) : rig.wounds;
    this.wounds.forEach((m, i) => { m.visible = i < wn; });
    const fl = a.hitFlash > 8 ? (a.hitFlash - 8) / 4 : 0;
    for (const m of this.flash) { if (m === this.bottleM) continue; m.emissive.setRGB(fl * 0.5, fl * 0.3, fl * 0.24); }

    // umístění ve světě; do dveří odchází do hloubky
    const wx = s.x * S, wy = -s.y * S;
    let yaw = yawOf(s.face, 1 - hook * 0.75 - lying * 0.4), z = 0;
    if (a.st === 'door') {
      const q = clamp(a.t / 62), tn = smooth(a.t / 16);
      yaw = lerp(yaw, s.face > 0 ? Math.PI / 2 : -Math.PI * 1.5, tn); z = lerp(0, BACK - 0.6, smooth((a.t - 8) / 54)); this.root.visible = q < 0.98;
    } else this.root.visible = true;
    this.body.position.set(wx, wy, z); this.body.rotation.y = yaw;
    // látka: řetízek bodů z animace dostane šířku
    const sx = -Math.sin(-yaw), sz = Math.cos(yaw), capeW = this.look.clothW > 5, n = s.cloth.length;
    for (let i = 0; i < 11; i++) {
      const t = (i / 10) * (n - 1), i0 = Math.min(n - 2, Math.floor(t)), q = s.cloth[i0], r = s.cloth[i0 + 1], u = t - i0;
      const px = lerp(q.x, r.x, u) * S, py = -lerp(q.y, r.y, u) * S, w = (capeW ? lerp(8, 17, Math.sqrt(i / 10)) : lerp(2.6, 3.6, i / 10)) * S;
      const back = (capeW ? 0.075 : 0.05), bx = -Math.cos(yaw) * back, bz = Math.sin(yaw) * back + (capeW ? 0 : -0.02), wv = Math.sin(i * 0.9 + s.x * 0.05) * 0.012 * i * 0.4;
      this.cape.set(i, tmp1.set(px + bx + sx * w + wv, py, z + bz + sz * w), tmp2.set(px + bx - sx * w - wv, py + (i === 10 && !capeW ? -0.05 : 0), z + bz - sz * w));
    }
    this.cape.done();
    const tr = rig.trail; this.trail.mesh.visible = a.st === 'strike' && tr.length > 2;
    if (this.trail.mesh.visible) {
      for (let i = 0; i < 20; i++) { const [h0, t0] = tr[Math.min(i, tr.length - 1)], c = 0.75 * (1 - i / 20) ** 1.6; this.trail.set(i, tmp1.set(lerp(h0.x, t0.x, 0.35) * S, -lerp(h0.y, t0.y, 0.35) * S, 0.06), tmp2.set(t0.x * S, -t0.y * S, 0.06), c); }
      this.trail.done(false);
    }
  }

  /** Natočí ruku: buď sevře jílec, nebo visí volně podle předloktí. */
  private fist(m: THREE.Mesh, at: V, elbow: V, grip: V | null, side: number, open: number, hook: number) {
    m.position.copy(at);
    const fw = bx.subVectors(at, elbow).normalize();
    if (grip) {
      m.geometry = FIST;
      by.copy(grip); fw.addScaledVector(by, -fw.dot(by)); if (fw.lengthSq() < 0.02) fw.set(by.y, -by.x, 0); fw.normalize();
      bz.crossVectors(fw, by);
      m.quaternion.setFromRotationMatrix(M4.makeBasis(fw, by, bz)); m.scale.set(1, 1, side);
    } else {
      m.geometry = hook > 0.5 ? HOOK : open > 0.5 ? SPREAD : RELAXED;
      // palec dopředu, dlaň k tělu; při visu dlaně míří na římsu
      by.copy(hook > 0.5 ? Zs.set(0, 0, -side) : Xs).addScaledVector(fw, -(hook > 0.5 ? Zs : Xs).dot(fw)); if (by.lengthSq() < 0.05) by.set(-fw.y, fw.x, 0); by.normalize();
      bz.crossVectors(fw, by);
      const flip = hook > 0.5 ? (bz.x > 0 ? -1 : 1) : bz.z * side > 0 ? 1 : -1;
      m.quaternion.setFromRotationMatrix(M4.makeBasis(fw, by, bz)); m.scale.set(1, 1, flip);
      m.position.addScaledVector(fw, 1.4);
    }
  }
  dispose() {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.root.removeFromParent();
  }
}
const UP = v3(0, 1, 0), RED = new THREE.Color('#7a0a10'), M4 = new THREE.Matrix4(), Xs = v3(1, 0, 0), Zs = v3();
const bx = v3(), by = v3(), bz = v3(), tmp1 = v3(), tmp2 = v3(), tmp3 = v3(), tmp4 = v3(), tmp5 = v3(), tmp6 = v3();

// ── princezna ───────────────────────────────────────────────────
export class Princess {
  root = new THREE.Group();
  private arm: Limb; private arm2: Limb; private hand: THREE.Mesh; private hand2: THREE.Mesh; private top = new THREE.Group();
  private face: ReturnType<typeof makeFace>;
  constructor() {
    const silk = mat('#6f82d8', 0.42, { side: THREE.DoubleSide }), skin = mat('#f2cdb0', 0.55), hair = mat('#e3b04a', 0.45);
    const dress = new THREE.LatheGeometry([[22, 0], [20.5, 6], [16, 20], [11, 34], [7.4, 44], [6.4, 49]].map(([a, b]) => new THREE.Vector2(a, b)), 48, 0, Math.PI * 2), p = dress.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), y = p.getY(i), k = 1 + Math.sin(Math.atan2(z, x) * 11) * 0.055 * (1 - y / 49); p.setX(i, x * k); p.setZ(i, z * k * 0.86); }
    dress.computeVertexNormals();
    const bust = new THREE.LatheGeometry([[6.4, 49], [6.6, 54], [8, 60], [7.8, 64], [7, 67.5], [3.2, 69.5]].map(([a, b]) => new THREE.Vector2(a, b)), 28).scale(0.85, 1, 1);
    const g = new THREE.Group();
    g.add(new THREE.Mesh(dress, silk), new THREE.Mesh(bust, silk), new THREE.Mesh(new THREE.CylinderGeometry(3, 3.2, 8, 14).translate(0.4, 71, 0), skin), new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.8, 8, 28).rotateX(Math.PI / 2).scale(0.95, 1, 1).translate(0, 49, 0), gold()));
    this.arm = new Limb(ARM.map(([t, a, b, c]) => [t, a * 0.7, b * 0.7, c * 0.7]), 12, silk); this.arm2 = new Limb(ARM.map(([t, a, b, c]) => [t, a * 0.7, b * 0.7, c * 0.7]), 12, silk);
    this.hand = new THREE.Mesh(SPREAD, skin); this.hand2 = new THREE.Mesh(RELAXED, skin); this.hand.scale.setScalar(0.8); this.hand2.scale.setScalar(0.8);
    this.face = makeFace(skin, '#a8782c', true);
    const hg = hairMesh('#e3b04a'); hg.material = hair; hair.side = THREE.DoubleSide;
    const long: THREE.BufferGeometry[] = []; for (let i = 0; i < 9; i++) { const z = (i - 4) * 1.3; long.push(new THREE.CapsuleGeometry(1.7, 24, 4, 8).rotateZ(-0.1 + (i % 2) * 0.05).translate(-6.4 - (4 - Math.abs(i - 4)) * 0.35, -14, z)); }
    const crown = new THREE.CylinderGeometry(5.6, 5.1, 3.6, 20, 1, true), cp = crown.attributes.position; for (let i = 0; i < cp.count; i++) if (cp.getY(i) > 0 && i % 2) cp.setY(i, 4.6);
    const cm = gold(); cm.side = THREE.DoubleSide;
    this.top.add(this.face.g, hg, new THREE.Mesh(mergeGeometries(long)!, hair), new THREE.Mesh(crown.translate(-0.8, 8.6, 0), cm));
    this.top.scale.setScalar(0.84); this.top.position.set(1, 77.5, 0);
    g.add(this.arm.loft.mesh, this.arm2.loft.mesh, this.hand, this.hand2, this.top); g.scale.setScalar(S); this.root.add(g);
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true; });
  }
  update(f: number, free: boolean) {
    const w = free ? Math.sin(f / 9) : 0, set = (l: Limb, h: THREE.Mesh, s: number, e: V, q: V) => { l.set(tmp1.set(0, 64, s * 7), e, q); h.position.copy(q); h.quaternion.setFromUnitVectors(Xs, tmp3.subVectors(q, e).normalize()); };
    if (free) set(this.arm, this.hand, 1, tmp4.set(8, 72, 10), tmp5.set(12 + w * 3, 86, 11 + w));
    else set(this.arm, this.hand, 1, tmp4.set(4, 52, 10), tmp5.set(12, 57, 2.4));
    set(this.arm2, this.hand2, -1, tmp4.set(3, 52, -10), tmp5.set(12, 55, -2));
    this.top.rotation.z = Math.sin(f / 50) * 0.04 - (free ? 0 : 0.18); this.face.shut.visible = f % 190 < 7;
  }
}
