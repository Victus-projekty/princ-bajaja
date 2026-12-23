// Kreslení místností, pastí, světla, částic a stavového řádku.
// Souřadnice jsou v herních bodech (640 × 410); plátno má skutečné rozlišení displeje.

import { FY, ROOM_H, ROOM_W, TH, TW, isItem, strikeTiming, type Actor, type Sfx, type World } from './game';
import type { Theme } from './levels';
import { Rig, drawActor, drawSword } from './figure';

export const VIEW_W = TW * ROOM_W; // 640
export const VIEW_H = TH * ROOM_H; // 384
export const HUD_H = 26;

type Ctx = CanvasRenderingContext2D;

interface ThemeColors {
  /** zadní stěna: nahoře, dole, kámen */
  back: [string, string]; backStone: string[];
  stone: string[]; mortar: string; edge: string;
  top: string; topHi: string; front: string; frontLo: string;
  /** šero přes celou scénu a barva světla */
  dark: string; darkA: number; glow: string;
}

const THEMES: Record<Theme, ThemeColors> = {
  sklep: {
    back: ['#1b2436', '#2b3448'], backStone: ['#2c374d', '#303b53', '#273146', '#354059'],
    stone: ['#5a6884', '#65738f', '#515e79', '#6d7a94', '#5f6a80'], mortar: '#2a3347', edge: '#93a3bf',
    top: '#8b98b0', topHi: '#b9c4d6', front: '#5d6a84', frontLo: '#353f55',
    dark: '#070a16', darkA: 0.54, glow: '255,164,78',
  },
  palac: {
    back: ['#33241f', '#4d372b'], backStone: ['#4e392d', '#543e31', '#483429', '#5a4335'],
    stone: ['#a98660', '#b7946b', '#9c7a57', '#c0a07a', '#ad8d69'], mortar: '#5b4431', edge: '#ecd2a4',
    top: '#d2b083', topHi: '#f3dcb0', front: '#9a7650', frontLo: '#5d442f',
    dark: '#130a08', darkA: 0.52, glow: '255,176,92',
  },
  zahrada: {
    back: ['#101b3d', '#3a4a6c'], backStone: [],
    stone: ['#3f6b4a', '#487753', '#365e41', '#52835b', '#2f5439'], mortar: '#1b3427', edge: '#86b77c',
    top: '#9aa58f', topHi: '#cdd6bd', front: '#69745f', frontLo: '#3b4538',
    dark: '#060b1e', darkA: 0.34, glow: '190,215,255',
  },
  sluj: {
    back: ['#1f0e10', '#4a1f18'], backStone: ['#3a1c19', '#43211c', '#331815', '#4c2720'],
    stone: ['#6f3f34', '#7b483a', '#62362d', '#855141', '#6a3a35'], mortar: '#2c1311', edge: '#d98a5c',
    top: '#a4674f', topHi: '#e09a6c', front: '#74412f', frontLo: '#3c1f1a',
    dark: '#120406', darkA: 0.4, glow: '255,132,54',
  },
};

