import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { kremowkoidSfx } from '../../sfx';

interface Brick {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  color: string;
  points: number;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  stuck: boolean;
}

type DropKind = 'cake' | 'wide' | 'multi' | 'slow' | 'cross';

interface Drop {
  x: number;
  y: number;
  kind: DropKind;
  points: number;
}

interface ScorePop {
  x: number;
  y: number;
  age: number;
  text: string;
}

const W = 480;
const H = 640;

const PADDLE_Y = H - 58;
const PADDLE_H = 14;
const PADDLE_BASE_W = 92;
const PADDLE_WIDE_W = 148;
const PADDLE_NARROW_W = 58;
const PADDLE_KEY_SPEED = 0.62;

const BALL_R = 8;
const BASE_BALL_SPEED = 0.38;
const MAX_BALL_SPEED = 0.62;
const MAX_BALLS = 6;

const BRICK_COLS = 8;
const BRICK_W = 52;
const BRICK_H = 22;
const BRICK_GAP = 4;
const BRICK_LEFT = (W - (BRICK_COLS * BRICK_W + (BRICK_COLS - 1) * BRICK_GAP)) / 2;
const BRICK_TOP = 70;

const DROP_CHANCE = 0.27;
const DROP_SPEED = 0.17;

const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;
const WIN_SCORE = 2137;
const START_LIVES = 3;

const BEST_SCORE_KEY = 'kremowkoidBest';

const BRICK_COLORS = ['#e0475b', '#f08a3c', '#f3c93f', '#59b96a', '#3fb5c9', '#4f7be8', '#9a62d6'];

const LEVELS: string[][] = [
  ['########', '########', '########', '########', '########'],
  ['HHHHHHHH', '#.#.#.#.', '.#.#.#.#', '#.#.#.#.', '.#.#.#.#', '########'],
  ['...HH...', '...##...', '########', '########', '...##...', '...##...', '...##...'],
  ['H######H', '########', '##.##.##', '########', 'H######H', '..####..'],
];

const STARS: [number, number, number][] = Array.from({ length: 46 }, (_, i) => [
  (i * 97 + 31) % W,
  (i * 61 + 17) % (H - 120),
  0.6 + ((i * 7) % 5) * 0.35,
]);

