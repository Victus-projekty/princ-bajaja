// Postavy: kostra s inverzní kinematikou, animace a kresba.
//
// Póza je popsaná v souřadnicích „dopředu / nahoru“ od bodu na zemi pod postavou.
// Nohy i ruce mají zadaný cíl (kde má být chodidlo nebo dlaň) a klouby se dopočítají,
// takže chodidla při chůzi neklouzají a dlaně při šplhání drží římsu.
// Mezi stavy se póza vždy plynule prolíná z té, ve které postava právě byla.

import { strikeTiming, type Actor } from './game.ts';

// ── póza ────────────────────────────────────────────────────────
const NEUTRAL = {
  hipX: 0, hipY: 46.5, lean: 0.04, head: 0,
  fFx: 5, fFy: 0, fFr: 0,
  fBx: -5, fBy: 0, fBr: 0,
  shF: 0.12, elF: 0.28, shB: -0.12, elB: 0.24,
  /** úhel čepele vůči předloktí */
  sword: 0.35,
  /** cíl dlaní (římsa) a jeho váha 0–1 */
  hx: 0, hy: 0, hw: 0,
};
export type Pose = typeof NEUTRAL;
const KEYS = Object.keys(NEUTRAL) as (keyof Pose)[];
export const pose = (o: Partial<Pose> = {}): Pose => ({ ...NEUTRAL, ...o });

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => { const c = clamp(t); return c * c * (3 - 2 * c); };

function mix(a: Pose, b: Pose, t: number): Pose {
  const r = {} as Pose;
  for (const k of KEYS) r[k] = lerp(a[k], b[k], t);
  // cíl dlaní nemá smysl prolínat s pózou, která žádný nemá
  if (a.hw === 0) { r.hx = b.hx; r.hy = b.hy; }
  if (b.hw === 0) { r.hx = a.hx; r.hy = a.hy; }
  return r;
}

/** Klíčové pózy v čase 0–1 s měkkými přechody. */
function keyed(keys: [number, Pose][], t: number): Pose {
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, a] = keys[i - 1];
      const [t1, b] = keys[i];
      return mix(a, b, smooth((t - t0) / (t1 - t0)));
    }
  }
  return keys[keys.length - 1][1];
}

const CROUCH = pose({ hipX: -3, hipY: 23, lean: 0.62, head: -0.35, fFx: 9, fBx: -9, fBy: 3, fBr: 0.7, shF: 0.75, elF: 0.5, shB: 0.35, elB: 0.7 });
const STANCE = pose({ hipY: 43, lean: 0.03, fFx: 14, fBx: -12, fBr: 0.05, shF: 0.95, elF: 0.5, shB: -0.95, elB: -1.05, sword: 0.32 });

/** Chůze i běh: opěrná noha jede po zemi přesně rychlostí pohybu, druhá švihá dopředu. */
function gait(phase: number, stride: number, support: number, lift: number): [number, number, number] {
  const u = ((phase % 1) + 1) % 1;
  if (u < support) {
    const q = u / support;
    return [stride / 2 - stride * q, 0, q > 0.7 ? (q - 0.7) * 2.2 : q < 0.15 ? -0.3 * (1 - q / 0.15) : 0];
  }
  const q = (u - support) / (1 - support);
  return [-stride / 2 + stride * smooth(q), Math.sin(Math.PI * Math.pow(q, 0.8)) * lift, lerp(1.0, -0.3, smooth(q * 1.15))];
}

/** Délka celého dvojkroku podle rychlosti (0 = opatrná chůze, 1 = běh). */
const cycleLen = (sp: number) => lerp(44, 118, sp);

function locomotion(phase: number, sp: number): Pose {
  const cyc = cycleLen(sp);
  const support = lerp(0.6, 0.39, sp);
  const stride = cyc * support;
  const lift = lerp(5, 21, sp);
  const f = gait(phase, stride, support, lift);
  const b = gait(phase + 0.5, stride, support, lift);
  const swing = Math.cos(phase * Math.PI * 2);
  const amp = lerp(0.22, 0.85, sp);
  return pose({
    hipX: lerp(0, 2, sp),
    hipY: lerp(46, 44, sp) - Math.cos(phase * Math.PI * 4) * lerp(0.7, 2.6, sp),
    lean: lerp(0.05, 0.24, sp) + Math.sin(phase * Math.PI * 4) * 0.025,
    head: -lerp(0.02, 0.12, sp),
    fFx: f[0] + 1, fFy: f[1], fFr: f[2],
    fBx: b[0] + 1, fBy: b[1], fBr: b[2],
    shF: -swing * amp - 0.12 * sp + 0.05, elF: lerp(0.35, 1.2, sp) - swing * 0.2,
    shB: swing * amp - 0.12 * sp + 0.05, elB: lerp(0.35, 1.2, sp) + swing * 0.2,
  });
}

// Šplhání: souřadnice od visu (hrana římsy je 14 vpřed a 96 nahoru).
const HANG = pose({
  hipX: -1, hipY: 38, lean: 0.02, head: -0.15, fFx: 2, fFy: -10, fFr: 0.9, fBx: -4, fBy: -8, fBr: 1.0,
  shF: 2.9, elF: 0.1, shB: 2.8, elB: 0.1, hx: 15, hy: 97, hw: 1,
});
const CLIMB: [number, Pose][] = [
  [0, HANG],
  [0.3, pose({ ...HANG, hipX: -2, hipY: 62, lean: 0.12, head: -0.25, fFx: 10, fFy: 24, fFr: 0.6, fBx: -1, fBy: 14, fBr: 0.9 })],
  [0.56, pose({ ...HANG, hipX: 5, hipY: 93, lean: 0.6, head: -0.3, fFx: 12, fFy: 58, fFr: 0.6, fBx: 0, fBy: 47, fBr: 1.0, hx: 18 })],
  [0.8, pose({ ...HANG, hipX: 19, hipY: 114, lean: 0.85, head: -0.5, fFx: 28, fFy: 97, fFr: 0, fBx: 4, fBy: 76, fBr: 1.2, hx: 27, hw: 0.9 })],
  [1, pose({ ...CROUCH, hipX: 29, hipY: 119, fFx: 41, fFy: 96, fBx: 23, fBy: 99 })],
];

