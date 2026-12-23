// Procedurální povrchy: barva, reliéf a drsnost se počítají při startu, hra nestahuje žádné obrázky.
import * as THREE from 'three';
import type { Theme } from '../levels';

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const c = clamp(t); return c * c * (3 - 2 * c); };
export const hash = (a: number, b: number) => {
  let h = (Math.floor(a) * 374761393 + Math.floor(b) * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Šum, který na okrajích navazuje (perioda n). */
function noise(x: number, y: number, n: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = smooth(x - xi), v = smooth(y - yi);
  const h = (a: number, b: number) => hash(mod(a, n) + seed * 131, mod(b, n) + seed * 57);
  return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
}
export function fbm(u: number, v: number, base: number, oct: number, seed = 1) {
  let s = 0, a = 0.5, n = base, t = 0;
  for (let i = 0; i < oct; i++) { s += noise(u * n, v * n, n, seed + i) * a; t += a; a *= 0.5; n *= 2; }
  return s / t;
}
/** Buňky: vzdálenost k hranici mezi dvěma nejbližšími body a číslo buňky. */
function cells(u: number, v: number, n: number, seed: number): [number, number] {
  const x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y);
  let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const a = mod(xi + i, n) + seed * 91, b = mod(yi + j, n) + seed * 37;
    const d = Math.hypot(xi + i + 0.15 + hash(a, b) * 0.7 - x, yi + j + 0.15 + hash(b, a + 7) * 0.7 - y);
    if (d < d1) { d2 = d1; d1 = d; id = hash(a + 3, b + 11); } else if (d < d2) d2 = d;
  }
  return [d2 - d1, id];
}

type RGB = [number, number, number];
interface Texel { h: number; c: RGB; r: number; e?: number }
export interface Surface { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; emissiveMap?: THREE.Texture }

const hex = (s: string): RGB => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mul = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

function bake(size: number, relief: number, fn: (u: number, v: number) => Texel, glow = false): Surface {
  const H = new Float32Array(size * size);
  const col = new Uint8Array(size * size * 4), nor = new Uint8Array(size * size * 4), rou = new Uint8Array(size * size * 4);
  const em = glow ? new Uint8Array(size * size * 4) : null;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const t = fn(x / size, y / size), i = y * size + x, k = i * 4;
    H[i] = t.h;
    col[k] = clamp(t.c[0], 0, 255); col[k + 1] = clamp(t.c[1], 0, 255); col[k + 2] = clamp(t.c[2], 0, 255); col[k + 3] = 255;
    rou[k] = 255; rou[k + 1] = clamp(t.r) * 255; rou[k + 2] = 0; rou[k + 3] = 255;
    if (em) { const e = clamp(t.e ?? 0) * 255; em[k] = e; em[k + 1] = e * 0.42; em[k + 2] = e * 0.12; em[k + 3] = 255; }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (a: number, b: number) => H[mod(b, size) * size + mod(a, size)];
    const dx = (at(x - 1, y) - at(x + 1, y)) * relief, dy = (at(x, y - 1) - at(x, y + 1)) * relief;
    const l = Math.hypot(dx, dy, 1), k = (y * size + x) * 4;
    nor[k] = (dx / l * 0.5 + 0.5) * 255; nor[k + 1] = (dy / l * 0.5 + 0.5) * 255; nor[k + 2] = (1 / l * 0.5 + 0.5) * 255; nor[k + 3] = 255;
  }
  const tex = (d: Uint8Array, srgb = false) => {
    const t = new THREE.DataTexture(d as Uint8Array<ArrayBuffer>, size, size);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(col, true), normalMap: tex(nor), roughnessMap: tex(rou), emissiveMap: em ? tex(em, true) : undefined };
}

/** Kvádrové zdivo: rows vrstev na dlaždici textury, každý kámen má vlastní odstín a sklon. */
function masonry(rows: number, per: number, colors: string[], mortar: string, moss: number, polish: number) {
  const pal = colors.map(hex), mo = hex(mortar), green = hex('#4c6a35');
  return (u: number, v: number): Texel => {
    const wob = (fbm(u, v, 8, 2, 9) - 0.5) * 0.012;
    const y = mod(v + wob, 1) * rows, r = Math.floor(y), fy = y - r;
    const x = mod(u + wob + (r % 2) * 0.5 / per + hash(r, 77) * 0.12, 1) * per;
    let c = Math.floor(x);
    const edge = (i: number) => i + (hash(mod(i, per), r + 40) - 0.5) * 0.42;
    let a = edge(c), b = edge(c + 1);
    if (x < a) { c--; b = a; a = edge(c); } else if (x >= b) { c++; a = b; b = edge(c + 1); }
    const id = hash(mod(c, per) + 5, r + 21), id2 = hash(r + 3, mod(c, per) + 9);
    const ex = Math.min(x - a, b - x) * (rows / per), ey = Math.min(fy, 1 - fy);
    const chip = fbm(u, v, 16, 3, 3);
    const e = Math.min(ex, ey) - 0.02 - (chip - 0.5) * 0.09;
    const face = smooth(e / 0.09), grain = fbm(u, v, 32, 3, 5);
    const h = face * (0.75 + id * 0.25) + (grain - 0.5) * 0.24 * face + (fy - 0.5) * (id2 - 0.5) * 0.25 * face;
    let col = mul(pal[Math.floor(id * pal.length) % pal.length], (0.74 + grain * 0.5) * (0.92 + id2 * 0.16));
    col = mixc(mo, col, face);
    const m = smooth((fbm(u, v, 5, 4, 13) - 0.62 + moss * 0.3) * 6) * (moss > 0 ? 1 : 0) * (1 - face * 0.35);
    return { h: h + m * 0.12, c: mixc(col, mul(green, 0.55 + grain * 0.8), m * 0.8), r: lerp(0.95, lerp(0.82, 0.38, polish) + grain * 0.16, face) + m * 0.2 };
  };
}

