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
  /** natočení ramen a boků: kladné = přední rameno (kyčel) vpřed */
  tw: 0, hip: 0,
  /** zadní ruka drží jílec pod přední (0–1) */
  grip: 0,
  /** prsty: 0 volně pokrčené, 1 roztažené */
  open: 0,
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

/** Průběh přechodu: měkký, zrychlující (švih do rány) nebo dobíhající. */
type Ease = 'in' | 'out';
const ease = (t: number, e?: Ease) => (e === 'in' ? t * t : e === 'out' ? 1 - (1 - t) * (1 - t) : smooth(t));

/** Klíčové pózy v čase 0–1. */
function keyed(keys: [number, Pose, Ease?][], t: number): Pose {
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, a] = keys[i - 1];
      const [t1, b] = keys[i];
      return mix(a, b, ease(clamp((t - t0) / (t1 - t0)), keys[i][2]));
    }
  }
  return keys[keys.length - 1][1];
}

const THIGH = 22.6, SHIN = 21.4, TORSO = 30, UARM = 15.5, FARM = 14.5;

/** Paže s mečem: dlaň (dx, dy) od ramene a čepel v úhlu abs (0 = dolů, π/2 = vpřed, π = vzhůru). Loket míří dolů. */
function hold(dx: number, dy: number, abs: number): Pick<Pose, 'shF' | 'elF' | 'sword'> {
  const d = clamp(Math.hypot(dx, dy), 6, UARM + FARM - 0.2);
  const el = Math.acos(clamp((d * d - UARM * UARM - FARM * FARM) / (2 * UARM * FARM), -1, 1));
  let at = Math.atan2(dx, -dy);
  if (dy > 0 && dx < 0) at += Math.PI * 2;
  const sh = at - Math.atan2(FARM * Math.sin(el), UARM + FARM * Math.cos(el));
  return { shF: sh, elF: el, sword: abs - sh - el };
}

const CROUCH = pose({ hipX: -3, hipY: 23, lean: 0.62, head: -0.35, fFx: 9, fBx: -9, fBy: 3, fBr: 0.7, shF: 0.75, elF: 0.5, shB: 0.35, elB: 0.7 });
// střeh: obě ruce na jílci před břichem, hrot míří soupeři na hrdlo, váha na bříškách chodidel
const STANCE = pose({ hipX: -1, hipY: 41.5, lean: 0.1, head: -0.06, fFx: 14, fBx: -13, fBr: 0.22, ...hold(14.5, -18, 2.02), tw: 0.35, hip: 0.4, grip: 1 });

/** Chůze i běh: opěrná noha jede po zemi přesně rychlostí pohybu, druhá švihá dopředu. */
function gait(phase: number, stride: number, support: number, lift: number): [number, number, number] {
  const u = ((phase % 1) + 1) % 1;
  if (u < support) {
    const q = u / support;
    return [stride / 2 - stride * q, 0, q > 0.7 ? (q - 0.7) * 2.2 : q < 0.15 ? -0.3 * (1 - q / 0.15) : 0];
  }
  // švih: pata jde nejdřív nahoru k hýždi, koleno vyrazí vpřed a bérec dokmitne
  const q = (u - support) / (1 - support);
  const up = q < 0.36 ? smooth(q / 0.36) : 1 - smooth((q - 0.36) / 0.64);
  const run = clamp((lift - 5) / 16);
  return [-stride / 2 + stride * lerp(smooth(q), smooth(q) * 0.45 + q * q * (3 - 2 * q) * 0.55, run), up * lift, q < 0.3 ? lerp(0.66, 0.7 + run * 0.75, smooth(q / 0.3)) : lerp(0.7 + run * 0.75, -0.3, smooth((q - 0.3) / 0.62))];
}

/** Délka celého dvojkroku podle rychlosti (0 = opatrná chůze, 1 = běh). */
const cycleLen = (sp: number) => lerp(44, 118, sp);

function locomotion(phase: number, sp: number): Pose {
  const cyc = cycleLen(sp);
  const support = lerp(0.6, 0.39, sp);
  const stride = cyc * support;
  const lift = lerp(5, 25, sp);
  const f = gait(phase, stride, support, lift);
  const b = gait(phase + 0.5, stride, support, lift);
  const swing = Math.cos(phase * Math.PI * 2);
  const amp = lerp(0.24, 0.92, sp);
  // chůze má tělo nejvýš uprostřed opory, běh naopak nejníž (noha pruží)
  const bob = lerp(Math.cos((phase - 0.3) * Math.PI * 4) * 0.9, -Math.cos((phase - 0.195) * Math.PI * 4) * 2.7, sp);
  return pose({
    hipX: lerp(0, 2, sp),
    hipY: lerp(45.8, 43.6, sp) + bob,
    lean: lerp(0.05, 0.25, sp) + Math.sin(phase * Math.PI * 4) * 0.03,
    head: -lerp(0.02, 0.16, sp) - Math.sin(phase * Math.PI * 4) * 0.03,
    fFx: f[0] + 1, fFy: f[1], fFr: f[2],
    fBx: b[0] + 1, fBy: b[1], fBr: b[2],
    // ruka vpředu je víc pokrčená než ta za tělem
    shF: -swing * amp - 0.1 * sp + 0.05, elF: lerp(0.35, 1.35, sp) - swing * lerp(0.15, 0.45, sp),
    shB: swing * amp - 0.1 * sp + 0.05, elB: lerp(0.35, 1.35, sp) + swing * lerp(0.15, 0.45, sp),
    tw: -swing * lerp(0.35, 0.9, sp), hip: swing * lerp(0.3, 0.8, sp),
  });
}

