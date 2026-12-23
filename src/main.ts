// Princ Bajaja – obrazovky, vstup, smyčka hry, ukládání postupu.

import { jingle, play, toggleMute, unlockAudio, isMuted } from './audio';
import { FY, TH, World, type Actor, type Carry, type Input } from './game';
import { LEVELS } from './levels';
import { HUD_H, Renderer, VIEW_H, VIEW_W } from './render';
import { BAJAJA, drawFigure, standing } from './figure';
import type { Renderer3D } from './r3d/index';

const W = VIEW_W;
const H = VIEW_H + HUD_H;
let view = 1;
const canvas = document.getElementById('screen') as HTMLCanvasElement;
const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
const stage = document.getElementById('stage') as HTMLElement;
/** Nejdřív naskočí jednoduché 2D kreslení, 3D ho vystřídá, jakmile se načte. Bez WebGL zůstane 2D. */
let R: Renderer = new Renderer(canvas);
let R3: Renderer3D | null = null;
let samples = 0, slow = 0; // měření plynulosti
/** Ukázkový svět pod nabídkami: zahrada na titulu, příští úroveň v mezihře. */
let demo: World | null = null;
const ctx = R.context;

const STEP = 1000 / 60;
let acc = 0;
const TOTAL_TIME = 60 * 60 * 60; // 60 minut v snímcích
const SAVE_KEY = 'bajaja.save';

// ── vstup ───────────────────────────────────────────────────────
const held: Input = { left: false, right: false, up: false, down: false, act: false };
let pressed: Input = { left: false, right: false, up: false, down: false, act: false };
const keyMap: Record<string, keyof Input> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ShiftLeft: 'act', ShiftRight: 'act', Space: 'act', KeyX: 'act', KeyJ: 'act',
};
let confirmPressed = false;
let menuPressed = false;

function setKey(k: keyof Input, down: boolean) {
  if (down && !held[k]) pressed[k] = true;
  held[k] = down;
}

window.addEventListener('keydown', (e) => {
  unlockAudio();
  const k = keyMap[e.code];
  if (k) {
    setKey(k, true);
    e.preventDefault();
  }
  if (e.repeat) return;
  if (e.code === 'Enter' || e.code === 'NumpadEnter') confirmPressed = true;
  if (e.code === 'Escape' || e.code === 'KeyP') menuPressed = true;
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyB' && screen === 'play') msg = { text: R.toggleBlood() ? 'Krev zapnutá' : 'Krev vypnutá', t: 90 };
  if (e.code === 'KeyR' && screen === 'play') restartLevel();
});
window.addEventListener('keyup', (e) => {
  const k = keyMap[e.code];
  if (k) setKey(k, false);
});
window.addEventListener('blur', () => {
  for (const k of Object.keys(held) as (keyof Input)[]) held[k] = false;
});

// dotykové ovládání
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('touch');
document.querySelectorAll<HTMLElement>('.tb').forEach((el) => {
  const k = el.dataset.k!;
  const on = (e: Event) => {
    e.preventDefault();
    unlockAudio();
    el.classList.add('on');
    if (k === 'menu') menuPressed = true;
    else if (screen !== 'play' && (k === 'act' || el.id === 't-jump')) confirmPressed = true;
    else setKey(k as keyof Input, true);
  };
  const off = (e: Event) => {
    e.preventDefault();
    el.classList.remove('on');
    // šipka nahoru a tlačítko skoku ovládají totéž: pustit až s posledním prstem
    if (k !== 'menu' && !document.querySelector(`.tb.on[data-k="${k}"]`)) setKey(k as keyof Input, false);
  };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
});
canvas.addEventListener('pointerdown', () => {
  unlockAudio();
  if (screen !== 'play') confirmPressed = true;
});

