import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

// ---------------------------------------------------------------------------
// Super Vatican Bros — platformówka 8-bit w stylu NES Mario, 4 poziomy,
// z papieżem Janem Pawłem II w roli hydraulika i "grzeszkami" zamiast goomb.
// ---------------------------------------------------------------------------

const TILE = 32;
const VIEW_W = 800;
const VIEW_H = 480;
const GROUND_ROW = 13; // pierwszy rząd ziemi (kafelki 13 i 14)
const GRAVITY = 0.0022; // px / ms^2
const MOVE_SPEED = 0.27; // px / ms
const JUMP_VELOCITY = -0.88; // px / ms
const MAX_FALL = 0.9;
const YOUTUBE_VIDEO_ID = 'L1BWii8Iv6M'; // "Barka" — wersja 8-bit (chiptune) podana przez użytkownika

const SMALL_W = 22;
const SMALL_H = 42;
const BIG_W = 26;
const BIG_H = 56;

type Theme = 'plaza' | 'church' | 'vatican' | 'crypt';
type TileType = 'ground' | 'block' | 'confession' | 'column' | 'flag' | null;
type BlockContent = 'odpust' | 'halo' | 'kremowka' | 'pastoral' | null;
type PowerKind = 'kremowka' | 'halo' | 'pastoral';

interface Solid {
  col: number;
  row: number;
  type: TileType;
  used?: boolean; // dla bloków spowiedzi/konfesjonału po uderzeniu
  bump?: number; // animacja podbicia (ms pozostałe)
  content?: BlockContent;
}

interface Coin {
  col: number;
  row: number;
  taken: boolean;
  bob: number;
}

type EnemyKind = 'imp' | 'temptation';

interface Enemy {
  kind: EnemyKind;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  minX: number;
  maxX: number;
  baseY: number;
  alive: boolean;
  squashTimer: number;
  anim: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  life: number;
  color: string;
}

interface Projectile {
  x: number;
  y: number;
  vx: number;
  life: number;
}

interface Entity {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  grounded: boolean;
}

interface PowerUp extends Entity {
  kind: PowerKind;
  emerging: boolean;
  emergeTimer: number;
  baseRow: number;
  dead?: boolean;
}

interface Boss {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  minX: number;
  maxX: number;
  hp: number;
  maxHp: number;
  invuln: number;
  attackCooldown: number;
  alive: boolean;
  anim: number;
  defeated: boolean;
  defeatTimer: number;
}

// Paleta w duchu NES-owskiego ograniczonego zestawu barw
const PAL: Record<string, string> = {
  o: '#1c1c1c', // kontur
  w: '#f8f6ef', // biała sutanna / koszula
  c: '#dcd6c4', // cień sutanny
  s: '#e0b34a', // skóra (żółtawy odcień)
  h: '#cfcfcf', // siwe włosy
  g: '#f4cd3c', // złoto
  d: '#a8791f', // ciemne złoto
  r: '#d9333f', // czerwień diabełka
  R: '#7c1620', // ciemna czerwień
  p: '#8a4fbf', // fiolet pokusy
  P: '#4f2a72', // ciemny fiolet
  y: '#ffe27a', // żółte oko
  e: '#fff7d6', // podświetlenie halo
  n: '#1f2b4a', // granatowy garnitur bossa
  l: '#222222', // szkło okularów
  t: '#c62828', // krawat
};

/** Rzadka lista pikseli [kolumna, wiersz, kolor] rysowana symetrycznie (mirror po X). */
type Cells = [number, number, string][];

function mirrored(cells: Cells, width: number): Cells {
  const out: Cells = [];
  for (const [c, r, col] of cells) {
    out.push([c, r, col]);
    const m = width - 1 - c;
    if (m !== c) out.push([m, r, col]);
  }
  return out;
}

function span(row: number, c0: number, c1: number, col: string): Cells {
  const out: Cells = [];
  for (let c = c0; c <= c1; c++) out.push([c, row, col]);
  return out;
}

// --- Sprite gracza (papież) — 14 x 20 px, lewa połowa + mirror ---------------
const POPE_W = 14;
const POPE_BODY: Cells = mirrored(
  [
    ...span(0, 6, 6, 'o'),
    ...span(1, 5, 5, 'o'),
    ...span(1, 6, 6, 'w'),
    ...span(2, 4, 4, 'o'),
    ...span(2, 5, 6, 'w'),
    ...span(3, 3, 3, 'o'),
    ...span(3, 4, 6, 'w'),
    ...span(4, 3, 3, 'o'),
    ...span(4, 4, 6, 'h'),
    ...span(5, 3, 3, 'o'),
    ...span(5, 4, 6, 's'),
    ...span(6, 2, 2, 'o'),
    ...span(6, 3, 6, 's'),
    [4, 7, 'o'],
    ...span(7, 2, 2, 'o'),
    ...span(7, 3, 3, 's'),
    ...span(7, 5, 6, 's'),
    ...span(8, 2, 2, 'o'),
    ...span(8, 3, 6, 's'),
    ...span(9, 2, 2, 'o'),
    ...span(9, 3, 6, 'g'),
    ...span(10, 1, 1, 'o'),
    ...span(10, 2, 6, 'w'),
    ...span(11, 1, 1, 'o'),
    ...span(11, 2, 6, 'w'),
    ...span(12, 0, 0, 'o'),
    ...span(12, 1, 6, 'w'),
    ...span(13, 0, 0, 'o'),
    ...span(13, 1, 4, 'w'),
    ...span(13, 5, 6, 'g'),
    ...span(14, 0, 0, 'o'),
    ...span(14, 1, 3, 'w'),
    ...span(14, 4, 4, 'g'),
    ...span(14, 5, 6, 'w'),
    ...span(15, 0, 0, 'o'),
    ...span(15, 1, 6, 'w'),
    ...span(16, 0, 0, 'o'),
    ...span(16, 1, 6, 'w'),
    ...span(17, 0, 0, 'o'),
    ...span(17, 1, 6, 'w'),
  ],
  POPE_W,
);
const POPE_LEGS_STAND: Cells = mirrored(
  [...span(18, 2, 3, 'o'), ...span(19, 2, 3, 'o')],
  POPE_W,
);
const POPE_LEGS_WALK_A: Cells = [
  ...span(18, 2, 3, 'o'),
  ...span(19, 2, 3, 'o'),
  ...span(17, 9, 10, 'o'),
  ...span(18, 9, 10, 'o'),
];
const POPE_LEGS_WALK_B: Cells = [
  ...span(17, 3, 4, 'o'),
  ...span(18, 3, 4, 'o'),
  ...span(18, 9, 10, 'o'),
  ...span(19, 9, 10, 'o'),
];
const POPE_LEGS_JUMP: Cells = mirrored([...span(17, 3, 4, 'o')], POPE_W);

