// Kresba postav: kloubová figurka (kostra z úseček), pózy podle stavu.

import type { Actor } from './game';

export interface Pose {
  lean: number;
  hipF: number; kneeF: number;
  hipB: number; kneeB: number;
  shF: number; elF: number;
  shB: number; elB: number;
  /** úhel meče vůči předloktí; null = bez meče */
  sword: number | null;
}

const THIGH = 25, SHIN = 24, TORSO = 31, UARM = 16, FARM = 15, HEAD = 8;

export interface Palette {
  skin: string;
  hair: string;
  shirt: string;
  shirtDark: string;
  legs: string;
  legsDark: string;
  sash: string;
  boots: string;
  helmet?: string;
  plume?: string;
}

export const PLAYER_COLORS: Palette = {
  skin: '#e7b48c', hair: '#3a2416', shirt: '#efe8d8', shirtDark: '#bdb4a0',
  legs: '#7a5634', legsDark: '#5a3f26', sash: '#c8323c', boots: '#3a2a1e',
};
export const GUARD_COLORS: Palette = {
  skin: '#c79a78', hair: '#222', shirt: '#4d6b3a', shirtDark: '#3a5229',
  legs: '#3b3b44', legsDark: '#2b2b33', sash: '#a8842e', boots: '#1e1e22',
  helmet: '#8c8f99', plume: '#4d6b3a',
};
export const KNIGHT_COLORS: Palette = {
  skin: '#b88f70', hair: '#111', shirt: '#2a2a33', shirtDark: '#1c1c23',
  legs: '#24242c', legsDark: '#18181e', sash: '#7a1f2a', boots: '#101014',
  helmet: '#3b3e48', plume: '#9b1f2e',
};

const base = (): Pose => ({
  lean: 0.04, hipF: 0.05, kneeF: 0.04, hipB: -0.05, kneeB: 0.06,
  shF: 0.14, elF: 0.25, shB: -0.12, elB: 0.25, sword: null,
});

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function mix(a: Pose, b: Pose, t: number): Pose {
  return {
    lean: lerp(a.lean, b.lean, t), hipF: lerp(a.hipF, b.hipF, t), kneeF: lerp(a.kneeF, b.kneeF, t),
    hipB: lerp(a.hipB, b.hipB, t), kneeB: lerp(a.kneeB, b.kneeB, t), shF: lerp(a.shF, b.shF, t),
    elF: lerp(a.elF, b.elF, t), shB: lerp(a.shB, b.shB, t), elB: lerp(a.elB, b.elB, t),
    sword: a.sword === null ? b.sword : b.sword === null ? a.sword : lerp(a.sword, b.sword, t),
  };
}

const CROUCH: Pose = { lean: 0.35, hipF: 1.35, kneeF: 2.3, hipB: 1.1, kneeB: 2.2, shF: 0.7, elF: 0.6, shB: 0.4, elB: 0.6, sword: null };
const HANG: Pose = { lean: 0, hipF: 0.1, kneeF: 0.15, hipB: -0.05, kneeB: 0.25, shF: Math.PI - 0.12, elF: 0, shB: Math.PI - 0.2, elB: 0, sword: null };
const GUARD_STANCE: Pose = { lean: 0.06, hipF: 0.38, kneeF: 0.42, hipB: -0.36, kneeB: 0.3, shF: 0.95, elF: 0.45, shB: -0.5, elB: 1.7, sword: 0.35 };