// ── přizpůsobení velikosti ─────────────────────────────────────
let offX = 0, offY = 0;
function fit() {
  const r = stage.getBoundingClientRect(), sw = Math.max(1, r.width), sh = Math.max(1, r.height);
  // plátno pro texty kryje celou scénu; herní rám 640 × 410 je uprostřed
  const scale = Math.min(sw / W, sh / H, 2.1), dpr = Math.min(window.devicePixelRatio || 1, 2);
  view = scale * dpr;
  canvas.width = Math.round(sw * dpr);
  canvas.height = Math.round(sh * dpr);
  offX = (sw / scale - W) / 2; offY = (sh / scale - H) / 2;
  const notch = document.body.classList.contains('touch') && sw > sh ? 34 / scale : 0;
  R.ui = { x: -offX, y: -offY, w: sw / scale, h: sh / scale, pad: notch, k: Math.max(1, Math.min(1.75, 1.05 / scale)) };
  if (R3) R3.resize(sw, sh);
  else R.setScale(Math.min(3, view));
}
window.addEventListener('resize', fit);
fit();

// ── stav hry ────────────────────────────────────────────────────
type Screen = 'title' | 'story' | 'interlude' | 'play' | 'pause' | 'over' | 'win';
let screen: Screen = 'title';
let world: World | null = null;
let levelIndex = 0;
let timeLeft = TOTAL_TIME;
let levelCarry: Carry = { hp: 3, maxHp: 3, sword: false };
let screenT = 0;
let menuSel = 0;
let storyPage = 0;
let storyT = 0;
const storyShown = () => Math.floor(storyT);
let msg: { text: string; t: number } | null = null;
let lastMinuteShown = 60;
let deaths = 0;

/** Pořadí úrovní ve verzi s deseti úrovněmi – pro převod starších uložených her. */
const OLD_ORDER = [0, 1, 3, 4, 6, 7, 9, 10, 12, 14];

interface Save { v?: number; level: number; time: number; maxHp: number; sword: boolean }
function loadSave(): Save | null {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Save | null;
    if (s && typeof s.level === 'number') {
      if (!s.v) s.level = OLD_ORDER[s.level] ?? 0;
      if (s.level >= 0 && s.level < LEVELS.length) return s;
    }
  } catch { /* poškozené uložení */ }
  return null;
}
function writeSave() {
  const s: Save = { v: 2, level: levelIndex, time: timeLeft, maxHp: levelCarry.maxHp, sword: levelCarry.sword };
  localStorage.setItem(SAVE_KEY, JSON.stringify(s));
}

const STORY = [
  'Za devatero horami žil mladý princ Bajaja. Když se doslechl, že král od moře má tři dcery a že je chce odnést tříhlavý drak, sedl na svého kouzelného koně a vydal se na cestu.',
  'Kůň mu poradil, aby se u dvora vydával za němého zahradníka. Bajaja tedy sloužil v zámecké zahradě a mlčel – i když se mu nejmladší princezna smála, že neumí ani slovo.',
  'Jedné noci drak princeznu unesl do svého hradu pod horou. Do svítání ji odnese do sluje, odkud se už nikdo nevrátil. Bajaja má jedinou hodinu.',
  'Kůň zůstane u hradní brány. Bajaja sestoupí do sklepení – beze zbraně, jen s odvahou. Ať ho provází štěstí.',
];

function startLevel(i: number, carry: Carry) {
  levelIndex = i;
  levelCarry = { ...carry };
  world = new World(i, { hp: carry.maxHp, maxHp: carry.maxHp, sword: carry.sword });
  R.clearCache();
  if (R3) R3.cine = null;
  slow = 0; samples = 0;
  screen = 'play';
  screenT = 0;
  msg = { text: `${i + 1}. ${LEVELS[i].name}`, t: 180 };
  jingle('level');
  writeSave();
}

function restartLevel() {
  if (!world) return;
  deaths++;
  startLevel(levelIndex, levelCarry);
  msg = { text: `Nový pokus · zbývá ${Math.ceil(timeLeft / 3600)} min`, t: 150 };
}

