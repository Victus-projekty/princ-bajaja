// Kreslení místnosti, pastí, postav a stavového řádku.

import { FY, ROOM_H, ROOM_W, TH, TW, colOf, isItem, type Actor, type World } from './game';
import type { Theme } from './levels';
import {
  CROUCH_POSE, GUARD_COLORS, HANG_POSE, KNIGHT_COLORS, PLAYER_COLORS, drawFigure, mixPose, poseFor, type Palette,
} from './figure';

export const VIEW_W = TW * ROOM_W; // 640
export const VIEW_H = TH * ROOM_H; // 384
export const HUD_H = 26;

interface ThemeColors {
  bg: string; bgLine: string; bgHi: string;
  wall: string; wallLine: string; wallHi: string; wallShade: string;
  floor: string; floorTop: string; floorShade: string;
  ambient: string;
}

const THEMES: Record<Theme, ThemeColors> = {
  sklep: {
    bg: '#1a2131', bgLine: '#121826', bgHi: '#222b3f',
    wall: '#3c4862', wallLine: '#29324a', wallHi: '#56637f', wallShade: '#2a3349',
    floor: '#56617a', floorTop: '#8a95ad', floorShade: '#323a50',
    ambient: 'rgba(8,10,22,0.35)',
  },
  palac: {
    bg: '#2b2119', bgLine: '#1d1610', bgHi: '#362a1f',
    wall: '#8b6e4c', wallLine: '#5e4a33', wallHi: '#b08f66', wallShade: '#6a533a',
    floor: '#9c8058', floorTop: '#d3b688', floorShade: '#5f4c33',
    ambient: 'rgba(20,10,0,0.25)',
  },
  zahrada: {
    bg: '#0d1a22', bgLine: '#09131a', bgHi: '#13232c',
    wall: '#2e4a3a', wallLine: '#1f3428', wallHi: '#45664f', wallShade: '#22382b',
    floor: '#5f6b58', floorTop: '#97a38a', floorShade: '#3a4436',
    ambient: 'rgba(0,10,30,0.35)',
  },
  sluj: {
    bg: '#231210', bgLine: '#170b09', bgHi: '#2e1814',
    wall: '#4e2b22', wallLine: '#331b15', wallHi: '#6d3d2f', wallShade: '#3b2019',
    floor: '#6d4234', floorTop: '#a5684f', floorShade: '#3e241c',
    ambient: 'rgba(40,5,0,0.25)',
  },
};

