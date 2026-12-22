// Herní logika: mapa, pasti a postavy. Běží v pevném kroku 60× za sekundu.
//
// Model světa: každé políčko 64 × 128 px má podlahu u spodního okraje.
// Postava stojí vždy „v políčku“ na jeho podlaze; zeď (#) je plný blok.

import { LEVELS, parseRows, type GuardDef, type GuardKind, type LevelDef } from './levels.ts';

export const TW = 64;
export const TH = 128;
export const ROOM_W = 10;
export const ROOM_H = 3;
/** Výška chodidel postavy stojící v řádku r. */
export const FY = (r: number) => (r + 1) * TH - 12;
export const colOf = (x: number) => Math.floor(x / TW);

export type Sfx =
  | 'step' | 'land' | 'thud' | 'jump' | 'grab' | 'climb' | 'gate' | 'gateClose' | 'plate'
  | 'loose' | 'crash' | 'impale' | 'blade' | 'potion' | 'poison' | 'lifeup' | 'sword'
  | 'swing' | 'clang' | 'hit' | 'hurt' | 'death' | 'doorOpen' | 'roar' | 'draw' | 'bump';

export interface Input {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  act: boolean;
}

export type State =
  | 'stand' | 'run' | 'skid' | 'turn' | 'step' | 'sjump' | 'jump' | 'fall' | 'land'
  | 'jumpUp' | 'hang' | 'climb' | 'climbDown' | 'crouch' | 'drink' | 'dead' | 'door'
  | 'draw' | 'fight' | 'fstep' | 'strike' | 'block' | 'hurt' | 'recoil' | 'idle';

export type ActorKind = 'hrac' | GuardKind;

export interface Actor {
  kind: ActorKind;
  x: number;
  y: number;
  dir: 1 | -1;
  vx: number;
  vy: number;
  st: State;
  t: number;
  hp: number;
  maxHp: number;
  row: number;
  fallStartRow: number;
  hangC: number;
  hangR: number;
  sword: boolean;
  /** dočasná proměnná stavu (cíl kroku, směr kroku v souboji…) */
  aux: number;
  landDur: number;
  skill: number;
  cd: number;
  noDraw: number;
  alert: boolean;
  deadT: number;
  /** jak zemřel – kvůli kresbě */
  death?: 'fall' | 'impale' | 'cut' | 'sword';
  hitFlash: number;
  /** doznívající náraz (px za snímek) – odhození po zásahu nebo odraženém úderu */
  kx: number;
  /** druh úderu 0 bodnutí, 1 sek shora, 2 sek zdola; u zasaženého druh rány */
  combo: number;
  /** další úder stisknutý už během předchozího */
  queued: boolean;
}

/** Okamžik zásahu a konec úderu ve snímcích. Nápřah soupeře musí být delší než lidská reakce
 *  (asi 18–22 snímků i s dotykem), jinak se krýt nedá. */
export function strikeTiming(kind: ActorKind): { hit: number; end: number } {
  return kind === 'hrac' ? { hit: 9, end: 22 } : kind === 'drak' ? { hit: 46, end: 88 } : kind === 'rytir' ? { hit: 23, end: 38 } : { hit: 25, end: 41 };
}

/** Kam až drak dokousne a za kolik snímků před kousnutím už hlavu nestočí. */
export const DRAGON_REACH = 108;
const DRAGON_COMMIT = 20;
/** Drak má otevřenou obranu: hlava po kousnutí leží nízko nebo je omráčená krytem. */
export const dragonOpen = (a: Actor) =>
  a.st === 'recoil' || (a.st === 'strike' && a.t > strikeTiming('drak').hit && a.t < strikeTiming('drak').end - 8);
/** Jak dlouho paže udrží zvednutý kryt. */
const BLOCK_HOLD = 46;

/** Náraz pro kresbu: krev, jiskry, reakce těla. target −1 = hráč, jinak pořadí strážného. */
export interface Impact {
  kind: 'blood' | 'clang';
  x: number;
  y: number;
  dir: number;
  target: number;
  fatal: boolean;
}

interface Gate { c: number; r: number; group: string; open: number; timer: number; stuck: boolean }
interface Plate { c: number; r: number; group: string; pressed: boolean; stuck: boolean; exit: boolean }
interface Loose { c: number; r: number; t: number; state: 'idle' | 'shake' | 'gone' }
interface Spike { c: number; r: number; ext: number; quiet: number }
interface Blade { c: number; r: number; phase: number }
interface Debris { c: number; y: number; vy: number; fromRow: number; hit: Set<Actor> }

export interface Carry {
  hp: number;
  maxHp: number;
  sword: boolean;
}

const EMPTY = new Set([' ', 't', 'w']);
const GATE_HOLD = 12 * 60;
const BLADE_PERIOD = 120;

export const isItem = (ch: string) => ch === '+' || ch === '&' || ch === '%' || ch === '/';

const key = (c: number, r: number) => `${c},${r}`;
/** Mimo zúžení typů – stav se mezitím mohl změnit voláním jiné metody. */
const isDead = (a: Actor) => a.st === 'dead';

function newActor(kind: ActorKind, x: number, row: number, dir: 1 | -1): Actor {
  return {
    kind, x, y: FY(row), dir, vx: 0, vy: 0, st: kind === 'hrac' ? 'stand' : 'idle', t: 0,
    hp: 3, maxHp: 3, row, fallStartRow: row, hangC: 0, hangR: 0, sword: kind !== 'hrac',
    aux: 0, landDur: 0, skill: 0, cd: 60, noDraw: 0, alert: false, deadT: 0, hitFlash: 0, kx: 0, combo: 0, queued: false,
  };
}

export class World {
  readonly def: LevelDef;
  readonly index: number;
  readonly w: number;
  readonly h: number;
  tiles: string[][];
  rubble = new Set<string>();
  gates = new Map<string, Gate>();
  plates = new Map<string, Plate>();
  loose = new Map<string, Loose>();
  spikes = new Map<string, Spike>();
  blades = new Map<string, Blade>();
  debris: Debris[] = [];
  door: { c: number; r: number; open: number; opening: boolean } | null = null;
  princess: { c: number; r: number } | null = null;
  player: Actor;
  enemies: Actor[] = [];
  events: Sfx[] = [];
  impacts: Impact[] = [];
  /** krátké zastavení času při zásahu, aby byl úder cítit */
  freeze = 0;
  private buffered: Partial<Input> = {};
  frame = 0;
  /** úroveň dokončena (hráč prošel dveřmi) */
  done = false;
  /** hra vyhrána (osvobozená princezna) */
  won = false;
  shake = 0;
  bossDead = false;