/** Póza pro daný okamžik stavu. */
function targetPose(a: Actor, phase: number, life: number): Pose {
  const t = a.t;
  switch (a.st) {
    case 'run':
      return locomotion(phase, clamp((Math.abs(a.vx) - 0.6) / 3));
    case 'step':
      return mix(locomotion(phase, 0), pose({ shF: 0.45, elF: 0.7, shB: -0.5, elB: 0.6 }), 0.2);
    case 'skid': {
      const k = clamp(Math.abs(a.vx) / 3.4);
      return mix(pose({ hipY: 43, fFx: 9 }), pose({ hipX: -7, hipY: 38, lean: -0.3, head: 0.2, fFx: 19, fFr: -0.35, fBx: -5, fBr: 0.3, shF: 1.2, elF: 0.5, shB: -0.9, elB: 0.7 }), k);
    }
    case 'turn':
      return pose({ hipY: 43.5, lean: 0.06, fFx: 4, fBx: -4, fBy: Math.sin(clamp(t / 6) * Math.PI) * 4, shF: 0.4, elF: 0.8, shB: 0.2, elB: 0.8 });
    case 'sjump':
      return pose({ hipX: -4, hipY: 29, lean: 0.55, head: -0.3, fFx: 5, fBx: -5, fBr: 0.35, shF: -1.0, elF: 0.3, shB: -1.2, elB: 0.2 });
    case 'jump': {
      const long = Math.abs(a.vx) > 4;
      const k = clamp((a.vy + 7) / 14);
      const rise = long
        ? pose({ hipX: 2, hipY: 48, lean: 0.3, head: -0.2, fFx: 24, fFy: 20, fFr: 0.1, fBx: -25, fBy: 13, fBr: 1.1, shF: -0.9, elF: 0.7, shB: 1.7, elB: 0.5 })
        : pose({ hipX: 1, hipY: 48, lean: 0.2, fFx: 13, fFy: 16, fFr: 0.3, fBx: -14, fBy: 7, fBr: 1.0, shF: 1.7, elF: 0.4, shB: 1.4, elB: 0.4 });
      const top = long
        ? pose({ hipX: 0, hipY: 47, lean: 0.24, head: -0.1, fFx: 30, fFy: 21, fFr: -0.2, fBx: -28, fBy: 21, fBr: 0.9, shF: -0.6, elF: 0.5, shB: 1.5, elB: 0.3 })
        : pose({ hipY: 47, lean: 0.12, fFx: 16, fFy: 14, fFr: 0, fBx: -9, fBy: 14, fBr: 0.8, shF: 1.4, elF: 0.4, shB: -0.7, elB: 0.5 });
      const drop = pose({ hipX: -2, hipY: 47, lean: 0.08, fFx: 17, fFy: 3, fFr: -0.25, fBx: -9, fBy: 9, fBr: 0.6, shF: 1.2, elF: 0.4, shB: -1.1, elB: 0.4 });
      return keyed([[0, rise], [0.5, top], [1, drop]], k);
    }
    case 'fall': {
      const panic = clamp((a.vy - 4) / 6);
      const w = Math.sin(life / 3.2) * 0.35 * panic;
      return mix(
        pose({ hipY: 47, lean: 0.06, fFx: 9, fFy: 4, fFr: 0.4, fBx: -8, fBy: 8, fBr: 0.7, shF: 0.9, elF: 0.5, shB: -0.8, elB: 0.5 }),
        pose({ hipY: 47, lean: -0.1, head: 0.2, fFx: 12 + w * 12, fFy: 9, fFr: 0.3, fBx: -11 + w * 12, fBy: 13, fBr: 0.8, shF: 2.3 + w, elF: 0.4, shB: -2.2 + w, elB: -0.4 }),
        panic,
      );
    }
    case 'land': {
      const heavy = a.landDur > 20;
      const depth = heavy ? 1 : a.landDur > 10 ? 0.62 : 0.28;
      const q = t / Math.max(1, a.landDur);
      const k = q < 0.25 ? smooth(q / 0.25) : 1 - smooth((q - (heavy ? 0.5 : 0.25)) / (heavy ? 0.5 : 0.75));
      return mix(pose({ hipY: 45, fFx: 8, fBx: -6 }), pose({ ...CROUCH, hipY: 19, fBy: 1, fBr: 0.5, shF: 0.9, shB: -0.7, elB: 0.2 }), depth * k);
    }
    case 'jumpUp': {
      if (t < 7) return pose({ hipX: -3, hipY: 31, lean: 0.42, head: -0.5, fBr: 0.2, shF: -0.7, elF: 0.2, shB: -0.9, elB: 0.2 });
      const l = t < 18 ? Math.sin(((t - 7) / 11) * Math.PI) * 17 : 0;
      const up = pose({ hipY: 48 + l, lean: 0, head: -0.4, fFx: 3, fFy: l, fFr: l ? 1 : 0, fBx: -3, fBy: l * 0.9, fBr: l ? 1.1 : 0, shF: 2.95, elF: 0.08, shB: 2.85, elB: 0.08 });
      return t < 18 ? up : pose({ hipY: 40, lean: 0.12, shF: 0.7, elF: 0.6, shB: 0.4 });
    }
    case 'hang': {
      const s = Math.sin(t / 9) * 6 * Math.exp(-t / 45) + Math.sin(life / 40) * 0.6;
      return { ...HANG, hipX: HANG.hipX + s * 0.5, fFx: HANG.fFx + s * 1.5, fBx: HANG.fBx + s * 1.3, lean: 0.02 - s * 0.012 };
    }
    case 'climb':
      return keyed(CLIMB, clamp(t / 38));
    case 'climbDown':
      return keyed(CLIMB, 1 - clamp(t / 32));
    case 'crouch':
      return CROUCH;
    case 'drink': {
      const sword = a.aux === 47; // '/'
      if (t < 20) return pose({ ...CROUCH, hipY: 21, lean: 0.85, shF: 0.5, elF: 0.2 });
      if (t > 46) return pose({ hipY: 45.5 });
      return sword
        ? pose({ hipY: 46.5, lean: -0.06, head: -0.35, shF: 2.6, elF: 0.3, sword: 0.1, fFx: 9, fBx: -8 })
        : pose({ hipY: 46, lean: -0.12, head: -0.5, shF: 1.25, elF: 1.75, shB: -0.2 });
    }
    case 'door':
      return locomotion(t / 34, 0.25);
    case 'draw':
      return t < 5 ? pose({ hipY: 43, lean: 0.1, fFx: 9, fBx: -9, shF: -0.35, elF: 1.5, sword: 1.6 }) : STANCE;
    case 'fight': {
      const br = Math.sin(life / 13);
      return pose({ ...STANCE, hipY: STANCE.hipY + br * 0.9, shF: STANCE.shF + br * 0.05, sword: STANCE.sword + Math.sin(life / 21) * 0.08 });
    }
    case 'fstep': {
      // nejdřív vykročí noha ve směru pohybu, druhá se přisune
      const q = clamp(t / 12);
      const mv = 21.6 * a.aux;
      const lead = q < 0.5 ? lerp(0, mv / 2, smooth(q * 2)) : mv / 2 - mv * (q - 0.5);
      const trail = q < 0.5 ? -mv * q : lerp(-mv / 2, 0, smooth(q * 2 - 1));
      const l1 = q < 0.5 ? Math.sin(q * 2 * Math.PI) * 4 : 0;
      const l2 = q >= 0.5 ? Math.sin((q * 2 - 1) * Math.PI) * 4 : 0;
      const fwd = a.aux > 0;
      return pose({
        ...STANCE, hipY: 42.5 - Math.sin(q * Math.PI) * 1.5,
        fFx: STANCE.fFx + (fwd ? lead : trail), fFy: fwd ? l1 : l2,
        fBx: STANCE.fBx + (fwd ? trail : lead), fBy: fwd ? l2 : l1,
      });
    }
    case 'strike': {
      const { hit, end } = strikeTiming(a.kind);
      if (a.combo === 1) {
        // sek shora: nápřah nad hlavou, váha padá za čepelí
        const wind = pose({ ...STANCE, hipX: -5, hipY: 44, lean: -0.2, head: 0.1, fFx: 11, shF: 2.55, elF: 0.75, sword: 0.95, shB: -0.5, elB: -0.6 });
        const cut = pose({ hipX: 8, hipY: 36, lean: 0.34, head: -0.2, fFx: 28, fBx: -16, fBr: 0.45, shF: 1.6, elF: 0.12, sword: 0.12, shB: -1.2, elB: -0.3 });
        const past = pose({ ...cut, hipY: 34, lean: 0.46, shF: 0.85, elF: 0.2, sword: 0.1 });
        return keyed([[0, STANCE], [hit - 4, wind], [hit, cut], [hit + 4, past], [end, STANCE]], t);
      }
      if (a.combo === 2) {
        // sek zdola: tělo se stočí a rozvine vzhůru
        const wind = pose({ ...STANCE, hipX: -3, hipY: 36, lean: 0.24, head: -0.2, shF: -0.55, elF: 0.5, sword: -0.15, shB: 0.2, elB: 0.5 });
        const cut = pose({ hipX: 7, hipY: 39, lean: 0.12, fFx: 27, fBx: -15, fBr: 0.4, shF: 1.42, elF: 0.08, sword: 0.08, shB: -1.0, elB: -0.4 });
        const past = pose({ ...cut, hipY: 43, lean: -0.08, shF: 2.25, elF: 0.3, sword: 0.35 });
        return keyed([[0, STANCE], [hit - 4, wind], [hit, cut], [hit + 4, past], [end, STANCE]], t);
      }
      const wind = pose({ ...STANCE, hipX: -5, hipY: 40, lean: -0.1, shF: 0.1, elF: 1.7, sword: -0.25, shB: -0.7 });
      const lunge = pose({ hipX: 9, hipY: 34, lean: 0.32, head: -0.2, fFx: 32, fBx: -16, fBr: 0.45, shF: 1.5, elF: 0.06, shB: -1.35, elB: -0.25, sword: 0 });
      return keyed([[0, STANCE], [hit - 4, wind], [hit, lunge], [hit + 3, lunge], [end, STANCE]], t);
    }
    case 'block':
      return pose({ ...STANCE, hipX: -3, hipY: 38, lean: -0.12, shF: 1.35, elF: 0.95, sword: 0.62 });
    case 'hurt': {
      // rána trhne tělem naráz, narovnává se pomalu
      const k = t < 4 ? smooth(t / 4) : 1 - smooth((t - 5) / 14);
      const hit = [
        pose({ hipX: -8, hipY: 38, lean: 0.5, head: 0.35, fFx: 13, fBx: -15, shF: 0.55, elF: 0.6, shB: 0.75, elB: 1.1, sword: -0.7 }),
        pose({ hipX: -5, hipY: 38, lean: -0.46, head: -0.7, fFx: 15, fBx: -16, shF: 0.3, elF: 0.2, shB: -1.5, elB: 0.4, sword: -0.5 }),
        pose({ hipX: -7, hipY: 41, lean: -0.3, head: 0.5, fFx: 12, fBx: -17, shF: 1.9, elF: 0.7, shB: -1.9, elB: 0.2, sword: 0.7 }),
      ][a.combo % 3];
      return mix(STANCE, hit, k);
    }
    case 'recoil': {
      const k = t < 3 ? smooth(t / 3) : 1 - smooth((t - 5) / 13);
      return mix(STANCE, pose({ ...STANCE, hipX: -6, lean: -0.26, head: 0.1, fBx: -17, shF: 2.2, elF: 0.7, sword: 0.7, shB: -1.3 }), k);
    }
    case 'dead': {
      if (a.death === 'impale') return pose({ hipY: 25, lean: -1.25, head: 0.5, fFx: 22, fFy: 6, fFr: -0.4, fBx: 14, fBy: 1, shF: -0.5, elF: -0.3, shB: -0.9, elB: 0.2, sword: 0.3 });
      if (a.death === 'fall') return pose({ hipX: -8, hipY: 7, lean: 1.5, head: 0.1, fFx: -48, fFy: 2, fFr: 1.3, fBx: -44, fBy: 1, fBr: 1.3, shF: 1.6, elF: 0.5, shB: 1.2, elB: -0.5, sword: 0.1 });
      if (a.combo === 0) {
        // bodnutí: chytne se za ránu, klesne na kolena a padne dopředu
        const clutch = pose({ hipX: -5, hipY: 38, lean: 0.55, head: 0.5, fFx: 8, fBx: -9, shF: 0.35, elF: 1.5, shB: 0.45, elB: 1.4 });
        const kneel = pose({ hipX: 0, hipY: 23, lean: 0.5, head: 0.7, fFx: -14, fFy: 2, fFr: 1.2, fBx: -20, fBy: 2, fBr: 1.3, shF: 0.3, elF: 1.4, shB: 0.4, elB: 1.3 });
        const face = pose({ hipX: 4, hipY: 7, lean: 1.52, head: 0.05, fFx: -37, fFy: 1, fFr: 1.3, fBx: -33, fBy: 1, fBr: 1.3, shF: 2.3, elF: -0.5, shB: 1.2, elB: 0.5 });
        return keyed([[0, pose({ hipY: 43 })], [8, clutch], [26, kneel], [40, kneel], [54, face]], a.deadT);
      }
      const knees = pose({ hipX: -4, hipY: 26, lean: 0.25, head: 0.5, fFx: 6, fBx: -24, fBy: 3, fBr: 1.2, shF: 0.2, elF: 0.3, shB: 0.1, elB: 0.3, sword: 0.9 });
      const flat = pose({ hipX: -6, hipY: 7, lean: -1.5, head: -0.1, fFx: 36, fFy: 1, fFr: -0.7, fBx: 28, fBy: 1, fBr: -0.5, shF: -1.15, elF: 0.2, shB: -1.9, elB: 0.2, sword: 0.1 });
      return keyed([[0, pose({ hipY: 42, lean: -0.15 })], [14, knees], [34, flat]], a.deadT);
    }
    default: {
      // klid: dýchání, přenášení váhy, občas pohled stranou
      const br = Math.sin(life / 26);
      const shift = Math.sin(life / 95);
      const look = Math.sin(life / 130) > 0.93 ? 0.18 : 0;
      return pose({ hipX: shift * 1.2, hipY: 46.4 + br * 0.35, lean: 0.03 + br * 0.012, head: look, fFx: 6, fBx: -4, shF: 0.12 + br * 0.03, shB: -0.1 - br * 0.03 });
    }
  }
}