function newGame() {
  timeLeft = TOTAL_TIME;
  lastMinuteShown = 60;
  deaths = 0;
  levelCarry = { hp: 3, maxHp: 3, sword: false };
  levelIndex = 0;
  storyPage = 0;
  storyT = 0;
  screen = 'story';
  screenT = 0;
  jingle('start');
}

function startInterlude(i: number) {
  levelIndex = i;
  screen = 'interlude';
  screenT = 0;
}

// Ladění: ?uroven=5 začne přímo pátou úrovní s mečem.
const params = new URLSearchParams(location.search);
const dbgLevel = Number(params.get('uroven'));
if (dbgLevel >= 1 && dbgLevel <= LEVELS.length) {
  levelCarry = { hp: 4, maxHp: 4, sword: dbgLevel > 1 };
  startLevel(dbgLevel - 1, levelCarry);
}

// ── aktualizace ─────────────────────────────────────────────────
function enemyInFight(w: World): Actor | null {
  const p = w.player;
  let best: Actor | null = null;
  for (const e of w.enemies) {
    if (e.st === 'dead' || !e.alert || !w.sameRoom(p, e)) continue;
    if (!best || Math.abs(e.x - p.x) < Math.abs(best.x - p.x)) best = e;
  }
  return best;
}

function update() {
  screenT++;
  if (R3 && demo && (screen === 'title' || screen === 'story' || screen === 'interlude')) {
    const no: Input = { left: false, right: false, up: false, down: false, act: false };
    demo.update(no, no); R.tick(demo, []); demo.events.length = 0;
  }
  storyT += 1.2;
  const conf = confirmPressed || (pressed.act && screen !== 'play');
  const menu = menuPressed;
  confirmPressed = false;
  menuPressed = false;

  switch (screen) {
    case 'title': {
      const save = loadSave();
      const items = save ? 2 : 1;
      if (pressed.up || pressed.down) menuSel = (menuSel + 1) % items;
      if (menuSel >= items) menuSel = 0;
      if (conf || pressed.right) {
        unlockAudio();
        if (menuSel === 1 && save) {
          timeLeft = save.time;
          lastMinuteShown = Math.ceil(timeLeft / 3600);
          deaths = 0;
          levelCarry = { hp: save.maxHp, maxHp: save.maxHp, sword: save.sword };
          startInterlude(save.level);
        } else newGame();
      }
      break;
    }
    case 'story':
      if ((conf || pressed.right) && screenT > 10) {
        if (storyShown() < STORY[storyPage].length) {
          storyT = STORY[storyPage].length;
          break;
        }
        storyPage++;
        screenT = 0;
        storyT = 0;
        if (storyPage >= STORY.length) startInterlude(0);
      }
      break;
    case 'interlude':
      if ((conf || pressed.right) && screenT > 20) startLevel(levelIndex, levelCarry);
      break;
    case 'pause':
      if (menu || conf) screen = 'play';
      break;
    case 'over':
    case 'win':
      if (conf && screenT > 60) {
        screen = 'title';
        screenT = 0;
      }
      break;
    case 'play': {
      const w = world!;
      if (menu) {
        screen = 'pause';
        break;
      }
      w.update(held, pressed);
      R.tick(w, w.events);
      for (const s of w.events) play(s);
      w.events.length = 0;
      const p = w.player;
      if (p.st !== 'dead' && !w.done && !w.won) {
        timeLeft--;
        const m = Math.ceil(timeLeft / 3600);
        if (m < lastMinuteShown && (m <= 5 || m % 10 === 0)) msg = { text: `Zbývá ${m} min do svítání`, t: 200 };
        lastMinuteShown = m;
        if (timeLeft <= 0) {
          screen = 'over';
          screenT = 0;
          localStorage.removeItem(SAVE_KEY);
          jingle('over');
        }
      }
      if (p.st === 'dead') {
        if (p.deadT === 90) msg = { text: 'Enter nebo úder – nový pokus', t: 100000 };
        if (p.deadT > 40 && (conf || pressed.act)) restartLevel();
      }
      if (w.done) {
        const carry: Carry = { hp: p.maxHp, maxHp: p.maxHp, sword: p.sword };
        levelCarry = carry;
        if (levelIndex + 1 < LEVELS.length) {
          levelIndex++;
          writeSave();
          startInterlude(levelIndex);
        }
      }
      if (w.won && screen === 'play') {
        screen = 'win';
        screenT = 0;
        localStorage.removeItem(SAVE_KEY);
        jingle('win');
      }
      if (msg && --msg.t <= 0) msg = null;
      break;
    }
  }
  pressed = { left: false, right: false, up: false, down: false, act: false };
}

