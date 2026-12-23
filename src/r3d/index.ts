// 3D vykreslování: světla, kamera, částice a závěrečné úpravy obrazu.
// Simulaci částic, krve, spadlých mečů a animaci koster dědí z 2D kreslení (render.ts).
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { FY, TH, TW, type Actor, type World } from '../game';
import type { Theme } from '../levels';
import { Renderer } from '../render';
import { BACK, LevelView, S, steel, type Lamp } from './level';
import { Human, Princess, makeSword } from './actors';
import { Dragon } from './dragon';
import { clamp, hash, lerp } from './textures';

interface Mood { sky: string; ground: string; hemi: number; key: string; keyI: number; rim: string; rimI: number; fog: string; fogD: number; env: number; exp: number; lamp: number; tint: [number, number, number] }
const MOODS: Record<Theme, Mood> = {
  sklep: { sky: '#5f7fc4', ground: '#1a1620', hemi: 0.42, key: '#b9ccff', keyI: 1.7, rim: '#6f97ff', rimI: 1.2, fog: '#070b16', fogD: 0.02, env: 0.1, exp: 1.2, lamp: 15, tint: [0.97, 1, 1.05] },
  palac: { sky: '#d99a62', ground: '#2a160d', hemi: 0.42, key: '#ffe3bd', keyI: 1.8, rim: '#ffb56a', rimI: 1.0, fog: '#150b06', fogD: 0.016, env: 0.12, exp: 1.12, lamp: 14, tint: [1.03, 1, 0.96] },
  zahrada: { sky: '#6f92ee', ground: '#0e1812', hemi: 0.6, key: '#c4d4ff', keyI: 2.5, rim: '#a8c4ff', rimI: 1.4, fog: '#0c1630', fogD: 0.012, env: 0.12, exp: 1.2, lamp: 13, tint: [0.97, 1.01, 1.05] },
  sluj: { sky: '#c8552c', ground: '#3a0e05', hemi: 0.42, key: '#ffcfa6', keyI: 1.8, rim: '#ff5a1e', rimI: 1.6, fog: '#140504', fogD: 0.022, env: 0.1, exp: 1.2, lamp: 16, tint: [1.04, 0.99, 0.95] },
};
const LAMPS = 6;