  constructor(index: number, carry: Carry) {
    this.index = index;
    this.def = LEVELS[index];
    const rows = parseRows(this.def);
    this.h = rows.length;
    this.w = rows[0].length;
    this.tiles = rows.map((r) => r.split(''));
    let player: Actor | null = null;
    let gi = 0;
    for (let r = 0; r < this.h; r++) {
      for (let c = 0; c < this.w; c++) {
        const ch = this.tiles[r][c];
        const k = key(c, r);
        if (ch === '@') {
          player = newActor('hrac', c * TW + TW / 2, r, 1);
          this.tiles[r][c] = '_';
        } else if (ch === 'G' || ch === 'Z') {
          const gd: GuardDef = this.def.guards?.[gi++] ?? { kind: 'straz', hp: 2, skill: 0.3 };
          const g = newActor(gd.kind, c * TW + TW / 2, r, -1);
          g.hp = g.maxHp = gd.hp;
          g.skill = gd.skill;
          this.enemies.push(g);
          this.tiles[r][c] = '_';
        } else if (ch === 'Q') {
          this.princess = { c, r };
          this.tiles[r][c] = '_';
        } else if (/[1-6]/.test(ch)) {
          this.plates.set(k, { c, r, group: String.fromCharCode(96 + Number(ch)), pressed: false, stuck: false, exit: false });
        } else if (ch === '*') {
          this.plates.set(k, { c, r, group: '', pressed: false, stuck: false, exit: true });
        } else if (/[a-f]/.test(ch)) {
          this.gates.set(k, { c, r, group: ch, open: 0, timer: 0, stuck: false });
        } else if (ch === '~') {
          this.loose.set(k, { c, r, t: 0, state: 'idle' });
        } else if (ch === '^') {
          this.spikes.set(k, { c, r, ext: 0, quiet: 0 });
        } else if (ch === 'K') {
          this.blades.set(k, { c, r, phase: (c * 37 + r * 11) % BLADE_PERIOD });
        } else if (ch === 'E') {
          this.door = { c, r, open: 0, opening: false };
        }
      }
    }
    if (!player) throw new Error('Úroveň nemá start');
    player.hp = carry.hp;
    player.maxHp = carry.maxHp;
    player.sword = carry.sword;
    this.player = player;
    // Strážní se na začátku dívají k hráči (pokud jsou ve stejné místnosti, jinak doleva).
    for (const g of this.enemies) g.dir = player.x < g.x ? -1 : 1;
  }

  // ── dotazy na mapu ────────────────────────────────────────────
  tile(c: number, r: number): string {
    if (r < 0 || c < 0 || r >= this.h || c >= this.w) return '#';
    return this.tiles[r][c];
  }
  isWall(c: number, r: number): boolean {
    return this.tile(c, r) === '#';
  }
  hasFloor(c: number, r: number): boolean {
    const t = this.tile(c, r);
    return t !== '#' && !EMPTY.has(t);
  }
  /** Dá se v políčku stát? (vlastní podlaha nebo zeď těsně pod ním) */
  support(c: number, r: number): boolean {
    if (this.isWall(c, r)) return false;
    return this.hasFloor(c, r) || this.isWall(c, r + 1);
  }
  gateClosed(c: number, r: number): boolean {
    const g = this.gates.get(key(c, r));
    return !!g && g.open < 0.75;
  }
  roomOf(a: Actor): [number, number] {
    const r = a.st === 'hang' || a.st === 'climb' || a.st === 'climbDown' ? a.hangR + 1 : Math.floor((a.y - 4) / TH);
    return [Math.floor(a.x / (TW * ROOM_W)), Math.floor(Math.max(0, r) / ROOM_H)];
  }
  sameRoom(a: Actor, b: Actor): boolean {
    const [ax, ay] = this.roomOf(a);
    const [bx, by] = this.roomOf(b);
    return ax === bx && ay === by;
  }
  grounded(a: Actor): boolean {
    return !['jump', 'fall', 'hang', 'climb', 'climbDown'].includes(a.st);
  }

  private ev(s: Sfx) {
    this.events.push(s);
  }

  // ── pohyb s kolizemi ───────────────────────────────────────────
  /** Posune postavu vodorovně; vrací false, když narazila. */
  private moveH(a: Actor, dx: number, airborne = false): boolean {
    if (dx === 0) return true;
    const s = Math.sign(dx);
    const half = 10;
    let nx = a.x + dx;
    const rows = airborne ? [Math.floor((a.y - 6) / TH), Math.floor((a.y - 84) / TH)] : [a.row];
    let blocked = false;
    for (const r of rows) {
      // zeď
      const fc = colOf(nx + s * half);
      if (this.isWall(fc, r)) {
        nx = s > 0 ? fc * TW - half - 0.01 : (fc + 1) * TW + half + 0.01;
        blocked = true;
      }
      // zavřená mříž: zábrana uprostřed políčka
      for (const c of [colOf(a.x), colOf(nx + s * half)]) {
        if (this.gateClosed(c, r)) {
          const gx = c * TW + TW / 2;
          if ((a.x - gx) * s < 0 && (nx + s * half - gx) * s >= 0) {
            nx = gx - s * (half + 1);
            blocked = true;
          }
        }
      }
    }
    // živí soupeři se nedají projít
    if (!airborne) {
      for (const o of [this.player, ...this.enemies]) {
        if (o === a || o.st === 'dead' || o.row !== a.row || !this.grounded(o)) continue;
        if (a.kind !== 'hrac' && o.kind !== 'hrac') continue;
        const d0 = (o.x - a.x) * s;
        const d1 = (o.x - nx) * s;
        const minD = o.kind === 'drak' || a.kind === 'drak' ? 34 : 26;
        if (d0 > 0 && d1 < minD) {
          nx = o.x - s * minD;
          if ((nx - a.x) * s < 0) nx = a.x;
          blocked = true;
        }
      }
    }
    a.x = nx;
    return !blocked;
  }