// --- Diabełek (imp) — 14 x 12 px -------------------------------------------
const IMP_W = 14;
const IMP_BODY: Cells = mirrored(
  [
    ...span(0, 5, 5, 'R'),
    ...span(1, 4, 5, 'R'),
    ...span(2, 3, 6, 'r'),
    ...span(3, 2, 6, 'r'),
    [3, 4, 'o'],
    ...span(4, 2, 6, 'r'),
    [3, 5, 'o'],
    ...span(5, 2, 6, 'r'),
    ...span(6, 2, 6, 'r'),
    ...span(7, 2, 6, 'R'),
    ...span(8, 3, 6, 'r'),
    ...span(9, 3, 6, 'r'),
  ],
  IMP_W,
);
const IMP_LEGS_A: Cells = mirrored([...span(10, 3, 4, 'o'), ...span(11, 3, 4, 'o')], IMP_W);
const IMP_LEGS_B: Cells = [
  ...span(10, 2, 3, 'o'),
  ...span(11, 2, 3, 'o'),
  ...span(10, 6, 7, 'o'),
  ...span(11, 7, 8, 'o'),
];

// --- Pokusa (latający kusiciel) — 16 x 10 px --------------------------------
const TEMPT_W = 16;
function temptFrame(wingUp: boolean): Cells {
  const wing = wingUp ? 2 : 4;
  return mirrored(
    [
      ...span(2, 0, 1, 'P'),
      ...span(wing, 0, 2, 'p'),
      ...span(3, 3, 5, 'p'),
      ...span(4, 3, 7, 'p'),
      [5, 5, 'y'],
      [5, 5, 'y'],
      ...span(5, 4, 7, 'p'),
      [6, 5, 'o'],
      ...span(6, 4, 7, 'P'),
      ...span(7, 5, 7, 'P'),
    ],
    TEMPT_W,
  );
}
const TEMPT_A = temptFrame(true);
const TEMPT_B = temptFrame(false);

// --- Boss: karykatura polityka w garniturze — 16 x 20 px --------------------
const BOSS_W = 16;
const BOSS_BODY: Cells = mirrored(
  [
    ...span(0, 7, 7, 'h'),
    ...span(1, 6, 7, 'h'),
    ...span(2, 6, 7, 's'),
    [5, 2, 'o'],
    ...span(3, 6, 7, 's'),
    [5, 3, 'l'],
    ...span(4, 6, 7, 's'),
    [5, 4, 'o'],
    ...span(5, 5, 7, 's'),
    [4, 5, 'o'],
    ...span(6, 5, 7, 's'),
    [4, 6, 'o'],
    ...span(7, 5, 7, 'n'),
    [4, 7, 'o'],
    ...span(8, 4, 7, 'n'),
    [3, 8, 'o'],
    ...span(9, 4, 6, 'n'),
    [7, 9, 't'],
    [3, 9, 'o'],
    ...span(10, 3, 6, 'n'),
    [7, 10, 't'],
    [2, 10, 'o'],
    ...span(11, 3, 6, 'n'),
    [7, 11, 't'],
    [2, 11, 'o'],
    ...span(12, 3, 6, 'n'),
    [7, 12, 't'],
    [2, 12, 'o'],
    ...span(13, 2, 7, 'n'),
    [1, 13, 'o'],
    ...span(14, 2, 7, 'n'),
    [1, 14, 'o'],
    ...span(15, 1, 7, 'n'),
    [0, 15, 'o'],
    ...span(16, 1, 7, 'n'),
    [0, 16, 'o'],
    ...span(17, 1, 7, 'n'),
    [0, 17, 'o'],
  ],
  BOSS_W,
);
const BOSS_LEGS: Cells = mirrored([...span(18, 3, 4, 'o'), ...span(19, 3, 4, 'o')], BOSS_W);

function drawCells(
  ctx: CanvasRenderingContext2D,
  cells: Cells,
  x: number,
  y: number,
  px: number,
  flip: boolean,
  width: number,
): void {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  if (flip) {
    ctx.scale(-1, 1);
    ctx.translate(-width * px, 0);
  }
  for (const [c, r, col] of cells) {
    ctx.fillStyle = PAL[col] ?? col;
    ctx.fillRect(c * px, r * px, px, px);
  }
  ctx.restore();
}

const LEVEL_NAMES = ['Plac Świętego Piotra', 'Kościół', 'Watykan', 'Podziemia Watykanu'];