export function poseFor(a: Actor): { pose: Pose; anchor: 'feet' | 'hands' | 'hip'; hipLift?: number } {
  const t = a.t;
  const armed = a.sword && ['draw', 'fight', 'fstep', 'strike', 'block', 'hurt', 'recoil'].includes(a.st);
  switch (a.st) {
    case 'run': {
      const sp = Math.min(1, Math.abs(a.vx) / 3.6);
      const ph = (a.x / 22) * a.dir;
      const s = Math.sin(ph);
      const k1 = 0.25 + 1.1 * Math.max(0, Math.cos(ph));
      const k2 = 0.25 + 1.1 * Math.max(0, -Math.cos(ph));
      const run: Pose = {
        lean: 0.2, hipF: 0.1 + 0.75 * s, kneeF: k1, hipB: 0.1 - 0.75 * s, kneeB: k2,
        shF: -0.7 * s, elF: 1.2, shB: 0.7 * s, elB: 1.2, sword: null,
      };
      return { pose: mix(base(), run, 0.3 + 0.7 * sp), anchor: 'feet' };
    }
    case 'step': {
      const s = Math.sin(t / 4);
      return {
        pose: { ...base(), hipF: 0.25 * s + 0.05, hipB: -0.25 * s, kneeF: 0.2, kneeB: 0.2, lean: 0.06, shF: 0.1, shB: -0.05 },
        anchor: 'feet',
      };
    }
    case 'turn':
      return { pose: { ...base(), lean: -0.05, shF: 0.4, shB: 0.4, elF: 0.8, elB: 0.8 }, anchor: 'feet' };
    case 'sjump':
      return { pose: mix(base(), CROUCH, Math.min(1, t / 6) * 0.6), anchor: 'feet' };
    case 'jump': {
      const up = a.vy < 0;
      return {
        pose: {
          lean: 0.25, hipF: up ? 1.1 : 0.7, kneeF: up ? 0.6 : 0.4, hipB: up ? -0.5 : -0.3, kneeB: up ? 1.3 : 0.9,
          shF: up ? 2.2 : 1.6, elF: 0.3, shB: up ? -0.9 : -0.6, elB: 0.4, sword: null,
        },
        anchor: 'feet',
      };
    }
    case 'fall': {
      const w = Math.sin(t / 3) * 0.3;
      return {
        pose: { lean: -0.05, hipF: 0.35 + w, kneeF: 0.6, hipB: -0.2 - w, kneeB: 0.8, shF: 2.6 + w, elF: 0.3, shB: 2.4 - w, elB: 0.4, sword: null },
        anchor: 'feet',
      };
    }
    case 'land': {
      const k = a.landDur > 20 ? 1 : 0.6;
      const tt = Math.min(1, t / Math.max(1, a.landDur));
      return { pose: mix(CROUCH, base(), tt * tt * (1 - k * 0.3)), anchor: 'feet' };
    }
    case 'crouch':
    case 'drink': {
      const p = { ...CROUCH };
      if (a.st === 'drink') {
        const dt = Math.min(1, t / 14);
        p.lean = lerp(0.35, -0.15, dt);
        p.shF = lerp(0.7, 1.5, dt);
        p.elF = lerp(0.6, 2.1, dt);
        if (t > 34) return { pose: mix(p, base(), (t - 34) / 16), anchor: 'feet' };
      }
      if (a.st === 'crouch' && t < 8) return { pose: mix(base(), CROUCH, t / 8), anchor: 'feet' };
      return { pose: p, anchor: 'feet' };
    }
    case 'jumpUp': {
      if (t < 6) return { pose: mix(base(), CROUCH, t / 6 * 0.5), anchor: 'feet' };
      const reach: Pose = { ...base(), shF: 2.9, shB: 2.8, elF: 0.1, elB: 0.1, lean: 0 };
      return { pose: reach, anchor: 'feet', hipLift: t < 18 ? Math.sin(((t - 6) / 12) * Math.PI) * 16 : 0 };
    }
    case 'hang': {
      const sw = Math.sin(t / 14) * 0.08 * Math.max(0, 1 - t / 80);
      return { pose: { ...HANG, hipF: HANG.hipF + sw, hipB: HANG.hipB + sw }, anchor: 'hands' };
    }
    case 'climb':
    case 'climbDown':
      return { pose: HANG, anchor: 'hip' }; // poloha se počítá zvlášť
    case 'door': {
      const s = Math.sin(t / 5);
      return { pose: { ...base(), hipF: 0.25 * s, hipB: -0.25 * s, kneeF: 0.3, kneeB: 0.3 }, anchor: 'feet' };
    }
    case 'dead':
      return { pose: { ...base(), shF: 2.6, shB: 2.2, elF: 0.4, elB: 0.6, hipF: 0.2, kneeF: 0.4, sword: armed ? 0 : null }, anchor: 'feet' };
    case 'draw': {
      const tt = Math.min(1, t / 10);
      return { pose: mix({ ...base(), shF: -0.3, elF: 1.6, sword: 2.6 }, GUARD_STANCE, tt), anchor: 'feet' };
    }
    case 'fight':
      return { pose: { ...GUARD_STANCE, shF: GUARD_STANCE.shF + Math.sin(a.t / 18 + a.x) * 0.04 }, anchor: 'feet' };
    case 'fstep': {
      const s = Math.sin((t / 12) * Math.PI);
      return { pose: { ...GUARD_STANCE, hipF: 0.38 + 0.15 * s * a.aux, hipB: -0.36 + 0.1 * s }, anchor: 'feet' };
    }
    case 'strike': {
      const wind: Pose = { ...GUARD_STANCE, lean: -0.05, shF: 2.0, elF: 0.9, sword: 0.9 };
      const lunge: Pose = { lean: 0.3, hipF: 0.75, kneeF: 0.7, hipB: -0.6, kneeB: 0.15, shF: 1.55, elF: 0.05, shB: -0.9, elB: 1.2, sword: 0 };
      if (t < 6) return { pose: mix(GUARD_STANCE, wind, t / 6), anchor: 'feet' };
      if (t < 11) return { pose: mix(wind, lunge, (t - 6) / 5), anchor: 'feet' };
      return { pose: mix(lunge, GUARD_STANCE, Math.min(1, (t - 11) / 11)), anchor: 'feet' };
    }
    case 'block': {
      const blk: Pose = { ...GUARD_STANCE, lean: -0.04, shF: 1.9, elF: -0.35, sword: 0.95 };
      return { pose: mix(GUARD_STANCE, blk, Math.min(1, t / 4)), anchor: 'feet' };
    }
    case 'hurt':
    case 'recoil': {
      const k = Math.sin(Math.min(1, t / 18) * Math.PI);
      const hit: Pose = { ...GUARD_STANCE, lean: -0.35, shF: 0.6, elF: 0.2, shB: -1.1, hipF: 0.2, hipB: -0.5 };
      return { pose: mix(GUARD_STANCE, hit, k), anchor: 'feet' };
    }
    default:
      return { pose: armed ? GUARD_STANCE : base(), anchor: 'feet' };
  }
}

