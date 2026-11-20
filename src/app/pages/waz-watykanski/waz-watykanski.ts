import { AfterViewInit, Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { snakeSfx } from '../../sfx';

interface Cell {
  x: number;
  y: number;
}

interface ScorePop {
  x: number;
  y: number;
  age: number;
  points: number;
}

const COLS = 16;
const ROWS = 18;
const CELL = 30;
const GAME_WIDTH = COLS * CELL;
const GAME_HEIGHT = ROWS * CELL;

const KREMOWKA_MIN_POINTS = 21;
const KREMOWKA_MAX_POINTS = 100;
const WIN_SCORE = 2137;

const START_TICK_MS = 150;
const MIN_TICK_MS = 80;
const SHRINE_EVERY = 3;
const MAX_SHRINES = 12;

const BEST_SCORE_KEY = 'wazWatykanskiBest';

const DIRS: Record<string, Cell> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

@Component({
  selector: 'app-waz-watykanski',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './waz-watykanski.html',
  styleUrl: './waz-watykanski.scss',
})
export class WazWatykanskiGame implements AfterViewInit, OnDestroy {
  @ViewChild('gameCanvas') private canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly gameState = signal<'start' | 'playing' | 'over' | 'won'>('start');
  protected readonly score = signal(0);
  protected readonly length = signal(3);
  protected readonly best = signal(Number(localStorage.getItem(BEST_SCORE_KEY)) || 0);
  protected readonly winScore = WIN_SCORE;
  protected readonly progressPct = computed(() => Math.min(100, (this.score() / WIN_SCORE) * 100));
  protected readonly deathReason = signal('');

  private ctx!: CanvasRenderingContext2D;
  private popeImage?: HTMLImageElement;
  private popeImageLoaded = false;

  private rafId = 0;
  private lastTimestamp = 0;
  private tickAcc = 0;
  private tickMs = START_TICK_MS;

  private snake: Cell[] = [];
  private dir: Cell = DIRS['right'];
  private dirQueue: Cell[] = [];
  private food: Cell = { x: 0, y: 0 };
  private shrines: Cell[] = [];
  private eaten = 0;
  private pops: ScorePop[] = [];
  private pulse = 0;

  private swipeStart?: { x: number; y: number };

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    canvas.width = GAME_WIDTH;
    canvas.height = GAME_HEIGHT;
    this.ctx = canvas.getContext('2d')!;

    const img = new Image();
    img.onload = () => {
      this.popeImageLoaded = true;
      this.render();
    };
    img.onerror = () => this.render();
    img.src = 'pope.png';
    this.popeImage = img;

    this.resetBoard();
    this.render();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  private resetBoard(): void {
    const cy = Math.floor(ROWS / 2);
    this.snake = [
      { x: 5, y: cy },
      { x: 4, y: cy },
      { x: 3, y: cy },
    ];
    this.dir = DIRS['right'];
    this.dirQueue = [];
    this.shrines = [];
    this.pops = [];
    this.eaten = 0;
    this.tickMs = START_TICK_MS;
    this.tickAcc = 0;
    this.score.set(0);
    this.length.set(3);
    this.placeFood();
  }

  protected startGame(): void {
    this.resetBoard();
    this.gameState.set('playing');
    this.lastTimestamp = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.loop);
  }

  // ---------- input ----------

  protected steer(name: 'up' | 'down' | 'left' | 'right'): void {
    if (this.gameState() !== 'playing') return;
    const next = DIRS[name];
    const last = this.dirQueue.length ? this.dirQueue[this.dirQueue.length - 1] : this.dir;
    if (next.x === last.x && next.y === last.y) return;
    if (next.x === -last.x && next.y === -last.y) return;
    if (this.dirQueue.length >= 2) return;
    this.dirQueue.push(next);
    snakeSfx.turn();
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const k = event.key.toLowerCase();
    const map: Record<string, 'up' | 'down' | 'left' | 'right'> = {
      arrowup: 'up',
      w: 'up',
      arrowdown: 'down',
      s: 'down',
      arrowleft: 'left',
      a: 'left',
      arrowright: 'right',
      d: 'right',
    };
    if (map[k]) {
      event.preventDefault();
      if (this.gameState() === 'start') this.startGame();
      this.steer(map[k]);
    } else if (k === ' ' || k === 'enter') {
      if (this.gameState() === 'start') {
        event.preventDefault();
        this.startGame();
      }
    }
  }

  protected onPointerDown(event: PointerEvent): void {
    event.preventDefault();
    if (this.gameState() === 'start') {
      this.startGame();
      return;
    }
    this.swipeStart = { x: event.clientX, y: event.clientY };
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.swipeStart || this.gameState() !== 'playing') return;
    const dx = event.clientX - this.swipeStart.x;
    const dy = event.clientY - this.swipeStart.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) this.steer(dx > 0 ? 'right' : 'left');
    else this.steer(dy > 0 ? 'down' : 'up');
    this.swipeStart = { x: event.clientX, y: event.clientY };
  }

  protected onPointerUp(): void {
    this.swipeStart = undefined;
  }

  // ---------- loop ----------

  private readonly loop = (timestamp: number): void => {
    const dt = Math.min(timestamp - this.lastTimestamp, 100);
    this.lastTimestamp = timestamp;

    this.update(dt);
    this.render();

    if (this.gameState() === 'playing') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private update(dt: number): void {
    this.pulse += dt;
    for (const p of this.pops) p.age += dt;
    this.pops = this.pops.filter((p) => p.age < 800);

    this.tickAcc += dt;
    while (this.tickAcc >= this.tickMs && this.gameState() === 'playing') {
      this.tickAcc -= this.tickMs;
      this.step();
    }
  }

  private step(): void {
    if (this.dirQueue.length) this.dir = this.dirQueue.shift()!;
    const head = this.snake[0];
    const nx = head.x + this.dir.x;
    const ny = head.y + this.dir.y;

    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) {
      this.die('Wpadłeś na mur bazyliki!');
      return;
    }
    if (this.shrines.some((s) => s.x === nx && s.y === ny)) {
      this.die('Wpadłeś na kapliczkę!');
      return;
    }
    const willEat = nx === this.food.x && ny === this.food.y;
    const bodyToCheck = willEat ? this.snake : this.snake.slice(0, -1);
    if (bodyToCheck.some((c) => c.x === nx && c.y === ny)) {
      this.die('Ugryzłeś własny ogon!');
      return;
    }

    this.snake.unshift({ x: nx, y: ny });
    if (willEat) {
      const gained =
        KREMOWKA_MIN_POINTS + Math.floor(Math.random() * (KREMOWKA_MAX_POINTS - KREMOWKA_MIN_POINTS + 1));
      this.score.update((s) => s + gained);
      this.length.set(this.snake.length);
      this.eaten++;
      this.pops.push({ x: nx * CELL + CELL / 2, y: ny * CELL, age: 0, points: gained });
      this.tickMs = Math.max(MIN_TICK_MS, START_TICK_MS - this.eaten * 2.2);

      if (this.score() >= WIN_SCORE) {
        this.win();
        return;
      }
      if (this.eaten % SHRINE_EVERY === 0 && this.shrines.length < MAX_SHRINES) {
        this.addShrine();
        snakeSfx.shrine();
      } else {
        snakeSfx.eat();
      }
      this.placeFood();
    } else {
      this.snake.pop();
    }
  }

  private isFree(x: number, y: number): boolean {
    return (
      !this.snake.some((c) => c.x === x && c.y === y) &&
      !this.shrines.some((c) => c.x === x && c.y === y) &&
      !(this.food && this.food.x === x && this.food.y === y)
    );
  }

  private placeFood(): void {
    this.food = { x: -1, y: -1 };
    for (let tries = 0; tries < 500; tries++) {
      const x = Math.floor(Math.random() * COLS);
      const y = Math.floor(Math.random() * ROWS);
      if (this.isFree(x, y)) {
        this.food = { x, y };
        return;
      }
    }
  }

  private addShrine(): void {
    const head = this.snake[0];
    for (let tries = 0; tries < 500; tries++) {
      const x = 1 + Math.floor(Math.random() * (COLS - 2));
      const y = 1 + Math.floor(Math.random() * (ROWS - 2));
      if (!this.isFree(x, y)) continue;
      if (Math.abs(x - head.x) + Math.abs(y - head.y) < 5) continue;
      if (this.shrines.some((s) => Math.abs(s.x - x) <= 1 && Math.abs(s.y - y) <= 1)) continue;
      this.shrines.push({ x, y });
      return;
    }
  }

  private die(reason: string): void {
    this.deathReason.set(reason);
    this.gameState.set('over');
    cancelAnimationFrame(this.rafId);
    snakeSfx.die();
    this.saveBestScore();
    this.render();
  }

  private win(): void {
    this.gameState.set('won');
    cancelAnimationFrame(this.rafId);
    snakeSfx.win();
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

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#efe3c6' : '#e2d3af';
        ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }
    }

    ctx.strokeStyle = '#8a1c1c';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, GAME_WIDTH - 6, GAME_HEIGHT - 6);

    for (const s of this.shrines) this.drawShrine(s);
    if (this.food.x >= 0) this.drawKremowka(this.food.x * CELL + CELL / 2, this.food.y * CELL + CELL / 2);
    this.drawSnake();
    this.drawScorePops();
  }

  private drawShrine(s: Cell): void {
    const ctx = this.ctx;
    const x = s.x * CELL;
    const y = s.y * CELL;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(x + 3, y + CELL - 6, CELL - 4, 5);
    ctx.fillStyle = '#9a8f80';
    ctx.fillRect(x + 4, y + 12, CELL - 8, CELL - 16);
    ctx.fillStyle = '#6a3d2a';
    ctx.beginPath();
    ctx.moveTo(x + 1, y + 13);
    ctx.lineTo(x + CELL / 2, y + 3);
    ctx.lineTo(x + CELL - 1, y + 13);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2a1a10';
    ctx.beginPath();
    ctx.arc(x + CELL / 2, y + 21, 5, Math.PI, 0);
    ctx.rect(x + CELL / 2 - 5, y + 21, 10, 5);
    ctx.fill();
    ctx.fillStyle = '#d4a017';
    ctx.fillRect(x + CELL / 2 - 1, y - 2, 2, 7);
    ctx.fillRect(x + CELL / 2 - 3, y, 6, 2);
    ctx.restore();
  }

  private drawKremowka(x: number, y: number): void {
    const ctx = this.ctx;
    const bob = Math.sin(this.pulse / 220) * 1.5;
    const s = 24;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.beginPath();
    ctx.ellipse(0, s * 0.5, s * 0.5, s * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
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
    ctx.strokeStyle = 'rgba(120,80,30,0.4)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-s / 2, -s * 0.42, s, s * 0.84);
    ctx.restore();
  }

  private drawSnake(): void {
    const ctx = this.ctx;
    const n = this.snake.length;

    for (let i = n - 1; i >= 1; i--) {
      const c = this.snake[i];
      const cx = c.x * CELL + CELL / 2;
      const cy = c.y * CELL + CELL / 2;
      const taper = 1 - (i / n) * 0.3;
      const r = (CELL / 2 - 2) * taper;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? '#fffdf5' : '#f2d36b';
      ctx.fill();
      ctx.strokeStyle = '#c9a227';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (i % 2 === 1) {
        ctx.fillStyle = '#c9a227';
        ctx.fillRect(cx - 1, cy - r * 0.5, 2, r);
        ctx.fillRect(cx - r * 0.35, cy - r * 0.2, r * 0.7, 2);
      }
    }

    const head = this.snake[0];
    const hx = head.x * CELL + CELL / 2;
    const hy = head.y * CELL + CELL / 2;
    const r = CELL / 2 + 2;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 226, 122, 0.9)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe27a';
    ctx.fill();
    ctx.restore();

    if (this.popeImageLoaded && this.popeImage) {
      const img = this.popeImage;
      ctx.save();
      ctx.beginPath();
      ctx.arc(hx, hy, r - 1, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = (img.naturalWidth - side) / 2;
      const sy = (img.naturalHeight - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, hx - r, hy - r, r * 2, r * 2);
      ctx.restore();
    } else {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(hx, hy, r * 0.8, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#3a2f1a';
      ctx.beginPath();
      ctx.arc(hx - r * 0.3, hy, r * 0.07, 0, Math.PI * 2);
      ctx.arc(hx + r * 0.3, hy, r * 0.07, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(hx, hy, r - 1, 0, Math.PI * 2);
    ctx.strokeStyle = '#e8c34d';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#e8c34d';
    ctx.beginPath();
    ctx.moveTo(hx, hy - r - 7);
    ctx.lineTo(hx - 6, hy - r + 3);
    ctx.lineTo(hx + 6, hy - r + 3);
    ctx.closePath();
    ctx.fill();
  }

  private drawScorePops(): void {
    const ctx = this.ctx;
    for (const p of this.pops) {
      const t = p.age / 800;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fff3cf';
      ctx.strokeStyle = '#8a5a2b';
      ctx.lineWidth = 3;
      ctx.font = 'bold 20px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      const label = `+${p.points} 🍰`;
      ctx.strokeText(label, p.x, p.y - t * 34);
      ctx.fillText(label, p.x, p.y - t * 34);
      ctx.restore();
    }
  }
}