@Component({
  selector: 'app-super-vatican-bros',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './super-vatican-bros.html',
  styleUrl: './super-vatican-bros.scss',
})
export class SuperVaticanBros implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('musicFrame') private musicFrameRef!: ElementRef<HTMLIFrameElement>;

  private readonly sanitizer = inject(DomSanitizer);

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'levelComplete' | 'win'>(
    'start',
  );
  protected readonly score = signal(0);
  protected readonly lives = signal(3);
  protected readonly odpusty = signal(0);
  protected readonly musicOn = signal(true);
  protected readonly big = signal(false);
  protected readonly hasPastoral = signal(false);
  protected readonly currentLevel = signal(1);
  protected readonly levelNames = LEVEL_NAMES;

  protected readonly musicLink = `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`;
  protected readonly musicEmbedUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    `https://www.youtube.com/embed/${YOUTUBE_VIDEO_ID}?enablejsapi=1&playlist=${YOUTUBE_VIDEO_ID}&loop=1&controls=0&rel=0`,
  );

  private ctx!: CanvasRenderingContext2D;
  private audioCtx?: AudioContext;
  private readonly keys = new Set<string>();
  private readonly controlKeys = new Set([
    'arrowleft',
    'arrowright',
    'arrowup',
    ' ',
    'a',
    'd',
    'w',
    'x',
  ]);

  private solids = new Map<string, Solid>();
  private coins: Coin[] = [];
  private enemies: Enemy[] = [];
  private floatTexts: FloatText[] = [];
  private projectiles: Projectile[] = [];
  private powerUps: PowerUp[] = [];
  private bossProjectiles: Projectile[] = [];
  private boss: Boss | null = null;
  private shootCooldown = 0;
  private theme: Theme = 'plaza';
  private flagCol: number | null = 96;
  private bossArenaStartCol: number | null = null;
  private levelCols = 100;
  private levelWidthPx = this.levelCols * TILE;
  private checkpoint = { x: TILE * 2, y: (GROUND_ROW - 2) * TILE };

  private player: Entity = { x: 0, y: 0, vx: 0, vy: 0, w: SMALL_W, h: SMALL_H, grounded: false };
  private facingLeft = false;
  private walkAnim = 0;
  private invuln = 0;
  private haloTime = 0;
  private cameraX = 0;
  private rafId = 0;
  private lastTimestamp = 0;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    this.buildLevel(1);
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (this.controlKeys.has(key)) {
      event.preventDefault();
      this.keys.add(key);
    }
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.key.toLowerCase());
  }

  protected startGame(): void {
    this.currentLevel.set(1);
    this.buildLevel(1);
    this.score.set(0);
    this.lives.set(3);
    this.odpusty.set(0);
    this.big.set(false);
    this.hasPastoral.set(false);
    this.projectiles = [];
    this.shootCooldown = 0;
    this.haloTime = 0;
    this.invuln = 0;
    this.respawnPlayer(true);
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();

    if (this.musicOn()) this.sendMusicCommand('playVideo');

    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  protected nextLevel(): void {
    this.currentLevel.update((v) => v + 1);
    this.buildLevel(this.currentLevel());
    this.respawnPlayer(false);
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();

    if (this.musicOn()) this.sendMusicCommand('playVideo');

    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  protected toggleMusic(): void {
    this.musicOn.update((v) => !v);
    this.sendMusicCommand(this.musicOn() ? 'playVideo' : 'pauseVideo');
  }

  private sendMusicCommand(func: 'playVideo' | 'pauseVideo'): void {
    const frame = this.musicFrameRef?.nativeElement;
    frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
  }

  // ------------------------------------------------------------- poziom ---

  private setSolid(col: number, row: number, type: TileType, content: BlockContent = null): void {
    this.solids.set(`${col},${row}`, { col, row, type, content });
  }

  private fillGround(cols: number, gaps: [number, number][]): void {
    const isGap = (col: number) => gaps.some(([a, b]) => col >= a && col <= b);
    for (let col = 0; col < cols; col++) {
      if (isGap(col)) continue;
      this.setSolid(col, GROUND_ROW, 'ground');
      this.setSolid(col, GROUND_ROW + 1, 'ground');
    }
  }

  private addColumns(specs: [number, number][]): void {
    for (const [col, h] of specs) {
      for (let i = 0; i < h; i++) this.setSolid(col, GROUND_ROW - 1 - i, 'column');
    }
  }

  private addFlag(col: number): void {
    // rosnące schodki tuż przed flagą — każdy stopień tylko o 1 kratkę wyżej,
    // żeby dało się je pokonać krok po kroku (flaga stoi osobno, na czystej ziemi)
    this.setSolid(col - 3, GROUND_ROW - 1, 'block');
    this.setSolid(col - 2, GROUND_ROW - 1, 'block');
    this.setSolid(col - 2, GROUND_ROW - 2, 'block');
    this.setSolid(col - 1, GROUND_ROW - 1, 'block');
    this.setSolid(col - 1, GROUND_ROW - 2, 'block');
    this.setSolid(col - 1, GROUND_ROW - 3, 'block');
    for (let row = 2; row <= GROUND_ROW - 1; row++) this.setSolid(col, row, 'flag');
    this.flagCol = col;
  }

  private makeImp(minCol: number, maxCol: number): Enemy {
    const groundY = GROUND_ROW * TILE;
    return {
      kind: 'imp',
      x: minCol * TILE,
      y: groundY - 24,
      w: 24,
      h: 24,
      vx: 0.05,
      minX: minCol * TILE,
      maxX: maxCol * TILE,
      baseY: groundY - 24,
      alive: true,
      squashTimer: 0,
      anim: 0,
    };
  }

  private makeTemptation(minCol: number, maxCol: number, row: number): Enemy {
    return {
      kind: 'temptation',
      x: minCol * TILE,
      y: row * TILE,
      w: 28,
      h: 20,
      vx: 0.06,
      minX: minCol * TILE,
      maxX: maxCol * TILE,
      baseY: row * TILE,
      alive: true,
      squashTimer: 0,
      anim: Math.random() * 10,
    };
  }

  private scatterCoins(cols: number[], row: number): void {
    for (const col of cols) this.coins.push({ col, row, taken: false, bob: Math.random() * 10 });
  }

  private buildLevel(level: number): void {
    this.solids.clear();
    this.coins = [];
    this.enemies = [];
    this.floatTexts = [];
    this.powerUps = [];
    this.projectiles = [];
    this.bossProjectiles = [];
    this.boss = null;
    this.flagCol = null;
    this.bossArenaStartCol = null;

    if (level === 1) this.buildLevel1();
    else if (level === 2) this.buildLevel2();
    else if (level === 3) this.buildLevel3();
    else this.buildLevel4();

    this.levelWidthPx = this.levelCols * TILE;
    this.checkpoint = { x: 2 * TILE, y: (GROUND_ROW - 2) * TILE };
  }

  private buildLevel1(): void {
    this.theme = 'plaza';
    this.levelCols = 100;
    const gaps: [number, number][] = [
      [16, 18],
      [46, 48],
      [74, 76],
    ];
    this.fillGround(this.levelCols, gaps);

    for (let col = 8; col <= 11; col++) this.setSolid(col, 9, 'block');
    this.scatterCoins([8, 9, 10, 11], 8);

    this.setSolid(14, 9, 'confession', 'kremowka');
    this.setSolid(20, 9, 'confession', 'pastoral');
    this.setSolid(30, 9, 'confession', 'odpust');
    this.setSolid(31, 9, 'confession', 'halo');
    this.setSolid(32, 9, 'confession', 'odpust');
    this.setSolid(58, 9, 'confession', 'kremowka');

    this.addColumns([[22, 2], [40, 2], [62, 2], [85, 1]]);
    this.addFlag(96);

    for (const [a, b] of gaps) {
      const cols: number[] = [];
      for (let c = a; c <= b; c++) cols.push(c);
      this.scatterCoins(cols, 9);
    }
    this.scatterCoins([92, 93, 94, 95], 9);
    this.scatterCoins([1, 2, 55, 56, 57], 11);

    this.enemies.push(
      this.makeImp(3, 7),
      this.makeTemptation(10, 14, 7),
      this.makeImp(24, 28),
      this.makeImp(36, 39),
      this.makeTemptation(41, 45, 7),
      this.makeImp(55, 59),
      this.makeTemptation(66, 70, 6),
      this.makeImp(80, 84),
    );
  }

  private buildLevel2(): void {
    this.theme = 'church';
    this.levelCols = 84;
    const gaps: [number, number][] = [
      [20, 21],
      [52, 54],
    ];
    this.fillGround(this.levelCols, gaps);

    for (let col = 6; col <= 9; col++) this.setSolid(col, 9, 'block');
    this.scatterCoins([6, 7, 8, 9], 8);

    this.setSolid(12, 9, 'confession', 'kremowka');
    this.setSolid(25, 9, 'confession', 'halo');
    this.setSolid(38, 9, 'confession', 'odpust');
    this.setSolid(39, 9, 'confession', 'pastoral');
    this.setSolid(40, 9, 'confession', 'odpust');

    this.addColumns([[10, 2], [30, 2], [45, 2], [65, 1]]);
    this.addFlag(80);

    this.scatterCoins([20, 21], 9);
    this.scatterCoins([52, 53, 54], 9);
    this.scatterCoins([76, 77, 78, 79], 9);
    this.scatterCoins([1, 2, 58, 59], 11);

    this.enemies.push(
      this.makeImp(3, 7),
      this.makeTemptation(14, 18, 7),
      this.makeImp(28, 32),
      this.makeImp(42, 46),
      this.makeTemptation(48, 52, 7),
      this.makeImp(58, 62),
      this.makeImp(66, 70),
      this.makeTemptation(72, 76, 6),
    );
  }

  private buildLevel3(): void {
    this.theme = 'vatican';
    this.levelCols = 92;
    const gaps: [number, number][] = [
      [14, 16],
      [40, 42],
      [64, 66],
      [80, 82],
    ];
    this.fillGround(this.levelCols, gaps);

    for (let col = 4; col <= 7; col++) this.setSolid(col, 9, 'block');
    this.scatterCoins([4, 5, 6, 7], 8);

    this.setSolid(9, 9, 'confession', 'pastoral');
    this.setSolid(20, 9, 'confession', 'kremowka');
    this.setSolid(30, 9, 'confession', 'odpust');
    this.setSolid(31, 9, 'confession', 'halo');
    this.setSolid(32, 9, 'confession', 'odpust');
    this.setSolid(58, 9, 'confession', 'kremowka');
    this.setSolid(76, 9, 'confession', 'halo');

    this.addColumns([[10, 2], [24, 2], [36, 2], [50, 2], [70, 2], [86, 1]]);
    this.addFlag(88);

    for (const [a, b] of gaps) {
      const cols: number[] = [];
      for (let c = a; c <= b; c++) cols.push(c);
      this.scatterCoins(cols, 9);
    }
    this.scatterCoins([1, 2, 55, 56], 11);

    this.enemies.push(
      this.makeImp(2, 6),
      this.makeTemptation(9, 13, 7),
      this.makeImp(22, 24),
      this.makeTemptation(26, 30, 6),
      this.makeImp(34, 38),
      this.makeImp(46, 50),
      this.makeTemptation(52, 56, 7),
      this.makeImp(68, 72),
      this.makeTemptation(73, 77, 6),
      this.makeImp(84, 87),
    );
  }

  private buildLevel4(): void {
    this.theme = 'crypt';
    this.levelCols = 56;
    const gaps: [number, number][] = [[18, 19]];
    this.fillGround(this.levelCols, gaps);

    this.setSolid(10, 9, 'confession', 'kremowka');
    this.setSolid(25, 9, 'confession', 'pastoral');
    this.setSolid(35, 9, 'confession', 'halo');

    this.scatterCoins([4, 5, 22, 23, 30, 31], 10);

    this.enemies.push(
      this.makeImp(4, 8),
      this.makeTemptation(12, 16, 7),
      this.makeImp(28, 32),
      this.makeTemptation(38, 42, 6),
    );

    this.bossArenaStartCol = 44;
  }

  private respawnPlayer(resetPowers: boolean): void {
    if (resetPowers) {
      this.big.set(false);
      this.hasPastoral.set(false);
    }
    this.projectiles = [];
    const w = this.big() ? BIG_W : SMALL_W;
    const h = this.big() ? BIG_H : SMALL_H;
    this.player = { x: this.checkpoint.x, y: this.checkpoint.y, vx: 0, vy: 0, w, h, grounded: false };
    this.invuln = 1200;
    this.cameraX = Math.max(0, this.player.x - VIEW_W / 3);
  }

  // ------------------------------------------------------------- pętla ----

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 40);
    this.lastTimestamp = timestamp;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private update(dt: number): void {
    this.updatePlayer(dt);
    this.updateEnemies(dt);
    this.updateCoinsAndBlocks(dt);
    this.updatePowerUps(dt);
    this.updateProjectiles(dt);
    this.updateBoss(dt);
    this.updateBossProjectiles(dt);
    this.checkEnemyCollisions();
    this.checkBossCollision();
    this.checkFlag();

    if (this.invuln > 0) this.invuln -= dt;
    if (this.haloTime > 0) this.haloTime -= dt;
    if (this.shootCooldown > 0) this.shootCooldown -= dt;

    this.floatTexts = this.floatTexts.filter((f) => {
      f.life -= dt;
      f.y -= dt * 0.03;
      return f.life > 0;
    });

    this.cameraX = Math.max(
      0,
      Math.min(this.levelWidthPx - VIEW_W, this.player.x - VIEW_W / 3),
    );

    if (this.player.y > VIEW_H + 200) {
      this.loseLife();
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    const left = this.keys.has('arrowleft') || this.keys.has('a');
    const right = this.keys.has('arrowright') || this.keys.has('d');
    const jump = this.keys.has('arrowup') || this.keys.has('w') || this.keys.has(' ');

    p.vx = 0;
    if (left) {
      p.vx = -MOVE_SPEED;
      this.facingLeft = true;
    }
    if (right) {
      p.vx = MOVE_SPEED;
      this.facingLeft = false;
    }

    if (jump && p.grounded) {
      p.vy = JUMP_VELOCITY;
      p.grounded = false;
      this.beep(520, 0.09, 'square');
    }

    if (this.keys.has('x') && this.hasPastoral() && this.shootCooldown <= 0) {
      this.shootPastoral();
      this.shootCooldown = 380;
    }

    p.vy = Math.min(p.vy + GRAVITY * dt, MAX_FALL);

    if (p.vx !== 0) this.walkAnim += dt;

    // pozioma
    p.x += p.vx * dt;
    p.x = Math.max(0, Math.min(this.levelWidthPx - p.w, p.x));
    this.resolveAxis(p, 'x');

    // pionowa
    p.grounded = false;
    p.y += p.vy * dt;
    this.resolveAxis(p, 'y');
  }

  private resolveAxis(e: Entity, axis: 'x' | 'y'): void {
    const c0 = Math.floor(e.x / TILE);
    const c1 = Math.floor((e.x + e.w) / TILE);
    const r0 = Math.floor(e.y / TILE);
    const r1 = Math.floor((e.y + e.h) / TILE);

    for (let col = c0; col <= c1; col++) {
      for (let row = r0; row <= r1; row++) {
        const solid = this.solids.get(`${col},${row}`);
        if (!solid || solid.type === 'flag') continue;
        if ((solid.type === 'confession' || solid.type === 'block') && solid.used) continue;

        const tileX = col * TILE;
        const tileY = row * TILE;
        const overlap =
          e.x < tileX + TILE && e.x + e.w > tileX && e.y < tileY + TILE && e.y + e.h > tileY;
        if (!overlap) continue;

        if (axis === 'x') {
          if (e.vx > 0) e.x = tileX - e.w;
          else if (e.vx < 0) e.x = tileX + TILE;
          e.vx = 0;
        } else {
          if (e.vy > 0) {
            e.y = tileY - e.h;
            e.vy = 0;
            e.grounded = true;
          } else if (e.vy < 0) {
            e.y = tileY + TILE;
            e.vy = 0;
            if ((solid.type === 'block' || solid.type === 'confession') && e === (this.player as Entity)) {
              this.hitBlock(solid);
            }
          }
        }
      }
    }
  }

  private hitBlock(solid: Solid): void {
    if (solid.type === 'block' && !solid.content) return;
    solid.bump = 140;
    if (solid.used) return;
    solid.used = true;
    if (solid.content === 'odpust') {
      this.odpusty.update((v) => v + 1);
      this.score.update((v) => v + 50);
      this.spawnFloat(solid.col * TILE, solid.row * TILE, '+50', '#f4cd3c');
      this.beep(880, 0.1, 'square');
    } else if (solid.content === 'halo' || solid.content === 'kremowka' || solid.content === 'pastoral') {
      this.spawnPowerUp(solid.col, solid.row, solid.content);
      this.beep(500, 0.09, 'square');
    }
  }

  private spawnPowerUp(col: number, row: number, kind: PowerKind): void {
    const w = 22;
    const h = 22;
    this.powerUps.push({
      kind,
      x: col * TILE + (TILE - w) / 2,
      y: row * TILE,
      vx: 0,
      vy: 0,
      w,
      h,
      grounded: false,
      emerging: true,
      emergeTimer: 260,
      baseRow: row,
    });
  }

  private updatePowerUps(dt: number): void {
    for (const pu of this.powerUps) {
      if (pu.emerging) {
        pu.emergeTimer -= dt;
        const progress = 1 - Math.max(0, pu.emergeTimer) / 260;
        pu.y = pu.baseRow * TILE - pu.h * progress;
        if (pu.emergeTimer <= 0) {
          pu.emerging = false;
          pu.y = pu.baseRow * TILE - pu.h;
          if (pu.kind === 'kremowka') pu.vx = 0.09;
          else if (pu.kind === 'halo') {
            pu.vx = 0.13;
            pu.vy = -0.5;
          }
        }
        continue;
      }

      pu.vy = Math.min(pu.vy + GRAVITY * dt, MAX_FALL);

      const prevVx = pu.vx;
      pu.x += pu.vx * dt;
      this.resolveAxis(pu, 'x');
      if (pu.vx === 0 && prevVx !== 0) pu.vx = -prevVx;

      const wasGrounded = pu.grounded;
      pu.grounded = false;
      pu.y += pu.vy * dt;
      this.resolveAxis(pu, 'y');
      if (pu.grounded && !wasGrounded && pu.kind === 'halo') {
        pu.vy = -0.5;
      }

      if (pu.y > VIEW_H + 300) pu.dead = true;
    }

    this.powerUps = this.powerUps.filter((pu) => !pu.dead);

    const p = this.player;
    this.powerUps = this.powerUps.filter((pu) => {
      if (pu.emerging) return true;
      const overlap = p.x < pu.x + pu.w && p.x + p.w > pu.x && p.y < pu.y + pu.h && p.y + p.h > pu.y;
      if (overlap) {
        this.collectPowerUp(pu);
        return false;
      }
      return true;
    });
  }

  private collectPowerUp(pu: PowerUp): void {
    if (pu.kind === 'kremowka') {
      this.growPlayer();
      this.spawnFloat(pu.x, pu.y, 'KREMÓWKA!', '#ffc9e6');
      this.beep(700, 0.16, 'square');
    } else if (pu.kind === 'halo') {
      this.haloTime = 7000;
      this.spawnFloat(pu.x, pu.y, 'AUREOLA!', '#fff7d6');
      this.beep(660, 0.18, 'triangle');
    } else {
      this.grantPastoral(pu.x, pu.y);
    }
  }

  private growPlayer(): void {
    if (this.big()) {
      this.lives.update((v) => v + 1);
      this.score.update((v) => v + 300);
      this.spawnFloat(this.player.x, this.player.y - 10, '+1 ŻYCIE', '#ff9ecf');
      return;
    }
    this.big.set(true);
    this.score.update((v) => v + 200);
    const bottom = this.player.y + this.player.h;
    this.player.w = BIG_W;
    this.player.h = BIG_H;
    this.player.y = bottom - BIG_H;
  }

  private grantPastoral(x: number, y: number): void {
    if (!this.big()) {
      this.big.set(true);
      const bottom = this.player.y + this.player.h;
      this.player.w = BIG_W;
      this.player.h = BIG_H;
      this.player.y = bottom - BIG_H;
    }
    if (this.hasPastoral()) {
      this.lives.update((v) => v + 1);
      this.score.update((v) => v + 300);
      this.spawnFloat(x, y, '+1 ŻYCIE', '#ff9ecf');
    } else {
      this.hasPastoral.set(true);
      this.score.update((v) => v + 250);
      this.spawnFloat(x, y, 'PASTORAŁ!', '#bfe8ff');
    }
    this.beep(900, 0.2, 'triangle');
  }

  private shootPastoral(): void {
    const dir = this.facingLeft ? -1 : 1;
    const x = this.facingLeft ? this.player.x - 4 : this.player.x + this.player.w + 4;
    const y = this.player.y + this.player.h * 0.6;
    this.projectiles.push({ x, y, vx: 0.58 * dir, life: 900 });
    this.beep(1180, 0.09, 'square');
  }

  private updateProjectiles(dt: number): void {
    for (const pr of this.projectiles) {
      pr.x += pr.vx * dt;
      pr.life -= dt;
      const col = Math.floor(pr.x / TILE);
      const row = Math.floor(pr.y / TILE);
      const tile = this.solids.get(`${col},${row}`);
      if (tile && tile.type !== 'flag' && !tile.used) {
        pr.life = 0;
        continue;
      }
      for (const en of this.enemies) {
        if (!en.alive) continue;
        const hit =
          pr.x < en.x + en.w && pr.x + 6 > en.x && pr.y - 10 < en.y + en.h && pr.y + 10 > en.y;
        if (hit) {
          this.defeatEnemy(en, false);
          pr.life = 0;
          break;
        }
      }
      if (pr.life > 0 && this.boss && this.boss.alive && !this.boss.defeated && this.boss.invuln <= 0) {
        const b = this.boss;
        const hitBoss = pr.x < b.x + b.w && pr.x + 6 > b.x && pr.y - 10 < b.y + b.h && pr.y + 10 > b.y;
        if (hitBoss) {
          this.damageBoss();
          pr.life = 0;
        }
      }
    }
    this.projectiles = this.projectiles.filter((pr) => pr.life > 0);
  }

  private shrinkPlayer(): void {
    this.big.set(false);
    const bottom = this.player.y + this.player.h;
    this.player.w = SMALL_W;
    this.player.h = SMALL_H;
    this.player.y = bottom - SMALL_H;
    this.invuln = 1500;
    this.beep(300, 0.25, 'square');
    this.spawnFloat(this.player.x, this.player.y - 10, 'AJ!', '#ff6b6b');
  }

  private updateEnemies(dt: number): void {
    for (const en of this.enemies) {
      if (!en.alive) continue;
      en.anim += dt;
      if (en.kind === 'imp') {
        en.x += en.vx * dt;
        if (en.x < en.minX) {
          en.x = en.minX;
          en.vx = Math.abs(en.vx);
        } else if (en.x + en.w > en.maxX) {
          en.x = en.maxX - en.w;
          en.vx = -Math.abs(en.vx);
        }
      } else {
        en.x += en.vx * dt;
        if (en.x < en.minX) {
          en.x = en.minX;
          en.vx = Math.abs(en.vx);
        } else if (en.x + en.w > en.maxX) {
          en.x = en.maxX - en.w;
          en.vx = -Math.abs(en.vx);
        }
        en.y = en.baseY + Math.sin(en.anim * 0.004) * 18;
      }
    }
    this.enemies = this.enemies.filter((en) => en.alive || en.squashTimer > -400);
    for (const en of this.enemies) {
      if (!en.alive) en.squashTimer -= dt;
    }
  }

  private updateCoinsAndBlocks(dt: number): void {
    for (const c of this.coins) {
      c.bob += dt * 0.006;
      if (c.taken) continue;
      const cx = c.col * TILE + TILE / 2;
      const cy = c.row * TILE + TILE / 2 + Math.sin(c.bob) * 4;
      const p = this.player;
      const px = p.x + p.w / 2;
      const py = p.y + p.h / 2;
      if (Math.hypot(cx - px, cy - py) < 22) {
        c.taken = true;
        this.odpusty.update((v) => v + 1);
        this.score.update((v) => v + 10);
        this.beep(988, 0.07, 'square');
      }
    }
    for (const s of this.solids.values()) {
      if (s.bump && s.bump > 0) s.bump -= dt;
    }
  }

  private checkEnemyCollisions(): void {
    if (this.invuln > 0) return;
    const p = this.player;
    for (const en of this.enemies) {
      if (!en.alive) continue;
      const overlap =
        p.x < en.x + en.w && p.x + p.w > en.x && p.y < en.y + en.h && p.y + p.h > en.y;
      if (!overlap) continue;

      const stomping = p.vy > 0 && p.y + p.h - en.h * 0.6 < en.y;

      if (this.haloTime > 0 || (stomping && en.kind !== 'temptation')) {
        this.defeatEnemy(en, stomping);
      } else if (stomping && en.kind === 'temptation') {
        this.defeatEnemy(en, true);
      } else {
        this.hurtPlayer();
      }
    }
  }

  private defeatEnemy(en: Enemy, bounce: boolean): void {
    en.alive = false;
    en.squashTimer = 260;
    this.player.vy = bounce ? -0.42 : this.player.vy;
    this.score.update((v) => v + (en.kind === 'temptation' ? 200 : 100));
    this.spawnFloat(en.x, en.y, en.kind === 'temptation' ? '+200' : '+100', '#ff6b6b');
    this.beep(220, 0.12, 'sawtooth');
  }

  private hurtPlayer(): void {
    if (this.hasPastoral()) {
      this.hasPastoral.set(false);
      this.invuln = 1500;
      this.beep(260, 0.25, 'square');
      this.spawnFloat(this.player.x, this.player.y - 10, 'AJ!', '#ff6b6b');
      return;
    }
    if (this.big()) {
      this.shrinkPlayer();
      return;
    }
    this.loseLife();
  }

  private loseLife(): void {
    if (this.invuln > 0 && this.player.y < VIEW_H) return;
    this.lives.update((v) => v - 1);
    this.beep(140, 0.3, 'sawtooth');
    if (this.lives() <= 0) {
      this.endGame('over');
      return;
    }
    this.respawnPlayer(false);
  }

  private checkFlag(): void {
    const p = this.player;
    if (this.flagCol !== null && p.x + p.w > this.flagCol * TILE) {
      this.completeLevel();
      return;
    }
    if (this.bossArenaStartCol !== null && !this.boss && p.x >= this.bossArenaStartCol * TILE) {
      this.spawnBoss();
    }
  }

  private completeLevel(): void {
    this.score.update((v) => v + Math.max(0, this.lives()) * 300 + 500);
    this.gameState.set('levelComplete');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    this.beep(784, 0.35, 'triangle');
  }

  // -------------------------------------------------------------- boss ----

  private spawnBoss(): void {
    const startCol = this.bossArenaStartCol!;
    this.boss = {
      x: (startCol + 8) * TILE,
      y: GROUND_ROW * TILE - 52,
      w: 40,
      h: 52,
      vx: 0.06,
      minX: (startCol + 2) * TILE,
      maxX: (this.levelCols - 3) * TILE,
      hp: 5,
      maxHp: 5,
      invuln: 0,
      attackCooldown: 1800,
      alive: true,
      anim: 0,
      defeated: false,
      defeatTimer: 0,
    };
    this.bossProjectiles = [];
    this.beep(150, 0.4, 'sawtooth');
  }

  private updateBoss(dt: number): void {
    const boss = this.boss;
    if (!boss || !boss.alive) return;
    boss.anim += dt;

    if (boss.defeated) {
      boss.defeatTimer -= dt;
      if (boss.defeatTimer <= 0) {
        boss.alive = false;
        this.winFinal();
      }
      return;
    }

    boss.x += boss.vx * dt;
    if (boss.x < boss.minX) {
      boss.x = boss.minX;
      boss.vx = Math.abs(boss.vx);
    } else if (boss.x + boss.w > boss.maxX) {
      boss.x = boss.maxX - boss.w;
      boss.vx = -Math.abs(boss.vx);
    }

    if (boss.invuln > 0) boss.invuln -= dt;

    boss.attackCooldown -= dt;
    if (boss.attackCooldown <= 0) {
      boss.attackCooldown = 1700 + Math.random() * 500;
      const dir = this.player.x < boss.x ? -1 : 1;
      this.bossProjectiles.push({ x: boss.x + boss.w / 2, y: boss.y + boss.h * 0.4, vx: 0.3 * dir, life: 2200 });
      this.beep(200, 0.15, 'sawtooth');
    }
  }

  private updateBossProjectiles(dt: number): void {
    for (const pr of this.bossProjectiles) {
      pr.x += pr.vx * dt;
      pr.life -= dt;
    }
    this.bossProjectiles = this.bossProjectiles.filter((pr) => pr.life > 0);

    if (this.invuln > 0) return;
    const p = this.player;
    for (const pr of this.bossProjectiles) {
      const hit = pr.x < p.x + p.w && pr.x + 10 > p.x && pr.y < p.y + p.h && pr.y + 10 > p.y;
      if (hit) {
        pr.life = 0;
        this.hurtPlayer();
      }
    }
    this.bossProjectiles = this.bossProjectiles.filter((pr) => pr.life > 0);
  }

  private checkBossCollision(): void {
    const boss = this.boss;
    if (!boss || !boss.alive || boss.defeated) return;
    const p = this.player;
    const overlap = p.x < boss.x + boss.w && p.x + p.w > boss.x && p.y < boss.y + boss.h && p.y + p.h > boss.y;
    if (!overlap) return;

    const stomping = p.vy > 0 && p.y + p.h - boss.h * 0.5 < boss.y;

    if (stomping && boss.invuln <= 0) {
      this.damageBoss();
      this.player.vy = -0.45;
    } else if (!stomping && this.invuln <= 0) {
      this.hurtPlayer();
    }
  }

  private damageBoss(): void {
    const boss = this.boss;
    if (!boss) return;
    boss.hp -= 1;
    boss.invuln = 700;
    this.score.update((v) => v + 150);
    this.spawnFloat(boss.x + boss.w / 2, boss.y - 10, 'AJ!', '#ff6b6b');
    this.beep(180, 0.15, 'sawtooth');
    if (boss.hp <= 0) {
      boss.defeated = true;
      boss.defeatTimer = 1200;
      this.score.update((v) => v + 2000);
      this.spawnFloat(boss.x + boss.w / 2, boss.y - 24, 'HABEMUS ZWYCIĘSTWO!', '#ffe27a');
    }
  }

  private winFinal(): void {
    this.score.update((v) => v + Math.max(0, this.lives()) * 500 + 1000);
    this.gameState.set('win');
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    this.beep(784, 0.5, 'triangle');
  }

  private endGame(state: 'over' | 'win'): void {
    this.gameState.set(state);
    cancelAnimationFrame(this.rafId);
    this.sendMusicCommand('pauseVideo');
    this.beep(state === 'win' ? 784 : 110, 0.5, state === 'win' ? 'triangle' : 'sawtooth');
  }

  private spawnFloat(x: number, y: number, text: string, color: string): void {
    this.floatTexts.push({ x, y, text, life: 700, color });
  }

  private beep(freq: number, dur: number, type: OscillatorType): void {
    try {
      this.audioCtx ??= new AudioContext();
      const ctx = this.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.value = 0.05;
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch {
      // audio niedostępne — gra działa dalej bez dźwięku
    }
  }

  // ----------------------------------------------------------- render -----

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.fillStyle = this.skyColor();
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    ctx.save();
    ctx.translate(-this.cameraX, 0);

    this.drawBackground();
    this.drawSolids();
    this.drawCoins();
    this.drawPowerUps();
    this.drawEnemies();
    this.drawBoss();
    this.drawProjectiles();
    this.drawBossProjectiles();
    this.drawPlayer();
    this.drawPastoral();
    this.drawFloatTexts();

    ctx.restore();

    this.drawBossBar();
  }

  private skyColor(): string {
    switch (this.theme) {
      case 'church':
        return '#241a30';
      case 'vatican':
        return '#f7c873';
      case 'crypt':
        return '#100c0a';
      default:
        return '#5c94fc';
    }
  }

  private drawBackground(): void {
    const ctx = this.ctx;

    if (this.theme === 'plaza') {
      ctx.save();
      ctx.translate(-this.cameraX * 0.5, 0);
      ctx.fillStyle = '#9fb8e0';
      for (let i = 0; i < 6; i++) {
        const x = 150 + i * 700;
        ctx.fillRect(x, 300, 140, 120);
        ctx.beginPath();
        ctx.arc(x + 70, 300, 70, Math.PI, 0);
        ctx.fill();
        ctx.fillRect(x + 60, 230, 20, 40);
      }
      ctx.restore();

      ctx.save();
      ctx.translate(-this.cameraX * 0.7, 0);
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 14; i++) {
        const x = 80 + i * 260;
        const y = 60 + (i % 3) * 30;
        ctx.fillRect(x, y, 32, 12);
        ctx.fillRect(x + 8, y - 8, 24, 12);
        ctx.fillRect(x + 20, y, 20, 12);
      }
      ctx.restore();
    } else if (this.theme === 'church') {
      ctx.save();
      ctx.translate(-this.cameraX * 0.6, 0);
      const panelColors = ['#4d6fb3', '#c6485a', '#e0b34a', '#4d9b6f'];
      for (let i = 0; i < 16; i++) {
        const x = 60 + i * 180;
        ctx.fillStyle = 'rgba(20,12,30,0.6)';
        ctx.fillRect(x - 4, 40, 68, 220);
        ctx.beginPath();
        ctx.arc(x + 30, 40, 34, Math.PI, 0);
        ctx.fill();
        for (let row = 0; row < 5; row++) {
          ctx.fillStyle = panelColors[(row + i) % panelColors.length];
          ctx.globalAlpha = 0.55;
          ctx.fillRect(x + 4, 20 + row * 44, 52, 36);
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    } else if (this.theme === 'vatican') {
      ctx.save();
      ctx.translate(-this.cameraX * 0.5, 0);
      ctx.fillStyle = '#e8d3a0';
      for (let i = 0; i < 6; i++) {
        const x = 100 + i * 620;
        ctx.fillRect(x, 260, 220, 160);
        ctx.fillStyle = '#d8c090';
        for (let c = 0; c < 7; c++) ctx.fillRect(x + 10 + c * 30, 260, 10, 160);
        ctx.fillStyle = '#e8d3a0';
      }
      ctx.fillStyle = '#e0cba0';
      for (let i = 0; i < 4; i++) {
        const x = 400 + i * 900;
        ctx.fillRect(x, 180, 14, 240);
        ctx.beginPath();
        ctx.moveTo(x - 6, 180);
        ctx.lineTo(x + 20, 180);
        ctx.lineTo(x + 7, 150);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(-this.cameraX * 0.6, 0);
      for (let i = 0; i < 20; i++) {
        const x = 70 + i * 160;
        const y = 120 + (i % 4) * 40;
        const glow = 0.4 + 0.3 * Math.sin(performance.now() * 0.003 + i);
        ctx.fillStyle = `rgba(255,140,40,${glow.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3a2a1c';
        ctx.fillRect(x - 3, y, 6, 26);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(0, 0, this.levelCols * TILE, VIEW_H);
      ctx.restore();
    }
  }

  private groundColors(): { base: string; stripe: string; edge: string } {
    switch (this.theme) {
      case 'church':
        return { base: '#6b4a2a', stripe: '#553a20', edge: '#3a2714' };
      case 'vatican':
        return { base: '#d9d2bd', stripe: '#c3baa0', edge: '#8f8672' };
      case 'crypt':
        return { base: '#4a4650', stripe: '#3a3640', edge: '#1c1a20' };
      default:
        return { base: '#c8722c', stripe: '#a85a20', edge: '#8a4a1a' };
    }
  }

  private columnColors(): { light: string; dark: string } {
    switch (this.theme) {
      case 'church':
        return { light: '#8a6a44', dark: '#6a4e30' };
      case 'vatican':
        return { light: '#f2ead2', dark: '#d8ceac' };
      case 'crypt':
        return { light: '#5a5560', dark: '#403c46' };
      default:
        return { light: '#e9e2c8', dark: '#cfc6a0' };
    }
  }

  private drawSolids(): void {
    const ctx = this.ctx;
    const startCol = Math.max(0, Math.floor(this.cameraX / TILE) - 1);
    const endCol = Math.min(this.levelCols, Math.ceil((this.cameraX + VIEW_W) / TILE) + 1);
    const ground = this.groundColors();
    const column = this.columnColors();

    for (const solid of this.solids.values()) {
      if (solid.col < startCol || solid.col > endCol) continue;
      const x = solid.col * TILE;
      const y = solid.row * TILE - (solid.bump && solid.bump > 0 ? Math.min(6, solid.bump / 24) : 0);

      if (solid.type === 'flag') {
        if (solid.row === 2) {
          ctx.fillStyle = '#f4cd3c';
          ctx.fillRect(x + 10, y - 6, 12, 12);
        }
        ctx.fillStyle = '#e8e2cf';
        ctx.fillRect(x + 13, y, 6, TILE);
        if (solid.row >= 3 && solid.row <= 6) {
          ctx.fillStyle = solid.row % 2 === 0 ? '#f4cd3c' : '#ffffff';
          ctx.fillRect(x + 19, y + 2, 16, TILE - 4);
        }
        continue;
      }

      if (solid.type === 'ground') {
        ctx.fillStyle = ground.base;
        ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = ground.stripe;
        for (let i = 0; i < TILE; i += 8) {
          ctx.fillRect(x, y + i, TILE, 2);
        }
        ctx.strokeStyle = ground.edge;
        ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
      } else if (solid.type === 'column') {
        ctx.fillStyle = column.light;
        ctx.fillRect(x + 4, y, TILE - 8, TILE);
        ctx.fillStyle = column.dark;
        ctx.fillRect(x, y, TILE, 6);
        ctx.fillRect(x + 4, y + TILE - 4, TILE - 8, 4);
      } else if (solid.type === 'block' || solid.type === 'confession') {
        const used = solid.used;
        ctx.fillStyle = used ? '#9c9c9c' : solid.type === 'confession' ? '#7a4a2c' : '#b8895a';
        ctx.fillRect(x, y, TILE, TILE);
        ctx.strokeStyle = '#3f2a18';
        ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
        if (!used) {
          ctx.fillStyle = '#f4cd3c';
          ctx.fillRect(x + TILE / 2 - 2, y + 6, 4, TILE - 12);
          ctx.fillRect(x + 6, y + TILE / 2 - 2, TILE - 12, 4);
        }
      }
    }
  }

  private drawCoins(): void {
    const ctx = this.ctx;
    for (const c of this.coins) {
      if (c.taken) continue;
      const x = c.col * TILE + TILE / 2;
      const y = c.row * TILE + TILE / 2 + Math.sin(c.bob) * 4;
      const width = Math.abs(Math.cos(c.bob * 1.3)) * 10 + 3;
      ctx.fillStyle = '#f4cd3c';
      ctx.fillRect(x - width / 2, y - 10, width, 20);
      ctx.fillStyle = '#a8791f';
      ctx.fillRect(x - width / 2, y - 2, width, 3);
    }
  }

  private drawPowerUps(): void {
    const ctx = this.ctx;
    for (const pu of this.powerUps) {
      ctx.save();
      ctx.translate(pu.x, pu.y);
      if (pu.kind === 'kremowka') {
        ctx.fillStyle = '#e8c48a';
        ctx.fillRect(0, pu.h * 0.55, pu.w, pu.h * 0.3);
        ctx.fillStyle = '#fff8e8';
        ctx.fillRect(0, pu.h * 0.25, pu.w, pu.h * 0.35);
        ctx.fillStyle = '#ffb6d9';
        ctx.fillRect(0, 0, pu.w, pu.h * 0.3);
        ctx.strokeStyle = 'rgba(120,80,30,0.4)';
        ctx.strokeRect(0, 0, pu.w, pu.h);
      } else if (pu.kind === 'halo') {
        const glow = 0.5 + 0.5 * Math.sin(performance.now() * 0.02);
        ctx.shadowColor = `hsl(${Math.floor(performance.now() / 4) % 360}, 90%, 60%)`;
        ctx.shadowBlur = 10 + glow * 6;
        ctx.strokeStyle = '#ffe27a';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(pu.w / 2, pu.h / 2, pu.w * 0.4, pu.h * 0.22, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,247,214,0.5)';
        ctx.beginPath();
        ctx.ellipse(pu.w / 2, pu.h / 2, pu.w * 0.28, pu.h * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = '#e8c34d';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(pu.w / 2, pu.h);
        ctx.lineTo(pu.w / 2, 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(pu.w / 2 - 5, 2, 5, Math.PI * 0.15, Math.PI * 1.7);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawEnemies(): void {
    const ctx = this.ctx;
    for (const en of this.enemies) {
      const squashed = !en.alive;
      if (squashed && en.squashTimer < -400) continue;

      ctx.save();
      const flip = en.vx < 0;
      if (en.kind === 'imp') {
        const legs = squashed ? [] : Math.sin(en.anim * 0.01) > 0 ? IMP_LEGS_A : IMP_LEGS_B;
        const scaleY = squashed ? 0.35 : 1;
        ctx.translate(en.x, en.y + (squashed ? en.h * 0.65 : 0));
        ctx.scale(1, scaleY);
        drawCells(ctx, [...IMP_BODY, ...legs], 0, 0, 2, flip, IMP_W);
      } else {
        const frame = Math.sin(en.anim * 0.012) > 0 ? TEMPT_A : TEMPT_B;
        ctx.translate(en.x, en.y);
        drawCells(ctx, frame, 0, 0, 1.8, flip, TEMPT_W);
      }
      ctx.restore();
    }
  }

  private drawBoss(): void {
    const boss = this.boss;
    if (!boss || !boss.alive) return;
    if (boss.invuln > 0 && Math.floor(boss.invuln / 80) % 2 === 0) return;

    const ctx = this.ctx;
    const px = boss.w / BOSS_W;
    const scaleY = boss.defeated ? 0.35 : 1;
    ctx.save();
    ctx.translate(boss.x, boss.y + (boss.defeated ? boss.h * 0.65 : 0));
    ctx.scale(1, scaleY);
    drawCells(ctx, [...BOSS_BODY, ...BOSS_LEGS], 0, 0, px, boss.vx < 0, BOSS_W);
    ctx.restore();
  }

  private drawBossBar(): void {
    const boss = this.boss;
    if (!boss || !boss.alive || boss.defeated) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText('J. KACZYŃSKI', VIEW_W / 2, 12);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(VIEW_W / 2 - 90, 16, 180, 14);
    ctx.fillStyle = '#e63950';
    const pct = Math.max(0, boss.hp / boss.maxHp);
    ctx.fillRect(VIEW_W / 2 - 86, 19, 172 * pct, 8);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.strokeRect(VIEW_W / 2 - 90, 16, 180, 14);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  private drawProjectiles(): void {
    const ctx = this.ctx;
    for (const pr of this.projectiles) {
      ctx.save();
      ctx.shadowColor = '#fff3b0';
      ctx.shadowBlur = 8;
      ctx.fillStyle = '#fff7d6';
      ctx.fillRect(pr.x - 3, pr.y - 3, 6, 6);
      ctx.fillStyle = '#ffe27a';
      ctx.fillRect(pr.x - 6, pr.y - 1, 12, 2);
      ctx.fillRect(pr.x - 1, pr.y - 6, 2, 12);
      ctx.restore();
    }
  }

  private drawBossProjectiles(): void {
    const ctx = this.ctx;
    for (const pr of this.bossProjectiles) {
      ctx.fillStyle = '#8a1f2b';
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3a0d12';
      ctx.stroke();
    }
  }

  private drawPastoral(): void {
    if (!this.hasPastoral()) return;
    const ctx = this.ctx;
    const p = this.player;
    const dir = this.facingLeft ? -1 : 1;
    const handX = this.facingLeft ? p.x - 3 : p.x + p.w + 3;
    const handY = p.y + p.h * 0.4;
    const staffTop = p.y - p.h * 0.12;

    ctx.save();
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(handX, staffTop);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(handX - dir * 5, staffTop, 6, Math.PI * 0.15, Math.PI * 1.7);
    ctx.stroke();

    if (this.shootCooldown > 260) {
      ctx.fillStyle = 'rgba(255, 247, 214, 0.9)';
      ctx.beginPath();
      ctx.arc(handX, staffTop, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPlayer(): void {
    const ctx = this.ctx;
    const p = this.player;
    if (this.invuln > 0 && Math.floor(this.invuln / 90) % 2 === 0) return;

    let legs: Cells = POPE_LEGS_STAND;
    if (!p.grounded) legs = POPE_LEGS_JUMP;
    else if (p.vx !== 0) legs = Math.floor(this.walkAnim / 110) % 2 === 0 ? POPE_LEGS_WALK_A : POPE_LEGS_WALK_B;

    ctx.save();
    if (this.haloTime > 0) {
      const glow = 0.5 + 0.5 * Math.sin(performance.now() * 0.02);
      ctx.shadowColor = `hsl(${Math.floor(performance.now() / 4) % 360}, 90%, 60%)`;
      ctx.shadowBlur = 12 + glow * 8;
    }
    const px = this.big() ? 2.7 : 2;
    const visualW = POPE_W * px;
    const visualH = 20 * px;
    ctx.translate(p.x + (p.w - visualW) / 2, p.y + p.h - visualH);
    drawCells(ctx, [...POPE_BODY, ...legs], 0, 0, px, this.facingLeft, POPE_W);
    ctx.restore();
  }

  private drawFloatTexts(): void {
    const ctx = this.ctx;
    ctx.font = '12px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    for (const f of this.floatTexts) {
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.textAlign = 'left';
  }
}