// ── kreslení obrazovek ──────────────────────────────────────────
const FONT = 'ui-serif, Georgia, "Times New Roman", serif';

function wrap(text: string, x: number, y: number, maxW: number, lh: number) {
  const words = text.split(' ');
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, y);
      y += lh;
      line = w;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, y);
  return y + lh;
}

function showcase(i: number, dolly: number) {
  if (!R3) return;
  if (!demo || demo.index !== i) { demo = new World(i, { hp: 3, maxHp: 3, sword: i > 0 }); demo.enemies = demo.enemies.filter((e) => e.kind === 'drak'); }
  const p = demo.player;
  R3.cine = i === 6 && screen !== 'interlude'
    ? { x: p.x * 0.02 + (stage.clientWidth > stage.clientHeight ? 2.35 : 1) + Math.sin(screenT / 400) * 0.25, y: -p.y * 0.02 + (stage.clientWidth > stage.clientHeight ? 1.55 : 3.1), h: 4.3, yaw: 0.16 + Math.sin(screenT / 300) * 0.05 }
    : { x: p.x * 0.02 + 2.4 + dolly * 0.004, y: -p.y * 0.02 + 1.7, h: 6 - Math.min(1, dolly / 400), yaw: 0.12 - dolly * 0.0002 };
  R3.draw(demo, 0, 0, screen === 'title' || screen === 'story' || screen === 'interlude' ? acc / STEP : 1);
}
function scrim(a: number, b: number) {
  const u = R.ui, g = ctx.createLinearGradient(0, u.y, 0, u.y + u.h);
  g.addColorStop(0, `rgba(5,6,14,${a})`); g.addColorStop(1, `rgba(5,4,10,${b})`);
  ctx.fillStyle = g; ctx.fillRect(u.x, u.y, u.w, u.h);
}