@Component({
  selector: 'app-kremowkoid',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './kremowkoid.html',
  styleUrl: './kremowkoid.scss',
})
export class KremowkoidGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly lives = signal(START_LIVES);
  protected readonly level = signal(1);
  protected readonly best = signal(Number(localStorage.getItem(BEST_SCORE_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly progressPct = computed(() => Math.min(100, (this.score() / WIN_SCORE) * 100));
  protected readonly livesText = computed(() => '❤️'.repeat(Math.max(0, this.lives())));

  private ctx!: CanvasRenderingContext2D;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;
  private clock = 0;

  private paddleX = W / 2;
  private paddleW = PADDLE_BASE_W;
  private targetX = W / 2;
  private keyLeft = false;
  private keyRight = false;

  private bricks: Brick[] = [];
  private balls: Ball[] = [];
  private drops: Drop[] = [];
  private pops: ScorePop[] = [];

  private wideTimer = 0;
  private narrowTimer = 0;
  private slowTimer = 0;
  private bannerTimer = 0;
  private bannerText = '';

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeImageLoaded = true;
      this.render();
    };
    img.onerror = () => this.render();
    img.src = 'pope.png';
    this.popeImage = img;

    this.buildLevel(0);
    this.resetBall();
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  // ---------- setup ----------

  private buildLevel(levelIndex: number): void {
    const pattern = LEVELS[levelIndex % LEVELS.length];
    const rows = pattern.length;
    const extraHard = Math.floor(levelIndex / LEVELS.length);
    this.bricks = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < BRICK_COLS; c++) {
        const ch = pattern[r][c];
        if (ch === '.') continue;
        const hard = ch === 'H' || (extraHard > 0 && r === 0);
        const rowFromBottom = rows - 1 - r;
        const base = 10 + rowFromBottom * 5;
        this.bricks.push({
          x: BRICK_LEFT + c * (BRICK_W + BRICK_GAP),
          y: BRICK_TOP + r * (BRICK_H + BRICK_GAP),
          hp: hard ? 2 : 1,
          maxHp: hard ? 2 : 1,
          color: BRICK_COLORS[r % BRICK_COLORS.length],
          points: hard ? base * 2 : base,
        });
      }
    }
  }

  private resetBall(): void {
    this.balls = [{ x: this.paddleX, y: PADDLE_Y - BALL_R - 1, vx: 0, vy: 0, stuck: true }];
  }

  private ballSpeed(): number {
    const base = Math.min(MAX_BALL_SPEED, BASE_BALL_SPEED + (this.level() - 1) * 0.03);
    return base * (this.slowTimer > 0 ? 0.72 : 1);
  }

  protected startGame(): void {
    this.score.set(0);
    this.lives.set(START_LIVES);
    this.level.set(1);
    this.drops = [];
    this.pops = [];
    this.wideTimer = 0;
    this.narrowTimer = 0;
    this.slowTimer = 0;
    this.paddleX = W / 2;
    this.targetX = W / 2;
    this.paddleW = PADDLE_BASE_W;
    this.buildLevel(0);
    this.resetBall();
    this.flashBanner('Poziom 1', 1400);
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private flashBanner(text: string, ms: number): void {
    this.bannerText = text;
    this.bannerTimer = ms;
  }

  // ---------- input ----------

  protected launch(): void {
    if (this.gameState() === 'start') {
      this.startGame();
      return;
    }
    if (this.gameState() !== 'playing') return;
    let launched = false;
    for (const b of this.balls) {
      if (!b.stuck) continue;
      b.stuck = false;
      const angle = ((Math.random() - 0.5) * Math.PI) / 4;
      const speed = this.ballSpeed();
      b.vx = Math.sin(angle) * speed;
      b.vy = -Math.cos(angle) * speed;
      launched = true;
    }
    if (launched) kremowkoidSfx.launch();
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    this.trackPointer(event);
    this.launch();
  }

  protected onPointerMove(event: PointerEvent): void {
    this.trackPointer(event);
  }

  private trackPointer(event: PointerEvent): void {
    const rect = this.canvasRef.nativeElement.getBoundingClientRect();
    this.targetX = ((event.clientX - rect.left) / rect.width) * W;
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const k = event.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') {
      this.keyLeft = true;
      event.preventDefault();
    } else if (k === 'arrowright' || k === 'd') {
      this.keyRight = true;
      event.preventDefault();
    } else if (k === ' ' || k === 'enter' || k === 'arrowup' || k === 'w') {
      event.preventDefault();
      this.launch();
    }
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(event: KeyboardEvent): void {
    const k = event.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') this.keyLeft = false;
    else if (k === 'arrowright' || k === 'd') this.keyRight = false;
  }

  // ---------- loop ----------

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
    this.clock += dt;
    this.updateTimers(dt);
    this.updatePaddle(dt);

    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);

    this.updateBalls(dt);
    if (this.gameState() !== 'playing') return;
    this.updateDrops(dt);
    if (this.gameState() !== 'playing') return;

    if (this.balls.length === 0) {
      this.loseLife();
      return;
    }

    if (this.bricks.every((b) => b.hp <= 0)) {
      this.nextLevel();
    }
  }

  private updateTimers(dt: number): void {
    this.wideTimer = Math.max(0, this.wideTimer - dt);
    this.narrowTimer = Math.max(0, this.narrowTimer - dt);
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    this.bannerTimer = Math.max(0, this.bannerTimer - dt);
  }

  private updatePaddle(dt: number): void {
    if (this.keyLeft || this.keyRight) {
      const dir = (this.keyRight ? 1 : 0) - (this.keyLeft ? 1 : 0);
      this.targetX = Math.max(0, Math.min(W, this.paddleX + dir * 200));
      this.paddleX += dir * PADDLE_KEY_SPEED * dt;
    } else {
      const diff = this.targetX - this.paddleX;
      this.paddleX += Math.sign(diff) * Math.min(Math.abs(diff), 1.1 * dt);
    }

    let goalW = PADDLE_BASE_W;
    if (this.wideTimer > 0) goalW = PADDLE_WIDE_W;
    if (this.narrowTimer > 0) goalW = PADDLE_NARROW_W;
    if (this.wideTimer > 0 && this.narrowTimer > 0) goalW = PADDLE_BASE_W;
    this.paddleW += (goalW - this.paddleW) * Math.min(1, dt * 0.012);

    const half = this.paddleW / 2;
    this.paddleX = Math.max(half, Math.min(W - half, this.paddleX));

    for (const b of this.balls) {
      if (b.stuck) {
        b.x = this.paddleX;
        b.y = PADDLE_Y - BALL_R - 1;
      }
    }
  }

  private updateBalls(dt: number): void {
    const speed = this.ballSpeed();
    for (const b of this.balls) {
      if (b.stuck) continue;

      const cur = Math.hypot(b.vx, b.vy) || 1;
      b.vx = (b.vx / cur) * speed;
      b.vy = (b.vy / cur) * speed;

      const dist = speed * dt;
      const steps = Math.max(1, Math.ceil(dist / 4));
      const sdt = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.stepBall(b, sdt);
        if (this.gameState() !== 'playing') return;
      }
    }
    this.balls = this.balls.filter((b) => b.y - BALL_R <= H);
  }

  private stepBall(b: Ball, dt: number): void {
    const prevY = b.y;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    if (b.x < BALL_R) {
      b.x = BALL_R;
      b.vx = Math.abs(b.vx);
      kremowkoidSfx.wall();
    } else if (b.x > W - BALL_R) {
      b.x = W - BALL_R;
      b.vx = -Math.abs(b.vx);
      kremowkoidSfx.wall();
    }
    if (b.y < BALL_R) {
      b.y = BALL_R;
      b.vy = Math.abs(b.vy);
      kremowkoidSfx.wall();
    }

    // paddle
    const half = this.paddleW / 2;
    if (
      b.vy > 0 &&
      prevY + BALL_R <= PADDLE_Y + 6 &&
      b.y + BALL_R >= PADDLE_Y &&
      b.y - BALL_R <= PADDLE_Y + PADDLE_H &&
      b.x >= this.paddleX - half - BALL_R * 0.6 &&
      b.x <= this.paddleX + half + BALL_R * 0.6
    ) {
      const rel = Math.max(-1, Math.min(1, (b.x - this.paddleX) / half));
      const angle = rel * (Math.PI / 3);
      const speed = Math.hypot(b.vx, b.vy);
      b.vx = Math.sin(angle) * speed;
      b.vy = -Math.cos(angle) * speed;
      b.y = PADDLE_Y - BALL_R;
      kremowkoidSfx.paddle();
    }

    // bricks (one per step)
    for (const br of this.bricks) {
      if (br.hp <= 0) continue;
      const cx = Math.max(br.x, Math.min(b.x, br.x + BRICK_W));
      const cy = Math.max(br.y, Math.min(b.y, br.y + BRICK_H));
      const dx = b.x - cx;
      const dy = b.y - cy;
      if (dx * dx + dy * dy >= BALL_R * BALL_R) continue;

      if (dx === 0 && dy === 0) {
        b.vy = -b.vy;
      } else if (Math.abs(dx) > Math.abs(dy)) {
        b.vx = dx > 0 ? Math.abs(b.vx) : -Math.abs(b.vx);
        b.x = cx + Math.sign(dx) * BALL_R;
      } else {
        b.vy = dy > 0 ? Math.abs(b.vy) : -Math.abs(b.vy);
        b.y = cy + Math.sign(dy) * BALL_R;
      }
      this.hitBrick(br);
      break;
    }
  }

  private hitBrick(br: Brick): void {
    br.hp--;
    if (br.hp > 0) {
      kremowkoidSfx.hard();
      return;
    }
    kremowkoidSfx.shatter();
    this.addScore(br.points);
    this.pops.push({ x: br.x + BRICK_W / 2, y: br.y, age: 0, text: `+${br.points}` });

    if (Math.random() < DROP_CHANCE) this.spawnDrop(br.x + BRICK_W / 2, br.y + BRICK_H / 2);
  }

  private spawnDrop(x: number, y: number): void {
    const roll = Math.random();
    let kind: DropKind;
    if (roll < 0.42) kind = 'cake';
    else if (roll < 0.58) kind = 'wide';
    else if (roll < 0.72) kind = 'multi';
    else if (roll < 0.84) kind = 'slow';
    else kind = 'cross';
    const points =
      KREMOWKA_MIN_POINTS + Math.floor(Math.random() * (KREMOWKA_MAX_POINTS - KREMOWKA_MIN_POINTS + 1));
    this.drops.push({ x, y, kind, points });
  }

  private updateDrops(dt: number): void {
    const half = this.paddleW / 2;
    for (const d of this.drops) {
      d.y += DROP_SPEED * dt;
      const caught =
        d.y + 12 >= PADDLE_Y && d.y - 12 <= PADDLE_Y + PADDLE_H && Math.abs(d.x - this.paddleX) <= half + 10;
      if (caught) {
        this.collectDrop(d);
        d.y = H + 100;
        if (this.gameState() !== 'playing') return;
      }
    }
    this.drops = this.drops.filter((d) => d.y < H + 20);
  }

  private collectDrop(d: Drop): void {
    switch (d.kind) {
      case 'cake':
        kremowkoidSfx.cake();
        this.addScore(d.points);
        this.pops.push({ x: d.x, y: PADDLE_Y - 20, age: 0, text: `+${d.points} 🍰` });
        break;
      case 'wide':
        kremowkoidSfx.power();
        this.wideTimer = 11000;
        this.flashBanner('Szeroki papamobil!', 1200);
        break;
      case 'slow':
        kremowkoidSfx.power();
        this.slowTimer = 9000;
        this.flashBanner('Spokojnie, Ojcze Święty…', 1200);
        break;
      case 'multi':
        kremowkoidSfx.power();
        this.multiplyBalls();
        this.flashBanner('Więcej kremówek!', 1200);
        break;
      case 'cross':
        kremowkoidSfx.bad();
        this.narrowTimer = 8000;
        this.flashBanner('Odwrócony krzyż! Ciasno…', 1300);
        break;
    }
  }

  private multiplyBalls(): void {
    const extra: Ball[] = [];
    for (const b of this.balls) {
      if (b.stuck) continue;
      for (const rot of [-0.45, 0.45]) {
        if (this.balls.length + extra.length >= MAX_BALLS) break;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        extra.push({ x: b.x, y: b.y, vx: b.vx * cos - b.vy * sin, vy: b.vx * sin + b.vy * cos, stuck: false });
      }
    }
    this.balls.push(...extra);
  }

  private addScore(points: number): void {
    this.score.update((s) => s + points);
    if (this.score() >= WIN_SCORE) this.win();
  }

  private loseLife(): void {
    kremowkoidSfx.lose();
    this.lives.update((l) => l - 1);
    this.drops = [];
    this.wideTimer = 0;
    this.narrowTimer = 0;
    this.slowTimer = 0;
    if (this.lives() <= 0) {
      this.gameOver();
      return;
    }
    this.resetBall();
    this.flashBanner('Straciłeś kremówkę!', 1100);
  }

  private nextLevel(): void {
    kremowkoidSfx.level();
    this.level.update((l) => l + 1);
    this.drops = [];
    this.buildLevel(this.level() - 1);
    this.resetBall();
    this.flashBanner(`Poziom ${this.level()}`, 1500);
  }

  private gameOver(): void {
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    kremowkoidSfx.over();
    this.saveBestScore();
    this.render();
  }

  private win(): void {
    if (this.gameState() !== 'playing') return;
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    kremowkoidSfx.win();
    this.saveBestScore();
    this.render();
  }

  private saveBestScore(): void {
    if (this.score() > this.best()) {
      this.best.set(this.score());
      localStorage.setItem(BEST_SCORE_KEY, String(this.score()));
    }
  }

  // ---------- rendering ----------

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#120e2e');
    bg.addColorStop(0.7, '#2a1f5c');
    bg.addColorStop(1, '#4a2a5c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#fff6c9';
    for (const [x, y, r] of STARS) {
      ctx.globalAlpha = 0.4 + 0.4 * Math.sin(this.clock / 600 + x);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const br of this.bricks) {
      if (br.hp > 0) this.drawBrick(br);
    }
    for (const d of this.drops) this.drawDrop(d);
    this.drawPaddle();
    this.balls.forEach((b, i) => this.drawBall(b, i));
    this.drawPops();
    this.drawBanner();
    this.drawEffectBars();
  }

  private drawBrick(br: Brick): void {
    const ctx = this.ctx;
    const hard = br.maxHp > 1;
    ctx.save();
    ctx.fillStyle = hard ? (br.hp === 2 ? '#d6a93a' : '#a37c24') : br.color;
    ctx.fillRect(br.x, br.y, BRICK_W, BRICK_H);

    const shine = ctx.createLinearGradient(br.x, br.y, br.x + BRICK_W, br.y + BRICK_H);
    shine.addColorStop(0, 'rgba(255,255,255,0.45)');
    shine.addColorStop(0.5, 'rgba(255,255,255,0)');
    shine.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = shine;
    ctx.fillRect(br.x, br.y, BRICK_W, BRICK_H);

    ctx.strokeStyle = hard ? '#4d3a0b' : 'rgba(25, 15, 40, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(br.x + 1, br.y + 1, BRICK_W - 2, BRICK_H - 2);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(br.x + BRICK_W / 2, br.y);
    ctx.lineTo(br.x + BRICK_W / 2, br.y + BRICK_H);
    ctx.moveTo(br.x, br.y + BRICK_H / 2);
    ctx.lineTo(br.x + BRICK_W, br.y + BRICK_H / 2);
    ctx.stroke();

    if (hard && br.hp === 1) {
      ctx.strokeStyle = 'rgba(40, 20, 0, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(br.x + 10, br.y + 2);
      ctx.lineTo(br.x + 17, br.y + 11);
      ctx.lineTo(br.x + 12, br.y + 20);
      ctx.moveTo(br.x + 34, br.y + 2);
      ctx.lineTo(br.x + 28, br.y + 12);
      ctx.lineTo(br.x + 38, br.y + 20);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawKremowka(x: number, y: number, s: number, rotation = 0): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.fillStyle = '#e3b978';
    ctx.fillRect(-s / 2, s * 0.1, s, s * 0.22);
    ctx.fillStyle = '#fff8e8';
    ctx.fillRect(-s / 2, -s * 0.16, s, s * 0.3);
    ctx.fillStyle = '#e8c48a';
    ctx.fillRect(-s / 2, -s * 0.42, s, s * 0.28);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * (s / 6), -s * 0.32, s * 0.035, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,80,30,0.45)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);
    ctx.restore();
  }

  private drawBall(b: Ball, index: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = 'rgba(255, 226, 122, 0.8)';
    ctx.shadowBlur = 10;
    this.drawKremowka(b.x, b.y, BALL_R * 2.1, b.stuck ? 0 : this.clock / 140 + index);
    ctx.restore();
  }

  private drawPaddle(): void {
    const ctx = this.ctx;
    const w = this.paddleW;
    const x = this.paddleX - w / 2;
    const bad = this.narrowTimer > 0;

    ctx.save();

    // wheels
    ctx.fillStyle = '#1a1a1a';
    for (const wx of [x + w * 0.2, x + w * 0.8]) {
      ctx.beginPath();
      ctx.arc(wx, PADDLE_Y + PADDLE_H, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#bbb';
      ctx.beginPath();
      ctx.arc(wx, PADDLE_Y + PADDLE_H, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1a1a1a';
    }

    // dome with pope
    const domeR = 17;
    const domeY = PADDLE_Y + 1;
    ctx.beginPath();
    ctx.arc(this.paddleX, domeY, domeR, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(170, 220, 255, 0.55)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    const headR = 9;
    const hy = domeY - 6;
    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.paddleX, hy, headR, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, this.paddleX - headR, hy - headR, headR * 2, headR * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = '#ffe27a';
      ctx.beginPath();
      ctx.arc(this.paddleX, hy, headR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(this.paddleX, hy, headR, 0, Math.PI * 2);
    ctx.stroke();

    // body
    const bodyGrad = ctx.createLinearGradient(0, PADDLE_Y, 0, PADDLE_Y + PADDLE_H);
    bodyGrad.addColorStop(0, bad ? '#ffd0d0' : '#ffffff');
    bodyGrad.addColorStop(1, bad ? '#e07070' : '#d9d9e6');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.roundRect(x, PADDLE_Y, w, PADDLE_H, 7);
    ctx.fill();
    ctx.strokeStyle = '#9a9ab0';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#e8c34d';
    ctx.fillRect(x + 6, PADDLE_Y + PADDLE_H / 2 - 1.5, w - 12, 3);

    ctx.restore();
  }

  private drawDrop(d: Drop): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(d.x, d.y);
    if (d.kind === 'cake') {
      ctx.shadowColor = 'rgba(255, 226, 122, 0.9)';
      ctx.shadowBlur = 10;
      this.drawKremowka(0, 0, 24, Math.sin(this.clock / 200) * 0.2);
    } else {
      const bad = d.kind === 'cross';
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fillStyle = bad ? '#5a0f18' : '#1d3a6b';
      ctx.fill();
      ctx.strokeStyle = bad ? '#ff4a5a' : '#8fd0ff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = '15px "Segoe UI Emoji", "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      if (d.kind === 'cross') {
        ctx.rotate(Math.PI);
        ctx.fillText('✝', 0, 0);
      } else if (d.kind === 'wide') ctx.fillText('↔', 0, 1);
      else if (d.kind === 'slow') ctx.fillText('🐢', 0, 1);
      else ctx.fillText('x3', 0, 1);
    }
    ctx.restore();
  }

  private drawPops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#5a3a14';
      ctx.lineWidth = 3;
      ctx.font = 'bold 18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText(p.text, p.x, p.y - t * 30);
      ctx.fillText(p.text, p.x, p.y - t * 30);
      ctx.restore();
    }
  }

  private drawBanner(): void {
    if (this.bannerTimer <= 0) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = Math.min(1, this.bannerTimer / 300);
    ctx.font = 'bold 26px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#2a1a4a';
    ctx.fillStyle = '#ffe27a';
    ctx.strokeText(this.bannerText, W / 2, H * 0.58);
    ctx.fillText(this.bannerText, W / 2, H * 0.58);
    ctx.restore();
  }

  private drawEffectBars(): void {
    const ctx = this.ctx;
    const items: [number, number, string][] = [
      [this.wideTimer, 11000, '#8fd0ff'],
      [this.slowTimer, 9000, '#9be58f'],
      [this.narrowTimer, 8000, '#ff6a7a'],
    ];
    let i = 0;
    for (const [t, max, color] of items) {
      if (t <= 0) continue;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(10, H - 14 - i * 8, 90, 5);
      ctx.fillStyle = color;
      ctx.fillRect(10, H - 14 - i * 8, 90 * (t / max), 5);
      i++;
    }
  }
}