const GRADE = {
  uniforms: { tDiffuse: { value: null }, tint: { value: new THREE.Vector3(1, 1, 1) }, hurt: { value: 0 }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec2 vUv;uniform sampler2D tDiffuse;uniform vec3 tint;uniform float hurt;uniform float time;
  float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
  void main(){vec2 d=vUv-.5;float r=dot(d,d);vec3 c=texture2D(tDiffuse,vUv).rgb;
  float l=dot(c,vec3(.3,.59,.11));c=mix(vec3(l),c,1.12)*tint;c*=1.-smoothstep(.12,.62,r)*.72;
  c=mix(c,vec3(.45,.02,.02)*(.4+l),hurt*smoothstep(.06,.5,r));c+=(h(vUv*913.+time)-.5)*.012;gl_FragColor=vec4(c,1.);}`,
};

export interface Cine { x: number; y: number; h: number; yaw?: number }

export class Renderer3D extends Renderer {
  /** pevný záběr pro titulní obrazovku a mezihry */
  cine: Cine | null = null;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(30, 1.6, 0.5, 220);
  private hemi = new THREE.HemisphereLight();
  private key = new THREE.DirectionalLight();
  private rim = new THREE.DirectionalLight();
  private fill = new THREE.PointLight('#fff1de', 2.4, 5.5, 1.6);
  private lamps: THREE.PointLight[] = [];
  private level: LevelView | null = null; private levelWorld: World | null = null; private levelIndex = -1;
  private humans = new Map<Actor, Human>(); private dragons = new Map<Actor, Dragon>();
  private lady: Princess | null = null;
  private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null; private grade: ShaderPass | null = null;
  private parts3: THREE.Points; private pPos: THREE.BufferAttribute; private pCol: THREE.BufferAttribute; private pSize: THREE.BufferAttribute;
  private pz = new WeakMap<object, number>();
  private drops: THREE.InstancedMesh; private splats: THREE.InstancedMesh; private pools: THREE.InstancedMesh;
  private blades: THREE.Group[] = [];
  private blobs: THREE.InstancedMesh; private blobA: THREE.InstancedBufferAttribute;
  private look = { x: 0, y: 0, h: 7.4, lead: 0, init: false };
  private w = 640; private h = 400; private hurt = 0; private lastHp = 0;
  quality: number;

  constructor(ui: HTMLCanvasElement, canvas: HTMLCanvasElement, quality: number) {
    super(ui);
    this.quality = quality;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap;
    const pm = new THREE.PMREMGenerator(this.gl); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.key.castShadow = true; this.key.shadow.bias = -0.0006; this.key.shadow.normalBias = 0.03; this.key.shadow.radius = 5;
    const c = this.key.shadow.camera; c.left = -10; c.right = 10; c.top = 8; c.bottom = -8; c.near = 1; c.far = 40;
    this.scene.add(this.hemi, this.key, this.key.target, this.rim, this.rim.target, this.fill);
    for (let i = 0; i < LAMPS; i++) { const l = new THREE.PointLight('#fff', 0, 9, 1.7); this.lamps.push(l); this.scene.add(l); }
    // částice: měkké tečky s vlastní velikostí a barvou (i přes 1, aby zářily)
    const N = 420, g = new THREE.BufferGeometry();
    this.pPos = new THREE.BufferAttribute(new Float32Array(N * 3), 3); this.pCol = new THREE.BufferAttribute(new Float32Array(N * 4), 4); this.pSize = new THREE.BufferAttribute(new Float32Array(N), 1);
    g.setAttribute('position', this.pPos); g.setAttribute('tone', this.pCol); g.setAttribute('size', this.pSize);
    this.parts3 = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { px: { value: 600 } }, vertexShader: 'attribute vec4 tone;attribute float size;varying vec4 c;uniform float px;void main(){c=tone;vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;gl_PointSize=max(1.,size*px/-m.z);}', fragmentShader: 'varying vec4 c;void main(){float d=length(gl_PointCoord-.5)*2.;float a=c.a*(1.-smoothstep(c.a>.9?.7:.0,1.,d));if(a<.004)discard;gl_FragColor=vec4(c.rgb,a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
    this.parts3.frustumCulled = false; this.scene.add(this.parts3);
    const wet = new THREE.MeshStandardMaterial({ color: '#5e0409', roughness: 0.16, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const disc = new THREE.CircleGeometry(1, 20);
    this.drops = new THREE.InstancedMesh(disc.clone().rotateX(-Math.PI / 2), wet, 180); this.splats = new THREE.InstancedMesh(disc.clone(), wet, 360); this.pools = new THREE.InstancedMesh(disc.clone().rotateX(-Math.PI / 2), wet, 24);
    for (const m of [this.drops, this.splats, this.pools]) { m.frustumCulled = false; m.receiveShadow = true; m.count = 0; this.scene.add(m); }
    // měkký stín přímo pod nohama
    const bg = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2); this.blobA = new THREE.InstancedBufferAttribute(new Float32Array(16), 1); bg.setAttribute('dark', this.blobA);
    this.blobs = new THREE.InstancedMesh(bg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, vertexShader: 'attribute float dark;varying vec2 u;varying float d;void main(){u=uv*2.-1.;d=dark;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}', fragmentShader: 'varying vec2 u;varying float d;void main(){float r=1.-smoothstep(0.,1.,length(u));gl_FragColor=vec4(0.,0.,0.,r*sqrt(r)*d);}' }), 16);
    this.blobs.frustumCulled = false; this.scene.add(this.blobs);
    this.setQuality(quality);
  }

  setQuality(q: number) {
    this.quality = q;
    const s = q >= 2 ? 2048 : 1024;
    this.key.shadow.mapSize.set(s, s); this.key.shadow.map?.dispose(); this.key.shadow.map = null;
    this.composer?.dispose(); this.composer = null;
    if (q >= 1) {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q >= 2 ? 4 : 2 });
      this.composer = new EffectComposer(this.gl, rt);
      this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.36, 0.6, 1.05);
      this.grade = new ShaderPass(GRADE);
      this.composer.addPass(new RenderPass(this.scene, this.cam)); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass()); this.composer.addPass(this.grade);
    }
    this.resize(this.w, this.h);
  }

  resize(w: number, h: number) {
    this.w = w; this.h = h;
    const dpr = Math.min(window.devicePixelRatio || 1, [1, 1.5, 2][this.quality]);
    this.gl.setPixelRatio(dpr); this.gl.setSize(w, h, false);
    this.composer?.setPixelRatio(dpr); this.composer?.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    (this.parts3.material as THREE.ShaderMaterial).uniforms.px.value = (h * dpr) / (2 * Math.tan((this.cam.fov * Math.PI) / 360));
  }

  override clearCache() { super.clearCache(); this.look.init = false; this.hurt = 0; }

  private enter(w: World) {
    if (this.levelWorld === w) return;
    this.levelWorld = w;
    const same = this.level && this.levelIndex === w.index;
    if (!same) this.level?.dispose();
    for (const h of this.humans.values()) h.dispose();
    for (const root of [...[...this.dragons.values()].map((d) => d.root), this.lady?.root]) {
      root?.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
      root?.removeFromParent();
    }
    this.lady = null;
    this.humans.clear(); this.dragons.clear(); this.look.init = false;
    if (same) this.level!.reset();
    else { this.level = new LevelView(w, this.quality >= 2 ? 512 : 256); this.scene.add(this.level.root); this.levelIndex = w.index; }
    for (const a of [w.player, ...w.enemies]) {
      if (a.kind === 'drak') { const d = new Dragon(); this.dragons.set(a, d); this.scene.add(d.root); }
      else { const h = new Human(a.kind); this.humans.set(a, h); this.scene.add(h.root); }
    }
    if (w.princess) { this.lady = new Princess(); this.lady.root.position.set((w.princess.c + 0.5) * TW * S, -FY(w.princess.r) * S, -0.35); this.lady.root.rotation.y = Math.PI + 0.45; this.scene.add(this.lady.root); }
    const m = MOODS[w.def.theme];
    this.hemi.color.set(m.sky); this.hemi.groundColor.set(m.ground); this.hemi.intensity = m.hemi;
    this.key.color.set(m.key); this.key.intensity = m.keyI; this.rim.color.set(m.rim); this.rim.intensity = m.rimI;
    this.scene.fog = new THREE.FogExp2(m.fog, m.fogD); this.scene.background = new THREE.Color(m.fog);
    this.scene.environmentIntensity = m.env; this.gl.toneMappingExposure = m.exp;
    this.lastHp = w.player.hp;
    // kovy a postavy odrážejí okolí víc než zdivo
    const boost = (root: THREE.Object3D, all: number) => root.traverse((o) => {
      const q = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (q?.isMeshStandardMaterial) { const metal = q.metalness > 0.5; if (metal || all) { q.envMap = this.scene.environment; q.envMapIntensity = metal ? 0.8 : all; } }
    });
    boost(this.level!.root, 0);
    for (const h of this.humans.values()) boost(h.root, 0.42);
    for (const [a, h] of this.humans) if (a.kind !== 'hrac') h.root.traverse((o) => { const q = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (q?.isMeshStandardMaterial && q.metalness > 0.5 && !q.userData.dim) { q.userData.dim = true; q.color.multiplyScalar(0.55); } });
    for (const d of this.dragons.values()) boost(d.root, 0.35);
    if (this.lady) boost(this.lady.root, 0.42);
  }

  private camera(w: World, k: number) {
    const L = this.look, p = w.player, asp = this.w / this.h;
    // aby bylo i na úzkém displeji vidět dost dopředu
    const need = (h: number) => Math.max(h, (asp < 1 ? 7.4 : 8.8) / asp);
    let x: number, y: number, h: number;
    if (this.cine) { x = this.cine.x; y = this.cine.y; h = this.cine.h < 3.5 ? this.cine.h : need(this.cine.h); L.x = x; L.y = y; L.h = h; L.init = true; }
    else {
      const s = this.rig(p).at(k), foe = w.enemies.find((e) => e.st !== 'dead' && e.alert && e.row === p.row && Math.abs(e.x - p.x) < TW * 4.5);
      const fight = !!foe && ['draw', 'fight', 'fstep', 'strike', 'block', 'hurt', 'recoil'].includes(p.st), boss = foe?.kind === 'drak';
      const hang = p.st === 'hang' || p.st === 'climb' || p.st === 'climbDown';
      const lead = fight ? 0 : p.dir * (0.9 + Math.min(1, Math.abs(p.vx) / 3.6) * 0.9) * (asp < 1 ? 1.25 : 1);
      L.lead += (lead - L.lead) * 0.03;
      x = s.x * S + L.lead; y = -s.y * S + (hang ? 1.9 : 1.55); h = need(fight ? (boss ? 6.6 : 5.6) : 6.9);
      if (fight) { x = ((p.x + foe!.x) / 2) * S - (boss ? foe!.dir * 0.9 : 0); y = -p.y * S + (boss ? 1.75 : 1.35); }
      if (p.st === 'door') h = need(5.4);
      // kraje mapy
      const hw = (h * asp) / 2, W = w.w * TW * S, H = w.h * TH * S;
      x = W < hw * 2 - 1.5 ? W / 2 : clamp(x, hw - 0.8, W - hw + 0.8); y = H < h - 1 ? -H / 2 : clamp(y, -H + h / 2 - 0.9, -h / 2 + 0.9);
      if (!L.init) { L.x = x; L.y = y; L.h = h; L.init = true; }
      const far = Math.abs(x - L.x) > 14 || Math.abs(y - L.y) > 9;
      L.x += (x - L.x) * (far ? 1 : 0.075); L.y += (y - L.y) * (far ? 1 : p.st === 'fall' ? 0.16 : 0.07); L.h += (h - L.h) * 0.04;
    }
    const d = L.h / 2 / Math.tan((this.cam.fov * Math.PI) / 360), sh = w.shake > 0 ? w.shake * 0.0045 : 0, f = w.frame;
    const yaw = this.cine?.yaw ?? 0;
    this.cam.position.set(L.x + Math.sin(yaw) * d + Math.sin(f * 2.1) * sh, L.y + L.h * 0.16 + Math.cos(f * 2.7) * sh, Math.cos(yaw) * d + 0.2);
    this.cam.lookAt(L.x + Math.sin(f * 2.1) * sh * 0.6, L.y - L.h * 0.02, 0);
    this.key.target.position.set(L.x, L.y, 0); this.key.position.set(L.x - 5, L.y + 11, 9);
    // měkké světlo jde s hrdinou, aby zůstal čitelný i ve tmě
    this.fill.position.set(w.player.x * S + w.player.dir * 0.9, -w.player.y * S + 1.7, 2.3);
    this.rim.target.position.set(L.x, L.y, 0); this.rim.position.set(L.x + 7, L.y + 5, -6);
  }

  override draw(w: World, _rx: number, _cy: number, k = 1) {
    this.enter(w);
    const lv = this.level!, f = w.frame + k;
    this.camera(w, k);
    lv.update(w, f);
    for (const [a, h] of this.humans) {
      const near = Math.abs(a.x * S - this.look.x) < this.look.h * Math.max(1, this.w / this.h) + 2 && Math.abs(-a.y * S - this.look.y) < this.look.h + 2;
      h.root.visible = near; if (near) h.update(a, this.rig(a), k);
    }
    const extra: Lamp[] = [];
    for (const [a, d] of this.dragons) { d.update(a, f); if (d.light.power > 0) extra.push({ ...d.light, color: FIRE, seed: 9, power: d.light.power * 1.3 }); }
    this.lady?.update(f, w.bossDead);
    // nejbližší světla dostanou skutečnou lampu
    const m = MOODS[w.def.theme], mid = this.cine ? this.look : { x: w.player.x * S, y: -w.player.y * S + 1 };
    const list = [...lv.lamps.filter((q) => q.power > 0.01).sort((a, b) => Math.hypot(a.x - mid.x, (a.y - mid.y) * 1.4) - Math.hypot(b.x - mid.x, (b.y - mid.y) * 1.4)).slice(0, LAMPS - extra.length), ...extra];
    this.lamps.forEach((l, i) => {
      const q = list[i]; if (!q) { l.intensity = 0; return; }
      const fl = q.seed < 0 ? 1 : 0.86 + 0.09 * Math.sin(f * 0.21 + q.seed) + 0.07 * Math.sin(f * 0.47 + q.seed * 2.3) + 0.05 * Math.sin(f * 0.93 + q.seed * 5);
      // na dohled přibývá plynule, aby světla neproblikávala
      const fade = q.seed === 9 ? 1 : clamp((15 - Math.hypot(q.x - mid.x, q.y - mid.y)) / 5);
      l.position.set(q.x, q.y, q.z); l.color.copy(q.color); l.intensity = q.power * m.lamp * fl * fade;
    });
    this.particles(w, f, k); this.shade(w, k); this.gore(w); this.fallen();
    if (w.player.hp < this.lastHp) this.hurt = 1; this.lastHp = w.player.hp; this.hurt *= 0.95;
    if (this.composer) {
      this.grade!.uniforms.tint.value.set(...m.tint); this.grade!.uniforms.time.value = (w.frame % 97) / 97;
      this.grade!.uniforms.hurt.value = this.cine ? 0 : Math.max(this.hurt, w.player.st !== 'dead' && w.player.hp === 1 && w.player.maxHp > 1 ? 0.32 + Math.sin(f / 16) * 0.1 : 0);
      this.composer.render();
    } else this.gl.render(this.scene, this.cam);
  }

  override hud(w: World, timeLeft: number, msg: string | null, enemy: Actor | null) { this.overlay(w, timeLeft, msg, enemy); }

  private particles(w: World, f: number, k: number) {
    let n = 0;
    const put = (x: number, y: number, z: number, r: number, g: number, b: number, a: number, s: number) => { if (n >= 420) return; this.pPos.setXYZ(n, x, y, z); this.pCol.setXYZW(n, r, g, b, a); this.pSize.setX(n++, s); };
    for (const q of this.parts) {
      let z = this.pz.get(q); if (z === undefined) this.pz.set(q, (z = (Math.random() - 0.5) * 0.9));
      const a = clamp(1 - (q.t + k - 1) / q.life), [r, g, b] = q.color.split(',').map((c) => (Number(c) / 255) ** 2.2), x = (q.x + q.vx * (k - 1)) * S, y = -(q.y + q.vy * (k - 1)) * S;
      if (q.kind === 'blood') { put(x, y, z * 0.6, r * 1.1, g, b, 1, q.r * 0.05); put(x - q.vx * 0.016, y + q.vy * 0.016, z * 0.6, r, g, b, 1, q.r * 0.036); }
      else if (q.kind === 'spark') { put(x, y, 0.15 + z * 0.4, r * 9 * a, g * 7 * a, b * 4 * a, 0.95, q.r * 0.045); put(x - q.vx * 0.022, y + q.vy * 0.022, 0.15 + z * 0.4, r * 5 * a, g * 3 * a, b * a, 0.92, q.r * 0.03); }
      else if (q.kind === 'dust') put(x, y + 0.03, z, r * 0.8, g * 0.8, b * 0.8, a * 0.3, q.r * 0.09);
      else put(x, y, z, r * 0.6, g * 0.6, b * 0.6, a, q.r * 0.05);
    }
    // vzduch žije: prach ve světle, světlušky, žhavé jiskry
    const th = w.def.theme, W = this.look.h * (this.w / this.h) * 1.3, H = this.look.h * 1.3, up = th === 'sluj' ? 0.012 : 0.0016, cnt = th === 'sluj' ? 60 : 44;
    const wrap = (v: number, m: number) => ((v % m) + m) % m;
    for (let i = 0; i < cnt; i++) {
      const s = 0.5 + hash(i, 3), z = -1.4 + hash(i, 9) * 3.4, x = this.look.x - W / 2 + wrap(hash(i, 1) * W + Math.sin(f / 90 + i) * 0.5 + f * 0.0012 * s - this.look.x, W), y = this.look.y - H / 2 + wrap(hash(i, 2) * H + f * up * s - this.look.y, H);
      const tw = 0.5 + 0.5 * Math.sin(f / 24 + i * 1.9);
      if (th === 'zahrada') put(x, y, z, 1.6 * tw * tw, 2.6 * tw * tw, 0.5 * tw, 0.8 * tw * tw, 0.05);
      else if (th === 'sluj') put(x, y, z, 5 * tw, 1.3 * tw, 0.2, 0.85 * tw, 0.028 + 0.02 * s);
      else put(x, y, z, 0.9, 0.75, 0.55, 0.16 * tw, 0.03 * s);
    }
    this.parts3.geometry.setDrawRange(0, n); this.pPos.needsUpdate = this.pCol.needsUpdate = this.pSize.needsUpdate = true;
  }

  private shade(w: World, k: number) {
    let n = 0;
    for (const a of [w.player, ...w.enemies]) {
      if (n >= 16) break;
      const boss = a.kind === 'drak', s = boss ? { x: a.x - a.dir * 120, y: a.y } : this.rig(a).at(k), c = Math.floor(s.x / TW);
      let r = Math.max(0, Math.floor((s.y - 40) / TH)); while (r < w.h && !w.support(c, r)) r++;
      if (r >= w.h) continue;
      const up = Math.max(0, (FY(r) - s.y) * S), lie = a.st === 'dead' && !boss, sz = boss ? 2 : lie ? 1.05 : 0.6 + up * 0.25;
      O.position.set(s.x * S, -FY(r) * S + 0.012, boss ? -0.4 : 0); O.rotation.set(0, 0, 0); O.scale.set(sz, 1, boss ? 1 : 0.46); O.updateMatrix();
      this.blobs.setMatrixAt(n, O.matrix); this.blobA.setX(n, a.st === 'door' ? 0 : 0.85 * clamp(1 - up / 2.4)); n++;
    }
    this.blobs.count = n; this.blobs.instanceMatrix.needsUpdate = true; this.blobA.needsUpdate = true;
  }

  private gore(w: World) {
    let d = 0, s = 0, p = 0;
    const set = (m: THREE.InstancedMesh, i: number, x: number, y: number, z: number, a: number, b: number, c: number) => { O.position.set(x, y, z); O.rotation.set(0, 0, 0); O.scale.set(a, b, c); O.updateMatrix(); m.setMatrixAt(i, O.matrix); };
    if (this.blood) for (const q of this.stains) {
      const c = Math.floor(q.x / TW), z = (hash(q.seed * 91, 5) - 0.5) * 0.9;
      if (q.floor) { if (d < 180 && w.support(c, q.row)) { const e = Math.min(1, 0.5 + q.t / 14) * q.r * 0.032; set(this.drops, d++, q.x * S, -q.y * S + 0.006, z, e, 1, e * 0.8); } }
      else if (s < 358) { const e = q.r * 0.024; set(this.splats, s++, q.x * S, -q.y * S, BACK + 0.014, e, e * 1.15, 1); const run = q.r > 1.7 ? Math.min(q.r * 7, q.t * 0.07) * S : 0; if (run > 0.01) set(this.splats, s++, q.x * S, -q.y * S - run / 2, BACK + 0.016, e * 0.28, run / 2 + e * 0.5, 1); }
    }
    if (this.blood) for (const a of [w.player, ...w.enemies]) {
      if (a.st !== 'dead' || a.kind === 'drak' || a.death === 'fall' || p > 21) continue;
      const k = clamp((a.deadT - 30) / 170), e = 1 - (1 - k) ** 2; if (e <= 0) continue;
      const cx = a.x + a.dir * (a.death === 'sword' ? (a.combo === 0 ? 18 : -18) : 0), c = Math.floor(cx / TW); if (!w.support(c, a.row)) continue;
      let r = 0.62 * e; if (!w.support(c - 1, a.row)) r = Math.min(r, (cx - c * TW) * S); if (!w.support(c + 1, a.row)) r = Math.min(r, ((c + 1) * TW - cx) * S);
      const y = -FY(a.row) * S + 0.009; set(this.pools, p++, cx * S, y, 0.08, r, 1, r * 0.62); set(this.pools, p++, cx * S + r * 0.3, y + 0.001, 0.3, r * 0.6, 1, r * 0.4);
    }
    this.drops.count = d; this.splats.count = s; this.pools.count = p;
    for (const m of [this.drops, this.splats, this.pools]) m.instanceMatrix.needsUpdate = true;
  }

  private fallen() {
    this.swords.forEach((q, i) => {
      if (!this.blades[i]) { const b = makeSword(steel('#d5deea', 0.36)); b.scale.setScalar(S); this.blades[i] = b; this.scene.add(b); }
      const b = this.blades[i]; b.visible = true;
      // těžiště meče je u záštity
      b.position.set((q.x - Math.cos(q.rot) * 10) * S, -(q.y - Math.sin(q.rot) * 10) * S + 0.02, 0.35); b.rotation.set(0, 0, -q.rot - Math.PI / 2); if (q.rest) b.rotateY(Math.PI / 2);
    });
    for (let i = this.swords.length; i < this.blades.length; i++) this.blades[i].visible = false;
  }

  /** Připraví úroveň i shadery předem, aby hra po startu neškubla. */
  warm(w: World) { this.enter(w); this.gl.compile(this.scene, this.cam); }
  get info() { return this.gl.info.render; }
}
const FIRE = new THREE.Color('#ff7a2a'), O = new THREE.Object3D();
