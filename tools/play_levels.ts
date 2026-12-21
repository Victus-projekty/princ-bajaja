// Robot, který hledá průchod každou úrovní přímo v herním jádru (stejná fyzika jako ve hře).
// Strážní jsou odstranění – ověřuje se cesta, pasti, desky a časování mříží, ne souboje.
// Spuštění: npm run play-levels [číslo úrovně]

import { World, type Input } from '../src/game.ts';
import { LEVELS } from '../src/levels.ts';

type K = keyof Input;
type Step = [K[], number];
const NONE: Input = { left: false, right: false, up: false, down: false, act: false };

function clone(w: World): World {
  const { def, ...data } = w as unknown as Record<string, unknown>;
  const c = Object.assign(Object.create(World.prototype), structuredClone(data));
  c.def = def;
  return c;
}

const dead = (w: World) => w.player.st === 'dead';
const over = (w: World) => dead(w) || w.done || w.won;

function hold(w: World, keys: K[], n: number): number {
  const inp = { ...NONE };
  for (const k of keys) inp[k] = true;
  let i = 0;
  for (; i < n && !over(w); i++) w.update(inp, i === 0 ? inp : NONE);
  w.events.length = 0;
  return i;
}

/** Provede tah a počká, až se postava ustálí. */
function run(w: World, steps: Step[]): number {
  let f = 0;
  for (const [k, n] of steps) f += hold(w, k, n);
  for (let i = 0; i < 160 && !over(w); i++) {
    if (['stand', 'hang'].includes(w.player.st) && w.player.t > 1) break;
    f += hold(w, [], 1);
  }
  return f;
}

function moves(w: World): Step[][] {
  const out: Step[][] = [];
  if (w.player.st === 'hang') return [[[['up'], 1]], [[['down'], 1]]];
  for (const d of ['left', 'right'] as K[]) {
    const face: Step[] = (w.player.dir > 0) === (d === 'right') ? [] : [[[d], 2], [[], 8]];
    for (const n of [12, 24, 45, 80]) out.push([...face, [[d], n]]);
    for (const n of [20, 70]) out.push([...face, [[d, 'act'], n]]);
    out.push([...face, [[d, 'up'], 3]]);
    for (const n of [12, 18, 24, 32, 42]) out.push([...face, [[d], n], [[d, 'up'], 2]]);
    out.push([...face, [[d], 24], [[d, 'up'], 2], [['act'], 45]]);
  }
  out.push([[['up'], 1]], [[['down'], 1]], [[['down'], 22]], [[[], 20]]);
  return out;
}

function stateKey(w: World): string {
  const p = w.player;
  const gates = [...w.gates.values()].map((g) => (g.stuck ? 's' : Math.ceil(g.timer / 360))).join('');
  const loose = [...w.loose.values()].map((l) => l.state[0]).join('');
  const blade = w.blades.size ? Math.floor((w.frame % 120) / 30) : 0;
  return [Math.round(p.x / 20), p.row, p.st, p.dir, w.door?.opening ? 1 : 0, gates, loose, blade].join('|');
}

const only = Number(process.argv[2]) || 0;
let failed = 0;
LEVELS.forEach((def, i) => {
  if (only && only !== i + 1) return;
  const start = new World(i, { hp: 3, maxHp: 3, sword: true });
  start.enemies = [];
  if (start.princess) {
    // drak se zkouší zvlášť; tady jen cesta k princezně po jeho smrti
    start.bossDead = true;
    for (const g of start.gates.values()) if (g.group === def.bossOpens) g.stuck = true;
  }
  // fronta podle odehraného času (kbelíky po 10 snímcích)
  const buckets: { w: World; f: number; d: number }[][] = [[{ w: start, f: 0, d: 0 }]];
  const seen = new Set<string>([stateKey(start)]);
  let win: { w: World; f: number; d: number } | null = null;
  let n = 0;
  let doorSeen = false;
  const cells = new Set<string>();
  for (let b = 0; b < buckets.length && !win && n < 250000; b++) {
    for (const cur of buckets[b] ?? []) {
      n++;
      cells.add(`${Math.floor(cur.w.player.x / 64)},${cur.w.player.row}`);
      if (cur.w.door?.opening) doorSeen = true;
      for (const m of moves(cur.w)) {
        const w = clone(cur.w);
        const f = cur.f + run(w, m);
        if (dead(w)) continue;
        if (w.done || w.won) { win = { w, f, d: cur.d + 1 }; break; }
        const k = stateKey(w);
        if (seen.has(k)) continue;
        seen.add(k);
        const bi = Math.max(b + 1, Math.floor(f / 10));
        (buckets[bi] ??= []).push({ w, f, d: cur.d + 1 });
      }
      if (win) break;
    }
    delete buckets[b];
  }
  if (win) console.log(`✓ ${i + 1}. ${def.name}: ${(win.f / 60).toFixed(0)} s, ${win.d} tahů, životy ${win.w.player.hp}/${win.w.player.maxHp} (${n} stavů)`);
  else {
    failed++;
    console.log(`✗ ${i + 1}. ${def.name}: průchod nenalezen (${n} stavů, deska východu ${doorSeen ? 'ano' : 'ne'})`);
    def.rows.forEach((row, r) => console.log('   ' + row.replace(/\|/g, '').split('').map((ch, c) => (cells.has(`${c},${r}`) ? (ch === '_' || ch === ' ' ? '·' : ch) : ch)).join('')));
  }
});
process.exit(failed ? 1 : 0);