/** Jak dlouho se nová póza prolíná s předchozí (snímky). */
const BLEND: Partial<Record<Actor['st'], number>> = {
  jump: 4, land: 3, strike: 3, block: 3, hurt: 3, fight: 5, fstep: 4, hang: 7, climb: 4, run: 6, skid: 5,
  dead: 5, jumpUp: 4, fall: 7, crouch: 9, drink: 7, stand: 9, turn: 4, climbDown: 9,
};

const ARMED = new Set(['draw', 'fight', 'fstep', 'strike', 'block', 'hurt', 'recoil']);

/** Stavy, ve kterých chodidla drží na zemi a přešlapují. */
const PLANTED = new Set(['stand', 'idle', 'crouch', 'drink', 'land', 'draw', 'fight', 'strike', 'block', 'hurt', 'recoil']);

interface Pt { x: number; y: number }
interface Foot { x: number; sx: number; sy: number; t: number; on: boolean }

interface Snapshot { x: number; y: number; face: number; pose: Pose; cloth: Pt[] }

/** Animační stav jedné postavy; žije jen ve vykreslování, do herní logiky nezasahuje. */
export class Rig {
  private from: Pose | null = null;
  private blend = 0;
  private blendDur = 1;
  private lastSt: Actor['st'] | null = null;
  private lastT = 0;
  private phase = 0;
  private life = Math.random() * 400;
  private vel: Pt[] = [];
  /** pružiny těla: náklon trupu setrvačností a propad kyčlí při dopadu */
  private leanO = 0; private leanV = 0;
  private sink = 0; private sinkV = 0;
  private lastDx = 0; private lastVy = 0;
  private breath = 0; private effort = 0;
  /** chodidla ve stoji drží na místě a přesouvají se krokem */
  private feet: [Foot, Foot] | null = null;
  wounds = 0;
  bloody = 0;
  dropped = false;
  prev: Snapshot;
  cur: Snapshot;
  trail: Pt[][] = [];

