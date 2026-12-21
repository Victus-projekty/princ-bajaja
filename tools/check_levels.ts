// Kontrola úrovní: projde mapu zjednodušeným modelem pohybu a ověří,
// že se dá dojít od startu přes desku východu až ke dveřím.
// Spuštění: npm run check-levels   (Node 22.6+ umí TypeScript přímo)

import { LEVELS, parseRows } from '../src/levels.ts';

const EMPTY = new Set([' ', 't', 'w']);

let failed = 0;

LEVELS.forEach((def, li) => {
  const rows = parseRows(def);
  const h = rows.length;
  const w = rows[0].length;
  const problems: string[] = [];
  const warnings: string[] = [];
  if (h % 3 !== 0) problems.push(`výška ${h} není násobek 3`);
  rows.forEach((r, i) => {
    if (r.length !== w) problems.push(`řádek ${i} má délku ${r.length}, čekám ${w}`);
  });
  if (w % 10 !== 0) problems.push(`šířka ${w} není násobek 10`);
  def.rows.forEach((r, i) => {
    r.split('|').forEach((seg, j) => {
      if (seg.length !== 10) problems.push(`řádek ${i}, místnost ${j}: ${seg.length} znaků`);
    });
  });

  const tile = (c: number, r: number) => (r < 0 || c < 0 || r >= h || c >= w ? '#' : rows[r][c] ?? '#');
  const wall = (c: number, r: number) => tile(c, r) === '#';
  const support = (c: number, r: number) => {
    const t = tile(c, r);
    if (t === '#') return false;
    if (!EMPTY.has(t)) return true;
    return wall(c, r + 1);
  };
  const isGate = (c: number, r: number) => /[a-f]/.test(tile(c, r));

  let start: [number, number] | null = null;
  const guards: [number, number][] = [];
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const t = tile(c, r);
      if (t === '@') start = [c, r];
      if (t === 'G' || t === 'Z') guards.push([c, r]);
    }
  if (!start) problems.push('chybí start @');
  if ((def.guards?.length ?? 0) !== guards.length)
    problems.push(`strážných v mapě ${guards.length}, v definici ${def.guards?.length ?? 0}`);

  const open = new Set<string>();
  if (def.bossOpens) open.add(def.bossOpens);
  const blocked = (c: number, r: number) => wall(c, r) || (isGate(c, r) && !open.has(tile(c, r)));

  // Kam dopadne pád ve sloupci c z řádku r (bez započtení r).
  const fallTo = (c: number, r: number): number | null => {
    for (let k = r + 1; k < h + 1; k++) {
      if (wall(c, k)) return null;
      if (support(c, k)) return k;
    }
    return null;
  };

  let reach = new Map<string, number>();
  let damaging = new Set<string>();
  const bfs = () => {
    reach = new Map();
    damaging = new Set();
    if (!start) return;
    const q: [number, number][] = [start];
    reach.set(start.join(','), 0);
    const push = (c: number, r: number, from: [number, number], note?: string) => {
      const k = `${c},${r}`;
      if (!reach.has(k)) {
        reach.set(k, (reach.get(from.join(',')) ?? 0) + 1);
        q.push([c, r]);
        if (note) damaging.add(`${note} → ${k}`);
      }
    };
    while (q.length) {
      const cur = q.shift()!;
      const [c, r] = cur;
      // uvolněná dlaždice pod nohama spadne i s hráčem
      if (tile(c, r) === '~') {
        const l = fallTo(c, r);
        if (l !== null && l - r <= 2) push(c, l, cur);
      }
      for (const d of [-1, 1]) {
        const n = c + d;
        // chůze / pád z okraje
        if (!blocked(n, r)) {
          if (support(n, r)) push(n, r, cur);
          else {
            const l = fallTo(n, r);
            if (l !== null && l - r <= 2) push(n, l, cur, l - r === 2 ? 'pád o 2 řádky (zranění)' : undefined);
          }
        }
        // výšvih na římsu
        if (!blocked(c, r - 1) && !support(c, r - 1) && support(n, r - 1) && !blocked(n, r - 1)) push(n, r - 1, cur);
        // skok z místa přes 1 políčko
        if (!blocked(n, r) && !support(n, r) && support(c + 2 * d, r) && !blocked(c + 2 * d, r) && tile(c + 2 * d, r) !== '^')
          push(c + 2 * d, r, cur);
        // skok z rozběhu přes 2 políčka
        if (
          support(c - d, r) && !blocked(c - d, r) &&
          !blocked(n, r) && !support(n, r) && !blocked(c + 2 * d, r) && !support(c + 2 * d, r) &&
          support(c + 3 * d, r) && !blocked(c + 3 * d, r) && tile(c + 3 * d, r) !== '^'
        )
          push(c + 3 * d, r, cur);
      }
    }
  };

  // Opakuj, dokud se otevírají další mříže.
  for (let it = 0; it < 10; it++) {
    bfs();
    let changed = false;
    for (const k of reach.keys()) {
      const [c, r] = k.split(',').map(Number);
      const t = tile(c, r);
      if (/[1-6]/.test(t)) {
        const g = String.fromCharCode(96 + Number(t));
        if (!open.has(g)) { open.add(g); changed = true; }
      }
      // uvolněná dlaždice shozená na desku
      if (t === '~' || (r + 1 < h && tile(c, r - 1) === '~')) {
        const lc = c;
        const lr = t === '~' ? r : r - 1;
        const l = fallTo(lc, lr);
        if (l !== null && /[1-6]/.test(tile(lc, l))) {
          const g = String.fromCharCode(96 + Number(tile(lc, l)));
          if (!open.has(g)) { open.add(g); changed = true; }
        }
      }
    }
    if (!changed) break;
  }

  const find = (ch: string) => {
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (tile(c, r) === ch) return `${c},${r}`;
    return null;
  };
  const door = find('E');
  const plate = find('*');
  const princess = find('Q');
  const sword = find('/');
  if (princess) {
    if (!reach.has(princess)) problems.push('princezna je nedosažitelná');
  } else {
    if (!door) problems.push('chybí východ E');
    if (!plate) problems.push('chybí deska východu *');
    if (door && !reach.has(door)) problems.push(`východ ${door} je nedosažitelný`);
    if (plate && !reach.has(plate)) problems.push(`deska východu ${plate} je nedosažitelná`);
  }
  if (sword && !reach.has(sword)) problems.push('meč je nedosažitelný');
  for (const [c, r] of guards) if (!reach.has(`${c},${r}`)) warnings.push(`strážný ${c},${r} je mimo cestu`);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const t = tile(c, r);
      if ('+&%'.includes(t) && !reach.has(`${c},${r}`)) warnings.push(`lektvar ${t} na ${c},${r} je nedosažitelný`);
    }
  damaging.forEach((d) => warnings.push(d));

  const ok = problems.length === 0;
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${li + 1}. ${def.name}  (${w / 10}×${h / 3} místností, dosažitelných políček ${reach.size})`);
  problems.forEach((p) => console.log('   ✗ ' + p));
  warnings.forEach((p) => console.log('   · ' + p));
  if (!ok || process.argv.includes('-v')) {
    for (let r = 0; r < h; r++) {
      let line = '   ';
      for (let c = 0; c < w; c++) {
        if (c % 10 === 0 && c) line += '|';
        const t = tile(c, r);
        line += reach.has(`${c},${r}`) && t === '_' ? '·' : t;
      }
      console.log(line);
    }
  }
});

if (failed) {
  console.log(`\n${failed} úrovní má problém.`);
  process.exit(1);
}
console.log('\nVšechny úrovně jsou průchozí.');
