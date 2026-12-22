// Úrovně hry Princ Bajaja – všechny navržené pro tuto hru.
//
// Každá úroveň je mřížka místností 10 × 3 políčka. Řádky se zapisují po znacích,
// svislá čára „|“ jen odděluje místnosti pro čitelnost a při načtení se zahodí.
//
//  #  zeď               _  podlaha            (mezera)  prázdno (propast)
//  ~  uvolněná dlaždice  ^  bodce              K  čepelový mlýnek
//  1–6 deska, otevře mříže skupiny a–f          a–f mříž
//  *  deska, otevře východ                      E  východ (dveře)
//  +  léčivý lektvar     &  lektvar síly (+1 život)   %  jed
//  /  meč                @  start              G  strážný     Z  drak
//  Q  princezna          P  sloup (podlaha)
//  t / T  pochodeň (prázdno / podlaha)    w / W  okno (prázdno / podlaha)

export type Theme = 'sklep' | 'palac' | 'zahrada' | 'sluj';
export type GuardKind = 'straz' | 'rytir' | 'drak';

export interface GuardDef {
  kind: GuardKind;
  hp: number;
  /** 0–1: jak často kryje a útočí */
  skill: number;
}

export interface LevelDef {
  name: string;
  theme: Theme;
  /** Rada kouzelného koně před úrovní */
  hint: string;
  rows: string[];
  /** Strážní v pořadí, v jakém se v mapě objeví (čteno po řádcích). */
  guards?: GuardDef[];
  /** Skupina mříží, která se otevře po smrti draka. */
  bossOpens?: string;
}

const straz = (hp: number, skill: number): GuardDef => ({ kind: 'straz', hp, skill });
const rytir = (hp: number, skill: number): GuardDef => ({ kind: 'rytir', hp, skill });