  constructor(a: Actor) {
    const s: Snapshot = { x: a.x, y: a.y, face: a.dir, pose: targetPose(a, 0, this.life), cloth: [] };
    for (let i = 0; i < 6; i++) s.cloth.push({ x: a.x - a.dir * i * 4, y: a.y - 74 + i * 4 });
    this.prev = s;
    this.cur = s;
    this.vel = s.cloth.map(() => ({ x: 0, y: 0 }));
  }

  /** Náraz do těla (kladný = dopředu ve směru pohledu). */
  jolt(lean: number, sink = 0) {
    this.leanV += lean;
    this.sinkV -= sink;
  }

  /** Čas stojí (zásah): nic se neposouvá ani mezi snímky. */
  hold() {
    this.prev = this.cur;
  }

  private plant(a: Actor, p: Pose, face: number, old: Snapshot) {
    if (!PLANTED.has(a.st) || Math.abs(face) < 0.6) { this.feet = null; return; }
    if (!this.feet) {
      const o = old.pose;
      const mk = (u: number, h: number): Foot => {
        const x = old.x + u * old.face;
        return h > 1.5 ? { x, sx: x, sy: h, t: 0, on: false } : { x, sx: x, sy: 0, t: 0, on: true };
      };
      this.feet = [mk(o.fFx, o.fFy), mk(o.fBx, o.fBy)];
    }
    const quick = a.st === 'strike' || a.st === 'hurt' || a.st === 'recoil' || a.st === 'land';
    const dur = quick ? 5 : 8;
    const want = [a.x + p.fFx * face, a.x + p.fBx * face];
    this.feet.forEach((f, i) => {
      const other = this.feet![1 - i];
      const d = Math.abs(want[i] - f.x);
      if (f.on && (d > 26 || (d > (quick ? 4 : 5.5) && other.on))) { f.on = false; f.sx = f.x; f.sy = 0; f.t = 0; }
      let y = 0;
      if (!f.on) {
        f.t++;
        const q = Math.min(1, f.t / dur);
        f.x = lerp(f.sx, want[i], smooth(q));
        y = f.sy * (1 - q) + Math.sin(q * Math.PI) * clamp(Math.abs(want[i] - f.sx) * 0.28, 1, 6);
        if (q >= 1) f.on = true;
      }
      const u = (f.x - a.x) / face;
      if (i === 0) { p.fFx = u; p.fFy = Math.max(p.fFy, y); if (y > 0.5) p.fFr += 0.25; }
      else { p.fBx = u; p.fBy = Math.max(p.fBy, y); if (y > 0.5) p.fBr += 0.35; }
    });
  }

  /** Jeden herní snímek. */
  tick(a: Actor) {
    this.life++;
    const old = this.cur;
    const dx = a.x - old.x;
    const dy = a.y - old.y;
    const sp = clamp((Math.abs(a.vx) - 0.6) / 3);
    if (a.st === 'run') this.phase += Math.abs(dx) / cycleLen(sp);
    else if (a.st === 'step') this.phase += Math.abs(dx) / cycleLen(0);

    // natočení – otočka proběhne plynule přes čelní pohled
    const wantFace = a.st === 'turn' ? a.dir * (1 - 2 * clamp((a.t + 3) / 12)) : a.dir;
    const face = old.face + clamp(wantFace - old.face, -0.24, 0.24);

    const jumped = Math.abs(dx) > 10 || Math.abs(dy) > 13;
    if (a.st !== this.lastSt || (a.t < this.lastT && a.st !== 'dead') || jumped) {
      let f = old.pose;
      if (jumped) {
        // herní souřadnice skočily (chycení římsy, konec výšvihu): postava zůstane, kde byla vidět
        const s = old.face * a.dir >= 0 ? 1 : -1;
        const ox = -dx * a.dir;
        f = { ...f, hipX: f.hipX * s + ox, fFx: f.fFx * s + ox, fBx: f.fBx * s + ox, hx: f.hx * s + ox, hipY: f.hipY + dy, fFy: f.fFy + dy, fBy: f.fBy + dy, hy: f.hy + dy };
      }
      this.from = f;
      this.blend = 0;
      this.blendDur = BLEND[a.st] ?? 5;
    }
    this.lastSt = a.st;
    this.lastT = a.t;
    let p = targetPose(a, this.phase, this.life);
    if (this.from) {
      this.blend++;
      if (this.blend >= this.blendDur) this.from = null;
      else p = mix(this.from, p, smooth(this.blend / this.blendDur));
    }

    // setrvačnost: trup se opožďuje za nohama, dopad propadne do kolen, po námaze se dýchá zhluboka
    p = { ...p };
    const ax = jumped ? 0 : (dx - this.lastDx) * a.dir;
    this.lastDx = dx;
    const airborne = a.st === 'jump' || a.st === 'fall';
    if (!airborne && this.lastVy > 3) this.sinkV -= Math.min(5.5, this.lastVy * (a.st === 'land' && a.landDur > 10 ? 0.2 : 0.5));
    this.lastVy = airborne ? a.vy : 0;
    this.leanV = (this.leanV + clamp(ax, -2, 2) * 0.03 - this.leanO * 0.13) * 0.8;
    this.leanO = clamp(this.leanO + this.leanV, -0.4, 0.4);
    this.sinkV = (this.sinkV - this.sink * 0.17) * 0.76;
    this.sink = clamp(this.sink + this.sinkV, -15, 3);
    const busy = a.st === 'run' || a.st === 'climb' || a.st === 'strike' || a.st === 'fstep' || airborne;
    this.effort = clamp(this.effort + (busy ? 0.005 : -0.0022));
    this.breath += 0.045 + this.effort * 0.1;
    if (a.st !== 'dead' && a.st !== 'hang' && a.st !== 'climb' && a.st !== 'climbDown') {
      p.lean += this.leanO;
      p.head -= this.leanO * 0.7;
      p.hipY += this.sink;
      if (a.st === 'stand' || a.st === 'fight' || a.st === 'idle') {
        const b = Math.sin(this.breath) * this.effort;
        p.lean += 0.05 * this.effort + b * 0.035;
        p.hipY += b * 0.8;
        p.shF += b * 0.05;
        p.shB -= b * 0.05;
      }
    }
    // zraněný se hrbí
    if (this.wounds && (a.st === 'stand' || a.st === 'idle' || a.st === 'fight')) {
      const h = clamp(1 - a.hp / a.maxHp) * 0.16;
      p.lean += h;
      p.hipY -= h * 14;
    }
    if (jumped) this.feet = null;
    this.plant(a, p, face, old);
    if (this.bloody > 0) this.bloody -= 0.0016;

    // látka (šátek, plášť): řetízek bodů s tíhou a odporem vzduchu
    const neck = joints(a.x, a.y, face, p).neck;
    const cloth = old.cloth.map((q) => ({ ...q }));
    const teleport = Math.abs(dx) > 60 || Math.abs(dy) > 150;
    const seg = a.kind === 'rytir' ? 8.5 : 4.6;
    cloth[0] = { x: neck.x - face * 2.5, y: neck.y + 3 };
    for (let i = 1; i < cloth.length; i++) {
      const v = this.vel[i];
      if (teleport) { cloth[i] = { x: cloth[0].x - face * i, y: cloth[0].y + i * seg }; v.x = v.y = 0; continue; }
      v.x = v.x * 0.86 + Math.sin(this.life / 17 + i * 0.7) * 0.025 - face * 0.03;
      v.y = v.y * 0.86 + 0.34;
      const nx = cloth[i].x + v.x, ny = cloth[i].y + v.y;
      const q = cloth[i - 1];
      const d = Math.hypot(nx - q.x, ny - q.y) || 1;
      const k = seg / d;
      const fx = q.x + (nx - q.x) * k, fy = Math.min(q.y + (ny - q.y) * k, a.st === 'hang' || a.st === 'climb' ? 1e9 : a.y - 1);
      v.x = clamp(fx - cloth[i].x, -7, 7);
      v.y = clamp(fy - cloth[i].y, -7, 7);
      cloth[i] = { x: fx, y: fy };
    }
    this.prev = old;
    this.cur = { x: a.x, y: a.y, face, pose: p, cloth };
    if (jumped && Math.abs(dx) < 60) {
      // vyhlazování mezi snímky nesmí postavu protáhnout přes skok souřadnic
      this.prev = { ...this.cur, cloth: old.cloth };
    }
    // stopa čepele
    if (a.st === 'strike') {
      const j = joints(a.x, a.y, face, p);
      this.trail.unshift([j.handF, j.tip]);
      if (this.trail.length > 6) this.trail.pop();
    } else this.trail.pop();
  }