  private startFall(a: Actor, vx: number) {
    a.st = 'fall';
    a.t = 0;
    a.vx = vx;
    a.vy = Math.max(a.vy, 0.5);
    a.fallStartRow = a.row;
  }

  private checkSupport(a: Actor): boolean {
    if (!this.support(colOf(a.x), a.row)) {
      const running = a.st === 'run' && Math.abs(a.vx) > 2.2;
      this.startFall(a, a.vx * 0.7 || a.dir * 0.6);
      a.aux = running ? 2 : 0;
      return false;
    }
    return true;
  }

  private kill(a: Actor, how: Actor['death']) {
    if (a.st === 'dead') return;
    a.hp = 0;
    a.st = 'dead';
    a.t = 0;
    a.vx = 0;
    a.death = how;
    a.deadT = 0;
    this.ev(how === 'impale' ? 'impale' : how === 'cut' ? 'blade' : 'death');
    if (how === 'impale' || how === 'cut') this.impacts.push({ kind: 'blood', x: a.x, y: a.y - (how === 'cut' ? 55 : 24), dir: 0, target: this.enemies.indexOf(a), fatal: true });
    if (a.kind === 'drak') {
      this.bossDead = true;
      this.ev('roar');
      this.shake = 30;
      if (this.def.bossOpens) {
        for (const g of this.gates.values()) if (g.group === this.def.bossOpens) { g.stuck = true; g.timer = GATE_HOLD; }
      }
    }
  }

  private damage(a: Actor, n: number, how: Actor['death']) {
    if (a.st === 'dead') return;
    a.hp = Math.max(0, a.hp - n);
    a.hitFlash = 12;
    if (a.hp <= 0) this.kill(a, how);
    else this.ev('hurt');
  }

  /** Vstup do políčka s bodci: zranitelné je jen dopadnutí nebo běh. */
  private spikeCheck(a: Actor, careful: boolean) {
    const c = colOf(a.x);
    const sp = this.spikes.get(key(c, a.row));
    if (!sp || careful) return;
    const cx = c * TW + TW / 2;
    if (Math.abs(a.x - cx) < 22) {
      sp.ext = 1;
      a.x = cx;
      this.kill(a, 'impale');
    }
  }

  private land(a: Actor, r: number) {
    const wasJump = a.st === 'jump';
    a.y = FY(r);
    a.row = r;
    a.vy = 0;
    const rows = r - a.fallStartRow;
    const c = colOf(a.x);
    this.touchLoose(c, r);
    if (this.spikes.has(key(c, r))) {
      this.spikeCheck(a, false);
      if (a.st === 'dead') return;
    }
    if (a.kind !== 'hrac') {
      if (rows >= 2) {
        this.kill(a, 'fall');
        return;
      }
      a.st = 'fight';
      a.t = 0;
      a.vx = 0;
      this.ev('land');
      return;
    }
    if (rows >= 3) {
      this.ev('thud');
      this.shake = 10;
      this.kill(a, 'fall');
      return;
    }
    a.st = 'land';
    a.t = 0;
    if (rows === 2) {
      this.ev('thud');
      this.shake = 8;
      this.damage(a, 1, 'fall');
      if (isDead(a)) return;
      a.st = 'land';
      a.landDur = 34;
      a.vx = 0;
    } else if (rows === 1) {
      this.ev('land');
      a.landDur = 14;
      a.vx = 0;
    } else {
      this.ev('land');
      a.landDur = wasJump ? 6 : 8;
      a.vx = Math.sign(a.vx) * Math.min(3.4, Math.abs(a.vx) * 0.6);
    }
  }

  private touchLoose(c: number, r: number) {
    const l = this.loose.get(key(c, r));
    if (l && l.state === 'idle') {
      l.state = 'shake';
      l.t = 0;
      this.ev('loose');
    }
  }

  // ── hlavní krok ────────────────────────────────────────────────
  update(inp: Input, pressed: Input) {
    if (this.freeze > 0) {
      // stisky během zastavení se neztratí
      this.freeze--;
      for (const k of Object.keys(pressed) as (keyof Input)[]) if (pressed[k]) this.buffered[k] = true;
      return;
    }
    pressed = { ...pressed, ...this.buffered };
    this.buffered = {};
    this.frame++;
    if (this.shake > 0) this.shake--;
    this.updatePlayer(this.player, inp, pressed);
    for (const g of this.enemies) this.updateEnemy(g);
    this.updateMap();
    for (const a of [this.player, ...this.enemies]) {
      this.applyKnock(a);
      if (a.hitFlash > 0) a.hitFlash--;
      if (a.st === 'dead') a.deadT++;
    }
  }

  /** Odhození: rychlé na začátku, tření ho brzdí. Může shodit i z římsy. */
  private applyKnock(a: Actor) {
    if (Math.abs(a.kx) < 0.12) { a.kx = 0; return; }
    if (!this.grounded(a)) { a.kx = 0; return; }
    if (isDead(a)) {
      if (this.support(colOf(a.x + a.kx * 3), a.row)) this.moveH(a, a.kx);
    } else {
      this.moveH(a, a.kx);
      if (!this.support(colOf(a.x), a.row)) this.startFall(a, a.kx * 0.7);
    }
    a.kx *= 0.8;
  }

  /** Výpad nese tělo dopředu a zase zpátky do střehu. */
  private lunge(a: Actor) {
    const { hit, end } = strikeTiming(a.kind);
    const v = a.t > hit - 5 && a.t <= hit ? 1.7 : a.t > end - 8 && a.t <= end ? -1 : 0;
    if (v && this.support(colOf(a.x + Math.sign(v) * a.dir * 20), a.row)) this.moveH(a, v * a.dir);
  }