/** Úhel → vektor (0 = dolů, kladný směr = dopředu). */
const vec = (ang: number, len: number, dir: number): [number, number] => [Math.sin(ang) * len * dir, Math.cos(ang) * len];

function limb(ctx: CanvasRenderingContext2D, pts: [number, number][], color: string, w: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

export interface DrawOpts {
  x: number;
  y: number;
  dir: number;
  pose: Pose;
  anchor: 'feet' | 'hands' | 'hip';
  hipLift?: number;
  colors: Palette;
  rotate?: number;
  alpha?: number;
  flash?: boolean;
}

export function drawFigure(ctx: CanvasRenderingContext2D, o: DrawOpts) {
  const { pose: p, dir, colors: c } = o;
  // kostra v lokálních souřadnicích, kyčel v (0,0)
  const thF = vec(p.hipF, THIGH, dir);
  const shF = vec(p.hipF - p.kneeF, SHIN, dir);
  const thB = vec(p.hipB, THIGH, dir);
  const shB = vec(p.hipB - p.kneeB, SHIN, dir);
  const kneeF: [number, number] = [thF[0], thF[1]];
  const footF: [number, number] = [thF[0] + shF[0], thF[1] + shF[1]];
  const kneeB: [number, number] = [thB[0], thB[1]];
  const footB: [number, number] = [thB[0] + shB[0], thB[1] + shB[1]];
  const neck: [number, number] = [Math.sin(p.lean) * TORSO * dir, -Math.cos(p.lean) * TORSO];
  const shoulder: [number, number] = [neck[0] - 1 * dir, neck[1] + 4];
  const uaF = vec(p.shF, UARM, dir);
  const faF = vec(p.shF + p.elF, FARM, dir);
  const uaB = vec(p.shB, UARM, dir);
  const faB = vec(p.shB + p.elB, FARM, dir);
  const elbF: [number, number] = [shoulder[0] + uaF[0], shoulder[1] + uaF[1]];
  const handF: [number, number] = [elbF[0] + faF[0], elbF[1] + faF[1]];
  const elbB: [number, number] = [shoulder[0] + uaB[0], shoulder[1] + uaB[1]];
  const handB: [number, number] = [elbB[0] + faB[0], elbB[1] + faB[1]];
  const head: [number, number] = [neck[0] + Math.sin(p.lean) * 9 * dir, neck[1] - 9];

  let ox = o.x, oy = o.y;
  if (o.anchor === 'feet') {
    oy = o.y - Math.max(footF[1], footB[1]) - 3 - (o.hipLift ?? 0);
  } else if (o.anchor === 'hands') {
    ox = o.x - (handF[0] + handB[0]) / 2;
    oy = o.y - (handF[1] + handB[1]) / 2;
  }

  ctx.save();
  if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
  ctx.translate(o.x, o.y);
  if (o.rotate) ctx.rotate(o.rotate);
  ctx.translate(ox - o.x, oy - o.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const flash = o.flash;
  const col = (s: string) => (flash ? '#ffffff' : s);

  // zadní noha a ruka
  limb(ctx, [[0, 0], kneeB, footB], col(c.legsDark), 8);
  limb(ctx, [footB, [footB[0] + 5 * dir, footB[1]]], col(c.boots), 6);
  limb(ctx, [shoulder, elbB, handB], col(c.shirtDark), 6.5);
  ctx.fillStyle = col(c.skin);
  ctx.beginPath();
  ctx.arc(handB[0], handB[1], 3, 0, Math.PI * 2);
  ctx.fill();

  // trup
  limb(ctx, [[0, -2], [neck[0] * 0.95, neck[1] + 6]], col(c.shirt), 14);
  // pás
  limb(ctx, [[-0.5 * dir, -4], [0.5 * dir, -4]], col(c.sash), 15);
  ctx.fillStyle = col(c.sash);
  ctx.fillRect(-dir * 9 - 2, -4, 4, 12);

  // hlava
  ctx.fillStyle = col(c.skin);
  ctx.beginPath();
  ctx.arc(head[0], head[1], HEAD, 0, Math.PI * 2);
  ctx.fill();
  if (c.helmet) {
    ctx.fillStyle = col(c.helmet);
    ctx.beginPath();
    ctx.arc(head[0], head[1] - 1, HEAD + 1.5, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(head[0] - (HEAD + 1.5), head[1] - 2, (HEAD + 1.5) * 2, 3);
    ctx.fillRect(head[0] + dir * 2 - 1, head[1] - 2, 2, 9); // nánosník
    ctx.fillStyle = col(c.plume ?? c.helmet);
    ctx.beginPath();
    ctx.ellipse(head[0] - dir * 4, head[1] - HEAD - 4, 7, 3.5, -0.4 * dir, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = col(c.hair);
    ctx.beginPath();
    ctx.arc(head[0] - dir * 1.5, head[1] - 2, HEAD + 0.5, Math.PI * 0.95, Math.PI * 2.1);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(head[0] - dir * 6, head[1] + 1, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // oko
  ctx.fillStyle = flash ? '#fff' : '#1a1210';
  ctx.fillRect(head[0] + dir * 4 - 1, head[1] - 1, 2, 2);

  // přední noha
  limb(ctx, [[0, 0], kneeF, footF], col(c.legs), 8);
  limb(ctx, [footF, [footF[0] + 5 * dir, footF[1]]], col(c.boots), 6);
  // přední ruka
  limb(ctx, [shoulder, elbF, handF], col(c.shirt), 6.5);
  ctx.fillStyle = col(c.skin);
  ctx.beginPath();
  ctx.arc(handF[0], handF[1], 3, 0, Math.PI * 2);
  ctx.fill();

  // meč
  if (p.sword !== null) {
    const ang = p.shF + p.elF + p.sword;
    const [bx, by] = vec(ang, 40, dir);
    const [gx, gy] = vec(ang + Math.PI / 2, 6, dir);
    ctx.strokeStyle = flash ? '#fff' : '#d9dde6';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(handF[0], handF[1]);
    ctx.lineTo(handF[0] + bx, handF[1] + by);
    ctx.stroke();
    ctx.strokeStyle = '#c9a23a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(handF[0] - gx, handF[1] - gy);
    ctx.lineTo(handF[0] + gx, handF[1] + gy);
    ctx.stroke();
  }
  ctx.restore();
}

/** Výška kyčle nad chodidly v základním postoji – pro animaci šplhání. */
export const LEG_LEN = THIGH + SHIN;
export const ARM_REACH = TORSO + UARM + FARM;
export { base as basePose, mix as mixPose, HANG as HANG_POSE, CROUCH as CROUCH_POSE };