  at(k: number): Snapshot {
    const a = this.prev, b = this.cur;
    return {
      x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), face: lerp(a.face, b.face, k), pose: mix(a.pose, b.pose, k),
      cloth: b.cloth.map((q, i) => ({ x: lerp(a.cloth[i].x, q.x, k), y: lerp(a.cloth[i].y, q.y, k) })),
    };
  }
}

// ── kostra ──────────────────────────────────────────────────────
const THIGH = 22.6, SHIN = 21.4, TORSO = 30, UARM = 15.5, FARM = 14.5;

interface Joints {
  hip: Pt; neck: Pt; shoulder: Pt; head: Pt;
  kneeF: Pt; footF: Pt; kneeB: Pt; footB: Pt;
  elbF: Pt; handF: Pt; elbB: Pt; handB: Pt; tip: Pt;
  swordAng: number;
}

/** Dvoukloub: vrátí loket/koleno a skutečný konec; bend = na kterou stranu se ohýbá. */
function ik(ax: number, ay: number, tx: number, ty: number, l1: number, l2: number, bend: number): [number, number, number, number] {
  let dx = tx - ax, dy = ty - ay;
  let d = Math.hypot(dx, dy) || 0.01;
  const max = l1 + l2 - 0.15;
  if (d > max) { dx *= max / d; dy *= max / d; d = max; }
  const min = Math.abs(l1 - l2) + 3;
  if (d < min) { dx *= min / d; dy *= min / d; d = min; }
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const ang = Math.atan2(dy, dx) + Math.acos(c) * bend;
  return [ax + Math.cos(ang) * l1, ay + Math.sin(ang) * l1, ax + dx, ay + dy];
}

export function joints(x: number, y: number, face: number, p: Pose): Joints {
  // výpočet v rovině postavy (u = dopředu, v = nahoru), teprve pak natočení
  const hu = p.hipX, hv = p.hipY;
  const nu = hu + Math.sin(p.lean) * TORSO, nv = hv + Math.cos(p.lean) * TORSO;
  const su = hu + Math.sin(p.lean) * (TORSO - 4), sv = hv + Math.cos(p.lean) * (TORSO - 4);
  const headA = p.lean * 0.55 + p.head * 0.6;
  const heu = nu + Math.sin(headA) * 9.5 + 1, hev = nv + Math.cos(headA) * 9.5;
  // kotník je nad chodidlem
  const legF = ik(hu, hv, p.fFx, p.fFy + 3.5, THIGH, SHIN, 1);
  const legB = ik(hu, hv, p.fBx, p.fBy + 3.5, THIGH, SHIN, 1);
  const arm = (sh: number, el: number, off: number): [number, number, number, number] => {
    const eu = su + Math.sin(sh) * UARM, ev = sv - Math.cos(sh) * UARM;
    const hau = eu + Math.sin(sh + el) * FARM, hav = ev - Math.cos(sh + el) * FARM;
    if (p.hw <= 0.01) return [eu, ev, hau, hav];
    const k = ik(su, sv, p.hx + off, p.hy, UARM, FARM, 1);
    return [lerp(eu, k[0], p.hw), lerp(ev, k[1], p.hw), lerp(hau, k[2], p.hw), lerp(hav, k[3], p.hw)];
  };
  const aF = arm(p.shF, p.elF, 2);
  const aB = arm(p.shB, p.elB, -2);
  const swordAng = p.shF + p.elF + p.sword;
  const P = (u: number, v: number, side = 0): Pt => ({ x: x + u * face + side * (1 - Math.abs(face)), y: y - v });
  return {
    hip: P(hu, hv), neck: P(nu, nv), shoulder: P(su, sv), head: P(heu, hev),
    kneeF: P(legF[0], legF[1], 4), footF: P(legF[2], legF[3], 4), kneeB: P(legB[0], legB[1], -4), footB: P(legB[2], legB[3], -4),
    elbF: P(aF[0], aF[1], 9), handF: P(aF[2], aF[3], 9), elbB: P(aB[0], aB[1], -9), handB: P(aB[2], aB[3], -9),
    tip: P(aF[2] + Math.sin(swordAng) * 43, aF[3] - Math.cos(swordAng) * 43, 9),
    swordAng,
  };
}

// ── vzhled ──────────────────────────────────────────────────────
export interface Look {
  skin: string; hair: string;
  sleeve: string; sleeveB: string;
  torso: string; torsoLo: string; trim: string;
  legs: string; legsB: string;
  boots: string; bootsB: string;
  cloth: string; clothW: number;
  head: 'klobouk' | 'prilba' | 'hrnec';
  metal?: string; crest?: string;
}