  private nearestEnemy(a: Actor, maxDist: number): Actor | null {
    let best: Actor | null = null;
    let bd = maxDist;
    for (const e of this.enemies) {
      if (e.st === 'dead' || !this.grounded(e) || e.row !== a.row) continue;
      if (!this.sameRoom(a, e) && Math.abs(e.x - a.x) > TW * 2) continue;
      const d = Math.abs(e.x - a.x);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  private updatePlayer(p: Actor, inp: Input, pr: Input) {
    p.t++;
    if (p.noDraw > 0) p.noDraw--;
    const fwdHeld = p.dir > 0 ? inp.right : inp.left;
    const backHeld = p.dir > 0 ? inp.left : inp.right;
    const anyH = inp.left || inp.right;
    const c = colOf(p.x);

    // automatické tasení meče
    if (p.sword && p.noDraw === 0 && ['stand', 'run', 'skid', 'step', 'turn'].includes(p.st)) {
      const e = this.nearestEnemy(p, TW * 3.2);
      if (e && (e.alert || Math.abs(e.x - p.x) < TW * 2.2)) {
        p.dir = e.x > p.x ? 1 : -1;
        p.st = 'draw';
        p.t = 0;
        p.vx = 0;
        this.ev('draw');
        return;
      }
    }

    switch (p.st) {
      case 'stand': {
        if (pr.up || (inp.up && p.t > 6)) {
          if (anyH) {
            const d: 1 | -1 = inp.right ? 1 : -1;
            if (d !== p.dir) { p.st = 'turn'; p.t = 0; return; }
            p.st = 'sjump';
            p.t = 0;
            return;
          }
          if (this.door && this.door.open >= 1 && p.row === this.door.r && Math.abs(p.x - (this.door.c * TW + TW / 2)) < 40) {
            p.st = 'door';
            p.t = 0;
            p.x = this.door.c * TW + TW / 2;
            return;
          }
          p.st = 'jumpUp';
          p.t = 0;
          return;
        }
        if (pr.down || (inp.down && p.t > 6)) {
          if (this.tryClimbDown(p)) return;
          p.st = 'crouch';
          p.t = 0;
          return;
        }
        if (anyH) {
          const d: 1 | -1 = inp.right ? 1 : -1;
          if (d !== p.dir) { p.st = 'turn'; p.t = 0; return; }
          if (inp.act) { this.startStep(p); return; }
          p.st = 'run';
          p.t = 0;
          p.vx = p.dir * 1.2; p.aux = 0;
        }
        break;
      }
      case 'turn': {
        if (p.t >= 6) {
          p.dir = p.dir > 0 ? -1 : 1;
          p.st = 'stand';
          p.t = 0;
          const held = p.dir > 0 ? inp.right : inp.left;
          if (held && !inp.act && !inp.up) { p.st = 'run'; p.vx = p.dir * 1.2; p.aux = 0; }
        }
        break;
      }
      case 'run': {
        const speed = Math.abs(p.vx);
        if (((pr.up || inp.up) && fwdHeld) || p.aux === 1) {
          if (speed > 2.2) {
            // stisk kousek před hranou: doběhne na kraj a odrazí se až tam
            const gap = this.edgeAhead(p);
            if (gap > 9 && gap < 34) p.aux = 1;
            else {
              this.leap(p);
              return;
            }
          } else {
            p.st = 'sjump';
            p.t = 0;
            p.vx = 0;
            return;
          }
        }
        if (backHeld) {
          // otočka v běhu: nejdřív zabrzdit
          p.st = speed > 1.8 ? 'skid' : 'turn';
          if (p.st === 'turn') p.vx = 0;
          p.t = 0;
          return;
        }
        if (fwdHeld) p.vx = p.dir * Math.min(3.6, speed + 0.22);
        else {
          if (speed > 2.6) { p.st = 'skid'; p.t = 0; break; }
          const ns = Math.max(0, speed - 0.4);
          p.vx = p.dir * ns;
          if (ns === 0) { p.st = 'stand'; p.t = 0; break; }
        }
        if (p.t % 18 === 9) this.ev('step');
        if (!this.moveH(p, p.vx)) {
          p.vx = 0;
          p.st = 'stand';
          p.t = 0;
          this.ev('bump');
        }
        if (Math.abs(p.vx) > 1.6) this.spikeCheck(p, false);
        if (isDead(p)) return;
        this.touchLoose(colOf(p.x), p.row);
        this.checkSupport(p);
        break;
      }
      case 'skid': {
        // dobrzdění po podrážkách; při držení opačného směru následuje otočka
        const ns = Math.max(0, Math.abs(p.vx) - 0.42);
        p.vx = p.dir * ns;
        if ((pr.up || inp.up) && fwdHeld && ns > 1.5) { this.leap(p); return; }
        if (!this.moveH(p, p.vx)) p.vx = 0;
        if (ns > 1.6) this.spikeCheck(p, false);
        if (isDead(p)) return;
        this.touchLoose(colOf(p.x), p.row);
        if (!this.checkSupport(p)) break;
        if (fwdHeld && !inp.act && p.t > 2) { p.st = 'run'; p.t = 0; p.aux = 0; break; }
        if (p.vx === 0) { p.st = backHeld ? 'turn' : 'stand'; p.t = 0; }
        break;
      }
      case 'step': {
        const target = p.aux;
        const rem = (target - p.x) * p.dir;
        const mv = Math.min(1.5, Math.max(0, rem));
        if (mv <= 0.01 || !this.moveH(p, mv * p.dir)) {
          p.st = 'stand';
          p.t = 0;
          if (inp.act && fwdHeld) this.startStep(p);
          break;
        }
        if (p.t % 14 === 0) this.ev('step');
        this.touchLoose(colOf(p.x), p.row);
        this.checkSupport(p);
        break;
      }
      case 'sjump': {
        if (p.t >= 8) {
          p.st = 'jump';
          p.t = 0;
          p.vx = p.dir * 3.3;
          p.vy = -5.6;
          p.fallStartRow = p.row;
          this.ev('jump');
        }
        break;
      }
      case 'jump':
      case 'fall':
        // krátká shovívavost: odraz jde stisknout i těsně za hranou
        if (p.st === 'fall' && p.aux === 2 && p.t <= 6 && pr.up && fwdHeld) {
          p.row = p.fallStartRow;
          p.y = FY(p.row);
          this.leap(p);
          return;
        }
        this.airborne(p, inp.up || inp.act);
        break;
      case 'land': {
        if (p.vx) {
          this.moveH(p, p.vx);
          if (!fwdHeld || p.landDur > 8) p.vx *= 0.8;
          if (Math.abs(p.vx) < 0.2) p.vx = 0;
          this.checkSupport(p);
          if (p.st !== 'land') break;
        }
        if (p.t >= p.landDur) {
          p.st = 'stand';
          p.t = 0;
          if (fwdHeld && p.landDur <= 8) { p.st = 'run'; p.aux = 0; p.vx = p.dir * Math.max(2.4, Math.abs(p.vx)); }
        }
        break;
      }
      case 'jumpUp': {
        if (p.t === 10) {
          const above = this.tile(c, p.row - 1);
          if (this.hasFloor(c, p.row - 1) || this.isWall(c, p.row - 1)) {
            // náraz hlavou – uvolněná dlaždice nad hlavou spadne
            const l = this.loose.get(key(c, p.row - 1));
            if (l && l.state !== 'gone') { l.state = 'shake'; l.t = 18; }
            if (above !== '#') this.ev('bump');
            break;
          }
          for (const d of [p.dir, -p.dir] as (1 | -1)[]) {
            const lc = c + d;
            if (this.support(lc, p.row - 1) && !this.isWall(lc, p.row - 1) && !this.support(c, p.row - 1)) {
              p.dir = d;
              this.grab(p, lc, p.row - 1);
              return;
            }
          }
        }
        if (p.t >= 22) { p.st = 'stand'; p.t = 0; }
        break;
      }
      case 'hang': {
        if (pr.up || (inp.up && p.t > 10)) {
          // na římse nesmí stát mříž ani zeď
          p.st = 'climb';
          p.t = 0;
          this.ev('climb');
          break;
        }
        if (pr.down || pr.act) {
          const edgeX = p.dir > 0 ? p.hangC * TW : (p.hangC + 1) * TW;
          p.x = edgeX - p.dir * 16;
          p.y = FY(p.hangR) + 96;
          p.row = p.hangR;
          p.vy = 0;
          p.vx = 0;
          p.st = 'fall';
          p.t = 0;
          p.fallStartRow = p.hangR;
        }
        break;
      }
      case 'climb': {
        if (p.t >= 38) {
          const edgeX = p.dir > 0 ? p.hangC * TW : (p.hangC + 1) * TW;
          p.x = edgeX + p.dir * 18;
          p.y = FY(p.hangR);
          p.row = p.hangR;
          p.st = 'crouch';
          p.t = 14;
          this.touchLoose(p.hangC, p.hangR);
        }
        break;
      }
      case 'climbDown': {
        if (p.t >= 32) {
          p.st = 'hang';
          p.t = 0;
        }
        break;
      }
      case 'crouch': {
        const it = this.tile(c, p.row);
        if (isItem(it) && p.t === 18) {
          p.st = 'drink';
          p.t = 0;
          p.aux = 0;
          break;
        }
        if (!inp.down && p.t > 16) {
          p.st = 'stand';
          p.t = 0;
        }
        break;
      }
      case 'drink': {
        if (p.t === 20) this.pickItem(p);
        if (p.t >= 56) { p.st = 'stand'; p.t = 0; }
        break;
      }
      case 'door': {
        if (p.t >= 70) this.done = true;
        break;
      }
      case 'dead':
        break;
      case 'draw': {
        if (p.t >= 14) { p.st = 'fight'; p.t = 0; p.aux = 0; }
        break;
      }
      case 'fight': {
        const e = this.nearestEnemy(p, TW * 4.5);
        if (!e) {
          p.aux++;
          if (p.aux > 40 || anyH || pr.up) { p.st = 'stand'; p.t = 0; }
          break;
        }
        p.aux = 0;
        p.dir = e.x > p.x ? 1 : -1;
        if (pr.act) { this.beginStrike(p); break; }
        if (pr.up) { p.st = 'block'; p.t = 0; break; }
        if (pr.down) { p.st = 'stand'; p.t = 0; p.noDraw = 120; break; }
        const f = p.dir > 0 ? inp.right : inp.left;
        const b = p.dir > 0 ? inp.left : inp.right;
        if (f || b) { p.st = 'fstep'; p.t = 0; p.aux = f ? 1 : -1; }
        break;
      }
      case 'fstep':
        this.fightStep(p);
        break;
      case 'strike':
        this.lunge(p);
        if (p.t === strikeTiming('hrac').hit) this.resolveStrike(p);
        if (p.st !== 'strike') break;
        if (p.t > 11) {
          // z doznívajícího úderu jde přejít do krytu nebo navázat dalším
          if (pr.act) p.queued = true;
          if (pr.up) { p.st = 'block'; p.t = 0; break; }
          if (p.queued && p.t >= 19) { this.beginStrike(p); break; }
        }
        if (p.t >= strikeTiming('hrac').end) { p.st = 'fight'; p.t = 0; }
        break;
      case 'block':
        if (pr.act && p.t > 3) { this.beginStrike(p); p.t = 3; break; }
        // držené tlačítko drží i kryt, dokud paže neochabne
        if (p.t >= (inp.up ? BLOCK_HOLD : 16)) { p.st = 'fight'; p.t = 0; }
        break;
      case 'hurt':
      case 'recoil':
        // po odraženém úderu se dá rychle krýt
        if (p.st === 'recoil' && p.t >= 7 && pr.up) { p.st = 'block'; p.t = 0; break; }
        if (p.t >= 18) { p.st = p.sword ? 'fight' : 'stand'; p.t = 0; }
        break;
      case 'idle':
        p.st = 'stand';
        break;
    }
  }

  /** Vzdálenost k okraji podlahy ve směru pohledu (jen v nejbližším políčku). */
  private edgeAhead(p: Actor): number {
    const c = colOf(p.x);
    const n = c + p.dir;
    if (this.support(n, p.row) || this.isWall(n, p.row)) return Infinity;
    return ((p.dir > 0 ? (c + 1) * TW : c * TW) - p.x) * p.dir;
  }

  /** Dlouhý skok z rozběhu. */
  private leap(p: Actor) {
    p.fallStartRow = p.row;
    p.st = 'jump';
    p.t = 0;
    p.aux = 0;
    p.vx = p.dir * 6;
    p.vy = -7.5;
    this.ev('jump');
  }

  private beginStrike(a: Actor) {
    a.st = 'strike';
    a.t = 0;
    a.queued = false;
    a.combo = a.kind === 'hrac' ? (a.combo + 1) % 3 : Math.floor(Math.random() * 3);
    this.ev(a.kind === 'drak' ? 'roar' : 'swing');
  }

  private startStep(p: Actor) {
    const c = colOf(p.x);
    let target = p.x + p.dir * 22;
    const next = c + p.dir;
    if (!this.support(next, p.row) && !this.isWall(next, p.row)) {
      const edge = p.dir > 0 ? (c + 1) * TW : c * TW;
      const limit = edge - p.dir * 7;
      if ((limit - p.x) * p.dir < 1.5) return; // už stojí na kraji
      if ((target - limit) * p.dir > 0) target = limit;
    }
    p.st = 'step';
    p.t = 0;
    p.aux = target;
  }

  private tryClimbDown(p: Actor): boolean {
    const c = colOf(p.x);
    for (const d of [p.dir, -p.dir] as (1 | -1)[]) {
      const n = c + d;
      if (this.support(n, p.row) || this.isWall(n, p.row) || this.gateClosed(c, p.row)) continue;
      const edge = d > 0 ? (c + 1) * TW : c * TW;
      if (Math.abs(edge - p.x) > 30) continue;
      // po slezení visí čelem k římse
      p.dir = (d > 0 ? -1 : 1);
      p.hangC = c;
      p.hangR = p.row;
      p.x = edge + d * 14;
      p.y = FY(p.row) + 96;
      p.st = 'climbDown';
      p.t = 0;
      this.ev('climb');
      return true;
    }
    return false;
  }

  private grab(a: Actor, lc: number, lr: number) {
    const edgeX = a.dir > 0 ? lc * TW : (lc + 1) * TW;
    a.x = edgeX - a.dir * 14;
    a.y = FY(lr) + 96;
    a.hangC = lc;
    a.hangR = lr;
    a.row = lr;
    a.vx = 0;
    a.vy = 0;
    a.st = 'hang';
    a.t = 0;
    this.ev('grab');
  }

  private airborne(a: Actor, grabHeld: boolean) {
    a.vy = Math.min(a.vy + 0.5, 12);
    const prevY = a.y;
    a.y += a.vy;
    if (!this.moveH(a, a.vx, true)) {
      a.vx = 0;
      if (a.st === 'jump') { a.st = 'fall'; this.ev('bump'); }
    }
    const c = colOf(a.x);
    // chycení římsy
    if (a.kind === 'hrac' && grabHeld && a.vy > 0) {
      const hands = a.y - 104;
      const lr = Math.floor((hands + 12) / TH) - 1;
      if (lr >= 0 && hands >= FY(lr) && hands - FY(lr) < 18 && a.vy > 0) {
        for (const lc of [colOf(a.x + a.dir * 20), c]) {
          const bc = lc - a.dir;
          const edgeX = a.dir > 0 ? lc * TW : (lc + 1) * TW;
          if (Math.abs(edgeX - a.x) > 30) continue;
          if (this.support(lc, lr) && !this.isWall(lc, lr) && !this.support(bc, lr) && !this.isWall(bc, lr)) {
            this.grab(a, lc, lr);
            return;
          }
        }
      }
    }
    // dopad
    if (a.vy > 0) {
      const r = Math.floor((a.y + 12) / TH) - 1;
      if (r >= 0 && FY(r) > prevY - 0.01 && FY(r) <= a.y && this.support(c, r)) {
        this.land(a, r);
        return;
      }
    }
    a.row = Math.max(0, Math.floor((a.y - 4) / TH));
    if (a.y > this.h * TH + 300) this.kill(a, 'fall');
  }

  private fightStep(a: Actor) {
    const dir = a.aux; // +1 vpřed, -1 vzad
    // krok má rozjezd i dojezd, celkem 21,6 px
    a.vx = dir * a.dir * 2.827 * Math.sin((Math.PI * (a.t - 0.5)) / 12);
    this.moveH(a, a.vx);
    if (!this.support(colOf(a.x), a.row)) {
      this.startFall(a, a.vx);
      return;
    }
    if (a.t >= 12) {
      a.vx = 0;
      a.st = 'fight';
      a.t = 0;
    }
  }

  /** Zásah v okamžiku výpadu. */
  private resolveStrike(a: Actor) {
    const targets = a.kind === 'hrac' ? this.enemies : [this.player];
    const reach = a.kind === 'drak' ? Math.min(DRAGON_REACH, a.landDur + 14) : 86;
    for (const d of targets) {
      if (d.st === 'dead' || !this.grounded(d) || d.row !== a.row) continue;
      const dx = (d.x - a.x) * a.dir;
      const minR = a.kind === 'drak' || d.kind === 'drak' ? 10 : 18;
      // dračí krky trčí dopředu, meč na ně dosáhne z větší dálky
      if (dx < minR || dx > reach + (d.kind === 'drak' ? 26 : 0)) continue;
      const facing = (a.x - d.x) * d.dir > 0;
      if (d.st === 'block' && (d.kind === 'hrac' || d.t <= 14) && facing) {
        this.ev('clang');
        a.st = 'recoil';
        a.t = 0;
        if (a.kind !== 'drak') a.kx = -a.dir * 2.2;
        if (d.kind !== 'drak') d.kx = a.dir * (a.kind === 'drak' ? 3 : 1.3);
        this.freeze = 3;
        this.impacts.push({ kind: 'clang', x: (a.x + d.x) / 2, y: a.y - 66, dir: a.dir, target: this.enemies.indexOf(d), fatal: false });
        return;
      }
      if (d.kind === 'drak') { this.hitDragon(d, a); return; }
      // zakousnutá hlava se hned stáhne, po zásahu se neotevírá
      if (a.kind === 'drak') a.t = strikeTiming('drak').end - 10;
      this.ev('hit');
      d.combo = a.combo;
      this.damage(d, 1, 'sword');
      const fatal = isDead(d);
      this.freeze = fatal ? 7 : 4;
      this.impacts.push({ kind: 'blood', x: d.x - a.dir * 4, y: d.y - [62, 72, 52][a.combo], dir: a.dir, target: this.enemies.indexOf(d), fatal });
      d.kx = a.dir * (fatal ? 3.4 : a.kind === 'drak' ? 4 : 2.8);
      if (!fatal) {
        d.st = 'hurt';
        d.t = 0;
      }
      return;
    }
  }

  /** Zásah draka: počítá se vždy, do sklopené hlavy bolí dvojnásob. Rozběhnuté kousnutí ale nezastaví. */
  private hitDragon(d: Actor, a: Actor) {
    const open = dragonOpen(d);
    this.ev('hit');
    this.damage(d, open ? 2 : 1, 'sword');
    const fatal = isDead(d);
    this.freeze = fatal ? 9 : open ? 5 : 3;
    this.impacts.push({ kind: 'blood', x: d.x + d.dir * 14, y: d.y - (open ? 48 : [66, 80, 56][a.combo]), dir: a.dir, target: this.enemies.indexOf(d), fatal });
    if (!open) d.aux++;
  }

  /** Drak se nehýbe z místa: dlouze se napřáhne, kousne a hlava mu zůstane ležet. Dotírajícího odfoukne křídly. */
  private updateDragon(g: Actor, canSee: boolean, dx: number) {
    const dist = Math.abs(dx);
    const p = this.player;
    switch (g.st) {
      case 'fight':
        if (!canSee) {
          if (g.t > 60) { g.st = 'idle'; g.t = 0; }
          return;
        }
        g.t = Math.min(g.t, 1);
        g.dir = dx > 0 ? 1 : -1;
        if (g.aux >= 3) { g.st = 'block'; g.t = 0; g.aux = 0; this.ev('swing'); return; }
        if (g.cd > 0) { g.cd--; return; }
        if (dist < DRAGON_REACH + 6) {
          this.beginStrike(g);
          g.landDur = dist;
          g.cd = 26 + Math.floor(Math.random() * 34);
        }
        break;
      case 'strike': {
        const { hit, end } = strikeTiming('drak');
        if (g.t <= hit - DRAGON_COMMIT) g.landDur = Math.min(DRAGON_REACH, dist);
        if (g.t === hit) this.resolveStrike(g);
        if (g.st === 'strike' && g.t >= end) { g.st = 'fight'; g.t = 0; }
        break;
      }
      case 'block':
        // poryv křídel: nezraní, ale odstrčí
        if (g.t === 18 && dist < 130 && !isDead(p) && this.grounded(p)) {
          p.kx = g.dir * 13;
          if (p.st !== 'block') { p.st = 'recoil'; p.t = 0; }
          this.shake = Math.max(this.shake, 6);
        }
        if (g.t >= 34) { g.st = 'fight'; g.t = 0; g.cd = Math.max(g.cd, 24); }
        break;
      case 'recoil':
        if (g.t >= 62) { g.st = 'fight'; g.t = 0; g.aux = 0; g.cd = 24; }
        break;
      default:
        g.st = 'fight';
    }
  }

  private updateEnemy(g: Actor) {
    g.t++;
    const p = this.player;
    if (g.st === 'dead') return;
    if (g.st === 'fall' || g.st === 'jump') {
      this.airborne(g, false);
      return;
    }
    const dx = p.x - g.x;
    const dist = Math.abs(dx);
    const canSee =
      p.st !== 'dead' && this.grounded(p) && p.row === g.row &&
      (this.sameRoom(p, g) || dist < TW * 2) && dist < TW * 6;
    if (g.st === 'idle') {
      if (canSee) {
        g.alert = true;
        g.st = 'fight';
        g.t = 0;
        g.cd = 30;
      }
      return;
    }
    if (g.kind === 'drak') { this.updateDragon(g, canSee, dx); return; }
    switch (g.st) {
      case 'fight': {
        if (!canSee) {
          if (g.t > 60) { g.st = 'idle'; g.t = 0; }
          return;
        }
        g.t = Math.min(g.t, 1);
        g.dir = dx > 0 ? 1 : -1;
        if (g.cd > 0) g.cd--;
        // reakce na hráčův výpad
        if (p.st === 'strike' && p.t <= 3 && dist < 110 && !g.noDraw) {
          g.noDraw = 1;
          if (Math.random() < Math.min(0.9, 0.15 + g.skill * 1.1)) { g.st = 'block'; g.t = 0; return; }
        }
        if (p.st !== 'strike') g.noDraw = 0;
        if (g.cd > 0) return;
        const ideal = 62;
        if (dist > ideal + 14) {
          if (this.support(colOf(g.x + g.dir * 30), g.row)) { g.st = 'fstep'; g.t = 0; g.aux = 1; }
          return;
        }
        if (dist < 36) {
          if (this.support(colOf(g.x - g.dir * 30), g.row)) { g.st = 'fstep'; g.t = 0; g.aux = -1; }
          return;
        }
        const reach = 86;
        if (dist < reach && Math.random() < 0.025 + 0.05 * g.skill) {
          this.beginStrike(g);
          g.cd = 22 + Math.floor(Math.random() * (50 - 30 * g.skill));
        } else if (Math.random() < 0.02) {
          // drobná práce nohou: stráž zkouší vzdálenost
          const d = Math.random() < 0.5 ? 1 : -1;
          if (dist + -d * 21 > 44 && this.support(colOf(g.x + g.dir * d * 34), g.row)) { g.st = 'fstep'; g.t = 0; g.aux = d; }
        }
        break;
      }
      case 'fstep':
        this.fightStep(g);
        break;
      case 'strike':
        this.lunge(g);
        if (g.t === strikeTiming(g.kind).hit) this.resolveStrike(g);
        if (g.st === 'strike' && g.t >= strikeTiming(g.kind).end) { g.st = 'fight'; g.t = 0; }
        break;
      case 'block':
        if (g.t >= 16) {
          // po úspěšném krytí často protiútok
          if (Math.random() < g.skill * 0.6 && dist < 90) { this.beginStrike(g); g.t = 6; }
          else { g.st = 'fight'; g.t = 0; }
        }
        break;
      case 'hurt':
      case 'recoil':
        if (g.t >= 20) { g.st = 'fight'; g.t = 0; g.cd = 10; }
        break;
      case 'land':
        if (g.t >= 10) { g.st = 'fight'; g.t = 0; }
        break;
      default:
        g.st = 'fight';
    }
  }

  private pickItem(p: Actor) {
    const c = colOf(p.x);
    const it = this.tile(c, p.row);
    if (!isItem(it)) return;
    p.aux = it.charCodeAt(0); // co drží v ruce (pro kresbu)
    this.tiles[p.row][c] = '_';
    if (it === '+') {
      p.hp = Math.min(p.maxHp, p.hp + 1);
      this.ev('potion');
    } else if (it === '&') {
      p.maxHp = Math.min(10, p.maxHp + 1);
      p.hp = p.maxHp;
      this.ev('lifeup');
    } else if (it === '%') {
      this.ev('poison');
      this.damage(p, 1, 'sword');
    } else if (it === '/') {
      p.sword = true;
      this.ev('sword');
    }
  }

  // ── pasti, desky, mříže ────────────────────────────────────────
  private standsOn(c: number, r: number): boolean {
    for (const a of [this.player, ...this.enemies]) {
      if (a.st === 'dead' && a.death !== 'impale') {
        if (colOf(a.x) === c && a.row === r && a.y === FY(r)) return true;
        continue;
      }
      if (!this.grounded(a) || a.st === 'jumpUp' && a.t > 4 && a.t < 18) continue;
      if (colOf(a.x) === c && a.row === r) return true;
    }
    return false;
  }

  private updateMap() {
    // desky
    for (const pl of this.plates.values()) {
      const now = pl.stuck || this.standsOn(pl.c, pl.r);
      if (now && !pl.pressed) {
        this.ev('plate');
        if (pl.exit) {
          if (this.door && !this.door.opening) { this.door.opening = true; this.ev('doorOpen'); }
        }
      }
      if (now && !pl.exit) {
        for (const g of this.gates.values()) {
          if (g.group !== pl.group) continue;
          if (g.timer < GATE_HOLD - 30 && g.open < 0.05) this.ev('gate');
          g.timer = GATE_HOLD;
          if (pl.stuck) g.stuck = true;
        }
      }
      pl.pressed = now;
    }
    // mříže
    for (const g of this.gates.values()) {
      if (g.stuck) g.timer = GATE_HOLD;
      if (g.timer > 0) {
        g.timer--;
        g.open = Math.min(1, g.open + 0.022);
      } else if (g.open > 0) {
        const before = g.open;
        g.open = Math.max(0, g.open - 0.012);
        if (before >= 0.75 && g.open < 0.75) this.ev('gateClose');
      }
    }
    // dveře
    if (this.door?.opening && this.door.open < 1) this.door.open = Math.min(1, this.door.open + 0.01);
    // uvolněné dlaždice
    for (const l of this.loose.values()) {
      if (l.state === 'idle' && this.standsOn(l.c, l.r)) {
        l.state = 'shake';
        l.t = 0;
        this.ev('loose');
      }
      if (l.state === 'shake') {
        l.t++;
        if (l.t >= 26) {
          l.state = 'gone';
          this.tiles[l.r][l.c] = ' ';
          this.debris.push({ c: l.c, y: FY(l.r), vy: 0, fromRow: l.r, hit: new Set() });
          for (const a of [this.player, ...this.enemies]) {
            if (a.st !== 'dead' && this.grounded(a) && a.row === l.r && colOf(a.x) === l.c) this.checkSupport(a);
          }
        }
      }
    }
    // padající trosky
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      const prev = d.y;
      d.vy = Math.min(12, d.vy + 0.5);
      d.y += d.vy;
      for (const a of [this.player, ...this.enemies]) {
        if (a.st === 'dead' || d.hit.has(a) || colOf(a.x) !== d.c) continue;
        if (d.y > a.y - 90 && d.y < a.y - 30) {
          d.hit.add(a);
          this.damage(a, 1, 'fall');
          if (!isDead(a) && this.grounded(a) && a.kind === 'hrac') { a.st = 'crouch'; a.t = 0; }
        }
      }
      const r = Math.floor((d.y + 12) / TH) - 1;
      if (r > d.fromRow && FY(r) > prev && FY(r) <= d.y && (this.support(d.c, r) || this.isWall(d.c, r + 1))) {
        this.debris.splice(i, 1);
        this.ev('crash');
        this.shake = Math.max(this.shake, 6);
        const k = key(d.c, r);
        const pl = this.plates.get(k);
        if (pl) pl.stuck = true;
        const l = this.loose.get(k);
        if (l && l.state === 'idle') { l.state = 'shake'; l.t = 10; }
        else this.rubble.add(k);
        continue;
      }
      if (d.y > this.h * TH + 200) this.debris.splice(i, 1);
    }
    // bodce
    for (const s of this.spikes.values()) {
      let near = false;
      for (const a of [this.player, ...this.enemies]) {
        if (a.st === 'dead') continue;
        const ac = colOf(a.x);
        const ar = this.grounded(a) ? a.row : Math.floor((a.y - 4) / TH);
        if (ar === s.r && Math.abs(ac - s.c) <= 1) near = true;
      }
      if (near) {
        if (s.ext < 0.1) this.ev('blade');
        s.ext = Math.min(1, s.ext + 0.2);
        s.quiet = 0;
      } else if (++s.quiet > 50) s.ext = Math.max(0, s.ext - 0.05);
    }
    // čepele
    const p = this.player;
    for (const b of this.blades.values()) {
      const ph = (this.frame + b.phase) % BLADE_PERIOD;
      if (ph === 0 && this.sameRoomCell(p, b.c, b.r)) this.ev('blade');
      if (ph < 10) {
        const cx = b.c * TW + TW / 2;
        for (const a of [p, ...this.enemies]) {
          if (a.st === 'dead') continue;
          const ar = this.grounded(a) ? a.row : Math.floor((a.y - 4) / TH);
          if (ar === b.r && Math.abs(a.x - cx) < 16) {
            if (a.st === 'hang' || a.st === 'climbDown') continue;
            this.kill(a, 'cut');
            this.shake = 6;
          }
        }
      }
    }
    // princezna
    if (this.princess && this.bossDead && p.st !== 'dead' && p.row === this.princess.r &&
        Math.abs(p.x - (this.princess.c * TW + TW / 2)) < 50) {
      this.won = true;
    }
  }

  private sameRoomCell(a: Actor, c: number, r: number): boolean {
    const [rx, ry] = this.roomOf(a);
    return Math.floor(c / ROOM_W) === rx && Math.floor(r / ROOM_H) === ry;
  }

  /** Fáze čepele 0–1 (0 = sevřená) pro kresbu. */
  bladePhase(b: { phase: number }): number {
    return ((this.frame + b.phase) % BLADE_PERIOD) / BLADE_PERIOD;
  }
}