export const LEVELS: LevelDef[] = [
  // 1 ────────────────────────────────────────────────────────────
  {
    name: 'Hradní sklepení',
    theme: 'sklep',
    hint: 'Šipkami běháš, šipkou nahoru se vytáhneš na římsu. Se Shiftem jdeš opatrně po krůčcích až na samý kraj. Najdi meč, než potkáš první stráž.',
    rows: [
      '##########|##########|##########',
      '#  t   t  |      T___|__/__1_a_ ',
      '#_@___T___|__ ___####|######## _',
      '##########|_E___*____|___G_____#',
      '##########|##########|##########',
      '##########|##########|##########',
    ],
    guards: [straz(1, 0.1)],
  },

  // 2 ────────────────────────────────────────────────────────────
  {
    name: 'Vězení',
    theme: 'sklep',
    hint: 'Některé dlaždice se viklají – rychle přes ně, nebo spadnou i s tebou. Přes bodce přejdeš jen opatrnými krůčky.',
    rows: [
      '##########|##########|##########|##########',
      '#  t     _|__~~____  |  t    t  |    t    #',
      '#@___T____|##  ####__|___^___G__|___ ######',
      '#E___*___a|_____+____|____G_____|1________#',
      '##########|##########|##########|##########',
      '##########|##########|##########|##########',
    ],
    guards: [straz(1, 0.15), straz(2, 0.2)],
  },

  // 3 ────────────────────────────────────────────────────────────
  {
    name: 'Hladomorna',
    theme: 'sklep',
    hint: 'Hladomorna klesá do hloubky. Slézej po jednom patře – pád o dvě patra bolí a o tři zabíjí. Východ najdeš dřív než desku, která ho otevírá.',
    rows: [
      '##########|##########|##########',
      '#  t      |   t    t |    t    #',
      '#@__^___~_|___ ___^__|__~~__ __#',
      '##########|###_######|##  t ___#',
      '#   t     |  t    t  |##__ __###',
      '#__ _^____|_+__K_____|_____#####',
      '#  ___####|##########|##########',
      '#__    ###|  t    t  |  t  #####',
      '#E________|__^__K____|__G*_#####',
    ],
    guards: [straz(2, 0.2)],
  },

  // 4 ────────────────────────────────────────────────────────────
  {
    name: 'Studny',
    theme: 'sklep',
    hint: 'Čepele mlýnků sekají v pravidelném rytmu. Počkej, až se rozevřou, a teprve pak proběhni. Rozběhnutým skokem přeskočíš i dvě políčka.',
    rows: [
      '##########|##########|##########',
      '#t  W     |   t      |    t  _*#',
      '#@________|___K___ __|____  ___#',
      '##########|__ ____+__|___G_____#',
      '##########|##~#######|##########',
      '#E________|__________|##########',
    ],
    guards: [straz(2, 0.3)],
  },

  // 5 ────────────────────────────────────────────────────────────
  {
    name: 'Zbrojnice',
    theme: 'palac',
    hint: 'Deska drží mříž otevřenou jen chvíli. Dlaždice, která spadne na desku, ji ale zatíží navždy.',
    rows: [
      '##########|##########|##########|##########',
      '#   T    _|___~______|____G_____|____  __ #',
      '#@_____P__|___2######|##########|####  ##~#',
      '##########|##########|#####__ __|_+a___1__#',
      '##########|##########|####E_b_*_|##########',
      '##########|##########|##########|##########',
    ],
    guards: [straz(3, 0.35)],
  },

  // 6 ────────────────────────────────────────────────────────────
  {
    name: 'Rozbořený most',
    theme: 'zahrada',
    hint: 'Most přes rokli je samá díra. Rozběhni se a skoč až od kraje. Když spadneš, rokle tě nezabije – pokud nedopadneš na bodce.',
    rows: [
      '##########|##########|##########|##########',
      '#  w      |  w     w |    w     |   w    *#',
      '#@_____  _|_ __  ____|~~__  _ __|__  _____#',
      '#E________|____^^____|_+__^^_G__|^^_______#',
      '##########|##########|##########|##########',
      '##########|##########|##########|##########',
    ],
    guards: [straz(3, 0.35)],
  },

  // 7 ────────────────────────────────────────────────────────────
  {
    name: 'Zámecké zahrady',
    theme: 'zahrada',
    hint: 'Tady jsi kdysi sloužil jako zahradník. Znáš každou cestičku – ale noční zahrada je plná dračích stráží. Lektvar síly ti přidá život natrvalo.',
    rows: [
      '##########|##########|##########|##########',
      '#  w   w  |   w    w |  w   w   |   w   w #',
      '#@___W____|__G____ __|___^^___  |___G____ #',
      '######### |####### __|###### _ _|##### ## #',
      '#&_____ ~ |_     ____|_ ___  _ _|_ __  _E*#',
      '##########|##########|##########|##########',
    ],
    guards: [straz(3, 0.4), straz(3, 0.45)],
  },

  // 8 ────────────────────────────────────────────────────────────
  {
    name: 'Věž',
    theme: 'palac',
    hint: 'Do věže se šplhá. Drž šipku nahoru nebo Shift ve skoku a chytíš se okraje římsy.',
    rows: [
      '#_*__ E__#',
      '#  ~ ___ #',
      '# ___   _#',
      '#  T__G_ #',
      '#__  +   #',
      '#  _____ #',
      '# __K_ __#',
      '#__      #',
      '#  ___ __#',
      '#_    T__#',
      '#  ___   #',
      '#@_______#',
    ],
    guards: [rytir(3, 0.45)],
  },

  // 9 ────────────────────────────────────────────────────────────
  {
    name: 'Hodinová věž',
    theme: 'palac',
    hint: 'Celá věž tiká a čepele sekají do taktu. Každá má jiný rytmus – u každé se zastav a počítej.',
    rows: [
      '##########|##########',
      '#_E__G____|_^_____* #',
      '#         |        _#',
      '# ___~~___|_  ______#',
      '#_ t      |   t     #',
      '#__K_____a|____K__1 #',
      '#  t      |   t    _#',
      '#   ___K__|  __K_ __#',
      '#+__    t |   t     #',
      '# t ______|__K____  #',
      '#         |       __#',
      '#@___K____|__K______#',
    ],
    guards: [rytir(3, 0.45)],
  },

  // 10 ────────────────────────────────────────────────────────────
  {
    name: 'Katakomby',
    theme: 'sklep',
    hint: 'V katakombách se drolí podlaha. Někdy je lepší nechat dlaždici spadnout schválně – stačí do ní zespodu narazit hlavou.',
    rows: [
      '##########|##########|##########|##########',
      '#  t     _|_~~~__  __|_~__^___G_|_*_ ___+_#',
      '#@___P____|####  ####|# ########|###~######',
      '#E__+_____|______^^__|_1___a____|_________#',
      '##########|##########|##########|##########',
      '##########|##########|##########|##########',
    ],
    guards: [rytir(3, 0.5)],
  },

  // 11 ────────────────────────────────────────────────────────────
  {
    name: 'Rytířský sál',
    theme: 'palac',
    hint: 'Černý rytíř je nejlepší šermíř dračí družiny. Kryj se šipkou nahoru a hned po krytí udeř – pak je nejzranitelnější.',
    rows: [
      '##########|##########|##########',
      '#  T   W  |    W     |  W    T #',
      '#@___+____|____G_____|___G_3__ #',
      '##########|##E_______|_*_c_____#',
      '##########|##########|##########',
      '##########|##########|##########',
    ],
    guards: [rytir(3, 0.5), rytir(4, 0.55)],
  },

  // 12 ────────────────────────────────────────────────────────────
  {
    name: 'Klenotnice',
    theme: 'palac',
    hint: 'Dvě mříže a dvě desky. Přímá cesta nevede k cíli, podívej se po horní galerii. A kdo šlape po vratkých dlaždicích, najde občas poklad.',
    rows: [
      '##########|##########|##########|##########',
      '#   w   __|_~___  ___|__1___  ##|  w    w #',
      '#@________|_2___%____|____a__b__|__K__G_ _#',
      '#E__+_____|__^____~__|_*___K____|____c__3_#',
      '##########|#####&___#|##########|##########',
      '##########|##########|##########|##########',
    ],
    guards: [rytir(4, 0.5)],
  },

  // 13 ────────────────────────────────────────────────────────────
  {
    name: 'Dračí sluje',
    theme: 'sluj',
    hint: 'Sluje jsou žhavé a plné nástrah. Spěchej – do svítání nezbývá mnoho času.',
    rows: [
      '##########|##########|##########|##########',
      '#  t   t  |  t     t |  t   t   | *  t    #',
      '#@___^____|_____ _ ~_|_ ___G___ |___ _K_+_#',
      '##########|#####^#^##|#^#######^|###~######',
      '#E____d___|__^____K__|4_________|_________#',
      '##########|##########|##########|##########',
    ],
    guards: [rytir(4, 0.55)],
  },

  // 14 ────────────────────────────────────────────────────────────
  {
    name: 'Žhavá propast',
    theme: 'sluj',
    hint: 'Poslední cesta před dračím doupětem. Pod mosty číhají bodce, tak skákej s rozmyslem a dole nespěchej.',
    rows: [
      '##########|##########|##########',
      '#  t    __|_  __K_  _|__~~__^_ #',
      '#@__^___##|#^^####^^#|########~#',
      '#*__ _K___|___b__^___|___  _2__#',
      '####~#####|##########|###+_#####',
      '#+________|___^^_G___|____K__E_#',
    ],
    guards: [rytir(4, 0.55)],
  },

  // 15 ────────────────────────────────────────────────────────────
  {
    name: 'Drak',
    theme: 'sluj',
    hint: 'Než drak kousne, hlava se napřáhne a v tlamě se rozžhne oheň. Kryj se nebo ustup o krok – pak zůstane ležet nízko a rány do ní bolí dvojnásob.',
    rows: [
      '##########|##########|##########',
      '#   t     |   t    t |   t   t #',
      '#@_&______|___Z______|____f__Q_#',
    ],
    guards: [{ kind: 'drak', hp: 10, skill: 0.35 }],
    bossOpens: 'f',
  },
];

/** Rozloží zápis úrovně na pole řádků bez oddělovačů místností. */
export function parseRows(def: LevelDef): string[] {
  return def.rows.map((r) => r.replace(/\|/g, ''));
}