export const BAJAJA: Look = {
  skin: '#e9b78f', hair: '#4a2d1a', sleeve: '#f3ecdc', sleeveB: '#b9b0a0', torso: '#3f7a4c', torsoLo: '#2a5638', trim: '#e2b94f',
  legs: '#8a6240', legsB: '#5c412c', boots: '#4a3022', bootsB: '#33221a', cloth: '#d23a3a', clothW: 3.2, head: 'klobouk',
};
export const STRAZ: Look = {
  skin: '#cf9f7c', hair: '#2a211c', sleeve: '#8a8f99', sleeveB: '#5a5e68', torso: '#7c3f34', torsoLo: '#562a25', trim: '#c9a552',
  legs: '#4a4650', legsB: '#322f38', boots: '#2c2624', bootsB: '#1f1b1a', cloth: '#5e2f29', clothW: 3, head: 'prilba', metal: '#a3a9b5',
};
export const RYTIR: Look = {
  skin: '#b88f70', hair: '#111', sleeve: '#4b505d', sleeveB: '#2e323c', torso: '#3a3e4a', torsoLo: '#262933', trim: '#a33a3f',
  legs: '#3f434f', legsB: '#292c35', boots: '#30333d', bootsB: '#20222a', cloth: '#7d1f2b', clothW: 8, head: 'hrnec', metal: '#565c6b', crest: '#b52a35',
};

type Ctx = CanvasRenderingContext2D;

/** Úd s proměnnou tloušťkou. */
function limb(g: Ctx, a: Pt, b: Pt, ra: number, rb: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  g.beginPath();
  g.arc(a.x, a.y, ra, ang + Math.PI / 2, ang - Math.PI / 2);
  g.arc(b.x, b.y, rb, ang - Math.PI / 2, ang + Math.PI / 2);
  g.closePath();
  g.fill();
}

/** Úd s tmavou konturou a světlem shora. */
function part(g: Ctx, a: Pt, b: Pt, ra: number, rb: number, color: string, lit = 0.16) {
  g.fillStyle = 'rgba(14,9,14,0.55)';
  limb(g, a, b, ra + 0.8, rb + 0.8);
  g.fillStyle = color;
  limb(g, a, b, ra, rb);
  if (lit) {
    g.fillStyle = `rgba(255,232,196,${lit})`;
    limb(g, { x: a.x, y: a.y - ra * 0.38 }, { x: b.x, y: b.y - rb * 0.38 }, ra * 0.45, rb * 0.45);
  }
}

function boot(g: Ctx, knee: Pt, foot: Pt, rot: number, face: number, color: string) {
  // holínka od půli lýtka
  const top = { x: lerp(knee.x, foot.x, 0.38), y: lerp(knee.y, foot.y, 0.38) };
  part(g, top, foot, 4.7, 3.7, color, 0.1);
  g.save();
  g.translate(foot.x, foot.y);
  g.scale(Math.abs(face) < 0.25 ? 0.4 : face, 1);
  g.rotate(rot);
  g.fillStyle = 'rgba(14,9,14,0.55)';
  g.beginPath();
  g.ellipse(3.6, 0.9, 8.6, 3.6, 0, 0, 7);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-3.8, -2.5);
  g.quadraticCurveTo(3, -3.4, 7.2, -0.8);
  g.quadraticCurveTo(11.6, 0.6, 11.2, 3.3);
  g.lineTo(-4, 3.3);
  g.closePath();
  g.fill();
  g.restore();
}

function drawHead(g: Ctx, h: Pt, look: Look, face: number, tilt: number, flash: boolean) {
  g.save();
  g.translate(h.x, h.y);
  const f = Math.abs(face) < 0.2 ? 0.2 * (Math.sign(face) || 1) : face;
  g.scale(f, 1);
  g.rotate(tilt);
  const line = () => { g.strokeStyle = 'rgba(14,9,14,0.6)'; g.lineWidth = 0.9; g.stroke(); };
  if (look.head !== 'hrnec') {
    // vlasy vzadu
    g.fillStyle = look.hair;
    g.beginPath();
    g.ellipse(-2.8, 1.2, 6.2, 7.4, 0.15, 0, 7);
    g.fill();
    // profil obličeje
    g.fillStyle = flash ? '#fff' : look.skin;
    g.beginPath();
    g.moveTo(-1.5, -7);
    g.quadraticCurveTo(5.8, -7.2, 6, -1.8);
    g.lineTo(8.1, 1.3);
    g.quadraticCurveTo(7.8, 2.4, 6.2, 2.3);
    g.quadraticCurveTo(6.8, 4, 5.8, 4.7);
    g.quadraticCurveTo(5.6, 7.3, 2.6, 7.4);
    g.quadraticCurveTo(-1.5, 6.8, -2.2, 2);
    g.closePath();
    g.fill();
    line();
    g.fillStyle = 'rgba(190,80,60,0.22)';
    g.beginPath();
    g.arc(3.4, 2.6, 1.9, 0, 7);
    g.fill();
    g.fillStyle = '#20140f';
    g.beginPath();
    g.ellipse(4.5, -0.9, 0.85, 1.25, 0, 0, 7);
    g.fill();
    g.fillRect(3, -3.4, 3, 0.8);
    // kotleta a ucho
    g.fillStyle = look.hair;
    g.beginPath();
    g.moveTo(-3, -5);
    g.quadraticCurveTo(1.8, -4.8, 1, 0.4);
    g.quadraticCurveTo(-0.6, 3.4, -3, 3);
    g.fill();
  }
  if (look.head === 'klobouk') {
    g.fillStyle = '#5b4328';
    g.beginPath();
    g.moveTo(-7.4, -4.2);
    g.quadraticCurveTo(-7, -13.4, -0.5, -13);
    g.quadraticCurveTo(5.6, -13.4, 6.2, -5);
    g.closePath();
    g.fill();
    line();
    g.fillStyle = '#c23434';
    g.beginPath();
    g.moveTo(-7.4, -4.2); g.lineTo(6.2, -5); g.lineTo(6.1, -7.2); g.lineTo(-7.3, -6.6);
    g.fill();
    g.fillStyle = '#6b5031';
    g.beginPath();
    g.moveTo(-11, -5.6);
    g.quadraticCurveTo(-1, -2.2, 11.4, -4.2);
    g.quadraticCurveTo(4, -6.6, -11, -5.6);
    g.fill();
    line();
    // péro
    g.fillStyle = '#f0ead8';
    g.beginPath();
    g.moveTo(-3, -6);
    g.quadraticCurveTo(-8, -15, -17, -16.5);
    g.quadraticCurveTo(-13, -8.5, -3, -6);
    g.fill();
    line();
  } else if (look.head === 'prilba') {
    g.fillStyle = look.metal!;
    g.beginPath();
    g.moveTo(-7.6, 0.5);
    g.quadraticCurveTo(-8.4, -9.5, 0, -13.5);
    g.quadraticCurveTo(7.4, -9.5, 7.2, -2.6);
    g.lineTo(-1.5, -2.6);
    g.lineTo(-2.4, 4.6);
    g.lineTo(-7, 4.6);
    g.closePath();
    g.fill();
    line();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.beginPath();
    g.ellipse(1.4, -8, 1.6, 3.6, -0.4, 0, 7);
    g.fill();
    g.fillStyle = look.trim;
    g.fillRect(-7.6, -3.9, 14.9, 1.7);
    g.fillStyle = look.metal!;
    g.fillRect(5.6, -3, 1.8, 5);
  } else {
    g.fillStyle = look.crest!;
    g.beginPath();
    g.moveTo(1, -11);
    g.quadraticCurveTo(-4, -21, -15, -15);
    g.quadraticCurveTo(-11, -10, -13, -3);
    g.quadraticCurveTo(-7, -7, -4, -9);
    g.fill();
    line();
    g.fillStyle = look.metal!;
    g.beginPath();
    g.moveTo(-7.8, 8);
    g.lineTo(-7.8, -6);
    g.quadraticCurveTo(-6, -12, 0.5, -12);
    g.quadraticCurveTo(7.4, -11, 8.6, -2);
    g.lineTo(6.6, 8);
    g.closePath();
    g.fill();
    line();
    g.fillStyle = '#0c0a0d';
    g.fillRect(1, -3.4, 7.4, 2);
    g.fillStyle = '#ff7a3a';
    g.fillRect(4.4, -3.1, 1.9, 1.4);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fillRect(-5, -9, 1.8, 15);
    g.fillStyle = 'rgba(0,0,0,0.5)';
    for (let i = 0; i < 3; i++) g.fillRect(2.5 + i * 1.7, 1.8, 0.8, 3);
  }
  g.restore();
}

