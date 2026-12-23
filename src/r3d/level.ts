// Stavba úrovně ve 3D: zdivo, podlahy, výzdoba a pohyblivé pasti. Mapa a pravidla zůstávají v game.ts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FY, ROOM_W, TH, TW, isItem, type World } from '../game';
import type { Theme } from '../levels';
import { clamp, fbm, hash, lerp, metal, smooth, themeKit, cloth, type Surface } from './textures';
import { makeSword } from './actors';

/** Jeden herní bod v metrech: postava měří zhruba 1,8 m. */
export const S = 0.02;
export const BACK = -1.75;
export const FRONT = 0.85;
const CW = TW * S, CH = TH * S;
const X = (x: number) => x * S, Y = (y: number) => -y * S;

/** Sbírá čtyřúhelníky s barvou vrcholů (zapečené stínění koutů). */
class Mesher {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  /** o = roh, a/b = hrany, na, nb = dělení, shade = světlost 0–1 v bodě, bump = posun po normále */
  quad(o: number[], a: number[], b: number[], n: number[], na: number, nb: number, uv: (p: number[]) => [number, number], shade: (p: number[]) => number, bump?: (p: number[]) => number) {
    const s = this.pos.length / 3;
    for (let j = 0; j <= nb; j++) for (let i = 0; i <= na; i++) {
      const p = [0, 1, 2].map((k) => o[k] + (a[k] * i) / na + (b[k] * j) / nb);
      const t = uv(p), c = shade(p), d = bump ? bump(p) : 0;
      this.pos.push(p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d);
      this.nor.push(...n); this.uv.push(...t); this.col.push(c, c, c);
    }
    // směr obíhání podle normály
    const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
    const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
    for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) {
      const q = s + j * (na + 1) + i, w = q + na + 1;
      if (flip) this.idx.push(q, w, q + 1, q + 1, w, w + 1);
      else this.idx.push(q, q + 1, w, q + 1, w + 1, w);
    }
  }
  build(mat: THREE.Material, normals = false): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    if (normals) g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  }
}

const uvXY = (p: number[]): [number, number] => [p[0] / CH, p[1] / CH];
const uvZY = (p: number[]): [number, number] => [p[2] / CH, p[1] / CH];
const uvXZ = (p: number[]): [number, number] => [p[0] / CH, p[2] / CH];

/** Velké nepravidelné skvrny podle polohy ve světě: zakryjí opakování textury a žhavé žíly pustí jen místy. */
const vary = (m: THREE.MeshStandardMaterial) => {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <project_vertex>', '#include <project_vertex>\nvW=(modelMatrix*vec4(transformed,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vW;
float vh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(vh(i),vh(i+vec2(1,0)),f.x),mix(vh(i+vec2(0,1)),vh(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat big=vn(vW.xy*.55+vW.z*.6)*.6+vn(vW.xy*1.7+vW.z*1.3+9.)*.4;diffuseColor.rgb*=mix(.62,1.22,big);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance*=smoothstep(.5,.72,big);');
  };
  return m;
};
export const surf = (s: Surface, o: THREE.MeshStandardMaterialParameters = {}) =>
  vary(new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap, roughness: 1, metalness: 0, vertexColors: true, ...(s.emissiveMap ? { emissiveMap: s.emissiveMap, emissive: '#ff8a3a', emissiveIntensity: 3 } : {}), ...o }));

export const steel = (color = '#8d95a3', rough = 0.6) => new THREE.MeshStandardMaterial({ color, metalness: 0.9, roughness: rough, roughnessMap: metal().roughnessMap, normalMap: metal().normalMap });
export const gold = () => new THREE.MeshStandardMaterial({ color: '#e0ac45', metalness: 1, roughness: 0.42 });

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