function backdrop() {
  if (R3) {
    if ((screen === 'win' || screen === 'over') && world) { R3.draw(world, 0, 0, 1); scrim(0.45, 0.7); }
    else { showcase(screen === 'interlude' ? levelIndex : 6, screenT); scrim(screen === 'title' ? 0.5 : 0.35, screen === 'title' ? 0.05 : 0.5);
      if (screen === 'title') { const g = ctx.createRadialGradient(W / 2, 220, 20, W / 2, 220, 300); g.addColorStop(0, 'rgba(4,5,14,0.62)'); g.addColorStop(1, 'rgba(4,5,14,0)'); ctx.fillStyle = g; ctx.fillRect(R.ui.x, R.ui.y, R.ui.w, R.ui.h); } }
    return;
  }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0b1124');
  g.addColorStop(0.7, '#1b1420');
  g.addColorStop(1, '#2a1712');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // hvězdy
  for (let i = 0; i < 70; i++) {
    const x = (i * 97.3) % W;
    const y = (i * 53.7) % (H * 0.6);
    ctx.fillStyle = `rgba(255,250,220,${0.25 + ((i * 7) % 10) / 15 + Math.sin(screenT / 30 + i) * 0.1})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }
  // silueta hradu
  ctx.fillStyle = '#05040a';
  const base = H - 70;
  ctx.fillRect(0, base, W, 70);
  const towers: [number, number, number][] = [[60, 110, 46], [170, 70, 34], [420, 150, 56], [520, 90, 40], [600, 60, 30]];
  for (const [x, h, w] of towers) {
    ctx.fillRect(x - w / 2, base - h, w, h);
    ctx.beginPath();
    ctx.moveTo(x - w / 2 - 6, base - h);
    ctx.lineTo(x, base - h - w * 0.9);
    ctx.lineTo(x + w / 2 + 6, base - h);
    ctx.fill();
  }
  ctx.fillRect(100, base - 50, 320, 50);
  for (let x = 100; x < 420; x += 20) ctx.fillRect(x, base - 60, 10, 10);
  ctx.fillStyle = '#e8b04a';
  for (const [x, y] of [[420, base - 110], [55, base - 80], [520, base - 60], [250, base - 30]]) ctx.fillRect(x, y, 6, 9);
}

function drawTitle() {
  backdrop();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#e8c35a';
  ctx.font = `700 58px ${FONT}`;
  ctx.fillText('Princ Bajaja', VIEW_W / 2, 110);
  ctx.fillStyle = '#b9ad90';
  ctx.font = `italic 17px ${FONT}`;
  ctx.fillText('Hodina do svítání', VIEW_W / 2, 142);
  const save = loadSave();
  const items = ['Nová hra'];
  if (save) items.push(`Pokračovat – ${save.level + 1}. ${LEVELS[save.level].name}`);
  ctx.font = `600 20px ${FONT}`;
  items.forEach((t, i) => {
    const y = 200 + i * 34;
    ctx.fillStyle = i === menuSel ? '#fff4d0' : '#8f8672';
    ctx.fillText((i === menuSel ? '›  ' : '') + t + (i === menuSel ? '  ‹' : ''), VIEW_W / 2, y);
  });
  ctx.fillStyle = '#6c6452';
  ctx.font = `13px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(`Enter nebo mezerník – start  ·  M – zvuk ${isMuted() ? 'vypnutý' : 'zapnutý'}`, VIEW_W / 2, 284);
  // princ na hradbě
  if (!R3) drawFigure(ctx, standing(565, H - 70, -1, screenT), BAJAJA);
}

function drawStory() {
  backdrop();
  ctx.fillStyle = 'rgba(5,4,10,0.6)';
  ctx.fillRect(60, 50, VIEW_W - 120, 230);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#efe6cf';
  ctx.font = `19px ${FONT}`;
  const text = STORY[storyPage];
  const shown = text.slice(0, storyShown());
  wrap(shown, 90, 96, VIEW_W - 180, 30);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8f8672';
  ctx.font = `13px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(`${storyPage + 1}/${STORY.length}  ·  Enter – dál`, VIEW_W - 80, 266);
}

function drawInterlude() {
  backdrop();
  const def = LEVELS[levelIndex];
  ctx.fillStyle = 'rgba(5,4,10,0.65)';
  ctx.fillRect(60, 40, VIEW_W - 120, 250);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#e8c35a';
  ctx.font = `600 15px ${FONT}`;
  ctx.fillText(`${levelIndex + 1}. úroveň z ${LEVELS.length}`, VIEW_W / 2, 78);
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(def.name, VIEW_W / 2, 118);
  ctx.fillStyle = '#b9ad90';
  ctx.font = `italic 16px ${FONT}`;
  ctx.fillText('Kouzelný kůň radí:', VIEW_W / 2, 158);
  ctx.fillStyle = '#efe6cf';
  ctx.font = `17px ${FONT}`;
  ctx.textAlign = 'left';
  wrap(`„${def.hint}“`, 100, 190, VIEW_W - 200, 25);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#8f8672';
  ctx.font = `13px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(`Zbývá ${Math.ceil(timeLeft / 3600)} minut do svítání  ·  Enter – do hradu`, VIEW_W / 2, 278);
}

let camY = 0;
let camRoomX = -1;
/** Kamera skáče po místnostech; jen při visení na hraně místnosti se plynule posune. */
function camera(w: World): [number, number] {
  const p = w.player;
  const [rx, ry] = w.roomOf(p);
  let target = ry * VIEW_H;
  if (p.st === 'hang' || p.st === 'climb' || p.st === 'climbDown') {
    const handsY = FY(p.hangR);
    const top = handsY - 150;
    const bottom = handsY + 130;
    const roomTop = Math.floor(handsY / VIEW_H) * VIEW_H;
    target = roomTop;
    if (top < target) target = top;
    if (bottom > target + VIEW_H) target = bottom - VIEW_H;
  }
  target = Math.max(0, Math.min(target, w.h * TH - VIEW_H));
  if (rx !== camRoomX || Math.abs(target - camY) > 220) camY = target;
  else camY += (target - camY) * 0.2;
  if (Math.abs(target - camY) < 0.5) camY = target;
  camRoomX = rx;
  return [rx, Math.round(camY)];
}

function drawPlay(dim = false) {
  const w = world!;
  const [rx, cy] = camera(w);
  R.draw(w, rx, cy, screen === 'play' ? acc / STEP : 1);
  let text = msg?.text ?? null;
  const p = w.player;
  if (p.st === 'door') {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, p.t / 70)})`;
    ctx.fillRect(R.ui.x, R.ui.y, R.ui.w, R.ui.h);
  }
  if (p.st === 'dead' && p.deadT > 30) {
    ctx.fillStyle = `rgba(60,0,0,${Math.min(0.35, (p.deadT - 30) / 100)})`;
    ctx.fillRect(R.ui.x, R.ui.y, R.ui.w, R.ui.h);
  }
  R.hud(w, timeLeft, text, enemyInFight(w));
  if (dim) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(R.ui.x, R.ui.y, R.ui.w, R.ui.h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#efe6cf';
    ctx.font = `700 32px ${FONT}`;
    ctx.fillText('Pauza', VIEW_W / 2, 170);
    ctx.font = `14px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = '#b9ad90';
    ctx.fillText('Esc – pokračovat  ·  R – znovu úroveň  ·  M – zvuk  ·  B – krev', VIEW_W / 2, 205);
    ctx.fillText(`Zbývá ${Math.ceil(timeLeft / 3600)} min`, VIEW_W / 2, 230);
  }
}