export function drawSword(g: Ctx, hand: Pt, tip: Pt, blood = 0) {
  const dx = tip.x - hand.x, dy = tip.y - hand.y;
  const d = Math.hypot(dx, dy) || 1;
  g.save();
  g.translate(hand.x, hand.y);
  g.rotate(Math.atan2(dy, dx));
  g.fillStyle = 'rgba(14,9,14,0.6)';
  g.fillRect(3, -2.1, d - 4, 4.2);
  g.fillStyle = '#e8edf5';
  g.beginPath();
  g.moveTo(3, -1.5); g.lineTo(d - 5, -1.2); g.lineTo(d, 0); g.lineTo(d - 5, 1.2); g.lineTo(3, 1.5);
  g.fill();
  g.fillStyle = '#93a0b5';
  g.fillRect(4, 0.1, d - 9, 1);
  if (blood > 0) {
    g.fillStyle = `rgba(150,14,18,${clamp(blood)})`;
    g.beginPath();
    g.moveTo(d - 18, -1.3); g.quadraticCurveTo(d - 13, 0.6, d - 9, -0.4); g.lineTo(d - 5, 1.2); g.lineTo(d, 0); g.lineTo(d - 5, -1.2);
    g.fill();
  }
  g.fillStyle = '#d3a93f';
  g.beginPath();
  g.roundRect(1.6, -6, 2.6, 12, 1.2);
  g.fill();
  g.beginPath();
  g.arc(-4.6, 0, 1.9, 0, 7);
  g.fill();
  g.restore();
}

export interface DrawOpts { alpha?: number; flash?: boolean; armed?: boolean; sheathed?: boolean; bottle?: string; wounds?: number; bloody?: number }