const FLAME_VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const FLAME_FS = `varying vec2 vUv;uniform float t;uniform float s;
float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){vec2 u=vUv;float y=u.y;float w=n(vec2(u.x*3.+s,y*3.-t*2.6))*.6+n(vec2(u.x*7.+s,y*6.-t*4.4))*.4;
float x=(u.x-.5)*2.+(w-.5)*y*1.3;float body=1.-smoothstep(.0,.62*pow(1.-y,.65)+.02,abs(x));
float a=body*smoothstep(0.,.1,y)*smoothstep(1.,.45,y+w*.35);
vec3 c=mix(vec3(1.,.16,.02),vec3(1.,.62,.16),smoothstep(.1,.6,a));c=mix(c,vec3(1.,.93,.65),smoothstep(.55,1.,a*(1.2-y)));
gl_FragColor=vec4(c*3.2*a,a);}`;
export function flame(w: number, h: number, seed: number): THREE.Mesh {
  const m = new THREE.ShaderMaterial({ vertexShader: FLAME_VS, fragmentShader: FLAME_FS, uniforms: { t: { value: 0 }, s: { value: seed } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), m);
}
/** Měkká záře. */
let glowTex: THREE.Texture | null = null;
export function glow(color: string, size: number, power = 1): THREE.Sprite {
  if (!glowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.3, 'rgba(255,255,255,0.32)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(color).multiplyScalar(power), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.setScalar(size);
  return s;
}

export interface Lamp { x: number; y: number; z: number; color: THREE.Color; power: number; seed: number }
type Tick = (w: World, f: number) => void;

export class LevelView {
  root = new THREE.Group();
  lamps: Lamp[] = [];
  private ticks: Tick[] = [];
  private debris: THREE.Object3D[] = [];
  private slabGeo!: THREE.BufferGeometry;
  private wallM: THREE.MeshStandardMaterial;
  private floorM: THREE.MeshStandardMaterial;
  private theme: Theme;
  private trims: THREE.BufferGeometry[] = [];
  private irons: THREE.BufferGeometry[] = [];
  private golds: THREE.BufferGeometry[] = [];

  constructor(w: World, texSize: number) {
    const th = (this.theme = w.def.theme);
    const kit = themeKit(th, texSize);
    this.wallM = surf(kit.wall);
    const backM = surf(kit.back);
    this.floorM = surf(kit.floor);
    const open = (c: number, r: number) => !w.isWall(c, r);
    const wall = new Mesher(), back = new Mesher(), floor = new Mesher();

    // jak hluboko ve zdivu bod leží – vnitřek hradby mizí ve tmě
    const depth = (p: number[]) => {
      const x = p[0] / S, y = -p[1] / S;
      let d = 1e9;
      const c0 = Math.floor(x / TW), r0 = Math.floor(y / TH);
      for (let r = r0 - 1; r <= r0 + 1; r++) for (let c = c0 - 2; c <= c0 + 2; c++) {
        if (!open(c, r)) continue;
        d = Math.min(d, Math.hypot(Math.max(c * TW - x, 0, x - (c + 1) * TW), Math.max(r * TH - y, 0, y - (r + 1) * TH)));
      }
      return lerp(0.72, 0.03, smooth(d / 88));
    };
    // stín v koutech zadní stěny
    const nook = (p: number[]) => {
      const x = p[0] / S, y = -p[1] / S, c = clamp(Math.floor(x / TW), 0, w.w - 1), r = clamp(Math.floor((y - 0.01) / TH), 0, w.h - 1);
      let k = 1;
      const near = (d: number, len: number) => { k *= lerp(0.38, 1, smooth(d / len)); };
      if (w.support(c, r)) near(Math.max(0, FY(r) - y), 34);
      if (w.isWall(c, r - 1) || w.hasFloor(c, r - 1)) near(y - r * TH, 46);
      if (w.isWall(c - 1, r)) near(x - c * TW, 34);
      if (w.isWall(c + 1, r)) near((c + 1) * TW - x, 34);
      return k * 0.92;
    };
    const cave = th === 'sluj';
    const lump = cave ? (p: number[]) => (fbm(mod1(p[0] / 9), mod1(p[1] / 9), 6, 3, 4) - 0.35) * 0.85 : undefined;
    const lumpF = cave ? (p: number[]) => -Math.abs(fbm(mod1(p[0] / 7), mod1(p[1] / 7), 7, 3, 9) - 0.5) * 0.3 : undefined;
    const M = 6;
    for (let r = -3; r < w.h + 3; r++) for (let c = -M; c < w.w + M; c++) {
      const x = c * CW, y = -r * CH;
      const inside = c >= 0 && r >= 0 && c < w.w && r < w.h;
      if (!open(c, r)) {
        let near = false;
        for (let j = -1; j <= 1; j++) for (let i = -2; i <= 2; i++) near ||= open(c + i, r + j);
        wall.quad([x, y - CH, FRONT], [CW, 0, 0], [0, CH, 0], [0, 0, 1], near ? 4 : 1, near ? 8 : 1, uvXY, depth, lumpF);
        const D = FRONT - BACK;
        const inn = (p: number[]) => lerp(0.4, 1, smooth((p[2] - BACK) / 0.9));
        if (open(c - 1, r)) wall.quad([x, y - CH, BACK], [0, 0, D], [0, CH, 0], [-1, 0, 0], 4, 6, uvZY, inn);
        if (open(c + 1, r)) wall.quad([x + CW, y - CH, BACK], [0, 0, D], [0, CH, 0], [1, 0, 0], 4, 6, uvZY, inn);
        if (open(c, r + 1)) wall.quad([x, y - CH, BACK], [CW, 0, 0], [0, 0, D], [0, -1, 0], 2, 4, uvXZ, (p) => inn(p) * 0.7);
        if (open(c, r - 1)) wall.quad([x, y, BACK], [CW, 0, 0], [0, 0, D], [0, 1, 0], 2, 4, uvXZ, inn);
        continue;
      }
      if (!inside) continue;
      if (th !== 'zahrada') back.quad([x, y - CH, BACK], [CW, 0, 0], [0, CH, 0], [0, 0, 1], cave ? 6 : 4, cave ? 12 : 8, uvXY, nook, lump);
      if (w.support(c, r) && !w.loose.has(`${c},${r}`)) this.slab(floor, w, c, r);
    }
    const wm = wall.build(this.wallM, cave), bm = back.build(backM, cave), fm = floor.build(this.floorM);
    this.root.add(wm, fm);
    if (th !== 'zahrada') this.root.add(bm);

    this.slabGeo = (() => {
      const m = new Mesher();
      const y0 = -0.44, D = FRONT + 0.05 - BACK, one = () => 0.85;
      m.quad([0.02, 0, BACK], [CW - 0.04, 0, 0], [0, 0, D], [0, 1, 0], 1, 1, uvXZ, one);
      m.quad([0.02, y0, FRONT + 0.05], [CW - 0.04, 0, 0], [0, -y0, 0], [0, 0, 1], 1, 1, uvXY, one);
      m.quad([0.02, y0, BACK], [CW - 0.04, 0, 0], [0, 0, D], [0, -1, 0], 1, 1, uvXZ, () => 0.4);
      m.quad([0.02, y0, BACK], [0, 0, D], [0, -y0, 0], [-1, 0, 0], 1, 1, uvZY, one);
      m.quad([CW - 0.02, y0, BACK], [0, 0, D], [0, -y0, 0], [1, 0, 0], 1, 1, uvZY, one);
      return m.build(this.floorM).geometry;
    })();

    this.objects(w);
    this.decor(w, depth);
    const add = (list: THREE.BufferGeometry[], mat: THREE.Material) => {
      if (!list.length) return;
      const g = mergeGeometries(list.map((q) => { const n = q.index ? q.toNonIndexed() : q; n.deleteAttribute('color'); return n; }))!;
      const m = new THREE.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      this.root.add(m);
    };
    const trimM = surf(kit.wall, { vertexColors: false, emissiveIntensity: 0 });
    // textura na sloupcích a římsách ve stejném měřítku jako zdivo
    for (let i = 0; i < this.trims.length; i++) {
      const g = this.trims[i].index ? this.trims[i].toNonIndexed() : this.trims[i], p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
      for (let k = 0; k < p.count; k++) {
        const ax = Math.abs(n.getX(k)), ay = Math.abs(n.getY(k)), az = Math.abs(n.getZ(k));
        uv[k * 2] = (ax > az && ax > ay ? p.getZ(k) : p.getX(k)) / CH; uv[k * 2 + 1] = (ay > ax && ay > az ? p.getZ(k) : p.getY(k)) / CH;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); this.trims[i] = g;
    }
    add(this.trims, trimM);
    add(this.irons, steel('#59606d', 0.75));
    add(this.golds, new THREE.MeshStandardMaterial({ color: '#a87c34', metalness: 0.55, roughness: 0.72 }));
  }

  private slab(m: Mesher, w: World, c: number, r: number) {
    const x = c * CW, y = Y(FY(r)), onWall = w.isWall(c, r + 1);
    const h = onWall ? 12 * S : 0.44, z1 = FRONT + 0.06;
    const top = (p: number[]) => lerp(0.42, 1, smooth((p[2] - BACK) / 0.8));
    m.quad([x, y, BACK], [CW, 0, 0], [0, 0, z1 - BACK], [0, 1, 0], 2, 6, uvXZ, top);
    m.quad([x, y - h, z1], [CW, 0, 0], [0, h, 0], [0, 0, 1], 1, 1, uvXY, () => 1);
    const has = (cc: number) => w.support(cc, r) && !w.loose.has(`${cc},${r}`);
    if (!has(c - 1)) m.quad([x, y - h, BACK], [0, 0, z1 - BACK], [0, h, 0], [-1, 0, 0], 3, 1, uvZY, top);
    if (!has(c + 1)) m.quad([x + CW, y - h, BACK], [0, 0, z1 - BACK], [0, h, 0], [1, 0, 0], 3, 1, uvZY, top);
    if (!onWall) m.quad([x, y - h, BACK], [CW, 0, 0], [0, 0, z1 - BACK], [0, -1, 0], 1, 4, uvXZ, (p) => top(p) * 0.45);
    // římsa: světlejší hrana, na které je vidět kraj
    this.trims.push(box(CW, 0.07, 0.07, x + CW / 2, y - 0.035, z1 + 0.02));
  }

  // ── pasti, dveře, předměty ─────────────────────────────────────
  private objects(w: World) {
    const add = (o: THREE.Object3D, x: number, y: number, z = 0) => { o.position.set(x, y, z); this.root.add(o); return o; };
    const cast = <T extends THREE.Object3D>(o: T): T => { o.traverse((q) => { if (q instanceof THREE.Mesh) q.castShadow = q.receiveShadow = true; }); return o; };
    const iron = steel('#6f7785', 0.7), bright = steel('#6d7582', 0.5), brass = gold();
    for (let r = 0; r < w.h; r++) for (let c = 0; c < w.w; c++) {
      const t = w.tile(c, r), k = `${c},${r}`, cx = (c + 0.5) * CW, fy = Y(FY(r));
      const free = w.support(c, r - 1) || w.isWall(c, r - 1) ? CH - 0.44 : CH;
      if (t === 't' || t === 'T') this.torch(cx, fy + 1.5, c * 3.1 + r, w.isWall(c, r) ? 0 : 1);
      if (t === 'w' || t === 'W') this.window(w, cx, fy, c, r);
      if (t === 'P') this.column(cx, fy, free, BACK + 0.42);
      if (t === 'E' && w.door) this.door(cx, fy);
      const g = w.gates.get(k);
      if (g) {
        // mříž stojí šikmo, aby byla z boku dobře čitelná
        const H = CH - 0.36, grp = new THREE.Group(), bars: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 6; i++) { const z = -1.15 + i * 0.4; bars.push(new THREE.CylinderGeometry(0.042, 0.042, H, 8).translate(z, -H / 2, 0), new THREE.ConeGeometry(0.06, 0.18, 8).rotateX(Math.PI).translate(z, -H - 0.04, 0)); }
        for (let j = 0; j < 5; j++) bars.push(box(2.3, 0.06, 0.07, -0.15, -0.25 - j * 0.46, 0));
        const mesh = cast(new THREE.Mesh(mergeGeometries(bars.map((q) => q.toNonIndexed()))!, iron));
        grp.add(mesh); grp.rotation.y = Math.PI / 2 - 0.5;
        add(grp, cx, fy + H, -0.3);
        this.trims.push(box(0.34, 0.3, FRONT - BACK, cx, fy + H + 0.05, (FRONT + BACK) / 2), box(0.3, H, 0.24, cx - 0.42, fy + H / 2, BACK + 0.12), box(0.3, H, 0.24, cx + 0.42, fy + H / 2, BACK + 0.12));
        this.ticks.push((ww) => { const o = ww.gates.get(k)?.open ?? 0; mesh.scale.y = 1 - o * 0.88; });
      }
      const pl = w.plates.get(k);
      if (pl) {
        const col = pl.exit ? '#ffc04a' : '#5fb7ff';
        const m = new THREE.Group();
        const stone = cast(new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.09, 1.5), surf(themeKit(this.theme, 512).floor, { vertexColors: false, color: '#e8e2d4' })));
        const rim = new THREE.MeshStandardMaterial({ color: '#111', emissive: col, emissiveIntensity: 1.6 });
        const ring = new THREE.Mesh(mergeGeometries([box(0.8, 0.02, 0.05, 0, 0.05, 0.66), box(0.8, 0.02, 0.05, 0, 0.05, -0.66), box(0.05, 0.02, 1.37, 0.38, 0.05, 0), box(0.05, 0.02, 1.37, -0.38, 0.05, 0)])!, rim);
        m.add(stone, ring);
        add(m, cx, fy, -0.1);
        this.ticks.push((ww, f) => { const p = ww.plates.get(k)!; m.position.y += (fy + (p.pressed ? -0.02 : 0.045) - m.position.y) * 0.3; rim.emissiveIntensity = p.pressed ? 4 : 1.1 + Math.sin(f / 18) * 0.4; });
      }
      if (w.loose.has(k)) {
        const m = cast(new THREE.Mesh(this.slabGeo, this.cracked()));
        m.castShadow = false;
        add(m, c * CW, fy);
        this.ticks.push((ww, f) => {
          const l = ww.loose.get(k)!;
          m.visible = l.state !== 'gone';
          const sh = l.state === 'shake' ? 1 : (ww.frame + c * 53) % 260 < 10 ? 0.35 : 0;
          m.position.set(c * CW + Math.sin(f * 1.9) * 0.02 * sh, fy - 0.015 + Math.abs(Math.sin(f * 1.3)) * 0.045 * sh, 0);
          m.rotation.z = Math.sin(f * 1.6) * 0.012 * sh;
        });
      }
      if (w.spikes.has(k)) {
        const cones: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
          const h = 0.55 + hash(c * 7 + i, r * 5 + j) * 0.2;
          cones.push(new THREE.ConeGeometry(0.055, h, 7).translate(-0.46 + i * 0.23 + (j % 2) * 0.05, h / 2, -1.2 + j * 0.55));
          this.irons.push(new THREE.CylinderGeometry(0.085, 0.085, 0.02, 10).translate(cx - 0.46 + i * 0.23 + (j % 2) * 0.05, fy + 0.008, -1.2 + j * 0.55));
        }
        const m = cast(new THREE.Mesh(mergeGeometries(cones)!, bright));
        add(m, cx, fy);
        this.ticks.push((ww) => { const e = ww.spikes.get(k)!.ext; m.visible = e > 0.02; m.scale.y = Math.max(0.02, e); });
      }
      const b = w.blades.get(k);
      if (b) {
        // dvě ozubené čelisti v rámu; sevřou se jednou za dvě vteřiny
        const H = CH - 0.4, grp = new THREE.Group();
        const jaw = (up: boolean) => {
          const s = new THREE.Shape(); const n = 6, W = 2.1, h = H * 0.52;
          s.moveTo(-W / 2, 0); s.lineTo(W / 2, 0);
          for (let i = 0; i < n; i++) { const x1 = W / 2 - (i * W) / n; s.lineTo(x1, h - 0.24); s.lineTo(x1 - W / n / 2, h); }
          s.lineTo(-W / 2, h - 0.24);
          const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
          const m = cast(new THREE.Mesh(g, bright));
          if (up) m.rotation.z = Math.PI;
          return m;
        };
        const lo = jaw(false), hi = jaw(true);
        grp.add(lo, hi); grp.rotation.y = Math.PI / 2 - 0.42;
        add(grp, cx, fy, -0.35);
        this.irons.push(box(0.3, H + 0.1, 0.16, cx, fy + H / 2, BACK + 0.1), box(0.34, 0.16, 2.4, cx, fy + H, -0.45), box(0.34, 0.03, 2.4, cx, fy + 0.012, -0.45));
        this.ticks.push((ww, f) => {
          const ph = (f + b.phase) % 120;
          const cl = ph < 10 ? 1 : ph < 34 ? 1 - smooth((ph - 10) / 24) : ph > 112 ? ((ph - 112) / 8) ** 3 : 0;
          lo.scale.y = Math.max(0.02, cl); hi.scale.y = 0.16 + 0.84 * cl; hi.position.y = H; // zajíždí do kamene, ne skrz něj
          lo.visible = cl > 0.01;
          void ww;
        });
      }
      if (isItem(t)) this.item(t, cx, fy, c, r);
    }
  }
  private crackM: THREE.MeshStandardMaterial | null = null;
  private cracked() { return (this.crackM ??= Object.assign(this.floorM.clone(), { color: new THREE.Color('#b59a84') })); }

  private item(t: string, cx: number, fy: number, c: number, r: number) {
    const g = new THREE.Group();
    g.position.set(cx, fy, 0);
    if (t === '/') {
      const s = makeSword(steel('#e4ebf5', 0.3));
      s.scale.setScalar(S * 1.25); s.rotation.z = Math.PI - 0.22; s.position.y = 0.92;
      g.add(s, glow('#9fc4ff', 1.5, 0.5));
      g.children[1].position.y = 0.5;
    } else {
      const col = t === '+' ? '#ff3044' : t === '&' ? '#38e06a' : '#4a7bff', big = t === '&' ? 1.3 : 1;
      const prof = [[0, 0], [0.12, 0], [0.16, 0.05], [0.16, 0.14], [0.06, 0.25], [0.05, 0.34], [0.07, 0.36]].map(([a, b]) => new THREE.Vector2(a * big, b * big));
      const glass = new THREE.Mesh(new THREE.LatheGeometry(prof, 20), new THREE.MeshStandardMaterial({ color: '#dfeaff', transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.1 }));
      const liq = new THREE.Mesh(new THREE.SphereGeometry(0.128 * big, 18, 12).scale(1, 0.8, 1).translate(0, 0.105 * big, 0), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.5, roughness: 0.2 }));
      const cork = new THREE.Mesh(new THREE.CylinderGeometry(0.045 * big, 0.04 * big, 0.08 * big, 10).translate(0, 0.38 * big, 0), new THREE.MeshStandardMaterial({ color: '#8a6238', roughness: 0.9 }));
      liq.castShadow = true;
      const gl = glow(col, 1.1 * big, 0.6); gl.position.y = 0.15;
      g.add(liq, glass, cork, gl);
    }
    this.root.add(g);
    this.ticks.push((w, f) => { g.visible = w.tile(c, r) === t; const s = g.children[g.children.length - 1]; s.scale.setScalar((t === '/' ? 1.5 : 1.1) * (1 + Math.sin(f / 22 + c) * 0.12)); });
  }

  private door(cx: number, fy: number) {
    const wd = 1.02, h = 1.95, z = BACK;
    const arch = (ww: number, hh: number) => { const s = new THREE.Shape(); s.moveTo(-ww / 2, 0); s.lineTo(ww / 2, 0); s.lineTo(ww / 2, hh - ww / 2); s.absarc(0, hh - ww / 2, ww / 2, 0, Math.PI); s.lineTo(-ww / 2, 0); return s; };
    const frame = arch(wd + 0.36, h + 0.18); frame.holes.push(arch(wd, h));
    this.trims.push(new THREE.ExtrudeGeometry(frame, { depth: 0.24, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }).translate(cx, fy, z));
    const light = new THREE.MeshBasicMaterial({ color: '#ffd890' });
    const pane = new THREE.Mesh(new THREE.ShapeGeometry(arch(wd, h)), light);
    pane.position.set(cx, fy, z + 0.02);
    const wood = new THREE.MeshStandardMaterial({ color: '#6a4527', roughness: 0.75, roughnessMap: metal().roughnessMap, normalMap: metal().normalMap });
    const leaf = new THREE.Mesh(new THREE.ExtrudeGeometry(arch(wd, h), { depth: 0.06, bevelEnabled: false }).translate(0, -h, 0), wood);
    const bands = new THREE.Mesh(mergeGeometries([0.3, 0.8, 1.3].map((q) => box(wd, 0.09, 0.04, 0, q - h, 0.08)))!, steel('#4f5663', 0.7));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.018, 8, 18).translate(0.28, 0.95 - h, 0.12), gold());
    const g = new THREE.Group(); g.add(leaf, bands, ring); g.position.set(cx, fy + h, z + 0.05);
    const gl = glow('#ffc56a', 4, 0.8); gl.position.set(cx, fy + 1, z + 0.5);
    this.root.add(pane, g, gl);
    const lamp: Lamp = { x: cx, y: fy + 1.1, z: z + 0.9, color: new THREE.Color('#ffc878'), power: 0, seed: 3 };
    this.lamps.push(lamp);
    this.ticks.push((w) => { const o = w.door?.open ?? 0; g.scale.y = 1 - o * 0.96; light.color.set('#ffd890').multiplyScalar(0.05 + o * 2.4); gl.material.opacity = o; lamp.power = o * 1.5; });
  }

  private torch(x: number, y: number, seed: number, _k: number) {
    const z = BACK + 0.3;
    if (this.theme === 'zahrada') {
      this.irons.push(new THREE.CylinderGeometry(0.03, 0.04, 1.5, 8).translate(x, y - 0.75, z));
    }
    this.irons.push(new THREE.CylinderGeometry(0.1, 0.055, 0.2, 10, 1, true).translate(x, y, z), new THREE.TorusGeometry(0.1, 0.016, 6, 16).rotateX(Math.PI / 2).translate(x, y + 0.1, z), new THREE.CylinderGeometry(0.03, 0.022, 0.5, 8).rotateX(0.35).translate(x, y - 0.26, z - 0.08), box(0.13, 0.32, 0.05, x, y - 0.36, BACK + 0.03), box(0.04, 0.04, 0.24, x, y - 0.4, BACK + 0.12));
    const f = flame(0.46, 0.72, seed); f.position.set(x, y + 0.02, z + 0.02);
    const g = glow('#ff9a3c', 1.9, 0.5); g.position.set(x, y + 0.24, z + 0.05);
    this.root.add(f, g);
    this.lamps.push({ x, y: y + 0.3, z: z + 0.45, color: new THREE.Color(this.theme === 'sluj' ? '#ff7a34' : '#ff9d4d'), power: 1, seed });
    this.ticks.push((_w, t) => { (f.material as THREE.ShaderMaterial).uniforms.t.value = t / 60 + seed; });
  }

  private window(w: World, x: number, fy: number, c: number, r: number) {
    if (this.theme === 'zahrada') {
      // lucerna na sloupku
      let gr = r; while (gr < w.h - 1 && !w.support(c, gr)) gr++;
      const gy = Y(FY(gr)), top = fy + 1.65, z = BACK + 0.55;
      this.irons.push(new THREE.CylinderGeometry(0.035, 0.05, top - gy, 10).translate(x, (top + gy) / 2, z), new THREE.CylinderGeometry(0.1, 0.14, 0.1, 10).translate(x, gy + 0.05, z), new THREE.ConeGeometry(0.2, 0.16, 6).translate(x, top + 0.42, z), box(0.26, 0.04, 0.26, x, top, z));
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) this.irons.push(box(0.018, 0.34, 0.018, x + a * 0.11, top + 0.18, z + b * 0.11));
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10).scale(1, 1.4, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd28a').multiplyScalar(3) }));
      core.position.set(x, top + 0.17, z);
      const g = glow('#ffbf6a', 2.2, 0.5); g.position.copy(core.position);
      this.root.add(core, g);
      this.lamps.push({ x, y: top + 0.2, z: z + 0.35, color: new THREE.Color('#ffb868'), power: 0.85, seed: c });
      return;
    }
    // vysoké okno s měsíčním svitem a pruhem světla v prachu
    const W = 0.72, H = 1.35, y = fy + 0.85;
    const arch = (ww: number, hh: number) => { const s = new THREE.Shape(); s.moveTo(-ww / 2, 0); s.lineTo(ww / 2, 0); s.lineTo(ww / 2, hh - ww / 2); s.quadraticCurveTo(ww / 2, hh - ww * 0.1, 0, hh); s.quadraticCurveTo(-ww / 2, hh - ww * 0.1, -ww / 2, hh - ww / 2); s.lineTo(-ww / 2, 0); return s; };
    const fr = arch(W + 0.24, H + 0.16); fr.holes.push(arch(W, H));
    this.trims.push(new THREE.ExtrudeGeometry(fr, { depth: 0.16, bevelEnabled: false }).translate(x, y, BACK), box(W + 0.4, 0.09, 0.28, x, y - 0.03, BACK + 0.12));
    const pane = new THREE.Mesh(new THREE.ShapeGeometry(arch(W, H)), new THREE.MeshBasicMaterial({ color: new THREE.Color('#7fa8e8').multiplyScalar(1.15) }));
    pane.position.set(x, y, BACK + 0.02);
    this.root.add(pane);
    for (const i of [-0.12, 0.12]) this.irons.push(box(0.022, H - 0.1, 0.03, x + i, y + H / 2 - 0.05, BACK + 0.06));
    for (const j of [0.35, 0.7, 1.0]) this.irons.push(box(W, 0.022, 0.03, x, y + j, BACK + 0.06));
    const beam = new THREE.BufferGeometry();
    const top = [[-W / 2, y + H - 0.2, BACK + 0.1], [W / 2, y + H - 0.2, BACK + 0.1]], lo = fy + 0.02;
    beam.setAttribute('position', new THREE.Float32BufferAttribute([x + top[0][0], top[0][1], top[0][2], x + top[1][0], top[1][1], top[1][2], x + 0.2, lo, 0.7, x + 1.9, lo, 0.7], 3));
    beam.setAttribute('color', new THREE.Float32BufferAttribute([0.22, 0.32, 0.55, 0.22, 0.32, 0.55, 0, 0, 0, 0, 0, 0], 3));
    beam.setIndex([0, 2, 1, 1, 2, 3]);
    this.root.add(new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })));
    this.lamps.push({ x: x + 0.4, y: y + 0.6, z: BACK + 1.1, color: new THREE.Color('#7fa6ff'), power: 0.75, seed: -1 });
  }

  private column(x: number, fy: number, h: number, z: number) {
    const p = [[0.3, 0], [0.3, 0.12], [0.22, 0.2], [0.19, 0.3], [0.17, h * 0.5], [0.18, h - 0.34], [0.23, h - 0.24], [0.31, h - 0.14], [0.31, h]].map(([a, b]) => new THREE.Vector2(a, b));
    this.trims.push(new THREE.LatheGeometry(p, 20).translate(x, fy, z));
  }

  // ── výzdoba ────────────────────────────────────────────────────
  private decor(w: World, _d: unknown) {
    const th = this.theme;
    if (th === 'zahrada') { this.garden(w); return; }
    const banners: THREE.BufferGeometry[] = [];
    for (let r = 0; r < w.h; r++) for (let c = 0; c < w.w; c++) {
      if (w.isWall(c, r)) continue;
      const cx = (c + 0.5) * CW, x0 = c * CW, fy = Y(FY(r)), ceil = -r * CH, h = hash(c * 3 + 1, r * 5 + 2), t = w.tile(c, r);
      const roof = w.isWall(c, r - 1) || w.hasFloor(c, r - 1), stand = w.support(c, r);
      const plain = t === '_' || t === ' ' || t === 'P';
      if (th === 'sluj') {
        if (roof) for (let i = 0; i < 3; i++) if (hash(c * 9 + i, r + 4) > 0.45) {
          const L = 0.2 + hash(c + i * 5, r * 3) * 0.55, z = BACK + 0.2 + hash(i, c + r) * 0.8;
          this.trims.push(new THREE.ConeGeometry(0.07 + L * 0.12, L, 7).rotateX(Math.PI).translate(x0 + 0.2 + i * 0.42, ceil - (w.hasFloor(c, r - 1) && !w.isWall(c, r - 1) ? 0.2 : 0) - L / 2, z));
        }
        if (stand && h > 0.6) for (let i = 0; i < 2; i++) { const L = 0.18 + hash(c, i + r) * 0.4; this.trims.push(new THREE.ConeGeometry(0.08 + L * 0.15, L, 6).translate(x0 + 0.3 + i * 0.5, fy + L / 2, BACK + 0.3)); }
        continue;
      }
      // pilíře v rytmu místnosti a trámy pod stropem
      if (c % 5 === 0 && !w.isWall(c - 1, r) && !'twTWE'.includes(t) && !'twTWE'.includes(w.tile(c - 1, r))) {
        const bot = stand || w.support(c - 1, r) ? fy : ceil - CH;
        this.trims.push(box(0.34, ceil - bot, 0.2, x0, (ceil + bot) / 2, BACK + 0.1), box(0.46, 0.16, 0.3, x0, bot + 0.08, BACK + 0.14), box(0.46, 0.14, 0.32, x0, ceil - 0.3, BACK + 0.15));
      }
      if (roof && plain && th === 'palac') this.golds.push(box(CW, 0.035, 0.05, cx, ceil - 0.42 + (w.isWall(c, r - 1) ? 0.2 : 0), BACK + 0.04));
      if (!plain || !roof) continue;
      if (th === 'palac' && h > 0.62 && c % 5 !== 0) {
        banners.push(...this.banner(cx, ceil - 0.5, c));
        this.golds.push(new THREE.CylinderGeometry(0.02, 0.02, 0.76, 8).rotateZ(Math.PI / 2).translate(cx, ceil - 0.49, BACK + 0.1));
      } else if (th === 'sklep' && h > 0.72) {
        // řetěz s okovem
        const n = 5 + Math.floor(h * 6);
        for (let i = 0; i < n; i++) this.irons.push(new THREE.TorusGeometry(0.042, 0.011, 5, 10).scale(0.7, 1.2, 1).rotateY(i % 2 ? Math.PI / 2 : 0).translate(cx + 0.2, ceil - 0.5 - i * 0.085, BACK + 0.12));
        this.irons.push(new THREE.TorusGeometry(0.085, 0.018, 6, 14).translate(cx + 0.2, ceil - 0.56 - n * 0.085, BACK + 0.12));
      }
      if (stand && h < 0.16 && c % 5 !== 0) {
        // sud nebo bedna u zdi
        if (th === 'sklep') this.barrel(cx, fy, h);
        else this.golds.push(new THREE.LatheGeometry([[0, 0], [0.14, 0], [0.1, 0.05], [0.22, 0.3], [0.2, 0.48], [0.11, 0.58], [0.15, 0.66]].map(([a, b]) => new THREE.Vector2(a, b)), 18).translate(cx, fy, BACK + 0.36));
      }
    }
    if (banners.length) {
      const m = new THREE.Mesh(mergeGeometries(banners)!, new THREE.MeshStandardMaterial({ color: '#a3242e', roughness: 0.9, normalMap: cloth().normalMap, side: THREE.DoubleSide }));
      m.castShadow = m.receiveShadow = true;
      this.root.add(m);
    }
  }
  private woods: THREE.Mesh[] = [];
  private barrel(x: number, fy: number, h: number) {
    const p = [[0, 0], [0.2, 0], [0.27, 0.32], [0.2, 0.64], [0, 0.64]].map(([a, b]) => new THREE.Vector2(a, b));
    const m = new THREE.Mesh(new THREE.LatheGeometry(p, 18), new THREE.MeshStandardMaterial({ color: '#7a5030', roughness: 0.8, normalMap: metal().normalMap }));
    m.position.set(x + h, fy, BACK + 0.36); m.castShadow = m.receiveShadow = true;
    this.woods.push(m); this.root.add(m);
    for (const y of [0.12, 0.52]) this.irons.push(new THREE.TorusGeometry(0.236, 0.016, 6, 22).rotateX(Math.PI / 2).translate(x + h, fy + y, BACK + 0.36));
  }
  private banner(x: number, y: number, seed: number) {
    const g = new THREE.PlaneGeometry(0.62, 1.25, 6, 12), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = 0.5 - p.getY(i) / 1.25;
      p.setZ(i, Math.sin(u * 14 + seed) * 0.035 * v);
      if (v > 0.99) p.setY(i, p.getY(i) + Math.abs(u) * 0.7 - 0.2);
    }
    g.computeVertexNormals();
    this.golds.push(new THREE.TorusGeometry(0.13, 0.014, 4, 20).translate(x, y - 0.55, BACK + 0.14), new THREE.OctahedronGeometry(0.07).scale(1, 1.4, 0.3).translate(x, y - 0.55, BACK + 0.14));
    return [g.translate(x, y - 0.62, BACK + 0.1)];
  }

  private garden(w: World) {
    const W = w.w * CW, H = w.h * CH;
    // obloha s měsícem a hvězdami
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(260, 130), new THREE.ShaderMaterial({ fog: false, depthWrite: false, vertexShader: FLAME_VS, fragmentShader: `varying vec2 vUv;
      float h(vec2 p){return fract(sin(dot(p,vec2(12.98,78.2)))*43758.5);}
      void main(){vec2 u=vUv;vec3 c=mix(vec3(.10,.16,.30),vec3(.008,.014,.05),smoothstep(.38,.8,u.y));c+=vec3(.20,.13,.10)*exp(-pow((u.y-.42)*13.,2.));
      vec2 g=floor(u*vec2(420.,210.));float s=step(.9965,h(g));vec2 f=fract(u*vec2(420.,210.))-.5;c+=s*smoothstep(.3,0.,length(f))*vec3(.9,.95,1.2)*(.4+h(g+3.))*smoothstep(.45,.6,u.y);
      vec2 m=(u-vec2(.55,.635))*vec2(2.,1.);float d=length(m);c+=vec3(1.5,1.55,1.4)*smoothstep(.019,.0178,d)*(.82+.18*h(floor(m*700.)));c+=vec3(.22,.28,.42)*exp(-d*13.);
      gl_FragColor=vec4(c,1.);}` }));
    sky.position.set(W / 2, -H / 2 + 6, -70);
    this.root.add(sky);
    const layer = (z: number, color: string, fn: (x: number) => number) => {
      const s = new THREE.Shape(), x0 = -50, x1 = W + 50;
      s.moveTo(x0, -60); for (let x = x0; x <= x1; x += 0.6) s.lineTo(x, fn(x)); s.lineTo(x1, -60);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color, fog: false }));
      m.position.set(0, -H + 1.5, z); this.root.add(m);
    };
    layer(-48, '#101a35', (x) => 9 + Math.sin(x * 0.07) * 4 + Math.sin(x * 0.19) * 1.6);
    layer(-34, '#0b1328', (x) => 5.5 + Math.sin(x * 0.11 + 2) * 2.4 + Math.sin(x * 0.31) * 0.8);
    layer(-16, '#070e1a', (x) => 3 + Math.sin(x * 0.3) * 0.8 + Math.abs(Math.sin(x * 1.9)) * 0.7 + Math.abs(Math.sin(x * 4.3)) * 0.25);
    // vzdálený hrad
    const cs: THREE.BufferGeometry[] = [], lit: THREE.BufferGeometry[] = [];
    for (const [x, wd, h] of [[0, 3, 7], [3.4, 1.8, 10.5], [6, 4, 6], [9, 2, 9], [-3, 1.7, 8.4]]) {
      cs.push(box(wd, h, 1, x, h / 2, 0), new THREE.ConeGeometry(wd * 0.72, wd * 1.35, 4).rotateY(Math.PI / 4).translate(x, h + wd * 0.67, 0));
      for (let i = 0; i < 3; i++) lit.push(box(0.16, 0.34, 0.1, x + (hash(x + 9, i) - 0.5) * wd * 0.6, h * (0.45 + i * 0.17), 0.52));
    }
    const castle = new THREE.Group();
    castle.add(new THREE.Mesh(mergeGeometries(cs.map((q) => q.toNonIndexed()))!, new THREE.MeshBasicMaterial({ color: '#0c142c', fog: false })), new THREE.Mesh(mergeGeometries(lit)!, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc36a').multiplyScalar(2), fog: false })));
    castle.position.set(W * 0.42, -H + 8, -40); this.root.add(castle);
    // stromy, keře a břečťan
    const leaf = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, side: THREE.DoubleSide, vertexColors: false });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.085, 0, 0.042, -0.01, 0.02, 0, 0.095, 0, 0, -0.085, 0, 0, 0.095, 0, -0.042, -0.01, 0.02], 3)); lg.computeVertexNormals();
    const cores: THREE.BufferGeometry[] = [];
    const pts: [number, number, number, number, number][] = [];
    const blob = (x: number, y: number, z: number, r: number, n: number, seed: number, sq = 0.75) => {
      cores.push(new THREE.IcosahedronGeometry(r * 0.84, 2).scale(1, sq, 1).translate(x, y, z));
      n = Math.round(n * 2.6);
      for (let i = 0; i < n; i++) {
        const a = hash(i, seed) * 6.283, u = hash(i + 7, seed + 3) * 2 - 1, q = Math.sqrt(1 - u * u), rr = r * (0.72 + hash(i, seed + 9) * 0.34);
        pts.push([x + Math.cos(a) * q * rr, y + u * rr * sq, z + Math.sin(a) * q * rr, hash(i + 2, seed + 5), 0.8 + r * 0.5]);
      }
    };
    const trunk = new THREE.MeshStandardMaterial({ color: '#4a3a2c', roughness: 0.95, normalMap: metal().normalMap }), trunks: THREE.BufferGeometry[] = [];
    const base = -H + 0.9;
    for (let i = 0; i < w.w / 3; i++) {
      const x = i * 3 * CW + hash(i, 4) * 2.4, z = -3.4 - hash(i, 8) * 3.4, h = 3.4 + hash(i, 6) * 3 + (H - 7.6) * 0.5;
      trunks.push(new THREE.CylinderGeometry(0.09, 0.22, h, 9).translate(x, base + h / 2, z));
      for (let k = 0; k < 5; k++) blob(x + (hash(k, i) - 0.5) * 2, base + h - 0.3 + (hash(k + 5, i) - 0.4) * 1.5, z + (hash(k, i + 40) - 0.5) * 1.3, 0.75 + hash(i, k) * 0.45, 210, i * 13 + k);
    }
    for (let r = 0; r < w.h; r++) for (let c = 0; c < w.w; c++) {
      if (w.isWall(c, r)) {
        if (!w.isWall(c, r + 1) || !w.isWall(c, r - 1) || !w.isWall(c - 1, r) || !w.isWall(c + 1, r)) {
          // břečťan po zdi
          const x = c * CW, y = -r * CH;
          for (let i = 0; i < 110; i++) { const u = hash(i, c * 7 + r), v = hash(i + 3, c + r * 11) ** 1.6; pts.push([x + u * CW, y - v * CH * 0.8, FRONT + 0.03 + hash(i, 5) * 0.05, hash(i, c), 0.85]); }
        }
        continue;
      }
      if (!w.support(c, r)) continue;
      const cx = (c + 0.5) * CW, fy = Y(FY(r)), h = hash(c * 5, r * 3 + 1);
      if (h > 0.35) blob(cx, fy + 0.2, BACK + 0.15, 0.42 + h * 0.2, 120, c * 17 + r);
      for (let i = 0; i < 34; i++) pts.push([c * CW + hash(i, c + 50) * CW, fy - 0.05 - hash(i + 1, c + r) ** 2 * 0.6, FRONT + 0.11, hash(i, r), 0.8]);
    }
    // živý plot za cestou
    for (let i = 0; i < w.w * 1.4; i++) blob(i * CW / 1.4, base + 0.3, -2.6, 0.72, 110, i + 900, 0.9);
    const im = new THREE.InstancedMesh(lg, leaf, pts.length), o = new THREE.Object3D(), col = new THREE.Color();
    pts.forEach(([x, y, z, q, sc], i) => {
      o.position.set(x, y, z); o.rotation.set(q * 9, q * 23, q * 41); o.scale.setScalar(sc); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      const back = z < -2.2 ? 0.55 : 1;
      im.setColorAt(i, col.setHSL(0.25 + q * 0.09, 0.5, (0.07 + q * q * 0.16) * back));
    });
    im.frustumCulled = false; im.receiveShadow = true;
    this.root.add(im);
    const tm = new THREE.Mesh(mergeGeometries(trunks)!, trunk); this.root.add(tm);
    const cm = new THREE.Mesh(mergeGeometries(cores)!, new THREE.MeshStandardMaterial({ color: '#1a3519', roughness: 1 })); cm.receiveShadow = true; this.root.add(cm);
    // růže
    const roses = pts.filter((p, i) => i % 83 === 0 && p[2] > -2);
    const rm = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.055, 1), new THREE.MeshStandardMaterial({ color: '#d8384e', roughness: 0.7 }), Math.max(1, roses.length));
    roses.forEach(([x, y, z], i) => { o.position.set(x, y, z + 0.06); o.rotation.set(0, 0, 0); o.scale.setScalar(1); o.updateMatrix(); rm.setMatrixAt(i, o.matrix); });
    rm.count = roses.length; rm.frustumCulled = false;
    this.root.add(rm);
    // nosníky pod visutými cestami
    for (let r = 0; r < w.h; r++) for (let c = 0; c < w.w; c++) if (w.support(c, r) && !w.isWall(c, r + 1) && r + 1 < w.h && (c % 3 === 0) && !w.loose.has(`${c},${r}`)) {
      let q = r + 1; while (q < w.h && !w.support(c, q) && !w.isWall(c, q)) q++;
      const y1 = Y(FY(r)) - 0.44, y0 = q < w.h ? (w.isWall(c, q) ? -q * CH : Y(FY(q))) : -H - 3;
      this.trims.push(box(0.42, y1 - y0, 0.42, (c + 0.5) * CW, (y0 + y1) / 2, BACK + 0.3), box(0.62, 0.16, 0.62, (c + 0.5) * CW, y1 - 0.08, BACK + 0.36));
    }
  }

  // ── každý snímek ───────────────────────────────────────────────
  private rubble = new Map<string, THREE.Mesh>();
  /** Nový pokus ve stejné úrovni: pasti se řídí světem, jen suť se uklidí. */
  reset() { for (const m of this.rubble.values()) m.removeFromParent(); this.rubble.clear(); }
  update(w: World, f: number) {
    for (const t of this.ticks) t(w, f);
    // padající dlaždice
    w.debris.forEach((d, i) => {
      if (!this.debris[i]) { const m = new THREE.Mesh(this.slabGeo, this.cracked()); m.castShadow = true; this.debris[i] = m; this.root.add(m); }
      const m = this.debris[i]; m.visible = true; m.position.set(d.c * CW, Y(d.y), 0); m.rotation.z = (d.y - FY(d.fromRow)) * 0.0006;
    });
    for (let i = w.debris.length; i < this.debris.length; i++) this.debris[i].visible = false;
    for (const k of w.rubble) {
      if (this.rubble.has(k)) continue;
      const [c, r] = k.split(',').map(Number), gs: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 9; i++) { const s = 0.07 + hash(i, c) * 0.13; gs.push(new THREE.DodecahedronGeometry(s).rotateX(i).rotateY(i * 2).translate((c + 0.12 + hash(i, r) * 0.76) * CW, Y(FY(r)) + s * 0.5, -1.2 + hash(i + 4, c) * 1.8)); }
      const m = new THREE.Mesh(mergeGeometries(gs)!, surf(themeKit(this.theme, 512).floor, { vertexColors: false })); m.castShadow = m.receiveShadow = true;
      this.rubble.set(k, m);
      this.root.add(m);
    }
  }

  dispose() {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); for (const m of [o.material].flat()) (m as THREE.Material).dispose(); } });
    this.root.removeFromParent();
  }
}
const mod1 = (v: number) => ((v % 1) + 1) % 1;
void ROOM_W;