function drawEnd(win: boolean) {
  backdrop();
  ctx.fillStyle = 'rgba(5,4,10,0.6)';
  ctx.fillRect(60, 50, VIEW_W - 120, 230);
  ctx.textAlign = 'center';
  ctx.fillStyle = win ? '#e8c35a' : '#d06a5a';
  ctx.font = `700 38px ${FONT}`;
  ctx.fillText(win ? 'Princezna je volná!' : 'Rozednívá se…', VIEW_W / 2, 105);
  ctx.fillStyle = '#efe6cf';
  ctx.font = `18px ${FONT}`;
  ctx.textAlign = 'left';
  if (win) {
    const used = TOTAL_TIME - timeLeft;
    const mm = Math.floor(used / 3600);
    const ss = Math.floor((used % 3600) / 60);
    wrap(
      `Drak padl a Bajaja vyvedl princeznu na světlo. Konečně promluvil – a princezna se už nesmála. Hradem se prošel za ${mm} min ${ss} s` +
        (deaths ? `, pokusů navíc: ${deaths}.` : ' bez jediného zaváhání!'),
      100, 150, VIEW_W - 200, 28,
    );
  } else {
    wrap('Slunce vyšlo dřív, než Bajaja došel do dračí sluje. Drak odletěl i s princeznou. Kůň ale čeká u brány – zkus to znovu.', 100, 150, VIEW_W - 200, 28);
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#8f8672';
  ctx.font = `13px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText('Enter – zpět do menu', VIEW_W / 2, 266);
}

function render() {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(view, 0, 0, view, offX * view, offY * view);
  document.body.classList.toggle('playing', screen === 'play' && screenT > 420);
  switch (screen) {
    case 'title': drawTitle(); break;
    case 'story': drawStory(); break;
    case 'interlude': drawInterlude(); break;
    case 'play': drawPlay(); break;
    case 'pause': drawPlay(true); break;
    case 'over': drawEnd(false); break;
    case 'win': drawEnd(true); break;
  }
  ctx.restore();
}

// ── smyčka s pevným krokem ──────────────────────────────────────
let last = performance.now();
let frozen = false; // ladění: zastaví smyčku
function frame(now: number) {
  if (frozen) {
    last = now;
    requestAnimationFrame(frame);
    return;
  }
  watch(now - last);
  acc += Math.min(250, now - last);
  last = now;
  while (acc >= STEP) {
    update();
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ── 3D ──────────────────────────────────────────────────────────
/** Když zařízení nestíhá, ubere se z efektů (2 = vše, 0 = nejúspornější). */
function watch(dt: number) {
  if (!R3 || screen !== 'play' || document.hidden || dt > 250 || R3.quality === 0) return;
  samples++; if (samples < 60) return; // první vteřinu se ještě připravují shadery
  if (dt > 23) slow++;
  if (samples >= 240) {
    if (slow > 70) { R3.setQuality(R3.quality - 1); localStorage.setItem('bajaja.kvalita', String(R3.quality)); samples = 0; } else samples = 60;
    slow = 0;
  }
}
async function start3D() {
  const flat = () => { document.body.classList.add('flat'); fit(); };
  if (params.has('2d')) return flat();
  try {
    const { Renderer3D } = await import('./r3d/index');
    const saved = params.get('kvalita') ?? localStorage.getItem('bajaja.kvalita');
    const q = saved !== null ? Math.max(0, Math.min(2, Number(saved) || 0)) : document.body.classList.contains('touch') ? 1 : 2;
    const r = new Renderer3D(canvas, glCanvas, q);
    R3 = r; R = r;
    document.body.classList.add('three');
    fit();
  } catch (e) {
    console.warn('3D není k dispozici, zůstává 2D kreslení.', e);
    flat();
  }
}
void start3D();

// pro ladění v konzoli
/** Ladění v konzoli: bajaja.sim(['right','up'], 30) odsimuluje 30 snímků s danými klávesami. */
function sim(keys: (keyof Input)[], frames: number): string {
  const w = world;
  if (!w) return 'žádná úroveň';
  const inp: Input = { left: false, right: false, up: false, down: false, act: false };
  for (const k of keys) inp[k] = true;
  for (let i = 0; i < frames; i++) {
    const pr: Input = { left: false, right: false, up: false, down: false, act: false };
    if (i === 0) for (const k of keys) pr[k] = true;
    w.update(inp, pr);
    R.tick(w, w.events);
    w.events.length = 0;
  }
  const p = w.player;
  return `${p.st} x=${Math.round(p.x)} col=${Math.floor(p.x / 64)} row=${p.row} hp=${p.hp}/${p.maxHp}`;
}
(window as unknown as { bajaja: unknown }).bajaja = { get world() { return world; }, startLevel, sim, render, get R3() { return R3; }, get R() { return R; },
  /** záběr zblízka: bajaja.shot(x, y, výška záběru, natočení) */
  shot(x: number, y: number, h: number, yaw = 0) { frozen = true; if (R3 && world) { R3.cine = { x, y, h, yaw }; R3.draw(world, 0, 0, 1); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); R3.cine = null; } }, get view() { return view; }, get camY() { return camY; }, set frozen(v: boolean) { frozen = v; } };