/** Nakreslí postavu v zadané póze. */
export function drawFigure(g: Ctx, s: Snapshot, look: Look, o: DrawOpts = {}) {
  const p = s.pose;
  const face = s.face;
  const j = joints(s.x, s.y, face, p);
  const wide = 1 - Math.abs(face);
  g.save();
  if (o.alpha !== undefined) g.globalAlpha = o.alpha;
  const c = (col: string) => (o.flash ? '#fff4e6' : col);

  // plášť nebo cípy šátku
  g.fillStyle = c(look.cloth);
  g.strokeStyle = 'rgba(14,9,14,0.45)';
  g.lineWidth = 0.8;
  g.beginPath();
  const n = s.cloth.length;
  const side: Pt[] = [];
  s.cloth.forEach((q, i) => {
    const a = s.cloth[Math.max(0, i - 1)], b = s.cloth[Math.min(n - 1, i + 1)];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const w = look.clothW > 5 ? look.clothW * (0.45 + (i / n) * 0.85) : look.clothW * (1.1 - (i / n) * 0.6);
    const ux = (-(b.y - a.y) / d) * w, uy = ((b.x - a.x) / d) * w;
    if (i) g.lineTo(q.x + ux, q.y + uy);
    else g.moveTo(q.x + ux, q.y + uy);
    side.push({ x: q.x - ux, y: q.y - uy });
  });
  for (const q of side.reverse()) g.lineTo(q.x, q.y);
  g.closePath();
  g.fill();
  g.stroke();

  // zadní ruka
  part(g, j.shoulder, j.elbB, 4.3, 4, c(look.sleeveB), 0);
  part(g, j.elbB, j.handB, 4, 2.9, c(look.sleeveB), 0);
  g.fillStyle = c(look.skin);
  limb(g, j.handB, { x: j.handB.x + (j.handB.x - j.elbB.x) * 0.13, y: j.handB.y + (j.handB.y - j.elbB.y) * 0.13 }, 2.7, 2.2);
  // zadní noha
  part(g, j.hip, j.kneeB, 6.6, 4.9, c(look.legsB), 0);
  part(g, j.kneeB, j.footB, 4.7, 3.4, c(look.legsB), 0);
  boot(g, j.kneeB, j.footB, p.fBr, face, c(look.bootsB));
  // přední noha
  part(g, j.hip, j.kneeF, 6.9, 5.1, c(look.legs));
  part(g, j.kneeF, j.footF, 4.9, 3.5, c(look.legs));
  boot(g, j.kneeF, j.footF, p.fFr, face, c(look.boots));

  // trup: hrudník, pas a šos vesty
  const ax = j.neck.x - j.hip.x, ay = j.neck.y - j.hip.y;
  const L = Math.hypot(ax, ay) || 1;
  const ux = ax / L, uy = ay / L; // osa trupu
  const q = face >= 0 ? 1 : -1;
  const fx = -uy * q, fy = ux * q; // kolmice dopředu
  const T = (along: number, out: number): Pt => ({ x: j.hip.x + ux * along + fx * out, y: j.hip.y + uy * along + fy * out });
  const w = 1 + wide * 0.45;
  const outline = [T(-7, -7.6 * w), T(3, -6.3 * w), T(17, -7.4 * w), T(27, -5.4 * w), T(31, -1.5), T(29, 4.5 * w), T(19, 8.2 * w), T(4, 6.2 * w), T(-7, 7.8 * w)];
  g.beginPath();
  g.moveTo((outline[0].x + outline[8].x) / 2, (outline[0].y + outline[8].y) / 2);
  g.lineTo(outline[0].x, outline[0].y);
  for (let i = 1; i < 8; i++) {
    const a = outline[i], b = outline[i + 1];
    g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  g.lineTo(outline[8].x, outline[8].y);
  g.closePath();
  const gr = g.createLinearGradient(T(28, 0).x, T(28, 0).y, T(-7, 0).x, T(-7, 0).y);
  gr.addColorStop(0, c(look.torso));
  gr.addColorStop(1, c(look.torsoLo));
  g.fillStyle = gr;
  g.fill();
  g.strokeStyle = 'rgba(14,9,14,0.6)';
  g.lineWidth = 0.9;
  g.stroke();
  // lem vesty a košile u krku
  g.strokeStyle = c(look.trim);
  g.lineWidth = 1.3;
  g.beginPath();
  const l0 = T(28, 4), l1 = T(14, 5.4), l2 = T(-6, 6);
  g.moveTo(l0.x, l0.y);
  g.quadraticCurveTo(l1.x, l1.y, l2.x, l2.y);
  g.stroke();
  // rány prosakují látkou
  for (let i = 0; i < Math.min(4, o.wounds ?? 0); i++) {
    const [al, out, r] = [[17, 3.2, 3.4], [23, -1, 3], [9, 1.5, 3.6], [14, -3.5, 2.8]][i];
    const q0 = T(al, out), q1 = T(al - 7 - i, out + 0.6);
    g.fillStyle = 'rgba(128,10,16,0.88)';
    limb(g, q0, q1, r, 1.1);
  }
  // pásek
  g.strokeStyle = c('#2e2019');
  g.lineWidth = 3.2;
  g.beginPath();
  const b0 = T(1, -6.6 * w), b1 = T(1, 6.5 * w);
  g.moveTo(b0.x, b0.y);
  g.lineTo(b1.x, b1.y);
  g.stroke();
  g.fillStyle = c('#d8b04a');
  const bk = T(1, 5);
  g.fillRect(bk.x - 1.5, bk.y - 1.9, 3, 3.8);
  // pochva s mečem u pasu
  if (o.sheathed) {
    const h0 = T(4, 3), h1 = T(-16, -19);
    g.strokeStyle = 'rgba(14,9,14,0.7)';
    g.lineWidth = 4.2;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(h0.x, h0.y); g.lineTo(h1.x, h1.y); g.stroke();
    g.strokeStyle = '#6b3b2a';
    g.lineWidth = 2.8;
    g.beginPath(); g.moveTo(h0.x, h0.y); g.lineTo(h1.x, h1.y); g.stroke();
    g.fillStyle = '#d3a93f';
    g.beginPath(); g.arc(T(6.5, 5.6).x, T(6.5, 5.6).y, 2.2, 0, 7); g.fill();
  }

  // krk, uzel šátku, hlava
  g.fillStyle = c(look.head === 'hrnec' ? look.metal! : look.skin);
  limb(g, j.neck, j.head, 3.4, 3.4);
  g.fillStyle = c(look.cloth);
  g.beginPath();
  const kn = T(29.5, 0.5);
  g.ellipse(kn.x, kn.y, 5.8, 3, Math.atan2(fy, fx), 0, 7);
  g.fill();
  drawHead(g, j.head, look, face, p.lean * 0.55 + p.head * 0.6, !!o.flash);

  // meč a přední ruka
  if (o.armed) drawSword(g, j.handF, j.tip, o.bloody);
  part(g, j.shoulder, j.elbF, 4.6, 4.4, c(look.sleeve));
  part(g, j.elbF, j.handF, 4.4, 3, c(look.sleeve));
  g.fillStyle = c(look.head === 'hrnec' ? look.metal! : look.skin);
  limb(g, j.handF, { x: j.handF.x + (j.handF.x - j.elbF.x) * 0.14, y: j.handF.y + (j.handF.y - j.elbF.y) * 0.14 }, 2.9, 2.4);
  if (look.metal) {
    // nárameník
    g.fillStyle = c(look.metal);
    g.beginPath();
    g.arc(j.shoulder.x, j.shoulder.y - 1, 5.4, 0, 7);
    g.fill();
    g.strokeStyle = 'rgba(14,9,14,0.5)';
    g.lineWidth = 0.8;
    g.stroke();
  }
  if (o.bottle) {
    g.save();
    g.translate(j.handF.x, j.handF.y);
    g.rotate(-1.9 * q);
    g.fillStyle = o.bottle;
    g.beginPath(); g.ellipse(0, -1, 3.4, 4.6, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(235,245,255,0.8)';
    g.fillRect(-1.2, -9, 2.4, 4.5);
    g.restore();
  }
  g.restore();
}

/** Nakreslí herní postavu podle jejího animačního stavu. */
export function drawActor(g: Ctx, a: Actor, rig: Rig, k: number) {
  const look = a.kind === 'hrac' ? BAJAJA : a.kind === 'rytir' ? RYTIR : STRAZ;
  const s = rig.at(k);
  const armed = (a.sword && ARMED.has(a.st)) || (a.st === 'drink' && a.aux === 47 && a.t > 20 && a.t < 50);
  if (rig.trail.length > 1 && a.st === 'strike') {
    // stopa čepele
    for (let i = 1; i < rig.trail.length; i++) {
      const [h0, t0] = rig.trail[i - 1], [h1, t1] = rig.trail[i];
      g.fillStyle = `rgba(225,238,255,${0.3 * (1 - i / rig.trail.length)})`;
      g.beginPath();
      g.moveTo(lerp(h0.x, t0.x, 0.45), lerp(h0.y, t0.y, 0.45));
      g.lineTo(t0.x, t0.y);
      g.lineTo(t1.x, t1.y);
      g.lineTo(lerp(h1.x, t1.x, 0.45), lerp(h1.y, t1.y, 0.45));
      g.fill();
    }
  }
  const bottles: Record<number, string> = { 43: '#e0303e', 38: '#3ccf5a', 37: '#4a6cff' };
  const o: DrawOpts = {
    armed,
    wounds: a.kind === 'hrac' ? Math.min(rig.wounds, a.maxHp - a.hp) : rig.wounds,
    bloody: rig.bloody,
    sheathed: a.sword && !armed && a.kind === 'hrac',
    bottle: a.st === 'drink' && a.t >= 20 && a.t < 48 ? bottles[a.aux] : undefined,
  };
  if (a.st === 'door') {
    // odchází po schodech do světla: zmenšuje se a mizí
    const q = clamp(a.t / 62);
    const sc = 1 - q * 0.3;
    g.save();
    g.translate(a.x, a.y - q * 14);
    g.scale(sc, sc);
    g.translate(-a.x, -a.y);
    drawFigure(g, { ...s, face: s.face * (1 - smooth(a.t / 14) * 0.8) }, look, { ...o, alpha: 1 - smooth((q - 0.45) / 0.55) });
    g.restore();
    return;
  }
  drawFigure(g, s, look, o);
}

/** Klidová póza pro titulní obrazovku. */
export function standing(x: number, y: number, face: number, t: number): Snapshot {
  const cloth: Pt[] = [];
  for (let i = 0; i < 6; i++) cloth.push({ x: x - face * (3 + i * 3.6), y: y - 74 + i * 2 + Math.sin(t / 14 - i * 0.8) * i * 0.7 });
  return { x, y, face, pose: pose({ hipY: 46.4 + Math.sin(t / 26) * 0.35, fFx: 7, fBx: -5, shF: 0.15, shB: -0.12 }), cloth };
}