function rock(colors: string[], veins: boolean) {
  const pal = colors.map(hex);
  return (u: number, v: number): Texel => {
    const w = (fbm(u, v, 4, 3, 2) - 0.5) * 0.16;
    const [e1, id1] = cells(mod(u + w, 1), mod(v + w * 0.7, 1), 4, 3);
    const [e2, id2] = cells(mod(u - w * 0.6, 1), mod(v + w, 1), 11, 8);
    const n = fbm(u, v, 12, 4, 6);
    const h = smooth(e1 / 0.3) * (0.5 + id1 * 0.5) + smooth(e2 / 0.35) * 0.32 * (0.4 + id2) + n * 0.42;
    const crack = 1 - smooth(e1 / 0.07);
    const mask = smooth((fbm(u, v, 3, 2, 31) - 0.53) * 9);
    const c = mul(mixc(pal[0], pal[1], n * 0.7 + id1 * 0.4), 0.62 + h * 0.34);
    return { h, c: mixc(c, pal[2], crack * 0.7), r: 0.9 - n * 0.25, e: veins ? crack * mask * (0.6 + n * 0.8) : 0 };
  };
}

export interface ThemeKit { wall: Surface; back: Surface; floor: Surface; lava: boolean }
const kits = new Map<Theme, ThemeKit>();
export function themeKit(t: Theme, size: number): ThemeKit {
  const hit = kits.get(t);
  if (hit) return hit;
  let k: ThemeKit;
  if (t === 'sklep') k = {
    wall: bake(size, 5, masonry(5, 3, ['#7c8698', '#6d788c', '#8a91a0', '#748093'], '#454c5e', 0.3, 0.1)),
    back: bake(size, 4, masonry(8, 5, ['#6b7588', '#5e697d', '#747d8f', '#646f82'], '#3c4354', 0.35, 0.05)),
    floor: bake(size, 3.4, masonry(3, 2, ['#8d95a3', '#7f8999', '#969daa'], '#565e6e', 0.1, 0.45)), lava: false,
  };
  else if (t === 'palac') k = {
    wall: bake(size, 4, masonry(5, 3, ['#c09a6e', '#b48e64', '#cba679', '#b99468'], '#7d6044', 0, 0.35)),
    back: bake(size, 3, masonry(8, 5, ['#9a7a58', '#8f7050', '#a58462', '#94744f'], '#644a33', 0, 0.2)),
    floor: bake(size, 2, masonry(3, 3, ['#d8bd92', '#8a5a3c', '#cfb185', '#9a6846'], '#6e5238', 0, 0.95)), lava: false,
  };
  else if (t === 'zahrada') k = {
    wall: bake(size, 5, masonry(5, 3, ['#7f8a7c', '#727e72', '#8b9486', '#78846f'], '#48543f', 0.95, 0.05)),
    back: bake(size, 4, masonry(8, 5, ['#6c7869', '#606c5f'], '#2a3429', 0.9, 0.05)),
    floor: bake(size, 3.6, masonry(4, 3, ['#a3a898', '#959b8b', '#adb1a0'], '#5d6a50', 0.5, 0.25)), lava: false,
  };
  else k = {
    wall: bake(size, 7, rock(['#6a443a', '#8d5c49', '#24110f'], true), true),
    back: bake(size, 7, rock(['#5a3730', '#7a4c3d', '#1e0d0c'], true), true),
    floor: bake(size, 5, rock(['#8a5e4c', '#a87558', '#3a1d17'], false)), lava: true,
  };
  kits.set(t, k);
  return k;
}

let clothS: Surface | null = null, scaleS: Surface | null = null, metalS: Surface | null = null;
/** Tkanina: útek a osnova. */
export const cloth = () => (clothS ??= bake(128, 1.6, (u, v) => {
  const a = Math.sin(u * 32 * Math.PI * 2), b = Math.sin(v * 32 * Math.PI * 2), n = fbm(u, v, 8, 3, 4);
  return { h: (Math.floor(u * 32) + Math.floor(v * 32)) % 2 ? a * 0.3 : b * 0.3, c: mul([255, 255, 255], 0.86 + n * 0.16), r: 0.8 + n * 0.2 };
}));
/** Dračí šupiny. */
export const scales = () => (scaleS ??= bake(256, 5, (u, v) => {
  const R = 8, y = v * R, r = Math.floor(y);
  let best = 0, id = 0;
  for (let k = 0; k < 2; k++) {
    const rr = r - k, x = u * R + (mod(rr, 2)) * 0.5, c = Math.floor(x);
    const d = Math.hypot((x - c - 0.5) * 1.15, (y - rr) * 0.62);
    if (d < 0.62 && k >= 0 && (best === 0 || k === 0)) { best = 1 - d * 0.8 + (1 - k) * 0.35; id = hash(mod(c, R), mod(rr, R)); }
  }
  const n = fbm(u, v, 16, 2, 8);
  return { h: best, c: mul([255, 255, 255], 0.55 + best * 0.32 + id * 0.12), r: 0.42 + n * 0.25 };
}));
/** Kov: jemné škrábance. */
export const metal = () => (metalS ??= bake(256, 0.8, (u, v) => {
  const n = fbm(u, v, 8, 4, 12), s = fbm(u, mod(v * 1, 1), 64, 1, 3);
  return { h: n * 0.5 + s * 0.2, c: mul([255, 255, 255], 0.84 + n * 0.2), r: 0.42 + n * 0.5 };
}));