// Šplhání: souřadnice od visu (hrana římsy je 14 vpřed a 96 nahoru).
const HANG = pose({
  hipX: -1, hipY: 38, lean: 0.02, head: -0.15, fFx: 2, fFy: -10, fFr: 0.9, fBx: -4, fBy: -8, fBr: 1.0,
  shF: 2.9, elF: 0.1, shB: 2.8, elB: 0.1, hx: 15, hy: 97, hw: 1, open: 0.2,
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
      return mix(pose({ hipY: 43, fFx: 9 }), pose({ hipX: -7, hipY: 38, lean: -0.3, head: 0.2, fFx: 19, fFr: -0.35, fBx: -5, fBr: 0.3, shF: 1.2, elF: 0.5, shB: -0.9, elB: 0.7, open: 0.8, tw: 0.5 }), k);
    }
    case 'turn':
      return pose({ hipY: 43.5, lean: 0.06, fFx: 4, fBx: -4, fBy: Math.sin(clamp(t / 6) * Math.PI) * 4, shF: 0.4, elF: 0.8, shB: 0.2, elB: 0.8 });
    case 'sjump':
      return pose({ hipX: -4, hipY: 29, lean: 0.55, head: -0.3, fFx: 5, fBx: -5, fBr: 0.35, shF: -1.0, elF: 0.3, shB: -1.2, elB: 0.2 });
    case 'jump': {
      const long = Math.abs(a.vx) > 4;
      const k = clamp((a.vy + 7) / 14);
      const rise = long
        ? pose({ hipX: 2, hipY: 48, lean: 0.3, head: -0.2, fFx: 24, fFy: 20, fFr: 0.1, fBx: -25, fBy: 13, fBr: 1.1, shF: -0.9, elF: 0.7, shB: 1.7, elB: 0.5, tw: -0.8, hip: 0.7, open: 0.5 })
        : pose({ hipX: 1, hipY: 48, lean: 0.2, fFx: 13, fFy: 16, fFr: 0.3, fBx: -14, fBy: 7, fBr: 1.0, shF: 1.7, elF: 0.4, shB: 1.4, elB: 0.4 });
      const top = long
        ? pose({ hipX: 0, hipY: 47, lean: 0.24, head: -0.1, fFx: 30, fFy: 21, fFr: -0.2, fBx: -28, fBy: 21, fBr: 0.9, shF: -0.6, elF: 0.5, shB: 1.5, elB: 0.3, tw: -0.6, hip: 0.7, open: 0.7 })
        : pose({ hipY: 47, lean: 0.12, fFx: 16, fFy: 14, fFr: 0, fBx: -9, fBy: 14, fBr: 0.8, shF: 1.4, elF: 0.4, shB: -0.7, elB: 0.5 });
      const drop = pose({ hipX: -2, hipY: 47, lean: 0.08, fFx: 17, fFy: 3, fFr: -0.25, fBx: -9, fBy: 9, fBr: 0.6, shF: 1.2, elF: 0.4, shB: -1.1, elB: 0.4, open: 0.8 });
      return keyed([[0, rise], [0.5, top], [1, drop]], k);
    }
    case 'fall': {
      const panic = clamp((a.vy - 4) / 6);
      const w = Math.sin(life / 3.2) * 0.35 * panic;
      return mix(
        pose({ hipY: 47, lean: 0.06, fFx: 9, fFy: 4, fFr: 0.4, fBx: -8, fBy: 8, fBr: 0.7, shF: 0.9, elF: 0.5, shB: -0.8, elB: 0.5, open: 0.6 }),
        pose({ hipY: 47, lean: -0.1, head: 0.2, fFx: 12 + w * 12, fFy: 9, fFr: 0.3, fBx: -11 + w * 12, fBy: 13, fBr: 0.8, shF: 2.1 + w, elF: 0.6, shB: -1.5 + w, elB: 0.5, open: 1 }),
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
      const up = pose({ hipY: 48 + l, lean: 0, head: -0.4, fFx: 3, fFy: l, fFr: l ? 1 : 0, fBx: -3, fBy: l * 0.9, fBr: l ? 1.1 : 0, shF: 2.95, elF: 0.08, shB: 2.85, elB: 0.08, open: 1 });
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
      // ruka sáhne přes tělo k jílci, vytáhne čepel z pochvy a druhá ruka se přidá
      return keyed([
        [0, pose({ hipY: 45, lean: 0.06 })],
        [4, pose({ hipY: 43, lean: 0.16, head: -0.1, fFx: 8, fBx: -8, ...hold(3, -25, -0.75), shB: 0.1, elB: 0.5, tw: -0.6 })],
        [9, pose({ hipY: 42, lean: 0.04, fFx: 12, fBx: -11, ...hold(19, 1, 1.0), shB: 0.2, elB: 0.9, tw: 0.7 }), 'in'],
        [14, STANCE],
      ], t);
    case 'fight': {
      // střeh žije: dech, pružení v kolenou a hrot, který hledá mezeru
      const br = Math.sin(life / 13), sw = Math.sin(life / 31);
      return pose({ ...STANCE, hipX: STANCE.hipX + sw * 1.3, hipY: STANCE.hipY + br * 0.9, ...hold(14.5 + sw * 1.4, -18 + br * 0.9, 2.02 + Math.sin(life / 21) * 0.09), tw: 0.35 + sw * 0.12 });
    }
    case 'fstep': {
      // nejdřív vykročí noha ve směru pohybu, druhá se přisune
      const q = clamp(t / 12);
      const s = (1 - Math.cos(Math.PI * q)) / 2; // skutečná dráha těla
      const mv = 21.6 * a.aux;
      const lead = q < 0.5 ? mv * smooth(q * 2) - mv * s : mv * (1 - s);
      const trail = q < 0.5 ? -mv * s : mv * smooth(q * 2 - 1) - mv * s;
      const l1 = q < 0.5 ? Math.sin(q * 2 * Math.PI) * 4 : 0;
      const l2 = q >= 0.5 ? Math.sin((q * 2 - 1) * Math.PI) * 4 : 0;
      const fwd = a.aux > 0;
      return pose({
        ...STANCE, hipY: 41.5 - Math.sin(q * Math.PI) * 1.6, lean: STANCE.lean + 0.05 * a.aux * Math.sin(q * Math.PI),
        fFx: STANCE.fFx + (fwd ? lead : trail), fFy: fwd ? l1 : l2,
        fBx: STANCE.fBx + (fwd ? trail : lead), fBy: fwd ? l2 : l1,
      });
    }
    case 'strike': {
      const { hit, end } = strikeTiming(a.kind);
      // nápřah je pomalý, švih zrychluje až do rány, pak čepel dobíhá a tělo se vrací do střehu
      const w0 = hit > 12 ? hit - 9 : 4, w1 = hit - 4;
      if (a.combo === 1) {
        // sek shora: obouruč za hlavu, boky a ramena se protočí, váha padne do přední nohy
        const wind = pose({ hipX: -6, hipY: 43.5, lean: -0.16, head: 0.1, fFx: 10, fBx: -14, fBr: 0.1, ...hold(-3, 19, 3.95), tw: -0.8, hip: -0.3, grip: 1 });
        const cut = pose({ hipX: 9, hipY: 36, lean: 0.36, head: -0.24, fFx: 29, fBx: -17, fBr: 0.6, ...hold(25, -7, 1.72), tw: 0.8, hip: 0.8, grip: 1 });
        const past = pose({ ...cut, hipX: 10, hipY: 34, lean: 0.5, head: -0.4, ...hold(16, -22, 0.95) });
        return keyed([[0, STANCE], [w0, wind, 'out'], [w1, pose({ ...wind, hipX: -7, lean: -0.2 })], [hit, cut, 'in'], [hit + 4, past, 'out'], [hit + 6, past], [end, STANCE]], t);
      }
      if (a.combo === 2) {
        // sek zdola: čepel se stáhne k zadnímu boku a tělo se rozvine vzhůru
        const wind = pose({ hipX: -5, hipY: 36, lean: 0.26, head: -0.2, fFx: 12, fBx: -14, fBr: 0.1, ...hold(-7, -25, -0.75), tw: -1, hip: -0.5, grip: 1 });
        const cut = pose({ hipX: 8, hipY: 38.5, lean: 0.14, head: -0.08, fFx: 28, fBx: -16, fBr: 0.55, ...hold(26, -8, 1.68), tw: 0.8, hip: 0.8, grip: 1 });
        const past = pose({ ...cut, hipY: 43, lean: -0.06, ...hold(17, 13, 2.75), tw: 1 });
        return keyed([[0, STANCE], [w0, wind, 'out'], [w1, pose({ ...wind, hipY: 34.5 })], [hit, cut, 'in'], [hit + 4, past, 'out'], [hit + 6, past], [end, STANCE]], t);
      }
      // bodnutí: jílec k boku, pak dlouhý výpad; zadní ruka pustí jílec a vyváží tělo
      const wind = pose({ hipX: -6, hipY: 39.5, lean: -0.04, head: 0.02, fFx: 13, fBx: -14, ...hold(3, -19, 1.66), tw: -0.9, hip: -0.4, grip: 1 });
      const lunge = pose({ hipX: 11, hipY: 32.5, lean: 0.3, head: -0.2, fFx: 35, fBx: -19, fBr: 0.6, ...hold(29.5, 0, 1.56), shB: -1.0, elB: 0.35, tw: 1, hip: 1, open: 0.7 });
      return keyed([[0, STANCE], [w0, wind, 'out'], [w1, pose({ ...wind, hipX: -8 })], [hit, lunge, 'in'], [hit + 4, lunge], [end, STANCE]], t);
    }
    case 'block': {
      // kryt: jílec u boku, čepel vysoko našikmo; při delším držení se paže chvějí
      const tired = clamp((t - 22) / 24);
      return pose({ ...STANCE, hipX: -4, hipY: 38 - tired * 1.5, lean: -0.05, head: -0.04, fBx: -16, ...hold(17.5, -4 - tired * 3 + Math.sin(t * 1.7) * 0.7 * tired, 2.72), tw: 0.1 });
    }
    case 'hurt': {
      // rána trhne tělem naráz, narovnává se pomalu
      const k = t < 4 ? smooth(t / 4) : 1 - smooth((t - 5) / 14);
      const hit = [
        pose({ hipX: -8, hipY: 38, lean: 0.5, head: 0.35, fFx: 13, fBx: -15, ...hold(12, -21, 1.0), shB: 0.75, elB: 1.1, tw: -0.5 }),
        pose({ hipX: -5, hipY: 38, lean: -0.46, head: -0.7, fFx: 15, fBx: -16, ...hold(13, -25, 0.8), shB: -1.2, elB: 0.6, tw: -0.9, open: 1 }),
        pose({ hipX: -7, hipY: 41, lean: -0.3, head: 0.5, fFx: 12, fBx: -17, ...hold(18, 10, 2.9), shB: -1.3, elB: 0.5, tw: 0.6, open: 1 }),
      ][a.combo % 3];
      return mix(STANCE, hit, k);
    }
    case 'recoil': {
      const k = t < 3 ? smooth(t / 3) : 1 - smooth((t - 5) / 13);
      return mix(STANCE, pose({ ...STANCE, hipX: -7, lean: -0.24, head: 0.1, fBx: -18, ...hold(10, 15, 3.35), tw: -0.4 }), k);
    }
    case 'dead': {
      if (a.death === 'impale') return pose({ hipY: 25, lean: -1.25, head: 0.5, fFx: 22, fFy: 6, fFr: -0.4, fBx: 14, fBy: 1, shF: -0.8, elF: 0.2, shB: -0.9, elB: 0.2, sword: 0.3, open: 0.7 });
      if (a.death === 'fall') return pose({ hipX: -8, hipY: 7, lean: 1.5, head: 0.1, fFx: -48, fFy: 2, fFr: 1.3, fBx: -44, fBy: 1, fBr: 1.3, shF: 1.6, elF: 0.5, shB: 0.8, elB: 0.6, sword: 0.1, open: 0.6 });
      if (a.combo === 0) {
        // bodnutí: chytne se za ránu, klesne na kolena a padne dopředu
        const clutch = pose({ hipX: -5, hipY: 38, lean: 0.55, head: 0.5, fFx: 8, fBx: -9, shF: -0.3, elF: 1.95, shB: -0.1, elB: 1.75 });
        const kneel = pose({ hipX: 0, hipY: 23, lean: 0.5, head: 0.7, fFx: -14, fFy: 2, fFr: 1.2, fBx: -20, fBy: 2, fBr: 1.3, shF: -0.35, elF: 1.9, shB: -0.15, elB: 1.7 });
        const face = pose({ hipX: 4, hipY: 7, lean: 1.52, head: 0.05, fFx: -37, fFy: 1, fFr: 1.3, fBx: -33, fBy: 1, fBr: 1.3, shF: 1.5, elF: 0.06, shB: 1.1, elB: 0.45, open: 0.6 });
        return keyed([[0, pose({ hipY: 43 })], [8, clutch], [26, kneel], [40, kneel], [54, face]], a.deadT);
      }
      const knees = pose({ hipX: -4, hipY: 26, lean: 0.25, head: 0.5, fFx: 6, fBx: -24, fBy: 3, fBr: 1.2, shF: 0.2, elF: 0.3, shB: 0.1, elB: 0.3, sword: 0.9 });
      const flat = pose({ hipX: -6, hipY: 7, lean: -1.5, head: -0.1, fFx: 36, fFy: 1, fFr: -0.7, fBx: 28, fBy: 1, fBr: -0.5, shF: -1.15, elF: 0.2, shB: -1.9, elB: 0.2, sword: 0.1, open: 0.8 });
      return keyed([[0, pose({ hipY: 42, lean: -0.15 })], [14, knees], [34, flat]], a.deadT);
    }
    default: {
      // klid: dýchání, přenášení váhy, občas pohled stranou
      const br = Math.sin(life / 26);
      const shift = Math.sin(life / 95);
      const look = Math.sin(life / 130) > 0.93 ? 0.18 : 0;
      return pose({ hipX: shift * 1.2, hipY: 46.4 + br * 0.35, lean: 0.03 + br * 0.012, head: look, fFx: 6, fBx: -4, shF: 0.12 + br * 0.03, shB: -0.1 - br * 0.03, tw: shift * 0.12, open: 0.1 });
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

export interface Pt { x: number; y: number }
interface Foot { x: number; sx: number; sy: number; t: number; on: boolean }

export interface Snapshot { x: number; y: number; face: number; pose: Pose; cloth: Pt[] }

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
    // po skoku souřadnic se chodidla počítají z přepočtené pózy, ne z původní výšky
    this.plant(a, p, face, jumped && this.from ? { ...old, x: a.x, face, pose: this.from } : old);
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
    if (a.st === 'strike' && a.t > strikeTiming(a.kind).hit - 4) {
      // mezi snímky se oblouk dopočítá, jinak by byla stopa hranatá
      for (const k of [0.25, 0.5, 0.75, 1]) {
        const j = joints(lerp(old.x, a.x, k), a.y, face, mix(old.pose, p, k));
        this.trail.unshift([j.handF, j.tip]);
      }
      this.trail.length = Math.min(this.trail.length, 20);
    } else this.trail.length = Math.max(0, this.trail.length - 4);
  }

  /** Mrknutí jednou za pár vteřin. */
  get blinking() { return this.life % 211 < 7; }

  at(k: number): Snapshot {
    const a = this.prev, b = this.cur;
    return {
      x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), face: lerp(a.face, b.face, k), pose: mix(a.pose, b.pose, k),
      cloth: b.cloth.map((q, i) => ({ x: lerp(a.cloth[i].x, q.x, k), y: lerp(a.cloth[i].y, q.y, k) })),
    };
  }
}

// ── kostra ──────────────────────────────────────────────────────
const BLADE = 44;
/** O kolik níž na jílci drží zadní ruka. */
const GRIP2 = 6.6;

export interface Joints {
  /** bod mezi kyčlemi, zlom páteře, kořen krku */
  hip: Pt; waist: Pt; neck: Pt; head: Pt;
  hipF: Pt; hipB: Pt; shF: Pt; shB: Pt;
  kneeF: Pt; footF: Pt; kneeB: Pt; footB: Pt;
  elbF: Pt; handF: Pt; elbB: Pt; handB: Pt; tip: Pt;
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

/** Kotník podle odvalu chodidla: zvednutá pata se točí přes bříško, zvednutá špička přes patu. */
function ankle(fx: number, fy: number, r: number): [number, number] {
  const c = Math.cos(r), s = Math.sin(r);
  return r > 0 ? [fx + 7 - 7 * c + 3.5 * s, fy + 7 * s + 3.5 * c] : [fx - 3.5 + 3.5 * c + 3.5 * s, fy - 3.5 * s + 3.5 * c];
}

export function joints(x: number, y: number, face: number, p: Pose): Joints {
  // výpočet v rovině postavy (u = dopředu, v = nahoru), teprve pak natočení
  const hu = p.hipX, hv = p.hipY;
  // páteř se láme v pase: pánev se naklání méně než hrudník
  // (vleže je tělo rovné)
  const flat = clamp((Math.abs(p.lean) - 0.9) / 0.5);
  const lo = p.lean * lerp(0.6, 1, flat), hi = p.lean * lerp(1.22, 1, flat);
  const wu = hu + Math.sin(lo) * 11, wv = hv + Math.cos(lo) * 11;
  const T2 = TORSO - 11;
  const nu = wu + Math.sin(hi) * T2, nv = wv + Math.cos(hi) * T2;
  const su = wu + Math.sin(hi) * (T2 - 4), sv = wv + Math.cos(hi) * (T2 - 4);
  const headA = p.lean * 0.55 + p.head * 0.6;
  const heu = nu + Math.sin(headA) * 10 + 1.2, hev = nv + Math.cos(headA) * 10;
  // ramena a kyčle se otáčejí kolem páteře
  const cs = Math.cos(hi), ss = -Math.sin(hi);
  const tf = p.tw * 4.2, th = p.hip * 2.2;
  const sF: [number, number] = [su + cs * tf, sv + ss * tf], sB: [number, number] = [su - cs * tf, sv - ss * tf];
  const aF = ankle(p.fFx, p.fFy, p.fFr), aB = ankle(p.fBx, p.fBy, p.fBr);
  const legF = ik(hu + th, hv, aF[0], aF[1], THIGH, SHIN, 1);
  const legB = ik(hu - th, hv, aB[0], aB[1], THIGH, SHIN, 1);
  const arm = (o: [number, number], sh: number, el: number, tx: number, ty: number, w: number): [number, number, number, number] => {
    const e2 = Math.max(-0.05, el); // loket se dozadu neprohne
    const eu = o[0] + Math.sin(sh) * UARM, ev = o[1] - Math.cos(sh) * UARM;
    const hau = eu + Math.sin(sh + e2) * FARM, hav = ev - Math.cos(sh + e2) * FARM;
    if (w <= 0.01) return [eu, ev, hau, hav];
    const k = ik(o[0], o[1], tx, ty, UARM, FARM, -1);
    return [lerp(eu, k[0], w), lerp(ev, k[1], w), lerp(hau, k[2], w), lerp(hav, k[3], w)];
  };
  const swordAng = p.shF + p.elF + p.sword;
  const bu = Math.sin(swordAng), bv = -Math.cos(swordAng);
  const rF = arm(sF, p.shF, p.elF, p.hx + 2, p.hy, p.hw);
  const rB = p.hw > 0.01
    ? arm(sB, p.shB, p.elB, p.hx - 2, p.hy, p.hw)
    : arm(sB, p.shB, p.elB, rF[2] - bu * GRIP2, rF[3] - bv * GRIP2, p.grip);
  const P = (u: number, v: number, side = 0): Pt => ({ x: x + u * face + side * (1 - Math.abs(face)), y: y - v });
  // při pohledu zepředu jsou ruce s mečem u sebe
  const hs = lerp(9, 1, p.grip);
  return {
    hip: P(hu, hv), waist: P(wu, wv), neck: P(nu, nv), head: P(heu, hev),
    hipF: P(hu + th, hv, 4), hipB: P(hu - th, hv, -4), shF: P(sF[0], sF[1], 8), shB: P(sB[0], sB[1], -8),
    kneeF: P(legF[0], legF[1], 4.5), footF: P(legF[2], legF[3], 4.5), kneeB: P(legB[0], legB[1], -4.5), footB: P(legB[2], legB[3], -4.5),
    elbF: P(rF[0], rF[1], 10), handF: P(rF[2], rF[3], hs), elbB: P(rB[0], rB[1], -10), handB: P(rB[2], rB[3], -hs),
    tip: P(rF[2] + bu * BLADE, rF[3] + bv * BLADE, hs),
  };
}

// ── vzhled ──────────────────────────────────────────────────────
export interface Look {
  skin: string; skinB: string; hair: string;
  sleeve: string; sleeveB: string; cuff: string;
  /** rukavice; bez nich je vidět kůže */
  glove?: string; gloveB?: string;
  torso: string; torsoLo: string; trim: string;
  legs: string; legsB: string;
  boots: string; bootsB: string;
  cloth: string; clothW: number;
  head: 'klobouk' | 'prilba' | 'hrnec';
  metal?: string; crest?: string;
}

export const BAJAJA: Look = {
  skin: '#e8b48c', skinB: '#c08f6c', hair: '#4a2d1a', sleeve: '#f3ecdc', sleeveB: '#b9b0a0', cuff: '#cdbf9f', torso: '#3f7a4c', torsoLo: '#2a5638', trim: '#e2b94f',
  legs: '#8a6240', legsB: '#5c412c', boots: '#4e3324', bootsB: '#35241b', cloth: '#d23a3a', clothW: 3.2, head: 'klobouk',
};
export const STRAZ: Look = {
  skin: '#cf9f7c', skinB: '#a37a5e', hair: '#2a211c', sleeve: '#8a8f99', sleeveB: '#5a5e68', cuff: '#4d3527', glove: '#7a5539', gloveB: '#563b28', torso: '#7c3f34', torsoLo: '#562a25', trim: '#c9a552',
  legs: '#4a4650', legsB: '#322f38', boots: '#2f2826', bootsB: '#211d1c', cloth: '#5e2f29', clothW: 3, head: 'prilba', metal: '#a3a9b5',
};
export const RYTIR: Look = {
  skin: '#b88f70', skinB: '#8f6d54', hair: '#111', sleeve: '#4b505d', sleeveB: '#2e323c', cuff: '#6b7180', glove: '#727989', gloveB: '#4a4f5c', torso: '#3a3e4a', torsoLo: '#262933', trim: '#a33a3f',
  legs: '#3f434f', legsB: '#292c35', boots: '#30333d', bootsB: '#20222a', cloth: '#7d1f2b', clothW: 8, head: 'hrnec', metal: '#565c6b', crest: '#b52a35',
};

type Ctx = CanvasRenderingContext2D;
const INK = 'rgba(14,9,14,0.62)';

/** Úd s proměnnou tloušťkou. */
function limb(g: Ctx, a: Pt, b: Pt, ra: number, rb: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  g.beginPath();
  g.arc(a.x, a.y, ra, ang + Math.PI / 2, ang - Math.PI / 2);
  g.arc(b.x, b.y, rb, ang - Math.PI / 2, ang + Math.PI / 2);
  g.closePath();
  g.fill();
}

/** Řez údem: bod na ose a šířka vpřed (f) a vzad (b). */
type Cut = [Pt, number, number];
const along = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

/** Obrys svalnatého údu vedený plynule přes klouby. s0–s1 vybírá pruh šířky (−1 vzadu, 1 vpředu). */
function flesh(g: Ctx, cuts: Cut[], q: number, s0 = -1, s1 = 1) {
  const n = cuts.length;
  const A: Pt[] = [], B: Pt[] = [];
  cuts.forEach(([c, f, b], i) => {
    const o = cuts[Math.max(0, i - 1)][0], e = cuts[Math.min(n - 1, i + 1)][0];
    const d = Math.hypot(e.x - o.x, e.y - o.y) || 1;
    // kolmice „dopředu“ (osa vede shora dolů)
    const nx = ((e.y - o.y) / d) * q, ny = (-(e.x - o.x) / d) * q;
    const w = (s: number) => (s > 0 ? s * f : s * b);
    A.push({ x: c.x + nx * w(s1), y: c.y + ny * w(s1) });
    B.push({ x: c.x + nx * w(s0), y: c.y + ny * w(s0) });
  });
  const ring = [...A, ...B.reverse()];
  const m = ring.length;
  g.beginPath();
  g.moveTo((ring[m - 1].x + ring[0].x) / 2, (ring[m - 1].y + ring[0].y) / 2);
  for (let i = 0; i < m; i++) {
    const a = ring[i], b = ring[(i + 1) % m];
    g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  g.closePath();
}

/** Vybarvený úd: kontura, stín na zadní straně a světlo na přední. */
function body(g: Ctx, cuts: Cut[], q: number, color: string, lit = 1) {
  flesh(g, cuts, q);
  // obrys pod výplní: v ostrém ohybu se kříží a uvnitř údu nesmí být vidět
  g.strokeStyle = '#1d141c';
  g.lineWidth = 1.7;
  g.stroke();
  g.fillStyle = color;
  g.fill();
  if (lit <= 0) return;
  flesh(g, cuts, q, -0.94, -0.3);
  g.fillStyle = `rgba(20,8,20,${0.2 * lit})`;
  g.fill();
  flesh(g, cuts, q, 0.24, 0.8);
  g.fillStyle = `rgba(255,236,204,${0.15 * lit})`;
  g.fill();
}

function leg(g: Ctx, hip: Pt, knee: Pt, foot: Pt, rot: number, q: number, face: number, cloth: string, leather: string, lit: number, metal?: string) {
  // stehno je silnější vpředu, lýtko vzadu
  body(g, [
    [hip, 6.6, 7.4], [along(hip, knee, 0.35), 7, 6.3], [along(hip, knee, 0.75), 5.5, 4.8],
    [knee, 5.2, 4], [along(knee, foot, 0.3), 3.9, 5.5], [along(knee, foot, 0.65), 3.1, 3.9], [foot, 2.8, 2.9],
  ], q, cloth, lit);
  // záhyby látky v podkolení
  const bent = Math.abs(Math.atan2(knee.y - hip.y, knee.x - hip.x) - Math.atan2(foot.y - knee.y, foot.x - knee.x));
  if (bent > 0.35) {
    g.strokeStyle = 'rgba(14,9,14,0.3)';
    g.lineWidth = 0.8;
    g.beginPath();
    for (const t of [0.8, 0.92]) { const m = along(hip, knee, t); g.moveTo(m.x - q * 4, m.y + 1); g.lineTo(m.x + q * 1.5, m.y - 0.6); }
    g.stroke();
  }
  // holínka s ohrnutým okrajem
  body(g, [[along(knee, foot, 0.36), 4.3, 5.7], [along(knee, foot, 0.65), 3.6, 4.4], [foot, 3.5, 3.6]], q, leather, lit * 0.9);
  const c0 = along(knee, foot, 0.33), c1 = along(knee, foot, 0.45);
  body(g, [[c0, 5, 6.2], [c1, 4.6, 5.8]], q, leather, lit * 0.5);
  if (metal) {
    g.fillStyle = metal;
    g.beginPath(); g.ellipse(knee.x + q * 1.6, knee.y, 4.2, 5, 0, 0, 7); g.fill();
    g.strokeStyle = INK; g.lineWidth = 0.8; g.stroke();
  }
  // chodidlo: pata a nárt se zvedají, prsty zůstávají na zemi
  const f = Math.abs(face) < 0.3 ? 0.42 * (Math.sign(face) || 1) : face;
  const toe = clamp(rot, 0, 0.9);
  g.save();
  g.translate(foot.x, foot.y);
  g.scale(f, 1);
  g.rotate(rot);
  g.fillStyle = leather;
  g.strokeStyle = INK;
  g.lineWidth = 0.9;
  g.save();
  g.translate(7, 1.4);
  g.rotate(-toe * 0.85);
  g.beginPath();
  g.moveTo(-1.6, -2.6); g.quadraticCurveTo(3.4, -2.2, 5.2, 0.3); g.quadraticCurveTo(5.6, 2.1, 4.4, 2.1); g.lineTo(-1.6, 2.1);
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(-1, 1.3, 5.6, 0.9);
  g.restore();
  g.fillStyle = leather;
  g.beginPath();
  g.moveTo(-3.4, -2.4); g.quadraticCurveTo(-5, 0.6, -4.2, 3.5); g.lineTo(-1, 3.5); g.lineTo(0.2, 2.9); g.lineTo(3.4, 3.5); g.lineTo(7.4, 3.5);
  g.quadraticCurveTo(8.2, 0.4, 6.4, -1.2); g.quadraticCurveTo(3.4, -2.4, 2.8, -4);
  g.fill();
  g.beginPath();
  g.moveTo(-3.4, -2.4); g.quadraticCurveTo(-5, 0.6, -4.2, 3.5); g.lineTo(-1, 3.5); g.lineTo(0.2, 2.9); g.lineTo(3.4, 3.5); g.lineTo(7.4, 3.5);
  g.moveTo(6.4, -1.2); g.quadraticCurveTo(3.4, -2.4, 2.8, -4);
  g.stroke();
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(-4.2, 2.6, 3.4, 1);
  if (lit > 0.5) { g.strokeStyle = 'rgba(255,230,200,0.22)'; g.lineWidth = 1; g.beginPath(); g.moveTo(3, -2.2); g.quadraticCurveTo(5, -0.9, 7.4, -0.6); g.stroke(); }
  g.restore();
}

function arm(g: Ctx, sh: Pt, el: Pt, hand: Pt, q: number, look: Look, back: boolean, c: (s: string) => string, wide: number) {
  const col = c(back ? look.sleeveB : look.sleeve);
  const lit = back ? 0.35 : 1;
  const w = 1 - wide * 0.1;
  // paže se u lokte vždy zužuje, předloktí je nejsilnější pod ním
  body(g, [
    [sh, 5 * w, 5.2 * w], [along(sh, el, 0.35), 4.9 * w, 4.8 * w], [along(sh, el, 0.8), 3.9, 4.1],
    [el, 3.7, 4.2], [along(el, hand, 0.25), 4.1, 4], [along(el, hand, 0.62), 3.1, 3.1], [along(el, hand, 0.74), 2.6, 2.6],
  ], q, col, lit);
  g.strokeStyle = 'rgba(14,9,14,0.24)';
  g.lineWidth = 0.7;
  g.beginPath();
  for (const t of [0.78, 0.92]) { const m = along(sh, el, t); g.moveTo(m.x - 2.2, m.y - 1); g.lineTo(m.x + 2, m.y + 0.8); }
  g.stroke();
  // manžeta
  body(g, [[along(el, hand, 0.58), 3.5, 3.5], [along(el, hand, 0.76), 3, 3]], q, c(look.cuff), lit * 0.6);
}

/** Sevřená pěst na jílci. near = vidíme hřbet ruky, jinak dlaň a konečky prstů přes jílec. */
function fistBack(g: Ctx, hand: Pt, wrist: number, skin: string) {
  // zápěstí a dlaň pod jílcem
  g.fillStyle = INK;
  const w = { x: hand.x - Math.cos(wrist) * 5, y: hand.y - Math.sin(wrist) * 5 };
  limb(g, w, hand, 2.8, 3.7);
  g.fillStyle = skin;
  limb(g, w, hand, 2.1, 3);
}
function fistFront(g: Ctx, hand: Pt, wrist: number, grip: number, skin: string, near: boolean) {
  g.save();
  g.translate(hand.x, hand.y);
  g.rotate(grip);
  // strana jílce, na které leží zápěstí
  const rel = Math.sin(wrist - grip);
  const s = rel >= 0 ? -1 : 1;
  g.scale(1, s);
  g.lineCap = 'round';
  if (near) {
    // hřbet ruky
    g.fillStyle = skin;
    g.strokeStyle = INK;
    g.lineWidth = 0.7;
    g.beginPath(); g.roundRect(-3.7, -1.6, 7.2, 4.6, 1.9); g.fill(); g.stroke();
  }
  // čtyři prsty vedle sebe přes jílec
  for (let i = 0; i < 4; i++) {
    const x = -2.8 + i * 1.85;
    const len = [2.3, 2.9, 3.1, 2.7][i];
    const y0 = near ? -0.7 : 2.4, y1 = near ? -len - 0.3 : 2.4 - len - 0.9;
    g.strokeStyle = INK; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x + 0.25, y1); g.stroke();
    g.strokeStyle = skin; g.lineWidth = 1.65;
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x + 0.25, y1); g.stroke();
    // kloub
    g.fillStyle = 'rgba(255,244,226,0.38)';
    g.beginPath(); g.arc(x + 0.15, near ? y1 + 1.1 : y1 + 0.5, 0.5, 0, 7); g.fill();
  }
  // palec podél jílce k záštitě
  g.strokeStyle = INK; g.lineWidth = 2.7;
  g.beginPath(); g.moveTo(-0.6, near ? 2.2 : 2.6); g.quadraticCurveTo(2.2, 2.5, 4, near ? 0.6 : 1.2); g.stroke();
  g.strokeStyle = skin; g.lineWidth = 1.8;
  g.beginPath(); g.moveTo(-0.6, near ? 2.2 : 2.6); g.quadraticCurveTo(2.2, 2.5, 4, near ? 0.6 : 1.2); g.stroke();
  g.restore();
}

/** Prázdná ruka: dlaň, čtyři dvoučlánkové prsty a palec. hook = prsty zaháknuté přes hranu. */
function openHand(g: Ctx, hand: Pt, wrist: number, q: number, skin: string, spread: number, hook: number) {
  g.save();
  g.translate(hand.x, hand.y);
  g.rotate(wrist);
  g.scale(1, q); // +y je u svěšené ruky dozadu
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const curl = lerp(lerp(0.75, 0.12, spread), 1.35, hook);
  const fan = lerp(0.05, 0.2, spread);
  const fingers = (col: string, extra: number) => {
    g.strokeStyle = col;
    for (let i = 0; i < 4; i++) {
      const y = -1.9 + i * 1.25, L = [2.6, 3, 2.9, 2.2][i];
      const a0 = (i - 1.5) * fan - curl * 0.35, a1 = a0 - curl;
      const mx = 1.2 + Math.cos(a0) * L, my = y + Math.sin(a0) * L;
      g.lineWidth = 1.45 + extra;
      g.beginPath(); g.moveTo(0.4, y); g.lineTo(mx, my); g.lineTo(mx + Math.cos(a1) * L * 0.85, my + Math.sin(a1) * L * 0.85); g.stroke();
    }
    // palec
    const ta = -lerp(0.5, 1.0, spread);
    g.lineWidth = 1.7 + extra;
    g.beginPath(); g.moveTo(-2.4, -1.6); g.lineTo(-0.4 + Math.cos(ta) * 1.6, -2.1 + Math.sin(ta) * 2); g.lineTo(1.6 + Math.cos(ta) * 1.8, -2.5 + Math.sin(ta) * 2.4); g.stroke();
  };
  fingers(INK, 1);
  g.fillStyle = INK;
  g.beginPath(); g.roundRect(-5.6, -3.2, 7.6, 6.2, 2.6); g.fill();
  g.fillStyle = skin;
  g.beginPath(); g.roundRect(-5.4, -2.6, 6.8, 5, 2.2); g.fill();
  fingers(skin, 0);
  g.restore();
}

function drawHead(g: Ctx, h: Pt, look: Look, face: number, tilt: number, flash: boolean, mood: number, blink: boolean) {
  g.save();
  g.translate(h.x, h.y);
  const f = Math.abs(face) < 0.2 ? 0.2 * (Math.sign(face) || 1) : face;
  g.scale(f * 0.88, 0.88);
  g.rotate(tilt);
  const line = () => { g.strokeStyle = INK; g.lineWidth = 0.9; g.stroke(); };
  if (look.head !== 'hrnec') {
    // vlasy vzadu, u krku prameny
    g.fillStyle = look.hair;
    g.beginPath();
    g.moveTo(-1, -8); g.quadraticCurveTo(-9.6, -7.5, -9.2, 0.5); g.quadraticCurveTo(-9.6, 5, -7.6, 8.6); g.lineTo(-6, 6.6); g.lineTo(-4.6, 9); g.lineTo(-2.4, 5); g.lineTo(1, -2);
    g.closePath(); g.fill();
    // profil: čelo, nos, rty, brada, čelist
    const open = clamp(mood) * 1.5;
    g.fillStyle = flash ? '#fff' : look.skin;
    g.beginPath();
    g.moveTo(-2, -7.2);
    g.quadraticCurveTo(4.6, -8, 5.7, -3.4);
    g.quadraticCurveTo(5.4, -2.2, 6.1, -1.2);
    g.lineTo(8.2, 1.7);
    g.quadraticCurveTo(8.2, 2.7, 6.3, 2.7);
    g.lineTo(6.8, 3.9);
    g.lineTo(6 - open * 0.5, 4.4);
    g.lineTo(6.5 - open * 0.3, 5.1 + open);
    g.quadraticCurveTo(6.5, 8.3 + open, 3.8, 8.3 + open);
    g.quadraticCurveTo(0.6, 7.6 + open * 0.5, -2.2, 4);
    g.closePath();
    g.fill();
    line();
    // stín pod lícní kostí a na čelisti
    g.fillStyle = 'rgba(120,50,40,0.2)';
    g.beginPath(); g.moveTo(-1.6, 1.6); g.quadraticCurveTo(2.4, 3.6, 3.6, 7.8); g.quadraticCurveTo(0.6, 7.2, -2, 4); g.fill();
    g.fillStyle = 'rgba(205,85,60,0.2)';
    g.beginPath(); g.arc(3.5, 2.3, 1.7, 0, 7); g.fill();
    // ústa
    g.strokeStyle = 'rgba(95,30,28,0.85)'; g.lineWidth = 0.8;
    if (open > 0.4) { g.fillStyle = '#54191a'; g.beginPath(); g.ellipse(5.1, 4.7 + open * 0.35, 1.3, 0.5 + open * 0.4, 0, 0, 7); g.fill(); g.fillStyle = '#efe6d6'; g.fillRect(4.6, 4.1, 1.5, 0.6); }
    else { g.beginPath(); g.moveTo(6.2, 4.4); g.lineTo(4, 4.5); g.stroke(); }
    // oko a obočí (v boji stažené)
    if (blink) { g.strokeStyle = '#3a2018'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(3.2, -0.9); g.lineTo(5.3, -0.8); g.stroke(); }
    else {
      g.fillStyle = '#f6efe4'; g.beginPath(); g.ellipse(4.2, -1, 1.35, 1, 0.05, 0, 7); g.fill();
      g.fillStyle = '#2b1a12'; g.beginPath(); g.arc(4.75, -1, 0.75, 0, 7); g.fill();
      g.strokeStyle = '#2b1a12'; g.lineWidth = 0.55; g.beginPath(); g.moveTo(2.7, -1.5); g.quadraticCurveTo(4.2, -2.4, 5.5, -1.5); g.stroke();
    }
    g.strokeStyle = look.hair; g.lineWidth = 1.05; g.beginPath(); g.moveTo(2.2, -3.4 - (mood > 0 ? 0.3 : 0)); g.lineTo(5.6, -3.3 + (mood > 0 ? 0.8 : 0)); g.stroke();
    // kotleta a ucho
    g.fillStyle = look.hair;
    g.beginPath(); g.moveTo(-3.4, -5.6); g.quadraticCurveTo(1.8, -5.4, 1, -1); g.lineTo(0.2, 2.2); g.quadraticCurveTo(-1.4, 4, -3.6, 4); g.fill();
    g.fillStyle = look.skin; g.beginPath(); g.ellipse(-1.2, 0.2, 1.45, 2.2, -0.15, 0, 7); g.fill();
    g.strokeStyle = 'rgba(110,50,35,0.6)'; g.lineWidth = 0.6; g.stroke();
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
    g.fillStyle = 'rgba(0,0,0,0.2)';
    g.beginPath(); g.moveTo(-7.2, -4.4); g.quadraticCurveTo(-6.8, -13, -1.6, -12.8); g.quadraticCurveTo(-4.6, -9, -3.4, -4.5); g.fill();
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
    g.strokeStyle = 'rgba(120,100,70,0.6)'; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(-3, -6); g.quadraticCurveTo(-9, -11, -16.4, -16); g.stroke();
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

/** Meč pro obě ruce: hand je místo přední dlaně těsně pod záštitou. */
export function drawSword(g: Ctx, hand: Pt, tip: Pt, blood = 0) {
  const dx = tip.x - hand.x, dy = tip.y - hand.y;
  const d = Math.hypot(dx, dy) || 1;
  g.save();
  g.translate(hand.x, hand.y);
  g.rotate(Math.atan2(dy, dx));
  // čepel s výbrusem
  g.fillStyle = '#dfe5ef';
  g.strokeStyle = INK;
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(5, -1.8); g.lineTo(d - 6, -1.3); g.lineTo(d, 0); g.lineTo(d - 6, 1.3); g.lineTo(5, 1.8);
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#8f9cb2';
  g.beginPath(); g.moveTo(5, 0); g.lineTo(d - 1, 0); g.lineTo(d - 6, 1.2); g.lineTo(5, 1.7); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.fillRect(6, -1.35, d - 14, 0.5);
  if (blood > 0) {
    g.fillStyle = `rgba(150,14,18,${clamp(blood)})`;
    g.beginPath();
    g.moveTo(d - 18, -1.3); g.quadraticCurveTo(d - 13, 0.6, d - 9, -0.4); g.lineTo(d - 5, 1.2); g.lineTo(d, 0); g.lineTo(d - 5, -1.2);
    g.fill();
  }
  // jílec ovinutý kůží
  g.fillStyle = '#4a2a1c';
  g.beginPath(); g.roundRect(-10, -1.3, 14, 2.6, 1); g.fill(); g.stroke();
  g.strokeStyle = 'rgba(214,170,110,0.45)'; g.lineWidth = 0.5;
  g.beginPath(); for (let i = -9; i < 3; i += 1.8) { g.moveTo(i, 1.2); g.lineTo(i + 1, -1.2); } g.stroke();
  g.fillStyle = '#d3a93f'; g.strokeStyle = INK; g.lineWidth = 0.7;
  g.beginPath(); g.moveTo(3.4, -6.6); g.quadraticCurveTo(5.4, 0, 3.4, 6.6); g.lineTo(5.6, 6.9); g.quadraticCurveTo(6.6, 0, 5.6, -6.9); g.closePath(); g.fill(); g.stroke();
  g.beginPath(); g.arc(-11.4, 0, 2.1, 0, 7); g.fill(); g.stroke();
  g.fillStyle = '#b8323a'; g.beginPath(); g.arc(-11.4, 0, 0.9, 0, 7); g.fill();
  g.restore();
}

export interface DrawOpts {
  alpha?: number; flash?: boolean; armed?: boolean; bottle?: string; wounds?: number; bloody?: number;
  /** pochva u pasu; full = meč je v ní */
  sheath?: 'full' | 'empty';
  /** výraz: 0 klid, 1 křik; blink = zavřené oči */
  mood?: number; blink?: boolean;
}

/** Nakreslí postavu v zadané póze. */
export function drawFigure(g: Ctx, s: Snapshot, look: Look, o: DrawOpts = {}) {
  const p = s.pose;
  const face = s.face;
  const j = joints(s.x, s.y, face, p);
  const wide = 1 - Math.abs(face);
  const q = face >= 0 ? 1 : -1;
  g.save();
  g.lineJoin = 'round';
  if (o.alpha !== undefined) g.globalAlpha = o.alpha;
  const c = (col: string) => (o.flash ? '#fff4e6' : col);
  const plate = look.head === 'hrnec';

  // plášť nebo cípy šátku
  g.fillStyle = c(look.cloth);
  g.strokeStyle = 'rgba(14,9,14,0.45)';
  g.lineWidth = 0.8;
  g.beginPath();
  const n = s.cloth.length;
  const side: Pt[] = [];
  s.cloth.forEach((k, i) => {
    const a = s.cloth[Math.max(0, i - 1)], b = s.cloth[Math.min(n - 1, i + 1)];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const w = look.clothW > 5 ? look.clothW * (0.45 + (i / n) * 0.85) : look.clothW * (1.1 - (i / n) * 0.6);
    const ux = (-(b.y - a.y) / d) * w, uy = ((b.x - a.x) / d) * w;
    if (i) g.lineTo(k.x + ux, k.y + uy);
    else g.moveTo(k.x + ux, k.y + uy);
    side.push({ x: k.x - ux, y: k.y - uy });
  });
  for (const k of side.reverse()) g.lineTo(k.x, k.y);
  g.closePath();
  g.fill();
  g.stroke();

  const wristF = Math.atan2(j.handF.y - j.elbF.y, j.handF.x - j.elbF.x);
  const wristB = Math.atan2(j.handB.y - j.elbB.y, j.handB.x - j.elbB.x);
  const grip = Math.atan2(j.tip.y - j.handF.y, j.tip.x - j.handF.x);
  const both = !!o.armed && p.grip > 0.55;
  const skinF = c(look.glove ?? look.skin), skinB = c(look.gloveB ?? look.skinB);
  const hook = clamp(p.hw);

  // zadní ruka a zadní noha
  arm(g, j.shB, j.elbB, j.handB, q, look, true, c, wide);
  if (!both) openHand(g, j.handB, wristB, q, skinB, p.open, hook);
  leg(g, j.hipB, j.kneeB, j.footB, p.fBr, q, face, c(look.legsB), c(look.bootsB), 0.35, plate ? c('#3b404c') : undefined);
  leg(g, j.hipF, j.kneeF, j.footF, p.fFr, q, face, c(look.legs), c(look.boots), 1, plate ? c(look.metal!) : undefined);

  // trup: osa pánev – pas – hrudník – krk
  const w = 1 + wide * 0.42;
  const spine: Cut[] = [
    [along(j.hip, j.waist, -0.35), 6.6 * w, 7.4 * w], [along(j.hip, j.waist, 0.3), 6.2 * w, 6.8 * w], [j.waist, 5.9 * w, 5.6 * w],
    [along(j.waist, j.neck, 0.45), 8 * w, 6.9 * w], [along(j.waist, j.neck, 0.8), 6.9 * w, 7 * w], [along(j.waist, j.neck, 1.02), 3.2, 3.8],
  ];
  // osa trupu vede zdola nahoru, „dopředu“ je tedy na druhé straně
  const T = (t: number, out: number): Pt => {
    // t: −1 pánev … 0 pas … 1 krk
    const a = t < 0 ? j.hip : j.waist, b = t < 0 ? j.waist : j.neck;
    const m = t < 0 ? along(a, b, 1 + t) : along(a, b, t);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: m.x + (-(b.y - a.y) / d) * q * out, y: m.y + ((b.x - a.x) / d) * q * out };
  };
  // šos vesty se pokládá přes stehna
  const kf = along(j.hipF, j.kneeF, 0.48), kb = along(j.hipB, j.kneeB, 0.42);
  const fwd = (kf.x - kb.x) * q >= 0 ? kf : kb, rear = fwd === kf ? kb : kf;
  const h1 = T(-0.1, 6 * w), h2 = T(-0.1, -6 * w), hm = along(fwd, rear, 0.5);
  g.fillStyle = c(look.torsoLo);
  g.strokeStyle = INK;
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(h2.x, h2.y);
  g.quadraticCurveTo(T(-0.9, -9 * w).x, T(-0.9, -9 * w).y, rear.x - q * 7.2, rear.y);
  g.quadraticCurveTo(hm.x, Math.max(fwd.y, rear.y) + 1.5, fwd.x + q * 7.4, fwd.y);
  g.quadraticCurveTo(T(-0.9, 9 * w).x, T(-0.9, 9 * w).y, h1.x, h1.y);
  g.closePath();
  g.fill();
  g.stroke();
  // rozparek a lem šosu
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  g.beginPath(); g.moveTo(j.hip.x, j.hip.y - 4); g.quadraticCurveTo(j.hip.x, j.hip.y + 3, hm.x + q * 1.5, hm.y + 1); g.stroke();
  g.strokeStyle = c(look.trim);
  g.lineWidth = 1.1;
  g.beginPath(); g.moveTo(rear.x - q * 6.8, rear.y - 0.6); g.quadraticCurveTo(hm.x, Math.max(fwd.y, rear.y) + 0.7, fwd.x + q * 7, fwd.y - 0.6); g.stroke();

  flesh(g, spine, -q);
  const top = T(1, 0), bot = T(-1, 0);
  const gr = g.createLinearGradient(top.x, top.y, bot.x, bot.y);
  gr.addColorStop(0, c(look.torso));
  gr.addColorStop(1, c(look.torsoLo));
  g.fillStyle = gr;
  g.fill();
  g.strokeStyle = INK;
  g.lineWidth = 0.9;
  g.stroke();
  flesh(g, spine, -q, -0.95, -0.35);
  g.fillStyle = 'rgba(12,8,20,0.24)';
  g.fill();
  flesh(g, spine, -q, 0.35, 0.85);
  g.fillStyle = 'rgba(255,240,205,0.12)';
  g.fill();
  // lem vesty kopíruje hrudník, u krku košile
  g.strokeStyle = c(look.trim);
  g.lineWidth = 1.2;
  g.beginPath();
  const l0 = T(0.92, 3), l1 = T(0.45, 5.4), l2 = T(-0.1, 3.6);
  g.moveTo(l0.x, l0.y);
  g.quadraticCurveTo(l1.x, l1.y, l2.x, l2.y);
  g.stroke();
  if (!plate) {
    g.fillStyle = c(look.trim);
    for (const t of [0.7, 0.46, 0.22]) { const b = T(t, 5.6 - Math.abs(t - 0.5) * 2); g.beginPath(); g.arc(b.x, b.y, 0.75, 0, 7); g.fill(); }
  } else {
    g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 0.9;
    for (const t of [0.28, 0.05, -0.2]) { const a = T(t, -5), b = T(t - 0.06, 6); g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
  }
  // rány prosakují látkou
  for (let i = 0; i < Math.min(4, o.wounds ?? 0); i++) {
    const [t, out, r] = [[0.35, 3.2, 3.2], [0.7, -1, 2.9], [-0.2, 1.5, 3.4], [0.15, -3.2, 2.7]][i];
    g.fillStyle = 'rgba(128,10,16,0.88)';
    limb(g, T(t, out), T(t - 0.45, out + 0.6), r, 1.1);
  }
  // pásek
  g.strokeStyle = c('#2e2019');
  g.lineWidth = 3.1;
  g.lineCap = 'butt';
  const b0 = T(-0.3, -6.7 * w), b1 = T(-0.3, 6.3 * w);
  g.beginPath(); g.moveTo(b0.x, b0.y); g.lineTo(b1.x, b1.y); g.stroke();
  g.strokeStyle = c('#d8b04a');
  g.lineWidth = 0.9;
  const bk = T(-0.3, 4.6);
  g.strokeRect(bk.x - 1.6, bk.y - 1.7, 3.2, 3.4);
  // pochva u pasu
  if (o.sheath) {
    const s0 = T(-0.35, -0.5), s1 = { x: s0.x - q * (23 + (j.kneeB.x - j.kneeF.x) * q * 0.08), y: Math.min(s.y + (p.hipY < 15 ? -2 : 99), s0.y + 21) };
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(14,9,14,0.7)'; g.lineWidth = 4.4;
    g.beginPath(); g.moveTo(s0.x, s0.y); g.lineTo(s1.x, s1.y); g.stroke();
    g.strokeStyle = '#6b3b2a'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(s0.x, s0.y); g.lineTo(s1.x, s1.y); g.stroke();
    g.strokeStyle = '#d3a93f';
    g.beginPath(); g.moveTo(lerp(s0.x, s1.x, 0.93), lerp(s0.y, s1.y, 0.93)); g.lineTo(s1.x, s1.y); g.stroke();
    if (o.sheath === 'full') {
      const u = { x: (s0.x - s1.x) / 31.4, y: (s0.y - s1.y) / 31.4 };
      const at = (t: number, out = 0): Pt => ({ x: s0.x + u.x * t - u.y * out, y: s0.y + u.y * t + u.x * out });
      g.strokeStyle = '#4a2a1c'; g.lineWidth = 2.6;
      g.beginPath(); g.moveTo(at(2).x, at(2).y); g.lineTo(at(9).x, at(9).y); g.stroke();
      g.strokeStyle = '#d3a93f'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(at(1.6, -5).x, at(1.6, -5).y); g.lineTo(at(1.6, 5).x, at(1.6, 5).y); g.stroke();
      g.fillStyle = '#d3a93f';
      g.beginPath(); g.arc(at(10.5).x, at(10.5).y, 1.9, 0, 7); g.fill();
    } else {
      g.strokeStyle = '#d3a93f'; g.lineWidth = 3.4;
      g.beginPath(); g.moveTo(s0.x, s0.y); g.lineTo(lerp(s0.x, s1.x, 0.06), lerp(s0.y, s1.y, 0.06)); g.stroke();
    }
  }

  // krk, límec, šátek, hlava
  g.fillStyle = c(plate ? look.metal! : look.skinB);
  const nb = along(j.neck, j.head, -0.15);
  limb(g, nb, { x: j.head.x - q * 1.4, y: j.head.y + 2 }, 3.7, 3.5);
  g.fillStyle = c(look.cloth);
  g.strokeStyle = INK;
  g.lineWidth = 0.7;
  g.beginPath();
  const kn = T(0.98, 0.3);
  g.ellipse(kn.x, kn.y, 5.6, 2.9, Math.atan2(j.neck.x - j.waist.x, -(j.neck.y - j.waist.y)), 0, 7);
  g.fill();
  g.stroke();
  drawHead(g, j.head, look, face, p.lean * 0.55 + p.head * 0.6, !!o.flash, o.mood ?? 0, !!o.blink);

  // meč leží v dlaních: dlaně pod jílcem, prsty přes něj
  const hb: Pt = { x: j.handF.x - Math.cos(grip) * GRIP2, y: j.handF.y - Math.sin(grip) * GRIP2 };
  if (o.armed) {
    if (both) fistBack(g, hb, wristB, skinB);
    fistBack(g, j.handF, wristF, skinF);
    drawSword(g, j.handF, j.tip, o.bloody);
    if (both) fistFront(g, hb, wristB, grip, skinB, false);
  }
  arm(g, j.shF, j.elbF, j.handF, q, look, false, c, wide);
  if (o.armed) fistFront(g, j.handF, wristF, grip, skinF, true);
  else if (!o.bottle) openHand(g, j.handF, wristF, q, skinF, p.open, hook);
  if (look.metal) {
    // nárameník ze dvou plátů
    for (const [t, r] of [[0.24, 4.9], [0, 6]]) {
      const m = along(j.shF, j.elbF, t);
      g.fillStyle = c(look.metal);
      g.beginPath(); g.ellipse(m.x, m.y - 0.6, r, r * 0.86, Math.atan2(j.elbF.y - j.shF.y, j.elbF.x - j.shF.x) - Math.PI / 2, Math.PI, 0); g.lineTo(m.x + r * 0.7, m.y + 2); g.lineTo(m.x - r * 0.7, m.y + 2); g.closePath(); g.fill();
      g.strokeStyle = INK; g.lineWidth = 0.8; g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath(); g.ellipse(j.shF.x + q * 1.5, j.shF.y - 3.4, 2.4, 1.1, 0, 0, 7); g.fill();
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
    fistFront(g, j.handF, wristF, wristF + (Math.PI / 2) * q, skinF, true);
  }
  g.restore();
}

/** Nakreslí herní postavu podle jejího animačního stavu. */
export function drawActor(g: Ctx, a: Actor, rig: Rig, k: number) {
  const look = a.kind === 'hrac' ? BAJAJA : a.kind === 'rytir' ? RYTIR : STRAZ;
  const s = rig.at(k);
  const armed = (a.sword && ARMED.has(a.st) && !(a.st === 'draw' && a.t < 5)) || (a.st === 'drink' && a.aux === 47 && a.t > 20 && a.t < 50);
  if (rig.trail.length > 1 && a.st === 'strike') {
    // stopa čepele
    for (let i = 1; i < rig.trail.length; i++) {
      const [h0, t0] = rig.trail[i - 1], [h1, t1] = rig.trail[i];
      g.fillStyle = `rgba(225,238,255,${0.34 * (1 - i / rig.trail.length) ** 1.5})`;
      g.beginPath();
      g.moveTo(lerp(h0.x, t0.x, 0.45), lerp(h0.y, t0.y, 0.45));
      g.lineTo(t0.x, t0.y);
      g.lineTo(t1.x, t1.y);
      g.lineTo(lerp(h1.x, t1.x, 0.45), lerp(h1.y, t1.y, 0.45));
      g.fill();
    }
  }
  const bottles: Record<number, string> = { 43: '#e0303e', 38: '#3ccf5a', 37: '#4a6cff' };
  const { hit } = strikeTiming(a.kind);
  const o: DrawOpts = {
    armed,
    wounds: a.kind === 'hrac' ? Math.min(rig.wounds, a.maxHp - a.hp) : rig.wounds,
    bloody: rig.bloody,
    sheath: a.sword && a.kind === 'hrac' ? (armed || a.st === 'dead' ? 'empty' : 'full') : undefined,
    bottle: a.st === 'drink' && a.t >= 20 && a.t < 48 ? bottles[a.aux] : undefined,
    mood: a.st === 'strike' ? (a.t > hit - 5 && a.t < hit + 8 ? 1 : 0.2) : a.st === 'hurt' ? 1 : a.st === 'fall' && a.vy > 7 ? 1 : a.st === 'fight' || a.st === 'block' || a.st === 'fstep' || a.st === 'recoil' ? 0.2 : 0,
    blink: a.st === 'dead' ? a.deadT > 30 : rig.blinking || (a.st === 'hurt' && a.t < 8),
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