const hash = (c: number, r: number) => {
  let h = (c * 374761393 + r * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private bgCache = new Map<string, HTMLCanvasElement>();

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  get context() {
    return this.ctx;
  }

  /** Statické pozadí místnosti (cihly, zdi) – kreslí se jednou a ukládá. */
  private roomBg(w: World, rx: number, ry: number): HTMLCanvasElement {
    const k = `${w.index}:${rx}:${ry}`;
    let cv = this.bgCache.get(k);
    if (cv) return cv;
    cv = document.createElement('canvas');
    cv.width = VIEW_W;
    cv.height = VIEW_H;
    const g = cv.getContext('2d')!;
    const th = THEMES[w.def.theme];
    g.fillStyle = th.bg;
    g.fillRect(0, 0, VIEW_W, VIEW_H);
    // zadní zdivo
    const bh = 16;
    for (let y = 0; y < VIEW_H; y += bh) {
      const off = ((y / bh) % 2) * 24;
      for (let x = -48 + off; x < VIEW_W; x += 48) {
        const v = hash(x + rx * 999, y + ry * 777);
        g.fillStyle = v > 0.82 ? th.bgHi : th.bg;
        g.fillRect(x + 1, y + 1, 46, bh - 2);
      }
      g.fillStyle = th.bgLine;
      g.fillRect(0, y, VIEW_W, 1);
    }
    if (w.def.theme === 'zahrada') {
      // noční obloha nad živými ploty
      const grd = g.createLinearGradient(0, 0, 0, VIEW_H);
      grd.addColorStop(0, '#0b1830');
      grd.addColorStop(1, '#0d1a22');
      g.fillStyle = grd;
      g.globalAlpha = 0.85;
      g.fillRect(0, 0, VIEW_W, VIEW_H);
      g.globalAlpha = 1;
      for (let i = 0; i < 40; i++) {
        const sx = hash(i, rx * 7 + ry) * VIEW_W;
        const sy = hash(i * 3, rx + 11) * VIEW_H * 0.9;
        g.fillStyle = `rgba(255,255,230,${0.3 + hash(i, 5) * 0.6})`;
        g.fillRect(sx, sy, 1.5, 1.5);
      }
    }
    // zdi
    for (let r = 0; r < ROOM_H; r++) {
      for (let c = 0; c < ROOM_W; c++) {
        const wc = rx * ROOM_W + c;
        const wr = ry * ROOM_H + r;
        if (!w.isWall(wc, wr)) continue;
        const x = c * TW;
        const y = r * TH - 12;
        g.fillStyle = th.wall;
        g.fillRect(x, y, TW, TH);
        for (let by = 0; by < TH; by += 21) {
          const off = (Math.floor(by / 21) % 2) * 16;
          for (let bx = -32 + off; bx < TW; bx += 32) {
            const v = hash(wc * 13 + bx, wr * 7 + by);
            g.fillStyle = v > 0.7 ? th.wallHi : v < 0.2 ? th.wallShade : th.wall;
            g.fillRect(x + Math.max(0, bx) + 1, y + by + 1, Math.min(31, TW - Math.max(0, bx)) - 2 + Math.min(0, bx), 19);
          }
        }
        g.fillStyle = th.wallLine;
        g.fillRect(x, y, TW, 2);
        // stín na straně u volného prostoru
        if (!w.isWall(wc + 1, wr)) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + TW - 4, y, 4, TH); }
        if (!w.isWall(wc - 1, wr)) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x, y, 3, TH); }
      }
    }
    this.bgCache.set(k, cv);
    return cv;
  }

  clearCache() {
    this.bgCache.clear();
  }

  /** Vykreslí místnost roomX; svisle může kamera stát i mezi dvěma místnostmi (camY v px). */
  draw(w: World, roomX: number, camY: number, opts: { flash?: number } = {}) {
    const ctx = this.ctx;
    const th = THEMES[w.def.theme];
    const ox = roomX * VIEW_W;
    const oy = camY;
    const roomY = Math.floor(camY / VIEW_H);
    ctx.save();
    if (w.shake > 0) ctx.translate((Math.random() - 0.5) * w.shake * 0.8, (Math.random() - 0.5) * w.shake * 0.8);
    ctx.drawImage(this.roomBg(w, roomX, roomY), 0, roomY * VIEW_H - camY);
    if (camY > roomY * VIEW_H && roomY + 1 < w.h / ROOM_H) ctx.drawImage(this.roomBg(w, roomX, roomY + 1), 0, (roomY + 1) * VIEW_H - camY);
    ctx.translate(-ox, -oy);

    const c0 = roomX * ROOM_W;
    const r0 = Math.max(0, Math.floor(camY / TH) - 1);
    const rN = Math.min(w.h, Math.ceil((camY + VIEW_H) / TH) + 1);
    const lights: [number, number, number][] = [];

    // zadní dekorace
    for (let r = r0; r < rN; r++) {
      for (let c = c0; c < c0 + ROOM_W; c++) {
        const t = w.tile(c, r);
        const x = c * TW, y = r * TH;
        if (t === 't' || t === 'T') {
          this.torch(x + 32, y + 44, w.frame + c * 7);
          lights.push([x + 32, y + 40, 150]);
        }
        if (t === 'w' || t === 'W') this.window(x + 32, y + 24, w.def.theme);
        if (t === 'E' && w.door) this.door(x, y, w.door.open, th);
      }
    }
    // princezna
    if (w.princess && Math.floor(w.princess.c / ROOM_W) === roomX && w.princess.r >= r0 && w.princess.r < rN) {
      this.princess(w.princess.c * TW + 32, FY(w.princess.r), w.frame, w.bossDead);
    }
    // podlahy a předměty
    for (let r = r0; r < rN; r++) {
      for (let c = c0; c < c0 + ROOM_W; c++) {
        if (w.isWall(c, r)) continue;
        const t = w.tile(c, r);
        const x = c * TW;
        const fy = FY(r);
        const loose = w.loose.get(`${c},${r}`);
        if (w.hasFloor(c, r)) {
          let dy = 0, dx = 0;
          if (loose && loose.state === 'shake') { dy = Math.random() * 3; dx = (Math.random() - 0.5) * 2; }
          if (loose && loose.state === 'idle') dy = (w.frame + c * 13) % 200 < 6 ? 1 : 0;
          this.floor(x + dx, fy + dy, th, !!loose, c, r);
          if (w.rubble.has(`${c},${r}`)) this.rubble(x, fy, c, r);
        }
        if (t === 'P') this.pillar(x, r * TH, fy, th);
        if (isItem(t)) this.item(t, x + 32, fy, w.frame + c * 17);
        const pl = w.plates.get(`${c},${r}`);
        if (pl) this.plate(x, fy, pl.pressed, pl.exit, th);
        const sp = w.spikes.get(`${c},${r}`);
        if (sp) this.spikes(x, fy, sp.ext);
      }
    }
    // padající trosky
    for (const d of w.debris) this.floor(d.c * TW + 4, d.y, th, true, d.c, 0, 0.85);

    // postavy (mrtví vespod)
    const actors = [...w.enemies, w.player].sort((a, b) => (a.st === 'dead' ? 0 : 1) - (b.st === 'dead' ? 0 : 1));
    for (const a of actors) {
      const [ax] = w.roomOf(a);
      if (Math.abs(ax - roomX) > 1 || a.y < camY - 60 || a.y > camY + VIEW_H + 160) continue;
      this.actor(w, a);
    }

    // přední prvky: mříže, čepele, sloupy
    for (let r = r0; r < rN; r++) {
      for (let c = c0; c < c0 + ROOM_W; c++) {
        const g = w.gates.get(`${c},${r}`);
        if (g) this.gate(c * TW + 32, r * TH, FY(r), g.open);
        const b = w.blades.get(`${c},${r}`);
        if (b) this.blade(c * TW + 32, FY(r), w.bladePhase(b));
        // přední hrana podlahy (postava stojí „v“ podlaze)
        if (w.hasFloor(c, r) && !w.loose.has(`${c},${r}`)) {
          ctx.fillStyle = th.floorShade;
          ctx.fillRect(c * TW, FY(r) + 9, TW, 5);
        }
      }
    }

    ctx.restore();

    // světla a šero
    ctx.save();
    ctx.fillStyle = th.ambient;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.globalCompositeOperation = 'lighter';
    for (const [lx, ly, rad] of lights) {
      const fl = 0.85 + Math.sin(w.frame / 4 + lx) * 0.08 + Math.random() * 0.05;
      const gr = ctx.createRadialGradient(lx - ox, ly - oy, 4, lx - ox, ly - oy, rad * fl);
      gr.addColorStop(0, 'rgba(255,170,70,0.28)');
      gr.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(lx - ox - rad, ly - oy - rad, rad * 2, rad * 2);
    }
    if (w.def.theme === 'sluj') {
      const gr = ctx.createLinearGradient(0, VIEW_H, 0, VIEW_H - 140);
      gr.addColorStop(0, 'rgba(255,60,10,0.18)');
      gr.addColorStop(1, 'rgba(255,60,10,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.restore();
    if (opts.flash) {
      ctx.fillStyle = `rgba(255,255,255,${opts.flash})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  // ── prvky mapy ────────────────────────────────────────────────
  private floor(x: number, fy: number, th: ThemeColors, loose: boolean, c: number, r: number, alpha = 1) {
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = th.floor;
    ctx.fillRect(x, fy, loose ? TW - 8 : TW, 12);
    ctx.fillStyle = th.floorTop;
    ctx.fillRect(x, fy, loose ? TW - 8 : TW, 3);
    ctx.fillStyle = th.floorShade;
    if (loose) {
      ctx.fillRect(x + 18 + hash(c, r) * 20, fy + 3, 2, 8);
      ctx.fillRect(x + 6, fy + 8, 14, 1.5);
    } else {
      ctx.fillRect(x + TW - 1, fy + 2, 1, 10);
    }
    // podhled (spodní strana dlaždice ve stropu pod ní)
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, fy + 12, loose ? TW - 8 : TW, 4);
    ctx.globalAlpha = 1;
  }

  private rubble(x: number, fy: number, c: number, r: number) {
    const ctx = this.ctx;
    ctx.fillStyle = '#6d6a66';
    for (let i = 0; i < 6; i++) {
      const rx = x + 8 + hash(c * 3 + i, r) * 46;
      const s = 3 + hash(i, c + r) * 5;
      ctx.fillRect(rx, fy - s + 1, s + 2, s);
    }
  }

  private pillar(x: number, top: number, fy: number, th: ThemeColors) {
    const ctx = this.ctx;
    ctx.fillStyle = th.wallShade;
    ctx.fillRect(x + 22, top - 12, 20, fy - top + 12);
    ctx.fillStyle = th.wallHi;
    ctx.fillRect(x + 24, top - 12, 5, fy - top + 12);
    ctx.fillStyle = th.wall;
    ctx.fillRect(x + 16, fy - 10, 32, 10);
    ctx.fillRect(x + 16, top - 12, 32, 8);
  }

  private torch(x: number, y: number, f: number) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3b2a1a';
    ctx.fillRect(x - 3, y, 6, 18);
    ctx.fillStyle = '#5c5c62';
    ctx.fillRect(x - 6, y + 14, 12, 3);
    const h = 12 + Math.sin(f / 3) * 3 + Math.random() * 3;
    ctx.fillStyle = '#ff8a24';
    ctx.beginPath();
    ctx.ellipse(x, y - h / 2 + 2, 5.5, h / 2 + 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe08a';
    ctx.beginPath();
    ctx.ellipse(x, y - h / 3 + 2, 2.5, h / 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  private window(x: number, y: number, theme: Theme) {
    const ctx = this.ctx;
    if (theme === 'zahrada') {
      // v zahradě místo okna strom a keř
      ctx.fillStyle = '#16241c';
      ctx.fillRect(x - 3, y + 30, 6, 74);
      ctx.fillStyle = '#1d3326';
      for (const [dx, dy, r] of [[0, 14, 24], [-16, 30, 18], [16, 30, 18], [0, 36, 20]] as const) {
        ctx.beginPath();
        ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(150,190,255,0.12)';
      ctx.beginPath();
      ctx.arc(x - 8, y + 6, 12, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.fillStyle = '#16243b';
    ctx.beginPath();
    ctx.moveTo(x - 14, y + 44);
    ctx.lineTo(x - 14, y + 12);
    ctx.arc(x, y + 12, 14, Math.PI, 0);
    ctx.lineTo(x + 14, y + 44);
    ctx.fill();
    ctx.fillStyle = '#e9ecd0';
    ctx.beginPath();
    ctx.arc(x + 5, y + 10, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0a0e16';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 44);
    ctx.moveTo(x - 14, y + 26);
    ctx.lineTo(x + 14, y + 26);
    ctx.stroke();
  }

  private door(x: number, y: number, open: number, th: ThemeColors) {
    const ctx = this.ctx;
    const left = x + 10, w = TW - 20, top = y + 22, bottom = FY(Math.floor(y / TH));
    // ostění
    ctx.fillStyle = th.wallHi;
    ctx.fillRect(left - 6, top - 6, w + 12, bottom - top + 6);
    // světlo za dveřmi
    const gr = ctx.createLinearGradient(0, top, 0, bottom);
    gr.addColorStop(0, '#fff3c4');
    gr.addColorStop(1, '#e7b35a');
    ctx.fillStyle = gr;
    ctx.fillRect(left, top, w, bottom - top);
    // schody
    ctx.fillStyle = 'rgba(160,110,50,0.6)';
    for (let i = 0; i < 4; i++) ctx.fillRect(left, bottom - 10 - i * 14, w - i * 6, 3);
    // vrata vyjíždějí nahoru
    const hidden = (bottom - top) * open;
    ctx.fillStyle = '#4a3420';
    ctx.fillRect(left, top, w, bottom - top - hidden);
    ctx.fillStyle = '#2e2013';
    for (let i = 1; i < 4; i++) ctx.fillRect(left + (w / 4) * i - 1, top, 2, bottom - top - hidden);
    ctx.fillRect(left, top + (bottom - top - hidden) - 4, w, 4);
  }

  private plate(x: number, fy: number, pressed: boolean, exit: boolean, th: ThemeColors) {
    const ctx = this.ctx;
    const h = pressed ? 1 : 4;
    ctx.fillStyle = exit ? '#c9a23a' : th.floorTop;
    ctx.fillRect(x + 8, fy - h, TW - 16, h + 2);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fillRect(x + 8, fy + 1, TW - 16, 1);
  }

  private spikes(x: number, fy: number, ext: number) {
    if (ext <= 0.02) {
      this.ctx.fillStyle = '#222';
      for (let i = 0; i < 5; i++) this.ctx.fillRect(x + 10 + i * 10, fy, 4, 2);
      return;
    }
    const ctx = this.ctx;
    const h = 26 * ext;
    ctx.fillStyle = '#c4c8d0';
    for (let i = 0; i < 5; i++) {
      const sx = x + 10 + i * 10;
      ctx.beginPath();
      ctx.moveTo(sx, fy + 1);
      ctx.lineTo(sx + 2, fy - h - (i % 2) * 4);
      ctx.lineTo(sx + 4, fy + 1);
      ctx.fill();
    }
  }

  private gate(cx: number, top: number, fy: number, open: number) {
    const ctx = this.ctx;
    const full = fy - top + 12;
    const h = full * (1 - open * 0.9);
    const y0 = top - 12;
    ctx.fillStyle = '#25272c';
    ctx.fillRect(cx - 8, y0, 16, 6);
    ctx.strokeStyle = '#5e626c';
    ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * 3.5, y0);
      ctx.lineTo(cx + i * 3.5, y0 + h);
      ctx.stroke();
    }
    ctx.fillStyle = '#7d828e';
    for (let yy = y0 + 18; yy < y0 + h; yy += 26) ctx.fillRect(cx - 9, yy, 18, 3);
    ctx.fillStyle = '#9aa0ab';
    for (let i = -2; i <= 2; i++) ctx.fillRect(cx + i * 3.5 - 1, y0 + h - 4, 2, 6);
  }

  private blade(cx: number, fy: number, ph: number) {
    const ctx = this.ctx;
    // sevřeno při ph < 0.083 (10 snímků z 120)
    const closed = ph < 0.083 ? 1 : ph < 0.2 ? 1 - (ph - 0.083) / 0.117 : ph > 0.9 ? (ph - 0.9) / 0.1 * 0.4 : 0;
    const gap = 26 * (1 - closed) + 1;
    ctx.fillStyle = '#3a3d44';
    ctx.fillRect(cx - 32, fy - 100, 6, 100);
    ctx.fillRect(cx + 26, fy - 100, 6, 100);
    ctx.fillStyle = closed > 0.9 ? '#ff4a3a' : '#c7ccd6';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * 30, fy - 92);
      ctx.lineTo(cx + s * gap, fy - 70);
      ctx.lineTo(cx + s * gap, fy - 26);
      ctx.lineTo(cx + s * 30, fy - 6);
      ctx.fill();
    }
  }

  private item(t: string, x: number, fy: number, f: number) {
    const ctx = this.ctx;
    if (t === '/') {
      ctx.save();
      ctx.translate(x, fy - 3);
      ctx.strokeStyle = '#e1e5ee';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.lineTo(18, 0);
      ctx.stroke();
      ctx.strokeStyle = '#c9a23a';
      ctx.beginPath();
      ctx.moveTo(-12, -5);
      ctx.lineTo(-12, 5);
      ctx.stroke();
      if (f % 90 < 12) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillRect(-18 + (f % 90) * 3, -2, 4, 4);
      }
      ctx.restore();
      return;
    }
    const color = t === '+' ? '#e0303e' : t === '&' ? '#3ccf5a' : '#4a6cff';
    const big = t === '&';
    const h = big ? 20 : 14;
    ctx.fillStyle = 'rgba(220,230,240,0.55)';
    ctx.fillRect(x - 2, fy - h - 8, 4, 8);
    ctx.fillStyle = '#7a5530';
    ctx.fillRect(x - 2.5, fy - h - 11, 5, 4);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, fy - h / 2, big ? 8 : 6, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    // bublinky
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    const b = (f / 6) % 10;
    ctx.fillRect(x - 2 + (f % 3), fy - b - 4, 2, 2);
  }

  private princess(x: number, fy: number, f: number, free: boolean) {
    const colors: Palette = {
      skin: '#efc6a4', hair: '#d9a441', shirt: '#e8e2f2', shirtDark: '#bfb6d0',
      legs: '#c5b6e3', legsDark: '#a596c8', sash: '#6a4fa3', boots: '#6a4fa3',
    };
    const ctx = this.ctx;
    // dlouhé šaty
    ctx.fillStyle = '#c5b6e3';
    ctx.beginPath();
    ctx.moveTo(x - 16, fy);
    ctx.lineTo(x - 6, fy - 46);
    ctx.lineTo(x + 6, fy - 46);
    ctx.lineTo(x + 16, fy);
    ctx.fill();
    drawFigure(ctx, {
      x, y: fy - 2, dir: -1, anchor: 'feet', colors,
      pose: free
        ? { lean: 0, hipF: 0, kneeF: 0, hipB: 0, kneeB: 0, shF: 2.2 + Math.sin(f / 10) * 0.3, elF: 0.3, shB: 0.2, elB: 0.3, sword: null }
        : { lean: 0.15, hipF: 0, kneeF: 0, hipB: 0, kneeB: 0, shF: 1.2, elF: 1.6, shB: 1.1, elB: 1.7, sword: null },
    });
    // dlouhé vlasy a korunka
    ctx.fillStyle = '#d9a441';
    ctx.fillRect(x + 1, fy - 92, 7, 26);
    ctx.fillStyle = '#ffd54a';
    ctx.fillRect(x - 6, fy - 108, 12, 4);
    for (let i = 0; i < 3; i++) ctx.fillRect(x - 6 + i * 5, fy - 112, 2, 4);
  }

  // ── postavy ───────────────────────────────────────────────────
  private actor(w: World, a: Actor) {
    const ctx = this.ctx;
    if (a.kind === 'drak') {
      this.dragon(a, w.frame);
      return;
    }
    const colors = a.kind === 'hrac' ? PLAYER_COLORS : a.kind === 'rytir' ? KNIGHT_COLORS : GUARD_COLORS;
    const flash = a.hitFlash > 0 && a.hitFlash % 4 < 2;
    if (a.st === 'climb' || a.st === 'climbDown') {
      const k = a.st === 'climb' ? Math.min(1, a.t / 34) : 1 - Math.min(1, a.t / 26);
      const edgeX = a.dir > 0 ? a.hangC * TW : (a.hangC + 1) * TW;
      const ly = FY(a.hangR);
      if (k < 0.5) {
        const kk = k / 0.5;
        const pose = { ...HANG_POSE, shF: Math.PI - 0.1 - 0.9 * kk, elF: 1.8 * kk, shB: Math.PI - 0.2 - 0.9 * kk, elB: 1.8 * kk, hipF: 0.1 + 1.2 * kk, kneeF: 0.2 + 1.6 * kk, hipB: 0.6 * kk, kneeB: 0.3 + 1.2 * kk, lean: 0.2 * kk };
        drawFigure(ctx, { x: edgeX - a.dir * 4, y: ly + 2, dir: a.dir, pose, anchor: 'hands', colors, flash });
      } else {
        const kk = (k - 0.5) / 0.5;
        const pose = mixPose({ ...CROUCH_POSE, lean: 0.7, shF: 0.4, elF: 0.3 }, CROUCH_POSE, kk);
        drawFigure(ctx, { x: edgeX + a.dir * (18 * kk - 6), y: ly + 14 * (1 - kk), dir: a.dir, pose, anchor: 'feet', colors, flash });
      }
      return;
    }
    const pf = poseFor(a);
    if (a.st === 'dead') {
      const k = Math.min(1, a.deadT / 12);
      const lieY = a.death === 'impale' ? a.y - 10 : a.y - 5;
      drawFigure(ctx, {
        x: a.x, y: lieY, dir: a.dir, pose: pf.pose, anchor: 'feet', colors,
        rotate: -a.dir * (Math.PI / 2) * k,
      });
      if (a.death === 'impale' || a.death === 'cut' || a.death === 'sword') {
        ctx.fillStyle = 'rgba(150,10,20,0.85)';
        ctx.fillRect(a.x - 18, a.y - 2, 36 * k, 3);
      }
      return;
    }
    let y = a.y;
    let x = a.x;
    if (pf.anchor === 'hands') {
      const edgeX = a.dir > 0 ? a.hangC * TW : (a.hangC + 1) * TW;
      x = edgeX - a.dir * 4;
      y = FY(a.hangR) + 2;
    }
    let alpha: number | undefined;
    if (a.st === 'door') alpha = Math.max(0, 1 - a.t / 60);
    drawFigure(ctx, { x, y, dir: a.dir, pose: pf.pose, anchor: pf.anchor, hipLift: pf.hipLift, colors, flash, alpha });
  }

  private dragon(a: Actor, f: number) {
    const ctx = this.ctx;
    const d = a.dir;
    const dead = a.st === 'dead';
    const k = dead ? Math.min(1, a.deadT / 40) : 0;
    const flash = a.hitFlash > 0 && a.hitFlash % 4 < 2;
    const body = flash ? '#fff' : '#3f6b35';
    const belly = flash ? '#fff' : '#b8a248';
    const bx = a.x - d * 120; // trup za hlavami
    const by = a.y - 50 + k * 30;
    ctx.save();
    // ocas
    ctx.strokeStyle = body;
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by + 10);
    ctx.quadraticCurveTo(bx - d * 90, by + 40, bx - d * 150, by - 10 + Math.sin(f / 20) * 10);
    ctx.stroke();
    // křídlo
    ctx.fillStyle = flash ? '#fff' : '#2b4a26';
    ctx.beginPath();
    ctx.moveTo(bx, by - 30);
    const wf = Math.sin(f / 25) * 15;
    ctx.lineTo(bx - d * 60, by - 120 - wf + k * 80);
    ctx.lineTo(bx - d * 100, by - 60 - wf + k * 60);
    ctx.lineTo(bx - d * 40, by - 10);
    ctx.fill();
    // trup
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(bx, by, 70, 42 - k * 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = belly;
    ctx.beginPath();
    ctx.ellipse(bx + d * 10, by + 14, 50, 22 - k * 8, 0, 0, Math.PI * 2);
    ctx.fill();
    // nohy
    ctx.fillStyle = body;
    ctx.fillRect(bx - 40, by + 20, 18, a.y - by - 20);
    ctx.fillRect(bx + 22, by + 20, 18, a.y - by - 20);
    // tři krky s hlavami
    const strikeK = a.st === 'strike' ? Math.sin(Math.min(1, a.t / 16) * Math.PI / 2) * (a.t < 20 ? 1 : Math.max(0, 1 - (a.t - 20) / 12)) : 0;
    const hurtK = a.st === 'hurt' ? Math.sin(Math.min(1, a.t / 20) * Math.PI) : 0;
    const active = Math.floor(a.cd / 7) % 3; // která hlava útočí
    for (let i = 0; i < 3; i++) {
      const base = [-40, 0, 40][i];
      const isAct = a.st === 'strike' && i === active;
      const sway = Math.sin(f / 18 + i * 2) * 8;
      const reachX = d * (60 + (isAct ? 70 * strikeK : 0) - hurtK * 20);
      const hx = bx + d * 40 + reachX + base * 0.3 * d;
      const hy = by - 70 + base + sway + (isAct ? 30 * strikeK : 0) + k * (80 + i * 10);
      ctx.strokeStyle = body;
      ctx.lineWidth = 13;
      ctx.beginPath();
      ctx.moveTo(bx + d * 40, by - 15);
      ctx.quadraticCurveTo(bx + d * 50, hy + 10, hx, hy);
      ctx.stroke();
      // hlava
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(hx + d * 8, hy, 17, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      // tlama
      const jaw = isAct ? 0.5 * strikeK : 0.1;
      ctx.fillStyle = '#6a1a12';
      ctx.beginPath();
      ctx.moveTo(hx + d * 8, hy + 2);
      ctx.lineTo(hx + d * 28, hy - 2 - jaw * 10);
      ctx.lineTo(hx + d * 28, hy + 6 + jaw * 14);
      ctx.fill();
      // oko a rohy
      ctx.fillStyle = dead ? '#333' : '#ffdf3a';
      ctx.fillRect(hx + d * 10 - 2, hy - 6, 4, 3);
      ctx.strokeStyle = '#d6cfb4';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hx - d * 2, hy - 8);
      ctx.lineTo(hx - d * 12, hy - 20);
      ctx.stroke();
      if (isAct && strikeK > 0.6 && !dead) {
        ctx.fillStyle = 'rgba(255,140,30,0.8)';
        ctx.beginPath();
        ctx.ellipse(hx + d * 40, hy + 4, 14, 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ── stavový řádek ─────────────────────────────────────────────
  hud(w: World, timeLeft: number, msg: string | null, enemy: Actor | null) {
    const ctx = this.ctx;
    const y0 = VIEW_H;
    ctx.fillStyle = '#07060b';
    ctx.fillRect(0, y0, VIEW_W, HUD_H);
    const p = w.player;
    for (let i = 0; i < p.maxHp; i++) this.heart(10 + i * 16, y0 + 7, i < p.hp, '#e0303e');
    if (enemy && enemy.st !== 'dead') {
      for (let i = 0; i < enemy.hp; i++) this.heart(VIEW_W - 22 - i * 16, y0 + 7, true, enemy.kind === 'drak' ? '#6fbf4a' : '#5a8ad6');
    }
    ctx.font = '600 14px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (msg) {
      ctx.fillStyle = '#efe6cf';
      ctx.fillText(msg, VIEW_W / 2, y0 + HUD_H / 2 + 1);
    } else {
      const m = Math.ceil(timeLeft / 3600);
      ctx.fillStyle = m <= 5 ? '#ff8a6a' : '#8f8672';
      ctx.fillText(`${w.index + 1}. ${w.def.name}  ·  zbývá ${m} min`, VIEW_W / 2, y0 + HUD_H / 2 + 1);
    }
  }

  private heart(x: number, y: number, full: boolean, color: string) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + 6, y + 12);
    ctx.lineTo(x, y + 2);
    ctx.lineTo(x + 12, y + 2);
    ctx.closePath();
    if (full) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

export { colOf };