const hash = (c: number, r: number) => {
  let h = (Math.floor(c) * 374761393 + Math.floor(r) * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/** Plynulé mihotání 0–1 (bez náhody, aby se neměnilo s frekvencí displeje). */
const flicker = (t: number, s: number) => 0.5 + 0.22 * Math.sin(t * 0.21 + s) + 0.17 * Math.sin(t * 0.37 + s * 2.3) + 0.11 * Math.sin(t * 0.83 + s * 5.1);

interface Particle { x: number; y: number; vx: number; vy: number; t: number; life: number; r: number; color: string; kind: 'dust' | 'spark' | 'chip' | 'blood' }

/** Skvrna krve: na podlaze (c, r) nebo na zadní stěně, kde pomalu stéká. */
interface Stain { x: number; y: number; r: number; t: number; seed: number; floor: boolean; row: number }
/** Upuštěný meč. */
interface Dropped { x: number; y: number; vx: number; vy: number; rot: number; vr: number; rest: boolean; blood: number }

export class Renderer {
  protected stains: Stain[] = [];
  protected swords: Dropped[] = [];
  private lastFrame = -1;
  /** krev jde vypnout (klávesa B) */
  blood = localStorage.getItem('bajaja.krev') !== '0';

  toggleBlood(): boolean {
    this.blood = !this.blood;
    localStorage.setItem('bajaja.krev', this.blood ? '1' : '0');
    return this.blood;
  }

  protected ctx: Ctx;
  private bgCache = new Map<string, HTMLCanvasElement>();
  private rigs = new WeakMap<Actor, Rig>();
  protected parts: Particle[] = [];
  private lightCv = document.createElement('canvas');
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.lightCv.width = VIEW_W / 2;
    this.lightCv.height = VIEW_H / 2;
  }

  get context() {
    return this.ctx;
  }

  /** Počet skutečných bodů na jeden herní bod. */
  setScale(s: number) {
    if (s !== this.scale) this.bgCache.clear();
    this.scale = s;
  }

  clearCache() {
    this.bgCache.clear();
    this.parts = [];
    this.stains = [];
    this.swords = [];
    this.lastFrame = -1;
  }

  protected rig(a: Actor): Rig {
    let r = this.rigs.get(a);
    if (!r) this.rigs.set(a, (r = new Rig(a)));
    return r;
  }

  // ── animace a částice (jednou za herní snímek) ────────────────
  tick(w: World, events: Sfx[]) {
    const stopped = w.frame === this.lastFrame;
    this.lastFrame = w.frame;
    for (const a of [w.player, ...w.enemies]) {
      if (a.kind === 'drak') { this.dragonBreath(a, stopped); continue; }
      const rig = this.rig(a);
      if (stopped) { rig.hold(); continue; }
      const armed = ['fight', 'fstep', 'strike', 'block', 'hurt', 'recoil', 'draw', 'dead'].includes(a.st);
      rig.tick(a);
      if (a.st === 'dead' && !rig.dropped) {
        rig.dropped = true;
        if (a.sword && armed && (a.kind !== 'hrac' || a.death === 'sword')) {
          this.swords.push({ x: a.x + a.dir * 22, y: a.y - 60, vx: a.dir * (0.5 + Math.random()), vy: -2.4, rot: a.dir > 0 ? -0.4 : 3.5, vr: a.dir * (0.16 + Math.random() * 0.1), rest: false, blood: rig.bloody });
        }
      }
    }
    this.impacts(w);
    if (stopped) return;
    this.dropSwords(w);
    const p = w.player;
    const dust = w.def.theme === 'zahrada' ? '150,165,140' : w.def.theme === 'sluj' ? '190,130,105' : w.def.theme === 'palac' ? '215,190,150' : '165,175,195';
    const puff = (n: number, power: number, x = p.x, y = p.y) => {
      for (let i = 0; i < n; i++) {
        const s = n === 1 ? -p.dir : i % 2 ? 1 : -1;
        this.parts.push({ x: x + s * Math.random() * 7, y: y - 1, vx: s * (0.25 + Math.random() * power), vy: -Math.random() * power * 0.45, t: 0, life: 22 + Math.random() * 18, r: 2 + Math.random() * 2.5 * Math.min(1.6, power), color: dust, kind: 'dust' });
      }
    };
    for (const e of events) {
      if (e === 'step' && p.st === 'run') puff(1, 0.7);
      else if (e === 'land') puff(6, 1);
      else if (e === 'thud') puff(14, 1.9);
      else if (e === 'jump') puff(4, 0.9);
      else if (e === 'bump') this.rig(p).jolt(-0.09);
    }
    if (p.st === 'skid' && Math.abs(p.vx) > 0.8 && w.frame % 2 === 0) {
      this.parts.push({ x: p.x + p.dir * 16, y: p.y - 1, vx: p.vx * 0.3, vy: -0.2 - Math.random() * 0.4, t: 0, life: 24, r: 2.6, color: dust, kind: 'dust' });
    }
    for (const d of w.debris) {
      if (w.frame % 3 === 0) this.parts.push({ x: d.c * TW + Math.random() * TW, y: d.y, vx: 0, vy: 0.5, t: 0, life: 26, r: 2.5, color: dust, kind: 'dust' });
    }
    for (const l of w.loose.values()) {
      if (l.state === 'shake' && l.t % 4 === 1) this.parts.push({ x: l.c * TW + Math.random() * TW, y: FY(l.r) + 13, vx: 0, vy: 1, t: 0, life: 30, r: 1.4, color: dust, kind: 'chip' });
    }
    for (const q of this.parts) {
      q.t++;
      q.x += q.vx;
      q.y += q.vy;
      if (q.kind === 'dust') { q.vx *= 0.92; q.vy *= 0.92; q.r += 0.09; } else q.vy += q.kind === 'blood' ? 0.24 : 0.16;
      if (q.kind !== 'blood') continue;
      const c = Math.floor(q.x / TW), r = Math.floor((q.y + 12) / TH) - 1;
      if (q.vy > 0 && r >= 0 && q.y - q.vy < FY(r) + 2 && q.y >= FY(r) && w.support(c, r)) {
        this.stain({ x: q.x, y: FY(r), r: q.r * (1.3 + Math.min(1.4, Math.abs(q.vy) * 0.25)), t: 0, seed: Math.random() * 99, floor: true, row: r });
        q.t = q.life;
      } else if (w.isWall(c, Math.floor((q.y + 12) / TH))) q.t = q.life;
    }
    for (const q of this.stains) q.t++;
    // těžce zraněnému odkapává krev
    for (const a of [p, ...w.enemies]) {
      if (this.blood && a.kind !== 'drak' && a.st !== 'dead' && a.hp === 1 && a.maxHp > 1 && this.rig(a).wounds && w.frame % 34 === 0) {
        this.parts.push({ x: a.x + a.dir * 4, y: a.y - 48, vx: 0, vy: 0.4, t: 0, life: 90, r: 1.2, color: '150,12,18', kind: 'blood' });
      }
    }
    this.parts = this.parts.filter((q) => q.t < q.life).slice(-320);
  }

  /** Drak: žár v tlamě při nápřahu, prach zvířený křídly. */
  private dragonBreath(a: Actor, stopped: boolean) {
    if (stopped) return;
    if (a.st === 'block' && a.t >= 12 && a.t < 26) {
      for (let i = 0; i < 4; i++) {
        const y = a.y - Math.random() * 70;
        this.parts.push({ x: a.x - a.dir * 20, y, vx: a.dir * (4 + Math.random() * 4), vy: -0.3 + Math.random() * 0.4, t: 0, life: 22 + Math.random() * 10, r: 2.4 + Math.random() * 3, color: '215,170,140', kind: 'dust' });
      }
    }
  }

  private stain(q: Stain) {
    this.stains.push(q);
    if (this.stains.length > 170) this.stains.shift();
  }

  /** Zásahy a srážky čepelí: krev, jiskry a trhnutí těla. */
  private impacts(w: World) {
    for (const m of w.impacts) {
      const target = m.target < 0 ? w.player : w.enemies[m.target];
      const other = m.target < 0 ? w.enemies.find((e) => e.st === 'strike' || e.st === 'recoil') : w.player;
      const body = target.kind === 'drak' ? null : this.rig(target);
      if (m.kind === 'clang') {
        body?.jolt(-0.05, 1.2);
        for (let i = 0; i < 18; i++) {
          const an = Math.random() * 6.28, v = 0.8 + Math.random() * 3;
          this.parts.push({ x: m.x, y: m.y, vx: Math.cos(an) * v, vy: Math.sin(an) * v - 1, t: 0, life: 12 + Math.random() * 14, r: 1.1, color: '255,226,150', kind: 'spark' });
        }
        continue;
      }
      body?.jolt(m.dir * target.dir * 0.07, 1.6);
      if (!this.blood) continue;
      if (body) body.wounds++;
      if (other && other.kind !== 'drak' && m.dir) this.rig(other).bloody = 1;
      const n = m.fatal ? 34 : 17;
      for (let i = 0; i < n; i++) {
        // většina letí ve směru rány, zbytek stříkne zpátky
        const s = m.dir === 0 ? (Math.random() - 0.5) * 2 : Math.random() < 0.8 ? m.dir : -m.dir * 0.5;
        const v = 0.5 + Math.random() * Math.random() * 4.6;
        this.parts.push({ x: m.x + m.dir * 5, y: m.y + (Math.random() - 0.5) * 9, vx: s * v, vy: -Math.random() * 2.7 - 0.2, t: 0, life: 120, r: 0.8 + Math.random() * 1.5, color: Math.random() < 0.5 ? '172,16,22' : '134,9,16', kind: 'blood' });
      }
      // cákance na zadní stěně za zasaženým
      for (let i = 0; i < (m.fatal ? 11 : 5); i++) {
        const x = m.x + m.dir * (8 + Math.random() * 46) + (m.dir ? 0 : (Math.random() - 0.5) * 50), y = m.y + (Math.random() - 0.6) * 36;
        const c = Math.floor(x / TW), r = Math.floor((y + 12) / TH);
        if (w.def.theme !== 'zahrada' && !w.isWall(c, r)) this.stain({ x, y, r: 0.9 + Math.random() * (m.fatal ? 3 : 2.1), t: 0, seed: Math.random() * 99, floor: false, row: r });
      }
    }
    w.impacts.length = 0;
  }

  private dropSwords(w: World) {
    for (const q of this.swords) {
      if (q.rest) { if (!w.support(Math.floor(q.x / TW), Math.floor((q.y + 14) / TH) - 1)) q.rest = false; continue; }
      q.vy += 0.34;
      const py = q.y;
      if (!w.isWall(Math.floor((q.x + q.vx) / TW), Math.floor((q.y + 6) / TH))) q.x += q.vx;
      q.y += q.vy;
      q.rot += q.vr;
      const r = Math.floor((q.y + 14) / TH) - 1;
      if (q.vy > 0 && r >= 0 && py < FY(r) - 1 && q.y >= FY(r) - 2 && w.support(Math.floor(q.x / TW), r)) {
        q.y = FY(r) - 2;
        if (q.vy < 1.6) {
          q.rest = true;
          q.rot = Math.round(q.rot / Math.PI) * Math.PI;
        } else { q.vy *= -0.36; q.vx *= 0.6; q.vr *= -0.55; }
      }
    }
  }

  private drawStains(w: World, floor: boolean) {
    const g = this.ctx;
    for (const q of this.stains) {
      if (q.floor !== floor) continue;
      const c = Math.floor(q.x / TW);
      if (floor) {
        if (!w.support(c, q.row)) continue;
        const k = Math.min(1, 0.5 + q.t / 14);
        g.fillStyle = 'rgba(112,8,14,0.85)';
        g.beginPath(); g.ellipse(q.x, q.y - 0.5 + (q.seed % 3) - 1.5, q.r * 1.9 * k, q.r * 0.62 * k, 0, 0, 7); g.fill();
      } else {
        const run = q.r > 1.7 ? Math.min(q.r * 7, q.t * 0.07) : 0;
        g.fillStyle = 'rgba(108,10,15,0.72)';
        g.beginPath(); g.ellipse(q.x, q.y, q.r, q.r * 1.15, 0, 0, 7); g.fill();
        if (run > 0.5) { g.beginPath(); g.roundRect(q.x - q.r * 0.28, q.y, q.r * 0.56, q.r + run, q.r * 0.28); g.fill(); }
      }
    }
  }

  /** Kaluž, která se pod padlým pomalu rozlévá. */
  private pool(w: World, a: Actor) {
    if (!this.blood || a.st !== 'dead' || a.kind === 'drak' || a.death === 'fall') return;
    const k = clamp((a.deadT - 30) / 170);
    if (k <= 0) return;
    const e = 1 - Math.pow(1 - k, 2);
    const cx = a.x + a.dir * (a.death === 'sword' ? (a.combo === 0 ? 18 : -18) : 0);
    const c = Math.floor(cx / TW);
    if (!w.support(c, a.row)) return;
    // nepřeteče přes okraj podlahy
    const left = w.support(c - 1, a.row) ? -1e9 : c * TW + 2, right = w.support(c + 1, a.row) ? 1e9 : (c + 1) * TW - 2;
    const g = this.ctx;
    g.save();
    g.beginPath(); g.rect(Math.max(left, cx - 60), a.y - 8, Math.min(right, cx + 60) - Math.max(left, cx - 60), 13); g.clip();
    g.fillStyle = 'rgba(104,7,13,0.92)';
    g.beginPath(); g.ellipse(cx, a.y, 31 * e, 4.2 * e, 0, 0, 7); g.ellipse(cx + 16 * e, a.y + 1, 19 * e, 3 * e, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,150,140,0.2)';
    g.beginPath(); g.ellipse(cx - 9 * e, a.y - 1.2, 11 * e, 0.9 * e, 0, 0, 7); g.fill();
    g.restore();
  }

  // ── statické pozadí místnosti ─────────────────────────────────
  private roomBg(w: World, rx: number, ry: number): HTMLCanvasElement {
    const k = `${w.index}:${rx}:${ry}`;
    const hit = this.bgCache.get(k);
    if (hit) return hit;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(VIEW_W * this.scale);
    cv.height = Math.ceil(VIEW_H * this.scale);
    const g = cv.getContext('2d')!;
    g.scale(this.scale, this.scale);
    const theme = w.def.theme;
    const th = THEMES[theme];
    const ox = rx * VIEW_W, oy = ry * VIEW_H;

    const grd = g.createLinearGradient(0, 0, 0, VIEW_H);
    grd.addColorStop(0, th.back[0]);
    grd.addColorStop(1, th.back[1]);
    g.fillStyle = grd;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    if (theme === 'zahrada') this.night(g, rx);
    else {
      this.masonry(g, ox, oy, th.backStone, th.back[0], 22, 0.55, theme === 'sluj' ? 7 : 2.5, false);
      if (theme === 'sluj') this.cave(g, rx, ry);
      else this.architecture(g, w, rx, ry, th);
    }

    // zdi a zem jako jeden souvislý blok
    const c0 = rx * ROOM_W, r0 = ry * ROOM_H;
    const mask = new Path2D();
    for (let r = -1; r <= ROOM_H; r++) {
      for (let c = 0; c < ROOM_W; c++) if (w.isWall(c0 + c, r0 + r)) mask.rect(c * TW, r * TH - 12, TW + 0.5, TH + 0.5);
    }
    g.save();
    g.clip(mask);
    g.fillStyle = th.mortar;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    if (theme === 'zahrada') this.hedge(g, ox, oy, th);
    else this.masonry(g, ox, oy, th.stone, th.mortar, 32, 1, theme === 'sluj' ? 9 : 3.5, true);
    g.restore();

    this.depth(g, w, c0, r0);

    // osvětlená hrana zdí u volného prostoru
    g.lineWidth = 1.4;
    for (let r = 0; r < ROOM_H; r++) {
      for (let c = 0; c < ROOM_W; c++) {
        if (!w.isWall(c0 + c, r0 + r)) continue;
        const x = c * TW, y = r * TH - 12;
        g.strokeStyle = th.edge;
        for (const [d, ex] of [[-1, x + 0.7], [1, x + TW - 0.7]] as const) {
          if (w.isWall(c0 + c + d, r0 + r) || c0 + c + d < 0 || c0 + c + d >= w.w) continue;
          g.globalAlpha = 0.45;
          g.beginPath();
          for (let yy = 0; yy <= TH; yy += 8) g.lineTo(ex + (hash(c * 9 + yy, r + d) - 0.5) * 2, y + yy);
          g.stroke();
        }
        g.globalAlpha = 1;
      }
    }
    this.bgCache.set(k, cv);
    return cv;
  }

  /** Nepravidelné zdivo; vzor navazuje mezi místnostmi. */
  private masonry(g: Ctx, ox: number, oy: number, colors: string[], mortar: string, rowH: number, relief: number, round: number, big: boolean) {
    const y0 = Math.floor(oy / rowH) - 1;
    const rows = Math.ceil(VIEW_H / rowH) + 2;
    for (let i = 0; i < rows; i++) {
      const row = y0 + i;
      let x = -80 - hash(row, 17) * 50;
      let n = 0;
      while (x < VIEW_W) {
        const v = hash(row * 31 + n, ox + 7);
        const wd = big ? 34 + v * 36 : 30 + v * 40;
        const yy = row * rowH - oy;
        const jt = round > 5 ? (hash(n, row) - 0.5) * 6 : 0;
        const rx = x + 0.9, ry = yy + 0.9 + jt, rw = wd - 1.8, rh = rowH - 1.8;
        const tone = hash(n * 7 + 3, row * 5);
        g.fillStyle = colors[Math.floor(tone * colors.length)];
        g.beginPath();
        g.roundRect(rx, ry, rw, rh, round * (0.6 + v * 0.8));
        g.fill();
        // plasticita: světlo shora zleva, stín vpravo dole
        g.save();
        g.clip();
        g.lineWidth = 2.2;
        g.strokeStyle = `rgba(255,240,215,${0.17 * relief})`;
        g.beginPath();
        g.moveTo(rx + 0.6, ry + rh); g.lineTo(rx + 0.6, ry + 0.8); g.lineTo(rx + rw, ry + 0.8);
        g.stroke();
        g.strokeStyle = `rgba(0,0,0,${0.3 * relief})`;
        g.beginPath();
        g.moveTo(rx + rw - 0.6, ry); g.lineTo(rx + rw - 0.6, ry + rh - 0.6); g.lineTo(rx, ry + rh - 0.6);
        g.stroke();
        // zrnitost a praskliny
        for (let q = 0; q < (big ? 9 : 4); q++) {
          g.fillStyle = hash(q, n + row * 3) > 0.5 ? `rgba(255,255,255,${0.06 * relief})` : `rgba(0,0,0,${0.13 * relief})`;
          g.fillRect(rx + hash(q * 3 + n, row) * rw, ry + hash(q * 5, row + n) * rh, 1 + hash(q, row) * 4, 1.1);
        }
        if (hash(n + 90, row * 3) > 0.86) {
          g.strokeStyle = `rgba(0,0,0,${0.35 * relief})`;
          g.lineWidth = 0.9;
          g.beginPath();
          let cx = rx + rw * 0.3, cy = ry;
          g.moveTo(cx, cy);
          for (let q = 0; q < 4; q++) { cx += (hash(q, n * 3 + row) - 0.35) * 11; cy += rh / 4; g.lineTo(cx, cy); }
          g.stroke();
        }
        g.restore();
        x += wd;
        n++;
      }
    }
    void mortar;
  }

  /** Živý plot místo zdi. */
  private hedge(g: Ctx, ox: number, oy: number, th: ThemeColors) {
    for (let layer = 0; layer < 3; layer++) {
      for (let y = -6; y < VIEW_H + 10; y += 9) {
        for (let x = -6; x < VIEW_W + 10; x += 9) {
          const h1 = hash(x + ox + layer * 91, y + oy);
          const h2 = hash(y + oy + layer * 37, x + ox);
          if (h1 < 0.18 + layer * 0.2) continue;
          g.fillStyle = th.stone[Math.min(4, Math.floor(h2 * 5))];
          g.globalAlpha = 0.65 + layer * 0.15;
          g.beginPath();
          g.ellipse(x + h2 * 10, y + h1 * 10, 5.4 - layer * 0.8, 2.7, h1 * 6.28, 0, 7);
          g.fill();
        }
      }
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 26; i++) {
      // bílé růže
      const x = hash(i, ox + 3) * VIEW_W, y = hash(i * 7, oy + 5) * VIEW_H;
      for (let q = 0; q < 5; q++) {
        g.fillStyle = q ? '#e9dfe8' : '#fff';
        g.beginPath();
        g.arc(x + Math.cos(q * 1.26) * 2, y + Math.sin(q * 1.26) * 2, 1.9, 0, 7);
        g.fill();
      }
      g.fillStyle = '#d9b45a';
      g.beginPath(); g.arc(x, y, 1.2, 0, 7); g.fill();
    }
  }

  private night(g: Ctx, rx: number) {
    for (let i = 0; i < 90; i++) {
      const y = hash(i * 3, rx + 11) * VIEW_H * 0.8;
      g.fillStyle = `rgba(255,250,225,${0.25 + hash(i, 5) * 0.65})`;
      g.beginPath();
      g.arc(hash(i, rx * 7 + 1) * VIEW_W, y, 0.5 + hash(i, 9) * 0.8, 0, 7);
      g.fill();
    }
    // měsíc je jen jeden, v ostatních místnostech jeho záře
    const mx = 470 - rx * 150;
    const glow = g.createRadialGradient(mx, 170, 5, mx, 170, 210);
    glow.addColorStop(0, 'rgba(210,225,255,0.4)');
    glow.addColorStop(1, 'rgba(210,225,255,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    g.fillStyle = '#f1ecd6';
    g.beginPath(); g.arc(mx, 170, 20, 0, 7); g.fill();
    g.fillStyle = 'rgba(170,165,150,0.35)';
    g.beginPath(); g.arc(mx - 6, 165, 4.5, 0, 7); g.arc(mx + 7, 176, 3, 0, 7); g.fill();
    // vzdálené kopce a zámek
    const hill = (base: number, amp: number, f: number, color: string) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, VIEW_H);
      for (let x = 0; x <= VIEW_W; x += 10) {
        const X = x + rx * VIEW_W;
        g.lineTo(x, base + Math.sin(X * f) * amp + Math.sin(X * f * 2.7 + 1) * amp * 0.4);
      }
      g.lineTo(VIEW_W, VIEW_H);
      g.fill();
    };
    hill(275, 18, 0.008, '#263657');
    if (rx % 2 === 0) {
      g.fillStyle = '#1d2a48';
      for (const [x, h, wd] of [[120, 90, 20], [150, 60, 46], [185, 112, 16], [205, 50, 34]]) {
        g.fillRect(x, 285 - h, wd, h);
        g.beginPath(); g.moveTo(x - 3, 285 - h); g.lineTo(x + wd / 2, 285 - h - wd * 1.3); g.lineTo(x + wd + 3, 285 - h); g.fill();
      }
      g.fillStyle = '#f3c566';
      for (const [x, y] of [[128, 215], [162, 245], [191, 195], [176, 252], [214, 252]]) g.fillRect(x, y, 2.4, 4);
    }
    hill(305, 12, 0.013, '#1b2b41');
    // stromy
    for (let i = 0; i < 9; i++) {
      const x = hash(i, rx + 40) * VIEW_W, s = 0.7 + hash(i, rx + 60) * 0.7;
      g.fillStyle = '#14243a';
      g.fillRect(x - 2 * s, 300, 4 * s, 50);
      g.beginPath();
      for (let q = 0; q < 6; q++) g.arc(x + (hash(q, i) - 0.5) * 34 * s, 300 - hash(i, q) * 34 * s, 15 * s, 0, 7);
      g.fill();
    }
    hill(338, 6, 0.03, '#142333');
  }

  /** Slepé oblouky, římsa a závěsy na zadní stěně. */
  private architecture(g: Ctx, w: World, rx: number, ry: number, th: ThemeColors) {
    const palace = w.def.theme === 'palac';
    for (let r = 0; r < ROOM_H; r++) {
      for (let c = 0; c < ROOM_W; c++) {
        const wc = rx * ROOM_W + c, wr = ry * ROOM_H + r;
        const open = (cc: number) => !w.isWall(cc, wr) && !'wWEPKabcdef'.includes(w.tile(cc, wr));
        if (!open(wc)) continue;
        const x = c * TW, bottom = FY(r), h = hash(wc * 3 + 1, wr * 7 + 2);
        if (palace && h > 0.8 && !'tT'.includes(w.tile(wc, wr))) {
          // závěs s lipovým listem
          const red = hash(wc, wr) > 0.5;
          const gr = g.createLinearGradient(x + 16, 0, x + 48, 0);
          gr.addColorStop(0, red ? '#6d2027' : '#24405e');
          gr.addColorStop(0.4, red ? '#8f2c33' : '#30557c');
          gr.addColorStop(1, red ? '#551820' : '#1b3049');
          g.fillStyle = 'rgba(0,0,0,0.3)';
          g.fillRect(x + 18, bottom - 96, 34, 66);
          g.fillStyle = gr;
          g.beginPath();
          g.moveTo(x + 15, bottom - 100); g.lineTo(x + 49, bottom - 100); g.lineTo(x + 49, bottom - 36); g.lineTo(x + 32, bottom - 24); g.lineTo(x + 15, bottom - 36);
          g.fill();
          g.strokeStyle = '#d5ab4c'; g.lineWidth = 1.3; g.stroke();
          g.fillStyle = '#d5ab4c';
          g.beginPath();
          g.moveTo(x + 32, bottom - 50);
          g.bezierCurveTo(x + 18, bottom - 60, x + 21, bottom - 80, x + 32, bottom - 73);
          g.bezierCurveTo(x + 43, bottom - 80, x + 46, bottom - 60, x + 32, bottom - 50);
          g.fill();
          g.fillStyle = '#4a3222'; g.fillRect(x + 12, bottom - 103, 40, 3.4);
        } else if (c % 5 === 2 && open(wc + 1) && c < 9 && w.support(wc, wr) && w.support(wc + 1, wr)) {
          // dvojitý slepý oblouk
          const ax = x + TW, rad = 40;
          g.fillStyle = 'rgba(0,0,0,0.26)';
          g.beginPath();
          g.moveTo(ax - rad, bottom); g.lineTo(ax - rad, bottom - 58); g.arc(ax, bottom - 58, rad, Math.PI, 0); g.lineTo(ax + rad, bottom);
          g.fill();
          for (let i = 0; i <= 8; i++) {
            const a0 = Math.PI + (i / 9) * Math.PI + 0.02, a1 = Math.PI + ((i + 1) / 9) * Math.PI - 0.02;
            g.fillStyle = th.backStone[(i + c) % th.backStone.length];
            g.beginPath(); g.arc(ax, bottom - 58, rad + 9, a0, a1); g.arc(ax, bottom - 58, rad, a1, a0, true); g.fill();
            g.strokeStyle = 'rgba(255,240,215,0.1)'; g.lineWidth = 1; g.stroke();
          }
        }
      }
      if (palace) {
        g.fillStyle = 'rgba(236,200,140,0.1)';
        g.fillRect(0, r * TH + 12, VIEW_W, 1.5);
        g.fillRect(0, r * TH + 19, VIEW_W, 1.5);
      }
    }
    if (!palace) {
      // vlhkost, mech a řetězy
      for (let i = 0; i < 7; i++) {
        const x = hash(i, rx * 5 + ry) * VIEW_W;
        const gr = g.createLinearGradient(0, 0, 0, VIEW_H);
        gr.addColorStop(0, 'rgba(70,110,95,0.2)'); gr.addColorStop(1, 'rgba(70,110,95,0)');
        g.fillStyle = gr;
        g.fillRect(x, 0, 5 + hash(i, 2) * 18, VIEW_H);
      }
    }
  }

  private cave(g: Ctx, rx: number, ry: number) {
    // žhavé žíly ve skále a krápníky v pozadí
    for (let i = 0; i < 4; i++) {
      let x = hash(i, rx * 9 + ry) * VIEW_W, y = hash(i * 5, rx + ry * 3) * VIEW_H;
      g.beginPath();
      g.moveTo(x, y);
      for (let q = 0; q < 8; q++) { x += (hash(q, i + rx) - 0.4) * 34; y += (hash(i, q + ry) - 0.3) * 24; g.lineTo(x, y); }
      g.strokeStyle = 'rgba(255,90,20,0.12)'; g.lineWidth = 9; g.stroke();
      g.strokeStyle = 'rgba(255,120,35,0.4)'; g.lineWidth = 2.2; g.stroke();
      g.strokeStyle = 'rgba(255,215,120,0.6)'; g.lineWidth = 0.8; g.stroke();
    }
    for (let i = 0; i < 16; i++) {
      const x = hash(i, rx * 3 + 77) * VIEW_W, l = 18 + hash(i, ry + 4) * 60, wd = 6 + hash(i, 8) * 11;
      g.fillStyle = 'rgba(20,7,8,0.5)';
      g.beginPath(); g.moveTo(x - wd, 0); g.quadraticCurveTo(x - 1, l * 0.4, x, l); g.quadraticCurveTo(x + 1, l * 0.4, x + wd, 0); g.fill();
    }
  }

  /** Hloubka: vnitřek zdí tmavne, u zdí a pod stropem leží na zadní stěně stín. */
  private depth(g: Ctx, w: World, c0: number, r0: number) {
    const q = 4;
    const mw = VIEW_W / q, mh = VIEW_H / q;
    const m = document.createElement('canvas');
    m.width = mw; m.height = mh;
    const mg = m.getContext('2d')!;
    const img = mg.createImageData(mw, mh);
    const wallAt = (c: number, r: number) => w.isWall(c, r);
    for (let py = 0; py < mh; py++) {
      for (let px = 0; px < mw; px++) {
        const x = (px + 0.5) * q, y = (py + 0.5) * q + 12;
        const c = Math.floor(x / TW), r = Math.floor(y / TH);
        const me = wallAt(c0 + c, r0 + r);
        let best = 90;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -2; dc <= 2; dc++) {
          if (wallAt(c0 + c + dc, r0 + r + dr) === me) continue;
          const dx = Math.max((c + dc) * TW - x, 0, x - (c + dc + 1) * TW);
          const dy = Math.max((r + dr) * TH - y, 0, y - (r + dr + 1) * TH);
          // pod podlahou se stín neprotahuje vzhůru
          best = Math.min(best, Math.hypot(dx, dy * (me ? 1 : dr > 0 ? 3 : 1)));
        }
        const a = me ? clamp((best - 8) / 62) * 0.8 : Math.pow(clamp(1 - best / 34), 1.6) * 0.5;
        img.data[(py * mw + px) * 4 + 3] = a * 255;
        img.data[(py * mw + px) * 4 + 2] = 8;
      }
    }
    mg.putImageData(img, 0, 0);
    g.save();
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    // dvě kresby se společným ořezem, aby hrana zdi zůstala ostrá
    for (const inside of [true, false]) {
      const clip = new Path2D();
      for (let r = -1; r <= ROOM_H; r++) for (let c = 0; c < ROOM_W; c++) if (wallAt(c0 + c, r0 + r) === inside) clip.rect(c * TW, r * TH - 12, TW, TH);
      g.save();
      g.clip(clip);
      g.drawImage(m, 0, 0, VIEW_W, VIEW_H);
      g.restore();
    }
    g.restore();
  }

  // ── scéna ─────────────────────────────────────────────────────
  /** k = poloha mezi předchozím a současným herním snímkem (0–1). */
  draw(w: World, roomX: number, camY: number, k = 1) {
    const ctx = this.ctx;
    const th = THEMES[w.def.theme];
    const ox = roomX * VIEW_W;
    const roomY = Math.floor(camY / VIEW_H);
    const f = w.frame + k;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, VIEW_W, VIEW_H);
    ctx.clip();
    if (w.shake > 0) ctx.translate(Math.sin(f * 2.1) * w.shake * 0.22, Math.cos(f * 2.7) * w.shake * 0.3);
    ctx.drawImage(this.roomBg(w, roomX, roomY), 0, roomY * VIEW_H - camY, VIEW_W, VIEW_H);
    if (camY > roomY * VIEW_H && roomY + 1 < w.h / ROOM_H) ctx.drawImage(this.roomBg(w, roomX, roomY + 1), 0, (roomY + 1) * VIEW_H - camY, VIEW_W, VIEW_H);
    ctx.translate(-ox, -camY);

    const c0 = roomX * ROOM_W;
    const r0 = Math.max(0, Math.floor(camY / TH) - 1);
    const rN = Math.min(w.h, Math.ceil((camY + VIEW_H) / TH) + 1);
    /** x, y, poloměr, síla, teplá záře */
    const lights: [number, number, number, number, boolean][] = [];
    const cells = (fn: (c: number, r: number, t: string, x: number, fy: number) => void) => {
      for (let r = r0; r < rN; r++) for (let c = c0; c < c0 + ROOM_W; c++) fn(c, r, w.tile(c, r), c * TW, FY(r));
    };

    cells((c, r, t, x, fy) => {
      if (t === 't' || t === 'T') {
        this.torch(x + 32, fy - 74, f, c * 3.1 + r);
        lights.push([x + 32, fy - 82, 178 + flicker(f, c) * 26, 1, true]);
      }
      if (t === 'w' || t === 'W') {
        if (w.def.theme === 'zahrada') {
          let gr = r;
          while (gr < w.h - 1 && !w.support(c, gr)) gr++;
          this.lantern(x + 32, fy, f, c, FY(gr));
        }
        else this.window(x + 32, fy - 100);
        lights.push([x + 32, fy - 70, 120, 0.75, w.def.theme === 'zahrada']);
      }
      if (t === 'E' && w.door) {
        this.door(x, fy, w.door.open, th);
        lights.push([x + 32, fy - 45, 80 + w.door.open * 90, 0.55 + 0.45 * w.door.open, w.door.open > 0.1]);
      }
      if (t === 'P') this.pillar(x, r * TH, fy, th);
      const g = w.gates.get(`${c},${r}`);
      if (g) this.gate(x + 32, r * TH, fy, g.open);
      const b = w.blades.get(`${c},${r}`);
      if (b) this.blade(x + 32, fy, ((w.frame + k + b.phase) % 120) / 120, false);
    });
    this.drawStains(w, false);
    if (w.princess && Math.floor(w.princess.c / ROOM_W) === roomX) {
      this.princess(w.princess.c * TW + 32, FY(w.princess.r), f, w.bossDead);
      lights.push([w.princess.c * TW + 32, FY(w.princess.r) - 50, 95, 0.8, true]);
    }
    cells((c, r, t, x, fy) => {
      if (w.isWall(c, r)) return;
      const loose = w.loose.get(`${c},${r}`);
      if (w.hasFloor(c, r)) {
        let dx = 0, dy = 0;
        if (loose?.state === 'shake') { dy = Math.abs(Math.sin(f * 1.3)) * 2.4; dx = Math.sin(f * 1.9) * 1.1; }
        else if (loose && (w.frame + c * 53) % 260 < 10) dy = Math.sin(((w.frame + c * 53) % 260) / 10 * Math.PI) * 1.2;
        const open = (cc: number) => !w.isWall(cc, r) && !w.hasFloor(cc, r);
        this.floor(x + dx, fy + dy, th, w.def.theme, !!loose, c, r, open(c - 1), open(c + 1), !w.isWall(c, r + 1));
        if (w.rubble.has(`${c},${r}`)) this.rubble(x, fy, c, r, th);
      }
      const pl = w.plates.get(`${c},${r}`);
      if (pl) this.plate(x, fy, pl.pressed, pl.exit, th);
      const sp = w.spikes.get(`${c},${r}`);
      if (sp) this.spikes(x, fy, sp.ext);
      if (isItem(t)) {
        this.item(t, x + 32, fy, f + c * 17);
        lights.push([x + 32, fy - 8, 42, 0.6, false]);
      }
    });
    for (const d of w.debris) this.floor(d.c * TW + 2, d.y, th, w.def.theme, true, d.c, 0, true, true, true);

    this.drawStains(w, true);
    for (const a of [...w.enemies, w.player]) this.pool(w, a);
    for (const q of this.swords) {
      // těžiště meče je u záštity
      const cx = Math.cos(q.rot), cy = Math.sin(q.rot);
      drawSword(ctx, { x: q.x - cx * 10, y: q.y - cy * 10 }, { x: q.x + cx * 33, y: q.y + cy * 33 }, q.blood);
    }

    // postavy (mrtví vespod)
    const actors = [...w.enemies, w.player].sort((a, b) => (a.st === 'dead' ? 0 : 1) - (b.st === 'dead' ? 0 : 1));
    for (const a of actors) {
      if (Math.abs(w.roomOf(a)[0] - roomX) > 1 || a.y < camY - 60 || a.y > camY + VIEW_H + 160) continue;
      this.shadow(w, a);
      if (a.kind === 'drak') this.dragon(a, f);
      else drawActor(ctx, a, this.rig(a), k);
    }
    const p = this.rig(w.player).at(k);
    lights.push([p.x, p.y - 50, 105, 0.62, false]);
    for (const a of w.enemies) if (a.st !== 'dead') lights.push([a.x, a.y - 50, a.kind === 'drak' ? 190 : 80, 0.5, a.kind === 'drak']);

    cells((c, r, _t, x, fy) => {
      const b = w.blades.get(`${c},${r}`);
      if (b) this.blade(x + 32, fy, ((w.frame + k + b.phase) % 120) / 120, true);
      // přední řada bodců zakryje nohy
      const sp = w.spikes.get(`${c},${r}`);
      if (sp && sp.ext > 0.05) this.spikes(x + 4, fy + 4, sp.ext * 0.7);
    });
    this.drawParts(k);
    ctx.translate(ox, camY);
    this.light(lights, ox, camY, th, f, w.def.theme);
    ctx.restore();
  }

  private light(lights: [number, number, number, number, boolean][], ox: number, oy: number, th: ThemeColors, f: number, theme: Theme) {
    const lg = this.lightCv.getContext('2d')!;
    lg.setTransform(0.5, 0, 0, 0.5, 0, 0);
    lg.globalCompositeOperation = 'source-over';
    lg.clearRect(0, 0, VIEW_W, VIEW_H);
    lg.globalAlpha = th.darkA;
    lg.fillStyle = th.dark;
    lg.fillRect(0, 0, VIEW_W, VIEW_H);
    lg.globalAlpha = 1;
    lg.globalCompositeOperation = 'destination-out';
    for (const [x, y, rad, a] of lights) {
      const gr = lg.createRadialGradient(x - ox, y - oy, 0, x - ox, y - oy, rad);
      gr.addColorStop(0, `rgba(0,0,0,${a})`);
      gr.addColorStop(0.45, `rgba(0,0,0,${a * 0.6})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      lg.fillStyle = gr;
      lg.fillRect(x - ox - rad, y - oy - rad, rad * 2, rad * 2);
    }
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.lightCv, 0, 0, VIEW_W, VIEW_H);
    ctx.globalCompositeOperation = 'lighter';
    for (const [x, y, rad, a, warm] of lights) {
      if (!warm) continue;
      const gr = ctx.createRadialGradient(x - ox, y - oy, 0, x - ox, y - oy, rad);
      const s = theme === 'zahrada' ? '255,196,120' : th.glow;
      gr.addColorStop(0, `rgba(${s},${0.3 * a})`);
      gr.addColorStop(0.35, `rgba(${s},${0.1 * a})`);
      gr.addColorStop(1, `rgba(${s},0)`);
      ctx.fillStyle = gr;
      ctx.fillRect(x - ox - rad, y - oy - rad, rad * 2, rad * 2);
    }
    // vznášející se prach, světlušky nebo žhavé jiskry
    for (let i = 0; i < 22; i++) {
      const s = 0.12 + hash(i, 3) * 0.2;
      const up = theme === 'sluj' ? 1 : 0.25;
      const x = (hash(i, 1) * VIEW_W + Math.sin(f / 70 + i) * 26 + f * s * 0.4) % VIEW_W;
      const y = VIEW_H - ((hash(i, 2) * VIEW_H + f * s * up) % VIEW_H);
      const tw = 0.5 + 0.5 * Math.sin(f / 22 + i * 1.9);
      ctx.fillStyle = theme === 'zahrada' ? `rgba(200,255,140,${0.6 * tw * tw})` : theme === 'sluj' ? `rgba(255,140,50,${0.55 * tw})` : `rgba(255,225,180,${0.13 * tw})`;
      ctx.beginPath();
      ctx.arc(x, y, theme === 'zahrada' ? 1.5 : 1, 0, 7);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    const vg = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, 190, VIEW_W / 2, VIEW_H / 2, 400);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  private shadow(w: World, a: Actor) {
    if (a.st === 'hang' || a.st === 'climb' || a.st === 'climbDown') return;
    // stín na nejbližší podlaze pod postavou
    const c = Math.floor(a.x / TW);
    for (let r = Math.max(0, Math.floor((a.y - 4) / TH)); r < w.h; r++) {
      if (!w.support(c, r)) continue;
      const h = FY(r) - a.y;
      const s = clamp(1 - h / 170);
      this.ctx.fillStyle = `rgba(0,0,0,${0.42 * s})`;
      this.ctx.beginPath();
      this.ctx.ellipse(a.x, FY(r) + 0.5, (a.kind === 'drak' ? 90 : a.st === 'dead' ? 36 : 19) * (0.6 + 0.4 * s), 3.6, 0, 0, 7);
      this.ctx.fill();
      return;
    }
  }

  private drawParts(k: number) {
    const ctx = this.ctx;
    for (const q of this.parts) {
      const a = 1 - (q.t + k - 1) / q.life;
      const x = q.x + q.vx * (k - 1), y = q.y + q.vy * (k - 1);
      if (q.kind === 'blood') {
        ctx.strokeStyle = `rgba(${q.color},0.95)`;
        ctx.lineWidth = q.r * 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - q.vx * 1.3, y - q.vy * 1.3); ctx.stroke();
      } else if (q.kind === 'spark') {
        ctx.strokeStyle = `rgba(${q.color},${clamp(a)})`;
        ctx.lineWidth = q.r;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - q.vx * 2.4, y - q.vy * 2.4); ctx.stroke();
      } else {
        ctx.fillStyle = `rgba(${q.color},${clamp(a) * (q.kind === 'dust' ? 0.3 : 0.9)})`;
        ctx.beginPath(); ctx.arc(x, y, q.r, 0, 7); ctx.fill();
      }
    }
  }

  // ── prvky mapy ────────────────────────────────────────────────
  private floor(x: number, fy: number, th: ThemeColors, theme: Theme, loose: boolean, c: number, r: number, endL: boolean, endR: boolean, floating: boolean) {
    const g = this.ctx;
    const x0 = x + (loose ? 2 : 0), x1 = x + TW - (loose ? 2 : 0);
    if (floating) {
      // stín pod podlahou na zadní stěně
      const sh = g.createLinearGradient(0, fy + 13, 0, fy + 36);
      sh.addColorStop(0, 'rgba(0,0,0,0.42)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh;
      g.fillRect(x0, fy + 12, x1 - x0, 24);
    }
    const jag = (i: number) => (hash(c * 11 + i, r * 5) - 0.3) * 5;
    const L = (i: number) => x0 + (endL ? jag(i) : 0), R = (i: number) => x1 - (endR ? jag(i + 7) : 0);
    // přední hrana
    const gr = g.createLinearGradient(0, fy + 2, 0, fy + 14);
    gr.addColorStop(0, th.front); gr.addColorStop(1, th.frontLo);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(L(0), fy + 2); g.lineTo(R(0), fy + 2); g.lineTo(R(1), fy + 8); g.lineTo(R(2), fy + 13.5); g.lineTo(L(2), fy + 13.5); g.lineTo(L(1), fy + 8);
    g.fill();
    // vrchní plocha v mírném nadhledu
    const tg = g.createLinearGradient(0, fy - 5, 0, fy + 3);
    tg.addColorStop(0, th.front); tg.addColorStop(1, th.top);
    g.fillStyle = tg;
    g.beginPath();
    g.moveTo(L(0) + (endL ? 3 : 0), fy - 5); g.lineTo(R(0) - (endR ? 3 : 0), fy - 5); g.lineTo(R(0), fy + 3); g.lineTo(L(0), fy + 3);
    g.fill();
    g.fillStyle = th.topHi;
    g.globalAlpha = 0.75;
    g.fillRect(L(0), fy + 2.1, R(0) - L(0), 1.2);
    g.globalAlpha = 1;
    // spáry
    g.strokeStyle = 'rgba(0,0,0,0.38)';
    g.lineWidth = 1;
    g.beginPath();
    const s1 = x + 14 + hash(c, r) * 34;
    g.moveTo(s1 + 2, fy - 5); g.lineTo(s1, fy + 3); g.lineTo(s1, fy + 13);
    if (!loose) { g.moveTo(x1 + 1, fy - 5); g.lineTo(x1 - 0.5, fy + 3); g.lineTo(x1 - 0.5, fy + 13); }
    g.stroke();
    if (loose) {
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(x0, fy - 5); g.lineTo(x0, fy + 13); g.moveTo(x1, fy - 5); g.lineTo(x1, fy + 13);
      g.moveTo(x + 20, fy + 3); g.lineTo(x + 25, fy + 7); g.lineTo(x + 22, fy + 13);
      g.moveTo(x + 47, fy + 3); g.lineTo(x + 43, fy + 9);
      g.stroke();
    }
    if (theme === 'zahrada' && !loose) {
      g.strokeStyle = '#5f9455';
      g.lineWidth = 1.1;
      g.beginPath();
      for (let i = 0; i < 9; i++) {
        const gx = x + hash(i, c) * TW, h = 3 + hash(c, i) * 6;
        g.moveTo(gx, fy - 3); g.quadraticCurveTo(gx + 1, fy - 3 - h * 0.6, gx + (hash(i, c + 3) - 0.5) * 6, fy - 3 - h);
      }
      g.stroke();
    } else if (theme === 'sklep' && hash(c * 5, r * 3 + 1) > 0.6) {
      g.fillStyle = 'rgba(96,142,98,0.55)';
      for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(x + 8 + hash(i, c) * 40, fy + 4 + hash(c, i) * 3, 4 + hash(i, r) * 4, 2, 0, 0, 7); g.fill(); }
    }
    if (floating && !loose) {
      // krakorec u konce římsy
      for (const [end, bx, s] of [[endL, x0 + 9, 1], [endR, x1 - 9, -1]] as const) {
        if (!end) continue;
        g.fillStyle = th.frontLo;
        g.beginPath(); g.moveTo(bx - 4 * s, fy + 13); g.lineTo(bx + 13 * s, fy + 13); g.quadraticCurveTo(bx + 11 * s, fy + 24, bx + 1 * s, fy + 26); g.fill();
      }
    }
  }

  private rubble(x: number, fy: number, c: number, r: number, th: ThemeColors) {
    const g = this.ctx;
    for (let i = 0; i < 9; i++) {
      const rx = x + 8 + hash(c * 3 + i, r) * 46, s = 2.5 + hash(i, c + r) * 5;
      g.fillStyle = i % 2 ? th.front : th.top;
      g.beginPath();
      g.moveTo(rx - s, fy + 1); g.lineTo(rx - s * 0.6, fy - s); g.lineTo(rx + s * 0.5, fy - s * 1.1); g.lineTo(rx + s, fy + 1);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 0.7; g.stroke();
    }
  }

  private pillar(x: number, top: number, fy: number, th: ThemeColors) {
    const g = this.ctx;
    const y0 = top + 1;
    const gr = g.createLinearGradient(x + 20, 0, x + 44, 0);
    gr.addColorStop(0, th.frontLo); gr.addColorStop(0.32, th.top); gr.addColorStop(0.6, th.front); gr.addColorStop(1, th.frontLo);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x + 26, y0, 26, fy - y0 - 4);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x + 22, y0 + 10); g.quadraticCurveTo(x + 19, (y0 + fy) / 2, x + 21, fy - 10); g.lineTo(x + 43, fy - 10); g.quadraticCurveTo(x + 45, (y0 + fy) / 2, x + 42, y0 + 10);
    g.fill();
    for (const [px, py, pw, ph] of [[14, y0, 36, 5], [17, y0 + 5, 30, 6], [17, fy - 12, 30, 6], [13, fy - 7, 38, 6]]) {
      g.beginPath(); g.roundRect(x + px, py, pw, ph, 1.5); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 0.8; g.stroke();
    }
  }

  private torch(x: number, y: number, f: number, seed: number) {
    const g = this.ctx;
    g.strokeStyle = '#24232a'; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x, y + 30); g.lineTo(x, y + 12); g.stroke();
    g.fillStyle = '#4b2f1b';
    g.beginPath(); g.moveTo(x - 4, y); g.lineTo(x + 4, y); g.lineTo(x + 2, y + 24); g.lineTo(x - 2, y + 24); g.fill();
    g.fillStyle = '#6a6a74'; g.fillRect(x - 6, y + 3, 12, 3); g.fillRect(x - 4, y + 15, 8, 2.5);
    const flame = (h: number, wd: number, color: string, s: number) => {
      const sw = Math.sin(f * 0.17 + s + seed) * 2.6 + Math.sin(f * 0.31 + s * 2) * 1.4;
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(x - wd, y - 1);
      g.bezierCurveTo(x - wd * 1.35, y - h * 0.5, x - wd * 0.2 + sw * 0.4, y - h * 0.6, x + sw, y - h);
      g.bezierCurveTo(x + wd * 0.5 + sw * 0.5, y - h * 0.6, x + wd * 1.4, y - h * 0.45, x + wd, y - 1);
      g.quadraticCurveTo(x, y + 3, x - wd, y - 1);
      g.fill();
    };
    const n = flicker(f, seed);
    flame(20 + n * 11, 6.4, '#e2571c', 0);
    flame(15 + n * 8, 4.6, '#ff9d2e', 1.3);
    flame(8 + n * 5, 2.7, '#fff0b0', 2.1);
    for (let i = 0; i < 3; i++) {
      const q = ((f * 0.013 + i / 3 + seed) % 1 + 1) % 1;
      g.fillStyle = `rgba(255,190,90,${(1 - q) * 0.8})`;
      g.fillRect(x + Math.sin(q * 9 + i * 2 + seed) * 6, y - 20 - q * 42, 1.3, 1.3);
    }
  }

  /** Košatý strom s lucernou; kmen vždy dosáhne až na zem (ground). */
  private lantern(x: number, fy: number, f: number, seed: number, ground: number) {
    const g = this.ctx;
    const gr = g.createLinearGradient(x - 14, 0, x + 6, 0);
    gr.addColorStop(0, '#1b1614'); gr.addColorStop(0.5, '#4a372a'); gr.addColorStop(1, '#241b17');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x - 17, ground); g.quadraticCurveTo(x - 10, ground - 12, x - 9, fy - 88); g.lineTo(x - 2, fy - 88);
    g.quadraticCurveTo(x - 2, ground - 12, x + 6, ground); g.fill();
    g.strokeStyle = '#2b2119'; g.lineWidth = 3.4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 5, fy - 78); g.quadraticCurveTo(x + 2, fy - 94, x + 12, fy - 97); g.stroke();
    for (let i = 0; i < 90; i++) {
      const a = hash(i, seed) * 6.28, d = Math.sqrt(hash(seed + 3, i));
      const lx = x - 6 + Math.cos(a) * d * 34, ly = fy - 104 + Math.sin(a) * d * 23;
      const lit = ly < fy - 108 ? 1 : 0;
      g.fillStyle = ['#1f4030', '#2a5540', '#35694c', '#417c57'][Math.floor(hash(i, seed + 9) * 3) + lit];
      g.beginPath(); g.ellipse(lx, ly, 5.6, 3.6, hash(i, 4) * 3, 0, 7); g.fill();
    }
    const sw = Math.sin(f / 38 + seed) * 2.5;
    g.strokeStyle = '#19151a'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x + 8, fy - 96); g.lineTo(x + 8 + sw, fy - 76); g.stroke();
    g.fillStyle = '#ffd98a';
    g.beginPath(); g.roundRect(x + 3 + sw, fy - 75, 10, 13, 3); g.fill();
    g.strokeStyle = '#2c2420'; g.lineWidth = 1.5; g.stroke();
    g.beginPath(); g.moveTo(x + 8 + sw, fy - 75); g.lineTo(x + 8 + sw, fy - 62); g.stroke();
  }

  private window(x: number, y: number) {
    const g = this.ctx;
    const arch = (r: number, h: number) => {
      g.beginPath(); g.moveTo(x - r, y + h); g.lineTo(x - r, y + 16); g.quadraticCurveTo(x - r, y + 2, x, y - r + 12); g.quadraticCurveTo(x + r, y + 2, x + r, y + 16); g.lineTo(x + r, y + h); g.closePath();
    };
    g.fillStyle = 'rgba(235,205,160,0.28)'; arch(21, 58); g.fill();
    const sky = g.createLinearGradient(0, y, 0, y + 54);
    sky.addColorStop(0, '#16275a'); sky.addColorStop(1, '#5a6f9f');
    g.fillStyle = sky; arch(16, 54); g.fill();
    g.save(); g.clip();
    g.fillStyle = '#f4efd8'; g.beginPath(); g.arc(x + 6, y + 18, 4.4, 0, 7); g.fill();
    g.fillStyle = '#22335c'; g.beginPath(); g.moveTo(x - 17, y + 54); g.lineTo(x - 17, y + 44); g.quadraticCurveTo(x - 4, y + 34, x + 17, y + 46); g.lineTo(x + 17, y + 54); g.fill();
    g.restore();
    g.strokeStyle = '#2a1f1c'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, y - 3); g.lineTo(x, y + 54); g.moveTo(x - 16, y + 22); g.lineTo(x + 16, y + 22); g.moveTo(x - 16, y + 38); g.lineTo(x + 16, y + 38); g.stroke();
    // měsíční světlo na stěně
    g.fillStyle = 'rgba(150,180,255,0.07)';
    g.beginPath(); g.moveTo(x - 16, y + 12); g.lineTo(x + 16, y + 12); g.lineTo(x + 52, y + 96); g.lineTo(x - 2, y + 96); g.fill();
  }

  private door(x: number, fy: number, open: number, th: ThemeColors) {
    const g = this.ctx;
    const cx = x + 32, h = 96, r = 24;
    const arch = (rr: number, hh: number) => { g.beginPath(); g.moveTo(cx - rr, fy); g.lineTo(cx - rr, fy - hh + rr); g.arc(cx, fy - hh + rr, rr, Math.PI, 0); g.lineTo(cx + rr, fy); g.closePath(); };
    g.fillStyle = th.front; arch(r + 7, h + 7); g.fill();
    g.strokeStyle = th.topHi; g.globalAlpha = 0.5; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
    g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI + (i / 8) * Math.PI, yy = fy - h + r;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r, yy + Math.sin(a) * r); g.lineTo(cx + Math.cos(a) * (r + 7), yy + Math.sin(a) * (r + 7)); g.stroke();
    }
    g.save();
    arch(r, h); g.clip();
    const gr = g.createLinearGradient(0, fy - h, 0, fy);
    gr.addColorStop(0, '#fff6d2'); gr.addColorStop(1, '#e39a45');
    g.fillStyle = gr; g.fillRect(cx - r, fy - h, r * 2, h);
    for (let i = 0; i < 6; i++) {
      // schody vzhůru do světla
      g.fillStyle = `rgba(120,70,30,${0.55 - i * 0.08})`;
      g.fillRect(cx - r + i * 2.5, fy - 4 - i * 8, (r - i * 2.5) * 2, 4.5);
    }
    // dubová vrata se zdvihají
    const up = h * open * 0.94;
    g.translate(0, -up);
    g.fillStyle = '#5b3d25'; g.fillRect(cx - r, fy - h, r * 2, h);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = i % 2 ? '#684729' : '#4f3520';
      g.fillRect(cx - r + i * 8, fy - h, 7.2, h);
    }
    g.fillStyle = '#2b2a30';
    for (const yy of [18, 50, 80]) g.fillRect(cx - r, fy - h + yy, r * 2, 5);
    g.fillStyle = '#8a8d99';
    for (const yy of [20.5, 52.5, 82.5]) for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(cx - r + 4 + i * 8, fy - h + yy, 1.3, 0, 7); g.fill(); }
    g.restore();
  }

  private plate(x: number, fy: number, pressed: boolean, exit: boolean, th: ThemeColors) {
    const g = this.ctx;
    const h = pressed ? 0.8 : 4.5;
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.beginPath(); g.roundRect(x + 7, fy - 3, TW - 14, 6, 1.5); g.fill();
    g.fillStyle = exit ? '#8d6a24' : th.frontLo;
    g.fillRect(x + 10, fy - h + 1, TW - 20, h + 1);
    g.fillStyle = exit ? (pressed ? '#ffe08a' : '#dcb044') : th.topHi;
    g.beginPath(); g.moveTo(x + 13, fy - h - 3); g.lineTo(x + TW - 13, fy - h - 3); g.lineTo(x + TW - 10, fy - h + 1.5); g.lineTo(x + 10, fy - h + 1.5); g.fill();
  }

  private spikes(x: number, fy: number, ext: number) {
    const g = this.ctx;
    for (let i = 0; i < 5; i++) {
      const sx = x + 8 + i * 12;
      g.fillStyle = 'rgba(0,0,0,0.7)';
      g.beginPath(); g.ellipse(sx, fy - 0.5, 3.6, 1.4, 0, 0, 7); g.fill();
      if (ext < 0.03) continue;
      const h = (24 + (i % 2) * 6) * ext;
      const gr = g.createLinearGradient(sx - 3, 0, sx + 3, 0);
      gr.addColorStop(0, '#eef2f8'); gr.addColorStop(0.5, '#a5adbd'); gr.addColorStop(1, '#525a6b');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(sx - 3, fy); g.quadraticCurveTo(sx - 1.4, fy - h * 0.5, sx, fy - h); g.quadraticCurveTo(sx + 1.4, fy - h * 0.5, sx + 3, fy); g.fill();
    }
  }

  private gate(cx: number, top: number, fy: number, open: number) {
    const g = this.ctx;
    const y0 = top + 2, full = fy - y0;
    const e = open * open * (3 - 2 * open);
    const lift = full * e * 0.88;
    g.fillStyle = '#17161c'; g.fillRect(cx - 14, y0 - 2, 28, 5);
    g.save();
    g.beginPath(); g.rect(cx - 16, y0, 32, full + 2); g.clip();
    g.translate(0, -lift);
    for (let i = -2; i <= 2; i++) {
      const gr = g.createLinearGradient(cx + i * 5 - 1.6, 0, cx + i * 5 + 1.6, 0);
      gr.addColorStop(0, '#a9afbd'); gr.addColorStop(0.5, '#6b7080'); gr.addColorStop(1, '#2e313c');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(cx + i * 5 - 1.5, y0); g.lineTo(cx + i * 5 + 1.5, y0); g.lineTo(cx + i * 5 + 1.5, fy - 7); g.lineTo(cx + i * 5, fy); g.lineTo(cx + i * 5 - 1.5, fy - 7); g.fill();
    }
    for (let yy = y0 + 14; yy < fy - 8; yy += 22) {
      g.fillStyle = '#4b4f5d'; g.fillRect(cx - 13, yy, 26, 3.6);
      g.fillStyle = '#9ba2b2'; g.fillRect(cx - 13, yy, 26, 1);
    }
    g.restore();
  }

  /** Mlýnek: zadní rám a zuby; přední polovina se kreslí přes postavu. */
  private blade(cx: number, fy: number, ph: number, front: boolean) {
    const g = this.ctx;
    // sevřeno prvních 10 snímků ze 120, předtím se zuby varovně napřáhnou
    const closed = ph < 0.083 ? 1 : ph < 0.26 ? 1 - Math.pow((ph - 0.083) / 0.177, 0.7) : ph > 0.95 ? Math.pow((ph - 0.95) / 0.05, 3) * 0.8 : ph > 0.8 ? -0.12 * Math.sin(((ph - 0.8) / 0.15) * Math.PI) : 0;
    const topY = fy - 100;
    if (!front) {
      for (const px of [cx - 29, cx + 23]) {
        const pg = g.createLinearGradient(px, 0, px + 6, 0);
        pg.addColorStop(0, '#6a6d7b'); pg.addColorStop(0.4, '#454854'); pg.addColorStop(1, '#1c1d24');
        g.fillStyle = pg; g.fillRect(px, topY - 3, 6, 103);
      }
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(cx - 23, topY, 46, 100);
      g.fillStyle = '#2f2e38'; g.fillRect(cx - 32, topY - 8, 64, 11);
      g.fillStyle = '#777a88'; g.fillRect(cx - 32, topY - 8, 64, 1.6);
    }
    const s = front ? 1 : -1;
    // horní čelist jde shora, spodní zdola
    for (const [y, d, reach] of [[topY, 1, 53], [fy + 1, -1, 40]] as const) {
      const r = reach * Math.max(0.12, 0.2 + closed * 0.8);
      const gr = g.createLinearGradient(cx - 24, y, cx + 24, y + d * r);
      gr.addColorStop(0, '#f2f5fb'); gr.addColorStop(0.5, '#a4acbd'); gr.addColorStop(1, '#565d6e');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(cx - 24, y);
      for (let i = 0; i < 4; i++) {
        const tx = cx - 24 + i * 12;
        if ((i % 2 === 0) === (s > 0)) { g.lineTo(tx, y); g.lineTo(tx + 6, y + d * r); g.lineTo(tx + 12, y); }
        else g.lineTo(tx + 12, y);
      }
      g.lineTo(cx + 24, y - d * 3); g.lineTo(cx - 24, y - d * 3);
      g.fill();
      g.strokeStyle = 'rgba(15,12,18,0.5)'; g.lineWidth = 0.8; g.stroke();
    }
  }

  private item(t: string, x: number, fy: number, f: number) {
    const g = this.ctx;
    const gl = (Math.sin(f / 16) + 1) / 2;
    if (t === '/') {
      g.save();
      g.translate(x, fy - 3); g.rotate(-0.05);
      g.fillStyle = '#e9eef7'; g.beginPath(); g.moveTo(-10, -1.6); g.lineTo(26, -1.4); g.lineTo(31, 0); g.lineTo(26, 1.4); g.lineTo(-10, 1.6); g.fill();
      g.fillStyle = '#d6ab42'; g.beginPath(); g.roundRect(-13, -6, 3, 12, 1.4); g.fill();
      g.fillStyle = '#6b3b2a'; g.fillRect(-21, -1.4, 8, 2.8);
      g.fillStyle = '#d6ab42'; g.beginPath(); g.arc(-22.5, 0, 2.3, 0, 7); g.fill();
      const q = (f % 110) / 40;
      if (q < 1) { g.fillStyle = `rgba(255,255,255,${Math.sin(q * Math.PI)})`; g.beginPath(); g.ellipse(-8 + q * 36, 0, 5, 1.3, 0, 0, 7); g.ellipse(-8 + q * 36, 0, 1, 5, 0, 0, 7); g.fill(); }
      g.restore();
      return;
    }
    const col = t === '+' ? ['#ff5a62', '#a3142b', '255,90,90'] : t === '&' ? ['#7bf08e', '#1b8a3f', '110,255,140'] : ['#7f9bff', '#2b3fae', '120,150,255'];
    const s = t === '&' ? 1.35 : 1;
    const glow = g.createRadialGradient(x, fy - 8 * s, 1, x, fy - 8 * s, 22 * s);
    glow.addColorStop(0, `rgba(${col[2]},${0.3 + gl * 0.2})`); glow.addColorStop(1, `rgba(${col[2]},0)`);
    g.fillStyle = glow; g.fillRect(x - 30, fy - 38, 60, 44);
    g.save(); g.translate(x, fy); g.scale(s, s);
    const bg = g.createRadialGradient(-2, -9, 1, 0, -7, 9);
    bg.addColorStop(0, col[0]); bg.addColorStop(1, col[1]);
    g.fillStyle = 'rgba(210,230,245,0.45)';
    g.beginPath(); g.moveTo(-2.4, -19); g.lineTo(-2.4, -13.5); g.bezierCurveTo(-11, -10, -9, 0, -5, 0); g.lineTo(5, 0); g.bezierCurveTo(9, 0, 11, -10, 2.4, -13.5); g.lineTo(2.4, -19); g.fill();
    g.fillStyle = bg;
    g.beginPath(); g.moveTo(-6.6, -8); g.bezierCurveTo(-8, -3, -6, -1, -4.6, -1); g.lineTo(4.6, -1); g.bezierCurveTo(6, -1, 8, -3, 6.6, -8); g.quadraticCurveTo(0, -9.5 + Math.sin(f / 13), -6.6, -8); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.65)'; g.beginPath(); g.ellipse(-4, -7, 1, 3, 0.4, 0, 7); g.fill();
    for (let i = 0; i < 3; i++) { const q = (f / 50 + i / 3) % 1; g.fillStyle = `rgba(255,255,255,${0.7 * (1 - q)})`; g.beginPath(); g.arc(-3 + i * 3, -2 - q * 6, 0.8, 0, 7); g.fill(); }
    g.fillStyle = '#8c6239'; g.fillRect(-3, -22, 6, 4);
    g.restore();
  }

  private princess(x: number, fy: number, f: number, free: boolean) {
    const g = this.ctx;
    const br = Math.sin(f / 26) * 0.6;
    const ink = () => { g.strokeStyle = 'rgba(20,10,24,0.55)'; g.lineWidth = 0.9; g.stroke(); };
    g.save(); g.translate(x, fy); g.scale(-1, 1);
    // vlasy
    g.fillStyle = '#c98f3a';
    g.beginPath(); g.moveTo(-2, -93); g.bezierCurveTo(-13, -88, -9, -66, -14, -50 + br); g.quadraticCurveTo(-4, -52, 1, -72); g.fill(); ink();
    // šaty
    const gr = g.createLinearGradient(-20, 0, 22, 0);
    gr.addColorStop(0, '#4c5fae'); gr.addColorStop(0.45, '#8fa3e8'); gr.addColorStop(1, '#5666b4');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(-5, -53); g.bezierCurveTo(-9, -34, -20, -14, -23, 1); g.quadraticCurveTo(0, 4, 20, 1); g.bezierCurveTo(16, -18, 8, -36, 5, -53); g.fill(); ink();
    g.strokeStyle = 'rgba(30,35,90,0.35)'; g.lineWidth = 1.2;
    for (const d of [-10, -2, 7]) { g.beginPath(); g.moveTo(d * 0.3, -48); g.quadraticCurveTo(d * 0.8, -24, d * 1.5, 0); g.stroke(); }
    g.fillStyle = '#e9c566'; g.beginPath(); g.moveTo(-23, 1); g.quadraticCurveTo(0, 4, 20, 1); g.lineTo(19.4, -3); g.quadraticCurveTo(0, 0, -22, -3); g.fill();
    g.fillStyle = '#7388d6'; g.beginPath(); g.moveTo(-5.5, -52); g.quadraticCurveTo(-8, -66, -5, -76); g.lineTo(3, -77); g.quadraticCurveTo(9, -68, 5.5, -52); g.fill(); ink();
    g.fillStyle = '#e9c566'; g.fillRect(-6, -54, 12, 3);
    // hlava
    g.fillStyle = '#f0c7a6';
    g.fillRect(-2, -80, 4.5, 6);
    g.beginPath(); g.moveTo(-3, -94); g.quadraticCurveTo(6, -95, 5.8, -89); g.lineTo(7.6, -86.4); g.quadraticCurveTo(6.6, -85.2, 6, -84.6); g.quadraticCurveTo(5.6, -80, 1.8, -80); g.quadraticCurveTo(-4, -82, -3, -94); g.fill(); ink();
    g.fillStyle = '#28160f'; g.beginPath(); g.ellipse(4, -88, 0.8, 1.2, 0, 0, 7); g.fill();
    g.fillStyle = '#c0504a'; g.fillRect(4.6, -83.6, 1.8, 0.9);
    g.fillStyle = '#dca548'; g.beginPath(); g.moveTo(5.6, -92); g.bezierCurveTo(3, -101, -9, -99, -8, -87); g.quadraticCurveTo(-6, -80, -3, -80); g.quadraticCurveTo(-3, -90, 5.6, -92); g.fill(); ink();
    g.fillStyle = '#ffd75c'; g.beginPath(); g.moveTo(-7, -95); g.lineTo(-7, -101); g.lineTo(-4, -98); g.lineTo(-1.4, -103); g.lineTo(1.2, -98); g.lineTo(4.4, -100.6); g.lineTo(4, -94.6); g.fill(); ink();
    // ruce
    const wave = free ? Math.sin(f / 9) * 5 : 0;
    g.lineCap = 'round'; g.lineWidth = 5.4; g.strokeStyle = '#8fa3e8';
    g.beginPath(); g.moveTo(0, -72);
    if (free) { g.lineTo(11, -80); g.lineTo(14 + wave * 0.5, -91); } else { g.lineTo(7, -61); g.lineTo(9, -70); }
    g.stroke();
    g.fillStyle = '#f0c7a6'; g.beginPath(); g.arc(free ? 14.6 + wave * 0.7 : 9.4, free ? -95 : -73, 2.6, 0, 7); g.fill();
    g.restore();
  }

  private dragon(a: Actor, f: number) {
    const g = this.ctx;
    const dead = a.st === 'dead';
    const kd = dead ? clamp(a.deadT / 50) : 0;
    const k = kd * kd * (3 - 2 * kd);
    const br = dead ? 0 : Math.sin(f / 24);
    const flash = a.hitFlash > 0 && a.hitFlash % 6 < 3;
    const C = (s: string) => (flash ? '#fff1da' : s);
    const ink = () => { g.strokeStyle = 'rgba(12,8,8,0.6)'; g.lineWidth = 1.2; g.stroke(); };
    g.save();
    // místní souřadnice: hráč je vždy vpravo (+x), střed trupu 120 za hlavami
    g.translate(a.x - a.dir * 120, a.y);
    g.scale(a.dir, 1);
    const by = -58 + k * 26 + br * 1.2;
    // ocas
    const tail = Math.sin(f / 30) * 10 * (1 - k);
    g.fillStyle = C('#2f5638');
    g.beginPath();
    g.moveTo(-42, by - 14);
    g.bezierCurveTo(-95, by + 4, -112, -14, -150, -26 - tail);
    g.lineTo(-164, -40 - tail); g.lineTo(-158, -22 - tail); g.lineTo(-166, -10 - tail); g.lineTo(-148, -16 - tail);
    g.bezierCurveTo(-112, 6, -80, 2, -30, by + 36);
    g.fill(); ink();
    // zadní křídlo a přední křídlo
    const wing = (o: number, col: string, vein: string) => {
      const gust = a.st === 'block' ? (a.t < 14 ? -34 * Math.sin((a.t / 14) * 1.57) : a.t < 20 ? -34 + (a.t - 14) * 17 : 68 * (1 - (a.t - 20) / 14)) : 0;
      const fl = (Math.sin(f / 28 + o) * 12 - 6 - gust) * (1 - k);
      const tipY = by - 118 - fl + k * 112;
      g.fillStyle = C(col);
      g.beginPath();
      g.moveTo(-4 + o * 14, by - 30);
      g.quadraticCurveTo(-20, by - 90 + k * 60, -58 + o * 10, tipY);
      g.quadraticCurveTo(-74, tipY + 40, -112, tipY + 38);
      g.quadraticCurveTo(-92, tipY + 58, -110, tipY + 82);
      g.quadraticCurveTo(-80, tipY + 78, -72, tipY + 104);
      g.quadraticCurveTo(-46, by - 30, -22, by - 8);
      g.fill(); ink();
      g.strokeStyle = vein; g.lineWidth = 2.6;
      for (const [vx, vy] of [[-112, tipY + 38], [-110, tipY + 82], [-72, tipY + 104]]) { g.beginPath(); g.moveTo(-58 + o * 10, tipY); g.quadraticCurveTo((vx - 58) / 2, (vy + tipY) / 2 - 8, vx, vy); g.stroke(); }
    };
    wing(1, '#4a2a2c', 'rgba(20,14,14,0.45)');
    // nohy
    const leg = (x: number, col: string) => {
      g.fillStyle = C(col);
      g.beginPath(); g.ellipse(x, by + 24, 19, 25 - k * 8, 0.2, 0, 7); g.fill(); ink();
      g.beginPath(); g.moveTo(x - 7, by + 34); g.lineTo(x - 5, -5); g.quadraticCurveTo(x + 4, -11, x + 22, 0); g.lineTo(x - 11, 0); g.lineTo(x - 13, -8); g.lineTo(x + 5, by + 34); g.fill(); ink();
      g.fillStyle = '#e8dcb8';
      for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(x + 8 + i * 6, -3); g.lineTo(x + 15 + i * 6, 0.5); g.lineTo(x + 7 + i * 6, 0.5); g.fill(); }
    };
    leg(-28, '#294b31'); leg(34, '#294b31');
    // trup
    const bg = g.createLinearGradient(0, by - 44, 0, by + 40);
    bg.addColorStop(0, C('#5f9a58')); bg.addColorStop(0.55, C('#3c6d42')); bg.addColorStop(1, C('#24452e'));
    g.fillStyle = bg;
    g.beginPath(); g.ellipse(0, by, 70 + br, 40 - k * 6 + br, -0.06, 0, 7); g.fill(); ink();
    g.save();
    g.beginPath(); g.ellipse(0, by, 69, 39 - k * 6, -0.06, 0, 7); g.clip();
    g.fillStyle = C('#d9b96a');
    g.beginPath(); g.ellipse(20, by + 34, 58, 24, -0.1, 0, 7); g.fill();
    g.strokeStyle = 'rgba(90,60,20,0.45)'; g.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(-22 + i * 13, by + 8, 34, 0.9, 2.1); g.stroke(); }
    g.strokeStyle = 'rgba(15,35,20,0.35)'; g.lineWidth = 1;
    for (let r = 0; r < 5; r++) for (let i = 0; i < 13; i++) { g.beginPath(); g.arc(-66 + i * 11 + (r % 2) * 5.5, by - 34 + r * 9, 5, 0.3, 2.8); g.stroke(); }
    g.restore();
    leg(-14, '#3c6d42'); leg(48, '#3c6d42');
    wing(0, '#7a3a34', 'rgba(35,12,12,0.5)');
    // tři krky; útočí vždy jedna hlava
    const { hit, end } = strikeTiming('drak');
    // −1 = plný nápřah, 1 = zakousnuto
    // odražená hlava odskočí plynule, ne naráz
    const strike = a.st === 'recoil' ? Math.max(0, 1 - a.t / 7) : a.st !== 'strike' ? 0
      : a.t < hit - 7 ? -Math.sin(clamp(a.t / 22) * 1.57)
      : a.t < hit ? -1 + 2 * ((a.t - hit + 7) / 7) ** 2
      : a.t < end - 12 ? 1 : Math.max(0, (end - a.t) / 12);
    const dazed = a.st === 'recoil' ? Math.min(1, a.t / 5, (62 - a.t) / 12) : 0;
    const flinch = a.hitFlash > 0 ? a.hitFlash / 12 : 0;
    const active = a.combo % 3;
    const reach = clamp(a.landDur - 6, 40, 104); // kam hlava dokousne
    for (const i of [0, 2, 1]) {
      const act = i === active ? strike : 0;
      const daze = i === active ? dazed : 0;
      const wind = Math.max(0, -act), bite = Math.max(0, act);
      const open = Math.max(daze, a.st === 'strike' && a.t > hit ? bite : 0);
      const sway = Math.sin(f / 21 + i * 2.1) * 6 * (1 - k);
      const sx = 46 - i * 5, sy = by - 20 + i * 5;
      const hx = 96 + [-12, 6, 14][i] - wind * 30 + bite * (reach - 10 - [-12, 6, 14][i]) + daze * 22 - flinch * 7 + Math.cos(f / 27 + i) * 4 * (1 - k) + k * 20;
      const rest = [-152, -118, -84][i];
      const hy = rest + (-56 - rest) * bite + (-36 - rest) * daze - wind * 16 + sway * (1 - open * 0.7) + Math.sin(f / 5) * wind * 1.4 + k * (-14 - rest + i * 2 - 8);
      // krk jako zužující se pás
      const n = 14;
      const L: [number, number][] = [], R: [number, number][] = [];
      const c1: [number, number] = [sx + 34, sy - 34 - (2 - i) * 16 + k * 50], c2: [number, number] = [hx - 46, hy - 6 + (i === 0 ? 10 : 0)];
      const at = (t: number): [number, number] => { const u = 1 - t; return [u * u * u * sx + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * hx, u * u * u * sy + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * hy]; };
      for (let q = 0; q <= n; q++) {
        const [px, py] = at(q / n), [qx, qy] = at(Math.min(1, q / n + 0.02)), [ox, oy] = at(Math.max(0, q / n - 0.02));
        const an = Math.atan2(qy - oy, qx - ox), wd = 13.5 - 6.5 * (q / n);
        L.push([px + Math.sin(an) * wd, py - Math.cos(an) * wd]); R.push([px - Math.sin(an) * wd, py + Math.cos(an) * wd]);
      }
      g.fillStyle = C(['#3a6a40', '#4a8049', '#569153'][i]);
      g.beginPath(); L.forEach((q, m) => (m ? g.lineTo(...q) : g.moveTo(...q))); [...R].reverse().forEach((q) => g.lineTo(...q)); g.fill(); ink();
      // břišní pláty a hřeben
      g.strokeStyle = C('#d9b96a'); g.lineWidth = 3;
      g.beginPath(); R.forEach(([px, py], m) => { if (m) { g.moveTo(px, py); g.lineTo(px + (L[m][0] - px) * 0.28, py + (L[m][1] - py) * 0.28); } }); g.stroke();
      g.fillStyle = C('#a3402f');
      for (let m = 1; m < n; m += 2) { const [px, py] = L[m], [qx, qy] = L[m + 1]; g.beginPath(); g.moveTo(px, py); g.lineTo((px + qx) / 2 + (px - R[m][0]) * 0.45, (py + qy) / 2 + (py - R[m][1]) * 0.45); g.lineTo(qx, qy); g.fill(); }
      // hlava
      g.save(); g.translate(hx, hy); g.rotate(0.08 - wind * 0.3 + bite * 0.2 + daze * (0.35 + Math.sin(f / 7) * 0.12) + k * 0.3 + sway * 0.012);
      const snap = a.st === 'strike' && a.t >= hit ? 0.25 : 1; // po sklapnutí čelistí
      const jaw = 0.12 + bite * 0.6 * snap + wind * 0.5 + daze * 0.35 + (dead ? 0.1 : 0);
      if (wind > 0.05 && !dead) {
        // žár v hrdle ohlašuje kousnutí
        const gl = g.createRadialGradient(12, 3, 0, 12, 3, 30);
        gl.addColorStop(0, `rgba(255,214,110,${0.95 * wind})`); gl.addColorStop(0.4, `rgba(255,120,30,${0.55 * wind})`); gl.addColorStop(1, 'rgba(255,70,10,0)');
        g.fillStyle = gl; g.beginPath(); g.arc(12, 3, 30, 0, 7); g.fill();
      }
      if (daze > 0.2) { g.strokeStyle = '#c2455a'; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(22, 5); g.quadraticCurveTo(30, 12, 27 + Math.sin(f / 9) * 3, 20); g.stroke(); }
      g.save(); g.rotate(jaw);
      g.fillStyle = C('#2f5a38'); g.beginPath(); g.moveTo(-8, 3); g.quadraticCurveTo(12, 13, 31, 5); g.lineTo(29, 2); g.lineTo(-4, -2); g.fill(); ink();
      g.fillStyle = '#f3ecd6'; for (let q = 0; q < 5; q++) { g.beginPath(); g.moveTo(9 + q * 4.4, 4.4); g.lineTo(11 + q * 4.4, -1); g.lineTo(13 + q * 4.4, 4.2); g.fill(); }
      g.restore();
      g.strokeStyle = C('#e6d9b4'); g.lineCap = 'round';
      for (const [hh, wl] of [[-21, 3.6], [-15, 2.6]]) { g.lineWidth = wl; g.beginPath(); g.moveTo(-5, -7); g.quadraticCurveTo(-16, -12, -24, hh); g.stroke(); }
      g.fillStyle = C(['#457a49', '#56904f', '#66a35c'][i]);
      g.beginPath(); g.moveTo(-12, 2); g.quadraticCurveTo(-12, -11, 1, -12); g.quadraticCurveTo(9, -12, 14, -6); g.quadraticCurveTo(25, -8, 34, -3); g.quadraticCurveTo(36, 2, 31, 4); g.quadraticCurveTo(12, 3, 4, 6); g.quadraticCurveTo(-8, 8, -12, 2); g.fill(); ink();
      g.fillStyle = '#f3ecd6'; for (let q = 0; q < 5; q++) { g.beginPath(); g.moveTo(12 + q * 4.4, 3); g.lineTo(14 + q * 4.4, 8); g.lineTo(16 + q * 4.4, 3.2); g.fill(); }
      g.fillStyle = '#1c120d'; g.beginPath(); g.ellipse(30, -2.4, 1.5, 1, 0, 0, 7); g.fill();
      if (dead) { g.strokeStyle = '#1c120d'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(3, -5); g.lineTo(9, -5); g.stroke(); }
      else { g.fillStyle = wind > 0.4 ? '#ff5a2a' : '#ffd23c'; g.beginPath(); g.ellipse(6, -5.4, 3.5, daze > 0.3 ? 1 : 2.5, 0.2, 0, 7); g.fill(); g.fillStyle = '#1c0d08'; g.beginPath(); g.ellipse(6.8, -5.4, 0.9, daze > 0.3 ? 0.9 : 2.3, 0, 0, 7); g.fill(); g.fillStyle = C('#2f5a38'); g.beginPath(); g.moveTo(1, -9); g.lineTo(11, -6.6); g.lineTo(2, -6); g.fill(); }
      if (daze > 0.3) {
        g.fillStyle = '#ffe28a';
        for (let q = 0; q < 3; q++) { const an = f / 9 + q * 2.1; g.beginPath(); g.arc(4 + Math.cos(an) * 17, -19 + Math.sin(an) * 4.5, 1.9, 0, 7); g.fill(); }
      }
      if (act > 0.3 && a.t < hit + 5 && !dead) {
        for (let q = 0; q < 7; q++) {
          const m = ((f * 0.09 + q / 7) % 1);
          g.fillStyle = `rgba(255,${200 - m * 130},${70 - m * 50},${(1 - m) * 0.85})`;
          g.beginPath(); g.arc(34 + m * 34, 5 + Math.sin(q * 2.4 + f * 0.3) * m * 9 + m * 5, 3 + m * 7, 0, 7); g.fill();
        }
      }
      g.restore();
    }
    g.restore();
  }

  /** Oblast obrazovky v herních bodech; 3D hra kreslí ukazatele přes celé okno. */
  ui = { x: 0, y: 0, w: VIEW_W, h: VIEW_H + HUD_H, pad: 0, k: 1 };

  /** Ukazatele přes 3D obraz: životy v rozích, zpráva dole. */
  protected overlay(w: World, timeLeft: number, msg: string | null, enemy: Actor | null) {
    const g = this.ctx, u = this.ui, p = w.player, W = u.w / u.k, H = u.h / u.k, narrow = W < 460, y = 20, x0 = 20 + u.pad / u.k, x1 = W - x0;
    g.save();
    g.translate(u.x, u.y); g.scale(u.k, u.k);
    g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 6;
    for (let i = 0; i < p.maxHp; i++) this.heart(x0 + i * 18, y, i < p.hp, '#ec3a48');
    if (enemy && enemy.st !== 'dead') for (let i = 0; i < enemy.hp; i++) this.heart(x1 - (i % (narrow ? 5 : 10)) * 18, y + (narrow ? Math.floor(i / 5) * 18 : 0), true, enemy.kind === 'drak' ? '#6fd04a' : '#6a9cf0');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const m = Math.ceil(timeLeft / 3600), cx = W / 2;
    if (msg) {
      g.font = `600 ${narrow ? 17 : 19}px ui-serif, Georgia, serif`; g.fillStyle = '#fff2d2';
      const lines: string[] = []; let line = '';
      for (const word of msg.split(' ')) { const t = line ? `${line} ${word}` : word; if (line && g.measureText(t).width > Math.min(W - 40, 600)) { lines.push(line); line = word; } else line = t; }
      lines.push(line);
      lines.forEach((t, i) => g.fillText(t, cx, H - (document.body.classList.contains('touch') ? 34 : 78) - (lines.length - 1 - i) * 24));
    }
    g.font = '600 12px ui-serif, Georgia, serif'; g.fillStyle = m <= 5 ? '#ff8a6a' : 'rgba(240,226,196,0.8)';
    g.fillText(`${w.index + 1}. ${w.def.name}  ·  ${m} min do svítání`, cx, narrow ? 62 : 19);
    g.restore();
  }

  // ── stavový řádek ─────────────────────────────────────────────
  hud(w: World, timeLeft: number, msg: string | null, enemy: Actor | null) {
    const g = this.ctx;
    const y0 = VIEW_H;
    const gr = g.createLinearGradient(0, y0, 0, y0 + HUD_H);
    gr.addColorStop(0, '#1d1720'); gr.addColorStop(1, '#0c090f');
    g.fillStyle = gr;
    g.fillRect(0, y0, VIEW_W, HUD_H);
    g.fillStyle = 'rgba(214,171,66,0.55)';
    g.fillRect(0, y0, VIEW_W, 1);
    const p = w.player;
    for (let i = 0; i < p.maxHp; i++) this.heart(17 + i * 17, y0 + 14, i < p.hp, '#e23a46');
    if (enemy && enemy.st !== 'dead') {
      for (let i = 0; i < enemy.hp; i++) this.heart(VIEW_W - 17 - i * 17, y0 + 14, true, enemy.kind === 'drak' ? '#6fbf4a' : '#5a8ad6');
    }
    g.font = '600 13px ui-serif, Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const m = Math.ceil(timeLeft / 3600);
    g.fillStyle = msg ? '#f6ead0' : m <= 5 ? '#ff8a6a' : '#a89a80';
    g.fillText(msg ?? `${w.index + 1}. ${w.def.name}  ·  zbývá ${m} min`, VIEW_W / 2, y0 + HUD_H / 2 + 1);
    g.textBaseline = 'alphabetic';
  }

  protected heart(x: number, y: number, full: boolean, color: string) {
    const g = this.ctx;
    g.beginPath();
    g.moveTo(x, y + 5.5);
    g.bezierCurveTo(x - 9, y - 1, x - 5.5, y - 7.5, x, y - 3);
    g.bezierCurveTo(x + 5.5, y - 7.5, x + 9, y - 1, x, y + 5.5);
    g.fillStyle = full ? color : 'rgba(255,255,255,0.06)';
    g.fill();
    g.strokeStyle = full ? 'rgba(0,0,0,0.4)' : 'rgba(255,255,255,0.25)';
    g.lineWidth = 1;
    g.stroke();
    if (full) { g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.ellipse(x - 2.6, y - 2.6, 1.5, 1.1, -0.6, 0, 7); g.fill(); }
  }
}
